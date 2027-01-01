import { expect, test } from "bun:test";
import { roomMediaKeys } from "./media-keys";

test("room keys ignore local queue boundaries and restore the latest player actions", () => {
  const handlers = new Map<string, (() => void) | null>();
  const session = { setActionHandler: (key: string, fn: (() => void) | null) => handlers.set(key, fn) } as unknown as MediaSession;
  const calls: string[] = [];
  const enable = roomMediaKeys(session, c => calls.push(c));
  session.setActionHandler("nexttrack", () => calls.push("solo"));
  handlers.get("nexttrack")?.();
  enable(true);
  session.setActionHandler("nexttrack", null);
  session.setActionHandler("previoustrack", () => calls.push("back"));
  session.setActionHandler("pause", () => calls.push("pause"));
  for (const key of ["nexttrack", "previoustrack", "pause"]) handlers.get(key)?.();
  enable(false);
  expect(handlers.get("nexttrack")).toBeNull();
  handlers.get("previoustrack")?.();
  expect(calls).toEqual(["solo", "next", "prev", "pause", "back"]);
});
