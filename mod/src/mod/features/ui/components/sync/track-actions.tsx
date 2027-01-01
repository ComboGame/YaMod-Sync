import { useLayoutEffect, useRef } from "react";
import { Heart, SkipForward } from "lucide-react";
import { usePlayerSlot } from "@ui/hooks/use-player-slot";
import { useSync } from "@ui/hooks/use-sync";
import { ShadowPortal } from "@ui/lib/shadow";
import { command, roomAction, type Reaction, type RoomSnapshot } from "~/mod/features/yandex-sync";

const reactions: [Reaction, string, string][] = [
  ["heart", "❤️", "Люблю"],
  ["fire", "🔥", "Огонь"],
  ["dance", "💃", "Танцую"],
  ["laugh", "😂", "Смешно"],
];

export function WaveReactions() {
  const { room, session } = useSync();
  return session === "connected" && room?.track && <ReactionBurst room={room} />;
}

function ReactionBurst({ room }: { room: RoomSnapshot }) {
  const cover = usePlayerSlot('[data-test-id="VIBE_PLAYERBAR"] [class*="VibePage_albumCover__"]', "ymx-reactions");
  const box = useRef<HTMLSpanElement>(null);
  const previous = useRef(new Map(room.listeners.map((l) => [l.peer, l.social?.reaction])));
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = new Map(room.listeners.map((l) => [l.peer, l.social?.reaction]));
    if (!box.current || document.documentElement.dataset.ymxBursts === "off" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const [peer, reaction] of previous.current) {
      if (!reaction || !before.has(peer) || before.get(peer) === reaction || box.current.childElementCount >= 8) continue;
      const symbol = document.createElement("span");
      symbol.textContent = reactions.find(([key]) => key === reaction)?.[1] ?? "";
      symbol.className = "absolute left-1/2 bottom-1 text-2xl";
      box.current.append(symbol);
      const drift = (peer % 5 - 2) * 13;
      const animation = symbol.animate([
        { transform: "translate(-50%, 0) scale(.5)", opacity: 0 },
        { transform: "translate(-50%, -22px) scale(1.2)", opacity: 1, offset: .25 },
        { transform: "translate(" + drift + "px, -90px) scale(.85)", opacity: 0 },
      ], { duration: 1450, easing: "ease-out" });
      animation.onfinish = () => symbol.remove();
    }
  }, [room.listeners]);
  return cover && <ShadowPortal host={cover}><span aria-hidden ref={box} /></ShadowPortal>;
}

export function TrackActions({ room }: { room: RoomSnapshot }) {
  const me = room.listeners.find((l) => l.you)?.social;
  if (!me) return null;
  const votes = room.listeners.filter((l) => l.social?.vote).length;
  const needed = Math.floor(room.listeners.length / 2) + 1;
  const likes = room.listeners.filter((l) => l.social?.liked);
  const canSkip = !!room.feed?.suggestions.length || room.index + 1 < room.queue.length || room.repeat === "all";
  const style = "inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-surface-3 px-2 text-xs font-semibold cursor-pointer hover:bg-surface-5 aria-pressed:bg-brand-soft aria-pressed:text-brand disabled:cursor-default disabled:opacity-50";
  return (
    <div className="flex flex-col gap-1">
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
      {!room.feed?.locked && <button className={style + " ml-auto"} aria-pressed={me.vote} disabled={!canSkip && !me.vote}
        title={me.vote ? "Отозвать голос" : canSkip ? "Пропустить, если большинство за" : "Нет следующего трека"}
        onClick={() => command({ c: "vote_skip", round: me.round, vote: !me.vote })}>
        <SkipForward className="size-4" /> Пропуск {votes}/{needed}
      </button>}
    </div>
    {room.feed && <button className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-left text-xs text-muted-foreground hover:bg-surface-4 aria-pressed:text-brand"
      aria-label="Лайк в комнате" title="Видно в комнате. Личная коллекция не меняется" aria-pressed={!!me.liked}
      onClick={() => roomAction({ kind: "like", round: me.round, on: !me.liked })}>
      <Heart className="size-4 shrink-0" fill={me.liked ? "currentColor" : "none"} />
      <span className="truncate">{likes.length ? "Нравится · " + likes.map((l) => l.you ? "Вы" : l.name || "Слушатель").join(", ") : "Лайк в комнате"}</span>
    </button>}
    </div>
  );
}
