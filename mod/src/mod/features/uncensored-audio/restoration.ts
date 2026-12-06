import { audioUrl, record, type ArchiveAudio } from "./catalog";
import { nativeTrackId } from "./playback";

type Artist = { id: string; name: string };
type Album = { id: number; title: string; trackCount: number; coverUri?: string; trackPosition?: { volume: number; index: number } };
type LocalAlbum = Album & { artists: Artist[]; releaseDate: string; volumes: unknown[][] };
export type RestoredTrack = {
  id: string;
  title: string;
  artists: Artist[];
  durationMs: number;
  albums: Album[];
  coverUri?: string;
  version?: string;
  synthetic: boolean;
};

const FK_ROOT = "https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/";
export const FK_CATALOG_URL = FK_ROOT + "list_v2.json";
const KNOWN_ALBUMS = new Map<number, Album>([[18298826, { id: 18298826, title: "ЁП", trackCount: 12 }]]);
// This archive copy predates discovery of the original Yandex track ID.
const TRACK_ALIASES: Record<string, string> = { "600000001000231": "25427167" };

const text = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 240) : "";
const idOf = (value: unknown) => nativeTrackId(value)[0];
const entries = (value: unknown) => Object.entries(record(value) ?? {});
const refs = (value: unknown) => Array.isArray(value) ? value : [];
const canonicalId = (id: string) => TRACK_ALIASES[id] ?? id;

function artistsFrom(value: unknown): Artist[] {
  return refs(value).flatMap((value): Artist[] => {
    const artist = record(value);
    const id = idOf(artist?.id);
    const name = text(artist?.name);
    return id && name ? [{ id, name }] : [];
  });
}

export function trackMetadata(value: unknown, fallbackId?: string): RestoredTrack | undefined {
  const raw = record(value);
  const id = idOf(raw?.id) ?? fallbackId;
  const title = text(raw?.title);
  const durationMs = Number(raw?.durationMs);
  const artists = artistsFrom(raw?.artists);
  if (!id || !title || artists.length === 0 || !Number.isFinite(durationMs) || durationMs <= 0) return;
  const albums = refs(raw?.albums).flatMap((value): Album[] => {
    const album = record(value);
    const id = Number(album?.id);
    const title = text(album?.title);
    if (!Number.isSafeInteger(id) || id <= 0 || !title) return [];
    const pos = record(album?.trackPosition);
    const volume = Number(pos?.volume);
    const index = Number(pos?.index);
    const trackPosition = Number.isSafeInteger(volume) && volume > 0 && Number.isSafeInteger(index) && index > 0
      ? { volume, index } : undefined;
    return [{ id, title, trackCount: Number(album?.trackCount) || 0, coverUri: text(album?.coverUri) || undefined, trackPosition }];
  });
  return { id, title, artists, durationMs, albums, coverUri: text(raw?.coverUri) || undefined,
    version: text(raw?.version) || undefined, synthetic: id.startsWith("60000000") && id.length === 15 };
}

export function readFkCatalog(value: unknown) {
  const tracks = new Map<string, RestoredTrack>();
  const audio = new Map<string, ArchiveAudio>();
  const albums = new Map<number, string[][]>();
  const localAlbums = new Map<number, LocalAlbum>();
  for (const entry of refs(record(value)?.sources)) {
    const source = record(entry);
    const durations = new Map<string, number>();
    for (const value of refs(source?.tracksStorages)) {
      const store = record(value);
      const template = text(store?.urlTemplate);
      if (!template.endsWith("/%%")) continue;
      const add = (trackId: unknown, raw: unknown) => {
        const id = idOf(trackId);
        const item = record(raw);
        const address = text(item?.url ?? (typeof raw === "string" ? raw : undefined));
        if (!id) return;
        const output = address && !/^\d+$/.test(address) ? address : template.replace("%%", address || id);
        const url = audioUrl(output.includes("://") ? output : "https://" + output);
        if (!url || !/^https:\/\/raw\.githubusercontent\.com\/fcensor-data\/FkCensorData_\d{2}\/(?:refs\/heads\/)?main\/tracks\/[1-9]\d{0,19}$/.test(url)) return;
        audio.set(canonicalId(id), { url, kind: "fckcensor", codec: item?.codec === "aac" ? "aac" : "mp3" });
        const duration = Number(item?.durationMs);
        if (Number.isFinite(duration) && duration > 0) durations.set(id, duration);
      };
      for (const item of refs(store?.trackIds)) add(record(item)?.id ?? item, item);
      for (const [id, item] of entries(store?.tracks)) add(id, item);
    }
    for (const [id, item] of entries(source?.albums)) {
      const albumId = Number(id);
      if (!Number.isSafeInteger(albumId) || albumId <= 0) continue;
      const info = record(item);
      const volumes = refs(info?.volumes).map((volume) => refs(volume).map((track) => canonicalId(idOf(record(track)?.id ?? track) ?? "")));
      if (volumes.length) albums.set(albumId, volumes);
      const title = text(info?.title);
      const artists = artistsFrom(info?.artists);
      if (/^2000000\d{3}$/.test(id) && title && artists.length && volumes.length) {
        const coverUri = text(info?.coverUri);
        localAlbums.set(albumId, { id: albumId, title, artists, trackCount: 0, volumes: [],
          coverUri: coverUri === FK_ROOT.slice(8) + "covers/" + id + ".png" ? coverUri : undefined,
          releaseDate: text(info?.releaseDate) });
      }
    }
    for (const [id, value] of entries(source?.tracks)) {
      const row = record(value);
      const trackId = idOf(canonicalId(id));
      const track = trackMetadata({ ...row, id: trackId, durationMs: row?.durationMs ?? durations.get(id) });
      if (track && audio.has(track.id)) tracks.set(track.id, track);
    }
  }
  for (const [id, album] of localAlbums) {
    album.trackCount = (albums.get(id) ?? []).flat().filter((track) => tracks.has(track)).length;
  }
  for (const [albumId, { title, trackCount, coverUri }] of [...KNOWN_ALBUMS, ...localAlbums]) {
    albums.get(albumId)?.forEach((volume, disc) => volume.forEach((id, index) => {
      const track = tracks.get(id);
      if (track && !track.albums.some((album) => album.id === albumId)) {
        track.albums.push({ id: albumId, title, trackCount, coverUri, trackPosition: { volume: disc + 1, index: index + 1 } });
      }
    }));
  }
  return { tracks, audio, albums, localAlbums };
}

export function playableTrack(track: RestoredTrack, preferredAlbum?: number) {
  const albums = preferredAlbum
    ? [...track.albums].sort((a, b) => Number(b.id === preferredAlbum) - Number(a.id === preferredAlbum))
    : track.albums;
  return {
    ...track,
    type: "music", realId: track.id, available: false, availableForPremiumUsers: true,
    explicit: true, contentWarning: "explicit", artists: track.artists.map((artist) => ({ ...artist, available: true })),
    albums: albums.map((album) => ({ ...album, type: "album", available: true, artists: [] })),
  };
}

export function restoreTrackData(value: unknown, restored: RestoredTrack, albumId?: number) {
  const native = record(value);
  if (native?.available === true) return value;
  const archive = playableTrack(restored, albumId);
  if (!native) return archive;
  const { error: _error, ...existing } = native;
  return {
    ...existing, ...archive,
    artists: refs(native.artists).length ? native.artists : archive.artists,
    albums: archive.albums.length ? archive.albums : native.albums,
    coverUri: text(native.coverUri) || archive.coverUri,
    disclaimers: native.disclaimers,
  };
}

export function restoreAlbum(value: unknown, tracks: Map<string, RestoredTrack>, order: string[][] | undefined, rich: boolean) {
  const album = record(value);
  const id = Number(album?.id);
  if (!album || !Number.isSafeInteger(id)) return value;
  const nativeVolumes = refs(album.volumes);
  let hasArchive = false;
  const volumes = nativeVolumes.map((v) => refs(v).map((row) => {
    const track = tracks.get(idOf(record(row)?.id ?? row) ?? "");
    if (!track) return row;
    hasArchive = true;
    return rich ? restoreTrackData(row, track, id) : row;
  }));
  const existing = new Set(volumes.flatMap((v) => v.map((t) => idOf(record(t)?.id ?? t))));
  const insert = (track: RestoredTrack, disc: number, position: number) => {
    if (existing.has(track.id) || disc < 0 || disc > 20 || position < 0 || position > 999) return;
    while (volumes.length <= disc) volumes.push([]);
    const metadata = { id, title: text(album.title), trackCount: Number(album.trackCount) || 0,
      coverUri: text(album.coverUri), trackPosition: { volume: disc + 1, index: position + 1 } };
    const patched = { ...track, albums: [metadata, ...track.albums.filter((a) => a.id !== id)] };
    volumes[disc]!.splice(position, 0, rich ? playableTrack(patched, id) : { id: track.id, albumId: id });
    existing.add(track.id);
    hasArchive = true;
  };
  for (const [disc, volume] of (order ?? []).entries()) {
    for (const [index, trackId] of volume.entries()) {
      const track = tracks.get(trackId);
      if (track) insert(track, disc, index);
    }
  }
  const positioned = [...tracks.values()].flatMap((track) => track.albums
    .filter((album) => album.id === id && album.trackPosition)
    .map((album) => ({ track, position: album.trackPosition! })))
    .sort((a, b) => a.position.volume - b.position.volume || a.position.index - b.position.index);
  for (const { track, position } of positioned) insert(track, position.volume - 1, position.index - 1);
  const size = volumes.reduce((sum, volume) => sum + volume.length, 0);
  if (!hasArchive) return value;
  return { ...album, available: true, availableForPremiumUsers: true, volumes,
    disclaimers: album.available === false ? withoutArchiveModal(album.disclaimers) : album.disclaimers,
    trackCount: Math.max(Number(album.trackCount) || 0, size) };
}

export function withoutArchiveModal(value: unknown): unknown {
  return Array.isArray(value) ? value.filter((item) => typeof item !== "string" ||
    (item !== "modal" && !item.startsWith("modal:"))) : value;
}

const normalized = (name: string) => name.toLowerCase().replaceAll("ё", "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function restoreSearch(value: unknown, request: unknown, catalog: Iterable<RestoredTrack>) {
  const response = record(value);
  const query = record(request);
  if (!response || !query || (query.page != null && Number(query.page) !== 0) ||
      (query.filter && query.filter !== "track" && query.filter !== "top")) return value;
  const terms = normalized(text(query.text)).split(" ").filter(Boolean);
  if (terms.join("").length < 3) return value;
  const results = refs(response.results);
  const existing = new Set(results.map((item) => idOf(record(record(item)?.track)?.id)));
  const matching = [...catalog].filter((track) => {
    if (existing.has(track.id)) return false;
    const names = normalized(track.artists.map((a) => a.name).join(" "));
    const title = normalized(track.title);
    const haystack = (title + " " + names + (names.includes("лсп") ? " lsp" : "")).split(" ");
    return terms.every((term) => haystack.some((word) => word.startsWith(term))) &&
      (terms.some((term) => title.split(" ").some((word) => word.startsWith(term))) || names === terms.join(" "));
  }).slice(0, 8);
  if (!matching.length) return value;
  return { ...response, results: [...matching.map((track) => ({ type: "track", track: playableTrack(track) })), ...results] };
}
