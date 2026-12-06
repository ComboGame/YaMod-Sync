import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@ui/components/ui/button";
import { Input } from "@ui/components/ui/input";
import { PanelSection, StoredSwitch } from "@ui/components/ui/setting-row";
import { audioUrl, ENABLED_KEY, MANUAL_KEY, WAVE_KEY, manualAudio, trackId } from "../../uncensored-audio/catalog";

export function UncensoredAudio() {
  const trackField = useId();
  const audioField = useId();
  const [track, setTrack] = useState("");
  const [audio, setAudio] = useState("");
  const [error, setError] = useState("");
  const [entries, setEntries] = useState<Map<string, string> | null>(null);
  const changed = useRef(false);

  useEffect(() => {
    let active = true;
    const unsubscribe = window.yandexMusicMod.onStorageChanged((key, value) => {
      if (key === MANUAL_KEY) {
        changed.current = true;
        setEntries(manualAudio(value));
      }
    });
    void window.yandexMusicMod.getStorageValue(MANUAL_KEY).then((value) => {
      if (active && !changed.current) setEntries(manualAudio(value));
    }).catch(() => {
      if (active && !changed.current) setError("Не удалось прочитать ручные замены.");
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  function save(next: Map<string, string>) {
    changed.current = true;
    setEntries(next);
    window.yandexMusicMod.setStorageValue(MANUAL_KEY, Object.fromEntries(next));
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!entries) return;
    const id = trackId(track);
    const url = audioUrl(audio);
    if (!id || !url) {
      setError(!id ? "Укажите ID или ссылку на трек в Яндекс Музыке." : "Укажите прямую HTTPS-ссылку на аудио.");
      return;
    }
    save(new Map(entries).set(id, url));
    setTrack("");
    setAudio("");
    setError("");
  }

  return (
    <PanelSection title="Без цензуры">
      <StoredSwitch storageKey={ENABLED_KEY} fallback={false} title="Подменять аудио"
        hint="Использует FckCensorData, архив треков РКН и ручные замены. Работает вне комнаты." />
      <StoredSwitch storageKey={WAVE_KEY} fallback={true} title="Добавлять треки РКН в Мою волну"
        hint="Когда включена подмена аудио, добавляет по одному треку из архива между рекомендациями." />
      <form className="flex flex-col gap-2 border-t border-surface-4 pt-3" onSubmit={add}>
        <label className="text-sm" htmlFor={trackField}>ID или ссылка на трек</label>
        <Input id={trackField} value={track} onChange={(event) => setTrack(event.target.value)} />
        <label className="text-sm" htmlFor={audioField}>Прямая HTTPS-ссылка на MP3</label>
        <Input id={audioField} value={audio} onChange={(event) => setAudio(event.target.value)} />
        <Button type="submit" variant="outline" disabled={!entries}>Сохранить замену</Button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </form>
      {entries && entries.size > 0 && (
        <ul aria-label="Ручные замены" className="mt-3 flex flex-col gap-2">
          {[...entries].map(([id, url]) => (
            <li className="flex min-w-0 items-center gap-2" key={id}>
              <span className="min-w-0 flex-1 truncate text-sm">{id} · {new URL(url).hostname}</span>
              <Button type="button" size="sm" variant="ghost" aria-label={`Удалить замену трека ${id}`} onClick={() => {
                const next = new Map(entries);
                next.delete(id);
                save(next);
              }}>Удалить</Button>
            </li>
          ))}
        </ul>
      )}
    </PanelSection>
  );
}
