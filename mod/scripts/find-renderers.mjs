import fs from "fs";
import path from "path";
// найдём все renderer.js в .versions и рядом
const roots = [".versions", "src/mod/dist", "node_modules/electron/dist/app", "C:/Users/User/AppData/Local/Programs/YandexMusicSync"];
for (const root of roots) {
  if (!fs.existsSync(root)) { console.log("нет", root); continue; }
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "renderer.js" && p.includes("yandexMusicMod")) {
        const s = fs.readFileSync(p, "utf8");
        console.log(p, "chars", s.length, "hasResponseBranch", s.includes("response branch"), "hasNewRequest", s.includes("new request"));
      }
    }
  };
  walk(root);
}
