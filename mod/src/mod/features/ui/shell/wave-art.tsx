import { useAppearance, palettes } from "./appearance";
import { useLayoutEffect, useRef } from "react";

// Перерисовка только при изменении размера или числа слушателей. Снимки плеера
// приходят несколько раз в секунду и не должны перезапускать отрисовку полотна.
export function WaveArt({ lines }: { lines: number }) {
  const { accent } = useAppearance();
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    function draw() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h || !ctx) return;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      ctx.scale(scale, scale);
      ctx.globalCompositeOperation = "lighter";
      const palette = accent === "mint" ? (lines > 1 ? ["#37f69b", "#b89aff", "#ffae6f"] : ["#37f69b", "#7ddd52"]) : palettes[accent].colors;
      palette.slice(0, Math.max(lines, 2)).forEach((color, k) => {
        const gradient = ctx.createLinearGradient(0, 0, w, 0);
        gradient.addColorStop(0, color + "00");
        gradient.addColorStop(0.43, color);
        gradient.addColorStop(0.65, color);
        gradient.addColorStop(1, color + "00");
        ctx.strokeStyle = gradient;
        ctx.lineWidth = 0.85;
        for (let j = 0; j < 68; j++) {
          const v = j / 67 - 0.5;
          ctx.beginPath();
          for (let x = 0; x <= w; x += 2) {
            const t = x / w - 0.5;
            const y = 0.48 + 0.78 * Math.exp(-10*t*t) * (
              0.265 * Math.sin(t*10 + 2*k + v*1.65 + 0.4) +
              0.27 * v * Math.cos(t*7 + k*1.4) + 0.14 * Math.sin(t*5 + v*3.5 + k*1.5)
            ) + 0.04 * Math.cos(17*t + k);
            ctx.lineTo(x, h*y);
          }
          ctx.globalAlpha = 0.35 + Math.abs(v)*0.48;
          ctx.stroke();
        }
      });
    }
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [lines, accent]);
  return <canvas aria-hidden ref={ref} className="block h-[42%] min-h-0 w-full shrink" />;
}
