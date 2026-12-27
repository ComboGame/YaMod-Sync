// Пересобирает renderer, main и preload мода и кладёт их в текущую
// подготовленную сборку (.versions/<версия>/mod), не перепатчивая приложение
// целиком. Для работы с `bun run dev` + `electron .versions/<версия>/mod`: после
// изменений в renderer окно достаточно перезагрузить, после main и preload —
// перезапустить приложение.
import { build } from "esbuild";
import path from "path";
import fs from "fs";
import { APP_BUILD } from "../src/types/AppBuild";

const versionRoot = path.join(".versions", APP_BUILD.version);
const modRoot = path.join(versionRoot, "mod");
if (!fs.existsSync(path.join(modRoot, "app"))) {
  console.error(`нет подготовленной сборки ${APP_BUILD.version}: сначала bun run dev`);
  process.exit(1);
}
await $`bun run ui:build`;

const modPath = path.join(modRoot, "app", "yandexMusicMod");
fs.mkdirSync(modPath, { recursive: true });

fs.copyFileSync(path.join("src/mod/dist", "renderer.js"), path.join(modPath, "renderer.js"));
const rendererPath = path.join(modPath, "renderer.js");
fs.writeFileSync(rendererPath, `(function () {\n${fs.readFileSync(rendererPath, "utf8")}\n})()`);
// index.js клиента стартует из buildPath = <appPath>/app, поэтому для dev-папки с
// exe из Programs сервер раздаёт app из каталога exe. Держим копию там же, если она есть.
const exeAppDir = path.join(path.dirname(process.execPath), "app");
if (fs.existsSync(exeAppDir)) {
  fs.copyFileSync(rendererPath, path.join(exeAppDir, "yandexMusicMod", "renderer.js"));
}

const common = { bundle: true, format: "cjs", external: ["electron"], logLevel: "warning" };
await build({
  ...common,
  entryPoints: ["src/mod/main.ts"],
  outfile: "src/mod/dist/main.js",
  platform: "node",
  target: "node22",
  define: { __MOD_VERSION__: JSON.stringify(fs.readFileSync("VERSION", "utf8").trim()) },
});
await build({ ...common, entryPoints: ["src/mod/preload.ts"], outfile: "src/mod/dist/preload.js", platform: "browser" });
fs.copyFileSync("src/mod/dist/main.js", path.join(modRoot, "yandexMusicMod-main.js"));
// preload.js приложения — нетронутый из .versions/<версия>/src плюс наш.
fs.writeFileSync(
  path.join(modRoot, "preload.js"),
  fs.readFileSync(path.join(versionRoot, "src", "preload.js"), "utf8") +
    `

// yandexMusicMod preload
(() => {
${fs.readFileSync("src/mod/dist/preload.js", "utf8")}
})();
`,
);

console.log(`renderer, main и preload обновлены в ${modRoot}`);
