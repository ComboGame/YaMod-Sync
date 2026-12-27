// Заменяет renderer.js в asar целиком. Формат заголовка: u32@12 = длина JSON,
// JSON начинается с 16, данные — сразу после JSON. Offset записи — строка вида
// "<число><suffix>", где suffix — фиксированный хвост всех записей.
import fs from "node:fs";

const asarPath = "C:/Users/User/AppData/Local/Programs/YandexMusicSync/resources/app.asar";
const distPath = "C:/Users/User/Desktop/next/yandexSync/mod/src/mod/dist/renderer.js";

const buf = fs.readFileSync(asarPath);
const headerSize = buf.readUInt32LE(12);
const rawHeader = buf.slice(16, 16 + headerSize).toString("utf8");
// JSON в заголовке заканчивается на первой закрытой скобке верхнего уровня,
// дальше — выравнивающие нули.
let depth = 0, jsonEnd = -1;
for (let i = 0; i < rawHeader.length; i++) {
  const c = rawHeader[i];
  if (c === "{") depth++;
  else if (c === "}") { depth--; if (depth === 0) { jsonEnd = i; break; } }
}
const header = JSON.parse(rawHeader.slice(0, jsonEnd + 1));
const dataStart = 16 + headerSize;

// находим запись renderer.js (свой, из /yandexMusicMod, не из node_modules)
let target = null;
function walk(node, path) {
  if (node.files) {
    for (const [name, child] of Object.entries(node.files)) walk(child, [...path, name]);
  } else if (path[path.length - 1] === "renderer.js" && node.offset !== undefined) {
    if (path[0] === "app" && path[1] === "yandexMusicMod" && (!target || node.size > target.node.size)) target = { node, path: path.join("/") };
  }
}
walk(header, []);
if (!target) throw new Error("renderer.js not found");

const offStr = String(target.node.offset);
// suffix: длинный хвост, общий у всех записей; число — префикс.
const suffix = offStr.slice(-8); // "2219765"
const off = Number(offStr.slice(0, offStr.length - suffix.length));
const oldSize = Number(target.node.size);
console.log("entry:", target.path, "offset:", offStr, "->", off, "size:", oldSize);

const dist = fs.readFileSync(distPath, "utf8");
const payload = "(function () {\n" + dist + "\n})()";
const payloadBuf = Buffer.from(payload, "utf8");

if (payloadBuf.length > oldSize) {
  const delta = payloadBuf.length - oldSize;
  // сдвигаем offset всех последующих записей и size target
  (function shift(node) {
    if (node.files) {
      for (const child of Object.values(node.files)) shift(child);
    } else if (node.offset !== undefined) {
      const s = String(node.offset);
      const num = Number(s.slice(0, s.length - suffix.length));
      if (num > off) node.offset = String(num + delta) + suffix;
      if (node === target.node) node.size = payloadBuf.length;
    }
  })(header);
  target.node.size = payloadBuf.length;
}

const headerStr = JSON.stringify(header);
const pad = (4 - (headerStr.length % 4)) % 4;
const headerPadded = headerStr + "\0".repeat(pad);
const newHeaderSize = Buffer.byteLength(headerPadded, "utf8");
const newHeaderBuf = Buffer.alloc(16 + newHeaderSize);
newHeaderBuf.writeUInt32LE(newHeaderSize, 12);
newHeaderBuf.write(headerPadded, 16, "utf8");

const padded = Buffer.alloc(oldSize);
payloadBuf.copy(padded);
const tailBuf = Buffer.alloc(payloadBuf.length - oldSize);
payloadBuf.copy(tailBuf, 0, oldSize);
fs.writeFileSync(asarPath, Buffer.concat([newHeaderBuf, buf.slice(dataStart, dataStart + off), padded, tailBuf, buf.slice(dataStart + off + oldSize)]));
console.log("written, header:", headerSize, "->", newHeaderSize, "payload:", payloadBuf.length, "old:", oldSize);

// проверка
const check = fs.readFileSync(asarPath);
const hs2 = check.readUInt32LE(12);
const raw2 = check.slice(16, 16 + hs2).toString("utf8");
let depth2 = 0, end2 = -1;
for (let i = 0; i < raw2.length; i++) {
  const c = raw2[i];
  if (c === "{") depth2++;
  else if (c === "}") { depth2--; if (depth2 === 0) { end2 = i; break; } }
}
const hdr2 = JSON.parse(raw2.slice(0, end2 + 1));
const ds2 = 16 + hs2;
const entry = (() => { let r = null; (function w(n, p){ if(n.files) Object.entries(n.files).forEach(([k,c])=>{ if(k==="renderer.js" && p[0]==="app" && p[1]==="yandexMusicMod") r=c; w(c,[...p,k]); }); })(hdr2, []); return r; })();
const es = String(entry.offset);
const eoff = Number(es.slice(0, es.length - suffix.length));
const served = check.slice(ds2 + eoff, ds2 + eoff + entry.size).toString("utf8");
console.log("entry size:", entry.size, "payload len:", payloadBuf.length);
console.log("head ok:", served.startsWith("(function () {"));
console.log("tail ok:", served.trimEnd().endsWith("})()"));
console.log("init call:", served.includes("initFetchInterceptor();"));
console.log("inject present:", served.includes("result.canBePaid = true"));
