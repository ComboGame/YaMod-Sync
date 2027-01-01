import { useEffect, useLayoutEffect, useState } from "react";
import { AudioLines, Heart, Pause, Play, SkipBack, SkipForward, SlidersHorizontal, UserPlus, Users, Waves } from "lucide-react";
import { Button } from "@ui/components/ui/button";
import { ReactionBurst } from "@ui/components/sync/track-actions";
import { Avatar } from "@ui/components/sync/listeners";
import { coverUrl, formatTime, SyncDot, syncState } from "@ui/components/sync/now-playing";
import { useSync } from "@ui/hooks/use-sync";
import { ShadowPortal } from "@ui/lib/shadow";
import { canStartWave, locked, command, parseStation, type RoomSnapshot } from "~/mod/features/yandex-sync";
import { currentStreamFormat, player, seek as seekLocal, snapshot, trackFromMeta } from "~/mod/features/yandex-sync/sonata";
import { setShell, useShell } from "./shell-state";
import { WaveArt } from "./wave-art";

function nativeButton(id: string) {
  return document.querySelector<HTMLButtonElement>(`[class*="VibePage_root__"] [data-test-id="${id}"]`);
}

function nativeAction(...ids: string[]) {
  const button = ids.map(nativeButton).find((b) => b && !b.disabled && b.getAttribute("aria-disabled") !== "true");
  if (button) button.click();
  else setShell({ nativeWave: true });
}

function readSolo() {
  try {
    const state = snapshot();
    const meta = player()?.getState()?.queueState?.currentEntity?.value?.entity?.data?.meta;
    return { state, track: trackFromMeta(meta) };
  } catch {
    return null;
  }
}

function WavePlayer({ room }: { room: RoomSnapshot | null }) {
  const [solo, setSolo] = useState(readSolo);
  const [quality, setQuality] = useState(currentStreamFormat);
  const [seek, setSeek] = useState<number | null>(null);
  const personal = !room;
  useEffect(() => {
    const refresh = () => {
      if (personal) setSolo(readSolo());
      setQuality(currentStreamFormat());
    };
    refresh();
    const timer = window.setInterval(refresh, 500);
    return () => clearInterval(timer);
  }, [personal]);

  const track = room ? room.track : solo?.track;
  const duration = (room ? room.duration_ms : solo?.state?.durationMs) || track?.duration_ms || 0;
  const position = (room ? room.position_ms : solo?.state?.positionMs) || 0;
  const playing = room ? room.room_playing || room.waiting : solo?.state?.status === "playing";
  const native = () => setShell({ nativeWave: true });
  const toggle = () => room ? command({ c: "toggle" }) : nativeAction("PAUSE_BUTTON", "PLAY_BUTTON", "MY_VIBE_PAUSE_BUTTON", "MY_VIBE_PLAY_BUTTON");
  const cover = coverUrl(track?.cover_uri, 100);
  const commit = (ms: number) => {
    setSeek(null);
    if (!duration) return;
    if (room) command({ c: "seek", ms });
    else void seekLocal(ms).catch(native);
  };
  useEffect(() => setSeek(null), [track?.track_id, personal]);
  return (
    <footer className="ymx-player">
      <button onClick={native} title="Открыть плеер и режимы" className="flex min-w-0 cursor-pointer items-center gap-3 text-left">
        <span className="relative size-12 shrink-0">
        {cover ? <img className="size-12 rounded-md object-cover" alt="" src={cover} /> :
          <span className="grid size-12 shrink-0 place-items-center rounded-md bg-surface-4 text-brand"><AudioLines /></span>}
        {room && <ReactionBurst room={room} />}
        </span>
        <span className="min-w-0">
          <strong className="block truncate text-sm font-semibold text-strong">{track?.title || (room ? "Нет треков" : "Моя волна")}</strong>
          <span className="block truncate text-xs text-muted-foreground">{track?.artist || "Плеер и режимы"}</span>
        </span>
      </button>
      {track && nativeButton("LIKE_BUTTON") && (
        <Button size="icon-sm" variant="ghost" title="Нравится" aria-label="Нравится" className="ymx-like" onClick={() => nativeAction("LIKE_BUTTON")}>
          <Heart fill={nativeButton("LIKE_BUTTON")?.getAttribute("aria-pressed") === "true" ? "currentColor" : "none"} />
        </Button>
      )}
      <div className="flex shrink-0 items-center gap-1">
        <Button size="icon-sm" variant="ghost" aria-label="Предыдущий трек" disabled={!track || locked(room)}
          onClick={() => room ? command({ c: "prev" }) : nativeAction("PREVIOUS_TRACK_BUTTON", "MOBILE_PREVIOUS_TRACK_BUTTON")}><SkipBack /></Button>
        <Button className="rounded-full" size="icon" aria-label={playing ? "Пауза" : "Играть"} disabled={locked(room) || (!!room && !track)} onClick={toggle}>
          {playing ? <Pause /> : <Play />}
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Следующий трек" disabled={!track || locked(room)}
          onClick={() => room ? command({ c: "next" }) : nativeAction("NEXT_TRACK_BUTTON", "MOBILE_NEXT_TRACK_BUTTON")}><SkipForward /></Button>
      </div>
      {duration > 0 && (
        <div className="ymx-progress">
          <span>{formatTime(seek ?? position)}</span>
          <input disabled={locked(room)} aria-label={room ? "Позиция для всех" : "Позиция трека"} type="range" min={0} max={duration} step={1000} value={seek ?? position}
              onChange={(e) => setSeek(e.currentTarget.valueAsNumber)}
              onPointerUp={(e) => commit(e.currentTarget.valueAsNumber)} onPointerCancel={() => setSeek(null)}
              onKeyUp={(e) => { if (seek != null) commit(e.currentTarget.valueAsNumber); }} onBlur={() => setSeek(null)} />
          <span>{formatTime(duration)}</span>
        </div>
      )}
      {quality && <span className="ymx-quality">{quality}</span>}
    </footer>
  );
}

function Home({ host }: { host: HTMLElement }) {
  const { nativeWave } = useShell();
  const sync = useSync();
  const room = sync.session === "connected" || sync.session === "reconnecting" ? sync.room : null;
  const status = room ? syncState(room) : null;
  const wave = parseStation(room?.station ?? null);
  const people = room?.listeners ?? [];
  const leader = people.find((p) => p.feeds)?.name || wave?.by;
  const reconnecting = sync.session === "reconnecting";
  const hasWave = !!room?.station && !room.station_unfed;
  const mode = () => setShell({ nativeWave: true });
  useLayoutEffect(() => {
    host.toggleAttribute("data-cover", !nativeWave);
    return () => host.removeAttribute("data-cover");
  }, [host, nativeWave]);
  if (nativeWave) return (
    <Button size="sm" variant="secondary" className="pointer-events-auto absolute top-2 right-3 rounded-full"
      onClick={() => setShell({ nativeWave: false })}><Waves /> К волне X</Button>
  );
  return (
    <div className="ymx-home">
      <section className="ymx-hero">
        <div className="flex items-center justify-center gap-2 px-4 text-[13px]">
          {status && <SyncDot tone={reconnecting ? "catching" : status.tone} />}
          {reconnecting ? "Переподключаемся…" : status?.text ?? "Личное прослушивание"}
        </div>
        <WaveArt lines={Math.min(3, people.length)} />
        <h1>{room ? (wave ? "Наша волна" : "Слушаем вместе") : "Моя волна"}</h1>
        <p className="max-w-full truncate px-5">{room ? (room.station_unfed ? "Ведущий вышел" :
          leader ? `Ведёт ${leader}` : sync.roomName) : "Персональная подборка"}</p>
        <div className="ymx-actions">
          {people.length > 0 && <button className="flex cursor-pointer -space-x-2.5 pr-2" aria-label="Участники комнаты"
            onClick={() => setShell({ together: true, tab: "people", invite: false })}>
            {people.slice(0, 4).map((p) => <Avatar key={p.peer} name={p.name} />)}
            {people.length > 4 && <span className="grid size-9 place-items-center rounded-full bg-surface-5 text-xs">+{people.length - 4}</span>}
          </button>}
          <Button className="rounded-full" onClick={() => setShell({ together: true, tab: "queue", invite: !!room })}>
            {room ? <><UserPlus /> Пригласить</> : <><Users /> Слушать вместе</>}
          </Button>
          {room && !hasWave && canStartWave(room) ?
            <Button className="rounded-full" variant="secondary" disabled={reconnecting}
              onClick={() => command({ c: "wave", seeds: wave?.seeds })}><Waves /> {wave ? "Продолжить волну" : "Включить волну"}</Button> :
            <Button className="rounded-full" variant="secondary" onClick={() => room ? setShell({ together: true, tab: "wave", invite: false }) : mode()}>
              <SlidersHorizontal /> {room ? "Волна" : "Плеер и режимы"}
            </Button>}
        </div>
        {room && <Button variant="link" size="sm" onClick={mode}>Плеер и режимы</Button>}
      </section>
      <WavePlayer room={room} />
    </div>
  );
}

/** Вставляемся только в готовую страницу волны. Авторизация и остальные
 * разделы остаются целиком в управлении клиента, включая его нижний плеер. */
export function WaveHome() {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const slot = document.createElement("div");
    slot.id = "ymx-wave";
    let frame = 0;
    const controls = '[data-test-id="VIBE_PLAYERBAR"], [data-test-id="MY_VIBE_PLAY_BUTTON"], [data-test-id="MY_VIBE_PAUSE_BUTTON"]';
    const place = () => {
      frame = 0;
      if (slot.isConnected && slot.parentElement?.querySelector(controls)) return;
      const root = document.querySelector('[class*="VibePage_root__"]');
      const available = root?.querySelector(controls);
      if (root && available) {
        if (slot.parentNode !== root) root.append(slot);
        setHost(slot);
      } else {
        slot.remove();
        setHost(null);
      }
    };
    const observer = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(place); });
    observer.observe(document.body, { childList: true, subtree: true });
    place();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); slot.remove(); };
  }, []);
  return host && <ShadowPortal host={host}><Home host={host} /></ShadowPortal>;
}
