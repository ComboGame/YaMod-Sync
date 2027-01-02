import { canStartWave, waveOwner } from "~/mod/features/yandex-sync";
import { HomeModes } from "./home-modes";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import {
  AudioWaveform,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Disc3,
  Download,
  Heart,
  History,
  ListMusic,
  Mic2,
  Music2,
  Search,
  Settings,
  Smile,
  Sparkles,
  Ticket,
  TrendingUp,
  User,
  Users,
} from "lucide-react";

import { updateReady, useUpdate } from "@ui/hooks/use-update";
import { BrandMark } from "./brand";
import { navigate, useRoute, type Section } from "./route";
import { useSync } from "@ui/hooks/use-sync";
import { waveLabel } from "@ui/components/sync/wave-card";
import { openSettings, setShell, useShell } from "./shell-state";

const ICONS: Record<Section, typeof Search> = {
  wave: AudioWaveform,
  search: Search,
  trends: TrendingUp,
  concerts: Ticket,
  books: BookOpen,
  kids: Smile,
  collection: Heart,
  album: Disc3,
  artist: Mic2,
  playlist: ListMusic,
  chart: TrendingUp,
  genre: Music2,
  history: History,
  settings: Settings,
  profile: User,
  other: Music2,
};

const DRAG = { WebkitAppRegion: "drag" } as CSSProperties;
const NO_DRAG = { WebkitAppRegion: "no-drag" } as CSSProperties;

/** Можно ли сейчас назад/вперёд — по Navigation API Chromium, где он есть. */
function useHistoryState() {
  const nav = (window as any).navigation;
  const read = () => ({ back: nav?.canGoBack ?? true, forward: nav?.canGoForward ?? true });
  const [state, setState] = useState(read);
  useEffect(() => {
    if (!nav?.addEventListener) return;
    const update = () => setState(read());
    nav.addEventListener("currententrychange", update);
    return () => nav.removeEventListener("currententrychange", update);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return state;
}

function RoundButton(props: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
      disabled={props.disabled}
      style={NO_DRAG}
      className="flex size-7 cursor-pointer items-center justify-center rounded-full border border-surface-4 bg-surface-2 text-foreground transition-colors outline-none hover:bg-surface-4 hover:text-strong focus-visible:ring-[3px] focus-visible:ring-brand-soft disabled:cursor-default disabled:opacity-40 disabled:hover:bg-surface-2"
    >
      {props.children}
    </button>
  );
}

/** Вышла новая версия мода — видно сразу, а поставить можно в настройках. */
function UpdatePill() {
  const update = useUpdate();
  if (!updateReady(update)) return null;
  return (
    <button
      type="button"
      onClick={() => openSettings("updates")}
      style={NO_DRAG}
      aria-label={`Вышла версия ${update!.version}: открыть обновления`}
      title={`Обновление ${update!.version}`}
      className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-brand px-2 text-[13px] font-semibold text-black transition-[filter] outline-none hover:brightness-110 focus-visible:ring-[3px] focus-visible:ring-brand-soft min-[1280px]:px-3"
    >
      <Download className="size-4" aria-hidden />
      <span className="hidden whitespace-nowrap min-[1560px]:inline">Обновление {update!.version}</span>
    </button>
  );
}

/**
 * Верхняя панель окна с навигацией, поиском и доступом к возможностям мода.
 * Свободное место перетаскивает окно, справа остаются системные кнопки.
 */
export function TopBar() {
  const route = useRoute();
  const { together } = useShell();
  const sync = useSync();
  const room = sync.session === "connected" || sync.session === "reconnecting" ? sync.room : null;
  const count = room?.listeners.length ?? 0;
  const wave = room && route.section === "wave" ? waveLabel(room) : null;
  const history = useHistoryState();
  const Icon = ICONS[route.section];
  return (
    <header style={DRAG} className="app-bar flex h-[var(--ms-topbar)] items-center gap-1 pr-2 select-none min-[560px]:gap-2">
      <button
        type="button"
        onClick={() => {
          if (window.matchMedia("(max-width: 959px)").matches) setShell({ together: false, invite: false });
          if (location.pathname !== "/") navigate("/");
        }}
        aria-label="Яндекс Музыка X, на главную"
        title="На главную"
        style={NO_DRAG}
        className="flex h-12 px-2 min-[540px]:px-3 gap-2 shrink-0 cursor-pointer items-center justify-center outline-none focus-visible:ring-[3px] focus-visible:ring-brand-soft"
      >
        <BrandMark className="size-8 min-[740px]:size-10" />
        <span className="hidden min-[1000px]:block text-strong text-[18px] tracking-tight font-bold">Яндекс Музыка X</span>
      </button>
      <div className="hidden min-[640px]:flex items-center gap-1.5">
        <RoundButton label="Назад" onClick={() => history.back && window.history.back()} disabled={!history.back}>
          <ChevronLeft className="size-4" />
        </RoundButton>
        <RoundButton label="Вперёд" onClick={() => history.forward && window.history.forward()} disabled={!history.forward}>
          <ChevronRight className="size-4" />
        </RoundButton>
      </div>
      <nav aria-label="Где вы" className="ml-2 hidden min-w-0 overflow-hidden items-center gap-2 text-[15px] font-semibold min-[1240px]:flex">
        <Icon className="text-foreground size-[18px] shrink-0" aria-hidden />
        <span className="text-strong shrink-0">{route.title}</span>
        {route.detail && (
          <>
            <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
            <span className="text-foreground truncate">{route.detail}</span>
          </>
        )}
      </nav>
      {route.section === "wave" && (!room || (canStartWave(room) && waveOwner(room) === null)) && <HomeModes together={together} />}
      {wave && (
        <button type="button" style={NO_DRAG} title={`${wave} · Открыть настройки волны`}
          onClick={() => setShell({ together: true, tab: "wave", invite: false })}
          className="hidden min-w-0 max-w-64 cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] text-muted-foreground hover:bg-surface-4 hover:text-strong focus-visible:ring-2 focus-visible:ring-brand min-[740px]:flex">
          <AudioWaveform className="size-4 shrink-0 text-brand min-[1240px]:hidden" aria-hidden />
          <span className="truncate">{wave}</span>
          <ChevronRight className="size-3.5 shrink-0" aria-hidden />
        </button>
      )}
      <div className="min-w-0 flex-1" />
      <button
        type="button"
        onClick={() => {
          if (innerWidth < 960) setShell({ together: false, invite: false });
          navigate("/search");
        }}
        style={NO_DRAG}
        aria-label="Поиск"
        className="flex h-8 min-[1150px]:w-52 shrink-0 cursor-pointer items-center gap-2 rounded-full border border-surface-4 bg-surface-2 px-1.5 min-[1150px]:px-3 text-[13px] text-muted-foreground transition-colors outline-none hover:border-surface-5 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-brand-soft"
      >
        <Search className="size-4" aria-hidden />
        <span className="hidden min-[1150px]:block truncate whitespace-nowrap">Поиск музыки</span>
      </button>
      <div className="hidden min-[600px]:contents"><UpdatePill /></div>
      <button
        type="button"
        style={NO_DRAG}
        aria-label="Слушать вместе"
        aria-expanded={together}
        onClick={() => setShell({ together: !together, invite: false })}
        className="flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-brand-soft px-1.5 min-[440px]:px-3 text-sm font-semibold text-brand hover:brightness-125 focus-visible:ring-2 focus-visible:ring-brand"
      >
        <Users className="size-[18px]" />
        <span className="hidden min-[490px]:inline">Вместе</span>{count > 0 && <span className="hidden min-[520px]:inline">· {count}</span>}
      </button>
      <button
        type="button"
        onClick={() => openSettings("features")}
        style={NO_DRAG}
        aria-label="Возможности"
        aria-haspopup="dialog"
        title="Возможности"
        className="flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-full border border-surface-4 px-2 text-[13px] font-semibold whitespace-nowrap text-foreground transition-colors outline-none hover:bg-surface-4 hover:text-strong focus-visible:ring-[3px] focus-visible:ring-brand-soft min-[560px]:px-3"
      >
        <Sparkles className="size-4 text-brand" aria-hidden />
        <span className="hidden min-[1450px]:inline">Возможности</span>
      </button>
    </header>
  );
}
