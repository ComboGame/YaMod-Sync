import fs from "fs";
const p = ".versions/5.132.0/mod/app/yandexMusicMod/renderer.js";
const s = fs.readFileSync(p, "utf8");
console.log("fs len", s.length, "lines", s.split("\n").length);
console.log("fs has response branch", s.includes("response branch"));
const lines = s.split("\n");
for (const ln of [63, 79, 86, 97]) console.log(ln + 1, JSON.stringify(lines[ln]));
console.log("first yandexApiFetch def idx", s.indexOf("const yandexApiFetch"));
