const fs = require("fs");
const d = fs.readFileSync(".versions/5.132.0/mod/app/yandexMusicMod/renderer.js", "utf8");
console.log("len", d.length);
console.log("status handler:", d.includes('onYandexApiResponse("/account/status"'));
console.log("patchAccountResponse:", d.includes("patchAccountResponse"));
console.log("permissions patch:", d.includes("canBePaid: true, hasPlus: true"));
const i = d.indexOf("/account/status");
console.log("ctx:", JSON.stringify(d.slice(i - 60, i + 140)));