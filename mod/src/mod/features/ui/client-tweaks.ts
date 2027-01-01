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

/* Если режимы недоступны, отдаём место плееру, включая нижний ряд на узком экране. */
html.ymsync-wave-guest [class*="VibePage_wheel__"] {
  display: none;
}
html.ymsync-wave-guest [class*="VibePage_root__"] {
  grid-template: "meta" minmax(0, 1fr) / minmax(0, 1fr);
}

#ymx-reactions {
  position: absolute;
  inset: 0 0 auto;
  z-index: 2;
  pointer-events: none;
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
export function markRoom(state: { inRoom: boolean; hideModes: boolean }) {
  const html = document.documentElement;
  html.classList.toggle("ymsync-in-room", state.inRoom);
  html.classList.toggle("ymsync-wave-guest", state.hideModes);
}
