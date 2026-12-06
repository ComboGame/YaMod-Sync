import { getSyncState } from "../yandex-sync/controller";
import {
  CATALOG_URL, ENABLED_KEY, MANUAL_KEY, RKN_DISCLAIMER, RKN_INDEX_URL, VOLNA_CATALOG_URL, WAVE_KEY,
  catalogAudio, manualAudio, record, rknAudio, type ArchiveAudio,
} from "./catalog";
import { createAudioReplacement, nativeTrackId } from "./playback";
import { createArchiveWave, favoriteArchiveIds, type FavoriteLibrary } from "./wave";
import {
  FK_CATALOG_URL, playableTrack, readFkCatalog, restoreAlbum, restoreSearch, restoreTrackData, trackMetadata, withoutArchiveModal,
  type RestoredTrack,
} from "./restoration";
import verified from "./verified-tracks.json";
import { ARTIST_AUDIO_ORIGIN, artistAudio } from "./artist-audio";

const RETRY_MS = 60_000;
const REFRESH_MS = 12 * 60 * 60 * 1000;
const MAX_CATALOG_BYTES = 2_000_000;
const FACE_TRACK_ID = "600000827773560";
const FACE_ALBUM_ID = 2000001000;
const faceArtists = [{ id: "305418", name: "FACE" }];
const faceAlbum = { id: FACE_ALBUM_ID, title: "ПРОКЛЯТАЯ ПЕЧАТЬ", trackCount: 1 };
const faceTrack: RestoredTrack = {
  id: FACE_TRACK_ID, title: "Суицид", artists: faceArtists, durationMs: 139_000, synthetic: true,
  albums: [{ ...faceAlbum, trackPosition: { volume: 1, index: 5 } }],
};
const faceAudio: ArchiveAudio = {
  url: new URL(`tracks/${FACE_TRACK_ID}`, VOLNA_CATALOG_URL).href, kind: "volna", codec: "mp3",
};

let enabled: boolean | undefined;
let manual: Map<string, string> | undefined;
let catalog = new Map<string, string>();
let blocked = new Map<string, ArchiveAudio>();
let fk = readFkCatalog(undefined);
let restored = new Map<string, RestoredTrack>();
let library: FavoriteLibrary | undefined;
const officialAudio = new Map<string, ArchiveAudio>();
const verifiedTracks = verified.flatMap((row) => {
  const track = trackMetadata(row);
  if (track && artistAudio.has(track.id)) {
    const kind = row.disclaimers?.includes(RKN_DISCLAIMER) ? "rkn" : "artist";
    officialAudio.set(track.id, { url: `${ARTIST_AUDIO_ORIGIN}/${track.id}`, kind, codec: "mp3" });
  }
  return track ? [track] : [];
});
let waveEnabled: boolean | undefined;
let loading: Promise<void> | undefined;
let nextRefresh = 0;

const allowed = () => enabled === true && getSyncState().session === "stopped";

async function fetchCatalog(url: string): Promise<unknown> {
  const response = await fetch(url, {
    credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal: AbortSignal.timeout(4500),
  });
  if (!response.ok || Number(response.headers.get("content-length")) > MAX_CATALOG_BYTES) {
    void response.body?.cancel().catch(() => {});
    throw new Error("Список замен недоступен");
  }
  const json = await response.text();
  if (json.length > MAX_CATALOG_BYTES) throw new Error("Слишком большой список замен");
  return JSON.parse(json);
}

function refreshCatalog(): Promise<void> | undefined {
  if (loading) return loading;
  if (Date.now() < nextRefresh) return;

  loading = Promise.allSettled([
    fetchCatalog(CATALOG_URL).then((value) => { catalog = catalogAudio(value); }),
    Promise.all([fetchCatalog(RKN_INDEX_URL), fetchCatalog(VOLNA_CATALOG_URL)]).then(([index, value]) => {
      blocked = rknAudio(index, value);
    }),
    fetchCatalog(FK_CATALOG_URL).then((value) => { fk = readFkCatalog(value); }),
  ]).then((results) => {
    restored = new Map(fk.tracks);
    restored.set(FACE_TRACK_ID, faceTrack);
    for (const track of verifiedTracks) {
      if (!blocked.has(track.id) && !fk.audio.has(track.id) && !officialAudio.has(track.id)) continue;
      const fallback = restored.get(track.id);
      restored.set(track.id, { ...track, albums: track.albums.length ? track.albums : fallback?.albums ?? [] });
    }
    nextRefresh = Date.now() + (results.every((result) => result.status === "fulfilled") ? REFRESH_MS : RETRY_MS);
    loading = undefined;
  });
  return loading;
}

async function lookup(ids: readonly string[]): Promise<ArchiveAudio | undefined> {
  const findOverride = () => ids.map((id) => manual?.get(id)).find(Boolean);
  const override = findOverride();
  if (override) return { url: override, kind: "manual", codec: "mp3" };
  const update = refreshCatalog();
  if (catalog.size === 0) await update;
  const updatedOverride = findOverride();
  if (updatedOverride) return { url: updatedOverride, kind: "manual", codec: "mp3" };
  const url = ids.map((id) => catalog.get(id)).find(Boolean);
  return url ? { url, kind: "fckcensor", codec: "mp3" } : undefined;
}

function blockedArchive(ids: readonly string[]) {
  return ids.map((id) => id === FACE_TRACK_ID ? faceAudio :
    blocked.get(id) ?? officialAudio.get(id) ?? (restored.has(id) ? fk.audio.get(id) : undefined)).find(Boolean);
}

function isArchivedTrack(value: unknown): boolean {
  const track = record(value);
  return allowed() && Boolean(blockedArchive([track?.id, track?.realId].flatMap(nativeTrackId)));
}

function trackDisclaimers(value: unknown): unknown {
  const track = record(value);
  return track?.available === false && isArchivedTrack(value) ? withoutArchiveModal(track.disclaimers) : track?.disclaimers;
}

const fillWave = createArchiveWave();

async function restoreCatalogIfNeeded() {
  if (!allowed()) return false;
  const request = refreshCatalog();
  if (!restored.size) await request;
  return allowed();
}

function archiveMetadata(id: unknown) {
  const canonical = nativeTrackId(id)[0];
  return canonical ? restored.get(canonical) : undefined;
}

function albumFromId(id: unknown) {
  if (typeof id !== "string") return undefined;
  return Number(id.split(":")[1]) || undefined;
}

function localAlbum(id: number, rich: boolean) {
  if (id === FACE_ALBUM_ID) {
    return restoreAlbum({
      ...faceAlbum, artists: faceArtists, volumes: [], type: "ep", metaType: "music", available: true,
      availableForPremiumUsers: true, availableForOptions: [], year: 2015, releaseDate: "2015-10-30",
    }, restored, [["", "", "", "", FACE_TRACK_ID]], rich);
  }
  const album = fk.localAlbums.get(id);
  if (!album?.trackCount) return;
  return restoreAlbum({
    ...album, type: album.trackCount === 1 ? "single" : "album", metaType: "music", available: true,
    availableForPremiumUsers: true, availableForOptions: [], year: Number(album.releaseDate.slice(0, 4)) || undefined,
  }, restored, fk.albums.get(id), rich);
}

const probeCache = new Map<string, { until: number; ready: Promise<boolean> }>();

function probe(url: string): Promise<boolean> {
  const cached = probeCache.get(url);
  if (cached && cached.until > Date.now()) return cached.ready;
  if (probeCache.size >= 256) probeCache.delete(probeCache.keys().next().value!);
  const ready = fetch(url, {
    method: "HEAD", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal: AbortSignal.timeout(2000),
  }).then((response) =>
    response.ok && /^(?:audio\/|application\/octet-stream\b)/i.test(response.headers.get("content-type") ?? ""),
  ).catch(() => false);
  probeCache.set(url, { until: Date.now() + RETRY_MS, ready });
  return ready;
}

export const archivePlayback = {
  ...createAudioReplacement(allowed, lookup, probe, blockedArchive),
  isArchivedTrack,
  trackDisclaimers,
  updateLibrary(value: FavoriteLibrary | undefined) { library = value; },
  async restoreAlbum(request: { albumId?: number; page?: number }, native: () => Promise<unknown>, rich: boolean) {
    if (!await restoreCatalogIfNeeded() || Number(request.page ?? 0) > 0) return native();
    const id = Number(request.albumId);
    const local = localAlbum(id, rich);
    if (local) return local;
    const value = await native();
    return allowed() ? restoreAlbum(value, restored, fk.albums.get(id), rich) : value;
  },
  async restoreAlbumWithEtag(
    request: { albumId?: number; ifNoneMatch?: string; page?: number },
    native: (request: unknown) => Promise<{ notModified?: boolean; data?: unknown }>,
  ) {
    if (!await restoreCatalogIfNeeded() || Number(request.page ?? 0) > 0) return native(request);
    const id = Number(request.albumId);
    const local = localAlbum(id, false);
    if (local) return { notModified: false, data: local };
    const relevant = fk.albums.has(id) || [...restored.values()].some((row) => row.albums.some((album) => album.id === id));
    if (!relevant) return native(request);
    const response = await native(request.ifNoneMatch ? { ...request, ifNoneMatch: undefined } : request);
    return response.notModified || !allowed() ? response
      : { ...response, data: restoreAlbum(response.data, restored, fk.albums.get(id), false) };
  },
  async restoreSearch(value: unknown, request: unknown) {
    return await restoreCatalogIfNeeded() ? restoreSearch(value, request, restored.values()) : value;
  },
  async restoreArtist(value: unknown, request: unknown) {
    const data = record(value);
    const params = record(request);
    if (!data || !Array.isArray(data.tracks) || Number(params?.page ?? 0) > 0 || !await restoreCatalogIfNeeded()) return value;
    const artist = nativeTrackId(params?.artistId)[0];
    if (!artist) return value;
    const tracks = data.tracks;
    const seen = new Set(tracks.map((row) => nativeTrackId(record(row)?.id)[0]));
    const added = [...restored.values()].filter((row) => !seen.has(row.id) && row.artists.some(({ id }) => id === artist)).slice(0, 15);
    return added.length ? { ...data, tracks: [...added.map((row) => playableTrack(row)), ...tracks] } : value;
  },
  async restoreTracks(request: { trackIds?: unknown[] }, native: (request: unknown) => Promise<unknown>) {
    if (!await restoreCatalogIfNeeded() || !Array.isArray(request.trackIds)) return native(request);
    const nativeIds = request.trackIds.filter((id) => !archiveMetadata(id)?.synthetic);
    const rows = nativeIds.length ? await native({ ...request, trackIds: nativeIds }) : [];
    if (!Array.isArray(rows) || !allowed()) return rows;
    const requested = new Map(request.trackIds.flatMap((id) => nativeTrackId(id).map((key) => [key, id] as const)));
    const seen = new Set<string>();
    const result = rows.map((row) => {
      const id = nativeTrackId(record(row)?.id)[0];
      if (id) seen.add(id);
      const track = archiveMetadata(id);
      return track ? restoreTrackData(row, track, albumFromId(requested.get(track.id))) : row;
    });
    for (const [id, requestId] of requested) {
      const track = archiveMetadata(id);
      if (track && !seen.has(id)) result.push(restoreTrackData(undefined, track, albumFromId(requestId)));
    }
    return result;
  },
  async restoreTrackPage(request: { trackId?: unknown; albumId?: number }, native: () => Promise<unknown>) {
    if (!await restoreCatalogIfNeeded()) return native();
    const track = archiveMetadata(request.trackId);
    if (!track) return native();
    const output = track.synthetic ? undefined : await native();
    if (!allowed()) return output;
    const data = record(output);
    return { similarTracks: [], otherVersions: [], aliases: [], ...data, track: restoreTrackData(data?.track, track, request.albumId) };
  },
  addToWave<T>(entities: T[], contextData: unknown, batch: unknown) {
    if (!allowed() || waveEnabled === false) return entities;
    void refreshCatalog();
    const ids = new Set([...blocked.keys(), ...[...restored.values()].filter((row) => !row.synthetic).map((row) => row.id)]);
    const favorites = favoriteArchiveIds([...ids].map((id) => ({
      id, artistIds: restored.get(id)?.artists.map((artist) => artist.id),
    })), library);
    return fillWave(entities, contextData, batch, favorites);
  },
};

window.__ymsyncAudio = archivePlayback;

window.yandexMusicMod.onStorageChanged((key, value) => {
  if (key === ENABLED_KEY) {
    enabled = value === true;
    if (enabled) void refreshCatalog();
  }
  if (key === MANUAL_KEY) manual = manualAudio(value);
  if (key === WAVE_KEY) waveEnabled = value !== false;
});

void window.yandexMusicMod.getStorageValue(ENABLED_KEY).then((value) => {
  enabled ??= value === true;
  if (enabled) void refreshCatalog();
}).catch(() => {});
void window.yandexMusicMod.getStorageValue(MANUAL_KEY).then((value) => {
  manual ??= manualAudio(value);
}).catch(() => {});
void window.yandexMusicMod.getStorageValue(WAVE_KEY).then((value) => {
  waveEnabled ??= value !== false;
}).catch(() => {});
