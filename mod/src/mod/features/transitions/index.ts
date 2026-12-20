import { getSyncState, subscribe } from "../yandex-sync/controller";
import { analyzeSource, type RawSource, type TrackAnalysis, type TransitionSource } from "./analysis-source";
import { planAutomixTransition, type AutomixPlan } from "./automix";
import {
  AUTOMIX_KEY, CROSSFADE_KEY, GAPLESS_KEY, SECONDS_KEY,
  crossfadeLength, isContinuousPair, secondsSetting, transitionCurves, type TrackMeta,
} from "./model";

type Entity = {
  isAvailable?: boolean;
  data: { type?: string; meta: TrackMeta };
  mediaSourceData?: TransitionSource & { src?: string };
};
type Pair = { entity: Entity; lastChangeMethod?: string; context: { data?: { type?: string; meta?: { id?: string } } } };
type Slot = {
  currentAudioElement: { value: HTMLAudioElement };
  state: { status: { value: string } };
  preloadSrc(request: { entity: Entity; bufferGoal: number }): Promise<void>;
  play(request: { entity: Entity; positionSec?: number }): Promise<void>;
};
type Player = {
  currentMediaPlayer: Slot;
  firstMediaPlayer: Slot;
  secondMediaPlayer: Slot;
  crossOutMediaPlayer: Slot | null;
  crossInMediaPlayer: Slot | null;
  currentAudioElement: { value: HTMLAudioElement };
  currentContextEntityPair: Pair | null;
  nextContextEntityPair: Pair | null;
  isCrossfadeForceDisabled: boolean;
  isCrossing: { value: boolean };
  ticker: { clearInterval(): void; setInterval(callback: () => void, ms: number): void };
  swapCurrentMediaPlayer(): void;
  stopCrossing(restore?: boolean): void;
};
type Change = { prevContextEntityPair?: Pair; currentContextEntityPair: Pair };
type Graph = { context: AudioContext; gain: AudioParam; bass: AudioParam };
type Prepared = {
  player: Player;
  current: Pair;
  next: Pair;
  alternative: Slot;
  gapless: boolean;
  ready: boolean;
  loading: boolean;
  retries: number;
  requested: boolean;
  fade?: { seconds: number; mix: AutomixPlan | null };
  forward(): void;
};

const graphs = new WeakMap<HTMLAudioElement, Graph>();
const sources = new WeakMap<Entity, { source: TransitionSource; raw: RawSource }>();
const analyses = new WeakMap<Entity, TrackAnalysis | undefined>();
const pendingAnalyses = new Map<Entity, AbortController>();
const active = new WeakMap<Player, () => void>();
const { outgoing: fadeOut, incoming: fadeIn } = transitionCurves();
const settings = { crossfade: false, automix: false, gapless: true, seconds: 5 };
let prepared: Prepared | undefined;
let lastArm: { player: Player; current: Pair; next: Pair | null; forward(): void } | undefined;
let activePlayer: Player | undefined;

const local = () => getSyncState().session === "stopped";
const overlapEnabled = () => settings.crossfade || settings.automix;

function isMusic(pair: Pair): boolean {
  const { type, meta } = pair.entity.data;
  return (type === "music" || type === "vibeTrack") && meta?.id != null &&
    (meta.type == null || meta.type === "music" || meta.type === "track");
}

function preview(source: TransitionSource | undefined): boolean {
  return source?.data?.preview === true || source?.data?.isPreview === true ||
    source?.data?.quality === "preview" || source?.data?.quality === "smart_preview";
}

function canPrepare(player: Player, current: Pair, next: Pair): boolean {
  return local() && !player.isCrossfadeForceDisabled && (overlapEnabled() || settings.gapless) &&
    isMusic(current) && isMusic(next) && current.entity !== next.entity && current.entity.data.meta.id !== next.entity.data.meta.id;
}

function standby(player: Player) {
  return player.currentMediaPlayer === player.firstMediaPlayer ? player.secondMediaPlayer : player.firstMediaPlayer;
}

function pauseStandby(player: Player) {
  if (player.isCrossing.value) return;
  const audio = standby(player).currentAudioElement.value;
  const graph = graphs.get(audio);
  if (graph) {
    const now = graph.context.currentTime;
    graph.gain.cancelScheduledValues(now);
    graph.gain.setValueAtTime(0, now);
  }
  if (!audio.paused) audio.pause();
}

function prepareNext(candidate: Prepared) {
  const { player, alternative, next } = candidate;
  candidate.loading = true;
  pauseStandby(player);
  void alternative.preloadSrc({ entity: next.entity, bufferGoal: 6 }).then(() => {
    if (prepared !== candidate || player.currentMediaPlayer === alternative || player.isCrossing.value) return;
    pauseStandby(player);
    const source = next.entity.mediaSourceData;
    const audio = alternative.currentAudioElement.value;
    if (source?.data?.transport === "raw" && source.src && audio.getAttribute("src") !== source.src) {
      // The idle element stays silent even if replacing an ended source wakes it.
      audio.autoplay = false;
      audio.preload = "auto";
      audio.addEventListener("playing", () => {
        if (player.currentMediaPlayer !== alternative && player.crossOutMediaPlayer !== alternative) audio.pause();
      }, { once: true });
      audio.src = source.src;
    }
    candidate.ready = true;
  }).catch(() => {
    if (prepared === candidate && candidate.retries++ === 0) {
      setTimeout(() => { candidate.loading = false; }, 1000);
    }
  });
}

function analyze(entity: Entity) {
  if (!settings.automix || !local() || !prepared || prepared.gapless ||
      (entity !== prepared.current.entity && entity !== prepared.next.entity) ||
      analyses.has(entity) || pendingAnalyses.has(entity)) return;
  const value = sources.get(entity);
  const duration = entity.data.meta.durationMs;
  if (!value || duration == null || duration < 12000 || duration > 900000) return;
  const abort = new AbortController();
  pendingAnalyses.set(entity, abort);
  void analyzeSource(value.source, value.raw, abort.signal).then((result) => {
    if (!abort.signal.aborted) analyses.set(entity, result);
  }).catch(() => {
    if (!abort.signal.aborted) analyses.set(entity, undefined);
  }).finally(() => {
    if (pendingAnalyses.get(entity) === abort) pendingAnalyses.delete(entity);
  });
}

function retainAnalyses(current?: Entity, next?: Entity) {
  for (const [entity, abort] of pendingAnalyses) {
    if (settings.automix && local() && (entity === current || entity === next)) continue;
    abort.abort();
    pendingAnalyses.delete(entity);
  }
}

function overlap(candidate: Prepared, audio: HTMLAudioElement) {
  const nextDuration = (candidate.next.entity.data.meta.durationMs ?? 0) / 1000;
  if (!(nextDuration > 0) || preview(candidate.current.entity.mediaSourceData) ||
      preview(candidate.next.entity.mediaSourceData) || !candidate.ready || audio.playbackRate !== 1) return;
  const length = crossfadeLength(settings.seconds, audio.duration, nextDuration);
  if (length < 0.25) return;
  const out = analyses.get(candidate.current.entity);
  const incoming = analyses.get(candidate.next.entity);
  const mix = settings.automix && out && incoming && Math.abs(out.duration - audio.duration) < 1.5
    ? planAutomixTransition(out.outro, incoming.intro, {
      outgoingDurationSeconds: audio.duration,
      fadeSeconds: length,
      earliestOutgoingStartSeconds: audio.currentTime - 0.12,
    })
    : null;
  const start = mix?.outgoingStartSeconds ?? audio.duration - length;
  if (audio.currentTime + 0.02 < start || audio.currentTime > audio.duration - 0.20) return;
  if (!graphs.has(audio) || !graphs.has(candidate.alternative.currentAudioElement.value)) return;
  candidate.fade = { seconds: mix?.durationSeconds ?? length, mix };
  candidate.requested = true;
  candidate.player.ticker.clearInterval();
  candidate.forward();
}

function arm(player: Player, current: Pair, next: Pair | null, forward: () => void) {
  // Sonata обновляет nextEntity синхронно, а play() ждёт beforeEntityPlayingProcessStart.
  // До play(B) сохраняем подготовленную пару A → B, даже если очередь уже показывает B → C.
  if (player.currentContextEntityPair?.entity !== current.entity) return;
  player.ticker.clearInterval();
  lastArm = { player, current, next, forward };
  if (!next || !canPrepare(player, current, next)) {
    prepared = undefined;
    retainAnalyses();
    pauseStandby(player);
    return;
  }
  const gapless = settings.gapless && current.entity.data.type !== "vibeTrack" &&
    next.entity.data.type !== "vibeTrack" && isContinuousPair(current.entity.data.meta, next.entity.data.meta);
  if (!gapless && !overlapEnabled()) {
    prepared = undefined;
    retainAnalyses();
    return;
  }
  const alternative = standby(player);
  const existing = prepared;
  const candidate = existing?.player === player && existing.current.entity === current.entity &&
    existing.next.entity === next.entity && existing.alternative === alternative && existing.gapless === gapless
    ? existing : { player, current, next, alternative, gapless, ready: false, loading: false, retries: 0, requested: false, forward };
  prepared = candidate;
  candidate.forward = forward;
  retainAnalyses(gapless ? undefined : current.entity, gapless ? undefined : next.entity);
  analyze(current.entity);
  analyze(next.entity);

  player.ticker.setInterval(() => {
    const audio = player.currentAudioElement.value;
    if (prepared !== candidate) return;
    if (!canPrepare(player, current, next) || player.currentContextEntityPair?.entity !== current.entity) {
      player.ticker.clearInterval();
      pauseStandby(player);
      return;
    }
    if (candidate.requested || player.isCrossing.value || player.currentMediaPlayer.state.status.value !== "playing" ||
        audio.paused || audio.ended || audio.seeking ||
        !Number.isFinite(audio.duration) || audio.readyState < 2) return;
    const remaining = audio.duration - audio.currentTime;
    if (!candidate.loading && (overlapEnabled() || remaining < 25)) {
      prepareNext(candidate);
    }
    if (!candidate.gapless) overlap(candidate, audio);
    // Дать Sonata время на смену очереди до события ended. Старый слот доигрывает хвост.
    else if (candidate.ready && remaining > 0 && remaining <= 0.025 &&
      !preview(current.entity.mediaSourceData) && !preview(next.entity.mediaSourceData)) {
      candidate.requested = true;
      player.ticker.clearInterval();
      candidate.forward();
    }
  }, gapless ? 10 : 40);
}

function reset(graph: Graph) {
  const now = graph.context.currentTime;
  graph.gain.cancelScheduledValues(now);
  graph.gain.setValueAtTime(1, now);
  graph.bass.cancelScheduledValues(now);
  graph.bass.setValueAtTime(0, now);
}

function start(player: Player, change: Change, automatic: boolean): Promise<void> | undefined {
  const candidate = prepared;
  const skip = change.currentContextEntityPair.lastChangeMethod === "moveForward";
  if ((!automatic && !skip) || !candidate || !candidate.ready || candidate.player !== player || !local() ||
      player.isCrossing.value || change.prevContextEntityPair?.entity !== candidate.current.entity ||
      change.currentContextEntityPair.entity !== candidate.next.entity) return;
  const oldSlot = player.currentMediaPlayer;
  const oldAudio = oldSlot.currentAudioElement.value;
  if (oldSlot === candidate.alternative || preview(candidate.current.entity.mediaSourceData) ||
      preview(candidate.next.entity.mediaSourceData)) return;
  if (candidate.gapless && automatic) {
    player.stopCrossing();
    player.swapCurrentMediaPlayer();
    resetSlot(player.currentMediaPlayer);
    return player.currentMediaPlayer.play({ entity: candidate.next.entity });
  }
  const fade = skip && overlapEnabled()
    ? { seconds: Math.min(settings.seconds, 1.5, (candidate.next.entity.data.meta.durationMs ?? 0) / 2000), mix: null }
    : candidate.fade;
  const newAudio = candidate.alternative.currentAudioElement.value;
  const outGraph = graphs.get(oldAudio);
  const inGraph = graphs.get(newAudio);
  if ((!skip && !candidate.requested) || !fade || !outGraph || !inGraph || oldAudio.ended || oldAudio.paused) return;

  player.crossOutMediaPlayer = oldSlot;
  player.crossInMediaPlayer = candidate.alternative;
  player.swapCurrentMediaPlayer();
  player.isCrossing.value = true;
  activePlayer = player;
  reset(outGraph);
  reset(inGraph);
  inGraph.gain.setValueAtTime(0, inGraph.context.currentTime);
  const previousRate = newAudio.playbackRate;
  let appliedRate: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function finish() { if (active.get(player) === cleanup) player.stopCrossing(); }
  function playing() {
    if (!local()) return finish();
    const remaining = oldAudio.ended ? 0 : (oldAudio.duration - oldAudio.currentTime) / oldAudio.playbackRate;
    const seconds = Math.min(fade!.seconds, remaining);
    if (!Number.isFinite(seconds) || seconds < 0.09) return finish();
    const outAt = outGraph!.context.currentTime + 0.002;
    const inAt = inGraph!.context.currentTime + 0.002;
    if (fade!.mix) {
      appliedRate = fade!.mix.incomingPlaybackRate;
      newAudio.playbackRate = appliedRate;
      outGraph!.bass.setValueAtTime(0, outAt);
      outGraph!.bass.linearRampToValueAtTime(-10, outAt + Math.min(seconds / 2, 0.8));
    }
    outGraph!.gain.setValueCurveAtTime(fadeOut, outAt, seconds);
    inGraph!.gain.setValueCurveAtTime(fadeIn, inAt, seconds);
    timer = setTimeout(finish, seconds * 1000);
  }
  const cleanup = () => {
    if (activePlayer === player) activePlayer = undefined;
    clearTimeout(timer);
    newAudio.removeEventListener("playing", playing);
    oldAudio.removeEventListener("ended", finish);
    newAudio.removeEventListener("waiting", finish);
    reset(inGraph);
    // Leave the outgoing element silent until its asynchronous stop completes.
    const time = outGraph.context.currentTime;
    outGraph.gain.cancelScheduledValues(time);
    outGraph.gain.setValueAtTime(0, time);
    if (appliedRate !== undefined && newAudio.playbackRate === appliedRate) newAudio.playbackRate = previousRate;
  };
  active.set(player, cleanup);
  newAudio.addEventListener("playing", playing, { once: true });
  oldAudio.addEventListener("ended", finish, { once: true });
  return player.currentMediaPlayer.play({
    entity: candidate.next.entity, positionSec: fade.mix?.incomingStartSeconds,
  }).then(() => {
    if (active.get(player) === cleanup && timer) newAudio.addEventListener("waiting", finish, { once: true });
  }).catch((error: unknown) => {
    finish();
    throw error;
  });
}

function resetSlot(slot: Slot) {
  const graph = graphs.get(slot.currentAudioElement.value);
  if (graph) reset(graph);
}

export const transitions = {
  arm,
  start,
  release(player: Player) {
    const cleanup = active.get(player);
    active.delete(player);
    cleanup?.();
  },
  resetSlot,
  pauseStandby,
  observeSource(entity: Entity, source: TransitionSource, raw: RawSource) {
    sources.set(entity, { source, raw });
    analyze(entity);
  },
  attachGraph(audio: HTMLAudioElement, context: AudioContext, gain: GainNode) {
    // Штатные эффекты Sonata меняют gain при переключении очереди.
    const level = context.createGain();
    const bass = context.createBiquadFilter();
    bass.type = "lowshelf";
    bass.frequency.value = 180;
    gain.connect(level);
    level.connect(bass);
    graphs.set(audio, { context, gain: level.gain, bass: bass.gain });
    return bass;
  },
};

function refresh() {
  if (activePlayer && (!local() || !overlapEnabled())) activePlayer.stopCrossing();
  if (lastArm) arm(lastArm.player, lastArm.current, lastArm.next, lastArm.forward);
}

window.__ymsyncTransitions = transitions;
const updates = {
  [CROSSFADE_KEY]: (value: unknown) => { settings.crossfade = value === true; },
  [AUTOMIX_KEY]: (value: unknown) => { settings.automix = value === true; },
  [GAPLESS_KEY]: (value: unknown) => { settings.gapless = value !== false; },
  [SECONDS_KEY]: (value: unknown) => { settings.seconds = secondsSetting(value); },
};
const changed = new Set<string>();
window.yandexMusicMod.onStorageChanged((key, value) => {
  const update = updates[key as keyof typeof updates];
  if (!Object.hasOwn(updates, key) || !update) return;
  changed.add(key);
  update(value);
  refresh();
});
for (const [key, update] of Object.entries(updates)) {
  void window.yandexMusicMod.getStorageValue(key).then((value) => {
    if (changed.has(key)) return;
    update(value);
    refresh();
  }).catch(() => {});
}
let wasLocal = local();
subscribe(() => {
  const isLocal = local();
  if (isLocal === wasLocal) return;
  wasLocal = isLocal;
  refresh();
});
