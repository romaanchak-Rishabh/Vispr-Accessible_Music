import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { useLibrary } from './library';
import { usePlayer } from './player';
import { getTrackProfile } from '../lib/classifier';
import {
  DEFAULT_DJ_CONTROLS,
  DJ_CATEGORIES,
  generateDjSet,
  refineDjSetSemantically,
  type DjCategory,
  type DjCategoryId,
  type DjControls,
  type DjCustomFilter,
  type DjSeed,
} from '../lib/djEngine';
import type { Track } from '../types';
import { track as trackEvent, trackInfo } from '../lib/analytics';

export interface DjSession {
  trackIds: string[];
  reasons: Record<string, string>;
  scores: Record<string, number>;
  label: string;
  categoryId: DjCategoryId;
  custom: DjCustomFilter | null;
  seed: DjSeed | null;
  /** Heuristic results are immediate; semantic refinement is background-only. */
  refinement: 'idle' | 'refining' | 'refined' | 'unavailable';
  refinementNote: string | null;
  refinementProgress: { done: number; total: number } | null;
  insufficientReason: string | null;
  updatedAt: number;
  generation: number;
}

interface DjState {
  categoryId: DjCategoryId;
  custom: DjCustomFilter | null;
  seed: DjSeed | null;
  controls: DjControls;
  session: DjSession | null;
  generate: () => void;
  regenerate: () => void;
  setCategory: (categoryId: DjCategoryId) => void;
  setCustom: (custom: DjCustomFilter | null) => void;
  setSeed: (seed: DjSeed | null) => void;
  clearSeed: () => void;
  moreFamiliar: () => void;
  moreEnergetic: () => void;
  slower: () => void;
  lessOfArtist: (artist: string) => void;
  keepTrack: (trackId: string) => void;
  removeTrack: (trackId: string) => void;
  resetControls: () => void;
  startSession: () => boolean;
}

let generationCounter = 0;

function categoryFor(id: DjCategoryId): DjCategory {
  return DJ_CATEGORIES.find((c) => c.id === id) ?? DJ_CATEGORIES[0];
}

function resolveTracks(ids: string[]): Track[] {
  const lib = useLibrary.getState();
  return ids.map((id) => lib.byId[id]).filter((t): t is Track => !!t);
}

function labelFor(category: DjCategory, custom: DjCustomFilter | null, seed: DjSeed | null): string {
  const parts = [category.label];
  if (custom) parts.push(custom.label);
  if (seed) parts.push(`seed: ${seed.label}`);
  return parts.join(' · ');
}

function runGeneration(
  set: (partial: Partial<DjState> | ((s: DjState) => Partial<DjState>)) => void,
  get: () => DjState,
  overrideControls?: Partial<DjControls>,
  trigger = 'generate'
): void {
  const state = get();
  const controls = { ...state.controls, ...(overrideControls ?? {}) };
  const lib = useLibrary.getState();
  const player = usePlayer.getState();
  const category = categoryFor(state.categoryId);
  const label = labelFor(category, state.custom, state.seed);
  const context = {
    playCounts: player.playCounts,
    recentlyPlayed: player.recentlyPlayed.map((e) => e.track),
    playlists: lib.playlists,
  };

  const generation = ++generationCounter;
  const { result, insufficientReason } = generateDjSet(
    lib.tracks,
    category,
    state.custom,
    state.seed,
    controls,
    context,
    label
  );

  set({
    controls,
    session: {
      trackIds: result.trackIds,
      reasons: result.reasons,
      scores: result.scores,
      label,
      categoryId: category.id,
      custom: state.custom,
      seed: state.seed,
      refinement: result.trackIds.length > 0 ? 'refining' : 'idle',
      refinementNote: null,
      refinementProgress: null,
      insufficientReason: insufficientReason ?? null,
      updatedAt: Date.now(),
      generation,
    },
  });

  if (result.trackIds.length === 0) {
    trackEvent('dj_set_generated', {
      trigger,
      category_id: category.id,
      category_label: category.label,
      set_label: label,
      has_custom: Boolean(state.custom),
      has_seed: Boolean(state.seed),
      seed_kind: state.seed?.kind,
      track_count: 0,
      insufficient: true,
      library_size: lib.tracks.length,
      familiarity: controls.familiarity,
      energy: controls.energy,
      excluded_artists: controls.excludedArtists.length,
      excluded_tracks: controls.excludedTrackIds.length,
      locked_tracks: controls.lockedTrackIds.length,
    });
    return;
  }

  trackEvent('dj_set_generated', {
    trigger,
    category_id: category.id,
    category_label: category.label,
    set_label: label,
    has_custom: Boolean(state.custom),
    custom_kind: state.custom?.kind,
    has_seed: Boolean(state.seed),
    seed_kind: state.seed?.kind,
    track_count: result.trackIds.length,
    insufficient: false,
    library_size: lib.tracks.length,
    familiarity: controls.familiarity,
    energy: controls.energy,
    excluded_artists: controls.excludedArtists.length,
    excluded_tracks: controls.excludedTrackIds.length,
    locked_tracks: controls.lockedTrackIds.length,
  });

  // Background semantic pass: never blocks the local, immediate set.
  const runRefine = async (): Promise<void> => {
    try {
      const refined = await refineDjSetSemantically(
        lib.tracks,
        category,
        state.custom,
        state.seed,
        controls,
        context,
        result,
        label,
        (done, total) => {
          const cur = get().session;
          if (!cur || cur.generation !== generation) return;
          set({ session: { ...cur, refinement: 'refining', refinementProgress: { done, total } } });
        }
      );
      const cur = get().session;
      if (!cur || cur.generation !== generation) return;
      // Keep locked and current exclusions respected; merge only tracks still in library.
      const library = useLibrary.getState();
      const validIds = refined.trackIds.filter((id) => !!library.byId[id]);
      if (validIds.length === 0) throw new Error('no semantic results');
      const removed = new Set(get().controls.excludedTrackIds);
      const finalIds = validIds.filter((id) => !removed.has(id));
      const reasons: Record<string, string> = {};
      for (const id of finalIds) reasons[id] = refined.reasons[id] ?? cur.reasons[id] ?? 'Selected from your library';
      const scores: Record<string, number> = {};
      for (const id of finalIds) scores[id] = cur.scores[id] ?? 0;
      set({
        session: {
          ...cur,
          trackIds: finalIds.length > 0 ? finalIds : cur.trackIds,
          reasons,
          scores,
          refinement: finalIds.length > 0 ? 'refined' : 'unavailable',
          refinementNote: refined.note,
          refinementProgress: null,
        },
      });
      trackEvent('dj_refinement_finished', {
        outcome: finalIds.length > 0 ? 'refined' : 'unavailable',
        track_count: finalIds.length > 0 ? finalIds.length : cur.trackIds.length,
      });
    } catch {
      const cur = get().session;
      if (!cur || cur.generation !== generation) return;
      set({
        session: {
          ...cur,
          refinement: 'unavailable',
          refinementNote: 'Heuristic set is ready. Semantic refinement was unavailable on this device, so nothing was blocked or changed.',
          refinementProgress: null,
        },
      });
      trackEvent('dj_refinement_finished', { outcome: 'failed', track_count: cur.trackIds.length });
    }
  };
  void runRefine();
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export const useDj = create<DjState>()(
  persist(
    (set, get) => ({
      categoryId: 'party',
      custom: null,
      seed: null,
      controls: { ...DEFAULT_DJ_CONTROLS },
      session: null,

      generate: () => runGeneration(set, get, undefined, 'generate'),
      regenerate: () => runGeneration(set, get, { nonce: get().controls.nonce + 1 }, 'regenerate'),

      setCategory: (categoryId) => {
        set({ categoryId });
        runGeneration(set, get, undefined, 'category_change');
      },
      setCustom: (custom) => {
        set({ custom });
        runGeneration(set, get, { nonce: get().controls.nonce + 1 }, 'custom_change');
      },
      setSeed: (seed) => {
        set({ seed });
        runGeneration(set, get, { nonce: get().controls.nonce + 1 }, 'seed_change');
      },
      clearSeed: () => {
        set({ seed: null });
        runGeneration(set, get, { nonce: get().controls.nonce + 1 }, 'clear_seed');
      },

      moreFamiliar: () => runGeneration(set, get, { familiarity: clamp(get().controls.familiarity + 0.5, -1, 1) }, 'more_familiar'),
      moreEnergetic: () => runGeneration(set, get, { energy: clamp(get().controls.energy + 0.45, -1, 1) }, 'more_energetic'),
      slower: () => runGeneration(set, get, { energy: clamp(get().controls.energy - 0.45, -1, 1) }, 'slower'),

      lessOfArtist: (artist) => {
        const key = artist.trim();
        if (!key) return;
        const current = get().controls;
        if (current.excludedArtists.some((a) => a.toLowerCase() === key.toLowerCase())) return;
        const remaining = resolveTracks(get().session?.trackIds ?? []).filter(
          (t) => t.artist.toLowerCase() !== key.toLowerCase()
        );
        if (remaining.length === 0) {
          // Don't wipe the whole set; tell the user via the session reason instead.
          const cur = get().session;
          if (cur) set({ session: { ...cur, insufficientReason: 'That artist is the only match in the current set. Try another category or import more music.' } });
          return;
        }
        runGeneration(set, get, {
          excludedArtists: [...current.excludedArtists, key],
          lockedTrackIds: current.lockedTrackIds.filter((id) => {
            const t = useLibrary.getState().byId[id];
            return t ? t.artist.toLowerCase() !== key.toLowerCase() : true;
          }),
        }, 'less_of_artist');
        trackEvent('dj_less_of_artist', { library_size: useLibrary.getState().tracks.length });
      },

      keepTrack: (trackId) => {
        const current = get().controls;
        const has = current.lockedTrackIds.includes(trackId);
        const lockedTrackIds = has
          ? current.lockedTrackIds.filter((id) => id !== trackId)
          : [...current.lockedTrackIds, trackId];
        // Toggling keep preserves the current order if the track is already in the set.
        if (!has) {
          const cur = get().session;
          if (cur && cur.trackIds.includes(trackId)) {
            set({ controls: { ...current, lockedTrackIds } });
            const reasons = {
              ...cur.reasons,
              [trackId]: `kept by you · ${cur.reasons[trackId] ?? 'fits this set'}`,
            };
            set({ session: { ...cur, reasons } });
            return;
          }
        }
        runGeneration(set, get, { lockedTrackIds }, 'keep_track');
      },

      removeTrack: (trackId) => {
        const cur = get().session;
        if (!cur) return;
        const current = get().controls;
        const trackIds = cur.trackIds.filter((id) => id !== trackId);
        const reasons = { ...cur.reasons };
        const scores = { ...cur.scores };
        delete reasons[trackId];
        delete scores[trackId];
        const excludedTrackIds = current.excludedTrackIds.includes(trackId)
          ? current.excludedTrackIds
          : [...current.excludedTrackIds, trackId];
        const lockedTrackIds = current.lockedTrackIds.filter((id) => id !== trackId);
        set({
          controls: { ...current, excludedTrackIds, lockedTrackIds },
          session: {
            ...cur,
            trackIds,
            reasons,
            scores,
            refinement: 'idle',
            refinementProgress: null,
            refinementNote: null,
            generation: ++generationCounter,
            updatedAt: Date.now(),
            insufficientReason: trackIds.length === 0 ? 'All tracks were removed. Regenerate or adjust the filters to build a new set.' : cur.insufficientReason,
          },
        });
        const removedTrack = useLibrary.getState().byId[trackId];
        trackEvent('dj_track_removed', {
          ...(removedTrack ? trackInfo(removedTrack) : { track_id: trackId }),
          remaining_tracks: trackIds.length,
        });
      },

      resetControls: () => {
        const current = get().controls;
        runGeneration(set, get, {
          familiarity: 0,
          energy: 0,
          excludedArtists: [],
          excludedTrackIds: [],
          lockedTrackIds: [],
          nonce: current.nonce + 1,
        }, 'reset_controls');
      },

      startSession: () => {
        const session = get().session;
        if (!session) return false;
        const tracks = resolveTracks(session.trackIds);
        if (tracks.length === 0) return false;
        usePlayer.getState().playTracks(tracks, 0, `AI DJ · ${session.label}`, 'dj');
        trackEvent('dj_session_started', {
          category_id: session.categoryId,
          set_label: session.label,
          track_count: tracks.length,
          refinement_status: session.refinement,
        });
        return true;
      },
    }),
    {
      name: 'vispr-dj-session-v1',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        categoryId: s.categoryId,
        custom: s.custom,
        seed: s.seed,
        controls: s.controls,
        session: s.session
          ? {
              ...s.session,
              // Refinement state is transient across reloads; the heuristic set remains usable.
              refinement: s.session.trackIds.length > 0 ? 'idle' : 'idle',
              refinementProgress: null,
            }
          : null,
      }),
    }
  )
);

/** Describe the currently available library facets for DJ chips. */
export function getDjLibraryFacets(tracks: Track[]): {
  languages: { value: string; label: string; count: number }[];
  genres: { value: string; label: string; count: number }[];
} {
  const langCounts = new Map<string, number>();
  const genreCounts = new Map<string, number>();
  for (const t of tracks) {
    const lang = (t.language ?? '').trim();
    if (lang) {
      const key = lang.toLowerCase();
      langCounts.set(key, (langCounts.get(key) ?? 0) + 1);
    }
    const profile = getTrackProfile(t);
    const g = profile.genre1 !== 'unknown' ? profile.genre1 : (t.genre1 ?? t.genre ?? '').toLowerCase().trim();
    if (g) genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
  }
  const languages = [...langCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([value, count]) => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1), count }));
  const genres = [...genreCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([value, count]) => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1), count }));
  return { languages, genres };
}
