import { cachedFor, KEY, preference, requestFormat, type Format } from "./model";

let mode: Format = "native";
let reapply: (() => void) | undefined;
const listeners = new Set<(value: Format) => void>();

function select(value: Format) {
  mode = value;
  reapply?.();
  for (const listener of listeners) listener(value);
}

export const quality = {
  current: () => mode,
  subscribe(listener: (value: Format) => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  choose(value: Format) {
    edited = true;
    select(value);
    window.yandexMusicMod.setStorageValue(KEY, value);
  },
  bind(apply: (useBest: boolean) => void) {
    reapply = () => apply(mode !== "native");
    reapply();
    return () => { reapply = undefined; };
  },
  request<T>(items: Parameters<typeof requestFormat>[1], codecs: string[], quality: string, load: (codecs: string[]) => Promise<T>) {
    return requestFormat(mode, items, codecs, quality, load);
  },
  cached(data: object) {
    return cachedFor(data, mode);
  },
};

window.__ymsyncQuality = quality;
let edited = false;
window.yandexMusicMod.onStorageChanged((key, value) => {
  if (key !== KEY) return;
  edited = true;
  if (mode !== value) select(preference(value, undefined));
});
void Promise.all([KEY, "autoBestQuality/enabled"].map(key => window.yandexMusicMod.getStorageValue(key)))
  .then(([value, legacy]) => { if (!edited) select(preference(value, legacy)); })
  .catch(() => { /* Недоступное хранилище оставляет настройки плеера. */ });
