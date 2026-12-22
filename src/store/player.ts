import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { Track, HistoryEntry } from '../types';
import { useUI } from './ui';
import { PLAYBACK_MODE_ORDER, type PlaybackMode } from '../lib/audioAnalysis';

export type RepeatMode = 'off' | 'all' | 'one';

export type MonthlyBucket = Record<string, number>; // trackId -> count/seconds

export function monthKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

interface PlayerState {
  queue: Track[];
  originalQueue: Track[];
  index: number;
  isPlaying: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  crossfade: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  seekTo: { time: number; nonce: number } | null;
  contextName: string | null;
  recentlyPlayed: HistoryEntry[];
  playCounts: Record<string, number>;
  listenTime: Record<string, number>;
  totalListeningTime: number;
  firstPlayedAt: Record<string, number>;
  monthlyPlays: Record<string, MonthlyBucket>;
  monthlyListenTime: Record<string, MonthlyBucket>;
  /** Per-track playback mode choices; persisted so they are reversible across sessions. */
  playbackModes: Record<string, PlaybackMode>;
  /** Increments when local audio analysis completes so the engine/UI can react. */
  analysisVersion: number;
  playbackError: string | null;

  playTracks: (tracks: Track[], startIndex?: number, contextName?: string) => void;
  playTrackNext: (track: Track) => void;
  playTrackLater: (track: Track) => void;
  togglePlay: () => void;
  pause: () => void;
  resume: () => void;
  next: (auto?: boolean) => void;
  previous: () => void;
  seek: (time: number) => void;
  skipForward: (seconds?: number) => void;
  skipBackward: (seconds?: number) => void;
  setCurrentTime: (t: number) => void;
  setDuration: (d: number) => void;
  setVolume: (v: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  toggleCrossfade: () => void;
  removeFromQueue: (queueIndex: number) => void;
  moveInQueue: (from: number, to: number) => void;
  clearUpNext: () => void;
  addListenSeconds: (trackId: string, seconds: number) => void;
  setPlaybackMode: (trackId: string, mode: PlaybackMode) => void;
  cyclePlaybackMode: (trackId: string) => void;
  bumpAnalysis: () => void;
  setPlaybackError: (message: string | null) => void;
}

function shuffleArray<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const usePlayer = create<PlayerState>()(
  persist(
    (set, get) => ({
      queue: [],
      originalQueue: [],
      index: 0,
      isPlaying: false,
      shuffle: false,
      repeat: 'off',
      crossfade: false,
      currentTime: 0,
      duration: 0,
      volume: 1,
      seekTo: null,
      contextName: null,
      recentlyPlayed: [],
      playCounts: {},
      listenTime: {},
      totalListeningTime: 0,
      firstPlayedAt: {},
      monthlyPlays: {},
      monthlyListenTime: {},
      playbackModes: {},
      analysisVersion: 0,
      playbackError: null,

      playTracks: (tracks, startIndex = 0, contextName = undefined) => {
        if (tracks.length === 0) return;
        const startTrack = tracks[startIndex] ?? tracks[0];
        set({
          queue: [...tracks],
          originalQueue: [...tracks],
          index: Math.max(0, Math.min(startIndex, tracks.length - 1)),
          isPlaying: true,
          currentTime: 0,
          duration: 0,
          contextName: contextName ?? null,
          playbackError: null,
          seekTo: { time: 0, nonce: Date.now() }
        });
        recordPlay(set, get, startTrack);
      },

      playTrackNext: (track) => {
        const { queue, index, originalQueue, shuffle } = get();
        const filtered = queue.filter((t, i) => !(t.id === track.id && i !== index));
        const insertAt = index + 1;
        filtered.splice(insertAt, 0, track);
        const update: Partial<PlayerState> = { queue: filtered };
        if (shuffle) {
          const origFiltered = originalQueue.filter((t) => t.id !== track.id);
          origFiltered.push(track);
          update.originalQueue = origFiltered;
        }
        set(update);
      },

      playTrackLater: (track) => {
        const { queue, index, originalQueue, shuffle } = get();
        const filtered = queue.filter((t, i) => !(t.id === track.id && i !== index));
        filtered.push(track);
        const update: Partial<PlayerState> = { queue: filtered };
        if (shuffle) {
          const origFiltered = originalQueue.filter((t) => t.id !== track.id);
          origFiltered.push(track);
          update.originalQueue = origFiltered;
        }
        set(update);
      },

      togglePlay: () => set((s) => ({ isPlaying: !s.isPlaying && s.queue.length > 0, playbackError: s.isPlaying ? s.playbackError : null })),
      pause: () => set({ isPlaying: false }),
      resume: () => set((s) => ({ isPlaying: s.queue.length > 0 })),

      next: (auto = false) => {
        const { index, queue, repeat } = get();
        if (queue.length === 0) return;
        if (auto && repeat === 'one') {
          set({ currentTime: 0, seekTo: { time: 0, nonce: Date.now() }, isPlaying: true });
          return;
        }
        if (index < queue.length - 1) {
          const nextIndex = index + 1;
          set({ index: nextIndex, currentTime: 0, duration: 0, isPlaying: true, seekTo: { time: 0, nonce: Date.now() } });
          recordPlay(set, get, queue[nextIndex]);
        } else if (repeat === 'all') {
          set({ index: 0, currentTime: 0, duration: 0, isPlaying: true, seekTo: { time: 0, nonce: Date.now() } });
          recordPlay(set, get, queue[0]);
        } else {
          set({ isPlaying: false, currentTime: 0 });
          useUI
            .getState()
            .showToast(
              auto && queue.length > 1
                ? 'Queue finished — enable Repeat to loop it'
                : queue.length === 1
                  ? 'Only song in the queue'
                  : 'End of queue — nothing next'
            );
        }
      },

      previous: () => {
        const { index, queue, currentTime } = get();
        if (queue.length === 0) return;
        // If more than 3s into the track, restart it
        if (currentTime > 3) {
          set({ currentTime: 0, seekTo: { time: 0, nonce: Date.now() }, isPlaying: true });
          return;
        }
        // At the start of the first track — show toast and restart
        if (index === 0) {
          useUI.getState().showToast(queue.length === 1 ? 'Only song in the queue' : 'Start of queue');
          set({ currentTime: 0, seekTo: { time: 0, nonce: Date.now() }, isPlaying: true });
          return;
        }
        // Go to previous track
        const prevIndex = index - 1;
        set({ index: prevIndex, currentTime: 0, duration: 0, isPlaying: true, seekTo: { time: 0, nonce: Date.now() } });
        recordPlay(set, get, queue[prevIndex]);
      },

      seek: (time) => set({ currentTime: time, seekTo: { time, nonce: Date.now() } }),

      skipForward: (seconds = 5) => {
        const { currentTime, duration } = get();
        const target = Math.min(currentTime + seconds, duration > 0 ? duration - 0.2 : currentTime + seconds);
        get().seek(target);
      },

      skipBackward: (seconds = 5) => {
        const { currentTime } = get();
        get().seek(Math.max(0, currentTime - seconds));
      },

      setCurrentTime: (t) => set({ currentTime: t }),
      setDuration: (d) => set({ duration: d }),
      setVolume: (v) => set({ volume: v }),

      toggleShuffle: () => {
        const { queue, originalQueue, index, shuffle } = get();
        if (queue.length === 0) return;
        if (!shuffle) {
          const current = queue[index];
          const rest = queue.filter((_, i) => i !== index);
          const shuffled = [current, ...shuffleArray(rest)];
          set({ shuffle: true, queue: shuffled, index: 0, originalQueue: originalQueue.length ? originalQueue : [...queue] });
          useUI.getState().showToast('Shuffle On');
        } else {
          const currentId = queue[index]?.id;
          const restored = [...originalQueue];
          let newIndex = restored.findIndex((t) => t.id === currentId);
          if (newIndex < 0) newIndex = 0;
          set({ shuffle: false, queue: restored, index: newIndex });
          useUI.getState().showToast('Shuffle Off');
        }
      },

      cycleRepeat: () => {
        const next = get().repeat === 'off' ? 'all' : get().repeat === 'all' ? 'one' : 'off';
        set({ repeat: next });
        useUI.getState().showToast(next === 'off' ? 'Repeat Off' : next === 'all' ? 'Repeat All' : 'Repeat One');
      },

      toggleCrossfade: () => set((s) => ({ crossfade: !s.crossfade })),

      removeFromQueue: (queueIndex) => {
        const { queue, index } = get();
        if (queueIndex < 0 || queueIndex >= queue.length) return;
        // Cannot remove tracks at or before the current playing index
        if (queueIndex < index) {
          const newQueue = queue.filter((_, i) => i !== queueIndex);
          set({ queue: newQueue, index: index - 1 });
          return;
        }
        if (queueIndex === index) {
          // Removing the currently playing track
          if (queue.length <= 1) {
            set({ queue: [], index: 0, isPlaying: false, currentTime: 0, duration: 0 });
          } else {
            const newQueue = queue.filter((_, i) => i !== queueIndex);
            const newIndex = index >= newQueue.length ? 0 : index;
            set({ queue: newQueue, index: newIndex, currentTime: 0, duration: 0, seekTo: { time: 0, nonce: Date.now() } });
          }
          return;
        }
        const newQueue = queue.filter((_, i) => i !== queueIndex);
        set({ queue: newQueue });
      },

      moveInQueue: (from, to) => {
        const { queue, index } = get();
        if (from < 0 || to < 0 || from >= queue.length || to >= queue.length || from === to) return;
        // Only allow moving tracks that are after the current one
        if (from < index || to < index) return;
        const newQueue = [...queue];
        const [moved] = newQueue.splice(from, 1);
        newQueue.splice(to, 0, moved);
        set({ queue: newQueue });
      },

      clearUpNext: () => {
        const { queue, index } = get();
        set({ queue: queue.slice(0, index + 1) });
      },

      setPlaybackMode: (trackId, mode) =>
        set((s) => ({ playbackModes: { ...s.playbackModes, [trackId]: mode } })),

      cyclePlaybackMode: (trackId) => {
        const current = get().playbackModes[trackId] ?? 'full';
        const idx = PLAYBACK_MODE_ORDER.indexOf(current);
        const next = PLAYBACK_MODE_ORDER[(idx + 1) % PLAYBACK_MODE_ORDER.length];
        set((s) => ({ playbackModes: { ...s.playbackModes, [trackId]: next } }));
      },

      bumpAnalysis: () => set((s) => ({ analysisVersion: s.analysisVersion + 1 })),

      setPlaybackError: (playbackError) => set({ playbackError }),

      addListenSeconds: (trackId, seconds) => {
        if (!trackId || seconds <= 0) return;
        const { listenTime, totalListeningTime, firstPlayedAt, monthlyListenTime } = get();
        const key = monthKey(Date.now());
        const monthBucket = { ...(monthlyListenTime[key] ?? {}) };
        monthBucket[trackId] = (monthBucket[trackId] ?? 0) + seconds;
        set({
          listenTime: { ...listenTime, [trackId]: (listenTime[trackId] ?? 0) + seconds },
          totalListeningTime: totalListeningTime + seconds,
          firstPlayedAt: firstPlayedAt[trackId] ? firstPlayedAt : { ...firstPlayedAt, [trackId]: Date.now() },
          monthlyListenTime: { ...monthlyListenTime, [key]: monthBucket }
        });
      }
    }),
    {
      name: 'player-state',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        queue: s.queue.map(stripArtwork),
        originalQueue: s.originalQueue.map(stripArtwork),
        index: s.index,
        shuffle: s.shuffle,
        repeat: s.repeat,
        crossfade: s.crossfade,
        volume: s.volume,
        contextName: s.contextName,
        recentlyPlayed: s.recentlyPlayed,
        playCounts: s.playCounts,
        listenTime: s.listenTime,
        totalListeningTime: s.totalListeningTime,
        firstPlayedAt: s.firstPlayedAt,
        monthlyPlays: s.monthlyPlays,
        monthlyListenTime: s.monthlyListenTime,
        playbackModes: s.playbackModes
      })
    }
  )
);

type SetFn = (partial: Partial<PlayerState>) => void;

function stripArtwork(t: Track): Track {
  return { ...t, artwork: undefined };
}

function recordPlay(set: SetFn, get: () => PlayerState, track: Track): void {
  const state = get();
  const snapshot: Track = { ...track, artwork: undefined };
  const entry: HistoryEntry = { track: snapshot, playedAt: Date.now() };
  const recent = [entry, ...state.recentlyPlayed.filter((e) => e.track.id !== track.id)].slice(0, 100);
  const counts = { ...state.playCounts };
  counts[track.id] = (counts[track.id] ?? 0) + 1;
  const firstPlayed = state.firstPlayedAt[track.id] ? state.firstPlayedAt : { ...state.firstPlayedAt, [track.id]: Date.now() };
  const key = monthKey(Date.now());
  const monthBucket = { ...(state.monthlyPlays[key] ?? {}) };
  monthBucket[track.id] = (monthBucket[track.id] ?? 0) + 1;
  set({
    recentlyPlayed: recent,
    playCounts: counts,
    firstPlayedAt: firstPlayed,
    monthlyPlays: { ...state.monthlyPlays, [key]: monthBucket }
  });
}
