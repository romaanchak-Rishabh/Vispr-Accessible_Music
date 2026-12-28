import { useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { CuratedCatalogTrack, CuratedSet } from '../../lib/curatedCatalog';
import { useHookOverrides } from '../../lib/djHookPrefs';
import { toggleDjCrossfade, useDjPrefs } from '../../lib/djPrefs';
import { haptic } from '../../lib/haptics';
import { track as trackEvent } from '../../lib/analytics';
import { useUI } from '../../store/ui';
import { hookRangeFor, isTouchDevice, shuffleTracks, type DjTrackRange } from './djHelpers';

export interface DjPlayback {
  catalogSet: CuratedCatalogTrack[];
  catalogIndex: number;
  catalogEpoch: number;
  catalogPlaying: boolean;
  catalogActuallyPlaying: boolean;
  playHookOnly: boolean;
  crossfadeOn: boolean;
  shuffleFlash: boolean;
  activeTimeRef: MutableRefObject<number>;
  activeSeekRef: MutableRefObject<((sec: number) => void) | null>;
  activeTrack: CuratedCatalogTrack | undefined;
  activeHookRange: DjTrackRange | null;
  activeUsesHook: boolean;
  hookFor: (track: CuratedCatalogTrack) => DjTrackRange;
  playRefFor: (songId: string) => { current: (() => boolean) | null };
  primeTrack: (songId?: string) => boolean;
  loadTracks: (tracks: CuratedCatalogTrack[], playing?: boolean) => void;
  clearTracks: () => void;
  start: () => void;
  restartWithShuffle: () => void;
  setActuallyPlaying: (playing: boolean) => void;
  applyOrder: (nextOrder: CuratedCatalogTrack[]) => void;
  moveTrack: (from: number, delta: number) => void;
  playPrevious: () => void;
  playNext: () => void;
  playIndex: (index: number, opts?: { notifyIfBlocked?: boolean }) => void;
  playFromActiveSetTrack: (activeSet: CuratedSet | null, track: CuratedCatalogTrack, fallbackIndex: number) => void;
  removeTrackAt: (index: number) => void;
  shuffleAndPlay: () => void;
  togglePlayPause: () => void;
  toggleHookMode: () => void;
  toggleCrossfade: () => void;
  onTrackEnded: () => void;
}

/**
 * Owns the curated/YouTube set player: the ordered set, active index, play
 * state, hook-mode range, crossfade preference and touch-safe gesture priming.
 * It contains no catalog loading, history or planning state.
 */
export function useDjPlayback(): DjPlayback {
  const showToast = useUI((s) => s.showToast);

  const [catalogSet, setCatalogSet] = useState<CuratedCatalogTrack[]>([]);
  const [catalogIndex, setCatalogIndex] = useState(0);
  const [catalogEpoch, setCatalogEpoch] = useState(0);
  const [catalogPlaying, setCatalogPlaying] = useState(false);
  const [catalogActuallyPlaying, setCatalogActuallyPlaying] = useState(false);
  const [playHookOnly, setPlayHookOnly] = useState(true);
  const [shuffleFlash, setShuffleFlash] = useState(false);

  const djPrefs = useDjPrefs();
  const crossfadeOn = djPrefs.crossfade;
  const hookOverrides = useHookOverrides();

  const activeTimeRef = useRef(0);
  const activeSeekRef = useRef<((sec: number) => void) | null>(null);
  const playRefs = useRef(new Map<string, { current: (() => boolean) | null }>());

  const playRefFor = (songId: string): { current: (() => boolean) | null } => {
    let ref = playRefs.current.get(songId);
    if (!ref) {
      ref = { current: null };
      playRefs.current.set(songId, ref);
    }
    return ref;
  };

  // Start/unmute a preloaded player synchronously inside a click/tap handler so
  // mobile browsers allow audible playback (started during a user gesture).
  const primeTrack = (songId?: string): boolean => {
    if (!songId) return false;
    try {
      return playRefs.current.get(songId)?.current?.() ?? false;
    } catch {
      return false;
    }
  };

  // Reset the waveform playhead whenever a different track / mode is shown.
  useEffect(() => {
    activeTimeRef.current = 0;
  }, [catalogIndex, catalogEpoch, playHookOnly]);

  const hookFor = (t: CuratedCatalogTrack): DjTrackRange => hookRangeFor(t, hookOverrides);

  const activeTrack = catalogSet[catalogIndex];
  const activeHookRange = activeTrack ? hookFor(activeTrack) : null;
  const activeUsesHook = Boolean(activeTrack && playHookOnly && !activeTrack.playFull);

  const loadTracks = (tracks: CuratedCatalogTrack[], playing = false): void => {
    setCatalogSet(tracks);
    setCatalogIndex(0);
    setCatalogEpoch((e) => e + 1);
    setCatalogPlaying(playing);
    setCatalogActuallyPlaying(false);
  };

  // Drop the curated queue without bumping the epoch (used when the vibe
  // category changes and the old set no longer applies).
  const clearTracks = (): void => {
    setCatalogSet([]);
    setCatalogIndex(0);
    setCatalogPlaying(false);
  };

  const start = (): void => {
    setCatalogActuallyPlaying(false);
    setCatalogPlaying(true);
  };

  const setActuallyPlaying = (playing: boolean): void => {
    setCatalogActuallyPlaying(playing);
  };

  const restartWithShuffle = (): void => {
    const prevOrder = catalogSet.map((t) => t.songId).join('|');
    const shuffled = shuffleTracks(catalogSet, (arr) => arr.map((t) => t.songId).join('|') === prevOrder);
    setCatalogSet(shuffled);
    setCatalogIndex(0);
    setCatalogEpoch((e) => e + 1);
    setCatalogPlaying(false);
    setCatalogActuallyPlaying(false);
  };

  // Keep the active track (and its index) in place when the queue is reordered.
  const applyOrder = (nextOrder: CuratedCatalogTrack[]): void => {
    if (nextOrder.length !== catalogSet.length) return;
    const activeId = catalogSet[catalogIndex]?.songId;
    setCatalogSet(nextOrder);
    if (activeId) {
      const nextIndex = nextOrder.findIndex((t) => t.songId === activeId);
      if (nextIndex >= 0 && nextIndex !== catalogIndex) setCatalogIndex(nextIndex);
    }
  };

  const moveTrack = (from: number, delta: number): void => {
    const to = from + delta;
    if (from < 0 || to < 0 || from >= catalogSet.length || to >= catalogSet.length) return;
    const next = [...catalogSet];
    [next[from], next[to]] = [next[to], next[from]];
    haptic('light');
    trackEvent('dj_queue_reordered', { method: 'keyboard', from_index: from, to_index: to, track_count: next.length });
    applyOrder(next);
  };

  const playIndex = (index: number, opts?: { notifyIfBlocked?: boolean }): void => {
    haptic(opts?.notifyIfBlocked ? 'medium' : 'light');
    setCatalogActuallyPlaying(false);
    const primed = primeTrack(catalogSet[index]?.songId);
    setCatalogIndex(index);
    const touch = isTouchDevice();
    setCatalogPlaying(!touch || primed);
    if (opts?.notifyIfBlocked && touch && !primed) showToast('Tap Play to start this track');
  };

  const playPrevious = (): void => {
    haptic('light');
    const prevIndex = Math.max(0, catalogIndex - 1);
    setCatalogActuallyPlaying(false);
    const primed = primeTrack(catalogSet[prevIndex]?.songId);
    setCatalogIndex(prevIndex);
    setCatalogPlaying(!isTouchDevice() || primed);
  };

  const playNext = (): void => {
    haptic('light');
    const nextIndex = Math.min(catalogSet.length - 1, catalogIndex + 1);
    setCatalogActuallyPlaying(false);
    const primed = primeTrack(catalogSet[nextIndex]?.songId);
    setCatalogIndex(nextIndex);
    setCatalogPlaying(!isTouchDevice() || primed);
  };

  // Clicking a track in the pre-set preview list for the active catalog set.
  const playFromActiveSetTrack = (activeSet: CuratedSet | null, track: CuratedCatalogTrack, fallbackIndex: number): void => {
    haptic('medium');
    const primed = primeTrack(track.songId);
    if (activeSet) {
      const shuffled = shuffleTracks(activeSet.tracks);
      setCatalogSet(shuffled);
      const startAt = shuffled.findIndex((x) => x.songId === track.songId);
      setCatalogActuallyPlaying(false);
      setCatalogIndex(startAt >= 0 ? startAt : fallbackIndex);
    } else {
      setCatalogActuallyPlaying(false);
      setCatalogIndex(fallbackIndex);
    }
    setCatalogPlaying(!isTouchDevice() || primed);
  };

  const removeTrackAt = (i: number): void => {
    haptic('warning');
    if (i === catalogIndex) {
      const replacement = catalogSet[i + 1];
      if (replacement && (catalogPlaying || catalogActuallyPlaying)) {
        // Keep audio audible on touch: if the next track is
        // preloaded, start it inside this same tap gesture.
        const primed = primeTrack(replacement.songId);
        if (isTouchDevice() && !primed) {
          setCatalogPlaying(false);
          setCatalogActuallyPlaying(false);
        }
      }
      setCatalogActuallyPlaying(false);
    }
    setCatalogSet((prev) => prev.filter((_, j) => j !== i));
    setCatalogIndex((idx) => {
      if (i < idx) return idx - 1;
      if (i === idx) {
        // keep same index (next track falls into place); stop if it was last
        if (i >= catalogSet.length - 1) {
          setCatalogPlaying(false);
          setCatalogActuallyPlaying(false);
          return Math.max(0, catalogSet.length - 2);
        }
        setCatalogActuallyPlaying(false);
        return idx;
      }
      return idx;
    });
  };

  const shuffleAndPlay = (): void => {
    haptic('medium');
    const prevOrder = catalogSet.map((t) => t.songId).join('|');
    let shuffled = shuffleTracks(catalogSet, (arr) => arr.map((t) => t.songId).join('|') === prevOrder);
    if (isTouchDevice()) {
      // Prefer an already-preloaded neighbour as the new first track so
      // touch browsers can start it audibly inside this tap gesture.
      const activeId = catalogSet[catalogIndex]?.songId;
      const readyIds = new Set<string>();
      playRefs.current.forEach((ref, id) => { if (ref.current) readyIds.add(id); });
      const candidates = shuffled.filter((t) => readyIds.has(t.songId) && t.songId !== activeId);
      if (candidates.length > 0) {
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        shuffled = [pick, ...shuffleTracks(shuffled.filter((t) => t.songId !== pick.songId))];
      }
    }
    setCatalogSet(shuffled);
    setCatalogIndex(0);
    setCatalogActuallyPlaying(false);
    const primed = primeTrack(shuffled[0]?.songId);
    setCatalogPlaying(!isTouchDevice() || primed);
    setShuffleFlash(true);
    window.setTimeout(() => setShuffleFlash(false), 450);
  };

  const togglePlayPause = (): void => {
    if (catalogSet.length === 0) return;
    haptic('medium');
    if (catalogPlaying) {
      setCatalogPlaying(false);
      setCatalogActuallyPlaying(false);
    } else {
      primeTrack(catalogSet[catalogIndex]?.songId);
      setCatalogPlaying(true);
    }
  };

  const toggleHookMode = (): void => {
    haptic('medium');
    const active = catalogSet[catalogIndex];
    if (active && !active.playFull && catalogPlaying) setCatalogActuallyPlaying(false);
    trackEvent('dj_play_mode_toggled', { hook_mode: !playHookOnly, track_id: active?.songId });
    setPlayHookOnly((v) => !v);
  };

  const toggleCrossfade = (): void => {
    toggleDjCrossfade();
    haptic('light');
  };

  const onTrackEnded = (): void => {
    setCatalogIndex((i) => {
      const next = i + 1;
      if (next < catalogSet.length) {
        setCatalogPlaying(true);
        setCatalogActuallyPlaying(false);
        return next;
      }
      setCatalogPlaying(false);
      setCatalogActuallyPlaying(false);
      return i;
    });
  };

  return {
    catalogSet,
    catalogIndex,
    catalogEpoch,
    catalogPlaying,
    catalogActuallyPlaying,
    playHookOnly,
    crossfadeOn,
    shuffleFlash,
    activeTimeRef,
    activeSeekRef,
    activeTrack,
    activeHookRange,
    activeUsesHook,
    hookFor,
    playRefFor,
    primeTrack,
    loadTracks,
    clearTracks,
    start,
    restartWithShuffle,
    setActuallyPlaying,
    applyOrder,
    moveTrack,
    playPrevious,
    playNext,
    playIndex,
    playFromActiveSetTrack,
    removeTrackAt,
    shuffleAndPlay,
    togglePlayPause,
    toggleHookMode,
    toggleCrossfade,
    onTrackEnded,
  };
}
