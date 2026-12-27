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
const out = await send("Runtime.evaluate", { expression: `(() => {
  const src = [...document.scripts].map(s => s.src).filter(Boolean);
  const w = window.__yandexSync ? "has __yandexSync" : "no __yandexSync";
  return { src, w, href: location.href };
})()`, returnByValue: true });
console.log(JSON.stringify(out.result?.result?.value));
ws.close();
