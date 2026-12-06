import { PanelSection, StoredSwitch } from "@ui/components/ui/setting-row";
import { ENABLED_KEY, WAVE_KEY } from "../../uncensored-audio/catalog";

export function UncensoredAudio() {
  return (
    <PanelSection title="Без цензуры">
      <StoredSwitch
        storageKey={ENABLED_KEY}
        fallback={false}
        title="Подменять аудио"
        hint="Подменяет треки на версии без цензуры из каталога и архива. Работает вне комнаты."
      />
      <StoredSwitch
        storageKey={WAVE_KEY}
        fallback={true}
        title="Добавлять архивные треки в Мою волну"
        hint="Добавляет архивный трек, если у трека или исполнителя есть ваш лайк."
      />
    </PanelSection>
  );
}
