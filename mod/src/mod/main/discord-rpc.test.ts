import { expect, mock, test } from "bun:test";
import { Client, ClientUser, CUSTOM_RPC_ERROR_CODE, RPC_ERROR_CODE } from "@xhayper/discord-rpc";
import type { SetActivity } from "@xhayper/discord-rpc";
import type { DiscordPlayerState } from "../features/discord-RPC/settings";

mock.module("electron", () => ({ BrowserWindow: { getAllWindows: () => [] } }));
const rpc = await import("./discord-rpc");

class FakeClient {
  listeners = new Map<string, () => void>();
  sent: (SetActivity | null)[] = [];
  hold?: Promise<void>;
  isConnected = true;
  destroyed = 0;
  user = {
    setActivity: async (activity: SetActivity) => {
      this.sent.push(activity);
      await this.hold;
    },
    clearActivity: async () => { this.sent.push(null); },
  };
  on(event: string, handler: () => void) { this.listeners.set(event, handler); }
  emit(event: string) { this.listeners.get(event)?.(); }
  async login() { this.emit("ready"); }
  async destroy() { this.destroyed++; this.emit("disconnected"); }
}

function flush() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function fixture(createClient = () => new FakeClient(), enabled = true) {
  const timers: { callback: () => void; delay: number }[] = [];
  const clients: FakeClient[] = [];
  const state: DiscordPlayerState = {
    enabled, showTrackButton: true, showModButton: true, statusDisplay: "app",
    data: { id: "123", title: "Трек", artist: "Автор", observedAtMs: 100_000, positionMs: 10_000, durationMs: 180_000, rate: 1 },
  };
  async function run(delay: number) {
    const index = timers.findIndex((timer) => timer.delay === delay);
    if (index < 0) throw new Error(`Missing timer: ${delay}`);
    timers.splice(index, 1)[0]!.callback();
    await flush();
  }
  expect(typeof rpc.createDiscordRpc).toBe("function");
  rpc.createDiscordRpc({
    createClient: () => {
      const client = createClient();
      clients.push(client);
      return client;
    },
    readPlayer: async () => state,
    schedule: (callback, delay) => { timers.push({ callback, delay }); },
  })();
  return { state, clients, timers, run, client: clients[0]! };
}

test("publishes immediately, ignores normal progress, and publishes a rapid track change", async () => {
  const { client, state, run } = fixture();
  await flush();
  expect(client.sent).toEqual([expect.objectContaining({ details: "Трек", startTimestamp: 90_000, endTimestamp: 270_000 })]);
  state.data = { ...state.data!, observedAtMs: 100_500, positionMs: 10_500 };
  await run(500);
  expect(client.sent).toHaveLength(1);
  state.data = { ...state.data!, id: "456", title: "Следующий", positionMs: 100 };
  await run(500);
  expect(client.sent[1]).toMatchObject({ details: "Следующий" });
});

test("small changes in room playback speed don't flood Discord with timestamp updates", async () => {
  const { client, state, run } = fixture();
  await flush();
  state.data = { ...state.data!, observedAtMs: 100_500, positionMs: 10_520, rate: 1.04 };
  await run(500);
  state.data = { ...state.data!, observedAtMs: 101_000, positionMs: 11_000, rate: 0.96 };
  await run(500);
  expect(client.sent).toHaveLength(1);
});

test("corrects timestamps on a seek and republishes live setting changes with no buttons", async () => {
  const { client, state, run } = fixture();
  await flush();
  expect(client.sent[0]).toMatchObject({
    statusDisplayType: 0,
    buttons: [
      { url: "https://music.yandex.ru/track/123" },
      { url: "https://github.com/ComboGame/YandexMusicX-Desktop" },
    ].map((button) => expect.objectContaining(button)),
  });
  state.data = { ...state.data!, observedAtMs: 100_500, positionMs: 60_000 };
  await run(500);
  expect(client.sent[1]).toMatchObject({ startTimestamp: 40_500, endTimestamp: 220_500 });
  state.showTrackButton = false;
  state.statusDisplay = "track";
  await run(500);
  expect(client.sent[2]).toMatchObject({
    statusDisplayType: 2,
    buttons: [expect.objectContaining({ url: "https://github.com/ComboGame/YandexMusicX-Desktop" })],
  });
  state.showModButton = false;
  state.statusDisplay = "artist";
  await run(500);
  expect(client.sent[3]).toMatchObject({ statusDisplayType: 1 });
  expect(client.sent[3]?.buttons).toBeUndefined();
});

test("serializes a public cover and each enabled button into SET_ACTIVITY", async () => {
  const client = new FakeClient();
  const requests: unknown[] = [];
  const user = new ClientUser({ request: async (command: string, args: unknown) => {
    requests.push({ command, args });
    return { data: null };
  } } as Client, { id: "1", username: "local-test" } as ConstructorParameters<typeof ClientUser>[1]);
  client.user.setActivity = async (activity) => { await user.setActivity(activity); };
  const { state, run } = fixture(() => client, false);
  await flush();

  state.enabled = true;
  state.data!.coverUri = "http://avatars.mds.yandex.net/get-music-content/123/cover/%%";
  await run(500);
  expect(requests[0]).toMatchObject({ command: "SET_ACTIVITY", args: { activity: {
    assets: { large_image: "https://avatars.mds.yandex.net/get-music-content/123/cover/300x300" },
    buttons: [
      { label: "Открыть трек", url: "https://music.yandex.ru/track/123" },
      { label: "Яндекс Музыка X", url: "https://github.com/ComboGame/YandexMusicX-Desktop" },
    ],
  } } });

  state.showModButton = false;
  await run(500);
  expect(requests[1]).toMatchObject({ args: { activity: {
    buttons: [{ label: "Открыть трек", url: "https://music.yandex.ru/track/123" }],
  } } });
});

test("clears once on pause and once on opt-out after participation resumes", async () => {
  const { client, state, run } = fixture();
  await flush();
  const track = state.data;
  state.data = null;
  await run(500);
  await run(500);
  state.data = track;
  await run(500);
  state.enabled = false;
  await run(500);
  await run(500);
  expect(client.sent).toEqual([expect.any(Object), null, expect.any(Object), null]);
});

test("awaits the activity RPC before polling again", async () => {
  const client = new FakeClient();
  const held = Promise.withResolvers<void>();
  client.hold = held.promise;
  const { timers, state, run } = fixture(() => client);
  await flush();
  expect(client.sent).toHaveLength(1);
  expect(timers).toHaveLength(0);
  state.data = null;
  held.resolve();
  await flush();
  await run(500);
  expect(client.sent).toEqual([expect.any(Object), null]);
});

test("schedules just one reconnect for repeated disconnects and a rejected login", async () => {
  let first = true;
  const { clients, timers, run } = fixture(() => {
    const client = new FakeClient();
    if (first) {
      first = false;
      client.login = async () => {
        client.emit("disconnected");
        client.emit("disconnected");
        throw new Error("Discord unavailable");
      };
    }
    return client;
  });
  await flush();
  expect(timers.filter((timer) => timer.delay === 3_000)).toHaveLength(1);
  expect(clients[0]?.destroyed).toBe(1);
  await run(3_000);
  expect(clients).toHaveLength(2);
  expect(clients[1]?.sent).toHaveLength(1);
  clients[0]?.emit("disconnected");
  expect(timers.filter((timer) => timer.delay === 3_000)).toHaveLength(0);
});

test("reconnects after a silent socket close even when there is no activity to send", async () => {
  const { client, clients, state, timers, run } = fixture(undefined, false);
  await flush();
  expect(client.sent).toEqual([]);
  client.isConnected = false;
  await run(500);
  expect(timers.filter((timer) => timer.delay === 3_000)).toHaveLength(1);
  client.emit("disconnected"); // The late notification must not create another timer.
  expect(timers.filter((timer) => timer.delay === 3_000)).toHaveLength(1);
  await run(3_000);
  expect(clients).toHaveLength(2);
  await run(500);
  expect(clients[1]?.sent).toEqual([]);
  state.enabled = true;
  await run(500);
  expect(clients[1]?.sent).toEqual([expect.any(Object)]);
});

test("stops the SDK heartbeat and watchdog after a silent socket close", async () => {
  const sdk = new Client({ clientId: "1283109459463377011" });
  const first = Object.assign(new FakeClient(), { transport: sdk.transport });
  const { run } = fixture(() => first, false);
  await flush();
  let ticks = 0;
  const heartbeatTimer = setInterval(() => { ++ticks; }, 25);
  const timeoutTimer = setTimeout(() => { ++ticks; }, 25);
  Object.assign(sdk.transport, { heartbeatTimer, timeoutTimer });
  try {
    first.isConnected = false;
    await run(500);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ticks).toBe(0);
    expect(first.destroyed).toBe(1);
  } finally {
    clearInterval(heartbeatTimer);
    clearTimeout(timeoutTimer);
  }
});

test("clears unacknowledged first activity after reconnect and retries the clear until ACK", async () => {
  const first = new FakeClient();
  const request = Promise.withResolvers<void>();
  first.hold = request.promise;
  const second = new FakeClient();
  let clearAttempts = 0;
  second.user.clearActivity = async () => {
    second.sent.push(null);
    if (++clearAttempts === 1) throw Object.assign(new Error("Service unavailable"), { code: RPC_ERROR_CODE.SERVICE_UNAVAILABLE });
  };
  let firstConnection = true;
  const { state, timers, clients, run } = fixture(() => {
    if (!firstConnection) return second;
    firstConnection = false;
    return first;
  });
  await flush();
  expect(first.sent).toHaveLength(1);
  state.enabled = false;
  request.reject(Object.assign(new Error("No response"), { code: CUSTOM_RPC_ERROR_CODE.REQUEST_TIMEOUT }));
  await flush();
  expect(first.destroyed).toBe(1);
  expect(timers.filter((timer) => timer.delay === 3_000)).toHaveLength(1);
  await run(3_000);
  expect(clients).toHaveLength(2);
  await run(500);
  expect(second.sent).toEqual([null]);
  await run(3_000);
  expect(second.sent).toEqual([null, null]);
  await run(500);
  expect(second.sent).toEqual([null, null]);
});

test("does not reconnect or clear an empty session after a validation rejection", async () => {
  const client = new FakeClient();
  const request = Promise.withResolvers<void>();
  client.hold = request.promise;
  const { state, clients, run } = fixture(() => client);
  await flush();
  state.enabled = false;
  request.reject(Object.assign(new Error("Invalid payload"), { code: RPC_ERROR_CODE.INVALID_PAYLOAD }));
  await flush();
  await run(3_000);
  await run(500);
  expect(clients).toHaveLength(1);
  expect(client.destroyed).toBe(0);
  expect(client.sent).toEqual([expect.any(Object)]);
});

test("clears an uncertain first activity that failed without losing the connection", async () => {
  const client = new FakeClient();
  const request = Promise.withResolvers<void>();
  client.hold = request.promise;
  const { state, run } = fixture(() => client);
  await flush();
  state.enabled = false;
  request.reject(Object.assign(new Error("Unknown server outcome"), { code: RPC_ERROR_CODE.UNKNOWN_ERROR }));
  await flush();
  await run(3_000);
  await run(500);
  expect(client.sent).toEqual([expect.any(Object), null]);
});
