import fs from "fs";
const v = fs.readFileSync(".versions/5.132.0/mod/app/yandexMusicMod/renderer.js", "utf8");
const lines = v.split("\n");
for (let i = 0; i < lines.length; i++) {
  if (lines[i].includes("YandexApiFetch")) console.log(i + 1, lines[i].slice(0, 120));
}
console.log("---");
const idx = v.indexOf("console.log(`[YandexApiFetch] new request");
console.log("first new request ctx:");
console.log(v.slice(idx - 300, idx + 200));
