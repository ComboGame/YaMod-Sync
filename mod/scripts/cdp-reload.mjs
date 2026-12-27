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
await send("Network.enable", {});
await send("Page.enable", {});
const resp = await send("Page.navigate", { url: "music-application://desktop/index.html?fresh=" + Date.now() });
// подождём загрузку
await new Promise(r => setTimeout(r, 12000));
const evalOut = await send("Runtime.evaluate", { expression: `(async () => {
  const resp = await fetch("music-application://desktop/yandexMusicMod/renderer.js?x=" + Date.now(), { cache: "no-store" });
  const t = await resp.text();
  const resp2 = await fetch("music-application://desktop/index.html?y=" + Date.now(), { cache: "no-store" });
  const h = await resp2.text();
  return { rendererLen: t.length, hasResponseBranch: t.includes("response branch"), rendererHead: t.slice(0, 50), htmlHasScript: h.includes("yandexMusicMod/renderer.js") };
})()`, returnByValue: true, awaitPromise: true });
console.log(JSON.stringify(evalOut.result?.result?.value ?? evalOut.error));
ws.close();
