import { analyzeAutomixFragment, type AutomixAnalysis } from "./automix";

type DownloadInfo = { urls?: string[]; transport?: string; quality?: string; preview?: boolean; isPreview?: boolean };
export type TransitionSource = { type?: string; data?: DownloadInfo };
export type RawSource = (quality: string) => Promise<{ downloadInfo?: DownloadInfo }>;
export type TrackAnalysis = { intro: AutomixAnalysis | null; outro: AutomixAnalysis | null; duration: number };

const MAX_BYTES = 16 * 1024 * 1024;
const SAMPLE_RATE = 11025;
const ANALYSIS_SECONDS = 24;

export async function analyzeSource(
  source: TransitionSource, raw: RawSource, signal: AbortSignal,
): Promise<TrackAnalysis | undefined> {
  const data = source.data;
  if (source.type !== "downloadInfoSource" || !data?.quality || data.preview || data.isPreview ||
      data.quality === "preview" || data.quality === "smart_preview") return;
  const rawData = data.transport === "raw" ? data : (await raw(data.quality)).downloadInfo;
  if (signal.aborted || rawData?.transport !== "raw" || !rawData.urls?.[0]) return;

  const url = new URL(rawData.urls[0]);
  if (url.protocol !== "https:" || url.username || url.password) return;
  const response = await fetch(url.href, {
    credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > MAX_BYTES) {
    void response.body?.cancel().catch(() => {});
    return;
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BYTES) return;
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  if (signal.aborted) return;
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const audio = await context.decodeAudioData(bytes.buffer);
  if (signal.aborted) return;

  const count = Math.min(audio.length, ANALYSIS_SECONDS * audio.sampleRate);
  function mono(start: number) {
    const result = new Float32Array(count);
    const channels = Math.min(2, audio.numberOfChannels);
    for (let channel = 0; channel < channels; channel++) {
      const samples = audio.getChannelData(channel).subarray(start, start + count);
      for (let i = 0; i < samples.length; i++) result[i] = result[i]! + samples[i]! / channels;
    }
    return result;
  }
  const end = audio.length - count;
  return {
    intro: analyzeAutomixFragment(mono(0), audio.sampleRate, 0),
    outro: analyzeAutomixFragment(mono(end), audio.sampleRate, end / audio.sampleRate),
    duration: audio.duration,
  };
}
