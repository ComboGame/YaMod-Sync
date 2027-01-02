// Main-процесс YandexSync: держит ymsync-bridge.exe — ядро синхрона (связь с
// комнатой, общие часы, движок синхрона и «Моей волны») — и пересылает строки
// JSON между ним и окном приложения.
//
// Плеер остаётся плеером Яндекс Музыки: мост говорит, что поставить, когда
// играть и куда перемотать, а окно отвечает, что плеер делает на самом деле
// (см. features/yandex-sync в renderer).
import { app, BrowserWindow, ipcMain } from "electron";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { browse, publication, validCard, type CreateRoom } from "./directory";
import { directoryRelay, fromCommandLine, parseInvitation, QUICK_ROOM } from "../invitation";
import { startTunnel } from "./quick-tunnel";
import { readSettings, writeSetting } from "./storage";

const BRIDGE_EXE = "ymsync-bridge.exe";
/** Должен совпадать с PROTOCOL_VERSION в crates/proto/src/message.rs. */
const PROTOCOL_VERSION = 6;
const ROOMS_TIMEOUT_MS = 6000;

/**
 * Постоянный id этой установки. По нему релей узнаёт админа комнаты и после
 * переподключения: id соединения при этом меняется, а этот — нет.
 */
function clientId(): string {
  const saved = readSettings()["sync/clientId"];
  if (typeof saved === "string" && saved) return saved;
  const id = crypto.randomUUID();
  writeSetting("sync/clientId", id);
  return id;
}

export type RoomListing = { name: string; listeners: string[]; track?: string; playing: boolean; wave?: boolean };

/**
 * Комнаты на сервере — для того, кто знает пароль. Отдельное короткое
 * соединение: list_rooms вместо hello, ответ, и релей закрывает его сам.
 */
function listRooms(relay: string, password: string): Promise<{ ok: true; rooms: RoomListing[] } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    let ws: WebSocket;
    let done = false;
    const finish = (result: { ok: true; rooms: RoomListing[] } | { ok: false; error: string }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        ws?.close();
      } catch {}
      resolve(result);
    };
    // Релей старой версии запрос не понимает и молча ждёт hello.
    const timer = setTimeout(
      () => finish({ ok: false, error: "сервер не прислал список комнат — возможно, он старой версии. Введите название сами" }),
      ROOMS_TIMEOUT_MS,
    );
    try {
      ws = new WebSocket(relay);
    } catch {
      finish({ ok: false, error: "неверный адрес сервера: нужен ws://… или wss://…" });
      return;
    }
    ws.addEventListener("open", () => ws.send(JSON.stringify({ t: "list_rooms", protocol: PROTOCOL_VERSION, token: password })));
    ws.addEventListener("message", (event) => {
      let message: any;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message?.t === "rooms") finish({ ok: true, rooms: Array.isArray(message.rooms) ? message.rooms : [] });
      else if (message?.t === "error") {
        finish({
          ok: false,
          error:
            message.code === "unauthorized"
              ? "неверный пароль"
              : message.code === "expected_hello"
                ? "сервер старой версии не показывает комнаты — введите название сами"
                : String(message.message ?? message.code),
        });
      }
    });
    ws.addEventListener("error", () => finish({ ok: false, error: "не удалось подключиться к серверу" }));
    ws.addEventListener("close", () => finish({ ok: false, error: "сервер закрыл соединение" }));
  });
}

let bridge: ChildProcessWithoutNullStreams | null = null;

/**
 * Что мост делает сейчас, для окна, которое перезагрузилось: мост при этом
 * остаётся в комнате и продолжает управлять плеером, а окно начинает с нуля и
 * без этого считало бы, что вы не в комнате.
 */
let lastStatus: { state: string; error?: string } = { state: "stopped" };
let recent: { id: string; title: string } | undefined;
let lastRoom: { directory?: string; room: string; relay: string; host: boolean; link?: string; quick: boolean } | null = null;
let pending: string | null = null;
let tunnel: { listing?: ReturnType<typeof publication>; protected: boolean; id: string; password: string; assets: string; close?: () => void } | null = null;
let joinTimer: ReturnType<typeof setTimeout> | undefined;

function clearSession() {
  clearTimeout(joinTimer);
  recent = undefined;
  tunnel?.listing?.close();
  tunnel?.close?.();
  tunnel = null;
  lastRoom = null;
  lastStart = null;
  lastStatus = { state: "stopped" };
  setFullSpeed(false);
}

function stopSession(error?: string) {
  send({ t: "stop" });
  clearSession();
  lastStatus = { state: "stopped", error };
  broadcast({ t: "status", ...lastStatus });
}

function openTunnel(id: string, port: number) {
  const active = tunnel;
  if (!active || active.id !== id || active.close || !Number.isInteger(port) || port < 1 || port > 65535) return;
  clearTimeout(joinTimer);
  active.close = startTunnel(active.assets, port, active.password, (link) => {
    if (tunnel !== active || !lastRoom) return;
    if (active.protected) link = link.replace("#", "#p.");
    lastRoom.link = link;
    active.listing?.start(new URL(link).hostname);
    broadcast({ t: "quick_link", link });
  }, (error) => {
    if (tunnel === active) stopSession(error);
  });
}
/** Последний start, как он ушёл мосту: повторить его — значит получить комнату заново. */
let lastStart: unknown = null;

/** Установленный мод держит мост в resources/assets, запуск через `electron .` — в assets/ рядом с приложением. */
function bridgePath(): string {
  const candidates = [
    path.join(process.resourcesPath, "assets", BRIDGE_EXE),
    path.join(app.getAppPath(), "assets", BRIDGE_EXE),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`не найден ${BRIDGE_EXE} (искал: ${candidates.join(", ")})`);
  return found;
}

function broadcast(message: unknown) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed() &&
        window.webContents.getURL().startsWith("music-application:")) window.webContents.send("yandexSync.event", message);
  }
}

function send(message: unknown) {
  if (!bridge || bridge.killed || !bridge.stdin.writable) return false;
  bridge.stdin.write(JSON.stringify(message) + "\n");
  return true;
}

function ensureBridge(): ChildProcessWithoutNullStreams {
  if (bridge && !bridge.killed && bridge.exitCode === null) return bridge;

  const child = spawn(bridgePath(), [], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    env: { ...process.env, RUST_LOG: process.env.RUST_LOG ?? "ymsync=info,ymsync_bridge=info" },
  });
  bridge = child;

  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    if (bridge !== child || !line.trim()) return;
    try {
      const message = JSON.parse(line);
      if (!lastRoom) return;
      if (message?.t === "tunnel") return openTunnel(message.id, message.port);
      if (message?.t === "snapshot") tunnel?.listing?.snapshot(message.snapshot);
      if (message?.t === "status") {
        if (message.state === "connected" && recent) {
          const key = "sync/recent";
          const saved = readSettings()[key];
          const previous = Array.isArray(saved) ? saved.filter(r => r?.id !== recent?.id) : [];
          writeSetting(key, [recent, ...previous].slice(0, 20));
          recent = undefined;
        }
        if (lastRoom.quick && !tunnel && message.state === "reconnecting" && /\((full|unauthorized|bad_room)\)/.test(message.error)) {
          stopSession(message.error.includes("(full)") ? "Комната заполнена." : "Неверный пароль или приглашение устарело.");
          return;
        }
        // A previous session may finish shutting down after the next start.
        if (message.state === "stopped") return;
        if (message.state === "reconnecting" && message.error?.includes("(removed)")) {
          stopSession("Ведущий исключил вас из комнаты.");
          return;
        }
        if (message.state === "reconnecting" && tunnel) {
          stopSession("Связь с локальной комнатой потеряна. Создайте её заново.");
          return;
        }
        if (message.state === "connected" && !tunnel) clearTimeout(joinTimer);
        if (lastRoom.quick && message.state === "reconnecting") {
          if (lastStatus.state === "connected") {
            joinTimer = setTimeout(() => stopSession("Комната закрыта или связь прервалась. Попросите новую ссылку."), 60000);
          }
          message.error = "Ожидаем комнату. Проверьте, что создатель ещё в сети.";
        }
        lastStatus = { state: message.state, error: message.error };
      }
      broadcast(message);
    } catch {
      console.warn("[YandexSync] не удалось обработать сообщение моста");
    }
  });
  readline.createInterface({ input: child.stderr }).on("line", (line) => tunnel || lastRoom?.quick ? undefined : console.log("[ymsync-bridge]", line));

  child.on("exit", (code, signal) => {
    if (bridge !== child) return;
    bridge = null;
    clearSession();
    broadcast({ t: "bridge_exit", code, signal });
  });
  child.on("error", (error) => {
    if (bridge !== child) return;
    bridge = null;
    clearSession();
    broadcast({ t: "status", state: "stopped", error: `мост YandexSync не запустился: ${error.message}` });
  });
  return child;
}

/**
 * Chromium почти останавливает таймеры свёрнутого окна, а отчёты плеера и
 * выполнение команд комнаты идут по таймеру страницы. Пока вы в комнате, окно
 * работает в полную силу, даже свёрнутым; после выхода — как обычно.
 */
let inRoom = false;
function setFullSpeed(on: boolean) {
  inRoom = on;
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.setBackgroundThrottling(!on);
  }
}

export function setupYandexSync() {
  pending = fromCommandLine(process.argv);
  app.on("second-instance", (_event, args) => {
    const link = fromCommandLine(args);
    if (!link) return;
    pending = link;
    broadcast({ t: "invitation", link });
  });
  ipcMain.handle("yandexSync.dismiss", () => { pending = null; });

  app.on("browser-window-created", (_event, window) => {
    if (inRoom) window.webContents.setBackgroundThrottling(false);
  });

  ipcMain.handle("yandexSync.browse", (_, query) => browse(query));
  ipcMain.handle("yandexSync.rotate", () => {
    if (!tunnel || !lastRoom?.link) return;
    const invitation = crypto.randomBytes(24).toString("base64url");
    if (!send({ t: "access", id: tunnel.id, invitation })) return;
    tunnel.password = invitation;
    lastRoom.link = lastRoom.link.split("#")[0] + "#" + (tunnel.protected ? "p." : "") + invitation;
    broadcast({ t: "quick_link", link: lastRoom.link });
  });

  ipcMain.handle("yandexSync.start", (_event, config: Record<string, unknown>) => {
    if (lastRoom) return { ok: false, error: "Сначала выйдите из текущей комнаты." };
    const host = config.quick === "host";
    const guest = config.quick === "guest" && typeof config.link === "string" ? parseInvitation(config.link) : null;
    const card = config.quick === "guest" && !guest && validCard(config.card) ? config.card : undefined;
    const options = config.create as CreateRoom | undefined;
    const pass = typeof config.pass === "string" ? config.pass.trim() : "";
    const name = String(config.name ?? "").trim() || (host ? "Создатель" : "Гость");
    if (host && options && (!["auto", "cloudflare"].includes(options.provider) ||
        !["hidden", "public", "password"].includes(options.access) ||
        !options.title?.trim() || options.title.length > 48 || !Number.isInteger(options.capacity) ||
        options.capacity < 2 || options.capacity > 20 || (options.access === "password" && (pass.length < 8 || pass.length > 64)))) {
      return { ok: false, error: "Проверьте название, лимит и пароль комнаты." };
    }
    if (config.quick && !host && !guest && !card) return { ok: false, error: "Неверная ссылка." };
    try {
      const child = ensureBridge();
      if (host) tunnel = {
        id: crypto.randomUUID(),
        password: crypto.randomBytes(24).toString("base64url"),
        assets: path.dirname(child.spawnfile),
        protected: options?.access === "password",
        listing: options && options.access !== "hidden" ? publication(options, name, (directory, live) => {
          if (!lastRoom || !tunnel) return;
          if (live) send({ t: "access", id: tunnel.id });
          lastRoom.directory = directory;
          broadcast({ t: "directory", directory });
        }) : undefined,
      };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    // Кэш ядра (сайдкары треков, «Мне нравится») — в профиле приложения.
    const dataDir = path.join(app.getPath("userData"), "ymsync");
    const quick = host || !!guest || !!card;
    const room = quick ? QUICK_ROOM : String(config.room ?? "");
    const relay = card ? directoryRelay(card.host)! : guest?.relay ?? (host ? "" : String(config.relay ?? ""));
    lastStart = { t: "start", config: {
      room, relay, name: String(config.name ?? "").trim() || (quick ? (host ? "Создатель" : "Гость") : ""),
      password: host ? crypto.randomBytes(32).toString("hex") : quick
        ? (card?.id ?? guest!.password) + (card?.locked || guest?.link.includes("#p.") ? ":" + pass : "")
        : config.password,
      access: tunnel ? {
        invitation: tunnel.password, directory: tunnel.listing?.id,
        password: tunnel.protected ? pass : "", limit: options?.capacity ?? 20, locked: options?.control === true,
      } : undefined,
      host: !quick && config.host === true, host_port: quick ? 0 : config.host_port,
      advertise: quick ? "" : config.advertise, tunnel_id: tunnel?.id,
      yandex_token: config.yandex_token, client_id: !quick ? clientId() : host ? crypto.randomUUID()
        : crypto.createHmac("sha256", clientId()).update(relay).digest("hex"), data_dir: dataDir,
    }};
    if (card) recent = { id: card.id, title: card.title };
    lastRoom = { room: card?.title ?? (host ? options?.title : undefined) ?? room, relay, host: quick ? host : config.host === true, quick, link: guest?.link };
    lastStatus = { state: "connecting" };
    if (!send(lastStart)) {
      clearSession();
      return { ok: false, error: "Не удалось запустить комнату." };
    }
    pending = null;
    if (quick) joinTimer = setTimeout(() => stopSession(host ? "Локальная комната не запустилась." :
      "Комната недоступна. Проверьте сеть или попросите новую ссылку."), 60000);
    setFullSpeed(true);
    return { ok: true };
  });

  ipcMain.handle("yandexSync.state", () => ({ status: lastStatus, room: lastRoom, pending }));

  ipcMain.handle("yandexSync.rooms", (_event, relay: string, password: string) => listRooms(String(relay).trim(), String(password)));

  // Перезагруженное окно: тот же start ещё раз. Мост на него отвечает статусом,
  // снапшотом и очередью и заново ставит трек в плеер (см. bridge/src/lib.rs).
  ipcMain.handle("yandexSync.resume", () => {
    if (!lastStart || !send(lastStart)) return { ok: false };
    return { ok: true };
  });

  ipcMain.handle("yandexSync.stop", () => {
    stopSession();
    return { ok: true };
  });

  ipcMain.on("yandexSync.command", (_event, command: unknown) => {
    send({ t: "command", command });
  });

  ipcMain.on("yandexSync.player", (_event, state: unknown) => {
    send({ t: "player", state });
  });

  ipcMain.on("yandexSync.loaded", (_event, result: unknown) => {
    send({ t: "loaded", result });
  });

  app.on("before-quit", () => {
    // Мост прощается с комнатой сам; если не успеет — его закроет ОС вместе с нами.
    clearSession();
    send({ t: "quit" });
  });
}
