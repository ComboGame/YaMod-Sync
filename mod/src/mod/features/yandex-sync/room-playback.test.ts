import { expect, test } from "bun:test";
import { RoomPlaybackLoads, roomPlaybackIssue } from "./room-playback";

test("only explicit availability on the active local room track is a denial", () => {
  const player = { roomQueue: true, trackId: "a", status: "idle", available: false };
  expect(roomPlaybackIssue("a", player, null)).toBe("unavailable");
  expect(roomPlaybackIssue("b", player, null)).toBeNull();
  expect(roomPlaybackIssue("a", { ...player, roomQueue: false }, null)).toBeNull();
  expect(roomPlaybackIssue("a", { ...player, available: undefined }, null)).toBeNull();
});

test("a timeout or media error is not an entitlement decision", () => {
  const player = { roomQueue: true, trackId: "a", status: "mediaElementError", available: undefined };
  expect(roomPlaybackIssue("a", player, null)).toBe("load-failed");
  expect(roomPlaybackIssue("a", null, "a")).toBe("load-failed");
  expect(roomPlaybackIssue("b", player, "a")).toBeNull();
});

test("recovered playback overrides the old loading failure", () => {
  const player = { roomQueue: true, trackId: "a", status: "playing", available: true };
  expect(roomPlaybackIssue("a", player, "a")).toBeNull();
});

test("a hung Sonata load becomes a generic local failure after the bridge deadline", () => {
  const loads = new RoomPlaybackLoads();
  loads.start("a", 100);
  expect(loads.failure("a", 15_099)).toBeNull();
  expect(roomPlaybackIssue("a", null, loads.failure("a", 15_100))).toBe("load-failed");
  loads.start("a", 15_100);
  expect(loads.failure("a", 15_101)).toBe("a");
  expect(loads.failure("b", 15_101)).toBeNull();
});

test("reconnecting to the same track ignores a late failure from the old attempt", () => {
  const loads = new RoomPlaybackLoads();
  const previous = loads.start("a", 100);
  loads.reset();
  const current = loads.start("a", 1000);
  loads.finish(previous, false);
  expect(loads.failure("a", 1200)).toBeNull();
  loads.finish(current, false);
  expect(loads.failure("a", 1200)).toBe("a");
  loads.reset();
  expect(loads.failure("a", 20_000)).toBeNull();
});

test("recovery and room track changes retire previous local failures", () => {
  const loads = new RoomPlaybackLoads();
  loads.finish(loads.start("a", 0), false);
  loads.observe("a", true);
  expect(loads.failure("a", 100)).toBeNull();
  loads.finish(loads.start("a", 100), false);
  loads.observe("b", false);
  expect(loads.failure("a", 100)).toBeNull();
});

test("a transient playing status cannot cancel an unfinished load deadline", () => {
  const loads = new RoomPlaybackLoads();
  const player = { roomQueue: true, trackId: "a", status: "playing", available: true };
  loads.start("a", 0);
  loads.observe("a", true);
  expect(roomPlaybackIssue("a", player, loads.failure("a", 15_000))).toBeNull();
  expect(roomPlaybackIssue("a", { ...player, status: "loadingMediaSource" }, loads.failure("a", 15_000))).toBe("load-failed");
});
