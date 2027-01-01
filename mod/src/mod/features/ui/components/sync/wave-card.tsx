import { useState } from "react";
import { Undo2, Waves } from "lucide-react";

import { Button } from "@ui/components/ui/button";
import { Card } from "@ui/components/ui/setting-row";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@ui/components/ui/select";
import { canStartWave, command, locked, isPlainWave, parseStation, type RoomSnapshot } from "~/mod/features/yandex-sync";

export function waveLabel(room: RoomSnapshot) {
  if (!room.station) return "Волна для всех";
  if (room.station_unfed) return "Ведущий вышел";
  if (room.feeding) return "Вы ведёте волну";
  const leader = room.listeners.find((l) => l.feeds)?.name || parseStation(room.station)?.by;
  return leader ? `Ведёт ${leader}` : "Волна комнаты";
}

/** Кому можно передать волну: всем в комнате, кроме того, кто её уже ведёт, и тех, у кого нет Плюса. */
function HandOver({ room }: { room: RoomSnapshot }) {
  const [key, setKey] = useState(0);
  const candidates = room.listeners.filter((l) => !l.feeds && l.plus !== false && (room.admin || !l.you));
  if (!candidates.length) return null;
  return (
    <Select
      key={key}
      onValueChange={(peer) => {
        command({ c: "hand_wave", to: Number(peer) });
        // Выбор — действие, а не значение: поле снова пустое.
        setKey((k) => k + 1);
      }}
    >
      <SelectTrigger className="mt-2 w-full" aria-label="Передать волну участнику">
        <SelectValue placeholder="Передать волну…" />
      </SelectTrigger>
      <SelectContent>
        {candidates.map((l) => (
          <SelectItem key={l.peer} value={String(l.peer)}>
            {l.you ? `${l.name} (вы)` : l.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Какая волна у комнаты, чья она, и что с ней можно сделать отсюда. */
export function WaveCard({ room }: { room: RoomSnapshot }) {
  const wave = parseStation(room.station);
  const canStart = canStartWave(room);

  if (!wave) {
    return (
      <Card>
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-surface-4 text-muted-foreground">
            <Waves className="size-5" />
          </span>
          <div className="min-w-0">
            <h3 className="text-strong text-[15px] font-bold">Волна для всех</h3>
            <p className="text-muted-foreground mt-0.5 text-[13px] leading-snug">
              {locked(room) ? "Волну может включить ведущий." : canStart
                ? "Треки подбираются для вашего аккаунта и играют у всех. Пресеты волны в приложении тоже работают."
                : "Волну включает участник с Плюсом. Вы услышите треки, доступные вашему аккаунту."}
            </p>
          </div>
        </div>
        {canStart && (
          <Button variant="secondary" className="mt-3 w-full" onClick={() => command({ c: "wave" })}>
            <Waves /> Включить «Мою волну»
          </Button>
        )}
      </Card>
    );
  }

  const me = room.listeners.find((l) => l.you)?.social;
  const pickers = room.listeners.filter((l) => l.social?.mix);
  const mixing = pickers.length >= 2 && pickers.some((l) => l.feeds);
  const title = wave.name ?? "Моя волна";
  // Пресет («R'n'B», «Асия»): тот, кто ведёт волну, может вернуться к обычной.
  const preset = !isPlainWave(wave);

  return (
    <Card tone="brand">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand">
          <Waves className="size-5" />
        </span>
        <div className="min-w-0">
          <div className="text-strong truncate text-[15px] font-bold">{title}</div>
          {wave.description && wave.description !== title &&
            <div className="text-muted-foreground truncate text-[13px]">{wave.description}</div>}
          <div className="text-brand mt-1 truncate text-xs font-medium">{waveLabel(room)}</div>
        </div>
      </div>

      {me && !room.station_unfed && (
        <div className="mt-3 border-t border-surface-5 pt-3">
          <div className="text-sm font-bold">Волна по очереди · {pickers.length}</div>
          <p className="mt-1 text-xs leading-snug text-muted-foreground">
            {mixing
              ? "После уже добавленных треков каждый подбирает по одному."
              : "Нужны ведущий и хотя бы ещё один участник с Плюсом. Треки подбираются с ваших аккаунтов."}
          </p>
          {pickers.length > 0 && <p className="mt-1 break-words text-xs">{pickers.map((l) => l.you ? "Вы" : l.name || "Слушатель").join(" · ")}</p>}
          {(canStart || me.mix) && <Button variant="secondary" className="mt-2 w-full" aria-pressed={me.mix}
            onClick={() => command({ c: "join_mix", join: !me.mix })}>
            {me.mix ? "Выйти из чередования" : "Участвовать в подборе"}
          </Button>}
        </div>
      )}

      {locked(room) ? <p className="mt-3 text-xs">Плеером управляет ведущий.</p> : room.station_unfed ? (
        <>
          <p className="text-foreground mt-3 text-[13px] leading-snug">
            Включивший волну вышел. Очередь доиграет, новых треков не будет.
          </p>
          {canStart ? (
            <Button className="mt-2 w-full" onClick={() => command({ c: "wave", seeds: wave.seeds })}>
              Продолжить со своего аккаунта
            </Button>
          ) : (
            <p className="text-muted-foreground mt-2 text-[13px] leading-snug">Продолжить её может участник с Плюсом.</p>
          )}
        </>
      ) : room.feeding ? (
        <>
          {preset && (
            <Button className="mt-3 w-full" onClick={() => command({ c: "wave" })}>
              <Undo2 /> Вернуться к «Моей волне»
            </Button>
          )}
          <Button variant="secondary" className={preset ? "mt-2 w-full" : "mt-3 w-full"} onClick={() => command({ c: "stop_wave" })}>
            Выключить волну
          </Button>
          <HandOver room={room} />
        </>
      ) : room.admin ? (
        <>
          <p className="text-muted-foreground mt-3 text-[13px] leading-snug">
            Как админ вы можете выключить волну или передать её другому участнику.
          </p>
          <Button variant="secondary" className="mt-2 w-full" onClick={() => command({ c: "stop_wave" })}>
            Выключить волну
          </Button>
          <HandOver room={room} />
        </>
      ) : (
        <p className="text-muted-foreground mt-3 text-[13px] leading-snug">
          Режим и очередь меняют ведущий волны и админ. Пауза, перемотка и пропуск общие.
        </p>
      )}
    </Card>
  );
}
