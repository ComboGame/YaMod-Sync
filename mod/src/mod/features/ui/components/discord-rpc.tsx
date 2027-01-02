import { useEffect, useId, useRef, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@ui/components/ui/select";
import { PanelSection, SettingRow, StoredSwitch } from "@ui/components/ui/setting-row";
import { DISCORD_SETTINGS, statusDisplay } from "../../discord-RPC/settings";
import type { StatusDisplay } from "../../discord-RPC/settings";

const DISPLAY_OPTIONS = {
  app: "Приложение",
  track: "Трек",
  artist: "Исполнитель",
} satisfies Record<StatusDisplay, string>;

export function DiscordRPC() {
  const displayId = useId();
  const [display, setDisplay] = useState<StatusDisplay>("app");
  const edited = useRef(false);

  useEffect(() => {
    let active = true;
    void window.yandexMusicMod.getStorageValue(DISCORD_SETTINGS.statusDisplay).then((value) => {
      if (active && !edited.current) setDisplay(statusDisplay(value));
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  return (
    <PanelSection title="Discord" description="Только другие пользователи Discord видят кнопки в вашем статусе.">
      <StoredSwitch storageKey={DISCORD_SETTINGS.enabled} fallback={true} title="Показывать, что играет" hint="Трек и исполнитель в профиле Discord" />
      <StoredSwitch storageKey={DISCORD_SETTINGS.showTrackButton} fallback={true} title="Кнопка «Открыть трек»" />
      <StoredSwitch storageKey={DISCORD_SETTINGS.showModButton} fallback={true} title="Кнопка «Яндекс Музыка X»" />
      <SettingRow title="Короткий статус" hint="Что видно в списке участников Discord" htmlFor={displayId}>
        <Select value={display} onValueChange={(value) => {
          const next = statusDisplay(value);
          edited.current = true;
          setDisplay(next);
          window.yandexMusicMod.setStorageValue(DISCORD_SETTINGS.statusDisplay, next);
        }}>
          <SelectTrigger id={displayId} className="w-auto min-w-40 max-w-full text-foreground">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(DISPLAY_OPTIONS).map(([value, label]) => (
              <SelectItem key={value} value={value}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>
    </PanelSection>
  );
}
