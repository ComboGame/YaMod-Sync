export interface AutomixAnalysis {
  bpm: number;
  beatSeconds: number;
  beats: number[];
  confidence: number;
  beatEnergies: number[];
  fragmentStartSeconds: number;
  fragmentEndSeconds: number;
}

export interface AutomixPlan {
  outgoingStartSeconds: number;
  incomingStartSeconds: number;
  durationSeconds: number;
  incomingPlaybackRate: number;
}

interface AutomixOptions {
  outgoingDurationSeconds: number;
  fadeSeconds: number;
  earliestOutgoingStartSeconds?: number;
}

interface Onset {
  frame: number;
  weight: number;
}

const MIN_CONFIDENCE = 0.68;
const MIN_ONSETS = 6;
const MIN_FADE_SECONDS = 1;
const MAX_FADE_SECONDS = 12;
const MAX_TEMPO_CHANGE = 0.06;

export function analyzeAutomixFragment(samples: Float32Array, sampleRate: number, offsetSeconds: number): AutomixAnalysis | null {
  if (!Number.isFinite(sampleRate) || sampleRate < 2_000 || sampleRate > 192_000 ||
      !Number.isFinite(offsetSeconds) || offsetSeconds < 0 || samples.length < 4 * sampleRate) {
    return null;
  }

  const hop = Math.round(sampleRate / 100);
  const hopSeconds = hop / sampleRate;
  const frameCount = Math.floor(Math.min(samples.length, sampleRate * 32) / hop);
  const energy = new Float32Array(frameCount);
  for (let frame = 0; frame < frameCount; frame++) {
    let squares = 0;
    const start = frame * hop;
    for (let index = start; index < start + hop; index++) {
      const sample = samples[index]!;
      squares += sample * sample;
    }
    if (!Number.isFinite(squares)) return null;
    energy[frame] = Math.sqrt(squares / hop);
  }

  const onsets = findOnsets(energy);
  if (onsets.length < MIN_ONSETS) return null;

  const periodicity = estimatePeriod(onsets, frameCount, hopSeconds);
  if (!periodicity) return null;

  const grid = fitBeatGrid(onsets, periodicity.period, hopSeconds);
  if (!grid) return null;

  const confidence = (periodicity.score + grid.coverage + grid.matchedWeight) / 3;
  if (confidence < MIN_CONFIDENCE) return null;

  const beatSeconds = grid.period * hopSeconds;
  const peakEnergy = energy.reduce((peak, frameEnergy) => Math.max(peak, frameEnergy), 0);
  const beats: number[] = [];
  const beatEnergies: number[] = [];
  for (let beat = grid.first; beat <= grid.last; beat++) {
    const frame = grid.phase + beat * grid.period;
    if (frame < 0 || frame >= frameCount) continue;

    const start = Math.min(frameCount - 1, Math.round(frame));
    const end = Math.min(frameCount, Math.max(start + 1, Math.round(frame + grid.period)));
    let sum = 0;
    for (let index = start; index < end; index++) sum += energy[index]!;

    beats.push(offsetSeconds + frame * hopSeconds);
    beatEnergies.push(sum / ((end - start) * peakEnergy));
  }

  return {
    bpm: 60 / beatSeconds,
    beatSeconds,
    beats,
    confidence,
    beatEnergies,
    fragmentStartSeconds: offsetSeconds,
    fragmentEndSeconds: offsetSeconds + frameCount * hopSeconds,
  };
}

function findOnsets(energy: Float32Array): Onset[] {
  const rise = new Float32Array(energy.length);
  let total = 0;
  let peak = 0;
  let previous = Math.log1p(30 * energy[0]!);
  for (let frame = 1; frame < energy.length; frame++) {
    const level = Math.log1p(30 * energy[frame]!);
    const increase = Math.max(0, level - previous);
    rise[frame] = increase;
    total += increase;
    peak = Math.max(peak, increase);
    previous = level;
  }

  const threshold = Math.max(0.035, peak * 0.13, 2.4 * total / rise.length);
  const onsets: Onset[] = [];
  for (let frame = 1; frame < rise.length; frame++) {
    const weight = rise[frame]!;
    if (weight < threshold) continue;

    const previousOnset = onsets.at(-1);
    if (previousOnset && frame - previousOnset.frame <= 5) {
      if (weight > previousOnset.weight) {
        previousOnset.frame = frame;
        previousOnset.weight = weight;
      }
    } else {
      onsets.push({ frame, weight });
    }
  }

  const sortedWeights = onsets.map(({ weight }) => weight).sort((a, b) => a - b);
  const reference = sortedWeights[Math.floor(0.8 * sortedWeights.length)] ?? 1;
  return onsets.map(({ frame, weight }) => ({ frame, weight: Math.min(weight / reference, 1) }));
}

function estimatePeriod(onsets: Onset[], frames: number, hopSeconds: number) {
  const envelope = new Float32Array(frames);
  for (const { frame, weight } of onsets) {
    for (let delta = -2; delta <= 2; delta++) {
      const index = frame + delta;
      if (index >= 0 && index < frames) envelope[index] = weight * (1 - 0.28 * Math.abs(delta));
    }
  }

  const shortestLag = Math.floor((60 / 180) / hopSeconds);
  const longestLag = Math.ceil(1 / hopSeconds);
  const scores = new Float32Array(longestLag + 2);
  let best = 0;
  for (let lag = shortestLag - 1; lag <= longestLag + 1; lag++) {
    let products = 0;
    let earlySquares = 0;
    let lateSquares = 0;
    for (let index = lag; index < frames; index++) {
      const earlier = envelope[index - lag]!;
      const later = envelope[index]!;
      products += earlier * later;
      earlySquares += earlier * earlier;
      lateSquares += later * later;
    }
    const score = products / Math.sqrt(earlySquares * lateSquares || 1);
    scores[lag] = score;
    if (lag >= shortestLag && lag <= longestLag) best = Math.max(best, score);
  }

  const threshold = Math.max(0.48, best * 0.87);
  for (let lag = shortestLag; lag <= longestLag; lag++) {
    const score = scores[lag]!;
    const left = scores[lag - 1]!;
    const right = scores[lag + 1]!;
    if (score < threshold || score < left || score < right) continue;

    // Prefer the first strong peak over its double and refine it below one frame.
    const curvature = left + right - 2 * score;
    return { period: lag + (curvature ? (left - right) / (2 * curvature) : 0), score };
  }
  return null;
}

function fitBeatGrid(onsets: Onset[], period: number, hopSeconds: number) {
  const tolerance = 0.045 / hopSeconds;
  let bestWeight = 0;
  let matches: { beat: number; onset: Onset; score: number }[] = [];
  for (const anchor of onsets) {
    const candidate: typeof matches = [];
    for (const onset of onsets) {
      const relative = onset.frame - anchor.frame;
      const beat = Math.round(relative / period);
      const error = Math.abs(relative - beat * period);
      if (error > tolerance) continue;

      const score = onset.weight * (1 - 0.3 * error / tolerance);
      const previous = candidate.at(-1);
      if (previous?.beat !== beat) {
        candidate.push({ beat, onset, score });
      } else if (score > previous.score) {
        previous.onset = onset;
        previous.score = score;
      }
    }
    const weight = candidate.reduce((total, match) => total + match.score, 0);
    if (weight > bestWeight) {
      bestWeight = weight;
      matches = candidate;
    }
  }
  if (matches.length < MIN_ONSETS) return null;

  // Fit the period to the measured onsets across the whole fragment to reduce drift.
  let beatSum = 0;
  let frameSum = 0;
  let beatSquares = 0;
  let products = 0;
  let weight = 0;
  for (const { beat, onset } of matches) {
    beatSum += beat;
    frameSum += onset.frame;
    beatSquares += beat * beat;
    products += beat * onset.frame;
    weight += onset.weight;
  }

  const weightShare = weight / onsets.reduce((total, onset) => total + onset.weight, 0);
  const first = matches[0]!.beat;
  const last = matches.at(-1)!.beat;
  const coverage = matches.length / (last - first + 1);
  if (weightShare < 0.58 || coverage < 0.7 || last - first < MIN_ONSETS - 1) return null;

  const refinedPeriod = (products - beatSum * frameSum / matches.length) / (beatSquares - beatSum * beatSum / matches.length);
  const phase = (frameSum - refinedPeriod * beatSum) / matches.length;
  return { period: refinedPeriod, phase, first, last, coverage, matchedWeight: weightShare };
}

export function planAutomixTransition(outgoing: AutomixAnalysis | null, incoming: AutomixAnalysis | null, options: AutomixOptions): AutomixPlan | null {
  if (!outgoing || !incoming || !(outgoing.confidence >= MIN_CONFIDENCE) || !(incoming.confidence >= MIN_CONFIDENCE)) return null;
  const { outgoingDurationSeconds, fadeSeconds, earliestOutgoingStartSeconds = 0 } = options;
  if (!Number.isFinite(outgoingDurationSeconds) || !Number.isFinite(fadeSeconds) ||
      !Number.isFinite(earliestOutgoingStartSeconds) || fadeSeconds < MIN_FADE_SECONDS || fadeSeconds > MAX_FADE_SECONDS) {
    return null;
  }

  const incomingPlaybackRate = incoming.beatSeconds / outgoing.beatSeconds;
  if (!Number.isFinite(incomingPlaybackRate) || incomingPlaybackRate < 1 - MAX_TEMPO_CHANGE || incomingPlaybackRate > 1 + MAX_TEMPO_CHANGE) {
    return null;
  }

  const exitTarget = outgoingDurationSeconds - fadeSeconds;
  const exitWindow = Math.min(1, Math.max(0.75, outgoing.beatSeconds));
  const entryLimit = Math.min(1.25, 2 * incoming.beatSeconds);
  let result: AutomixPlan | null = null;
  let bestScore = Infinity;
  for (const [outgoingIndex, outgoingStartSeconds] of outgoing.beats.entries()) {
    const exitDifference = Math.abs(outgoingStartSeconds - exitTarget);
    const durationSeconds = outgoingDurationSeconds - outgoingStartSeconds;
    if (outgoingStartSeconds < earliestOutgoingStartSeconds || exitDifference > exitWindow ||
        durationSeconds < MIN_FADE_SECONDS || durationSeconds > MAX_FADE_SECONDS) continue;

    for (const [incomingIndex, incomingStartSeconds] of incoming.beats.entries()) {
      if (incomingStartSeconds > entryLimit) break;
      if (incomingStartSeconds + durationSeconds * incomingPlaybackRate > incoming.fragmentEndSeconds) continue;

      const score = exitDifference + 0.36 * incomingStartSeconds +
        0.25 * outgoing.beatEnergies[outgoingIndex]! + 0.25 * incoming.beatEnergies[incomingIndex]!;
      if (score >= bestScore) continue;

      bestScore = score;
      result = { outgoingStartSeconds, incomingStartSeconds, durationSeconds, incomingPlaybackRate };
    }
  }

  return result;
}
