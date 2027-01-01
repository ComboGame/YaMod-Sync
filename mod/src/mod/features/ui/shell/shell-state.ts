import { useEffect, useState } from "react";

export type SettingsScreen = "room" | "queue" | "people" | "appearance" | "features" | "updates" | "system";

export type ShellState = {
  /** Открытый экран настроек мода, null — настройки закрыты. */
  settings: SettingsScreen | null;
  together: boolean;
  nativeWave: boolean;
  tab: "queue" | "people" | "wave" | "chat" | "history";
  invite: boolean;
};

let state: ShellState = { settings: null, together: false, nativeWave: false, tab: "queue", invite: false };
const listeners = new Set<(state: ShellState) => void>();

export function getShell() {
  return state;
}

export function setShell(patch: Partial<ShellState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener(state);
}

export function openSettings(screen: SettingsScreen = "appearance") {
  setShell({ settings: screen });
}

export function useShell(): ShellState {
  const [current, setCurrent] = useState(state);
  useEffect(() => {
    listeners.add(setCurrent);
    setCurrent(state);
    return () => {
      listeners.delete(setCurrent);
    };
  }, []);
  return current;
}

/** Версии для подвала настроек: клиента (из user agent приложения) и мода. */
export function clientVersion(): string | null {
  return /(?:Sync|YandexMusicX|X)\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? null;
}
