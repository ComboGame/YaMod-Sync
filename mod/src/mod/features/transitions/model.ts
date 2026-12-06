export const CROSSFADE_KEY = "transitions/crossfade";
export const SECONDS_KEY = "transitions/seconds";
export const GAPLESS_KEY = "transitions/gapless";
export const AUTOMIX_KEY = "transitions/automix";

export function secondsSetting(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(1, Math.min(12, Math.round(value)))
    : 5;
}

export function crossfadeLength(seconds: number, outgoing: number, incoming: number): number {
  return Math.max(0, Math.min(seconds, outgoing / 2, incoming / 2));
}

type AlbumPosition = { id?: number | string; trackPosition?: { volume?: number; index?: number } };

export type TrackMeta = {
  id?: number | string;
  type?: string;
  durationMs?: number;
  albumId?: number | string;
  albums?: AlbumPosition[];
};

export function isContinuousPair(outgoing: TrackMeta, incoming: TrackMeta): boolean {
  return (outgoing.albums ?? []).some((from) => from.id != null && (incoming.albums ?? []).some((to) =>
    to.id != null && String(from.id) === String(to.id) &&
    (outgoing.albumId == null || String(outgoing.albumId) === String(from.id)) &&
    (incoming.albumId == null || String(incoming.albumId) === String(to.id)) &&
    Number.isInteger(from.trackPosition?.volume) && from.trackPosition?.volume === to.trackPosition?.volume &&
    Number.isInteger(from.trackPosition?.index) && from.trackPosition!.index! + 1 === to.trackPosition?.index,
  ));
}

export function transitionCurves(size = 128) {
  const incoming = new Float32Array(size);
  const outgoing = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const angle = i * Math.PI / (2 * (size - 1));
    incoming[i] = Math.sin(angle);
    outgoing[i] = Math.cos(angle);
  }
  outgoing[size - 1] = 0;
  return { incoming, outgoing };
}
