import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Copy, LoaderCircle, LogOut, UserPlus, X } from "lucide-react";
import { Button } from "@ui/components/ui/button";
import { resetRoomDraft } from "@ui/components/sync/directory";
import { JoinForm } from "@ui/components/sync/join-form";
import { ListenerList } from "@ui/components/sync/listeners";
import { QueueList } from "@ui/components/sync/queue";
import { SharedList, ListeningStats, ViewSwitch } from "@ui/components/sync/collection";
import { Access, RoomChat, History, Suggestions } from "@ui/components/sync/room-feed";
import { TrackActions } from "@ui/components/sync/track-actions";
import { WaveCard } from "@ui/components/sync/wave-card";
import { SyncDot, syncState } from "@ui/components/sync/now-playing";
import { useSync } from "@ui/hooks/use-sync";
import { dismissInvite, disconnect, type SyncState } from "~/mod/features/yandex-sync";
import { panelLayout } from "./layout";
import { useAppearance, change } from "./appearance";
import { FixedHost } from "./fixed-host";
import { getShell, setShell, useShell } from "./shell-state";
import { roomDetails } from "./room-details";

function Connected({ sync }: { sync: SyncState }) {
  const room = sync.room!;
  useEffect(() => {
    if (sync.quick === "host" && sync.link) resetRoomDraft();
  }, [sync.quick, sync.link]);
  const shell = useShell();
  const [playlist, setPlaylist] = useState(false);
  const [stats, setStats] = useState(false);
  const collection = room.feed?.collection;
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  const details = sync.quick ? sync.link : roomDetails(room.hosting || sync.server, sync.roomName);
  const status = syncState(room);
  const notice = sync.activity || room.notice;
  const last = room.feed?.messages.at(-1)?.id ?? 0;
  const [read, setRead] = useState(last);
  useEffect(() => { if (shell.tab === "chat") setRead(last); }, [shell.tab, last]);
  const tabs = room.feed ? (["queue", "people", "wave", "chat", "history"] as const) : (["queue", "people", "wave"] as const);
  const title = { queue: "Очередь", people: "Люди", wave: "Волна", chat: "Чат", history: "История" };
  const tab = !room.feed && (shell.tab === "chat" || shell.tab === "history") ? "queue" : shell.tab;
  useEffect(() => { if (shell.invite) setPlaylist(false); }, [shell.invite]);
  const focused = !!collection && ((tab === "queue" && playlist) || (tab === "history" && stats));
  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(null), 2600);
    return () => clearTimeout(timeout);
  }, [copied]);
  useEffect(() => setCopied(null), [sync.link]);
  async function copy() {
    if (!details) return;
    try {
      await navigator.clipboard.writeText(details);
      setCopied("ok");
    } catch {
      setCopied("failed");
    }
  }
  return (
    <>
      <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <SyncDot tone={sync.session === "reconnecting" ? "catching" : status.tone} />
        {sync.session === "reconnecting" ? "Переподключаемся…" : status.text}
      </div>
      {!focused && (sync.quick ? (
        <div className="flex flex-col gap-2">
          <p className="text-muted-foreground text-xs select-text">Cloudflare · {sync.directory ?? (sync.quick === "host" ? "Ссылка для приглашения" : "В комнате")}</p>
          {sync.link ? <>
            <Button onClick={copy} disabled={sync.session !== "connected"}>
              {copied === "ok" ? <Check /> : <Copy />} {copied === "ok" ? "Ссылка скопирована" : "Скопировать ссылку"}
            </Button>
            {copied === "failed" && <p role="alert" className="break-all select-text text-xs">{sync.link}</p>}
            <p className="text-muted-foreground text-xs leading-snug">
              {sync.link.includes("#p.") ? "Для входа нужен пароль." : "Любой со ссылкой может войти."} {sync.quick === "host" ? "При выходе вы закроете комнату для всех." : "Ссылка действует, пока создатель в комнате."}
            </p>
            {sync.quick === "host" && <Button size="sm" variant="ghost" onClick={() => void window.yandexMusicMod.sync.rotate()}>Отозвать и обновить ссылку</Button>}
          </> : sync.quick === "guest" ? null : <p role="status" className="flex flex-wrap items-center gap-2 text-sm">
            <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" /> Готовим ссылку Cloudflare…<Button size="sm" variant="ghost" onClick={() => void disconnect()}>Отмена</Button>
          </p>}
        </div>
      ) : <>
      <Button variant="secondary" aria-expanded={shell.invite} onClick={() => setShell({ invite: !shell.invite })}>
        <UserPlus /> Пригласить друзей
      </Button>
      {shell.invite && (
        <div className="flex flex-col gap-2 rounded-md bg-surface-2 p-3 text-[13px]">
          {details ? (
            <>
              <p className="whitespace-pre-line break-all select-text text-strong">{details}</p>
              <Button size="sm" onClick={copy}>
                {copied === "ok" ? <Check /> : <Copy />} {copied === "ok" ? "Скопировано" : "Скопировать адрес и название"}
              </Button>
              {copied === "failed" && <p role="alert">Выделите и скопируйте данные вручную.</p>}
              <p>Передайте пароль отдельно. {room.hosting && "Для входа нужна общая сеть или доступ к порту."}</p>
            </>
          ) : <p>Уточните адрес у владельца сервера. Пароль передайте отдельно.</p>}
        </div>
      )}
      </>)}
      {!focused && room.track && <TrackActions room={room} />}
      <div className="flex shrink-0 flex-wrap justify-between gap-1 border-b border-surface-5">
        {tabs.map((id) => (
          <button key={id} aria-pressed={tab === id} onClick={() => setShell({ tab: id })}
            className="relative cursor-pointer border-b-2 border-transparent pb-2 text-xs font-semibold text-muted-foreground hover:text-strong aria-pressed:border-brand aria-pressed:text-strong">
            {id === "people" && !room.feed ? "Участники" : title[id]}
            {id === "chat" && last > read && <span aria-label="Новые сообщения" className="absolute -top-1 -right-1 size-1.5 rounded-full bg-brand" />}
          </button>
        ))}
      </div>
      {collection && tab === "queue" && <ViewSwitch active={playlist} labels={["Сейчас играет", "Общий плейлист"]} change={(on) => { setShell({ invite: false }); setPlaylist(on); }} />}
      {collection && tab === "history" && <ViewSwitch active={stats} labels={["Недавние", "Статистика"]} change={setStats} />}
      <div className="room-tab min-h-48 flex-1 overflow-y-auto" inert={sync.session !== "connected"} key={tab + playlist + stats}>
        {tab === "queue" && (collection && playlist ? <SharedList room={room} data={collection} /> : <>
          {room.feed && <Suggestions room={room} />}
          {room.queue.length ? <QueueList room={room} /> :
            <p className="text-sm">Включите трек или альбом в приложении или запустите «Мою волну» на вкладке «Волна».</p>}
        </>)}
        {tab === "people" && <>{room.feed && <Access room={room} />}<ListenerList room={room} compact /></>}
        {tab === "chat" && <RoomChat room={room} />}
        {tab === "history" && (stats && collection ? <ListeningStats data={collection} /> : <History room={room} />)}
        {shell.tab === "wave" && <WaveCard room={room} />}
      </div>
      {notice && <p role="status" className="text-[13px] text-muted-foreground">{notice}</p>}
      <div className="flex flex-wrap items-center justify-between gap-1 border-t border-surface-5 pt-3">
        <Button size="sm" variant="ghost" onClick={() => setShell({ settings: "room" })}>Плеер комнаты</Button>
        <Button size="sm" variant="ghost" onClick={() => void disconnect()}><LogOut /> {sync.quick === "host" ? "Закрыть" : "Выйти"}</Button>
      </div>
    </>
  );
}

function PanelWidth() {
  const look = useAppearance();
  const [viewport, setViewport] = useState(innerWidth);
  const [preview, setPreview] = useState<number>();
  const start = useRef(0);
  const { min, max, width } = panelLayout(viewport, look.wide, preview ?? look.width);
  useLayoutEffect(() => {
    const resize = () => setViewport(innerWidth);
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      document.documentElement.style.removeProperty("--ymx-panel");
    };
  }, []);
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--ymx-panel", width + "px");
  }, [width]);
  const clamp = (value: number) => Math.round(Math.max(min, Math.min(max, value)));
  return <div role="separator" aria-orientation="vertical" aria-label="Ширина панели Вместе"
    title="Перетащите или используйте стрелки. Двойной щелчок или Enter — сброс."
    tabIndex={0} aria-valuenow={width} aria-valuemin={min} aria-valuemax={max}
    className="absolute inset-y-0 left-0 z-10 w-2 touch-none cursor-ew-resize hover:bg-brand-soft focus-visible:bg-brand outline-none"
    onDoubleClick={() => change({ width: undefined })}
    onPointerDown={(event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      start.current = event.clientX + width;
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={(event) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) setPreview(clamp(start.current - event.clientX));
    }}
    onPointerUp={(event) => {
      if (preview != null) change({ width: clamp(start.current - event.clientX) });
      setPreview(undefined);
    }}
    onLostPointerCapture={() => setPreview(undefined)}
    onKeyDown={(event) => {
      const keys: Record<string, number | undefined> = {
        ArrowLeft: width + 16, ArrowRight: width - 16, Home: min, End: max, Enter: undefined,
      };
      if (!Object.hasOwn(keys, event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const next = keys[event.key];
      change({ width: next == null ? undefined : clamp(next) });
    }} />;
}

export function Together() {
  const sync = useSync();
  const connected = sync.room && (sync.session === "connected" || sync.session === "reconnecting");
  useEffect(() => {
    if (sync.session === "stopped") setShell({ invite: false, tab: "queue" });
  }, [sync.session]);
  useLayoutEffect(() => {
    document.documentElement.classList.add("ymx-docked");
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !getShell().settings &&
          !event.composedPath().some((el) => el instanceof Element && el.getAttribute("role") === "listbox")) {
        setShell({ together: false, invite: false });
      }
    };
    window.addEventListener("keydown", escape);
    return () => {
      document.documentElement.classList.remove("ymx-docked");
      window.removeEventListener("keydown", escape);
    };
  }, []);
  return (
    <FixedHost id="ymx-together" style={{ top: "var(--ms-topbar)", right: "0", bottom: "0", width: "min(100vw, var(--ymx-panel))", zIndex: "701" }}>
      <PanelWidth />
      <aside className="room-panel absolute inset-0 flex flex-col gap-3 overflow-y-auto border-l border-t border-surface-5 bg-surface-3 px-3 pb-3" aria-label="Слушать вместе">
        <div className="sticky top-0 z-[2] flex shrink-0 items-center justify-between gap-2 bg-surface-3 py-2">
          <h2 className="min-w-0 truncate text-2xl font-bold tracking-tight text-strong">{connected ? sync.roomName || "Комната" : "Слушать вместе"}</h2>
          <Button size="icon-sm" variant="ghost" aria-label="Свернуть комнату" onClick={() => setShell({ together: false, invite: false })}><X /></Button>
        </div>
        {sync.pending && (connected || sync.session !== "stopped") && (
          <div className="flex flex-col gap-1 rounded-md bg-surface-2 p-3 text-[13px]">
            Пришло приглашение. Чтобы принять его, сначала выйдите из текущей комнаты.
            <Button variant="ghost" size="sm" onClick={dismissInvite}>Отклонить</Button>
          </div>
        )}
        {connected ? <Connected sync={sync} /> : <JoinForm compact />}
      </aside>
    </FixedHost>
  );
}
