import { expect, test } from "bun:test";
import { cachedFor, describeStream, preference, requestFormat } from "./model";

const available = ["flac", "aac", "he-aac", "mp3", "flac-mp4", "aac-mp4"];
const song = () => ({ data: { type: "vibeTrack" }, mediaSourceData: { data: {} } });

test("migration respects a previously disabled auto quality setting", () => {
  expect(preference(null, false)).toBe("native");
  expect(preference("mp3", false)).toBe("mp3");
  expect(preference("invalid", true)).toBe("flac");
  expect(preference(undefined, undefined)).toBe("flac");
});

test("requests only supported variants for a single track and the whole wave batch", async () => {
  for (const mode of ["flac", "aac", "mp3"] as const) {
    for (const items of [[song()], [song(), song()]]) {
      const result = await requestFormat(mode, items, available, "lossless", async codecs => codecs);
      expect(result).toEqual(mode === "mp3" ? ["mp3"] : [mode, mode + "-mp4"]);
      for (const item of items) {
        expect(cachedFor(item.mediaSourceData.data, mode)).toBe(true);
        expect(cachedFor(item.mediaSourceData.data, "native")).toBe(false);
      }
    }
  }
});

test("preserves native codecs for limits, non-music content and native mode", async () => {
  for (const quality of ["preview", "smart_preview", "lq", "nq"]) {
    expect(await requestFormat("flac", [song()], available, quality, async c => c)).toBe(available);
  }
  expect(await requestFormat("flac", [{ data: { type: "episode" } }], available, "lossless", async c => c)).toBe(available);
  expect(await requestFormat("native", [song()], available, "lossless", async c => c)).toBe(available);
});

test("falls back only once when the chosen format is unavailable", async () => {
  const calls: string[][] = [];
  const result = await requestFormat("mp3", [song()], available, "lossless", async c => {
    calls.push(c);
    if (c.length === 1) throw Error("not available");
    return "aac";
  });
  expect(result).toBe("aac");
  expect(calls).toEqual([["mp3"], available]);
});

test("reports the returned codec and measured bitrate without inventing a bitrate", () => {
  expect(describeStream({ codec: "flac-mp4" })).toBe("FLAC");
  expect(describeStream({ codec: "aac-mp4", bitrateInKbps: 256 })).toBe("AAC · 256 кбит/с");
  expect(describeStream({ codec: "mp3", bitrate: 320000 })).toBe("MP3 · 320 кбит/с");
  expect(describeStream({ codec: "unknown" })).toBeUndefined();
});

test("does not retry a refused request with another codec", async () => {
  let attempts = 0;
  const failure = { cause: { statusCode: 403 } };
  await expect(requestFormat("flac", [song()], available, "lossless", async () => {
    attempts++;
    throw failure;
  })).rejects.toBe(failure);
  expect(attempts).toBe(1);
});
