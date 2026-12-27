// Синтетическая проверка forge Plus: моки на window.fetch отдают готовые ответы.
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
  if (!page) throw new Error("no page target");
  const WebSocket = globalThis.WebSocket;
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const send = (method, params) =>
    new Promise((res, rej) => {
      const mid = ++id;
      pending.set(mid, { res, rej });
      ws.send(JSON.stringify({ id: mid, method, params }));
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

  // Моки: account/status — реальный no-plus; subscriptions/plus — 403.
  await evalJs(`(() => {
    const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
    window.fetch = function (...args) {
      const url = String(args[0] && args[0].url || args[0]);
      if (url.includes('/account/status')) return Promise.resolve(json(200, { result: { account: { account: { uid: '1', display_name: 't', hasPlus: false } }, permissions: { until: '2027-01-01T00:00:00+00:00', values: ['landing-play'], default: ['landing-play'] } }, invocationInfo: {} }));
      if (url.includes('/account/about')) return Promise.resolve(json(200, { result: { geoRegionIso: 'ru', hasPlus: false, hasMusicSubscription: false, isChild: false, options: [], userSessionRegionIso: 'ru', serviceAvailable: true }, invocationInfo: {} }));
      if (url.includes('/subscriptions/plus')) return Promise.resolve(json(403, { error: { name: 'no_subscription', message: 'nope' }, invocationInfo: {} }));
      return Promise.resolve(new Response('{}', { status: 500 }));
    };
    return 'mocked';
  })()`);

  const status = await evalJs(`(async () => { const r = await window.fetch('https://api.music.yandex.net/account/status'); return { status: r.status, body: await r.text() }; })()`);
  console.log("account/status ->", status.status, status.body.slice(0, 260));

  const about = await evalJs(`(async () => { const r = await window.fetch('https://api.music.yandex.net/account/about'); return { status: r.status, body: await r.text() }; })()`);
  console.log("account/about ->", about.status, about.body.slice(0, 260));

  const sub = await evalJs(`(async () => { const r = await window.fetch('https://api.music.yandex.net/users/12345/subscriptions/plus'); return { status: r.status, body: await r.text() }; })()`);
  console.log("subscriptions/plus ->", sub.status, sub.body.slice(0, 300));

  ws.close();
})().catch((e) => { console.error("ERR", e.message); process.exit(1); });