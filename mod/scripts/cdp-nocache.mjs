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
  // сколько копий рендерера в performance? проверим через fetch с no-cache
  const resp = await fetch("music-application://desktop/yandexMusicMod/renderer.js?nc=" + Date.now(), { cache: "no-store" });
  const t = await resp.text();
  return { len: t.length, hasResponseBranch: t.includes("response branch"), head: t.slice(0, 60) };
})()`, returnByValue: true, awaitPromise: true });
console.log(JSON.stringify(out.result?.result?.value ?? out.error ?? out.result));
ws.close();
