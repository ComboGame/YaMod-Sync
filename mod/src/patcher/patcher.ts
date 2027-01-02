import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "url";
import asar from "asar";
import { prettifyDirectory } from "./prettier";
const _7z = require("7zip-min");
import { $ } from "bun";
import { build as esbuild } from "esbuild";

import { bundleCloudflared } from "./cloudflared";
import { downloadBuild, verifyCachedBuild } from "./api";
import type { AppBuild } from "~/types/AppBuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const __projectRoot = path.resolve(__dirname, "..", "..");

/** Версия Electron, на которой собрана Яндекс Музыка 5.132.0. */
const ELECTRON_VERSION = "38.2.2";

const MOD_PRODUCT_NAME = "Яндекс Музыка X";
const MOD_APP_ID = "ru.yandex.desktop.music.mod.sync";
const BRIDGE_EXE = "ymsync-bridge.exe";

export type ProcessOptions = {
  /** Только подготовить папку mod/ для `electron .`, без установщика. */
  dev: boolean;
};

/**
 * Точечная правка исходника приложения.
 *
 * Каждая правка обязана найти своё место ровно столько раз, сколько ожидается:
 * сборка Яндекса меняется от версии к версии, и молча пропущенная правка дала бы
 * мод, который выглядит рабочим, а обновления, например, не отключены.
 */
function patch(contents: string, file: string, label: string, find: string | RegExp, replace: string, times = 1) {
  const found = typeof find === "string" ? contents.split(find).length - 1 : (contents.match(find) ?? []).length;
  if (found !== times) {
    throw new Error(`[${file}] ${label}: ожидалось ${times} совпадение(й), найдено ${found}`);
  }
  return typeof find === "string" ? contents.replaceAll(find, replace) : contents.replace(find, replace);
}

function unpack(archive: string, target: string) {
  return new Promise<void>((resolve, reject) =>
    _7z.unpack(archive, target, (error: unknown) => (error ? reject(error) : resolve())),
  );
}

/** Собранный мост к ядру YandexSync: готовый файл или сборка из соседнего репозитория. */
async function locateBridge(log: (message: string) => void): Promise<string> {
  const explicit = process.env.YMSYNC_BRIDGE;
  if (explicit) {
    if (!fs.existsSync(explicit)) throw new Error(`YMSYNC_BRIDGE указывает на несуществующий файл: ${explicit}`);
    return explicit;
  }

  // Каталог mod/ лежит в корне репозитория, рядом с crates/, поэтому по умолчанию ищем уровнем выше.
  const repo = path.resolve(process.env.YMSYNC_REPO ?? path.join(__projectRoot, ".."));
  if (!fs.existsSync(path.join(repo, "crates", "bridge", "Cargo.toml"))) {
    throw new Error(`не найден репозиторий с crates/bridge: ${repo}. Укажите YMSYNC_REPO или YMSYNC_BRIDGE`);
  }
  log(`🦀  cargo build --release -p ymsync-bridge (${repo})`);
  await $`cargo build --release --locked -p ymsync-bridge`.cwd(repo);
  const built = path.join(repo, "target", "release", BRIDGE_EXE);
  if (!fs.existsSync(built)) throw new Error(`после сборки не найден ${built}`);
  return built;
}

export async function processBuild(build: AppBuild, options: ProcessOptions) {
  const buildDir = path.resolve(path.join(__projectRoot, ".versions", build.version));
  const tempDir = path.join(buildDir, "temp");
  const buildBinaryPath = path.join(buildDir, "build.exe");
  const extractDir = path.join(tempDir, "extracted");
  const buildSourceDir = path.join(buildDir, "src");
  const buildModdedDir = path.join(buildDir, "mod");
  const modSourcesDir = path.join(__projectRoot, "src/mod");
  const modCompiledDir = path.join(__projectRoot, "src/mod/dist");

  const log = (message: string) => console.log(message);

  log(`[1] Сборка Яндекс Музыки ${build.version}`);
  if (await verifyCachedBuild(build, buildBinaryPath)) {
    log(`✔️   Уже скачана, SHA-512 проверен`);
  } else {
    fs.mkdirSync(buildDir, { recursive: true });
    await downloadBuild(build, buildBinaryPath);
    log(`✔️   Скачана, SHA-512 проверен`);
  }

  // Скачанный установщик (~100 МБ) переживает пересборку, остальное собирается заново.
  for (const dir of [tempDir, buildSourceDir, buildModdedDir]) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.mkdirSync(extractDir, { recursive: true });

  log(`[2] Распаковка`);
  await unpack(buildBinaryPath, extractDir);
  const resourcesDir = path.join(extractDir, "resources");
  const appAsarPath = path.join(resourcesDir, "app.asar");
  if (!fs.existsSync(appAsarPath)) throw new Error("в установщике нет resources/app.asar");
  asar.extractAll(appAsarPath, buildSourceDir);
  fs.cpSync(buildSourceDir, buildModdedDir, { recursive: true });
  log(`✔️   app.asar распакован`);

  log(`[3] Правки приложения`);

  const files = {
    packageJson: path.join(buildModdedDir, "package.json"),
    indexJs: path.join(buildModdedDir, "index.js"),
    preloadJs: path.join(buildModdedDir, "preload.js"),
  };
  for (const [name, file] of Object.entries(files)) {
    if (!fs.existsSync(file)) throw new Error(`в сборке ${build.version} нет ${name} (${file})`);
  }

  // package.json: своё имя и appId, чтобы мод ставился рядом с обычной Яндекс
  // Музыкой и держал отдельный профиль, и настройки упаковки.
  const packageJson = JSON.parse(fs.readFileSync(files.packageJson, "utf8"));
  if (packageJson.version !== build.version) {
    throw new Error(`ожидалась Яндекс Музыка ${build.version}, в app.asar указана версия ${packageJson.version}`);
  }
  packageJson.name = "YandexMusicX";
  packageJson.productName = MOD_PRODUCT_NAME;
  packageJson.description = "Яндекс Музыка X для Windows с совместным прослушиванием";
  packageJson.devDependencies = { electron: ELECTRON_VERSION };
  packageJson.build = {
    appId: MOD_APP_ID,
    productName: MOD_PRODUCT_NAME,
    electronVersion: ELECTRON_VERSION,
    ...(process.env.ELECTRON_MIRROR ? { electronDownload: { mirror: process.env.ELECTRON_MIRROR } } : {}),
    npmRebuild: false,
    nodeGypRebuild: false,
    publish: null,
    directories: { output: "dist" },
    files: ["**/*", "!invite.nsh", "!dist/**", "!assets/**"],
    extraResources: [{ from: "assets/", to: "assets/", filter: ["**/*"] }],
    win: { icon: "assets/icon.ico", target: "nsis" },
    nsis: {
      include: "invite.nsh",
      oneClick: false,
      allowToChangeInstallationDirectory: true,
      artifactName: "YandexMusicX-Setup-${version}.${ext}",
      shortcutName: MOD_PRODUCT_NAME,
    },
  };
  fs.writeFileSync(files.packageJson, JSON.stringify(packageJson, null, 2));
  log(`✔️   package.json`);

  fs.copyFileSync(path.join(__dirname, "invite.nsh"), path.join(buildModdedDir, "invite.nsh"));
  let indexJs = fs.readFileSync(files.indexJs, "utf8");
  const f = "index.js";
  indexJs = patch(indexJs, f, "протокол аудио из архива исполнителя", "electron.protocol.registerSchemesAsPrivileged([",
    'electron.protocol.registerSchemesAsPrivileged([{ scheme: "ymsync-archive", privileges: { standard: true, secure: true, stream: true, corsEnabled: true, supportFetchAPI: true } },');
  indexJs = patch(indexJs, f, "интервал обновлений", /UPDATE_POLL_INTERVAL_MS:\d+/, "UPDATE_POLL_INTERVAL_MS:999999999");
  indexJs = patch(indexJs, f, "триггер обновления данных", /REFRESH_EVENT_TRIGGER_TIME_MS:\d+/, "REFRESH_EVENT_TRIGGER_TIME_MS:999999999");
  indexJs = patch(indexJs, f, "название в трее", /PRODUCT_NAME_LOCALIZED:"[^"]*"/, `PRODUCT_NAME_LOCALIZED:${JSON.stringify(MOD_PRODUCT_NAME)}`);
  // Обновление поставило бы поверх мода обычную Яндекс Музыку.
  indexJs = patch(indexJs, f, "автообновление", "    updater.start();", "    /* yandexMusicMod: автообновление отключено */");
  indexJs = patch(indexJs, f, "минимальная ширина окна", "minWidth: 768", "minWidth: 360");
  indexJs = patch(indexJs, f, "минимальная высота окна", "minHeight: 650", "minHeight: 360");
  // Системная рамка окна по настройке devtools/systemToolbar, как в исходном моде.
  indexJs = patch(
    indexJs,
    f,
    "системная рамка окна",
    'titleBarStyle: "hidden",',
    'titleBarStyle: __yandexMusicModSettings()["devtools/systemToolbar"] ? undefined : "hidden",',
  );
  indexJs =
    `// Keep existing Electron profiles when the display name changes. Explicit profile overrides win.
{
  const { app } = require("electron");
  const path = require("node:path");
  const profile = path.join(app.getPath("appData"), "Яндекс Музыка Sync");
  if (!app.commandLine.hasSwitch("user-data-dir") && require("node:fs").existsSync(profile)) {
    app.setPath("userData", profile);
    app.setPath("sessionData", profile);
  }
}
const __yandexMusicModSettings = () => {
  try {
    const file = require("node:path").join(require("electron").app.getPath("userData"), "mod_settings.json");
    return JSON.parse(require("node:fs").readFileSync(file, "utf8"));
  } catch {
    return {};
  }
};
` + indexJs;
  // Read invitation arguments before the client consumes process.argv.pop().
  indexJs = patch(indexJs, f, "запуск мода", "checkForSingleInstance();",
    'if (isFirstInstance) require("./yandexMusicMod-main.js");\ncheckForSingleInstance();');
  fs.writeFileSync(files.indexJs, indexJs);
  log(`✔️   index.js`);

  // Громкость: Sonata переводит положение ползунка x в усиление 0.01^(1-x), это
  // всего 40 дБ, и на 1% ещё громко. С 0.001 диапазон 60 дБ: 1% ≈ −59 дБ.
  // Обратная формула (положение по усилению) — рядом, в состоянии плеера.
  const chunksDir = path.join(buildModdedDir, "app", "_next", "static", "chunks");
  const chunks = (fs.readdirSync(chunksDir, { recursive: true }) as string[]).filter((file) => file.endsWith(".js"));
  const sonataSource = "getMediaSource(e){let{entity:t,disableCache:a=!1}=e,";
  const sonataBundles = chunks.filter((file) => fs.readFileSync(path.join(chunksDir, file), "utf8").includes(sonataSource));
  if (sonataBundles.length !== 1) {
    throw new Error(`Sonata: ожидался 1 файл с источником аудио, найдено ${sonataBundles.length}`);
  }
  const sonataFile = sonataBundles[0]!;
  const sonataPath = path.join(chunksDir, sonataFile);
  let sonataJs = fs.readFileSync(sonataPath, "utf8");
  // Штатные ограничения аккаунта и превью выполняются до выбора формата.
  sonataJs = patch(sonataJs, sonataFile, "настройка качества после проверки аккаунта",
    "let ec=(0,R.useCallback)(()=>{if(!v.isAuthorized||E.isFreeDesktopUser",
    "let ec=(0,R.useCallback)((best=!1)=>{if(!v.isAuthorized||E.isFreeDesktopUser");
  sonataJs = patch(sonataJs, sonataFile, "предпочтение высокого качества",
    "if(E.isFreeWebUser)return t0.e.EFFICIENT;let e=C.get(sf.c.YmPlayerQuality);",
    "if(E.isFreeWebUser)return t0.e.EFFICIENT;if(best)return t0.e.HIGH_QUALITY;let e=C.get(sf.c.YmPlayerQuality);");
  sonataJs = patch(sonataJs, sonataFile, "применение качества без перезагрузки окна",
    "s||(z.setQuality(ec()),d.setQuality(ec()))",
    "if(!s){const apply=best=>{const value=ec(best);z.setQuality(value);d.setQuality(value)};if(window.__ymsyncQuality)return window.__ymsyncQuality.bind(apply);apply(!1)}");
  // Передаём предпочтение на один запрос. Параллельная предзагрузка использует свой список.
  for (const [method, end, items, nativeQuality, count] of [
    ["getMediaSource", "async getFileInfoBatchRequest(", "[e.entity]", "entity:e.entity", 6],
    ["getMediaSourceBatch", "createMediaSource(e){", "e.entities", "entities:e.entities", 3],
  ] as const) {
    const start = method === "getMediaSource" ? "async " + sonataSource : "async getMediaSourceBatch(e){let t,a,{entities:r}=e";
    const offset = sonataJs.indexOf(start);
    const limit = sonataJs.indexOf(end, offset);
    if (offset < 0 || limit < 0) throw new Error(`Sonata: отсутствует ${method}`);
    const body = sonataJs.slice(offset, limit);
    const scoped = patch(body, sonataFile, method, "this.codecs", "selectedCodecs", count)
      .replace(`async ${method}(e){`, `async ${method}(e){const run=selectedCodecs=>this.ymsyncFormat${method}(e,selectedCodecs);return window.__ymsyncQuality?.request(${items},this.codecs,(0,iM.i)({productQuality:this.mediaConfigController.quality.value,${nativeQuality}}),run)??run(this.codecs)}async ymsyncFormat${method}(e,selectedCodecs){`);
    sonataJs = patch(sonataJs, sonataFile, method, body, scoped);
  }
  sonataJs = patch(
    sonataJs, sonataFile, "альтернативный аудиопоток", "async getMediaSource(e){const run=selectedCodecs=>",
    "async getMediaSource(e){let t=()=>this.ymsyncNativeMediaSource(e),a=window.__ymsyncAudio?.resolve(e,t,e=>new tG({data:e,loadingTime:performance.now()}))??t();return window.__ymsyncTransitions?a.then(t=>(window.__ymsyncTransitions.observeSource(e.entity,t,t=>this.getFileInfoFromResource({trackId:e.entity.data.meta.id,quality:t,transports:[tW.o.RAW],codecs:[\"mp3\"]})),t)):a}async ymsyncNativeMediaSource(e){const run=selectedCodecs=>",
  );
  sonataJs = patch(
    sonataJs, sonataFile, "нативный источник в кэше",
    "return t.mediaSourceData.data}async getFileInfoFromResourceRequest(",
    "{const data=window.__ymsyncAudio?window.__ymsyncAudio.originalData(t.mediaSourceData.data):t.mediaSourceData.data;return data&&window.__ymsyncQuality?.cached(data)===false?void 0:data}}async getFileInfoFromResourceRequest(",
  );
  sonataJs = patch(
    sonataJs, sonataFile, "не отправлять адрес замены в телеметрию",
    "beforeMediaHandler(e){if(!e||aF(e))return;let{mediaSourceData:t}=e;",
    "beforeMediaHandler(e){if(!e||aF(e))return;let{mediaSourceData:t}=e;if(window.__ymsyncAudio&&window.__ymsyncAudio.originalData(t?.data)!==t?.data)return;",
  );
  sonataJs = patch(
    sonataJs, sonataFile, "доступность архивного трека в плеере",
    'get isAvailable(){return!!("available"in this.entityData.meta&&this.entityData.meta.available)}',
    'get isAvailable(){return!!("available"in this.entityData.meta&&this.entityData.meta.available)||!!window.__ymsyncAudio?.isArchivedTrack(this.entityData.meta)}',
  );
  sonataJs = patch(
    sonataJs, sonataFile, "добавление архива в Мою волну",
    "function eB(e){let{sequence:t,batchId:a,radioSessionId:r,additional:i}=e,s=[];",
    "function eB(e){let{sequence:t,batchId:a,radioSessionId:r,additional:i,contextData:l}=e,s=[];",
  );
  sonataJs = patch(
    sonataJs, sonataFile, "очередь Моей волны с архивом",
    "fromCurrentContext:!0,wasPlayed:!1});return s}class eU",
    "fromCurrentContext:!0,wasPlayed:!1});return window.__ymsyncAudio?.addToWave(s,l,a)??s}class eU",
  );
  for (const sequence of [
    "eB({batchId:a,sequence:r,radioSessionId:i,additional:t",
    "eB({batchId:t,sequence:a,radioSessionId:s,additional:i",
    "eB({batchId:t,sequence:a,radioSessionId:r,additional:e",
  ]) {
    sonataJs = patch(sonataJs, sonataFile, "контекст Моей волны", sequence, sequence + ",contextData:this.contextData");
  }
  sonataJs = patch(
    sonataJs, sonataFile, "локальные треки вне запроса Моей волны",
    "eK(a.value.map(e=>eE(e.entity)),i.value,r.value):eO(",
    "eK(a.value.map(e=>e.entity.data.ymsyncArchiveWave?null:eE(e.entity)),i.value,r.value):eO(",
  );
  sonataJs = patch(
    sonataJs, sonataFile, "локальные треки вне следующих рекомендаций",
    "eO(e.slice(r,r+2))",
    "eO(e.slice(r,r+2).filter(Boolean))",
  );
  sonataJs = patch(
    sonataJs, sonataFile, "локальные треки вне истории рекомендаций",
    "a.filter(e=>!eT(e.entity)).map(e=>eE(e.entity))",
    "a.filter(e=>!e.entity.data.ymsyncArchiveWave&&!eT(e.entity)).map(e=>eE(e.entity))",
  );
  sonataJs = patch(sonataJs, sonataFile, "два штатных аудиоэлемента для переходов",
    'V=u.checkExperiment(sc.z.WebNextCrossMediaPlayer,"on")', "V=!0");
  sonataJs = patch(sonataJs, sonataFile, "лайки аккаунта для архива в Моей волне",
    "z.isCrossfadeEnabled.value=t},[z,d,C,V]),(0,R.useEffect)(()=>{(0,iX.Bx)(C,s3)",
    "z.isCrossfadeEnabled.value=t},[z,d,C,V]),(0,R.useEffect)(()=>{window.__ymsyncAudio?.updateLibrary(v.isAuthorized?c:void 0)},[c,v.isAuthorized]),(0,R.useEffect)(()=>{(0,iX.Bx)(C,s3)");
  sonataJs = patch(sonataJs, sonataFile, "плавная громкость через Web Audio",
    "crossFadeConfig:{useVolumeForAudioEffect:!$,", "crossFadeConfig:{useVolumeForAudioEffect:!1,");
  sonataJs = patch(sonataJs, sonataFile, "уровень переходов отдельно от громкости плеера",
    "config:{useVolumeForAudioEffect:!$},variables:", "config:{useVolumeForAudioEffect:!1},variables:");
  sonataJs = patch(sonataJs, sonataFile, "выход регулятора переходов",
    "this.gainNode=this.context.createGain(),this.preamp=",
    "this.gainNode=this.context.createGain(),this.ymsyncGainOutput=window.__ymsyncTransitions?.attachGraph(this.audioElement,this.context,this.gainNode)??this.gainNode,this.preamp=");
  sonataJs = patch(sonataJs, sonataFile, "фильтр баса перед выходом",
    "this.gainNode.connect(", "this.ymsyncGainOutput.connect(", 2);
  fs.writeFileSync(sonataPath, sonataJs);
  log(`✔️   Подключена замена аудио в Sonata`);

  const archiveResources = "async getInstantMixedSearch(t,e){";
  const archiveBundles = chunks.filter((file) => fs.readFileSync(path.join(chunksDir, file), "utf8").includes(archiveResources));
  if (archiveBundles.length !== 1) {
    throw new Error(`Модели каталога: ожидался 1 файл, найдено ${archiveBundles.length}`);
  }
  const archiveFile = archiveBundles[0]!;
  const archivePath = path.join(chunksDir, archiveFile);
  let archiveJs = fs.readFileSync(archivePath, "utf8");
  for (const [method, bridge] of [
    ["getInstantMixedSearch", "this.ymsyncNativegetInstantMixedSearch(t,e).then(a=>r.restoreSearch(a,t))"],
    ["getAlbumWithRichTracks", "r.restoreAlbum(t,()=>this.ymsyncNativegetAlbumWithRichTracks(t,e),!0)"],
    ["getAlbumWithTracksIds", "r.restoreAlbum(t,()=>this.ymsyncNativegetAlbumWithTracksIds(t,e),!1)"],
    ["getAlbumWithTracksIdsWithEtag", "r.restoreAlbumWithEtag(t,a=>this.ymsyncNativegetAlbumWithTracksIdsWithEtag(a,e))"],
    ["getTracksMeta", "r.restoreTracks(t,a=>this.ymsyncNativegetTracksMeta(a,e))"],
    ["getFullInfoTrack", "r.restoreTrackPage(t,()=>this.ymsyncNativegetFullInfoTrack(t,e))"],
    ["getArtistTracks", "this.ymsyncNativegetArtistTracks(t,e).then(a=>r.restoreArtist(a,t))"],
  ] as const) {
    archiveJs = patch(archiveJs, archiveFile, "возврат архивных записей в каталог", `async ${method}(t,e){`,
      `async ${method}(t,e){const r=window.__ymsyncAudio;return r?${bridge}:this.ymsyncNative${method}(t,e)}async ymsyncNative${method}(t,e){`);
  }
  fs.writeFileSync(archivePath, archiveJs);

  const transitionCore = "startTimeTracking(e,t){if(this.ticker.clearInterval()";
  const transitionBundles = chunks.filter((file) => fs.readFileSync(path.join(chunksDir, file), "utf8").includes(transitionCore));
  if (transitionBundles.length !== 1) {
    throw new Error(`Sonata: ожидался 1 файл с двумя аудиоэлементами, найдено ${transitionBundles.length}`);
  }
  const coreFile = transitionBundles[0]!;
  const corePath = path.join(chunksDir, coreFile);
  let coreJs = fs.readFileSync(corePath, "utf8");
  // Sonata записывает prevIndex, nextIndex и лишь затем index. Не готовить A → C
  // по промежуточному снимку, пока в резервном плеере ждёт B.
  coreJs = patch(coreJs, coreFile, "целостный снимок очереди при смене трека",
    "nextEntityHandler(){let e=this.queueState.currentEntity.value,t=this.queueState.nextEntity.value;",
    "nextEntityHandler(){if(window.__ymsyncTransitions){queueMicrotask(()=>{let e=this.queueState.currentEntity.value,t=this.queueState.nextEntity.value,r=this.currentMediaPlayer.value;if(e&&eo(r)&&r.currentContextEntityPair?.entity===e.entity)r.startTimeTracking(e,t)});return}let e=this.queueState.currentEntity.value,t=this.queueState.nextEntity.value;");
  coreJs = patch(coreJs, coreFile, "переход при смене трека",
    "play(e){let{prevContextEntityPair:t,currentContextEntityPair:r,nextContextEntityPair:i}=e;if(this.currentContextEntityPair=r,",
    "play(e){let{prevContextEntityPair:t,currentContextEntityPair:r,nextContextEntityPair:i}=e;if(window.__ymsyncTransitions){this.currentContextEntityPair=r;this.nextContextEntityPair=i??null;let a=window.__ymsyncTransitions.start(this,e,r.lastChangeMethod===s.AUTO_MOVE_FORWARD);this.startTimeTracking(r,i);return a??this.playWithoutCrossing(e)}if(this.currentContextEntityPair=r,");
  coreJs = patch(coreJs, coreFile, "предзагрузка и планирование локального перехода",
    "startTimeTracking(e,t){if(this.ticker.clearInterval()",
    "startTimeTracking(e,t){if(window.__ymsyncTransitions)return this.nextContextEntityPair=t??null,window.__ymsyncTransitions.arm(this,e,t??null,()=>{this.state.event.value=h.SHOULD_AUTOMOVEFORWARD});if(this.ticker.clearInterval()");
  coreJs = patch(coreJs, coreFile, "сброс усиления при обычном воспроизведении",
    "playWithoutCrossing(e){let{currentContextEntityPair:t}=e;this.stopCrossing();",
    "playWithoutCrossing(e){let{currentContextEntityPair:t}=e;this.stopCrossing();window.__ymsyncTransitions?.pauseStandby(this);window.__ymsyncTransitions?.resetSlot(this.currentMediaPlayer);");
  coreJs = patch(coreJs, coreFile, "очистка аудиоэффектов при остановке перехода",
    "stopCrossing(){let e=!(arguments.length>0)",
    "stopCrossing(){window.__ymsyncTransitions?.release(this);let e=!(arguments.length>0)");
  fs.writeFileSync(corePath, coreJs);
  log(`✔️   Подключены локальные переходы в Sonata`);

  const trackMapper = 'isAvailable:!!(null==e?void 0:e.available),isRemoved:(null==e?void 0:e.error)==="not-found"';
  const trackBundles = chunks.filter((file) => fs.readFileSync(path.join(chunksDir, file), "utf8").includes(trackMapper));
  if (trackBundles.length !== 1) {
    throw new Error(`Модель трека: ожидался 1 файл, найдено ${trackBundles.length}`);
  }
  for (const file of trackBundles) {
    const filePath = path.join(chunksDir, file);
    let js = fs.readFileSync(filePath, "utf8");
    js = patch(js, file, "воспроизведение трека из архива", trackMapper,
      'isAvailable:!!e?.available||!!(e&&window.__ymsyncAudio?.isArchivedTrack(e)),isRemoved:e?.error==="not-found"');
    js = patch(js, file, "только подтверждённая блокировка трека из архива",
      "disclaimers:null==e?void 0:e.disclaimers,type:null==e?void 0:e.type,pubDate:null==e?void 0:e.pubDate",
      "disclaimers:e?window.__ymsyncAudio?.trackDisclaimers(e)??e.disclaimers:void 0,type:e?.type,pubDate:e?.pubDate");
    fs.writeFileSync(filePath, js);
  }

  const volumeCurve = /Math\.pow\(\.01,1-(\w+)\);return (\w+)>\.01\?\2:0/g;
  const volumeChunks = chunks
    .filter((file) => fs.readFileSync(path.join(chunksDir, file), "utf8").search(volumeCurve) !== -1);
  if (volumeChunks.length !== 1) {
    throw new Error(`кривая громкости: ожидался 1 файл в _next/static/chunks, найдено ${volumeChunks.length}`);
  }
  const volumeFile = path.join(chunksDir, volumeChunks[0]!);
  let volumeJs = fs.readFileSync(volumeFile, "utf8");
  volumeJs = patch(volumeJs, volumeChunks[0]!, "кривая громкости", volumeCurve, "Math.pow(.001,1-$1);return $2>.001?$2:0");
  volumeJs = patch(
    volumeJs,
    volumeChunks[0]!,
    "положение ползунка громкости",
    "Math.log(Math.max(this.volume.value,.01))/Math.log(.01)",
    "Math.log(Math.max(this.volume.value,.001))/Math.log(.001)",
  );
  fs.writeFileSync(volumeFile, volumeJs);
  log(`✔️   громкость до −60 дБ`);

  const splashScreenPath = path.join(buildModdedDir, "app", "media", "splash_screen");
  if (fs.existsSync(splashScreenPath)) {
    fs.rmSync(splashScreenPath, { recursive: true, force: true });
    log(`✔️   убрано видео на старте`);
  }

  log(`[4] Сборка мода`);

  await $`bun run ui:build`.cwd(__projectRoot);

  // CommonJS: оба файла исполняются не как модули — preload дописывается в
  // preload.js приложения, main подключается через require из index.js.
  await esbuild({
    entryPoints: [path.join(modSourcesDir, "preload.ts")],
    outfile: path.join(modCompiledDir, "preload.js"),
    bundle: true,
    platform: "browser",
    format: "cjs",
    external: ["electron"],
    logLevel: "warning",
  });
  await esbuild({
    entryPoints: [path.join(modSourcesDir, "main.ts")],
    outfile: path.join(modCompiledDir, "main.js"),
    bundle: true,
    platform: "node",
    target: "node22",
    format: "cjs",
    external: ["electron"],
    logLevel: "warning",
    // Версия мода — для проверки обновлений (main/updater.ts).
    define: { __MOD_VERSION__: JSON.stringify(fs.readFileSync(path.join(__projectRoot, "VERSION"), "utf8").trim()) },
  });

  fs.copyFileSync(path.join(modCompiledDir, "main.js"), path.join(buildModdedDir, "yandexMusicMod-main.js"));

  // Preload приложения работает в песочнице и не может подключать файлы, поэтому
  // часть мода дописывается в него целиком.
  fs.writeFileSync(
    files.preloadJs,
    fs.readFileSync(files.preloadJs, "utf8") +
      `\n\n// yandexMusicMod preload\n(() => {\n${fs.readFileSync(path.join(modCompiledDir, "preload.js"), "utf8")}\n})();\n`,
  );

  const modAppDir = path.join(buildModdedDir, "app", "yandexMusicMod");
  fs.mkdirSync(modAppDir, { recursive: true });
  // Стили мода живут в его shadow-корнях внутри renderer.js; отдельного
  // renderer.css, видимого клиенту, больше нет.
  fs.copyFileSync(path.join(modCompiledDir, "renderer.js"), path.join(modAppDir, "renderer.js"));
  const rendererPath = path.join(modAppDir, "renderer.js");
  fs.writeFileSync(rendererPath, `(function () {\n${fs.readFileSync(rendererPath, "utf8")}\n})()`);

  const appPath = path.join(buildModdedDir, "app");
  const htmlFiles = (fs.readdirSync(appPath, { recursive: true }) as string[]).filter((file) => file.endsWith(".html"));
  for (const htmlFile of htmlFiles) {
    const fullHtmlPath = path.join(appPath, htmlFile);
    const html = fs.readFileSync(fullHtmlPath, "utf8");
    if (!html.includes("<head>")) continue;
    fs.writeFileSync(
      fullHtmlPath,
      html.replace(
        "<head>",
        `<head><script src="/yandexMusicMod/renderer.js"></script>`,
      ),
    );
  }
  log(`✔️   renderer внедрён в ${htmlFiles.length} страниц`);

  log(`[5] Ресурсы и мост YandexSync`);
  const assetsDir = path.join(buildModdedDir, "assets");
  fs.cpSync(path.join(resourcesDir, "assets"), assetsDir, { recursive: true });
  // Знак X для окна, трея, ярлыков и установщика.
  fs.cpSync(path.join(__projectRoot, "branding"), assetsDir, { recursive: true });
  await bundleCloudflared(buildDir, assetsDir);
  fs.copyFileSync(await locateBridge(log), path.join(assetsDir, BRIDGE_EXE));
  log(`✔️   ${BRIDGE_EXE} в assets`);

  fs.rmSync(tempDir, { recursive: true, force: true });

  if (process.env.PRETTIFY === "true") {
    log(`🛠️  Prettier по ${buildModdedDir}`);
    await prettifyDirectory(buildModdedDir);
  }

  if (options.dev) {
    log(`\nГотово для разработки. Запуск:\n  bunx electron "${buildModdedDir}"`);
    return;
  }

  log(`[6] Упаковка установщика`);
  await $`bunx electron-builder --win nsis --projectDir ${buildModdedDir}`.cwd(__projectRoot);
  const outDir = path.join(buildModdedDir, "dist");
  const installer = fs.readdirSync(outDir).find((file) => file.endsWith(".exe"));
  if (!installer) throw new Error(`electron-builder не оставил установщик в ${outDir}`);
  log(`✔️   ${path.join(outDir, installer)}`);
}
