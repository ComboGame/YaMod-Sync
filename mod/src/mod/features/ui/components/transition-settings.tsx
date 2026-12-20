import { useEffect, useId, useState } from "react";
import { PanelSection, StoredSwitch } from "@ui/components/ui/setting-row";
import { AUTOMIX_KEY, CROSSFADE_KEY, GAPLESS_KEY, SECONDS_KEY, secondsSetting } from "../../transitions/model";

export function TransitionSettings() {
  const id = useId();
  const [seconds, setSeconds] = useState(() => secondsSetting(undefined));
  useEffect(() => {
    let active = true;
    let edited = false;
    const unsubscribe = window.yandexMusicMod.onStorageChanged((key, value) => {
      if (key !== SECONDS_KEY) return;
      edited = true;
      setSeconds(secondsSetting(value));
    });
    void window.yandexMusicMod.getStorageValue(SECONDS_KEY).then((value) => {
      if (active && !edited) setSeconds(secondsSetting(value));
    }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, []);

  return (
    <PanelSection title="Переходы между треками" description="Для личного прослушивания.">
      <StoredSwitch storageKey={CROSSFADE_KEY} fallback={false} title="Кроссфейд"
        hint="Треки плавно сменяют друг друга. По кнопке «Далее» переход короче, до 1,5 с." />
      <div className="border-t border-surface-4 py-3">
        <div className="mb-1 flex justify-between gap-3 text-sm text-strong">
          <label htmlFor={id}>Длительность кроссфейда</label>
          <output htmlFor={id} className="shrink-0 tabular-nums">{seconds} с</output>
        </div>
        <input id={id} type="range" min={1} max={12} step={1} value={seconds}
          aria-valuetext={`${seconds} с`} className="w-full cursor-pointer accent-brand"
          onChange={(event) => {
            const value = secondsSetting(event.currentTarget.valueAsNumber);
            setSeconds(value);
            window.yandexMusicMod.setStorageValue(SECONDS_KEY, value);
          }} />
      </div>
      <StoredSwitch storageKey={GAPLESS_KEY} fallback={true} title="Бесшовные альбомы"
        hint="Последовательные треки одного диска идут стык в стык." />
      <StoredSwitch storageKey={AUTOMIX_KEY} fallback={false} title="Automix"
        hint="Сводит треки по ритму. Если темп не подходит, плавно смешивает их на заданное время." />
    </PanelSection>
  );
}
