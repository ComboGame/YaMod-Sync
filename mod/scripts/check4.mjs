import fs from "fs";
const s = fs.readFileSync(".versions/5.132.0/mod/app/yandexMusicMod/renderer.js", "utf8");
const i = s.indexOf("YandexApiOnResponseHandlers.find");
console.log(s.slice(i - 300, i + 900).replace(/\n/g, " "));
