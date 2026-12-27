import fs from "fs";
const p = "C:/Users/User/AppData/Local/Programs/YandexMusicSync/resources/app.asar";
const s = fs.readFileSync(p).toString("latin1");
const i = s.indexOf('"app":{');
// header starts with pickle: size fields; find first "{" after '"app":'
const start = s.indexOf("{", i);
let depth = 0, end = -1;
for (let j = start; j < s.length; j++) {
  const c = s[j];
  if (c === "{") depth++;
  else if (c === "}") { depth--; if (depth === 0) { end = j + 1; break; } }
}
const appNode = JSON.parse(s.slice(start, end));
console.log("app keys sample", Object.keys(appNode.files).slice(0, 15));
const r = appNode.files.yandexMusicMod?.files["renderer.js"];
console.log("renderer", r ? { size: r.size, offset: r.offset } : null);
const h = appNode.files["index.html"];
console.log("index.html", h ? { size: h.size, offset: h.offset } : null);
