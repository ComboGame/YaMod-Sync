import fs from "fs";
import path from "path";
const dir = ".versions/5.132.0/mod/app/_next/static/chunks";
let found = [];
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".js")) {
      const s = fs.readFileSync(p, "utf8");
      if (s.includes("YandexApiFetch] response branch")) found.push(p);
    }
  }
};
walk(dir);
console.log(found.join("\n") || "не найдено в _next/static/chunks");
