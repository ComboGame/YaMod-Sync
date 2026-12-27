// Проверка: patchAccountResponse в живом renderer'е + прогон handlers.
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
    expression: `(() => {
      const out = {};
      // глобальное состояние модуля
      out.hasGlobals = typeof window.__yandexSync !== "undefined";
      // ручной прогон patchAccountResponse через window-хендлер, если экспонирован
      // ищем по скриптам
      const scripts = [...document.scripts].map(s => s.src).filter(Boolean);
      out.scripts = scripts.slice(0, 6);
      // прямой тест: имитируем ответ Yandex на status
      const raw = {"result":{"account":{"now":"2026-12-22T09:53:27+03:00","region":225,"regionCode":"ru","serviceAvailable":true},"permissions":{"until":"2026-12-22T06:53:27+00:00","values":["landing-play","feed-play","mix-play"],"default":["landing-play","feed-play","mix-play"]}}};
      // вызываем модульный хендлер через обёртку window.fetch — единственный путь
      return JSON.stringify(out);
    })()`,
    returnByValue: true,
  });
  console.log(res.result?.value || JSON.stringify(res));
  ws.close();
})().catch((e) => { console.error(e.message); process.exit(1); });