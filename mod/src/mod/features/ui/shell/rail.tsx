import { Settings } from "lucide-react";

import { cn } from "@ui/lib/utils";
import { openSettings, useShell } from "./shell-state";

/** Настройки мода внизу сайдбара, над профилем. */
export function RailSettingsButton() {
  const shell = useShell();
  return (
    <div className="border-t border-surface-4 pt-2">
      <button
        type="button"
        title="Настройки мода"
        aria-label="Настройки мода"
        aria-haspopup="dialog"
        aria-expanded={shell.settings !== null}
        onClick={() => openSettings()}
        className={cn(
          "flex size-12 cursor-pointer items-center justify-center rounded-lg transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-brand-soft",
          shell.settings !== null ? "bg-brand-soft text-brand" : "text-muted-foreground hover:bg-surface-4 hover:text-strong",
        )}
      >
        <Settings className="size-6" aria-hidden />
      </button>
    </div>
  );
}
