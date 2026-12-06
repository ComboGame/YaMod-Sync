const DATA_ROOT = "https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/";
export const CATALOG_URL = DATA_ROOT + "list_v2.json";
const AUDIO_ROOT = DATA_ROOT + "tracks/";
const VOLNA_ROOT = "https://raw.githubusercontent.com/Kamilhik/Volna-Uncensored-Data/main/";
export const VOLNA_CATALOG_URL = VOLNA_ROOT + "catalog.json";
export const RKN_INDEX_URL = VOLNA_ROOT + "rkn-index.json";
export const ENABLED_KEY = "uncensoredAudio/enabled";
export const MANUAL_KEY = "uncensoredAudio/manual";
export const WAVE_KEY = "uncensoredAudio/wave";
export const RKN_DISCLAIMER = "modal:65256e7f0ec8594f3459e3fa";

export type ArchiveAudio = {
  url: string;
  kind: "fckcensor" | "rkn" | "manual" | "artist" | "volna";
  codec: "mp3" | "aac";
};

export function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function numericId(value: unknown): string | null {
  if (typeof value !== "string" && !Number.isSafeInteger(value)) return null;
  const id = String(value).trim();
  return /^[1-9]\d{0,19}$/.test(id) ? id : null;
}

export function trackId(value: string): string | null {
  const id = numericId(value);
  if (id) return id;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || !/^music\.yandex\.(ru|com|kz|by|uz)$/.test(url.hostname) ||
        url.username || url.password || url.port) return null;
    return numericId(url.pathname.match(/^\/(?:album\/\d+\/)?track\/(\d+)\/?$/)?.[1]);
  } catch {
    return null;
  }
}

export function audioUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash ||
        !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(url.hostname) ||
        /\.(localhost|local|internal|test|invalid)$/.test(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function manualAudio(value: unknown): Map<string, string> {
  const entries = new Map<string, string>();
  for (const [key, address] of Object.entries(record(value) ?? {})) {
    const id = numericId(key);
    const url = audioUrl(address);
    if (id && url) entries.set(id, url);
  }
  return entries;
}

function upstreamAudio(value: unknown, template: unknown): string | null {
  const ref = record(value)?.url ?? value;
  if (typeof ref !== "string" && typeof ref !== "number") return null;
  let url = String(ref);
  if (!url.includes("://") && typeof template === "string" && template.includes("%%")) {
    url = template.replace("%%", url);
  }
  if (!url.includes("://")) url = "https://" + url;
  const canonical = audioUrl(url);
  // The downloaded list can select files from its own repository.
  return canonical?.startsWith(AUDIO_ROOT) && /^[1-9]\d{0,19}$/.test(canonical.slice(AUDIO_ROOT.length))
    ? canonical : null;
}

export function catalogAudio(value: unknown): Map<string, string> {
  const sources = record(value)?.sources;
  if (!Array.isArray(sources)) throw new Error("Неверный формат списка замен");
  const entries = new Map<string, string>();
  for (const source of sources) {
    const storages = record(source)?.tracksStorages;
    if (!Array.isArray(storages)) continue;
    for (const storage of storages) {
      const data = record(storage);
      if (!data) continue;
      const add = (track: unknown, audio: unknown) => {
        const id = numericId(track);
        if (!id || entries.has(id)) return;
        const url = upstreamAudio(audio, data.urlTemplate);
        if (url) entries.set(id, url);
      };
      for (const [id, audio] of Object.entries(record(data.tracks) ?? {})) add(id, audio);
      if (Array.isArray(data.trackIds)) {
        for (const item of data.trackIds) {
          const id = record(item)?.id ?? item;
          add(id, id);
        }
      }
    }
  }
  return entries;
}

export function rknAudio(index: unknown, catalog: unknown): Map<string, ArchiveAudio> {
  const indexTracks = record(index)?.tracks;
  const catalogTracks = record(catalog)?.tracks;
  if (!Array.isArray(indexTracks) || !Array.isArray(catalogTracks)) throw new Error("Неверный формат архива РКН");

  const confirmed = new Set(indexTracks.flatMap((entry) => {
    const track = record(entry);
    const id = numericId(track?.id);
    return id && track?.available === false && track.audio &&
      Array.isArray(track.disclaimers) && track.disclaimers.includes(RKN_DISCLAIMER) ? [id] : [];
  }));
  const entries = new Map<string, ArchiveAudio>();
  for (const entry of catalogTracks) {
    const track = record(entry);
    const id = numericId(track?.id);
    if (!id || !confirmed.has(id) || track?.synthetic !== false) continue;

    const url = audioUrl(track.url);
    if (!url || !url.endsWith("/tracks/" + id)) continue;
    const root = url.slice(0, -"tracks/".length - id.length);
    if (root !== AUDIO_ROOT.slice(0, -"tracks/".length) && root !== VOLNA_ROOT &&
      !/^https:\/\/raw\.githubusercontent\.com\/fcensor-data\/FkCensorData_\d{2}\/(?:refs\/heads\/)?main\/$/.test(root)) continue;

    entries.set(id, { url, kind: "rkn", codec: track.codec === "aac" ? "aac" : "mp3" });
  }
  return entries;
}
