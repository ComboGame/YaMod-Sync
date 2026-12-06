import { record, type ArchiveAudio } from "./catalog";

type Lookup = (ids: readonly string[]) => ArchiveAudio | undefined | Promise<ArchiveAudio | undefined>;

export function nativeTrackId(value: unknown): string[] {
  if (typeof value !== "string" && !Number.isSafeInteger(value)) return [];
  const id = /^([1-9]\d{0,19})(?::[1-9]\d{0,19})?$/.exec(String(value))?.[1];
  return id ? [id] : [];
}

type StreamData = { trackId: unknown; quality: unknown; codec: string; transport: "raw"; urls: [string] };
type LoadedAudio = Pick<HTMLAudioElement, "currentSrc" | "readyState" | "paused" | "ended">;

export function playingArchive(archive: ArchiveAudio | undefined, audio: LoadedAudio | undefined) {
  if (!archive || !audio || audio.paused || audio.ended || audio.readyState < 2) return;
  return audio.currentSrc.split("#", 1)[0] === archive.url ? archive : undefined;
}

export function createAudioReplacement(
  allowed: () => boolean,
  lookup: Lookup,
  probe: (url: string) => Promise<boolean>,
  blockedArchive: (ids: readonly string[]) => ArchiveAudio | undefined = () => undefined,
) {
  const replacements = new WeakMap<object, { archive: ArchiveAudio; original?: Record<string, unknown> }>();

  function originalData(value: unknown): unknown {
    const data = record(value);
    return data && replacements.has(data) ? replacements.get(data)?.original : value;
  }

  function archiveFor(value: unknown): ArchiveAudio | undefined {
    const data = record(value);
    return data && replacements.get(data)?.archive;
  }

  async function resolve<T>(input: unknown, native: () => Promise<T>, makeSource?: (data: StreamData) => T): Promise<T> {
    const request = record(input);
    const entity = record(request?.entity);
    const track = record(entity?.data);
    if (!allowed() || request?.disableCache === true || !entity ||
        (track?.type !== "music" && track?.type !== "vibeTrack")) return native();
    const meta = record(track.meta);
    const ids = [...new Set([meta?.realId, meta?.id].flatMap(nativeTrackId))];
    if (ids.length === 0) return native();

    // Archive-only tracks have no playable native URL.
    const blocked = meta?.available !== true || track.ymsyncArchiveWave === true ? blockedArchive(ids) : undefined;
    if (blocked && makeSource) {
      try {
        // These URLs are restricted to the indexed archive files. Let Sonata
        // open the audio directly and handle media errors on its normal reload.
        const data: StreamData = { trackId: meta?.id ?? ids[0], quality: "nq", codec: blocked.codec, transport: "raw", urls: [blocked.url] };
        const replacement = makeSource(data);
        Object.defineProperty(replacement, "getQueryParamsString", { value: () => "" });
        replacements.set(data, { archive: blocked });
        entity.mediaSourceData = replacement;
        return replacement;
      } catch {
        return native();
      }
    }

    const source = await native();
    try {
      if (!allowed() || entity.isAvailable !== true) return source;
      const info = record(source);
      const data = record(originalData(info?.data));
      if (info?.type !== "downloadInfoSource" || !data || "error" in data ||
          !Array.isArray(data.urls) || !data.urls[0] || data.preview === true || data.isPreview === true ||
          data.quality === "preview" || data.quality === "smart_preview") return source;
      const archive = await lookup(ids);
      if (!archive || !allowed() || !await probe(archive.url)) return source;
      const current = await lookup(ids);
      if (!current || current.url !== archive.url || current.kind !== archive.kind) return source;
      if (!allowed() || entity.mediaSourceData !== source) return source;

      const replacementData: StreamData = {
        trackId: data.trackId ?? ids[0], quality: data.quality, codec: archive.codec, transport: "raw", urls: [archive.url],
      };
      const replacement = Object.create(Object.getPrototypeOf(source), Object.getOwnPropertyDescriptors(source));
      replacement.data = replacementData;
      // Do not add Sonata's session parameters to external URLs. Keep the
      // override out of the structured clones made by Sonata's preloader.
      Object.defineProperty(replacement, "getQueryParamsString", { value: () => "" });
      replacements.set(replacementData, { archive, original: data });
      entity.mediaSourceData = replacement;
      return replacement;
    } catch {
      return source;
    }
  }

  return { resolve, originalData, archiveFor };
}
