import fs from "fs";
const d = fs.readFileSync("src/mod/dist/renderer.js", "utf8");
console.log("dist len", d.length);
console.log("dist has response branch", d.includes("response branch"));
console.log("dist has handler input", d.includes("handler input for"));
console.log("dist has subs handler", d.includes('onYandexApiRequest("/subscriptions/plus"'));
const v = fs.readFileSync(".versions/5.132.0/mod/app/yandexMusicMod/renderer.js", "utf8");
console.log("dev len", v.length);
console.log("dev equals dist (stripped wrapper)?", v.length);
// dev = (function(){ ... })()?
console.log("dev starts:", JSON.stringify(v.slice(0, 40)));
console.log("dist starts:", JSON.stringify(d.slice(0, 40)));
console.log("dist has initFetchInterceptor call:", d.includes("initFetchInterceptor();"));
