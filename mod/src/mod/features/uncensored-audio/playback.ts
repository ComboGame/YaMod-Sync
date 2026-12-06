import { record } from "./catalog";

type Lookup = (ids: readonly string[]) => string | undefined | Promise<string | undefined>;

function nativeTrackId(value: unknown): string[] {
  if (typeof value !== "string" && !Number.isSafeInteger(value)) return [];
  const id = /^([1-9]\d{0,19})(?::[1-9]\d{0,19})?$/.exec(String(value))?.[1];
  return id ? [id] : [];
}

/** Replaces only an already resolved, available stream from the native music provider. */
export function createAudioReplacement(allowed: () => boolean, lookup: Lookup, probe: (url: string) => Promise<boolean>) {
  const originals = new WeakMap<object, Record<string, unknown>>();

  function originalData(value: unknown): unknown {
    const data = record(value);
    return data ? originals.get(data) ?? data : value;
  }

  async function resolve<T>(input: unknown, native: Promise<T>): Promise<T> {
    const source = await native;
    try {
      const request = record(input);
      // Sonata reloads an errored media element with disableCache: true.
      if (!allowed() || request?.disableCache === true) return source;
      const entity = record(request?.entity);
      const track = record(entity?.data);
      if (entity?.isAvailable !== true || (track?.type !== "music" && track?.type !== "vibeTrack")) return source;
      const meta = record(track.meta);
      const ids = [...new Set([meta?.realId, meta?.id].flatMap(nativeTrackId))];
      if (ids.length === 0) return source;
      const info = record(source);
      const data = record(originalData(info?.data));
      if (info?.type !== "downloadInfoSource" || !data || "error" in data ||
          !Array.isArray(data.urls) || !data.urls[0] || data.preview === true || data.isPreview === true ||
          data.quality === "preview" || data.quality === "smart_preview") return source;
      const url = await lookup(ids);
      if (!url || !allowed() || !await probe(url)) return source;
      if (!allowed() || await lookup(ids) !== url) return source;
      if (!allowed() || entity.mediaSourceData !== source) return source;

      const replacementData = { trackId: data.trackId ?? ids[0], quality: data.quality, codec: "mp3", transport: "raw", urls: [url] };
      const replacement = Object.create(Object.getPrototypeOf(source), Object.getOwnPropertyDescriptors(source));
      replacement.data = replacementData;
      // Do not add Sonata's session parameters to external URLs. Keep the
      // override out of the structured clones made by Sonata's preloader.
      Object.defineProperty(replacement, "getQueryParamsString", { value: () => "" });
      originals.set(replacementData, data);
      entity.mediaSourceData = replacement;
      return replacement;
    } catch {
      return source;
    }
  }

  return { resolve, originalData };
}
