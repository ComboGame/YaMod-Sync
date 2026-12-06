import { record } from "./catalog";
import { nativeTrackId } from "./playback";

export type ArchiveWaveCandidate = { id: string; artistIds?: readonly string[] };

export type FavoriteLibrary = {
  isTrackLiked(id: string): boolean;
  isTrackDisliked(id: string): boolean;
  isArtistLiked(id: string): boolean;
};

/** Read the live library each batch so a like or unlike applies on the next refresh. */
export function favoriteArchiveIds(
  candidates: Iterable<ArchiveWaveCandidate>,
  library: FavoriteLibrary | undefined,
): string[] {
  if (!library) return [];
  try {
    const ids: string[] = [];
    for (const { id, artistIds } of candidates) {
      if (library.isTrackDisliked(id)) continue;
      if (library.isTrackLiked(id) || artistIds?.some((artistId) => library.isArtistLiked(artistId))) ids.push(id);
    }
    return ids;
  } catch {
    // The native library can be disposed while the account changes.
    return [];
  }
}

export function createArchiveWave() {
  const lastBatches = new WeakMap<object, unknown>();
  let lastTrack = "";

  return function addArchive<T>(entities: T[], contextData: unknown, batch: unknown, candidates: string[]) {
    const context = record(contextData);
    const seeds = record(record(record(context?.meta)?.session)?.wave)?.seeds;
    if (!context || !Array.isArray(seeds) || !seeds.includes("user:onyourwave") ||
        context.allowExplicit === false || record(context.meta)?.allowExplicit === false ||
        !batch || entities.length === 0 || lastBatches.get(context) === batch) return entities;

    const currentIds = new Set(entities.flatMap((item) => {
      const meta = record(record(item)?.meta);
      return [...nativeTrackId(meta?.id), ...nativeTrackId(meta?.realId)];
    }));
    const start = candidates.indexOf(lastTrack) + 1;
    for (let offset = 0; offset < candidates.length; offset++) {
      const position = (start + offset) % candidates.length;
      const id = candidates[position]!;
      if (currentIds.has(id)) continue;
      lastTrack = id;
      lastBatches.set(context, batch);
      const track = { type: "music", meta: { id }, loadEntityMeta: true, fromCurrentContext: false, ymsyncArchiveWave: true };
      return [entities[0]!, track, ...entities.slice(1)];
    }
    return entities;
  };
}
