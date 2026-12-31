import { expect, test } from "bun:test";
import { once } from "node:events";
import { createGateway } from "./quick-tunnel";

test("the public page only serves the invitation, independent of the key", async () => {
  const gateway = createGateway(0);
  try {
    gateway.server.listen(0, "127.0.0.1");
    await once(gateway.server, "listening");
    const addr = gateway.server.address();
    if (!addr || typeof addr === "string") throw new Error("Missing HTTP listener");
    expect(addr.address).toBe("127.0.0.1");
    const origin = "http://127.0.0.1:" + addr.port;
    const secret = "z".repeat(32);
    const response = await fetch(origin + "/join#" + secret);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const page = await response.text();
    expect(page).toContain("ymx-room://join/");
    expect(page).not.toContain(secret);
    for (const path of ["/", "/sync", "/join?token=abc", "/assets"]) {
      expect((await fetch(origin + path)).status).toBe(404);
    }
    expect((await fetch(origin + "/join", { method: "POST" })).status).toBe(404);
  } finally {
    gateway.close();
  }
});
