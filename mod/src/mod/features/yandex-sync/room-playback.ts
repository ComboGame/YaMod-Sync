export type RoomPlaybackIssue = "unavailable" | "load-failed";

// Такой же предел ожидания loaded, как в crates/bridge/src/remote.rs.
const BRIDGE_LOAD_TIMEOUT_MS = 15_000;

export class RoomPlaybackLoads {
  private sequence = 0;
  private active: { trackId: string; deadline: number } | null = null;
  private failedTrackId: string | null = null;

  start(trackId: string, now: number): number {
    // Быстрый повтор от моста не должен прятать предыдущий тайм-аут.
    this.failedTrackId = this.failure(trackId, now);
    this.active = { trackId, deadline: now + BRIDGE_LOAD_TIMEOUT_MS };
    return ++this.sequence;
  }

  isStale(sequence: number): boolean {
    return sequence !== this.sequence;
  }

  finish(sequence: number, ok: boolean) {
    if (this.isStale(sequence) || !this.active) return;
    this.failedTrackId = ok ? null : this.active.trackId;
    this.active = null;
  }

  reset() {
    ++this.sequence;
    this.active = null;
    this.failedTrackId = null;
  }

  observe(trackId: string | null, playing: boolean) {
    if (playing || this.failedTrackId !== trackId) this.failedTrackId = null;
  }

  failure(trackId: string, now: number): string | null {
    const timedOut = this.active?.trackId === trackId && now >= this.active.deadline;
    return this.failedTrackId === trackId || timedOut ? trackId : null;
  }
}

type LocalTrack = {
  roomQueue: boolean;
  trackId: string | null;
  status: string;
  available: unknown;
};

/** У комнаты нет доступа к результатам проверки на чужом аккаунте. Это локальная подсказка. */
export function roomPlaybackIssue(
  trackId: string | null,
  local: LocalTrack | null,
  failedTrackId: string | null,
): RoomPlaybackIssue | null {
  if (!trackId) return null;
  if (local?.roomQueue && local.trackId === trackId) {
    if (local.status === "playing") return null;
    if (local.available === false) return "unavailable";
    if (local.status === "mediaElementError") return "load-failed";
  }
  return trackId === failedTrackId ? "load-failed" : null;
}
