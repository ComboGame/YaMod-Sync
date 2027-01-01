import { useLayoutEffect, useSyncExternalStore } from "react";
import { Check, RotateCcw } from "lucide-react";
import { PanelSection, SettingRow } from "@ui/components/ui/setting-row";
import { Switch } from "@ui/components/ui/switch";

export const palettes = {
  mint: { label: "Мята", colors: ["#4ff294", "#acff9a", "#91e9ff"] },
  sky: { label: "Небо", colors: ["#6ad5ff", "#83a1ff", "#86fada"] },
  iris: { label: "Сирень", colors: ["#c2a3ff", "#f783e1", "#76c6ff"] },
  rose: { label: "Пион", colors: ["#ff94bc", "#ffa489", "#ab96ff"] },
  amber: { label: "Янтарь", colors: ["#ffbe66", "#ff735e", "#ffe29a"] },
} as const;

type Accent = keyof typeof palettes;
type Look = { accent: Accent; wide: boolean; bursts: boolean };
const key = "appearance/room-v1";
const defaults: Look = { accent: "mint", wide: false, bursts: true };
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
    wide: value?.wide === true,
  };
  const root = document.documentElement;
  const color = palettes[current.accent].colors[0];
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
  if (current.wide) root.style.setProperty("--ymx-panel", "clamp(370px, 38vw, 560px)");
  else root.style.removeProperty("--ymx-panel");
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

function change(patch: Partial<Look>) {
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
            style={{ background: palettes[accent].colors[0] }} onClick={() => change({ accent })}
            className="grid size-8 cursor-pointer place-items-center rounded-full text-black aria-pressed:ring-2 aria-pressed:ring-white aria-pressed:ring-offset-2 aria-pressed:ring-offset-black">
            {look.accent === accent && <Check className="size-4" strokeWidth={3} />}
          </button>
        ))}
      </div>
    </div>
    <SettingRow title="Широкая панель" hint="Больше места для чата и названий треков.">
      <Switch aria-label="Широкая панель" checked={look.wide} onCheckedChange={(wide) => change({ wide })}/>
    </SettingRow>
    <SettingRow title="Всплывающие реакции" hint="Показывать эмодзи над обложкой на главной.">
      <Switch aria-label="Всплывающие реакции" checked={look.bursts} onCheckedChange={(bursts) => change({ bursts })}/>
    </SettingRow>
  </PanelSection>;
}