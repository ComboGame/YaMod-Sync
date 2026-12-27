const list = await (await fetch("http://127.0.0.1:9333/json")).json();
const page = list.find(t => t.type === "page" && t.url.includes("music-application"));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const out = await send("Runtime.evaluate", { expression: `(async () => {
  const scripts = [...document.scripts].map(s => s.src).filter(Boolean);
  const resp = await fetch("/yandexMusicMod/renderer.js");
  const text = await resp.text();
  const hasPatch = text.includes("YandexApiFetch");
  const hasInitCall = text.lastIndexOf("initFetchInterceptor();") > text.length - 200;
  return { scripts: scripts.slice(0, 5), bundleLen: text.length, hasPatch, hasInitCall };
})()`, returnByValue: true, awaitPromise: true });
console.log(JSON.stringify(out.result?.result?.value ?? out.error ?? out.result));
ws.close();
