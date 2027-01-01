import { SkipForward } from "lucide-react";
import { command, type Reaction, type RoomSnapshot } from "~/mod/features/yandex-sync";

const reactions: [Reaction, string, string][] = [
  ["heart", "❤️", "Люблю"],
  ["fire", "🔥", "Огонь"],
  ["dance", "💃", "Танцую"],
  ["laugh", "😂", "Смешно"],
];

export function TrackActions({ room }: { room: RoomSnapshot }) {
  const me = room.listeners.find((l) => l.you)?.social;
  if (!me) return null;
  const votes = room.listeners.filter((l) => l.social?.vote).length;
  const needed = Math.floor(room.listeners.length / 2) + 1;
  const canSkip = room.index + 1 < room.queue.length || room.repeat === "all";
  const style = "inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-surface-3 px-2 text-xs font-semibold cursor-pointer hover:bg-surface-5 aria-pressed:bg-brand-soft aria-pressed:text-brand disabled:cursor-default disabled:opacity-50";
  return (
    <div role="group" aria-label="Реакции и голосование" className="flex flex-wrap items-center gap-1">
      {reactions.map(([key, emoji, label]) => {
        const fans = room.listeners.filter((l) => l.social?.reaction === key);
        const active = me.reaction === key;
        return (
          <button key={key} className={style} aria-pressed={active} aria-label={label}
            title={fans.length ? fans.map((l) => l.name || "Слушатель").join(", ") : label}
            onClick={() => command({ c: "react", round: me.round, reaction: active ? null : key })}>
            <span className="text-base">{emoji}</span>{fans.length || null}
          </button>
        );
      })}
      <button className={style + " ml-auto"} aria-pressed={me.vote} disabled={!canSkip && !me.vote}
        title={me.vote ? "Отозвать голос" : canSkip ? "Пропустить, если большинство за" : "Нет следующего трека"}
        onClick={() => command({ c: "vote_skip", round: me.round, vote: !me.vote })}>
        <SkipForward className="size-4" /> Пропуск {votes}/{needed}
      </button>
    </div>
  );
}
