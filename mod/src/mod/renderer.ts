import { initFetchInterceptor } from "~/mod/features/utils";

// Инициализация мода utils для перехвата запросов к yandex api
initFetchInterceptor();

// YandexSync: совместное прослушивание через комнату на сервере
import "./features/yandex-sync";
import "./features/uncensored-audio";
import "./features/transitions";
import "./features/auto-best-quality";
import "./features/plus-unlocker";

// Инициализация интерфейса мода
import "./features/ui/index";

// Инициализация мода на изменение шрифта
import "./features/font-changer";

// Инициализация мода на режим разработчика
import "./features/devtools";

// Инициализация renderer части мода discordRPC
import "./features/discord-RPC/discordRPC";
