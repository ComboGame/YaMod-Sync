// Проверка: что видит renderer, и где живёт account/status.
const { WebSocket } = globalThis.WebSocket ? { WebSocket: globalThis.WebSocket } : require("ws");
const http = require("http");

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
  const ws = new WebSocket(page.webSocketDebuggerUrl);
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
  // Проверка XHR-перехвата: делаем request account/status через window.fetch И XHR.
  const res = await send("Runtime.evaluate", {
    expression: `(async () => {
      const out = {};
      // fetch
      const r1 = await fetch("https://api.music.yandex.net/account/status");
      out.fetchStatus = r1.status;
      out.fetchBody = await r1.text();
      // XHR
      const xhr = await new Promise((resolve) => {
        const x = new XMLHttpRequest();
        x.open("GET", "https://api.music.yandex.net/account/status");
        x.onload = () => resolve({ status: x.status, text: x.responseText });
        x.onerror = () => resolve({ error: true });
        x.send();
      });
      out.xhrStatus = xhr.status;
      out.xhrText = xhr.text || String(xhr.error);
      out.hasPlusInFetch = /"hasPlus":true|"canBePaid":true/.test(out.fetchBody);
      out.hasPlusInXhr = /"hasPlus":true|"canBePaid":true/.test(out.xhrText);
      return JSON.stringify(out);
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  console.log(res.result?.value || JSON.stringify(res));
  ws.close();
})().catch((e) => { console.error(e.message); process.exit(1); });