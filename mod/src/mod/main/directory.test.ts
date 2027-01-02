import { expect, test } from "bun:test";
import { directoryRelay, parseInvitation } from "../invitation";
import { publication, validCard, type CreateRoom } from "./directory";

const host = "one-two-three.trycloudflare.com";
const options: CreateRoom = { title: "Тест", capacity: 2, access: "password", control: true, presenter: false, track: false, provider: "auto" };

test("only exact Cloudflare hosts and bounded cards are admitted", () => {
  const card = { title: "test", capacity: 2, people: 1, locked: false, host, id: "a".repeat(32) };
  expect(validCard(card)).toBe(true);
  for (const other of ["localhost", "127.0.0.1", host + "#key", host + "/sync", host + ":443", "bad@" + host, host + ".invalid", "any.a.2na.am"]) {
    expect(directoryRelay(other)).toBeNull();
    expect(validCard({ ...card, host: other })).toBe(false);
  }
  expect(validCard({ ...card, id: "home" })).toBe(false);
  expect(validCard({ ...card, people: 3 })).toBe(false);
  const key = "x".repeat(32);
  expect(parseInvitation("ymx-room://join/" + host + "#p." + key)?.password).toBe(key);
});

test("hidden rooms never publish, protected rooms send only opted-in metadata and are withdrawn", async () => {
  const calls: any[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_: unknown, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return Response.json({ code: "ABCD1234" });
  }) as unknown as typeof fetch;
  try {
    const hidden = publication({ ...options, access: "hidden" }, "private", () => {});
    hidden.start(host);
    hidden.close();
    expect(calls).toHaveLength(0);
    let ok = false;
    const listing = publication(options, "private", (_, live) => { ok = live; });
    listing.snapshot({ peers: 2, track: { title: "private" } });
    listing.start(host);
    await Bun.sleep(10);
    listing.close();
    expect(ok).toBe(true);
    expect(calls.map(c => c.op)).toEqual(["publish", "remove"]);
    expect(Object.keys(calls[0].data).sort()).toEqual(["capacity", "host", "locked", "owner", "people", "title"]);
    expect(calls[0].data.owner === calls[1].data.owner).toBe(true);
    expect(JSON.stringify(calls).includes("private")).toBe(false);
  } finally { globalThis.fetch = original; }
});
