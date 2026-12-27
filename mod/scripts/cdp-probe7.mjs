const list = await (await fetch("http://127.0.0.1:9333/json")).json();
const page = list.find(t => t.type === "page");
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
await send("Page.enable", {});
await send("Log.enable", {});
await send("Page.navigate", { url: "music-application://desktop/" });
await new Promise(r => setTimeout(r, 15000));
const out = await send("Runtime.evaluate", { expression: `(async () => {
  const resp = await window.fetch("https://api.music.yandex.net/account/status", { credentials: "include" });
  const t = await resp.text();
  return { status: resp.status, body: t.slice(0, 900) };
})()`, returnByValue: true, awaitPromise: true });
console.log(JSON.stringify(out.result?.result?.value ?? out.error ?? out.result, null, 1));
console.log("LOGS:", logs.filter(x => x.includes("YandexApiFetch")).slice(-15));
ws.close();
