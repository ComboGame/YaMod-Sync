import { SkipForward } from "lucide-react";
import { command, type RoomSnapshot } from "~/mod/features/yandex-sync";

export function TrackActions({ room }: { room: RoomSnapshot }) {
  const me = room.listeners.find((l) => l.you)?.social;
  if (!me || room.listeners.length < 2 || room.feed?.locked) return null;
  const votes = room.listeners.filter((l) => l.social?.vote).length;
  const needed = Math.floor(room.listeners.length / 2) + 1;
  const canSkip = !!room.feed?.suggestions.length || room.index + 1 < room.queue.length || room.repeat === "all";
  const style = "inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-surface-3 px-2 text-xs font-semibold cursor-pointer hover:bg-surface-5 aria-pressed:bg-brand-soft aria-pressed:text-brand disabled:cursor-default disabled:opacity-50";
  return (
    <button className={style} aria-pressed={me.vote} disabled={!canSkip && !me.vote}
      title={me.vote ? "Отозвать голос" : canSkip ? "Пропустить, если большинство за" : "Нет следующего трека"}
      onClick={() => command({ c: "vote_skip", round: me.round, vote: !me.vote })}>
      <SkipForward className="size-4" /> Пропуск {votes}/{needed}
    </button>
  );
}
