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
        title="Добавлять треки РКН в Мою волну"
        hint="Когда включена подмена аудио, добавляет по одному треку из архива между рекомендациями."
      />
    </PanelSection>
  );
}
