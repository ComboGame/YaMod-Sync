const list = await (await fetch("http://127.0.0.1:9333/json")).json();
const page = list.find(t => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const send = (method, params) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send("Runtime.enable", {});
const out = await send("Runtime.evaluate", { expression: `(async () => {
  const logs = [];
  const orig = console.log;
  console.log = (...a) => { const s = a.join(" "); if (s.includes("YandexApiFetch")) logs.push(s.slice(0, 220)); orig(...a); };
  const resp = await window.fetch("https://api.music.yandex.net/account/status?probe=" + Date.now(), { credentials: "include" });
  const t = await resp.text();
  console.log = orig;
  const f = String(window.fetch);
  return { status: resp.status, body: t.slice(0, 500), logs: logs.slice(0, 8), fetchLen: f.length, fetchHead: f.slice(0, 150) };
})()`, returnByValue: true, awaitPromise: true });
console.log(JSON.stringify(out.result?.result?.value ?? out.error ?? out.result, null, 1));
ws.close();
