import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, FolderOpen, Music2, Pencil, Play, Plus, Save, Trash2, X } from "lucide-react";
import { Button } from "@ui/components/ui/button";
import { locked, roomAction, suggestLink, waveOwner, type RoomCollection, type RoomSnapshot } from "~/mod/features/yandex-sync";
import type { TrackRef } from "~/mod/features/yandex-sync/sonata";
import { formatTime } from "./now-playing";

type Copy = { title: string; tracks: TrackRef[]; at: number };
const storage = "sync/local-playlists-v1";
const field = "min-w-0 flex-1 rounded-lg bg-surface-5 px-3 py-2 text-sm text-strong outline-none focus:ring-1 focus:ring-brand";

export function ViewSwitch({ active, labels, change }: { active: boolean; labels: [string, string]; change: (next: boolean) => void }) {
  return <div className="flex shrink-0 rounded-lg bg-surface-2 p-1">
    {labels.map((label, i) => <button key={label} aria-pressed={active === !!i} onClick={() => change(!!i)}
      className="flex-1 cursor-pointer rounded-md px-1 py-1.5 text-xs font-semibold text-muted-foreground aria-pressed:bg-brand-soft aria-pressed:text-brand">{label}</button>)}
  </div>;
}

function LocalLists({ data, admin }: { data: RoomCollection; admin: boolean }) {
  const [saved, setSaved] = useState<Copy[] | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState<{ at: number; remove: boolean; revision: number } | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => {
    let active = true;
    void window.yandexMusicMod.getStorageValue(storage).then((value) => {
      if (active) setSaved(Array.isArray(value) ? value : []);
    });
    return () => { active = false; };
  }, []);
  if (!saved) return null;
  function store(next: Copy[]) {
    setSaved(next);
    window.yandexMusicMod.setStorageValue(storage, next);
  }
  function select(copy: Copy, remove: boolean) {
    if (confirm?.at !== copy.at || confirm.remove !== remove || confirm.revision !== data.revision) {
      setConfirm({ at: copy.at, remove, revision: data.revision });
      setNote("");
      return;
    }
    if (remove) store(saved!.filter((c) => c.at !== copy.at));
    else {
      roomAction({ kind: "list_replace", title: copy.title, tracks: copy.tracks, revision: confirm.revision });
      setExpanded(false);
    }
    setConfirm(null);
  }
  return <div className="space-y-2 border-t border-surface-5 pt-2">
    <div className="flex items-center justify-between gap-1">
      <Button size="sm" variant="ghost" disabled={!data.items.length || saved.length >= 20} onClick={() => {
        store([{ title: data.title || "Общий плейлист", tracks: data.items.map((i) => i.track), at: Date.now() }, ...saved]);
        setNote("Копия сохранена на этом ПК");
      }}><Save /> Сохранить</Button>
      <Button size="sm" variant="ghost" aria-expanded={expanded} onClick={() => { setExpanded(!expanded); setNote(""); setConfirm(null); }}>
        <FolderOpen /> На ПК · {saved.length}
      </Button>
    </div>
    {note && <p role="status" className="text-xs text-brand">{note}</p>}
    {expanded && <div className="space-y-2 rounded-lg bg-surface-2 p-3">
      <p className="text-xs text-muted-foreground">{admin ? "Открытие заменит общий плейлист. Очередь останется прежней." : "Открыть копию для всех может администратор комнаты."} До 20 копий.</p>
      {saved.map((copy) => {
        const pending = confirm?.at === copy.at && confirm.revision === data.revision;
        return <div key={copy.at} className="flex items-center gap-1">
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-strong">{copy.title}</p>
            <p className="text-xs text-muted-foreground">{copy.tracks.length} тр. · {new Date(copy.at).toLocaleString("ru", { dateStyle: "short", timeStyle: "short" })}</p></div>
          {pending ? <>
            <Button size="sm" variant="secondary" onClick={() => select(copy, confirm.remove)}>{confirm.remove ? "Удалить?" : "Заменить?"}</Button>
            <Button size="icon-sm" variant="ghost" aria-label="Отмена" onClick={() => setConfirm(null)}><X/></Button>
          </> : <>
            {admin && <Button size="icon-sm" variant="ghost" aria-label={"Открыть " + copy.title} onClick={() => select(copy, false)}><FolderOpen /></Button>}
            <Button size="icon-sm" variant="ghost" aria-label={"Удалить копию " + copy.title} onClick={() => select(copy, true)}><Trash2 /></Button>
          </>}
        </div>;
      })}
    </div>}
  </div>;
}

export function SharedList({ room, data }: { room: RoomSnapshot; data: RoomCollection }) {
  const [edit, setEdit] = useState<"name" | "link" | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [start, setStart] = useState<number | null>(null);
  const { items, title } = data;
  const peer = room.listeners.find((l) => l.you)?.peer;
  const track = room.track;
  const added = items.some((i) => i.track.track_id === track?.track_id);
  const canPlay = !locked(room) && !waveOwner(room);
  const first = items[0];
  const pending = items.find((i) => i.id === start);
  const prompt = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (pending) prompt.current?.scrollIntoView({ block: "nearest" });
  }, [pending?.id]);
  function open(mode: "name" | "link") {
    setError("");
    setEdit(mode);
    setValue(mode === "name" ? title : "");
  }
  return <div className="space-y-3">
    <div className="flex items-center gap-1">
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-base font-bold text-strong">{title || "Общий плейлист"}</h3>
        <p className="text-xs text-muted-foreground">{items.length} из 60 · {formatTime(items.reduce((sum, i) => sum + i.track.duration_ms, 0))}</p>
      </div>
      {room.admin && <Button size="icon-sm" variant="ghost" aria-label="Переименовать" onClick={() => open("name")}><Pencil /></Button>}
      {canPlay && first && <Button size="icon" aria-label="Слушать плейлист" onClick={() => setStart(first.id)}><Play /></Button>}
    </div>
    {pending && canPlay && <div ref={prompt} className="space-y-2 rounded-lg bg-brand-soft p-3">
      <p className="text-xs">Заменить очередь и начать с «{pending.track.title}»? {room.station && "Волна остановится."}</p>
      <div className="flex gap-2"><Button size="sm" onClick={() => { roomAction({kind: "list_play", id: pending.id}); setStart(null); }}>Включить всем</Button>
        <Button size="sm" variant="ghost" onClick={() => setStart(null)}>Отмена</Button></div>
    </div>}
    <div className="flex flex-wrap gap-1">
      {track && <Button size="sm" variant="secondary" disabled={added || items.length >= 60}
        onClick={() => roomAction({kind: "list_add", track})}>{added ? <Check /> : <Plus />}{added ? "Уже добавлен" : "Текущий трек"}</Button>}
      <Button size="sm" variant="secondary" disabled={items.length >= 60} onClick={() => open("link")}><Plus /> По ссылке</Button>
    </div>
    {edit && <form className="flex gap-1" onSubmit={async (e) => {
      e.preventDefault();
      if (!value.trim() || busy) return;
      setBusy(true);
      try {
        if (edit === "name") roomAction({ kind: "list_rename", title: value.trim() });
        else await suggestLink(value, "list_add");
        setEdit(null);
        setError("");
      } catch (e) { setError(e instanceof Error ? e.message : "Не удалось добавить трек"); }
      finally { setBusy(false); }
    }}>
      <input autoFocus className={field} aria-label={edit === "name" ? "Название плейлиста" : "Ссылка на трек"}
        placeholder={edit === "name" ? "Название" : "Ссылка на трек или ID"} value={value} maxLength={edit === "name" ? 48 : 500}
        onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      <Button type="submit" size="icon-sm" disabled={busy || !value.trim()} aria-label="Применить"><Check /></Button>
      <Button type="button" size="icon-sm" variant="ghost" disabled={busy} aria-label="Отмена" onClick={() => { setEdit(null); setError(""); }}><X /></Button>
    </form>}
    {error && <p role="alert" className="text-xs">{error}</p>}
    {!first && <p className="text-xs leading-relaxed text-muted-foreground">Собирайте треки вместе. Порядок могут менять все. Чтобы оставить плейлист после выхода, сохраните копию на ПК.</p>}
    <LocalLists data={data} admin={room.admin} />
    <ol className="space-y-2">
      {items.map(({ track: t, id, name, peer: author }, i) => <li key={id} className="flex items-center gap-1">
        <button disabled={!canPlay} title={canPlay ? "Начать с этого трека" : "Управляет ведущий"} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left disabled:cursor-default" onClick={() => setStart(id)}>
          <span className="w-5 shrink-0 text-center text-xs text-brand">{room.track?.track_id === t.track_id ? <Music2 className="size-4" /> : i+1}</span>
          <span className="min-w-0"><span className="block truncate text-sm font-semibold text-strong">{t.title}</span>
            <span className="block truncate text-xs text-muted-foreground">{t.artist} · {name}</span></span>
        </button>
        <Button variant="ghost" size="icon-sm" disabled={!i} aria-label={"Выше " + t.title} onClick={() => roomAction({kind:"list_move", id, up:true})}><ArrowUp /></Button>
        <Button variant="ghost" size="icon-sm" disabled={i === items.length-1} aria-label={"Ниже " + t.title} onClick={() => roomAction({kind:"list_move", id, up:false})}><ArrowDown /></Button>
        {(room.admin || peer === author) && <Button variant="ghost" size="icon-sm" aria-label={"Убрать " + t.title} onClick={() => roomAction({kind:"list_delete", id})}><X /></Button>}
      </li>)}
    </ol>
  </div>;
}

function Ranking({ label, rows }: { label: string; rows: [string, number][] }) {
  if (!rows.length) return null;
  const max = rows[0]![1];
  return <section className="space-y-2">
    <h4 className="text-sm font-bold text-strong">{label}</h4>
    {rows.map(([name, time]) => <div key={name}>
      <div className="flex justify-between gap-2 text-xs"><span className="truncate">{name}</span><span className="tabular-nums">{formatTime(time)}</span></div>
      <div className="mt-1 h-1 rounded-full bg-surface-5"><div className="h-full rounded-full bg-brand" style={{width: (time/max*100)+"%"}} /></div>
    </div>)}
  </section>;
}

export function ListeningStats({ data }: { data: RoomCollection }) {
  return <div className="space-y-4">
    <div className="flex gap-2 rounded-xl bg-brand-soft p-4">
      {[[formatTime(data.together_ms), "Вместе, мин:сек"], [data.plays, "Запусков треков"]].map(([value, name]) =>
        <div className="flex-1" key={name}><strong className="block text-2xl tabular-nums text-brand">{value}</strong><span className="text-xs">{name}</span></div>)}
    </div>
    <p className="text-xs leading-relaxed text-muted-foreground">За эту встречу, пока музыка играет для двоих и больше. Время обновляется каждые 10 секунд.</p>
    <Ranking label="Топ исполнителей" rows={data.artists} />
    <Ranking label="Время слушателей" rows={data.listeners} />
    {!!data.listeners.length && <p className="text-xs text-muted-foreground">Слушатели с одинаковыми именами объединены.</p>}
  </div>;
}