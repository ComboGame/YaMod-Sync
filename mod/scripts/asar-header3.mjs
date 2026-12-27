import fs from "fs";
const p = "C:/Users/User/AppData/Local/Programs/YandexMusicSync/resources/app.asar";
const fd = fs.openSync(p, "r");
const head = Buffer.alloc(16);
fs.readSync(fd, head, 0, 16, 0);
console.log("pickle head", [...head]);
// asar format: 4-byte uint32 header-size pickle length. Read header size properly:
// bytes 0-3: uint32 = size of next pickle (header size incl padding)
const hdrSize = head.readUInt32LE(4);
console.log("hdrSize", hdrSize);
const headerBuf = Buffer.alloc(hdrSize);
fs.readSync(fd, headerBuf, 0, hdrSize, 8);
const raw = headerBuf.toString("utf8");
const j = raw.indexOf("{");
const h = JSON.parse(raw.slice(j, raw.lastIndexOf("}") + 1));
console.log("keys", Object.keys(h));
const appNode = h.files.app;
console.log("app renderer", appNode.files.yandexMusicMod.files["renderer.js"]);
console.log("app index.html", appNode.files["index.html"]);
