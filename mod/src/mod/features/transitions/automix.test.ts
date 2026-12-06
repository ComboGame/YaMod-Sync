import { expect, test } from "bun:test";
import { analyzeAutomixFragment, planAutomixTransition } from "./automix";

const sampleRate = 8_000;

function pulseTrain(seconds: number, onsets: number[]) {
  const samples = new Float32Array(seconds * sampleRate);
  for (const onset of onsets) {
    const first = Math.round(onset * sampleRate);
    for (let i = 0; i < 80 && first + i < samples.length; i++) {
      samples[first + i] = Math.sin(i * 0.1) * Math.exp(-i / 35);
    }
  }
  return samples;
}

function clicks(seconds: number, bpm: number, firstBeat = 0.13) {
  const onsets: number[] = [];
  for (let onset = firstBeat; onset < seconds; onset += 60 / bpm) {
    onsets.push(onset);
  }
  return pulseTrain(seconds, onsets);
}

test("recognizes the beat interval and phase in absolute track time", () => {
  const analysis = analyzeAutomixFragment(clicks(12, 125), sampleRate, 186);
  expect(analysis).not.toBeNull();
  expect(analysis!.bpm).toBeCloseTo(125, 0);
  expect(analysis!.beats[0]).toBeCloseTo(186.13, 1);
  expect(analysis!.beats[20]).toBeCloseTo(195.73, 1);
});

test("recognizes fast beats instead of reporting their half-time alias", () => {
  const analysis = analyzeAutomixFragment(clicks(12, 180), sampleRate, 0);

  expect(analysis).not.toBeNull();
  expect(analysis!.bpm).toBeCloseTo(180, 0);
});

test("falls back when two equally strong hits compete around each beat", () => {
  const onsets = [0.2];
  for (let beat = 0.7; beat < 11.8; beat += 0.5) {
    onsets.push(beat - 0.035, beat + 0.04);
  }
  const analysis = analyzeAutomixFragment(pulseTrain(12, onsets), sampleRate, 0);

  expect(analysis).toBeNull();
});

test("returns uncertainty for silence, sustained tone and irregular transients", () => {
  const silence = new Float32Array(8 * sampleRate);
  const tone = Float32Array.from(silence, (_, i) => 0.7 * Math.sin(i * 440 * 2 * Math.PI / sampleRate));
  const irregular = pulseTrain(12, [0.2, 0.51, 1.77, 2.98, 3.2, 4.94, 6.03, 7.72, 8.9, 9.11, 10.77]);

  expect(analyzeAutomixFragment(silence, sampleRate, 0)).toBeNull();
  expect(analyzeAutomixFragment(tone, sampleRate, 0)).toBeNull();
  expect(analyzeAutomixFragment(irregular, sampleRate, 0)).toBeNull();
});

test("aligns two nearby tempos without missing the outgoing end", () => {
  const outgoing = analyzeAutomixFragment(clicks(12, 120), sampleRate, 88);
  const incoming = analyzeAutomixFragment(clicks(12, 125), sampleRate, 0);
  const plan = planAutomixTransition(outgoing, incoming, {
    outgoingDurationSeconds: 100,
    fadeSeconds: 6,
  });

  expect(plan).not.toBeNull();
  expect(plan!.outgoingStartSeconds).toBeCloseTo(94.13, 1);
  expect(plan!.incomingStartSeconds).toBeCloseTo(0.13, 1);
  expect(plan!.incomingPlaybackRate).toBeCloseTo(0.96, 2);
  expect(plan!.outgoingStartSeconds + plan!.durationSeconds).toBeCloseTo(100, 8);
  expect(0.48 / plan!.incomingPlaybackRate).toBeCloseTo(0.5, 2);
});

test("falls back for incompatible tempos or when the beat-aligned exit has passed", () => {
  const outgoing = analyzeAutomixFragment(clicks(14, 120), sampleRate, 86);
  const incompatible = analyzeAutomixFragment(clicks(14, 140), sampleRate, 0);
  const compatible = analyzeAutomixFragment(clicks(14, 120), sampleRate, 0);
  const options = { outgoingDurationSeconds: 100, fadeSeconds: 6 };

  expect(incompatible).not.toBeNull();
  expect(planAutomixTransition(outgoing, incompatible, options)).toBeNull();
  expect(planAutomixTransition(outgoing, compatible, { ...options, earliestOutgoingStartSeconds: 95 })).toBeNull();
  expect(planAutomixTransition(outgoing, null, options)).toBeNull();
});

test("keeps beat-aligned fades within the configured range", () => {
  const outgoing = analyzeAutomixFragment(clicks(16, 120), sampleRate, 84);
  const incoming = analyzeAutomixFragment(clicks(16, 120), sampleRate, 0);
  const shortest = planAutomixTransition(outgoing, incoming, { outgoingDurationSeconds: 100, fadeSeconds: 1 });
  const longest = planAutomixTransition(outgoing, incoming, { outgoingDurationSeconds: 100, fadeSeconds: 12 });

  expect(shortest!.durationSeconds).toBeGreaterThanOrEqual(1);
  expect(shortest!.durationSeconds).toBeLessThan(1.75);
  expect(longest!.durationSeconds).toBeLessThanOrEqual(12);
  expect(longest!.durationSeconds).toBeGreaterThan(11.25);
});

test("does not skip a several-second intro just to start on a beat", () => {
  const outgoing = analyzeAutomixFragment(clicks(16, 120), sampleRate, 84);
  const incoming = analyzeAutomixFragment(clicks(16, 120, 3.13), sampleRate, 0);

  expect(incoming).not.toBeNull();
  expect(planAutomixTransition(outgoing, incoming, { outgoingDurationSeconds: 100, fadeSeconds: 6 })).toBeNull();
});

test("can move the entry to a quieter nearby beat when the first beat starts a loud section", () => {
  const outgoing = analyzeAutomixFragment(clicks(12, 150), sampleRate, 88);
  const intro = clicks(12, 150);
  for (let index = 0.14 * sampleRate; index < 0.52 * sampleRate; index++) {
    intro[index] = intro[index]! + 0.9 * Math.sin(index * 2 * Math.PI * 200 / sampleRate);
  }
  const incoming = analyzeAutomixFragment(intro, sampleRate, 0);
  const plan = planAutomixTransition(outgoing, incoming, { outgoingDurationSeconds: 100, fadeSeconds: 6 });

  expect(plan).not.toBeNull();
  expect(plan!.incomingStartSeconds).toBeCloseTo(0.53, 1);
});
