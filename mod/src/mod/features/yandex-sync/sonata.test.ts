import { expect, test } from "bun:test";
import { liveWave } from "./sonata";

function playingWave() {
  return {
    playerState: { status: { value: "playing" }, progress: { value: { position: 73.4562, duration: 180 } } },
    currentContext: { value: { data: { type: "vibe", seeds: ["genre:rock"], meta: { id: "local" } } } },
    queueState: {
      index: { value: 3 },
      currentEntity: { value: { entity: { data: {
        type: "vibeTrack", meta: { id: 42, albums: [{ id: 7 }], title: "Test", durationMs: 180000 },
      } } } },
    },
  };
}

test("the live wave uses the current song, its exact position and preset", () => {
  const state = playingWave();
  const wave = liveWave(state);
  expect(wave?.position_ms).toBe(73456);
  expect(wave?.seeds).toEqual(["genre:rock"]);
  expect(wave?.track).toMatchObject({ track_id: "42", album_id: "7", duration_ms: 180000 });
  state.currentContext.value.data.seeds = [];
  state.queueState.currentEntity.value.entity.data.type = "music";
  expect(liveWave(state)?.seeds).toEqual([]);
});

test("a paused, finished, non-music or room track is never adopted", () => {
  const state = playingWave();
  state.playerState.status.value = "paused";
  expect(liveWave(state)).toBeNull();
  state.playerState.status.value = "playing";
  state.playerState.progress.value.position = 180;
  expect(liveWave(state)).toBeNull();
  state.playerState.progress.value.position = 55;
  state.queueState.currentEntity.value.entity.data.type = "ad";
  expect(liveWave(state)).toBeNull();
  state.queueState.currentEntity.value.entity.data.type = "music";
  state.currentContext.value.data.type = "album";
  expect(liveWave(state)).toBeNull();
  state.currentContext.value.data.type = "vibe";
  state.currentContext.value.data.meta.id = "ymsync-room-1";
  expect(liveWave(state)).toBeNull();
});
