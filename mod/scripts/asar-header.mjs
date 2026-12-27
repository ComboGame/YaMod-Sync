import fs from "fs";
const p = "C:/Users/User/AppData/Local/Programs/YandexMusicSync/resources/app.asar";
const s = fs.readFileSync(p).toString("latin1");
const i = s.indexOf('"app":{"files":');
// parse header JSON manually: find matching brace
let depth = 0, end = -1;
for (let j = s.indexOf("{", i); j < s.length; j++) {
  const c = s[j];
  if (c === "{") depth++;
  else if (c === "}") { depth--; if (depth === 0) { end = j + 1; break; } }
}
const header = JSON.parse(s.slice(s.indexOf("{", i), end));
console.log("header bytes", end);
console.log("top keys", Object.keys(header.files).slice(0, 10));
function find(node, path) {
  if (!node.files) return null;
  for (const k of path) { node = node.files[k]; if (!node) return null; }
  return node;
}
const r = find(header, ["app", "yandexMusicMod", "renderer.js"]);
console.log("renderer node", r ? { size: r.size, offset: r.offset } : null);
const f = find(header, ["app", "index.html"]);
console.log("index.html", f ? { size: f.size, offset: f.offset } : null);
const idx = find(header, ["index.js"]);
console.log("index.js root", idx ? { size: idx.size, offset: idx.offset } : null);
