const list = await (await fetch("http://127.0.0.1:9333/json")).json();
const page = list.find(t => t.type === "page" && t.url.includes("music-application"));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
const logs = [];
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.method === "Runtime.consoleAPICalled") logs.push(m.params.args.map(a => a.value ?? JSON.stringify(a.preview)).join(" "));
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const send = (method, params) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send("Runtime.enable", {});
const out = await send("Runtime.evaluate", { expression: `(async () => {
  const r = await window.fetch("https://api.music.yandex.net/account/status", { credentials: "include" });
  const t = await r.text();
  return t.slice(0, 200);
})()`, returnByValue: true, awaitPromise: true });
console.log("fetch result:", JSON.stringify(out.result?.result?.value ?? out.error ?? out.result));
console.log("console:", logs.filter(l => l.includes("YandexApiFetch")).slice(-5));
ws.close();
