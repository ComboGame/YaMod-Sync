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
  const f = window.fetch;
  // достаем замыкание через строку: нет. Проверим косвенно — сколько скриптов с yandexMusicMod/renderer
  const scripts = [...document.scripts].map(s => s.src).filter(s => s.includes("yandexMusicMod"));
  // проверим, что вернёт fetch на api.music.yandex.net без обёртки: если response branch есть в исходнике,
  // то ответ должен быть пересобран. Сравним content-length с оригиналом.
  return { scripts };
})()`, returnByValue: true });
console.log(JSON.stringify(out.result?.result?.value ?? out.error ?? out.result));
// прямой запрос к серверу без мода
const resp = await fetch(page.url.replace("music-application://desktop/", "http://127.0.0.1:9333/") + "yandexMusicMod/renderer.js").catch(() => null);
if (resp) { const t = await resp.text(); console.log("served len", t.length, "has response branch:", t.includes("response branch")); }
ws.close();
