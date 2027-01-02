import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Code2, Download, ListMusic, LogOut, Paintbrush, Radio, Sparkles, Users, X } from "lucide-react";
import { FaGithub } from "react-icons/fa";

import { Button } from "@ui/components/ui/button";
import { Card, CardTitle } from "@ui/components/ui/setting-row";
import { JoinForm } from "@ui/components/sync/join-form";
import { NowPlaying } from "@ui/components/sync/now-playing";
import { WaveCard } from "@ui/components/sync/wave-card";
import { ListenerList } from "@ui/components/sync/listeners";
import { QueueList } from "@ui/components/sync/queue";
import { Playground } from "@ui/components/playground";
import { IPChecker } from "@ui/components/ip-checker";
import { Appearance } from "./appearance";
import { FontChanger } from "@ui/components/font-changer";
import { Devtools } from "@ui/components/devtools";
import { DiscordRPC } from "@ui/components/discord-rpc";
import { TransitionSettings } from "@ui/components/transition-settings";
import { UncensoredAudio } from "@ui/components/uncensored-audio";
import { AutoLiker } from "@ui/components/auto-liker";
import { UpdateCard } from "@ui/components/update-card";
import { updateReady, useUpdate } from "@ui/hooks/use-update";
import { useSync } from "@ui/hooks/use-sync";
import { contentIn, modalIn, modalOut } from "@ui/lib/motion";
import { cn } from "@ui/lib/utils";
import { disconnect, type SyncState } from "~/mod/features/yandex-sync";
import { BrandMark } from "./brand";
import { clientVersion, openSettings, setShell, type SettingsScreen } from "./shell-state";

import modVersion from "../../../../../VERSION?raw";

const REPO_URL = "https://github.com/ComboGame/YandexMusicX-Desktop";

type Item = { id: SettingsScreen; label: string; icon: typeof Radio };

const GROUPS: { title: string; items: Item[] }[] = [
  {
    title: "Приложение",
    items: [
      { id: "appearance", label: "Внешний вид", icon: Paintbrush },
      { id: "features", label: "Возможности", icon: Sparkles },
      { id: "updates", label: "Обновления", icon: Download },
    ],
  },
  {
    title: "Комната",
    items: [
      { id: "room", label: "Подключение", icon: Radio },
      { id: "queue", label: "Очередь", icon: ListMusic },
      { id: "people", label: "Участники", icon: Users },
    ],
  },
  {
    title: "Система",
    items: [{ id: "system", label: "Разработчику", icon: Code2 }],
  },
];

const TITLES: Record<SettingsScreen, { title: string; text?: string }> = {
  room: { title: "Комната", text: "Сервер, комната и как вас видят остальные." },
  queue: { title: "Очередь комнаты", text: "Одна на всех. Клик по треку ставит его всей комнате." },
  people: { title: "Участники", text: "Все, кто сейчас слушает вместе с вами." },
  appearance: { title: "Внешний вид" },
  features: { title: "Возможности" },
  updates: { title: "Обновления", text: "Новые версии мода приходят сюда сами." },
  system: { title: "Разработчику", text: "Инструменты для отладки и сведения о моде." },
};

function inRoom(sync: SyncState) {
  return !!sync.room && (sync.session === "connected" || sync.session === "reconnecting");
}

function EmptyState(props: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-surface-5 px-6 py-12 text-center">
      <p className="text-strong text-[15px] font-bold">{props.title}</p>
      <p className="text-muted-foreground mt-1 max-w-[340px] text-[13px] leading-snug">{props.text}</p>
      {props.action && <div className="mt-4">{props.action}</div>}
    </div>
  );
}

function RoomScreen({ sync }: { sync: SyncState }) {
  if (!inRoom(sync)) return <JoinForm />;
  const room = sync.room!;
  const notice = sync.activity ?? room.notice;
  const latency = room.latency;
  const timings = [
    latency?.rtt_ms != null && `пинг ${latency.rtt_ms} мс`,
    latency?.command_ms != null && `ответ комнаты ${latency.command_ms} мс`,
    latency?.load_ms != null && `загрузка трека ${latency.load_ms} мс`,
  ].filter(Boolean);
  return (
    <div className="flex flex-col gap-3">
      {sync.session === "reconnecting" && (
        <p role="status" className="rounded-md border border-[#e08325]/40 bg-[#e08325]/10 px-3 py-2 text-[13px] text-strong">
          Связь с комнатой потеряна, переподключаюсь.
        </p>
      )}
      <NowPlaying room={room} />
      {notice && <p className="text-muted-foreground text-[13px] leading-snug">{notice[0]!.toUpperCase() + notice.slice(1)}</p>}
      <div className="settings-grid grid items-start gap-3">
        <WaveCard room={room} />
        <Card>
          <CardTitle title={sync.roomName ?? "Комната"} description={sync.quick ? "По ссылке через Cloudflare" : room.hosting ? `На этом компьютере: ${room.hosting}` : (sync.server ?? undefined)} />
          <Button variant="destructive" className="w-full" onClick={() => void disconnect()}>
            <LogOut /> {sync.quick === "host" ? "Закрыть комнату для всех" : "Выйти из комнаты"}
          </Button>
          {timings.length > 0 && <p className="text-muted-foreground mt-3 text-xs leading-relaxed">{timings.join(" · ")}</p>}
        </Card>
      </div>
    </div>
  );
}

function QueueScreen({ sync }: { sync: SyncState }) {
  if (!inRoom(sync) || !sync.room!.queue.length) {
    return (
      <EmptyState
        title="Очередь пуста"
        text={inRoom(sync) ? "Включите трек, альбом или волну в приложении — они станут очередью комнаты." : "Очередь появится, когда вы войдёте в комнату."}
        action={!inRoom(sync) && <Button onClick={() => setShell({ settings: "room" })}>Войти в комнату</Button>}
      />
    );
  }
  return (
    <Card className="p-2">
      <QueueList room={sync.room!} />
    </Card>
  );
}

function PeopleScreen({ sync }: { sync: SyncState }) {
  if (!inRoom(sync)) {
    return (
      <EmptyState
        title="Вы не в комнате"
        text="Здесь будут все, кто слушает вместе с вами."
        action={<Button onClick={() => setShell({ settings: "room" })}>Войти в комнату</Button>}
      />
    );
  }
  return (
    <Card className="p-2">
      <ListenerList room={sync.room!} />
    </Card>
  );
}

function FeaturesScreen() {
  return (
    <div className="settings-grid grid items-start gap-3">
      <UncensoredAudio />
      <DiscordRPC />
      <TransitionSettings />
      <AutoLiker />
    </div>
  );
}

function SystemScreen({ devtools }: { devtools: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      <Devtools />
      {devtools && <IPChecker />}
      {devtools && <Playground />}
      <Card>
        <CardTitle title="О моде" />
        <p className="text-muted-foreground text-[13px] leading-snug">
          Яндекс Музыка X для Windows с режимом «Вместе». Треки играют с вашего аккаунта: мод не открывает платное и не
          скачивает треки. Синхрон — ядро ym-sync, интерфейс и патчер выросли из Yandex Music Mod.
        </p>
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => window.open(REPO_URL, "_blank", "noreferrer")}>
          <FaGithub /> Исходный код
        </Button>
      </Card>
    </div>
  );
}

/**
 * Настройки мода — модальное окно, как настройки Modrinth App: разделы
 * группами слева, содержимое справа, версии внизу.
 */
export function SettingsModal({ screen, devtools }: { screen: SettingsScreen; devtools: boolean }) {
  const sync = useSync();
  const fresh = updateReady(useUpdate());
  const dialog = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const closing = useRef(false);

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    modalOut(dialog.current, backdrop.current, () => setShell({ settings: null }));
  }, []);

  useLayoutEffect(() => {
    modalIn(dialog.current, backdrop.current);
    dialog.current?.focus();
  }, []);

  useEffect(() => {
    contentIn(content.current?.children ? Array.from(content.current.children) : null);
  }, [screen]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !dialog.current?.querySelector('[aria-expanded="true"][role="combobox"]')) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const version = clientVersion();
  const { title, text } = TITLES[screen];
  return (
    <div className="fixed inset-0 z-[2147483000] flex items-center justify-center p-2 sm:p-6">
      <div ref={backdrop} className="absolute inset-0 bg-black/55 backdrop-blur-[6px]" onClick={close} aria-hidden />
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ymsync-settings-title"
        tabIndex={-1}
        className="relative flex settings-dialog h-full w-full flex-col overflow-hidden rounded-xl border border-surface-4 bg-surface-2 shadow-[var(--ms-shadow-floating)] outline-none"
      >
        <header className="flex items-center justify-between border-b border-surface-4 px-3 py-3 sm:px-6 sm:py-4">
          <h2 id="ymsync-settings-title" className="text-strong text-2xl font-bold">
            Настройки
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label="Закрыть"
            className="flex size-10 cursor-pointer items-center justify-center rounded-full bg-surface-4 text-foreground transition-colors outline-none hover:bg-surface-5 hover:text-strong focus-visible:ring-[3px] focus-visible:ring-brand-soft"
          >
            <X className="size-5" />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col min-[820px]:flex-row">
          <div className="shrink-0 border-b border-surface-4 p-2 min-[820px]:hidden">
            <select
              value={screen}
              onChange={(event) => openSettings(event.target.value as SettingsScreen)}
              aria-label="Разделы настроек"
              className="h-10 w-full rounded-md border border-surface-4 bg-surface-3 px-2 text-sm text-strong outline-none scheme-dark focus-visible:ring-[3px] focus-visible:ring-brand-soft"
            >
              {GROUPS.map((group) => (
                <optgroup key={group.title} label={group.title}>
                  {group.items.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                </optgroup>
              ))}
            </select>
          </div>
          <nav aria-label="Разделы настроек" className="hidden w-60 shrink-0 flex-col border-r border-surface-4 min-[820px]:flex">
            <div className="flex-1 overflow-y-auto px-3 py-4">
              {GROUPS.map((group) => (
                <div key={group.title} className="mb-4 last:mb-0">
                  <div className="text-muted-foreground mb-1.5 px-3 text-xs font-bold tracking-wide uppercase">{group.title}</div>
                  {group.items.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => openSettings(id)}
                      aria-current={screen === id ? "page" : undefined}
                      className={cn(
                        "flex h-10 w-full cursor-pointer items-center gap-2.5 rounded-md px-3 text-[15px] font-semibold transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-brand-soft",
                        screen === id ? "bg-brand-soft text-brand" : "text-foreground hover:bg-surface-4 hover:text-strong",
                      )}
                    >
                      <Icon className="size-[18px]" />
                      {label}
                      {id === "updates" && fresh && <span className="ml-auto size-2 rounded-full bg-brand" aria-label="есть обновление" />}
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2.5 border-t border-surface-4 px-5 py-3.5">
              <BrandMark className="size-6 shrink-0" />
              <div className="text-muted-foreground min-w-0 text-xs leading-snug">
                <div className="text-foreground truncate font-semibold">Яндекс Музыка X {modVersion.trim()}</div>
                <div className="truncate">{version ? `Клиент ${version}` : "Клиент Яндекс Музыки"}</div>
              </div>
            </div>
          </nav>
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6 sm:py-5">
            <div className="settings-content" ref={content} key={screen}>
              <div className="mb-4">
                <h3 className="text-strong text-xl font-bold">{title}</h3>
                {text && <p className="text-muted-foreground mt-0.5 text-[13px]">{text}</p>}
              </div>
              {screen === "room" && <RoomScreen sync={sync} />}
              {screen === "queue" && <QueueScreen sync={sync} />}
              {screen === "people" && <PeopleScreen sync={sync} />}
              {screen === "appearance" && <div className="flex flex-col gap-4"><Appearance /><FontChanger /></div>}
              {screen === "features" && <FeaturesScreen />}
              {screen === "system" && <SystemScreen devtools={devtools} />}
              {screen === "updates" && <UpdateCard />}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
