import fs from "fs";
const s = fs.readFileSync(".versions/5.132.0/mod/app/yandexMusicMod/renderer.js", "utf8");
const i = s.indexOf('onYandexApiRequest("/subscriptions/plus"');
console.log(s.slice(Math.max(0, i - 1500), i + 120));
