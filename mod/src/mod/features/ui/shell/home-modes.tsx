import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { usePlayerSlot } from "@ui/hooks/use-player-slot";
import { ShadowPortal } from "@ui/lib/shadow";
import { change, useAppearance } from "./appearance";
import { wheelOpen } from "./layout";
import { setShell } from "./shell-state";

export function HomeModes({ together }: { together: boolean }) {
  const { mode, expanded } = useAppearance();
  const slot = usePlayerSlot('[class*="VibePage_wheel__"]', "ymx-modes-close");
  const button = useRef<HTMLButtonElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [manual, setManual] = useState<boolean>();
  const [roomOverride, setRoomOverride] = useState<boolean>();
  useLayoutEffect(() => {
    const page = slot?.closest('[class*="VibePage_root__"]');
    if (!page) return;
    const observer = new ResizeObserver(([entry]) => setNarrow(entry!.contentRect.width < 800));
    observer.observe(page);
    return () => observer.disconnect();
  }, [slot]);
  useLayoutEffect(() => {
    setManual(undefined);
    setRoomOverride(undefined);
  }, [mode]);
  useLayoutEffect(() => { setRoomOverride(undefined); }, [together]);

  // Временное раскрытие при открытой комнате не меняет прежний выбор.
  const temporary = mode === "auto" && together;
  const open = wheelOpen(mode, expanded, together, narrow, temporary ? roomOverride : manual);
  const overlay = open && narrow;
  function toggle() {
    if (!open && together && innerWidth < 960) setShell({ together: false, invite: false });
    if (mode === "remember") change({ expanded: !open });
    else if (temporary && innerWidth >= 960) setRoomOverride(!open);
    else setManual(!open);
    button.current?.focus();
  }
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.ymxModes = overlay ? "overlay" : open ? "inline" : "closed";
    return () => { delete root.dataset.ymxModes; };
  }, [open, overlay]);
  const Icon = open ? PanelLeftClose : PanelLeftOpen;
  const label = open ? "Свернуть режимы Моей волны" : "Показать режимы Моей волны";
  const style = "grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg bg-surface-3 text-foreground hover:bg-surface-5 focus-visible:ring-2 focus-visible:ring-brand";
  return <>
    <button ref={button} type="button" className={style} style={{ WebkitAppRegion: "no-drag" } as CSSProperties}
      title={label} aria-label={label} aria-expanded={open} onClick={toggle}
      onKeyDown={(event) => { if (event.key === " " || event.key === "Enter") event.stopPropagation(); }}>
      <Icon className="size-4" />
    </button>
    {slot && overlay && <ShadowPortal host={slot}>
      <button className={style} aria-label="Закрыть режимы" onClick={toggle}><X className="size-4" /></button>
    </ShadowPortal>}
  </>;
}
