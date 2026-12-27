import fs from "fs";
const d = fs.readFileSync("src/mod/dist/renderer.js", "utf8");
const idx = d.indexOf("const yandexApiFetch");
console.log("dist snippet:", d.slice(idx, idx + 700));
const v = fs.readFileSync(".versions/5.132.0/mod/app/yandexMusicMod/renderer.js", "utf8");
const vi = v.indexOf("const yandexApiFetch");
console.log("dev snippet:", v.slice(vi, vi + 700));
// сколько раз встречается лог new request в dist
console.log("dist count new request:", (d.match(/YandexApiFetch\] new request/g) || []).length);
console.log("dist count response branch:", (d.match(/response branch/g) || []).length);
