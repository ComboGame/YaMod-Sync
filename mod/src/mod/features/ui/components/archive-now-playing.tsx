import { useEffect, useState } from "react";
import { Headphones, RadioTower } from "lucide-react";
import type { ArchiveAudio } from "../../uncensored-audio/catalog";
import { observeLocalArchive } from "../../yandex-sync/sonata";
import { ShadowPortal } from "@ui/lib/shadow";
import { cn } from "@ui/lib/utils";
import { useRoute } from "@ui/shell/route";

const LABEL: Record<ArchiveAudio["kind"], string> = {
  fckcensor: "Играет из FckCensorData",
  rkn: "Заблокирован РКН · играет из архива",
  manual: "Играет ручная замена",
  artist: "Играет из архива исполнителя",
  volna: "Играет из архива Volna Uncensored",
};

export function ArchiveNowPlaying() {
  const { section } = useRoute();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [kind, setKind] = useState<ArchiveAudio["kind"]>();

  useEffect(() => {
    if (section !== "wave") return;
    const slot = document.createElement("div");
    slot.id = "ymsync-archive-now-playing";
    slot.style.maxWidth = "100%";
    const update = () => {
      const meta = document.querySelector('[class*="VibePage_meta__"]');
      if (meta && slot.parentElement !== meta) meta.appendChild(slot);
      setKind(observeLocalArchive()?.kind);
    };
    update();
    setHost(slot);
    const timer = window.setInterval(update, 350);
    return () => {
      window.clearInterval(timer);
      slot.remove();
    };
  }, [section]);

  if (section !== "wave" || !host) return null;
  const Icon = kind === "rkn" ? RadioTower : Headphones;
  return (
    <ShadowPortal host={host}>
      <div role="status" aria-live="polite">
        {kind && (
          <div className={cn(
            "mt-3 inline-flex max-w-full items-center gap-2 rounded-full border bg-surface-1 px-3 py-1.5 text-center text-xs font-semibold",
            kind === "rkn" ? "border-amber-400/40 text-amber-200" : "border-brand/40 text-brand",
          )}>
            <Icon className="size-3.5 shrink-0" aria-hidden />
            <span>{LABEL[kind]}</span>
          </div>
        )}
      </div>
    </ShadowPortal>
  );
}
