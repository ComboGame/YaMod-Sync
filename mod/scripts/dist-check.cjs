const fs = require("fs");
const d = fs.readFileSync("C:/Users/User/Desktop/next/yandexSync/mod/.versions/5.132.0/mod/app/yandexMusicMod/renderer.js", "utf8");
const needles = [
  'onYandexApiResponse("/account/status"',
  'onYandexApiResponse("/account/about"',
  "setInterval(function (): void",
  "patchAccountResponse",
  "WelcomePage_loginButton",
  "initFetchInterceptor();",
  "onYandexApiRequest(\"/subscriptions/plus\"",
];
for (const s of needles) console.log(JSON.stringify(s), d.includes(s) ? "YES" : "NO");
let i = d.indexOf("onYandexApiResponse(\"/account/status\"");
console.log("reg idx", i);
if (i >= 0) console.log(JSON.stringify(d.slice(i - 120, i + 120)));