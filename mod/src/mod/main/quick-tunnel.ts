import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { connect, type Socket } from "node:net";
import path from "node:path";
import { createInterface } from "node:readline";
import { INVITE_SCHEME, parseInvitation } from "../invitation";

// Static page. The fragment is read in the guest's browser, never rendered by the server.
const invitePage = `<!doctype html><html lang="ru"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Слушать вместе · Яндекс Музыка X</title>
<style>
*{box-sizing:border-box}body{margin:0;display:grid;place-items:center;min-height:100dvh;background:#101112;color:white;font:16px/1.5 system-ui,sans-serif}
main{width:min(440px,92vw);text-align:center;padding:36px 20px}strong{color:#4ff294}h1{font-size:clamp(26px,7vw,36px);letter-spacing:-.04em;margin:24px 0 8px}
p{margin:0;color:#b1b5b3}a{color:inherit}#open{display:block;color:#101112;background:#4ff294;border-radius:16px;padding:15px 8px;font-weight:650;text-decoration:none;margin:28px 0 20px}
#open[hidden]{display:none}footer{margin-top:32px;font-size:14px;color:#b1b5b3}svg{display:block;margin:0 auto 12px}
</style><main><svg width="66" height="66" viewBox="0 0 66 66" stroke="#4ff294" stroke-width="6" stroke-linecap="round"><path d="M5 29v8m11-18v28m11-37v46m11-33v20m11-28v36m11-24v12"/></svg>
<strong>Яндекс Музыка X</strong><h1>Слушать вместе</h1>
<p id="info">Вас приглашают в комнату. У каждого свой звук, а очередь и пауза общие.</p>
<a id="open" hidden>Открыть в приложении</a>
<p>Если приложение не открылось, скопируйте адрес этой страницы целиком и вставьте в «Вместе».</p>
<footer><a href="https://github.com/ComboGame/YandexMusicX-Desktop/releases/latest" rel="noreferrer">Скачать для Windows</a> · нужна версия 1.4.0 или новее</footer></main>
<script>
const button = document.getElementById("open");
if (/^#(?:p[.])?[A-Za-z0-9_-]{32}$/.test(location.hash)) {
  button.href = "${INVITE_SCHEME}://join/" + location.hostname + location.hash;
  button.hidden = false;
} else document.getElementById("info").textContent = "В ссылке нет ключа комнаты. Попросите друга прислать полную ссылку.";
</script></html>`;

/** Exposes only the invitation page and a WebSocket upgrade to the bridge's own loopback listener. */
export function createGateway(port: number) {
  const sockets = new Set<Socket>();
  const server = createServer({ headersTimeout: 10000, requestTimeout: 15000 }, (req, res) => {
    if (req.url !== "/join" || !["GET", "HEAD"].includes(req.method ?? "")) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    }).end(invitePage);
  });
  server.maxConnections = 128;
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.on("upgrade", (req, socket, head) => {
    const key = req.headers["sec-websocket-key"];
    if (req.url !== "/sync" || req.method !== "GET" || req.headers.upgrade?.toLowerCase() !== "websocket" ||
        !key || !/^[A-Za-z0-9+/]{22}==$/.test(key) || req.headers["sec-websocket-version"] !== "13") {
      socket.destroy();
      return;
    }
    const relay = connect(port, "127.0.0.1");
    const close = () => { socket.destroy(); relay.destroy(); };
    socket.on("error", close).on("close", close);
    relay.on("error", close).on("close", close);
    relay.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${key}\r\n\r\n`);
    if (head.length) relay.write(head);
    socket.pipe(relay).pipe(socket);
  });
  return { server, close() {
    server.close();
    for (const socket of sockets) socket.destroy();
  }};
}

export function startTunnel(assets: string, port: number, password: string,
  onReady: (link: string) => void, onError: (message: string) => void) {
  const gateway = createGateway(port);
  let child: ChildProcess | undefined;
  let closed = false;
  let link = "";
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let ready = false;
  let stage = "запуск";
  const cancel = new AbortController();
  let probe: WebSocket | undefined;
  let checking = false;
  const timer = setTimeout(() => fail(`Cloudflare · ${stage}. Повторите попытку или выберите свой сервер.`), 75000);
  function close() {
    if (closed) return;
    closed = true;
    cancel.abort();
    probe?.close();
    clearTimeout(timer);
    clearTimeout(retryTimer);
    gateway.close();
    child?.kill();
  }
  function fail(message: string) {
    if (closed) return;
    close();
    onError(message);
  }
  // The new DNS name can lag behind registration. A premature lookup can
  // also cause Windows to cache a negative result for several seconds.
  async function checkPage(proc: ChildProcess) {
    while (!closed && child === proc) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      if (closed || child !== proc) return;
      try {
        stage = "HTTP /join";
        const response = await fetch(link.split("#")[0]!, {
          redirect: "error", signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(5000)]), credentials: "omit",
        });
        if (response.ok && (await response.text()).includes(INVITE_SCHEME + "://join/")) {
          if (closed || child !== proc) return;
          stage = "WebSocket /sync";
          await new Promise<void>((resolve, reject) => {
            const ws = probe = new WebSocket(parseInvitation(link)!.relay);
            const timeout = setTimeout(() => { ws.close(); reject(); }, 5000);
            // Check the relay behind the upgrade without joining or requesting any private data.
            ws.onopen = () => ws.send(JSON.stringify({ t: "list_rooms", protocol: 6, token: "" }));
            ws.onmessage = event => {
              clearTimeout(timeout);
              ws.close();
              try {
                const reply = JSON.parse(String(event.data));
                if (reply.t === "error" && reply.code === "unauthorized") return resolve();
              } catch {}
              reject();
            };
            ws.onerror = ws.onclose = () => { clearTimeout(timeout); reject(); };
          });
          if (closed || child !== proc) return;
          clearTimeout(retryTimer);
          ready = true;
          clearTimeout(timer);
          onReady(link);
          return;
        }
        await response.body?.cancel();
      } catch (error: any) {
        if (closed || child !== proc) return;
        const code = error?.cause?.code ?? "";
        if (/ENOTFOUND|EAI_AGAIN/.test(code)) stage = "DNS";
        if (/TLS|CERT|SSL/.test(code)) stage = "TLS";
      }
    }
  }
  gateway.server.on("error", () => fail("Не удалось открыть локальную комнату."));
  gateway.server.listen(0, "127.0.0.1", () => launch(false));
  function launch(http2: boolean) {
    link = "";
    checking = false;
    const address = gateway.server.address();
    if (closed || !address || typeof address === "string") return;
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(SystemRoot|WINDIR|USERPROFILE|TEMP|TMP|LOCALAPPDATA|APPDATA)$/i.test(key)));
    const args = ["tunnel", "--config", path.join(assets, "quick-tunnel.yml"), "--no-autoupdate",
      "--metrics", "127.0.0.1:0", "--url", "http://127.0.0.1:" + address.port];
    if (http2) args.push("--protocol", "http2");
    const unavailable = () => fail("Не удалось запустить cloudflared. Переустановите Яндекс Музыку X.");
    let proc: ReturnType<typeof spawn>;
    try {
      proc = spawn(path.join(assets, "cloudflared.exe"), args, { windowsHide: true, env, stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      unavailable();
      return;
    }
    child = proc;
    // A stalled QUIC connection can keep retrying until the entire room times out.
    // Replace it once, keeping the bridge and room key. Ignore late events from it.
    function retry() {
      if (closed || ready || child !== proc) return;
      clearTimeout(retryTimer);
      probe?.close();
      child = undefined;
      proc.kill();
      launch(true);
    }
    if (!http2) retryTimer = setTimeout(retry, 30000);
    proc.once("error", () => { if (child === proc) unavailable(); });
    proc.once("exit", () => {
      if (closed || child !== proc) return;
      if (!ready && !http2) return retry();
      fail(ready ? "Туннель Cloudflare закрылся. Создайте комнату заново и отправьте новую ссылку. Всем нужно переподключиться." :
        "Cloudflare не создал туннель после двух попыток. Проверьте подключение и повторите попытку.");
    });
    function line(text: string) {
      if (closed || checking || child !== proc) return;
      const url = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=[\s|/"]|$)/)?.[0];
      if (!url) return;
      link = parseInvitation(url + "/join#" + password)?.link ?? "";
      // A successful HTTPS probe proves registration even if the CLI log changes.
      if (link) {
        checking = true;
        void checkPage(proc);
      }
    }
    for (const input of [proc.stdout, proc.stderr]) createInterface({ input: input! }).on("line", line);
  }
  return close;
}
