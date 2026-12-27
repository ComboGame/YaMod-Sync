// Разовая CDP-проверка: подделка статуса Плюса в живом клиенте.
const list = await (await fetch("http://127.0.0.1:9333/json")).json();
const page = list.find(t => t.type === "page" && t.url.startsWith("music-application"));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0;
const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async expression => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result?.result?.value;
};
console.log("globals:", await evaluate("typeof window.yandexMusicMod + ' fetch-native:' + (window.fetch && !window.fetch.toString().includes('ymsync') ? 'yes' : 'no')"));
// Перехват следующего account/status: подменяем fetch вручную и дёргаем оригинальный API.
const result = await evaluate(`(async () => {
  const url = "https://api.music.yandex.net/account/status";
  const resp = await window.fetch(url, { credentials: "include" });
  const text = await resp.text();
  let data; try { data = JSON.parse(text); } catch { return { status: resp.status, raw: text.slice(0, 200) }; }
  const patched = window.__ymsyncTestPatch ? window.__ymsyncTestPatch(data) : data;
  return { status: resp.status, hasPlus: data.hasPlus, canBePaid: data.canBePaid, plus: data.plus ? { until: data.plus.until, autoRenew: data.plus.auto_renewable } : null, uid: data.account?.uid, patchedHasPlus: patched.hasPlus };
})()`);
console.log("account/status:", JSON.stringify(result));
const sub = await evaluate(`(async () => {
  const uid = (await (await window.fetch("https://api.music.yandex.net/account/status", {credentials:"include"})).json()).account.uid;
  const resp = await window.fetch("https://api.music.yandex.net/users/" + uid + "/subscriptions/plus");
  const text = await resp.text();
  let data; try { data = JSON.parse(text); } catch { return { status: resp.status, raw: text.slice(0, 200) }; }
  return { status: resp.status, hasPlus: data.hasPlus, until: data.plus?.until ?? null, keys: Object.keys(data) };
})()`);
console.log("subscriptions/plus:", JSON.stringify(sub));
ws.close();
