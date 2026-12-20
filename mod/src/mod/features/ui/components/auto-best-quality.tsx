import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { PanelSection } from "@ui/components/ui/setting-row";
import { formats, type Format } from "../../auto-best-quality/model";
import { currentStreamFormat } from "../../yandex-sync/sonata";

export function AutoBestQuality() {
  const name = useId();
  const api = window.__ymsyncQuality!;
  const selected = useSyncExternalStore(api.subscribe, api.current, api.current);
  const [stream, setStream] = useState(currentStreamFormat);
  useEffect(() => {
    const timer = setInterval(() => setStream(currentStreamFormat()), 1250);
    return () => clearInterval(timer);
  }, []);
  return (
    <PanelSection title="Качество звука" description="Для следующих треков. Если формат недоступен, плеер выберет доступный вариант.">
      <fieldset className="min-w-0" aria-label="Предпочтительный формат">
        {(Object.keys(formats) as Format[]).map(key => (
          <label key={key} className="flex cursor-pointer items-center gap-3 border-t border-surface-4 py-2.5 first:border-0">
            <input type="radio" name={name} className="size-4 shrink-0 accent-brand focus-visible:outline-2 focus-visible:outline-brand"
              checked={selected === key} onChange={() => api.choose(key)} />
            <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
              <span className={selected === key ? "text-brand text-sm font-semibold" : "text-strong text-sm"}>{formats[key][0]}</span>
              <span className="text-muted-foreground text-[13px] tabular-nums">{formats[key][1]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {stream && <p className="text-muted-foreground border-t border-surface-4 pt-3 text-[13px]">Сейчас играет · <strong className="text-strong">{stream}</strong></p>}
    </PanelSection>
  );
}
