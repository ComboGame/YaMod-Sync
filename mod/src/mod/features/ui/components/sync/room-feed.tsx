import { useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Check, ChevronDown, Heart, Lock, Play, Plus, Send, Users, X } from "lucide-react";
import { Button } from "@ui/components/ui/button";
import { roomAction, suggestLink, type RoomSnapshot } from "~/mod/features/yandex-sync";

type Props = { room: RoomSnapshot };
const field = "min-w-0 flex-1 rounded-lg bg-surface-5 px-3 py-2 text-sm text-strong outline-none focus:ring-1 focus:ring-brand";

export function RoomChat({ room }: Props) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useLayoutEffect(() => () => window.clearTimeout(timer.current), []);
  const list = useRef<HTMLDivElement>(null);
  const messages = room.feed!.messages;
  const me = room.listeners.find((l) => l.you)?.peer;
  const last = messages.at(-1);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const node = list.current;
    if (node && (follow.current || last?.peer === me)) node.scrollTop = node.scrollHeight;
  }, [last?.id, me]);
  return (
    <div className="flex h-full min-h-48 flex-col gap-2">
      <div ref={list} role="log" aria-label="Чат комнаты" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto"
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}>
        {!messages.length && <p className="m-auto text-center text-sm text-muted-foreground">Здесь пока тихо. Обсудите трек или предложите, что послушать дальше.</p>}
        {messages.map((m) => (
          <div key={m.id} className={"max-w-[90%] rounded-xl px-3 py-2 " + (m.peer === me ? "self-end bg-brand-soft" : "self-start bg-surface-5")}>
            <div className="flex items-center gap-2 text-xs">
              <strong className="truncate text-brand">{m.peer === me ? "Вы" : m.name}</strong>
              <time className="text-muted-foreground">{new Date(m.at).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })}</time>
            </div>
            <p className="mt-1 text-sm break-words whitespace-pre-wrap text-strong">{m.text}</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Последние 50 сообщений видны и новым участникам.</p>
      <form className="flex gap-2" onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim() || sending) return;
        setSending(true);
        timer.current = window.setTimeout(() => setSending(false), 500);
        roomAction({ kind: "chat", text: text.trim() });
        setText("");
      }}>
        <input aria-label="Сообщение" className={field} maxLength={300} value={text} placeholder="Сообщение…" onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()} />
        <Button type="submit" size="icon" aria-label="Отправить" disabled={sending || !text.trim()}><Send /></Button>
      </form>
    </div>
  );
}

export function History({ room }: Props) {
  const history = room.feed!.history;
  if (!history.length) return <p className="text-sm">Здесь появятся последние 30 треков комнаты.</p>;
  return <ol className="flex flex-col gap-3">
    {history.map((item, index) => (
      <li key={item.round} className="min-w-0 border-b border-surface-5 pb-2">
        <p className="truncate text-xs text-brand">{index === 0 ? "Сейчас · " : ""}{item.name || "Слушатель"}</p>
        <p className="truncate text-sm font-semibold text-strong">{item.title}</p>
        <p className="truncate text-xs text-muted-foreground">{item.artist}</p>
        {item.likes.length > 0 && <p className="mt-1 flex items-center gap-1 text-xs break-words"><Heart className="size-3 shrink-0 fill-current text-brand"/>{item.likes.join(", ")}</p>}
      </li>
    ))}
  </ol>;
}

export function Suggestions({ room }: Props) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const me = room.listeners.find((l) => l.you)?.peer;
  const picks = room.feed!.suggestions;
  return (
    <section className="mb-3 flex flex-col gap-2 border-b border-surface-5 pb-3">
      <Button size="sm" variant="secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown /> : <Plus />} Предложить трек
      </Button>
      {open && <form className="flex gap-1" onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError("");
        try {
          await suggestLink(link);
          setLink("");
          setOpen(false);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Не удалось получить трек");
        } finally { setBusy(false); }
      }}>
        <input aria-label="Ссылка на трек" className={field} placeholder="Ссылка на трек или ID" value={link} maxLength={500}
          onKeyDown={(e) => e.stopPropagation()} onChange={(e) => setLink(e.target.value)} />
        <Button size="icon" type="submit" aria-label="Добавить предложение" disabled={busy || !link.trim()}><Check /></Button>
      </form>}
      {open && error && <p role="alert" className="text-xs">{error}</p>}
      {!!picks.length && <p className="text-xs text-muted-foreground">{room.feed!.locked || !room.track ? "Ведущий выбирает, что включить." : "Следующим играет трек с наибольшим числом голосов."}</p>}
      {picks.map(({ id, name, track, votes }) => {
        const picked = me !== undefined && votes.includes(me);
        return <div key={id} className="flex items-center gap-1">
          <button className="flex h-9 min-w-10 cursor-pointer items-center justify-center rounded-lg bg-surface-5 text-xs aria-pressed:bg-brand-soft aria-pressed:text-brand"
            aria-label={"Голос за " + track.title} aria-pressed={picked} onClick={() => roomAction({ kind: "support", id, on: !picked })}>
            <ArrowUp className="size-4" />{votes.length}
          </button>
          <div className="min-w-0 flex-1 pl-1"><p className="truncate text-sm font-semibold text-strong">{track.title}</p>
            <p className="truncate text-xs text-muted-foreground">{track.artist} · {name}</p></div>
          {room.admin && <>
            <Button size="icon-sm" variant="ghost" aria-label={"Включить " + track.title} onClick={() => roomAction({ kind: "accept", id })}><Play /></Button>
            <Button size="icon-sm" variant="ghost" aria-label={"Снять " + track.title} onClick={() => roomAction({ kind: "dismiss", id })}><X /></Button>
          </>}
        </div>;
      })}
    </section>
  );
}

export function Access({ room }: Props) {
  const on = room.feed!.locked;
  return <div className="mb-2 rounded-xl bg-surface-4 p-3">
    <div className="flex items-center justify-between gap-2">
      <span className="flex items-center gap-2 text-sm font-semibold text-strong">
        {on ? <Lock className="size-4"/> : <Users className="size-4"/>}
        {room.admin || on ? "Только ведущий" : "Общее управление"}
      </span>
      {room.admin && <button role="switch" aria-label="Только ведущий" aria-checked={on}
        onClick={() => roomAction({ kind: "lock", on: !on })}
        className="group h-6 w-10 cursor-pointer rounded-full bg-surface-5 p-1 aria-checked:bg-brand">
        <span className="block size-4 rounded-full bg-strong transition-transform group-aria-checked:translate-x-4 group-aria-checked:bg-surface-2" />
      </button>}
    </div>
    <p className="mt-1 text-xs text-muted-foreground">{on ? "Плеером управляет админ. Все могут предлагать треки и голосовать за них." : "Все могут ставить на паузу, перематывать и пропускать треки."}</p>
  </div>;
}
