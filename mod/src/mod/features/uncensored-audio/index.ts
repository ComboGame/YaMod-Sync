import { getSyncState } from "../yandex-sync/controller";
import {
  CATALOG_URL, ENABLED_KEY, MANUAL_KEY, RKN_DISCLAIMER, RKN_INDEX_URL, VOLNA_CATALOG_URL, WAVE_KEY,
  catalogAudio, manualAudio, record, rknAudio, type ArchiveAudio,
} from "./catalog";
import { createAudioReplacement, nativeTrackId } from "./playback";
import { createArchiveWave } from "./wave";

const RETRY_MS = 60_000;
const REFRESH_MS = 12 * 60 * 60 * 1000;
const MAX_CATALOG_BYTES = 2_000_000;

let enabled: boolean | undefined;
let manual: Map<string, string> | undefined;
let catalog = new Map<string, string>();
let blocked = new Map<string, ArchiveAudio>();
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
  ]).then((results) => {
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
  return ids.map((id) => blocked.get(id)).find(Boolean);
}

function isArchivedTrack(value: unknown): boolean {
  const track = record(value);
  return allowed() && Boolean(blockedArchive([track?.id, track?.realId].flatMap(nativeTrackId)));
}

function trackDisclaimers(value: unknown): unknown {
  const disclaimers = record(value)?.disclaimers;
  return isArchivedTrack(value) && Array.isArray(disclaimers)
    ? disclaimers.filter((item) => item !== RKN_DISCLAIMER)
    : disclaimers;
}

const fillWave = createArchiveWave();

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
  addToWave<T>(entities: T[], contextData: unknown, batch: unknown) {
    if (!allowed() || waveEnabled === false) return entities;
    void refreshCatalog();
    return fillWave(entities, contextData, batch, [...blocked.keys()]);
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
