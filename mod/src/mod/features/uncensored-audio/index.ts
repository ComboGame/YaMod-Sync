import { getSyncState } from "../yandex-sync/controller";
import { CATALOG_URL, ENABLED_KEY, MANUAL_KEY, catalogAudio, manualAudio } from "./catalog";
import { createAudioReplacement } from "./playback";

const RETRY_MS = 60_000;
const REFRESH_MS = 12 * 60 * 60 * 1000;
const MAX_CATALOG_BYTES = 2_000_000;

let enabled: boolean | undefined;
let manual: Map<string, string> | undefined;
let catalog = new Map<string, string>();
let loading: Promise<void> | undefined;
let nextRefresh = 0;

const allowed = () => enabled === true && getSyncState().session === "stopped";

function refreshCatalog(): Promise<void> | undefined {
  if (loading) return loading;
  if (Date.now() < nextRefresh) return;

  loading = (async () => {
    try {
      const response = await fetch(CATALOG_URL, {
        credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal: AbortSignal.timeout(2500),
      });
      if (!response.ok || Number(response.headers.get("content-length")) > MAX_CATALOG_BYTES) {
        void response.body?.cancel().catch(() => {});
        throw new Error("Список замен недоступен");
      }
      const json = await response.text();
      if (json.length > MAX_CATALOG_BYTES) throw new Error("Слишком большой список замен");
      catalog = catalogAudio(JSON.parse(json));
      nextRefresh = Date.now() + REFRESH_MS;
    } catch {
      nextRefresh = Date.now() + RETRY_MS;
    } finally {
      loading = undefined;
    }
  })();
  return loading;
}

async function lookup(ids: readonly string[]): Promise<string | undefined> {
  const findOverride = () => ids.map((id) => manual?.get(id)).find(Boolean);
  const override = findOverride();
  if (override) return override;
  const update = refreshCatalog();
  if (catalog.size === 0) await update;
  return findOverride() ?? ids.map((id) => catalog.get(id)).find(Boolean);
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

window.__ymsyncAudio = createAudioReplacement(allowed, lookup, probe);

window.yandexMusicMod.onStorageChanged((key, value) => {
  if (key === ENABLED_KEY) {
    enabled = value === true;
    if (enabled) void refreshCatalog();
  }
  if (key === MANUAL_KEY) manual = manualAudio(value);
});

void window.yandexMusicMod.getStorageValue(ENABLED_KEY).then((value) => {
  enabled ??= value === true;
  if (enabled) void refreshCatalog();
}).catch(() => {});
void window.yandexMusicMod.getStorageValue(MANUAL_KEY).then((value) => {
  manual ??= manualAudio(value);
}).catch(() => {});
