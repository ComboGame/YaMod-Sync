import { expect, test } from "bun:test";
import { roomDetails } from "./room-details";

test("room invitation contains only the address and the room name", () => {
  expect(roomDetails("ws://192.0.2.1:8787", "Друзья")).toBe("Сервер: ws://192.0.2.1:8787\nКомната: Друзья");
  expect(roomDetails("wss://music.example/ws", "home")).toContain("wss://music.example/ws");
});

test("incomplete or private connection details are not copied", () => {
  for (const address of [null, "этот компьютер", "ws://a:b@host", "wss://host?key=test", "ws://host/#private", "https://host"]) {
    expect(roomDetails(address, "home")).toBe("");
  }
  expect(roomDetails("ws://host", null)).toBe("");
});
