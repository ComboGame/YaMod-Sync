import fs from "fs";
const p = "C:/Users/User/AppData/Local/Programs/YandexMusicSync/resources/app.asar";
const s = fs.readFileSync(p).toString("latin1");
const i = s.indexOf('"app":{');
console.log("app key at", i);
console.log(s.slice(i, i + 200));
// find renderer.js entry after app key
const r = s.indexOf('"renderer.js":{"size"', i);
console.log("renderer entry at", r);
console.log(s.slice(r, r + 150));
