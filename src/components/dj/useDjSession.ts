import { useEffect, useMemo, useState } from 'react';
import type { CuratedCatalogTrack, CuratedSet } from '../../lib/curatedCatalog';
import type { DjHistoryEntry } from '../../lib/djHistory';
import { haptic } from '../../lib/haptics';
import { track as trackEvent } from '../../lib/analytics';
import { useLibrary, type LibraryStatus } from '../../store/library';
import { usePlayer } from '../../store/player';
import { useDj, type DjSession } from '../../store/dj';
import { useUI } from '../../store/ui';
import type { DjCategory } from '../../lib/djEngine';
import { buildPlannedCuratedSet } from '../../lib/djDiscoverMap';
import type { Track } from '../../types';
import {
  buildCatalogByYoutubeId,
  buildSetTracks as buildSetTracksFor,
  categoryFor,
  curatedHistoryTitle as curatedTitleFor,
  isTouchDevice,
  matchSetForCategory,
  shuffleTracks,
} from './djHelpers';
import type { DjCatalogState } from './useDjCatalog';
import type { DjPlanning } from './useDjPlanning';
import type { DjPlayback } from './useDjPlayback';
import { useDjHistory } from './useDjHistory';

export type DjStep = 'vibe' | 'refine' | 'set';
export type DjStageSource = 'catalog' | 'library';

interface UseDjSessionArgs {
  libraryStatus: LibraryStatus;
  tracks: Track[];
  byId: Record<string, Track>;
  categoryId: string;
  generate: () => void;
  regenerate: () => void;
  catalog: DjCatalogState;
  planning: DjPlanning;
  playback: DjPlayback;
}

export interface DjSessionController {
  step: DjStep;
  session: DjSession | null;
  stageSource: DjStageSource;
  plannedSetLabel: string | null;
  selectedSetIds: string[];
  extraTrackIds: string[];
  libQuery: string;
  setLibQuery: (value: string) => void;
  isGenerating: boolean;
  aiInfoOpen: boolean;
  setAiInfoOpen: (open: boolean) => void;
  historyOpen: boolean;
  setHistoryOpen: (open: boolean) => void;
  category: DjCategory;
  catalogSets: CuratedSet[];
  catalogSongs: CuratedCatalogTrack[];
  activeCatalogSet: CuratedSet | null;
  setPillCounts: Map<string, number>;
  estimatedMinutes: number;
  djHistory: DjHistoryEntry[];
  libraryEmpty: boolean;
  catalogStageActive: boolean;
  goToStep: (next: DjStep) => void;
  resetStep: () => void;
  selectSet: (id: string) => void;
  applyCatalogSet: (setIds?: string[], opts?: { record?: boolean }) => void;
  toggleSetSelection: (id: string) => void;
  toggleExtraTrack: (id: string) => void;
  removeExtraTrack: (id: string) => void;
  restoreHistoryEntry: (entry: DjHistoryEntry) => void;
  playLastSet: () => void;
  clearHistory: () => void;
  handleStart: () => void;
  generateAndOpenSet: () => void;
  regenerateWithSkeleton: () => void;
  applyAiPlan: () => void;
}

/**
 * Owns the DJ session flow: step navigation, set selection, generated-set
 * composition, history restore/replay and starting playback. Catalog fetch,
 * AI planning and the actual player each live in their own hooks.
 */
export function useDjSession({
  libraryStatus,
  tracks,
  byId,
  categoryId,
  generate,
  regenerate,
  catalog,
  planning,
  playback,
}: UseDjSessionArgs): DjSessionController {
  const session = useDj((s) => s.session);
  const [step, setStep] = useState<DjStep>('vibe');
  const [stageSource, setStageSource] = useState<DjStageSource>('catalog');
  const [plannedSetLabel, setPlannedSetLabel] = useState<string | null>(null);
  const [selectedSetIds, setSelectedSetIds] = useState<string[]>([]);
  const [extraTrackIds, setExtraTrackIds] = useState<string[]>([]);
  const [libQuery, setLibQuery] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [aiInfoOpen, setAiInfoOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const {
    catalogSet,
    crossfadeOn,
    playHookOnly,
    loadTracks,
    clearTracks,
    start: startPlayback,
    restartWithShuffle,
  } = playback;
  const catalogSets = catalog.sets;
  const catalogSongs = catalog.songs;

  const category = categoryFor(categoryId);

  const activeCatalogSet = useMemo(() => {
    if (catalogSets.length === 0) return null;
    const explicit = selectedSetIds.length > 0 ? catalogSets.find((x) => selectedSetIds.includes(x.id)) : null;
    return explicit ?? matchSetForCategory(categoryId, catalogSets);
  }, [catalogSets, selectedSetIds, categoryId]);

  const catalogByYoutubeId = useMemo(
    () => buildCatalogByYoutubeId(catalogSets, catalogSongs),
    [catalogSets, catalogSongs],
  );

  const history = useDjHistory({ catalogByYoutubeId });

  const libraryEmpty =
    (libraryStatus !== 'ready' || tracks.length === 0) &&
    catalogSets.length === 0 &&
    catalog.status !== 'loading';

  const estimatedMinutes = useMemo(() => {
    return session
      ? Math.max(1, Math.round(session.trackIds.reduce((sum, id) => sum + ((byId[id]?.duration ?? 0) > 0 ? (byId[id]!.duration ?? 0) / 60 : 3.5), 0)))
      : 0;
  }, [session, byId]);

  const buildTracks = (ids: string[]): CuratedCatalogTrack[] =>
    buildSetTracksFor({
      setIds: ids,
      activeCatalogSet,
      catalogSets,
      catalogSongs,
      categoryId,
      extraTrackIds,
      byId,
    });

  const curatedTitle = (ids: string[]): string => curatedTitleFor(ids, catalogSets, category);

  useEffect(() => {
    if (catalogSets.length === 0) return;
    const match = matchSetForCategory(categoryId, catalogSets);
    if (match) {
      setSelectedSetIds([match.id]);
      clearTracks();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryId, catalogSets.length]);

  const applyCatalogSet = (setIds?: string[], opts?: { record?: boolean }): void => {
    const ids = setIds && setIds.length > 0
      ? setIds
      : (selectedSetIds.length > 0 ? selectedSetIds : (activeCatalogSet ? [activeCatalogSet.id] : []));
    if (ids.length === 0) return;
    setStageSource('catalog');
    setPlannedSetLabel(null);
    setSelectedSetIds(ids);
    const tracksBuilt = shuffleTracks(buildTracks(ids));
    loadTracks(tracksBuilt, false);
    if (opts?.record !== false && tracksBuilt.length > 0) {
      history.recordCurated({
        title: curatedTitle(ids),
        kind: 'curated',
        tracks: tracksBuilt,
        setIds: ids,
        categoryId,
      });
    }
  };

  const toggleSetSelection = (id: string): void => {
    haptic('selection');
    const wasSelected = selectedSetIds.includes(id);
    const nextCount = wasSelected ? selectedSetIds.length - 1 : selectedSetIds.length + 1;
    trackEvent('dj_set_toggled', { set_id: id, selected: !wasSelected, selected_count: nextCount });
    setSelectedSetIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  };

  const toggleExtraTrack = (id: string): void => {
    haptic('light');
    setExtraTrackIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  };

  const removeExtraTrack = (id: string): void => {
    haptic('light');
    setExtraTrackIds((prev) => prev.filter((x) => x !== id));
  };

  const goToStep = (next: DjStep): void => {
    if (next === step) return;
    haptic('selection');
    setStep(next);
  };

  const resetStep = (): void => {
    setStep('vibe');
  };

  const selectSet = (id: string): void => {
    setSelectedSetIds([id]);
  };

  const restoreHistoryEntry = (entry: DjHistoryEntry): void => {
    haptic('medium');
    const resolved = history.resolveEntry(entry);
    if (resolved.length > 0 && resolved.length >= entry.songCount) {
      setStageSource('catalog');
      setSelectedSetIds(entry.setIds ?? []);
      setPlannedSetLabel(entry.kind === 'planned' ? `Planned: ${entry.title}` : entry.title);
      loadTracks(resolved, false);
    } else if (entry.session) {
      // Restored library sessions keep their saved order, labels and reasons.
      // A snapshot taken mid-generation should not leave a spinner with no job.
      const wasRefining = entry.session.refinement === 'refining';
      setStageSource('library');
      setSelectedSetIds([]);
      setPlannedSetLabel(null);
      loadTracks([], false);
      useDj.setState({
        session: {
          ...entry.session,
          refinement: wasRefining ? 'idle' : entry.session.refinement,
          refinementProgress: null,
          refinementNote: wasRefining ? null : entry.session.refinementNote,
          updatedAt: Date.now(),
        },
      });
    } else {
      return;
    }
    setHistoryOpen(false);
    setStep('set');
    useUI.getState().showToast('Set restored from history');
  };

  const playLastSet = (): void => {
    haptic('medium');
    const entry = history.entries[0];
    if (!entry) {
      useUI.getState().showToast('No previous set yet');
      return;
    }
    const resolved = history.resolveEntry(entry);
    // Every song has a YouTube id (curated, AI-plan, or YT-backed library set):
    // play it through the fast curated player just like a curated set.
    if (resolved.length > 0 && resolved.length >= entry.songCount) {
      setStageSource('catalog');
      setSelectedSetIds(entry.setIds ?? []);
      setPlannedSetLabel(entry.kind === 'planned' ? `Planned: ${entry.title}` : entry.title);
      loadTracks(resolved, true);
      setStep('set');
      setHistoryOpen(false);
      useUI.getState().showToast('Playing last set');
      trackEvent('dj_history_played', { kind: entry.kind, track_count: resolved.length, source: 'youtube' });
      return;
    }
    // Local-file sets (no YouTube ids) still play through the main audio player.
    const session = entry.session;
    if (session) {
      const lib = useLibrary.getState().byId;
      const localTracks = session.trackIds.map((id) => lib[id]).filter((t): t is Track => Boolean(t));
      if (localTracks.length === 0) {
        useUI.getState().showToast('Songs from this set are no longer in your library');
        return;
      }
      const wasRefining = session.refinement === 'refining';
      useDj.setState({
        session: {
          ...session,
          refinement: wasRefining ? 'idle' : session.refinement,
          refinementProgress: null,
          refinementNote: wasRefining ? null : session.refinementNote,
          updatedAt: Date.now(),
        },
      });
      setStageSource('library');
      setSelectedSetIds([]);
      setPlannedSetLabel(null);
      loadTracks([], false);
      setStep('set');
      setHistoryOpen(false);
      usePlayer.getState().playTracks(localTracks, 0, `DJ · ${session.label}`, 'dj');
      useUI.getState().showToast('Playing last set');
      trackEvent('dj_history_played', { kind: entry.kind, track_count: localTracks.length, source: 'library' });
      return;
    }
    useUI.getState().showToast('This set can no longer be played');
  };

  const handleStart = (): void => {
    haptic('medium');
    const canUseCatalog = stageSource === 'catalog' && (catalogSet.length > 0 || catalogSets.length > 0);
    if (canUseCatalog) {
      if (catalogSet.length === 0) {
        const ids = selectedSetIds.length > 0 ? selectedSetIds : (activeCatalogSet ? [activeCatalogSet.id] : []);
        if (ids.length === 0) return;
        applyCatalogSet(ids);
      } else {
        // Restarting the set: reshuffle so a second playthrough never repeats the same sequence.
        restartWithShuffle();
      }
      startPlayback();
      useUI.getState().showToast('Playing curated set');
      trackEvent('dj_curated_started', {
        category_id: categoryId,
        set_ids: selectedSetIds.length > 0 ? selectedSetIds : activeCatalogSet ? [activeCatalogSet.id] : [],
        track_count: catalogSet.length,
        hook_mode: playHookOnly,
        crossfade: crossfadeOn,
      });
      return;
    }
    const session = useDj.getState().session;
    if (session) {
      const sessionBy = useLibrary.getState().byId;
      const sessionTracks = sessionBy ? session.trackIds.map((id) => sessionBy[id]).filter((t) => !!t) : [];
      if (sessionTracks.length > 0) {
        setStageSource('library');
        history.recordLibraryHistory(session);
        const prevIds = sessionTracks.map((t) => t.id).join('|');
        usePlayer.getState().playTracks(
          shuffleTracks(sessionTracks, (arr) => arr.map((t) => t.id).join('|') === prevIds),
          0,
          `DJ · ${session.label}`,
          'dj',
        );
        useUI.getState().showToast('DJ set started playing');
      }
    }
  };

  const generateAndOpenSet = (): void => {
    setIsGenerating(true);
    setStep('set');
    window.setTimeout(() => {
      if (catalogSets.length > 0) {
        const ids = selectedSetIds.length > 0 ? selectedSetIds : (activeCatalogSet ? [activeCatalogSet.id] : []);
        setStageSource('catalog');
        setPlannedSetLabel(null);
        setSelectedSetIds(ids);
        // Always shuffle so the same set never plays in the same sequence twice.
        const built = shuffleTracks(buildTracks(ids), (arr) =>
          arr.length === catalogSet.length && arr.every((t, i) => t.songId === catalogSet[i]?.songId),
        );
        // Touch browsers block unmuted autoplay that happens after an async
        // timeout; let the user tap Play (a real gesture) so audio is audible.
        loadTracks(built, !isTouchDevice());
        setIsGenerating(false);
        if (built.length > 0) {
          history.recordCurated({
            title: curatedTitle(ids),
            kind: 'curated',
            tracks: built,
            setIds: ids,
            categoryId,
          });
        }
        trackEvent('dj_curated_set_built', {
          category_id: categoryId,
          set_ids: ids,
          track_count: built.length,
          set_count: ids.length,
          hook_mode: playHookOnly,
        });
        return;
      }
      setStageSource('library');
      generate();
      history.recordLibraryHistory(useDj.getState().session);
      setIsGenerating(false);
    }, 220);
  };

  const regenerateWithSkeleton = (): void => {
    haptic('medium');
    setIsGenerating(true);
    window.setTimeout(() => {
      if (catalogSets.length > 0) {
        const keep = selectedSetIds[0] || activeCatalogSet?.id;
        const others = catalogSets.filter((x) => x.id !== keep);
        const next = others.length > 0 ? others[Math.floor(Math.random() * others.length)] : activeCatalogSet;
        applyCatalogSet(next ? [next.id] : undefined);
        setIsGenerating(false);
        return;
      }
      setStageSource('library');
      regenerate();
      history.recordLibraryHistory(useDj.getState().session);
      setIsGenerating(false);
    }, 180);
  };

  const applyAiPlan = (): void => {
    const planResult = planning.result;
    if (!planResult) return;
    const libraryIds = new Set(tracks.map((t) => t.id));
    const catalogIds = new Set(catalogSongs.map((s) => s.songId));
    const ytById = new Map(planning.ytResults.map((r) => ['yt:' + r.videoId, r] as const));
    const chosenLibrary = planResult.track_ids.filter((id) => libraryIds.has(id));
    const chosenCatalog = planResult.track_ids.filter((id) => catalogIds.has(id));
    const chosenYt = planResult.track_ids.filter((id) => ytById.has(id));

    // If the plan mixes in catalog/YouTube tracks, build a reviewable YouTube set.
    // Discovered results become curated tracks via their real YouTube video IDs.
    if (chosenCatalog.length > 0 || chosenYt.length > 0) {
      const mixed = buildPlannedCuratedSet(
        planResult.track_ids,
        catalogSongs,
        planning.ytResults,
        planning.intent?.constraints.language || '',
      );
      if (mixed.length > 0) {
        const promptText = planning.prompt.trim();
        setStageSource('catalog');
        setSelectedSetIds([]);
        setPlannedSetLabel('Planned: ' + (promptText.slice(0, 48) || 'AI plan'));
        loadTracks(mixed, false);
        history.recordCurated({
          title: promptText.slice(0, 80) || 'AI plan',
          kind: 'planned',
          tracks: mixed,
          categoryId,
          prompt: promptText,
        });
        setStep('set');
        return;
      }
    }

    if (chosenLibrary.length > 0) {
      // Apply as a local-library DJ session proposal (review before play).
      const current = useDj.getState();
      const plannedSession: DjSession = {
        trackIds: chosenLibrary,
        reasons: Object.fromEntries(chosenLibrary.map((id) => [id, planResult.reasons[id] ?? 'Selected by planner'])),
        scores: Object.fromEntries(chosenLibrary.map((id) => [id, 0])),
        label: 'Planned: ' + (planning.prompt.trim().slice(0, 40) || 'AI plan'),
        categoryId: current.categoryId,
        custom: current.custom,
        seed: current.seed,
        refinement: 'idle',
        refinementNote: planResult.note,
        refinementProgress: null,
        insufficientReason: null,
        updatedAt: Date.now(),
        generation: Date.now(),
      };
      useDj.setState({ session: plannedSession });
      setStageSource('library');
      history.recordLibraryHistory(plannedSession);
      setStep('set');
      return;
    }
    planning.setError('The plan did not match available candidates. Try again.');
  };

  const setPillCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const set of catalogSets) {
      counts.set(
        set.id,
        buildSetTracksFor({
          setIds: [set.id],
          activeCatalogSet: null,
          catalogSets,
          catalogSongs,
          categoryId,
          extraTrackIds,
          byId,
        }).length,
      );
    }
    return counts;
  }, [catalogSets, catalogSongs, categoryId, extraTrackIds, byId]);

  const catalogStageActive = stageSource === 'catalog' && (catalogSets.length > 0 || catalogSet.length > 0);

  return {
    step,
    session,
    stageSource,
    plannedSetLabel,
    selectedSetIds,
    extraTrackIds,
    libQuery,
    setLibQuery,
    isGenerating,
    aiInfoOpen,
    setAiInfoOpen,
    historyOpen,
    setHistoryOpen,
    category,
    catalogSets,
    catalogSongs,
    activeCatalogSet,
    setPillCounts,
    estimatedMinutes,
    djHistory: history.entries,
    libraryEmpty,
    catalogStageActive,
    goToStep,
    resetStep,
    selectSet,
    applyCatalogSet,
    toggleSetSelection,
    toggleExtraTrack,
    removeExtraTrack,
    restoreHistoryEntry,
    playLastSet,
    clearHistory: history.clearHistory,
    handleStart,
    generateAndOpenSet,
    regenerateWithSkeleton,
    applyAiPlan,
  };
}
