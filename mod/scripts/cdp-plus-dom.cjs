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
  const evalJs = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  // 1. Есть ли кнопка входа (эффект интервала плюс-модуля).
  const btn = await evalJs('!!document.querySelector(\'button[class*="WelcomePage_loginButton__"]\')');
  console.log("login button present:", btn);
  // 2. Счётчик fetch-вызовов до/после — сработал ли перехватчик на api.music.
  const cnt = await evalJs(`(async () => {
    let n = 0;
    const orig = window.fetch;
    window.fetch = function(...a){ n++; return orig(...a); };
    await window.fetch('https://api.music.yandex.net/account/status');
    window.fetch = orig;
    return n;
  })()`);
  console.log("fetch count wrapper hits:", cnt);
  ws.close();
})().catch((e) => console.error("ERR", e.message));