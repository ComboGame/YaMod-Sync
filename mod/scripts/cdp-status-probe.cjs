// Точечный тест: вызывает window.fetch на account/status и печатает полный ответ,
// затем проверяет наличие хендлеров через обход модуля.
const http = require("http");
const WS = globalThis.WebSocket;

const port = process.argv[2] || "9419";

function getTargets() {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${port}/json/list`, (res) => {
      let d = "";
      res.on("data", (c) => (d += c));
      res.on("end", () => resolve(JSON.parse(d)));
    }).on("error", reject);
  });
}

(async () => {
  const targets = await getTargets();
  const page = targets.find((t) => t.type === "page");
  if (!page) { console.log("no page target"); process.exit(1); }
  const ws = new WS(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const send = (method, params) => new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result); pending.delete(msg.id); }
  };
  await new Promise((r) => { ws.onopen = r; });
  await send("Runtime.enable", {});
  const res = await send("Runtime.evaluate", {
    expression: `(async () => {
      const out = {};
      const r = await fetch("https://api.music.yandex.net/account/status");
      out.status = r.status;
      out.body = await r.text();
      return JSON.stringify(out);
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  console.log(res.result?.value || JSON.stringify(res));
  ws.close();
})().catch((e) => { console.error(e.message); process.exit(1); });