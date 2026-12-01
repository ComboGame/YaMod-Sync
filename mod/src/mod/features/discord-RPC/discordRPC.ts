import { observeLocalMusic } from "../yandex-sync/sonata";
import { DISCORD_SETTINGS, statusDisplay } from "./settings";
import type { DiscordPlayerState } from "./settings";

const settings = new Map<string, unknown>();
let initialized = false;
window.yandexMusicMod.onStorageChanged((key: string, value: unknown) => {
  if (Object.values(DISCORD_SETTINGS).includes(key)) settings.set(key, value);
});

void Promise.all(Object.values(DISCORD_SETTINGS).map(async (key) => {
  const value: unknown = await window.yandexMusicMod.getStorageValue(key);
  // Событие со свежим значением могло прийти раньше ответа на чтение.
  if (!settings.has(key)) settings.set(key, value);
})).then(() => { initialized = true; }).catch(() => {
  // Без загруженных настроек не публикуем: пользователь мог отключить статус.
});

window.__getPlayerState = (): DiscordPlayerState => {
  const enabled = initialized && settings.get(DISCORD_SETTINGS.enabled) !== false;
  return {
    enabled,
    showTrackButton: settings.get(DISCORD_SETTINGS.showTrackButton) !== false,
    showModButton: settings.get(DISCORD_SETTINGS.showModButton) !== false,
    statusDisplay: statusDisplay(settings.get(DISCORD_SETTINGS.statusDisplay)),
    data: enabled ? observeLocalMusic() : null,
  };
};
