import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Toaster } from "@ui/components/ui/sonner";
import { PlayerQuality } from "@ui/components/auto-best-quality";
import { ArchiveNowPlaying } from "@ui/components/archive-now-playing";
import { onUpdate } from "@ui/hooks/use-update";
import { useSync } from "@ui/hooks/use-sync";
import { ShadowPortal } from "@ui/lib/shadow";
import { FixedHost } from "@ui/shell/fixed-host";
import { RailSettingsButton } from "@ui/shell/rail";
import { useApplyAppearance } from "@ui/shell/appearance";
import { SettingsModal } from "@ui/shell/settings";
import { openSettings, setShell, useShell } from "@ui/shell/shell-state";
import { Together } from "@ui/shell/together";
import { WaveReactions } from "@ui/components/sync/track-actions";
import { TopBar } from "@ui/shell/top-bar";
import { markRoom } from "@ui/client-tweaks";
import { canStartWave, waveOwner } from "~/mod/features/yandex-sync";

const TARGET_SELECTOR = 'div[class*="NavbarDesktopUserWidget_userProfileContainer"]';
const CONTAINER_ID = "mod-sheet-container";

/**
 * Место мода в сайдбаре клиента — над профилем. Сайдбар клиент перерисовывает
 * при навигации, поэтому место поддерживается наблюдателем (не чаще раза за кадр).
 */
function useNavbarSlot() {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    let scheduled = false;
    const place = () => {
      scheduled = false;
      const target = document.querySelector(TARGET_SELECTOR);
      let container = document.getElementById(CONTAINER_ID);
      if (target) {
        if (!container) {
          container = document.createElement("div");
          container.id = CONTAINER_ID;
          container.style.display = "flex";
          container.style.justifyContent = "center";
          target.parentNode?.insertBefore(container, target);
        }
        setSlot(container);
      } else {
        container?.remove();
        setSlot(null);
      }
    };
    place();
    const observer = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(place);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      document.getElementById(CONTAINER_ID)?.remove();
    };
  }, []);
  return slot;
}

/** Что клиенту знать о комнате для своих правок (client-tweaks.ts). */
function useRoomMarks() {
  const sync = useSync();
  useEffect(() => {
    if (sync.pending) setShell({ together: true, settings: null });
  }, [sync.pending]);
  const room = sync.room;
  const inRoom = !!room && (sync.session === "connected" || sync.session === "reconnecting");
  const hideModes = inRoom && (!canStartWave(room) || waveOwner(room) !== null);
  useEffect(() => markRoom({ inRoom, hideModes }), [inRoom, hideModes]);
}

/** О новой версии — один тост на версию. */
function useUpdateToast() {
  useEffect(
    () =>
      onUpdate((update) => {
        if (update?.status !== "available" || !update.version) return;
        const version = update.version;
        void window.yandexMusicMod.getStorageValue("update/notified").then((seen) => {
          if (seen === version) return;
          window.yandexMusicMod.setStorageValue("update/notified", version);
          toast(`Вышла версия ${version}`, {
            description: "Обновить можно в настройках мода, в разделе «Обновления».",
            action: { label: "Открыть", onClick: () => openSettings("updates") },
            duration: 12_000,
          });
        });
      }),
    [],
  );
}

export default function App() {
  useApplyAppearance();
  useRoomMarks();
  useUpdateToast();
  const shell = useShell();
  const slot = useNavbarSlot();
  const [devtools, setDevtools] = useState(false);

  useEffect(() => {
    void window.yandexMusicMod.getStorageValue("devtools/enabled").then((on) => setDevtools(on === true));
    return window.yandexMusicMod.onStorageChanged((key, value) => {
      if (key === "devtools/enabled") setDevtools(value === true);
    });
  }, []);

  return (
    <>
      <PlayerQuality />
      <ArchiveNowPlaying />
      {slot && <ShadowPortal host={slot}><RailSettingsButton /></ShadowPortal>}
      {/* Справа остаются кнопки окна клиента: три по 2.75rem. */}
      <FixedHost id="ymsync-topbar" style={{ top: "0", left: "0", right: "8.25rem", height: "var(--ms-topbar)", zIndex: "703" }}>
        <TopBar />
      </FixedHost>
      <WaveReactions />
      {shell.together && <Together />}
      {shell.settings && <SettingsModal screen={shell.settings} devtools={devtools} />}
      <Toaster position="bottom-right" />
    </>
  );
}
