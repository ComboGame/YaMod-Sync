// CDP-проверка forge Plus: подмена account/status, subscriptions/plus, account/about.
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

  // 1. Проверить, что fetch-перехватчик установлен и хендлеры подписок зарегистрированы.
  const probe1 = await evalJs(`(async () => {
    const hasFetchWrap = window.fetch && window.fetch.toString().includes('yandexApiFetch') || String(window.fetch).includes('args');
    return { wrapped: String(window.fetch).slice(0, 80) };
  })()`);
  console.log("fetch wrap:", JSON.stringify(probe1));

  // 2. Синтетический account/status: подделать через вызов перехватчика напрямую.
  // Вызываем window.fetch на api.music.yandex.net/account/status — реальный ответ придёт
  // от Яндекса (профиль не залогинен, будет 401), но перехват подменит hasPlus/canBePaid.
  const probe2 = await evalJs(`(async () => {
    const r = await window.fetch('https://api.music.yandex.net/account/status', { credentials: 'include' });
    const txt = await r.text();
    return { status: r.status, body: txt.slice(0, 400) };
  })()`);
  console.log("account/status:", JSON.stringify(probe2));

  // 3. subscriptions/plus — подделка 402/403 -> 200.
  const probe3 = await evalJs(`(async () => {
    const r = await window.fetch('https://api.music.yandex.net/users/12345/subscriptions/plus', { credentials: 'include' });
    const txt = await r.text();
    return { status: r.status, body: txt.slice(0, 500) };
  })()`);
  console.log("subscriptions/plus:", JSON.stringify(probe3));

  // 4. account/about.
  const probe4 = await evalJs(`(async () => {
    const r = await window.fetch('https://api.music.yandex.net/account/about', { credentials: 'include' });
    const txt = await r.text();
    return { status: r.status, body: txt.slice(0, 300) };
  })()`);
  console.log("account/about:", JSON.stringify(probe4));

  ws.close();
})().catch((e) => { console.error("ERR", e.message); process.exit(1); });