import { expect, test } from "bun:test";
import { catalogAudio, manualAudio, rknAudio, trackId } from "./catalog";
import { createAudioReplacement, playingArchive } from "./playback";

const upstream = "https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/";
const alternate = upstream + "123";
const manual = "https://audio.example.com/uncensored.mp3";
const archiveUrl = "https://raw.githubusercontent.com/fcensor-data/FkCensorData_14/refs/heads/main/tracks/34972337";
const manualEntry = { url: manual, kind: "manual", codec: "mp3" } as const;
const upstreamEntry = { url: alternate, kind: "fckcensor", codec: "mp3" } as const;
const rkn = { url: archiveUrl, kind: "rkn", codec: "aac" } as const;

test("pairs confirmed RKN IDs with allowed archive URLs from the unified catalog", () => {
  const index = { tracks: [
    { id: "34972337", available: false, disclaimers: ["modal:65256e7f0ec8594f3459e3fa"], audio: archiveUrl },
    { id: "44", available: true, disclaimers: ["modal:65256e7f0ec8594f3459e3fa"], audio: archiveUrl },
    { id: "45", available: false, disclaimers: ["modal"], audio: archiveUrl },
  ] };
  const catalog = { tracks: [
    { id: "34972337", url: archiveUrl, synthetic: false, codec: "aac" },
    { id: "44", url: "https://raw.githubusercontent.com/Kamilhik/Volna-Uncensored-Data/main/tracks/44", synthetic: false },
    { id: "45", url: "https://raw.githubusercontent.com/Kamilhik/Volna-Uncensored-Data/main/tracks/45", synthetic: false },
  ] };
  expect([...rknAudio(index, catalog)]).toEqual([["34972337", rkn]]);
  expect(rknAudio(index, { tracks: [{ id: "34972337", url: archiveUrl.replace(/34972337$/, "44"), synthetic: false }] }).size).toBe(0);
});

test("indexes FckCensorData list and map entries in upstream priority order", () => {
  const template = upstream.slice("https://".length) + "%%";
  const audio = catalogAudio({ sources: [
    { tracksStorages: [{ urlTemplate: template, trackIds: [123, { id: 432, durationMs: 2000 }], tracks: { 321: { url: 999 } } }] },
    { tracksStorages: [{ urlTemplate: template, tracks: { 123: 500, 101: "https://example.com/unknown.mp3" } }] },
  ] });
  expect([...audio]).toEqual([["321", upstream + "999"], ["123", alternate], ["432", upstream + "432"]]);
});

test("validates manual IDs and HTTPS audio addresses", () => {
  expect(trackId("https://music.yandex.ru/album/1/track/123?utm_source=local")).toBe("123");
  expect(trackId("https://music.yandex.ru.example.com/track/123")).toBeNull();
  expect([...manualAudio({ 123: manual, 432: "https://127.0.0.1/x", 321: "file:///test.mp3" })]).toEqual([["123", manual]]);
});

function fixture() {
  class Source {
    type = "downloadInfoSource";
    data: Record<string, unknown> = {
      trackId: "123", quality: "hq", transport: "encraw", codec: "aac-mp4",
      key: "original-key", urls: ["https://native.example.com/song"],
    };
  }
  const source = new Source();
  const entity = { isAvailable: true, data: { type: "vibeTrack", meta: { id: "123" } }, mediaSourceData: source };
  return { source, entity };
}

test("replaces a playable Sonata source without carrying native URLs or decryption keys", async () => {
  const { source, entity } = fixture();
  const replacement = createAudioReplacement(() => true, () => manualEntry, async () => true);
  const result = await replacement.resolve({ entity }, () => Promise.resolve(source));
  expect(result).toBeInstanceOf(source.constructor);
  expect(result.data).toEqual({ trackId: "123", quality: "hq", transport: "raw", codec: "mp3", urls: [manual] });
  expect(entity.mediaSourceData).toBe(result);
  expect(replacement.originalData(result.data)).toBe(source.data);
  expect(structuredClone(result).data).toEqual(result.data);
});

test("leaves unavailable sources and a failed replacement with native playback", async () => {
  const { source, entity } = fixture();
  const failed = createAudioReplacement(() => true, () => upstreamEntry, async () => false);
  expect(await failed.resolve({ entity }, () => Promise.resolve(source))).toBe(source);
  entity.isAvailable = false;
  const unavailable = createAudioReplacement(() => true, () => upstreamEntry, async () => {
    throw new Error("unavailable entity must never request replacement audio");
  });
  expect(await unavailable.resolve({ entity }, () => Promise.resolve(source))).toBe(source);
});

test("keeps previews and Sonata's media-error reload on the native source", async () => {
  const { source, entity } = fixture();
  const replacement = createAudioReplacement(() => true, () => manualEntry, async () => true);
  for (const quality of ["preview", "smart_preview"]) {
    source.data.quality = quality;
    expect(await replacement.resolve({ entity }, () => Promise.resolve(source))).toBe(source);
  }
  source.data.quality = "hq";
  expect(await replacement.resolve({ entity, disableCache: true }, () => Promise.resolve(source))).toBe(source);
});

test("looks up the canonical catalog ID and its alias without renaming the native source", async () => {
  const { source, entity } = fixture();
  const aliased = { ...entity, data: { ...entity.data, meta: { id: "123:77", realId: 432 } } };
  source.data.trackId = "123:77";
  const replacement = createAudioReplacement(() => true, (ids) => {
    expect(ids).toEqual(["432", "123"]);
    return manualEntry;
  }, async () => true);
  const result = await replacement.resolve({ entity: aliased }, () => Promise.resolve(source));
  expect(result.data.trackId).toBe("123:77");
  expect(result.data.urls).toEqual([manual]);
});

test("does not commit an alternate source when the user joins a room while it is checking", async () => {
  const { source, entity } = fixture();
  let allowed = true;
  let finishProbe!: () => void;
  const replacement = createAudioReplacement(() => allowed, () => upstreamEntry, () => new Promise<boolean>((resolve) => {
    finishProbe = () => resolve(true);
  }));
  const result = replacement.resolve({ entity }, () => Promise.resolve(source));
  while (!finishProbe) await Promise.resolve();
  allowed = false;
  finishProbe();
  expect(await result).toBe(source);
  expect(entity.mediaSourceData).toBe(source);
});

test("loads confirmed RKN audio while the native file is unavailable and identifies the actual playing source", async () => {
  const { entity } = fixture();
  const replacement = createAudioReplacement(() => true, () => undefined, async () => true, () => rkn);
  const neverResolveNative = () => { throw new Error("native file is unavailable"); };
  const source = await replacement.resolve({ entity }, neverResolveNative, (data) => ({
    type: "downloadInfoSource",
    data,
    src: archiveUrl + "#t=8",
  }));
  expect(replacement.archiveFor(source?.data)).toBe(rkn);
  expect(source?.data).toMatchObject({ codec: "aac", urls: [archiveUrl] });
  const active = { currentSrc: archiveUrl + "#t=0", paused: false, ended: false, readyState: 2 };
  expect(playingArchive(rkn, active)).toBe(rkn);
  expect(playingArchive(rkn, { ...active, paused: true })).toBeUndefined();
  expect(playingArchive(rkn, { ...active, readyState: 1 })).toBeUndefined();
  expect(playingArchive(rkn, { ...active, currentSrc: alternate })).toBeUndefined();
});

test("keeps native audio for a playable RKN-listed track and falls back when the archive cannot load", async () => {
  const { source, entity } = fixture();
  const blockedLookup = () => rkn;
  const normal = createAudioReplacement(() => true, () => undefined, async () => true, blockedLookup);
  const available = { ...entity, data: { ...entity.data, meta: { ...entity.data.meta, available: true } } };
  const native = () => Promise.resolve(source);
  const makeSource = () => { throw new Error("archive source should not be constructed"); };
  expect(await normal.resolve({ entity: available }, native, makeSource)).toBe(source);

  const failed = createAudioReplacement(() => true, () => undefined, async () => false, blockedLookup);
  expect(await failed.resolve({ entity }, native, makeSource)).toBe(source);
  expect(failed.archiveFor(source.data)).toBeUndefined();
});
