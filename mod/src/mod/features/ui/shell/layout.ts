export const modes = {
  auto: "Авто",
  show: "Показывать",
  hide: "Скрывать",
  remember: "Запоминать мой выбор",
};
export type Mode = keyof typeof modes;

export function panelLayout(viewport: number, wide: boolean, custom?: number) {
  const drawer = viewport < 960;
  const max = Math.min(640, drawer ? viewport : viewport - 600);
  const min = Math.min(320, max);
  const preset = wide ? Math.max(370, Math.min(560, viewport * .38)) : Math.max(346, Math.min(450, viewport * .31));
  const width = Math.max(min, Math.min(max, Math.round(custom ?? preset)));
  return { drawer, min, max, width };
}

export function wheelOpen(mode: Mode, saved: boolean, together: boolean, narrow: boolean, manual?: boolean) {
  if (manual !== undefined) return manual;
  if (mode === "remember") return saved;
  if (mode === "auto") return !together && !narrow;
  return mode === "show";
}
