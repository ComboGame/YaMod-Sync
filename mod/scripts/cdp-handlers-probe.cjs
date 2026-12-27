const http = require("http");
const PORT = Number(process.argv[2] || 9380);
function get(path) {
  return new Promise((res, rej) => {
    http.get({ host: "127.0.0.1", port: PORT, path }, (r) => {
      let d = "";
      r.on("data", (c) => (d += c));
      r.on("end", () => res(d));
    }).on("error", rej);
  });
}
(async () => {
  const list = JSON.parse(await get("/json/list"));
  const page = list.find((x) => x.type === "page" && x.url.includes("music-application"));
  const WebSocket = globalThis.WebSocket;
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const send = (m, p) =>
    new Promise((res, rej) => {
      const mid = ++id;
      pending.set(mid, { res, rej });
      ws.send(JSON.stringify({ id: mid, method: m, params: p }));
    });
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
    }
  });
  await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  const ev = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };

  // 1. Сколько обработчиков зарегистрировано в модуле (через прямой зов yandexApiFetch).
  const probe = await ev(`(async()=>{
    // Перехватываем console.log из обёртки yandexApiFetch.
    const logs=[];
    const oldLog=console.log;
    console.log=function(...a){logs.push(a.map(String).join(' '));return oldLog.apply(console,a);};
    const r=await window.fetch('https://api.music.yandex.net/account/status');
    console.log=oldLog;
    return {status:r.status, logs:logs.slice(0,6)};
  })()`);
  console.log("probe:", JSON.stringify(probe));

  // 2. Подделка 403 на subscriptions/plus через моки.
  const sub = await ev(`(async()=>{
    window.fetch=function(...args){
      const url=String(args[0]&&args[0].url||args[0]);
      if(url.includes('/subscriptions/plus')) return Promise.resolve(new Response(JSON.stringify({error:{name:'no_subscription'}}),{status:403,headers:{'content-type':'application/json'}}));
      return Promise.resolve(new Response('{}',{status:500}));
    };
    const r=await window.fetch('https://api.music.yandex.net/users/12345/subscriptions/plus');
    return {status:r.status, body:await r.text()};
  })()`);
  console.log("sub:", JSON.stringify(sub));

  ws.close();
})().catch((e) => console.error("ERR", e.message));