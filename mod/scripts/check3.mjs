import fs from "fs";
const s = fs.readFileSync(".versions/5.132.0/mod/app/yandexMusicMod/renderer.js", "utf8");
console.log("hasPatchLog:", s.includes("patched response"));
console.log("wrapped:", s.includes("const wrapped ="));
console.log("inner:", s.includes("const inner ="));
console.log("bodyReconstruct:", s.includes("const body = wrapped ?"));
