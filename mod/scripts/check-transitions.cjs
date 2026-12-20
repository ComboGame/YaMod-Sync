const { chromium } = require("playwright-core");
const { build } = require("esbuild");
const fs = require("node:fs");
const assert = require("node:assert/strict");

// Run from mod after bun run dev. Only generated sounds, no signed-in profile.
async function main() {
  const dir = ".versions/5.132.0/mod/app/_next/static/chunks/";
  const src = fs.readFileSync(dir + fs.readdirSync(dir).find((f) => f.startsWith("1705-")), "utf8");
  const player = src.slice(
    src.indexOf("class ee{swapCurrentMediaPlayer"),
    src.indexOf("function et(e){return e instanceof Y"),
  );
  const queue = src.slice(src.indexOf("nextEntityHandler(){"), src.indexOf("createMediaPlayer(e){return"));
  assert(player.includes("__ymsyncTransitions.start") && queue.includes("queueMicrotask"));
  const bundle = await build({
    entryPoints: ["src/mod/features/transitions/index.ts"],
    bundle: true,
    write: false,
    plugins: [
      {
        name: "room",
        setup(b) {
          b.onResolve({ filter: /yandex-sync\/controller$/ }, () => ({ path: "room", namespace: "test" }));
          b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
            contents: "export const getSyncState=()=>({session:window.session}), subscribe=f=>window.notify=f",
          }));
        },
      },
    ],
  });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  try {
    await Promise.all(
      [
        "fade",
        "fallback",
        "beat",
        "album",
        "skip",
        "room",
        "preview",
        "disabled",
        "interrupt",
        "retry",
        "waveAlbum",
      ].map(async (mode) => {
        const page = await browser.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        await page.evaluate((mode) => {
          window.session = mode === "room" ? "connected" : "stopped";
          const opts = {
            seconds: 2,
            crossfade: ["fade", "skip", "room", "preview", "interrupt"].includes(mode),
            automix: ["beat", "fallback", "waveAlbum", "retry"].includes(mode),
          };
          window.yandexMusicMod = { getStorageValue: async (k) => opts[k.split("/")[1]], onStorageChanged() {} };
        }, mode);
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        await page.addScriptTag({
          content:
            'const s={AUTO_MOVE_FORWARD:"autoMoveForward"},h={SHOULD_AUTOMOVEFORWARD:"forward"},eo=r=>r instanceof ee;' +
            player +
            ";window.cross=ee;window.queue={" +
            queue +
            "}",
        });
        const result = await page.evaluate(run, mode);
        console.log(mode, result);
        assert.deepEqual(errors, []);
        if (["room", "preview", "disabled"].includes(mode)) assert.equal(result.count, 0, mode);
        else {
          assert.equal(result.count, 1, mode);
          assert.equal(result.swapped, true, mode);
          assert.equal(result.restored, true, mode);
          if (mode === "album") assert(Math.abs(result.left) < 35, mode);
          else if (mode !== "interrupt") assert(result.overlap > 300, mode);
          if (mode === "beat") assert(Math.abs(result.rate - 1) > 0.01, mode);
        }
        await page.close();
      }),
    );
  } finally {
    await browser.close();
  }
}

async function run(mode) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const tr = window.__ymsyncTransitions;
  const ctx = new AudioContext();
  const data = new Map();
  window.fetch = async (url) => new Response(data.get(url));
  function track(i) {
    const n = 16000 * 14,
      bytes = new ArrayBuffer(44 + n * 2),
      view = new DataView(bytes);
    for (const [offset, str] of [
      [0, "RIFF"],
      [8, "WAVEfmt "],
      [36, "data"],
    ])
      [...str].forEach((ch, j) => view.setUint8(offset + j, ch.charCodeAt(0)));
    for (const [p, v] of [
      [4, 36 + n * 2],
      [16, 16],
      [24, 16000],
      [28, 32000],
      [40, n * 2],
    ])
      view.setUint32(p, v, true);
    for (const [p, v] of [
      [20, 1],
      [22, 1],
      [32, 2],
      [34, 16],
    ])
      view.setUint16(p, v, true);
    for (let j = 0; j < n; j++) {
      const time = j / 16000,
        phase = (time + 0.38) % (i === 1 ? 0.5 : 0.48);
      view.setInt16(44 + 2 * j, Math.sin(time * 2 * Math.PI * 220 * i) * (1200 + 24000 * Math.exp(-phase * 160)), true);
    }
    const url = "https://test.invalid/" + i;
    data.set(url, bytes);
    const meta = {
      id: i,
      durationMs: 14000,
      albums: ["album", "waveAlbum"].includes(mode) ? [{ id: 1, trackPosition: { volume: 1, index: i } }] : [],
    };
    const source = {
      type: "downloadInfoSource",
      src: URL.createObjectURL(new Blob([bytes], { type: "audio/wav" })),
      data: { quality: "high", transport: "raw", urls: [url], preview: mode === "preview" },
    };
    const entity = { data: { type: mode === "album" ? "music" : "vibeTrack", meta }, mediaSourceData: source };
    if (mode === "beat") tr.observeSource(entity, source);
    return {
      entity,
      lastChangeMethod: mode === "skip" ? "moveForward" : "autoMoveForward",
      getCrossParams: () => null,
    };
  }
  const [a, b, c] = [1, 2, 3].map(track);
  const output = ctx.createGain();
  output.gain.value = 0;
  output.connect(ctx.destination);
  function slot() {
    const audio = new Audio(),
      gain = ctx.createGain(),
      meter = ctx.createAnalyser();
    meter.fftSize = 512;
    ctx.createMediaElementSource(audio).connect(gain);
    tr.attachGraph(audio, ctx, gain).connect(meter).connect(output);
    const buf = new Float32Array(512);
    return {
      audio,
      currentAudioElement: { value: audio },
      state: { status: { value: "playing" } },
      offEnd() {},
      onEnd() {},
      loud() {
        meter.getFloatTimeDomainData(buf);
        return buf.some((x) => Math.abs(x) > 0.005);
      },
      async preloadSrc({ entity }) {
        if (mode === "retry" && !this.retried) {
          this.retried = true;
          throw Error("temporary");
        }
        audio.src = entity.mediaSourceData.src;
      },
      async play({ entity, positionSec }) {
        if (audio.src !== entity.mediaSourceData.src) audio.src = entity.mediaSourceData.src;
        audio.currentTime = positionSec ?? 0;
        await audio.play();
      },
      stop() {
        audio.pause();
      },
    };
  }
  const x = slot(),
    y = slot();
  let interval,
    count = 0,
    swapped = false,
    left,
    rate = 1,
    overlap = 0;
  const p = Object.assign(Object.create(window.cross.prototype), {
    firstMediaPlayer: x,
    secondMediaPlayer: y,
    currentMediaPlayer: x,
    currentAudioElement: { value: x.audio },
    currentContextEntityPair: a,
    isCrossing: { value: false },
    crossOutMediaPlayer: null,
    crossInMediaPlayer: null,
    isReadyForAudioEffect: { value: false },
    isReadyForAudioEffectInStart: { value: false },
    config: {},
    ticker: {
      clearInterval() {
        clearInterval(interval);
      },
      setInterval(fn, ms) {
        interval = setInterval(fn, ms);
      },
    },
    state: {
      offChange() {},
      onChange() {},
      event: {
        set value(v) {
          if (v === "forward") advance();
        },
      },
    },
    logger: { log() {}, getTrackLabel() {} },
  });
  const q = window.queue;
  q.currentMediaPlayer = { value: p };
  q.queueState = { currentEntity: { value: a }, nextEntity: { value: b } };
  async function advance() {
    count++;
    q.queueState.nextEntity.value = c;
    q.nextEntityHandler();
    q.queueState.currentEntity.value = b;
    await sleep(5);
    await p.play({ prevContextEntityPair: a, currentContextEntityPair: b, nextContextEntityPair: c });
    left = Math.round(1000 * (14 - x.audio.currentTime));
    swapped = p.currentMediaPlayer === y;
    if (mode === "interrupt") {
      window.session = "connected";
      window.notify();
    }
  }
  await x.play({ entity: a.entity, positionSec: 11.6 });
  p.startTimeTracking(a, b);
  if (mode === "skip") setTimeout(advance, 350);
  const until = performance.now() + 2900;
  while (performance.now() < until) {
    await sleep(20);
    if (x.loud() && y.loud()) overlap += 20;
    if (y.audio.playbackRate !== 1) rate = y.audio.playbackRate;
  }
  p.ticker.clearInterval();
  return {
    count,
    swapped,
    left,
    overlap,
    rate,
    restored: !p.isCrossing.value && y.audio.playbackRate === 1 && y.loud() && !x.loud(),
  };
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
