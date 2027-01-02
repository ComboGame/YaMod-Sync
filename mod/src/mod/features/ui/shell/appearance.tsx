import { useLayoutEffect, useSyncExternalStore } from "react";
import { modes, type Mode } from "./layout";
import { Check, RotateCcw } from "lucide-react";
import { PanelSection, SettingRow } from "@ui/components/ui/setting-row";
import { Switch } from "@ui/components/ui/switch";

const palettes = {
  mint: { label: "Мята", color: "#4ff294" },
  sky: { label: "Небо", color: "#6ad5ff" },
  iris: { label: "Сирень", color: "#c2a3ff" },
  rose: { label: "Пион", color: "#ff94bc" },
  amber: { label: "Янтарь", color: "#ffbe66" },
} as const;

type Accent = keyof typeof palettes;
type Look = { accent: Accent; wide: boolean; bursts: boolean; width?: number; mode: Mode; expanded: boolean };
const key = "appearance/room-v1";
const defaults: Look = { accent: "mint", wide: false, bursts: true, mode: "auto", expanded: true, width: undefined };
let current = defaults;
const subscribers = new Set<() => void>();
function subscribe(listener: () => void) {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}
export function useAppearance() {
  return useSyncExternalStore(subscribe, () => current);
}
function apply(value: Partial<Look> | null) {
  const accent = value?.accent;
  current = {
    accent: accent && Object.hasOwn(palettes, accent) ? accent : "mint",
    bursts: value?.bursts !== false,
    width: Number.isFinite(value?.width) ? value?.width : undefined,
    mode: value?.mode && Object.hasOwn(modes, value.mode) ? value.mode : "auto",
    expanded: value?.expanded !== false,
    wide: value?.wide === true,
  };
  const root = document.documentElement;
  const color = palettes[current.accent].color;
  const mix = (part: number, other = "transparent") => "color-mix(in srgb, " + color + " " + part + "%, " + other + ")";
  const vars = {
    brand: color,
    "brand-hover": mix(68, "white"),
    "brand-pressed": mix(76, "black"),
    "brand-soft": mix(18),
    "brand-highlight": mix(24),
    "brand-ring": mix(48),
    "brand-gradient": "linear-gradient(145deg," + mix(14) + ", transparent)",
  };
  for (const [name, css] of Object.entries(vars)) {
    if (current.accent === "mint") root.style.removeProperty("--ymx-" + name);
    else root.style.setProperty("--ymx-" + name, css);
  }
  root.dataset.ymxBursts = current.bursts ? "on" : "off";
  subscribers.forEach((f) => f());
}

export function useApplyAppearance() {
  useLayoutEffect(() => {
    const initial = current;
    let active = true;
    void window.yandexMusicMod.getStorageValue(key).then((value) => {
      if (active && current === initial) apply(value);
    });
    const off = window.yandexMusicMod.onStorageChanged((changed, value) => {
      if (changed === key) apply(value);
    });
    return () => { active = false; off?.(); };
  }, []);
}

export function change(patch: Partial<Look>) {
  apply({ ...current, ...patch });
  window.yandexMusicMod.setStorageValue(key, current);
}

export function Appearance() {
  const look = useAppearance();
  return <PanelSection title="Цвет и панель «Вместе»" description="Настройки действуют только на этом компьютере.">
    <div className="mb-3 rounded-xl p-4" style={{ background: "linear-gradient(110deg, var(--ms-brand-soft), var(--ms-surface-2))" }}>
      <div className="mb-3 flex items-center justify-between text-sm font-semibold text-strong">
        <span>Акцент · {palettes[look.accent].label}</span>
        <button className="flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-strong"
          onClick={() => change(defaults)}><RotateCcw className="size-3"/> Сбросить</button>
      </div>
      <div className="flex flex-wrap gap-3">
        {(Object.keys(palettes) as Accent[]).map((accent) => (
          <button key={accent} title={palettes[accent].label} aria-label={palettes[accent].label} aria-pressed={look.accent === accent}
            style={{ background: palettes[accent].color }} onClick={() => change({ accent })}
            className="grid size-8 cursor-pointer place-items-center rounded-full text-black aria-pressed:ring-2 aria-pressed:ring-white aria-pressed:ring-offset-2 aria-pressed:ring-offset-black">
            {look.accent === accent && <Check className="size-4" strokeWidth={3} />}
          </button>
        ))}
      </div>
    </div>
    <SettingRow title="Колонка «Моя волна»" hint="В режиме «Авто» колонка сворачивается в узком окне и пока открыта панель «Вместе».">
      <select aria-label="Колонка «Моя волна»" className="max-w-full rounded-md border border-surface-5 bg-surface-2 p-2 text-sm text-strong scheme-dark"
        value={look.mode} onChange={(event) => change({ mode: event.target.value as Mode })}>
        {Object.entries(modes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </SettingRow>
    {look.width != null && <SettingRow title="Ширина панели «Вместе»" hint={look.width + " пикс. до ограничения по ширине окна"}>
      <button className="cursor-pointer text-sm text-brand" onClick={() => change({ width: undefined })}>Сбросить ширину</button>
    </SettingRow>}
    <SettingRow title="Широкая панель" hint="Больше места для чата и названий треков.">
      <Switch aria-label="Широкая панель" checked={look.wide} onCheckedChange={(wide) => change({ wide, width: undefined })}/>
    </SettingRow>
    <SettingRow title="Всплывающие реакции" hint="Показывать эмодзи над обложкой на главной.">
      <Switch aria-label="Всплывающие реакции" checked={look.bursts} onCheckedChange={(bursts) => change({ bursts })}/>
    </SettingRow>
  </PanelSection>;
}