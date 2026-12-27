// Прямой тест: вызывает window.fetch c request-объектом и логирует, попадает ли
// в yandexApiFetch; печатает все console.log с маркером YandexApiFetch.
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
      const logs = [];
      const orig = console.log;
      console.log = (...a) => { const s = a.map(String).join(" "); if (s.includes("YandexApiFetch")) logs.push(s); orig(...a); };
      const innerFetch = window.fetch;
      // Вызов с request-объектом (путь, который ждёт yandexApiFetch)
      const req = new Request("https://api.music.yandex.net/account/status", { method: "GET" });
      const r = await innerFetch(req);
      const body = await r.text();
      console.log = orig;
      return JSON.stringify({ logs, body: body.slice(0, 700) });
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  console.log(res.result?.value || JSON.stringify(res));
  ws.close();
})().catch((e) => { console.error(e.message); process.exit(1); });