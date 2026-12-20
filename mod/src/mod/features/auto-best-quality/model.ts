export const KEY = "audio/format";
export const formats = {
  aac: ["Среднее", "AAC · 256 кбит/с"],
  mp3: ["Высокое", "MP3 · 320 кбит/с"],
  flac: ["FLAC", "Без потерь · ≈ 1 000 кбит/с"],
  native: ["Как в Яндекс Музыке", "Настройки плеера"],
} as const;
export type Format = keyof typeof formats;

export function preference(value: unknown, legacy: unknown): Format {
  return typeof value === "string" && Object.hasOwn(formats, value)
    ? value as Format : legacy === false ? "native" : "flac";
}

type Item = { data?: { type?: string }; mediaSourceData?: { data?: object } };
const requests = new WeakMap<object, Format>();

// Ограничиваем только список кодеков, который уже поддерживает плеер.
// Превью, промо и решения сервиса о доступности остаются штатными.
export async function requestFormat<T>(
  mode: Format, items: Item[], available: string[], quality: string, load: (codecs: string[]) => Promise<T>,
): Promise<T> {
  if (mode === "native" || quality !== "lossless" || !items.length ||
      !items.every(item => ["music", "vibeTrack"].includes(item.data?.type ?? ""))) return load(available);
  const preferred = available.filter(codec => codec === mode || codec === mode + "-mp4");
  let result: T;
  try {
    result = await load(preferred.length ? preferred : available);
  } catch (error) {
    // У трека может не быть выбранного формата. Один повтор с обычным списком.
    const status = (error as { response?: { status?: number }; cause?: { statusCode?: number } } | null);
    if ([401, 403, 429].includes(status?.response?.status ?? status?.cause?.statusCode ?? 0)) throw error;
    if (!preferred.length || preferred.length === available.length) throw error;
    result = await load(available);
  }
  for (const item of items) {
    const data = item.mediaSourceData?.data;
    if (data) requests.set(data, mode);
  }
  return result;
}

export function cachedFor(data: object, mode: Format) {
  return (requests.get(data) ?? "native") === mode;
}

export function describeStream(data: { codec?: unknown; bitrate?: unknown; bitrateInKbps?: unknown } | undefined) {
  if (typeof data?.codec !== "string") return;
  const codec = data.codec.replace(/-mp4$/, "").toUpperCase();
  if (!["FLAC", "AAC", "HE-AAC", "MP3"].includes(codec)) return;
  const rate = Number(data.bitrateInKbps ?? data.bitrate);
  const kbps = rate > 10000 ? rate / 1000 : rate;
  return kbps >= 8 && kbps <= 10000 ? `${codec} · ${Math.round(kbps)} кбит/с` : codec;
}
