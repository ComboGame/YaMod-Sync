import { expect, test } from "bun:test";
import { readFkCatalog, restoreAlbum, restoreSearch, restoreTrackData } from "./restoration";

const original = "25427167";
const archive = "600000001000231";
const source = { sources: [{
  tracksStorages: [{
    urlTemplate: "raw.githubusercontent.com/fcensor-data/FkCensorData_16/refs/heads/main/tracks/%%",
    trackIds: [{ id: archive, durationMs: 238972 }],
  }],
  tracks: { [archive]: { title: "Номера", artists: [{ id: 3313381, name: "ЛСП" }] } },
  albums: { 18298826: { volumes: [["25427164", "25427165", "25427166", archive, "25427168"]] } },
}] };

test("uses the original Yandex ID for the archived Номера and restores fourth place in ЁП", () => {
  const { audio, tracks, albums } = readFkCatalog(source);
  expect(audio.get(original)?.url).toEndWith("/" + archive);
  expect(audio.has(archive)).toBe(false);
  const album = { id: 18298826, title: "ЁП", trackCount: 4, volumes: [
    [{ id: "25427164" }, { id: "25427165" }, { id: "25427166" }, { id: "25427168" }],
  ] };
  const result = restoreAlbum(album, tracks, albums.get(album.id), true);
  expect(result).toMatchObject({ trackCount: 5, volumes: [[
    { id: "25427164" }, { id: "25427165" }, { id: "25427166" },
    { id: original, title: "Номера", albums: [{ id: 18298826, trackPosition: { index: 4, volume: 1 } }] },
    { id: "25427168" },
  ]] });
  expect(restoreAlbum(result, tracks, albums.get(album.id), true)).toMatchObject({ trackCount: 5 });
});

test("adds searchable archive tracks once and keeps the archive metadata on no-rights rows", () => {
  const { tracks } = readFkCatalog(source);
  const response = { results: [] };
  const result = restoreSearch(response, { text: "LSP Номера", filter: "track" }, tracks.values());
  expect(result).toMatchObject({ results: [{ type: "track", track: { id: original, title: "Номера" } }] });
  expect(restoreSearch(result, { text: "ЛСП Номера" }, tracks.values())).toBe(result);
  expect(restoreSearch(response, { text: "ЛСП Номера", filter: "book" }, tracks.values())).toBe(response);
  const unavailable = restoreTrackData({ id: original, available: false, error: "no-rights", albums: [] }, tracks.get(original)!);
  expect(unavailable).toMatchObject({ durationMs: 238972, albums: [{ title: "ЁП" }] });
  expect(unavailable).not.toHaveProperty("error");
});
