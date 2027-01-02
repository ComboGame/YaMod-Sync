declare global {
  /** Что известно об обновлении мода (см. main/updater.ts). */
  type ModUpdateState = {
    status: "idle" | "checking" | "latest" | "available" | "downloading" | "ready" | "failed";
    current: string;
    version?: string;
    notes?: string;
    url?: string;
    size?: number;
    progress?: number;
    error?: string;
    checkedAt?: number;
  };

  interface Window {
    yandexMusicMod: {
      getStorageValue: (key: string) => Promise<any>;
      setStorageValue: (key: string, value: any) => void;
      onStorageChanged: (cb: (key: string, value: any) => void) => () => void;
      sync: {
        start: (config: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
        dismiss: () => Promise<void>;
        stop: () => Promise<{ ok: boolean }>;
        state: () => Promise<{
          status: { state: string; error?: string };
          room: { room: string; relay: string; host: boolean; quick?: boolean; directory?: string; link?: string } | null;
          pending?: string | null;
        }>;
        resume: () => Promise<{ ok: boolean }>;
        browse: (query: string | string[]) => Promise<{ rooms?: import("../mod/main/directory").Card[]; error?: string }>;
        rotate: () => Promise<void>;
        rooms: (
          relay: string,
          password: string,
        ) => Promise<
          | { ok: true; rooms: { name: string; listeners: string[]; track?: string; playing: boolean; wave?: boolean }[] }
          | { ok: false; error: string }
        >;
        command: (command: unknown) => void;
        reportPlayer: (state: unknown) => void;
        reportLoaded: (result: unknown) => void;
        onEvent: (cb: (message: unknown) => void) => () => void;
      };
      update?: {
        state: () => Promise<ModUpdateState>;
        check: () => Promise<ModUpdateState>;
        install: () => Promise<ModUpdateState>;
        onEvent: (cb: (state: ModUpdateState) => void) => () => void;
      };
    };
    VERSION: string;
    __ymsyncQuality?: typeof import("../mod/features/auto-best-quality/auto-best-quality").quality;
    __ymsyncAudio?: typeof import("../mod/features/uncensored-audio").archivePlayback;
    __ymsyncTransitions?: typeof import("../mod/features/transitions").transitions;
    __getPlayerState?: () => import("../mod/features/discord-RPC/settings").DiscordPlayerState;
  }
}

export {};
