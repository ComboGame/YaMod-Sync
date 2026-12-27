import fs from "fs";
const d = fs.readFileSync("src/mod/dist/renderer.js", "utf8");
console.log("dist chars", d.length, "lines", d.split("\n").length);
console.log("dist has response branch", d.includes("response branch"));
console.log("dist has handler input", d.includes("handler input for"));
console.log("dist has subs handler", d.includes('onYandexApiRequest("/subscriptions/plus"'));
console.log("dist has initFetchInterceptor()", d.includes("initFetchInterceptor();"));
const idx = d.indexOf("const yandexApiFetch");
console.log(d.slice(idx, idx + 1600));
