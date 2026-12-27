import fs from "fs";
const s = fs.readFileSync(".versions/5.132.0/mod/app/yandexMusicMod/renderer.js", "utf8");
console.log("account/status handler:", s.includes('onYandexApiResponse("/account/status"'));
console.log("subscriptions handler:", s.includes('onYandexApiResponse("/subscriptions/plus"'));
console.log("request handler:", s.includes('onYandexApiRequest("/subscriptions/plus"'));
const i = s.indexOf("YandexApiOnResponseHandlers =");
console.log(s.slice(i, i + 120));
