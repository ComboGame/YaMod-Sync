import { expect, test } from "bun:test";
import { crossfadeLength, isContinuousPair, secondsSetting, transitionCurves } from "./model";

test("clamps persisted seconds and shortens the overlap for short tracks", () => {
  expect(secondsSetting(undefined)).toBe(5);
  expect(secondsSetting(20)).toBe(12);
  expect(secondsSetting(0)).toBe(1);
  expect(crossfadeLength(12, 4, 20)).toBe(2);
  expect(crossfadeLength(4, 180, 120)).toBe(4);
});

test("preserves the natural seam for consecutive tracks on one album disc", () => {
  const first = { albums: [{ id: 12, trackPosition: { volume: 1, index: 3 } }] };
  expect(isContinuousPair(first, { albums: [{ id: "12", trackPosition: { volume: 1, index: 4 } }] })).toBe(true);
  expect(isContinuousPair(first, { albums: [{ id: 12, trackPosition: { volume: 2, index: 4 } }] })).toBe(false);
  expect(isContinuousPair(first, { albums: [{ id: 12, trackPosition: { volume: 1, index: 3 } }] })).toBe(false);
});

test("uses equal power throughout the overlap, with exact endpoints", () => {
  const { incoming, outgoing } = transitionCurves();
  expect(incoming[0]).toBe(0);
  expect(outgoing[0]).toBe(1);
  expect(incoming.at(-1)).toBe(1);
  expect(outgoing.at(-1)).toBe(0);
  for (let i = 0; i < incoming.length; i++) {
    expect(incoming[i]! ** 2 + outgoing[i]! ** 2).toBeCloseTo(1, 6);
  }
});
