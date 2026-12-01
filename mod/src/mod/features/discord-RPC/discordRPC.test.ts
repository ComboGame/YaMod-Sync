import { afterAll, beforeAll, expect, test } from "bun:test";

const source = "https://audio.example.invalid/track-1#t=0";
const audio = { src: source, currentSrc: source, currentTime: 12, duration: 180, playbackRate: 1, readyState: 4, paused: false, ended: false };
const track = {
  data: { type: "vibeTrack", meta: {
    type: "music", id: "123", title: "Трек", artists: [{ name: "Автор" }],
    coverUri: "", albums: [{ coverUri: "avatars.yandex.net/get-music-content/123/album/%%" }],
  } },
  mediaSourceData: { src: source },
};
const state = {
  playerState: { status: { value: "playing" }, progress: { value: { position: 11, duration: 180 } } },
  currentMediaPlayer: { value: { currentAudioElement: { value: audio } } },
  queueState: { currentEntity: { value: { entity: track } } },
};
const activePlayback: { value: { state: unknown } } = { value: { state } };
const facade = {
  playbackController: { activePlayback },
  setContext() {},
  setProgress() {},
  getState: () => state,
};
const documentFixture = {
  querySelector: () => null,
  body: { firstElementChild: {} },
  __reactContainer$fixture: { stateNode: { current: { memoizedState: { memoizedState: facade } } } },
};
const globals = {
  window: Object.getOwnPropertyDescriptor(globalThis, "window"),
  document: Object.getOwnPropertyDescriptor(globalThis, "document"),
};
let storageChanged: (key: string, value: unknown) => void;
const windowFixture = {
  yandexMusicMod: {
    getStorageValue: async () => undefined,
    onStorageChanged: (callback: typeof storageChanged) => { storageChanged = callback; },
  },
  __getPlayerState: undefined as unknown as () => {
    enabled: boolean;
    showModButton: boolean;
    showTrackButton: boolean;
    statusDisplay: string;
    data: unknown;
  },
};

beforeAll(async () => {
  Object.defineProperty(globalThis, "window", { value: windowFixture, configurable: true });
  Object.defineProperty(globalThis, "document", { value: documentFixture, configurable: true });
  await import("./discordRPC");
});

afterAll(() => {
  for (const [key, descriptor] of Object.entries(globals)) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test("reports local Wave audio and timing without a rendered player bar", () => {
  expect(windowFixture.__getPlayerState()).toMatchObject({
    enabled: true, showTrackButton: true, showModButton: true, statusDisplay: "app",
    data: { id: "123", title: "Трек", artist: "Автор", positionMs: 12000, durationMs: 180000 },
  });
});

test("falls back to the album cover and prefers the track cover when present", () => {
  expect(windowFixture.__getPlayerState().data).toMatchObject({ coverUri: track.data.meta.albums[0]!.coverUri });
  const uri = "avatars.yandex.net/get-music-content/123/track/%%";
  track.data.meta.coverUri = uri;
  try {
    expect(windowFixture.__getPlayerState().data).toMatchObject({ coverUri: uri });
  } finally {
    track.data.meta.coverUri = "";
  }
});

test("excludes paused and loading playback and an active promotional player", () => {
  try {
    for (const status of ["paused", "loadingMediaSource", "buffering"]) {
      state.playerState.status.value = status;
      expect(windowFixture.__getPlayerState().data).toBeNull();
    }
    state.playerState.status.value = "playing";
    activePlayback.value = { state: {} };
    expect(windowFixture.__getPlayerState().data).toBeNull();
  } finally {
    state.playerState.status.value = "playing";
    activePlayback.value = { state };
  }
});

test("does not claim the new track until its actual audio source has switched", () => {
  try {
    // src уже присвоен новому треку, но браузер пока воспроизводит currentSrc.
    audio.currentSrc = "https://audio.example.invalid/another-track#t=0";
    expect(windowFixture.__getPlayerState().data).toBeNull();
    audio.currentSrc = source;
    track.data.meta.title = "Промокод Upgrade";
    expect(windowFixture.__getPlayerState().data).toBeNull();
    track.data.meta.title = "Трек";
    track.data.type = "unloaded";
    expect(windowFixture.__getPlayerState().data).toBeNull();
  } finally {
    audio.currentSrc = source;
    track.data.meta.title = "Трек";
    track.data.type = "vibeTrack";
  }
});

test("updates Discord settings independently without reloading the window", () => {
  storageChanged("discordRPC/showTrackButton", false);
  storageChanged("discordRPC/showModButton", false);
  storageChanged("discordRPC/statusDisplay", "artist");
  expect(windowFixture.__getPlayerState()).toMatchObject({
    enabled: true, showTrackButton: false, showModButton: false, statusDisplay: "artist",
  });
  storageChanged("discordRPC/enabled", false);
  expect(windowFixture.__getPlayerState()).toMatchObject({ enabled: false, data: null });
});
