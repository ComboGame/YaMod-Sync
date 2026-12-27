import fs from "fs";
const s = fs.readFileSync(".versions/5.132.0/mod/app/yandexMusicMod/renderer.js", "utf8");
const i = s.indexOf('onYandexApiResponse("/account/status"');
console.log("call at", i);
console.log(s.slice(Math.max(0, i - 200), i + 250).replace(/\n/g, " "));
const j = s.indexOf("patchAccountResponse");
console.log("fn at", j);
console.log(s.slice(j, j + 400).replace(/\n/g, " "));
