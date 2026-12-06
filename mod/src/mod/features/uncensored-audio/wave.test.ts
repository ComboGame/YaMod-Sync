import { expect, test } from "bun:test";
import { createArchiveWave, favoriteArchiveIds } from "./wave";

test("archive rotation requires a track or artist like and honors track dislikes", () => {
  const likedTracks = new Set(["2"]);
  const likedArtists = new Set(["30"]);
  const dislikedTracks = new Set(["4"]);
  const library = {
    isTrackLiked: (id: string) => likedTracks.has(id),
    isTrackDisliked: (id: string) => dislikedTracks.has(id),
    isArtistLiked: (id: string) => likedArtists.has(id),
  };
  const catalog = [
    { id: "1", artistIds: ["10"] },
    { id: "2" },
    { id: "3", artistIds: ["31", "30"] },
    { id: "4", artistIds: ["30"] },
  ];
  expect(favoriteArchiveIds(catalog, undefined)).toEqual([]);
  expect(favoriteArchiveIds(catalog, {
    ...library,
    isTrackLiked: () => { throw new Error("library disposed"); },
  })).toEqual([]);
  expect(favoriteArchiveIds(catalog, library)).toEqual(["2", "3"]);
  likedTracks.delete("2");
  likedArtists.clear();
  expect(favoriteArchiveIds(catalog, library)).toEqual([]);
});

test("adds one archive track after the first recommendation, without duplicating a returned ID or changing the native batch", () => {
  const fill = createArchiveWave();
  const wave = { meta: { session: { wave: { seeds: ["user:onyourwave"] } } } };
  const first = { meta: { id: "1:77" } };
  const second = { meta: { id: "2" } };
  const batch = [first, second];
  const next = fill(batch, wave, "batch-1", ["1", "3", "4"]);

  expect(next).toEqual([
    first, { type: "music", meta: { id: "3" }, loadEntityMeta: true, fromCurrentContext: false, ymsyncArchiveWave: true }, second,
  ]);
  expect(next[0]).toBe(first);
  expect(fill(batch, wave, "batch-1", ["3", "4"])).toBe(batch);
  expect(fill(batch, wave, "batch-2", ["3", "4"])[1]?.meta.id).toBe("4");
});

test("respects the explicit setting and leaves other presets and empty batches alone", () => {
  const fill = createArchiveWave();
  const batch = [{ meta: { id: "1" } }];
  const wave = { allowExplicit: false, meta: { session: { wave: { seeds: ["user:onyourwave"] } } } };
  const preset = { meta: { session: { wave: { seeds: ["genre:rock"] } } } };
  expect(fill(batch, wave, "batch", ["3"])).toBe(batch);
  expect(fill(batch, preset, "batch", ["3"])).toBe(batch);
  expect(fill([], { ...wave, allowExplicit: true }, "batch", ["3"])).toEqual([]);
});
