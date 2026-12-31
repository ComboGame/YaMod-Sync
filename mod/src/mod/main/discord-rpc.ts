import { BrowserWindow } from "electron";
import { Client, CUSTOM_RPC_ERROR_CODE, RPC_ERROR_CODE, StatusDisplayType } from "@xhayper/discord-rpc";
import type { SetActivity } from "@xhayper/discord-rpc";
import type { DiscordPlayerState } from "../features/discord-RPC/settings";

const CLIENT_ID = "1283109459463377011";
const POLL_MS = 500;
const RETRY_MS = 3000;
const TIMESTAMP_DRIFT_MS = 1500;

type Activity = SetActivity & { startTimestamp: number; endTimestamp: number };
type RpcClient = {
  readonly isConnected: boolean;
  readonly transport?: object;
  user?: {
    setActivity(activity: SetActivity): Promise<unknown>;
    clearActivity(): Promise<unknown>;
  };
  on(event: "ready" | "disconnected", handler: () => void): unknown;
  login(): Promise<unknown>;
  destroy(): Promise<unknown>;
};

function stopClosedIpcTimers(client: RpcClient) {
  if (client.isConnected || !client.transport) return;
  // @xhayper/discord-rpc 1.5.1 выходит из close() до очистки таймеров,
  // если сокет уже закрыт. Останавливаем оставшиеся таймеры перед destroy().
  const ipc = client.transport as {
    heartbeatTimer?: ReturnType<typeof setInterval>;
    timeoutTimer?: ReturnType<typeof setTimeout>;
  };
  if (ipc.heartbeatTimer !== undefined) clearInterval(ipc.heartbeatTimer);
  if (ipc.timeoutTimer !== undefined) clearTimeout(ipc.timeoutTimer);
}

function rpcErrorCode(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
}

function isTransportFailure(code: unknown): boolean {
  return code === CUSTOM_RPC_ERROR_CODE.CONNECTION_ENDED ||
    code === CUSTOM_RPC_ERROR_CODE.NOT_CONNECTED ||
    code === CUSTOM_RPC_ERROR_CODE.REQUEST_TIMEOUT ||
    code === "EPIPE" || code === "ECONNRESET";
}

function publicCover(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const cover = value.trim().replaceAll("%%", "300x300").replace(/^(?:https?:)?\/\//i, "");
    const url = new URL(`https://${cover}`);
    if (!["avatars.yandex.net", "avatars.mds.yandex.net"].includes(url.hostname) ||
        url.username || url.password || url.port || url.search || url.hash) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

function makeActivity(state: DiscordPlayerState | undefined): { activity: Activity; key: string } | null {
  if (!state?.enabled || !state.data) return null;
  const { id, title, artist, coverUri, observedAtMs, positionMs, durationMs, rate } = state.data;
  if (!/^[1-9]\d*$/.test(id)) return null;
  // Поправки синхронизации (±5%) кратковременные, а не новый темп всего трека.
  const displayRate = rate >= 0.95 && rate <= 1.05 ? 1 : rate;

  const buttons: NonNullable<SetActivity["buttons"]> = [];
  if (state.showTrackButton) buttons.push({ label: "Открыть трек", url: `https://music.yandex.ru/track/${id}` });
  if (state.showModButton) buttons.push({ label: "Яндекс Музыка X", url: "https://github.com/ComboGame/YandexMusicX-Desktop" });
  const fields: SetActivity = {
    type: 2,
    details: Array.from(title).slice(0, 128).join(""),
    state: Array.from(artist).slice(0, 128).join(""),
    largeImageKey: publicCover(coverUri),
    statusDisplayType: state.statusDisplay === "track" ? StatusDisplayType.DETAILS
      : state.statusDisplay === "artist" ? StatusDisplayType.STATE
      : StatusDisplayType.NAME,
    buttons: buttons.length ? buttons : undefined,
    instance: false,
  };
  return {
    key: JSON.stringify([id, displayRate, fields]),
    activity: {
      ...fields,
      startTimestamp: Math.round(observedAtMs - positionMs / displayRate),
      endTimestamp: Math.round(observedAtMs + (durationMs - positionMs) / displayRate),
    },
  };
}

export function createDiscordRpc({
  createClient,
  readPlayer,
  schedule = setTimeout,
}: {
  createClient: () => RpcClient;
  readPlayer: () => Promise<DiscordPlayerState | undefined>;
  schedule?: (callback: () => void, delay: number) => void;
}): () => void {
  type Connection = { client: RpcClient; ready: boolean; published: ReturnType<typeof makeActivity> };
  let connection: Connection | null = null;
  // Отправленная команда могла примениться без ответа. Храним это отдельно
  // от подтверждённого снимка соединения: очистка относится к тому же PID.
  let mayBePublished = false;
  let started = false;
  let polling = false;

  function reconnect(current: Connection) {
    // Login, poll и событие отключения могут заметить один и тот же разрыв.
    if (connection !== current) return;
    connection = null;
    stopClosedIpcTimers(current.client);
    void current.client.destroy().catch(() => {});
    schedule(connect, RETRY_MS);
  }

  async function poll() {
    const current = connection;
    let delay = POLL_MS;
    try {
      if (!current?.ready) return;
      // IPC 1.5.1 не всегда посылает disconnected уже закрытому сокету.
      if (!current.client.isConnected) {
        reconnect(current);
        return;
      }
      const user = current.client.user;
      if (!user) return;
      const state = await readPlayer();
      if (connection !== current) return;
      const next = makeActivity(state);
      const previous = current.published;
      if (!next && !mayBePublished) return;
      if (next && previous?.key === next.key &&
          Math.abs(previous.activity.startTimestamp - next.activity.startTimestamp) < TIMESTAMP_DRIFT_MS &&
          Math.abs(previous.activity.endTimestamp - next.activity.endTimestamp) < TIMESTAMP_DRIFT_MS) return;

      const wasPossiblyPublished = mayBePublished;
      try {
        if (next) {
          mayBePublished = true;
          await user.setActivity(next.activity);
        } else {
          await user.clearActivity();
          mayBePublished = false;
        }
        current.published = next;
      } catch (error) {
        const code = rpcErrorCode(error);
        if (code === RPC_ERROR_CODE.INVALID_PAYLOAD || code === RPC_ERROR_CODE.INVALID_COMMAND ||
            code === RPC_ERROR_CODE.INVALID_PERMISSIONS || code === CUSTOM_RPC_ERROR_CODE.NOT_CONNECTED) {
          // Явный отказ или отказ до отправки не меняет прежний статус.
          mayBePublished = wasPossiblyPublished;
        } else {
          current.published = null;
        }
        if (!current.client.isConnected || isTransportFailure(code)) reconnect(current);
        else delay = RETRY_MS;
      }
    } catch {
      // Ошибка чтения плеера не означает разрыв RPC.
      delay = RETRY_MS;
    } finally {
      schedule(() => void poll(), delay);
    }
  }

  function connect() {
    const client = createClient();
    const current: Connection = { client, ready: false, published: null };
    connection = current;
    const retry = () => reconnect(current);
    client.on("disconnected", retry);
    client.on("ready", () => {
      if (connection !== current) return;
      current.ready = true;
      if (!polling) {
        polling = true;
        void poll();
      }
    });
    void client.login().catch(retry);
  }

  return () => {
    if (!started) {
      started = true;
      connect();
    }
  };
}

const start = createDiscordRpc({
  createClient: () => new Client({ clientId: CLIENT_ID }),
  async readPlayer() {
    const [win] = BrowserWindow.getAllWindows();
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return undefined;
    try {
      return await win.webContents.executeJavaScript("window.__getPlayerState?.()");
    } catch {
      // Окно закрылось или перезагрузилось за время чтения.
      return undefined;
    }
  },
});

export function startDiscordRpc() {
  start();
}
