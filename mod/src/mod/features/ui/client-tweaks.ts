// Намеренные правки самого клиента, при любом оформлении. Тема Modrinth — в
// theme/modrinth.css; здесь только то, без чего клиент вводит в заблуждение.
const TWEAKS = `
/* Штатные варианты управляют качеством только в режиме «Авто». */
#ymsync-format[data-manual] ~ [class*="QualitySettings_expandedItem__"],
#ymsync-format[data-manual] ~ * [class*="QualitySettings_expandedItem__"] { display: none; }

#ymsync-stream {
  position: absolute;
  right: 0;
  bottom: calc(100% + 6px);
  pointer-events: none;
}

/* Обложки «Мне нравится и история» на главной — блок, который мод скрывал всегда. */
div[data-test-id="LIKES_HISTORY_COVERS"] { display: none; }

/*
 * Главная в комнате. Очередь комнаты стоит в плеере контекстом «набор треков»,
 * и клиент принимает его за отдельный трек: сверху пишет «Моя волна по треку
 * <название>» с крестиком. Подпись менялась на каждом треке, а крестик
 * запускал «волну по треку» вместо волны комнаты. В комнате она скрыта.
 *
 * Пункты колеса «Назад к привычному» и «Встряхнуть Мою волну» остаются: колесо
 * расставляет пункты по своим позициям, и скрытый пункт оставлял пустое место.
 * Первый — это playContext с сидом обычной волны, и он становится волной
 * комнаты; второй мод перехватывает (controller.ts::onReshuffleClick).
 */
html.ymsync-in-room [class*="VibePage_context__"] { visibility: hidden; }

/* Волну ведёт другой участник: режимы слева — его. */
html.ymsync-wave-guest [class*="VibePage_wheel__"] {
  pointer-events: none;
  opacity: 0.4;
  filter: grayscale(0.5);
  transition: opacity 0.2s;
}
`;

export function applyClientTweaks() {
  if (document.getElementById("yandex-music-sync-tweaks")) return;
  const style = document.createElement("style");
  style.id = "yandex-music-sync-tweaks";
  style.textContent = TWEAKS;
  document.head.appendChild(style);
}

/** Состояние комнаты и волны для правил клиента выше. */
export function markRoom(state: { inRoom: boolean; guestOf: string | null }) {
  const html = document.documentElement;
  html.classList.toggle("ymsync-in-room", state.inRoom);
  html.classList.toggle("ymsync-wave-guest", state.inRoom && state.guestOf !== null);
}
