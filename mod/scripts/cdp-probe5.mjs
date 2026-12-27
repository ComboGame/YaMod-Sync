const list = await (await fetch("http://127.0.0.1:9333/json")).json();
const page = list.find(t => t.type === "page" && t.url.includes("music-application"));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const out = await send("Runtime.evaluate", { expression: `(async () => {
  const resp = await window.fetch("https://api.music.yandex.net/account/status", { credentials: "include" });
  const data = await resp.json();
  const wrapped = data && typeof data === "object" && data.result && typeof data.result === "object";
  return { wrapped, keys: Object.keys(data), resultKeys: data.result ? Object.keys(data.result) : null };
})()`, returnByValue: true, awaitPromise: true });
console.log(JSON.stringify(out.result?.result?.value ?? out.error ?? out.result));
ws.close();
