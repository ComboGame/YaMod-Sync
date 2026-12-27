import fs from "fs";
const p = ".versions/5.132.0/mod/app/yandexMusicMod/renderer.js";
let s = fs.readFileSync(p, "utf8");
// временный маркер, чтобы проверить, что раздаётся именно этот файл
const marker = "/*MARKER-" + Date.now() + "*/";
s = s.replace("initFetchInterceptor();", marker + "\ninitFetchInterceptor();");
fs.writeFileSync(p, s);
console.log("written len", s.length, "marker", marker);
