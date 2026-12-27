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
  const orig = window.fetch;
  window.fetch = function (...args) { window.__fetchCalls = (window.__fetchCalls || 0) + 1; return orig(...args); };
  const resp = await orig("https://api.music.yandex.net/account/status?probe2=" + Date.now(), { credentials: "include" });
  const t = await resp.text();
  window.fetch = orig;
  return { calls: window.__fetchCalls, len: t.length, hasPlus: t.includes("hasPlus"), body: t.slice(0, 300) };
})()`, returnByValue: true, awaitPromise: true });
console.log(JSON.stringify(out.result?.result?.value ?? out.error, null, 1));
ws.close();
