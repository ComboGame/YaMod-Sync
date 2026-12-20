import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { ShadowPortal } from "@ui/lib/shadow";
import { formats, type Format } from "../../auto-best-quality/model";
import { currentStreamFormat } from "../../yandex-sync/sonata";

function FormatPicker({ host }: { host: HTMLElement }) {
  const api = window.__ymsyncQuality!;
  const selected = useSyncExternalStore(api.subscribe, api.current, api.current);
  useLayoutEffect(() => {
    host.toggleAttribute("data-manual", selected !== "native");
  }, [host, selected]);

  return (
    <div className="px-6 pb-3">
      <div role="group" aria-label="Формат аудио" className="grid grid-cols-4 gap-1 rounded-xl bg-surface-4 p-1">
        {(Object.keys(formats) as Format[]).map(key => (
          <button key={key} type="button" aria-pressed={selected === key}
            onClick={() => api.choose(key)}
            className="cursor-pointer rounded-lg py-2 text-sm font-semibold text-strong hover:bg-surface-5 focus-visible:outline-2 focus-visible:outline-brand aria-pressed:bg-brand aria-pressed:text-black">
            {formats[key][0]}
            <span className="block text-[11px] font-medium opacity-85">{formats[key][1]}</span>
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {selected === "native" ? "Качество определяют настройки Яндекс Музыки ниже." :
          "Для следующих треков. Если формат недоступен, плеер выберет другой."}
      </p>
    </div>
  );
}

function StreamBadge() {
  const [stream, setStream] = useState(currentStreamFormat);
  useEffect(() => {
    const timer = window.setInterval(() => setStream(currentStreamFormat()), 500);
    return () => window.clearInterval(timer);
  }, []);
  return stream ? (
    <span className="inline-block whitespace-nowrap rounded-lg bg-black/65 px-2.5 py-1 text-xs font-semibold text-white tabular-nums">
      {stream}
    </span>
  ) : null;
}

// Клиент пересоздаёт меню при открытии и панель волны при навигации.
function usePlayerSlot(selector: string, id: string, after = false) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const slot = document.createElement("div");
    slot.id = id;
    const place = () => {
      if (slot.isConnected) return;
      const target = document.querySelector(selector);
      if (target) {
        if (after) target.after(slot);
        else target.append(slot);
      }
      setHost(target ? slot : null);
    };
    place();
    const observer = new MutationObserver(place);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      slot.remove();
    };
  }, [selector, id, after]);
  return host;
}

export function PlayerQuality() {
  const menu = usePlayerSlot('[class*="QualitySettings_headerWithCloseButton__"]', "ymsync-format", true);
  const bar = usePlayerSlot('[class*="VibePlayerBar_progress__"]', "ymsync-stream");
  return (
    <>
      {menu && <ShadowPortal host={menu}><FormatPicker host={menu} /></ShadowPortal>}
      {bar && <ShadowPortal host={bar}><StreamBadge /></ShadowPortal>}
    </>
  );
}
