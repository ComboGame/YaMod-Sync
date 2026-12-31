import { expect, test } from "bun:test";
import { fromCommandLine, parseInvitation, QUICK_ROOM } from "./invitation";

const key = "aB_4-".repeat(6) + "0Z";
const host = "one-two-three.trycloudflare.com";
const link = `https://${host}/join#${key}`;
const protocol = `ymx-room://join/${host}#${key}`;

test("pasted link and Windows launch arguments select the same secure room", () => {
  const invite = { link, relay: `wss://${host}/sync`, password: key, room: QUICK_ROOM };
  expect(parseInvitation(" " + link + " ")).toEqual(invite);
  expect(parseInvitation(protocol)).toEqual(invite);
  expect(fromCommandLine(["app.exe", protocol, "--other"])).toBe(link);
  expect(fromCommandLine(["app.exe", link])).toBeNull();
});

test("incomplete or unrelated URLs never turn into relay connections", () => {
  for (const other of ["localhost", "127.0.0.1", "trycloudflare.com", host + ".example.org",
    host + ":8080", "user@" + host, "foo." + host, "bad/path", host + "?q=1"]) {
    expect(parseInvitation(link.replace(host, other))).toBeNull();
    expect(fromCommandLine([protocol.replace(host, other)])).toBeNull();
  }
  for (const bad of [link.split("#")[0]!, link.slice(0, -1), link + "x", link.replace("https:", "http:"),
    link.replace("#", "?key="), link.replace("/join", "/admin"), link.replace(key, "%".repeat(32))]) {
    expect(parseInvitation(bad)).toBeNull();
  }
});
