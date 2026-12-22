import type { Track } from '../types';
import { useLibrary } from '../store/library';
import { usePlayer } from '../store/player';

export type PlaybackMode = 'full' | 'skip-silence' | 'hook';

export interface SilenceRegion {
  start: number;
  end: number;
}

export interface HookEstimate {
  start: number;
  end: number;
  /** 0..1 heuristic confidence; deliberately conservative. */
  confidence: number;
}

export interface TrackAnalysis {
  trackId: string;
  duration: number;
  silences: SilenceRegion[];
  hook: HookEstimate | null;
  analysedAt: number;
  /** Why a mode has no boundary (e.g. file too large / too short). */
  note?: string;
}

export const PLAYBACK_MODE_ORDER: PlaybackMode[] = ['full', 'skip-silence', 'hook'];

export const PLAYBACK_MODE_INFO: Record<PlaybackMode, { label: string; short: string; description: string }> = {
  full: {
    label: 'Full track',
    short: 'Full',
    description: 'Play the whole song from start to finish.',
  },
  'skip-silence': {
    label: 'Skip silence',
    short: 'Skip silence',
    description: 'Jump over long silent gaps detected locally in this file.',
  },
  hook: {
    label: 'Start at the hook',
    short: 'Hook (experimental)',
    description:
      'Start at an estimated high-energy section. Estimated on-device, experimental, and only used when confident.',
  },
};

const STORAGE_KEY = 'vispr-track-analysis-v1';
const FRAME_SEC = 0.05;
const MAX_ANALYSIS_BYTES = 35 * 1024 * 1024;
const MAX_ANALYSIS_SECONDS = 12 * 60;
const MAX_CACHE_ENTRIES = 400;

const cache = new Map<string, TrackAnalysis>();
const pending = new Map<string, Promise<TrackAnalysis | null>>();
let hydrated = false;

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, TrackAnalysis>;
    for (const [id, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.duration === 'number' && Array.isArray(entry.silences)) {
        cache.set(id, entry);
      }
    }
  } catch {
    /* corrupt or unavailable cache — analysis simply runs again */
  }
}

function persist(): void {
  try {
    const entries = [...cache.entries()].slice(-MAX_CACHE_ENTRIES);
    if (entries.length < cache.size) {
      cache.clear();
      for (const [id, value] of entries) cache.set(id, value);
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* storage full / disabled — keep in-memory cache only */
  }
}

export function getTrackAnalysis(trackId: string): TrackAnalysis | null {
  hydrate();
  return cache.get(trackId) ?? null;
}

/**
 * Non-destructive playback boundary for a track's selected mode.
 * Returns null when the mode should fall back to full playback.
 */
export function getPlaybackWindow(
  trackId: string,
  mode: PlaybackMode
): { start: number; end: number | null; fallback: boolean; analysis: TrackAnalysis | null } {
  const analysis = getTrackAnalysis(trackId);
  if (mode === 'full') return { start: 0, end: null, fallback: false, analysis };
  if (!analysis) return { start: 0, end: null, fallback: true, analysis: null };
  if (mode === 'hook') {
    if (!analysis.hook) return { start: 0, end: null, fallback: true, analysis };
    return { start: analysis.hook.start, end: analysis.hook.end, fallback: false, analysis };
  }
  return { start: 0, end: null, fallback: false, analysis };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

function detectSilence(rms: number[], duration: number): SilenceRegion[] {
  if (rms.length === 0) return [];
  const peak = percentile(rms, 0.95);
  if (peak <= 0.0005) return [];
  const threshold = Math.max(0.0008, peak * 0.025);
  const regions: SilenceRegion[] = [];
  let start = -1;
  for (let i = 0; i <= rms.length; i++) {
    const quiet = i < rms.length && rms[i] < threshold;
    if (quiet && start < 0) start = i;
    if (!quiet && start >= 0) {
      const end = i;
      const startSec = start * FRAME_SEC;
      const endSec = Math.min(duration, end * FRAME_SEC);
      // Only skip meaningful gaps (not normal breath/staccato pauses).
      if (endSec - startSec >= 0.65) {
        const isEdge = startSec < 0.05 || endSec > duration - 0.05;
        if (!isEdge || duration > 5) regions.push({ start: startSec, end: endSec });
      }
      start = -1;
    }
  }
  // Merge regions separated by a tiny non-silent blip.
  const merged: SilenceRegion[] = [];
  for (const region of regions) {
    const prev = merged[merged.length - 1];
    if (prev && region.start - prev.end < 0.12) prev.end = region.end;
    else merged.push({ ...region });
  }
  // Skip the very end only if it is a real silent tail; skipping it triggers normal next-track logic.
  return merged.filter((r) => r.end - r.start >= 0.65 && r.end <= duration + 0.05);
}

function estimateHook(rms: number[], duration: number): { hook: HookEstimate | null; note?: string } {
  if (duration < 55) return { hook: null, note: 'Track is too short for a reliable hook estimate.' };
  const win = 22;
  const framesPerSec = Math.round(1 / FRAME_SEC);
  const winFrames = win * framesPerSec;
  if (rms.length < winFrames + framesPerSec * 8) return { hook: null, note: 'Not enough audio to estimate a hook.' };

  // Smoothed energy and energy-flux (a lightweight proxy for rhythmic/arrangement activity).
  const smooth: number[] = new Array(rms.length).fill(0);
  const radius = 5;
  for (let i = 0; i < rms.length; i++) {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - radius); j <= Math.min(rms.length - 1, i + radius); j++) {
      sum += rms[j];
      count++;
    }
    smooth[i] = sum / count;
  }
  const peak = percentile(smooth, 0.98) || 1;
  const normalized = smooth.map((v) => v / peak);
  const energyMedian = median(normalized);
  const energyP80 = percentile(normalized, 0.8);

  const candidates: { start: number; score: number; energy: number; activity: number }[] = [];
  const minStart = Math.max(12, duration * 0.12);
  const maxStart = Math.max(minStart, duration - win - 2);
  const step = 1; // seconds (finer scan for better start placement)
  for (let start = minStart; start <= maxStart; start += step) {
    const from = Math.floor(start / FRAME_SEC);
    const to = Math.min(normalized.length, from + winFrames);
    if (to - from < winFrames * 0.8) continue;
    let energy = 0;
    let flux = 0;
    let prev = normalized[from] ?? 0;
    let activeFrames = 0;
    let energySq = 0;
    for (let i = from; i < to; i++) {
      const v = normalized[i];
      energy += v;
      energySq += v * v;
      const d = Math.abs(v - prev);
      flux += d;
      if (d > 0.035) activeFrames++;
      prev = v;
    }
    const n = Math.max(1, to - from);
    energy /= n;
    flux /= n;
    const variance = Math.max(0, energySq / n - energy * energy);
    const steadiness = 1 - Math.min(0.35, Math.sqrt(variance) * 1.1); // prefer sustained chorus-like sections
    const activity = Math.min(1, flux * 14 + (activeFrames / n) * 0.8);
    // Prefer energetic, active, sustained sections; penalise late/outro starts.
    const endBias = start + win > duration * 0.90 ? 0.84 : 1;
    const earlyBias = start < duration * 0.22 ? 1.03 : 1;
    const score = (energy * 0.58 + activity * 0.24 + steadiness * 0.18) * endBias * earlyBias;
    candidates.push({ start, score, energy, activity });
  }

  if (candidates.length === 0) return { hook: null, note: 'No suitable section found.' };
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];

  // Snap start to a local onset/rise just before the selected window so playback
  // begins at the hook entry, not mid-phrase. This is still a heuristic.
  let snappedStart = best.start;
  const lookbackFrames = Math.floor(6 / FRAME_SEC);
  const fromLimit = Math.floor(minStart / FRAME_SEC);
  const bestFrom = Math.floor(best.start / FRAME_SEC);
  let onsetIdx = bestFrom;
  let onsetScore = -Infinity;
  for (let i = Math.max(fromLimit, bestFrom - lookbackFrames); i <= Math.min(normalized.length - 2, bestFrom + Math.floor(2 / FRAME_SEC)); i++) {
    const rise = (normalized[i + 1] ?? 0) - (normalized[Math.max(0, i - 1)] ?? 0);
    const local = (normalized[i] ?? 0) * 0.35 + Math.max(0, rise) * 1.4;
    if (local > onsetScore) { onsetScore = local; onsetIdx = i; }
  }
  snappedStart = Math.max(minStart, (onsetIdx * FRAME_SEC));
  // If snapped start is almost same as best, keep best.
  if (Math.abs(snappedStart - best.start) > 7) snappedStart = best.start;

  // Repetition cue: does another separated window share a similar energy contour?
  // A chorus/hook usually returns; a one-off loud bridge is less likely to.
  const compareLen = Math.min(winFrames, 160);
  const bestFromCompare = Math.floor(best.start / FRAME_SEC);
  let bestSimilarity = 0;
  for (const other of candidates) {
    if (other === best) continue;
    if (Math.abs(other.start - best.start) < win) continue;
    const otherFrom = Math.floor(other.start / FRAME_SEC);
    let meanA = 0;
    let meanB = 0;
    for (let i = 0; i < compareLen; i++) {
      meanA += normalized[bestFromCompare + i] ?? 0;
      meanB += normalized[otherFrom + i] ?? 0;
    }
    meanA /= compareLen;
    meanB /= compareLen;
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < compareLen; i++) {
      const a = (normalized[bestFromCompare + i] ?? 0) - meanA;
      const b = (normalized[otherFrom + i] ?? 0) - meanB;
      dot += a * b;
      na += a * a;
      nb += b * b;
    }
    const corr = na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
    if (corr > bestSimilarity) bestSimilarity = corr;
  }

  const margin = energyP80 > 0 ? (best.energy - energyMedian) / Math.max(energyP80, 0.01) : 0;
  const confidence = Math.max(
    0,
    Math.min(1, 0.15 + Math.max(0, margin) * 0.55 + best.activity * 0.25 + Math.max(0, bestSimilarity) * 0.2)
  );
  const weak = best.energy < energyMedian * 0.95 || confidence < 0.34;
  if (weak) {
    return {
      hook: null,
      note: 'No confidently distinct hook section was found; using Full track instead.',
    };
  }
  const hookStart = Math.round(snappedStart * 10) / 10;
  return {
    hook: {
      start: hookStart,
      end: Math.min(duration, Math.round((hookStart + win) * 10) / 10),
      confidence: Math.round(confidence * 100) / 100,
    },
  };
}

/**
 * Analyse a local audio file without modifying it.
 * Decoding is bounded by file size/duration and results are cached locally.
 * If analysis is unsupported, the caller falls back to Full track honestly.
 */
export async function analyzeTrack(track: Track): Promise<TrackAnalysis | null> {
  hydrate();
  const cached = cache.get(track.id);
  if (cached) return cached;
  const inflight = pending.get(track.id);
  if (inflight) return inflight;

  const run = (async (): Promise<TrackAnalysis | null> => {
    const OfflineCtx = window.OfflineAudioContext || (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
    if (!OfflineCtx) return null;
    try {
      const file = await useLibrary.getState().resolveFile(track.id);
      if (!file) return null;
      if (file.size > MAX_ANALYSIS_BYTES) {
        const tooLarge: TrackAnalysis = {
          trackId: track.id,
          duration: 0,
          silences: [],
          hook: null,
          analysedAt: Date.now(),
          note: 'File is too large for on-device analysis; Full track will be used.',
        };
        cache.set(track.id, tooLarge);
        persist();
        usePlayer.getState().bumpAnalysis();
        return tooLarge;
      }
      const buffer = await file.arrayBuffer();
      // 1 channel is enough for energy analysis and keeps memory bounded.
      const ctx = new OfflineCtx(1, 1, 44100);
      let audio: AudioBuffer;
      try {
        audio = await ctx.decodeAudioData(buffer.slice(0));
      } catch {
        const failed: TrackAnalysis = {
          trackId: track.id,
          duration: 0,
          silences: [],
          hook: null,
          analysedAt: Date.now(),
          note: 'This audio format could not be decoded on-device; Full track will be used.'
        };
        cache.set(track.id, failed);
        persist();
        usePlayer.getState().bumpAnalysis();
        return failed;
      }
      const duration = audio.duration;
      if (!isFinite(duration) || duration <= 0 || duration > MAX_ANALYSIS_SECONDS) {
        const skip: TrackAnalysis = {
          trackId: track.id,
          duration: isFinite(duration) ? duration : 0,
          silences: [],
          hook: null,
          analysedAt: Date.now(),
          note: 'Track is too long for on-device analysis; Full track will be used.',
        };
        cache.set(track.id, skip);
        persist();
        usePlayer.getState().bumpAnalysis();
        return skip;
      }
      const data = audio.getChannelData(0);
      const samplesPerFrame = Math.max(1, Math.round(audio.sampleRate * FRAME_SEC));
      const frames = Math.floor(data.length / samplesPerFrame);
      const rms: number[] = new Array(frames);
      for (let f = 0; f < frames; f++) {
        let sum = 0;
        const base = f * samplesPerFrame;
        for (let i = 0; i < samplesPerFrame; i++) {
          const v = data[base + i];
          sum += v * v;
        }
        rms[f] = Math.sqrt(sum / samplesPerFrame);
      }
      const silences = detectSilence(rms, duration);
      const hookResult = estimateHook(rms, duration);
      // Prefer curated hook timestamps (from shared catalog) when present.
      const catalogTrack = useLibrary.getState().byId[track.id];
      const catalogStart = catalogTrack?.catalogHookStartSec;
      const catalogEnd = catalogTrack?.catalogHookEndSec;
      const catalogHook = (typeof catalogStart === 'number' && isFinite(catalogStart) && catalogStart >= 0 && catalogStart < duration - 10)
        ? {
            start: Math.max(0, catalogStart),
            end: Math.min(duration, (typeof catalogEnd === 'number' && isFinite(catalogEnd) && catalogEnd > catalogStart + 5) ? catalogEnd : Math.min(duration, catalogStart + 30)),
            confidence: 1,
          }
        : null;
      const result: TrackAnalysis = {
        trackId: track.id,
        duration,
        silences,
        hook: catalogHook ?? hookResult.hook,
        analysedAt: Date.now(),
        note: catalogHook ? 'Using curated hook timestamp from playlist catalog.' : hookResult.note,
      };
      cache.set(track.id, result);
      persist();
      usePlayer.getState().bumpAnalysis();
      return result;
    } catch {
      const failed: TrackAnalysis = {
        trackId: track.id,
        duration: 0,
        silences: [],
        hook: null,
        analysedAt: Date.now(),
        note: 'On-device analysis failed; Full track will be used.',
      };
      cache.set(track.id, failed);
      persist();
      usePlayer.getState().bumpAnalysis();
      return failed;
    }
  })();

  pending.set(track.id, run);
  try {
    return await run;
  } finally {
    pending.delete(track.id);
  }
}

/** Starts analysis if needed; safe to call repeatedly. */
export function ensureAnalysis(track: Track): Promise<TrackAnalysis | null> {
  hydrate();
  const cached = cache.get(track.id);
  if (cached) return Promise.resolve(cached);
  return analyzeTrack(track).catch(() => null);
}

export function isAnalysisPending(trackId: string): boolean {
  hydrate();
  return pending.has(trackId);
}


export function hasCachedAnalysis(trackId: string): boolean {
  return cache.has(trackId);
}

export async function analyzeTracksBatch(trackIds: string[], onProgress?: (done: number, total: number, label: string) => void): Promise<{ done: number; failed: number }>{
  const total = trackIds.length;
  let done = 0; let failed = 0;
  for (const id of trackIds) {
    const t = useLibrary.getState().byId[id];
    if (!t) { done++; continue; }
    onProgress?.(done, total, t.title);
    try {
      const res = await analyzeTrack(t);
      if (!res) failed++;
    } catch { failed++; }
    done++;
    onProgress?.(done, total, t.title);
  }
  return { done, failed };
}
