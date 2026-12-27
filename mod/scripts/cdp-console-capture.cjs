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
  const ev = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const logs = [];
  await send("Log.enable", {});
  await send("Runtime.enable", {});
  ws.addEventListener("message", (ev2) => {
    const msg = JSON.parse(ev2.data);
    if (msg.method === "Log.entryAdded") logs.push(`${msg.params.entry.level} ${msg.params.entry.source}: ${msg.params.entry.text.slice(0, 160)}`);
    if (msg.method === "Runtime.consoleAPICalled") logs.push(`console.${msg.params.type}: ${msg.params.args.map(a => a.value ?? JSON.stringify(a.preview)).join(' ').slice(0, 200)}`);
  });
  const out = await ev(`(async()=>{
    const r = await window.fetch('https://api.music.yandex.net/account/status');
    return { status: r.status, body: (await r.text()).slice(0, 200) };
  })()`);
  await new Promise((r) => setTimeout(r, 1500));
  console.log("result:", JSON.stringify(out));
  console.log("--- logs ---");
  for (const l of logs.filter((l) => l.includes("YandexApiFetch") || l.includes("hasPlus"))) console.log(l);
  ws.close();
})().catch((e) => console.error("ERR", e.message));