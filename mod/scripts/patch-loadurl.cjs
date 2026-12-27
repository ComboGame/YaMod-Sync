const fs = require("fs");
const p = ".versions/5.132.0/mod/index.js";
let s = fs.readFileSync(p, "utf8");
// bootstrap already wrapped: try { await loadURL(window); } catch ...
// replace the inner await with direct loadUrlInWindow and drop the catch fallback to unavailable
const needle = "try {\n  await loadURL(window);\n} catch (loadErr) {\n  console.error(\"[mod] initial loadURL failed\", loadErr);\n  setTimeout(() => loadUrlInWindow(window, \"unavailable.html\").catch(() => {}), 1500);\n}\n";
const idx = s.indexOf(needle);
if (idx < 0) {
  console.error("bootstrap try block not found");
  process.exit(1);
}
const rep = "try {\n  await loadUrlInWindow(window);\n} catch (loadErr) {\n  console.error(\"[mod] initial loadURL failed\", loadErr);\n}\n";
fs.writeFileSync(p, s.slice(0, idx) + rep + s.slice(idx + needle.length));
console.log("bootstrap switched to loadUrlInWindow");