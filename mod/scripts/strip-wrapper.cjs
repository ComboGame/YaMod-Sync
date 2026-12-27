const fs = require("fs");
const p = "C:/Users/User/Desktop/next/yandexSync/mod/.versions/5.132.0/mod/app/yandexMusicMod/renderer.js";
let raw = fs.readFileSync(p, "utf8");
if (raw.startsWith("(function () {\n")) raw = raw.slice(raw.indexOf("\n") + 1);
if (raw.endsWith("\n})()")) raw = raw.slice(0, -4);
fs.writeFileSync(p, raw);
console.log("done, len", raw.length);
console.log("head", JSON.stringify(raw.slice(0, 40)));
console.log("tail", JSON.stringify(raw.slice(-45)));