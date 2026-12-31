// Main-часть мода. Собирается в yandexMusicMod-main.js и подключается одной
// строкой перед разбором аргументов в index.js приложения (см. src/patcher/patcher.ts).
import { setupStorage } from "./main/storage";
import { blockAnalytics } from "./main/analytics";
import { startDiscordRpc } from "./main/discord-rpc";
import { setupYandexSync } from "./main/yandex-sync";
import { setupUpdater } from "./main/updater";
import { setupArtistAudio } from "./main/artist-audio";

setupStorage();
blockAnalytics();
setupYandexSync();
setupUpdater();
setupArtistAudio();
startDiscordRpc();
