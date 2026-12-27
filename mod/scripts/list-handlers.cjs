const fs = require("fs");
const d = fs.readFileSync(".versions/5.132.0/mod/app/yandexMusicMod/renderer.js", "utf8");
const re = /onYandexApiResponse\("([^"]+)"/g;
let m;
while ((m = re.exec(d))) console.log("resp:", m[1]);
const re2 = /onYandexApiRequest\("([^"]+)"/g;
while ((m = re2.exec(d))) console.log("req:", m[1]);