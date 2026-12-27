const http = require("http");
const PORT = Number(process.argv[2] || 9380);
function get(path) {
  return new Promise((res, rej) => {
    http.get({ host: "127.0.0.1", port: PORT, path }, (r) => {
      let d = "";
      r.on("data", (c) => (d += c));
      r.on("end", () => res(d));
    }).on("error", rej);
  });
}
(async () => {
  const list = JSON.parse(await get("/json/list"));
  const page = list.find((x) => x.type === "page" && x.url.includes("music-application"));
  const WebSocket = globalThis.WebSocket;
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const send = (m, p) =>
    new Promise((res, rej) => {
      const mid = ++id;
      pending.set(mid, { res, rej });
      ws.send(JSON.stringify({ id: mid, method: m, params: p }));
    });
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
    }
  });
  await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  const r = await send("Runtime.evaluate", {
    expression: 'String(window.fetch).slice(0,200) + " || yandexApiFetch=" + String(window.fetch).includes("yandexApiFetch")',
    returnByValue: true,
  });
  console.log("fetch:", r.result.value);
  const r2 = await send("Runtime.evaluate", {
    expression: '(async()=>{const r=await window.fetch("https://api.music.yandex.net/account/status");return r.status;})()',
    returnByValue: true,
    awaitPromise: true,
  });
  console.log("direct status fetch:", r2.result.value);
  ws.close();
})().catch((e) => console.error("ERR", e.message));