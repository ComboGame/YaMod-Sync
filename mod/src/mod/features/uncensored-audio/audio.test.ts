import { expect, test } from "bun:test";
import { catalogAudio, manualAudio, trackId } from "./catalog";
import { createAudioReplacement } from "./playback";

const upstream = "https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/";
const alternate = upstream + "123";
const manual = "https://audio.example.com/uncensored.mp3";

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
  const replacement = createAudioReplacement(() => true, () => manual, async () => true);
  const result = await replacement.resolve({ entity }, Promise.resolve(source));
  expect(result).toBeInstanceOf(source.constructor);
  expect(result.data).toEqual({ trackId: "123", quality: "hq", transport: "raw", codec: "mp3", urls: [manual] });
  expect(entity.mediaSourceData).toBe(result);
  expect(replacement.originalData(result.data)).toBe(source.data);
  expect(structuredClone(result).data).toEqual(result.data);
});

test("leaves unavailable sources and a failed replacement with native playback", async () => {
  const { source, entity } = fixture();
  const failed = createAudioReplacement(() => true, () => alternate, async () => false);
  expect(await failed.resolve({ entity }, Promise.resolve(source))).toBe(source);
  entity.isAvailable = false;
  const unavailable = createAudioReplacement(() => true, () => alternate, async () => {
    throw new Error("unavailable entity must never request replacement audio");
  });
  expect(await unavailable.resolve({ entity }, Promise.resolve(source))).toBe(source);
});

test("keeps previews and Sonata's media-error reload on the native source", async () => {
  const { source, entity } = fixture();
  const replacement = createAudioReplacement(() => true, () => manual, async () => true);
  for (const quality of ["preview", "smart_preview"]) {
    source.data.quality = quality;
    expect(await replacement.resolve({ entity }, Promise.resolve(source))).toBe(source);
  }
  source.data.quality = "hq";
  expect(await replacement.resolve({ entity, disableCache: true }, Promise.resolve(source))).toBe(source);
});

test("looks up the canonical catalog ID and its alias without renaming the native source", async () => {
  const { source, entity } = fixture();
  const aliased = { ...entity, data: { ...entity.data, meta: { id: "123:77", realId: 432 } } };
  source.data.trackId = "123:77";
  const replacement = createAudioReplacement(() => true, (ids) => {
    expect(ids).toEqual(["432", "123"]);
    return manual;
  }, async () => true);
  const result = await replacement.resolve({ entity: aliased }, Promise.resolve(source));
  expect(result.data.trackId).toBe("123:77");
  expect(result.data.urls).toEqual([manual]);
});

test("does not commit an alternate source when the user joins a room while it is checking", async () => {
  const { source, entity } = fixture();
  let allowed = true;
  let finishProbe!: () => void;
  const replacement = createAudioReplacement(() => allowed, () => alternate, () => new Promise<boolean>((resolve) => {
    finishProbe = () => resolve(true);
  }));
  const result = replacement.resolve({ entity }, Promise.resolve(source));
  while (!finishProbe) await Promise.resolve();
  allowed = false;
  finishProbe();
  expect(await result).toBe(source);
  expect(entity.mediaSourceData).toBe(source);
});
