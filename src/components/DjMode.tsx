import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BorderBeam } from 'border-beam';
import Sortable from 'sortablejs';
import { loadCuratedCatalog, type CuratedCatalogTrack, type CuratedSet } from '../lib/curatedCatalog';
import { clearHookOverride, setHookOverride, useHookOverrides } from '../lib/djHookPrefs';
import { toggleDjCrossfade, useDjPrefs } from '../lib/djPrefs';
import {
  clearDjHistory,
  DJ_HISTORY_KIND_LABELS,
  DJ_HISTORY_LIMIT,
  recordDjHistory,
  useDjHistory,
  type DjHistoryEntry,
} from '../lib/djHistory';
import { haptic } from '../lib/haptics';
import { YouTubeEmbed } from './YouTubeEmbed';
import { DjWaveform } from './DjWaveform';
import { useLibrary } from '../store/library';
import { usePlayer } from '../store/player';
import { useUI } from '../store/ui';
import { useDj, type DjSession } from '../store/dj';
import { DJ_CATEGORIES, inferTrackEnergy, energyLabel } from '../lib/djEngine';
import { getTrackProfile } from '../lib/classifier';
import { Artwork } from './Artwork';
import { formatArtist, type Track } from '../types';
import { ledgerRecordPlay, track as trackEvent, trackInfo } from '../lib/analytics';
import { DEMO_TRACK_COUNT, seedDemoLibrary } from '../lib/demoLibrary';
import { planDjSet, type DjPlanCandidate, type DjPlanResult } from '../lib/djPlanner';
import { parseDjIntent, type DjIntent } from '../lib/djIntent';
import { discoverSongs } from '../lib/djDiscover';
import { buildPlannedCuratedSet, mergePlannerCandidates } from '../lib/djDiscoverMap';
import type { YouTubeSearchResult } from '../lib/youtubeSearch';
import { ChevronLeftIcon, ChevronRightIcon, SparklesIcon, PlayIcon, PauseIcon, PrevIcon, NextIcon, SpinnerIcon, MusicNoteIcon, TrashIcon, LockIcon, SearchIcon, CloseIcon, ShuffleIcon, InfoIcon, HistoryIcon } from './Icons';

type AiPlanStage = 'idle' | 'reading' | 'searching' | 'building' | 'done';

const AI_PLAN_STAGES: Array<{ key: AiPlanStage; label: string }> = [
  { key: 'reading', label: 'Reading' },
  { key: 'searching', label: 'Searching' },
  { key: 'building', label: 'Building' },
];

function categoryFor(id: string) {
  return DJ_CATEGORIES.find((c) => c.id === id) ?? DJ_CATEGORIES[0];
}

/** Fisher-Yates shuffle; when `avoid` is given, retries so the new order differs from it. */
function shuffleTracks<T>(tracks: T[], avoid?: (candidate: T[]) => boolean): T[] {
  if (tracks.length <= 1) return [...tracks];
  let out = [...tracks];
  for (let attempt = 0; attempt < 5; attempt++) {
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    if (!avoid || !avoid(out)) break;
  }
  return out;
}

/** Phone/tablet detection for touch-specific playback behaviour. */
function isTouchDevice(): boolean {
  try {
    return window.matchMedia?.('(pointer: coarse)').matches || (navigator.maxTouchPoints ?? 0) > 0;
  } catch {
    return false;
  }
}

/** YouTube video id for a local-library track, whether imported as y-<id> or tagged directly. */
function youtubeIdOfTrack(track: Track | undefined): string {
  if (!track) return '';
  const direct = (track as Track & { youtubeId?: unknown }).youtubeId;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  return track.id.startsWith('y-') ? track.id.slice(2) : '';
}

function formatHistoryWhen(timestamp: number): string {
  const diff = Math.max(0, Date.now() - timestamp);
  if (diff < 60_000) return 'Just now';
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function DjMode(): JSX.Element | null {
  const djOpen = useUI((s) => s.djOpen);
  const closeDj = useUI((s) => s.closeDj);
  const openNowPlaying = useUI((s) => s.openNowPlaying);
  const showToast = useUI((s) => s.showToast);

  const status = useLibrary((s) => s.status);
  const tracks = useLibrary((s) => s.tracks);
  const byId = useLibrary((s) => s.byId);

  const categoryId = useDj((s) => s.categoryId);
  const controls = useDj((s) => s.controls);
  const session = useDj((s) => s.session);
  const generate = useDj((s) => s.generate);
  const regenerate = useDj((s) => s.regenerate);
  const setCategory = useDj((s) => s.setCategory);
  const keepTrack = useDj((s) => s.keepTrack);
  const removeTrack = useDj((s) => s.removeTrack);

  const playerTrack = usePlayer((s) => s.queue[s.index]);
  const isPlaying = usePlayer((s) => s.isPlaying);
  const togglePlay = usePlayer((s) => s.togglePlay);
  const next = usePlayer((s) => s.next);
  const previous = usePlayer((s) => s.previous);

  // DJ always opens on step 1 ("Pick vibe"), even when a previous set is saved.
  const [step, setStep] = useState<'vibe' | 'refine' | 'set'>('vibe');
  const [stageSource, setStageSource] = useState<'catalog' | 'library'>('catalog');
  const [isGenerating, setIsGenerating] = useState(false);
  const [introPhase, setIntroPhase] = useState<'vinyl' | 'ready'>('vinyl');
  const [catalogSets, setCatalogSets] = useState<CuratedSet[]>([]);
  const [catalogSongs, setCatalogSongs] = useState<CuratedCatalogTrack[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [selectedSetIds, setSelectedSetIds] = useState<string[]>([]);
  const [demoLoading, setDemoLoading] = useState(false);
  const [planPrompt, setPlanPrompt] = useState('');
  const [planBusy, setPlanBusy] = useState(false);
  const [planResult, setPlanResult] = useState<DjPlanResult | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planIntent, setPlanIntent] = useState<DjIntent | null>(null);
  const [planStage, setPlanStage] = useState<AiPlanStage>('idle');
  const [aiInfoOpen, setAiInfoOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [plannedSetLabel, setPlannedSetLabel] = useState<string | null>(null);
  const [ytResults, setYtResults] = useState<YouTubeSearchResult[]>([]);
  const djHistory = useDjHistory();

  const [extraTrackIds, setExtraTrackIds] = useState<string[]>([]);
  const [libQuery, setLibQuery] = useState('');
  const [catalogSet, setCatalogSet] = useState<CuratedCatalogTrack[]>([]);
  const [catalogIndex, setCatalogIndex] = useState(0);
  const [catalogEpoch, setCatalogEpoch] = useState(0);
  const [catalogPlaying, setCatalogPlaying] = useState(false);
  const [catalogActuallyPlaying, setCatalogActuallyPlaying] = useState(false);
  const [playHookOnly, setPlayHookOnly] = useState(true);
  const djPrefs = useDjPrefs();
  const crossfadeOn = djPrefs.crossfade;
  const [shuffleFlash, setShuffleFlash] = useState(false);
  const hookOverrides = useHookOverrides();
  const activeTimeRef = useRef(0);
  const activeSeekRef = useRef<((sec: number) => void) | null>(null);
  const playRefs = useRef(new Map<string, { current: (() => boolean) | null }>());
  const lastCuratedPlayRef = useRef('');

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

  // Effective hook range for a song: the user's saved custom IN/OUT wins over
  // the catalog default (and only applies while playing in Hook mode).
  const hookFor = (t: CuratedCatalogTrack): { entrySec: number; exitSec: number; custom: boolean } => {
    const baseEntry = Math.max(0, Math.round(t.entrySec));
    const fallbackExit = t.exitSec > 0 ? t.exitSec : t.durationSec;
    const baseExit = Math.max(baseEntry + 1, Math.round(fallbackExit));
    const override = hookOverrides[t.songId];
    if (override) return { entrySec: override.entrySec, exitSec: Math.max(override.entrySec + 1, override.exitSec), custom: true };
    return { entrySec: baseEntry, exitSec: baseExit, custom: false };
  };

  // Load Vispr handpicked curated sets.
  useEffect(() => {
    if (!djOpen) return;
    let cancelled = false;
    setCatalogLoading(true);
    loadCuratedCatalog()
      .then((data) => { if (!cancelled) { setCatalogSets(data.sets); setCatalogSongs((data as any).songs ?? []); } })
      .catch(() => { /* ignore */ })
      .finally(() => { if (!cancelled) setCatalogLoading(false); });
    return () => { cancelled = true; };
  }, [djOpen]);

  // Vinyl intro on open, and always land on step 1 when DJ opens.
  useEffect(() => {
    if (!djOpen) { setIntroPhase('vinyl'); setAiInfoOpen(false); setHistoryOpen(false); return; }
    setStep('vibe');
    setIntroPhase('vinyl');
    const t = window.setTimeout(() => setIntroPhase('ready'), 1200);
    return () => window.clearTimeout(t);
  }, [djOpen]);

  useEffect(() => {
    if (!djOpen) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      if (aiInfoOpen) { setAiInfoOpen(false); return; }
      if (historyOpen) { setHistoryOpen(false); return; }
      closeDj();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [djOpen, aiInfoOpen, historyOpen, closeDj]);



  const category = categoryFor(categoryId);
  const libraryEmpty = (status !== 'ready' || tracks.length === 0) && catalogSets.length === 0 && !catalogLoading;
  const estimatedMinutes = session
    ? Math.max(1, Math.round(session.trackIds.reduce((sum, id) => sum + ((byId[id]?.duration ?? 0) > 0 ? (byId[id]!.duration ?? 0) / 60 : 3.5), 0)))
    : 0;

  const SET_RULES: Record<string, string[]> = {
    party: ['punjabi-party', 'hindi-dance', 'generic-punjabi-party', 'generic-hindi-punjabi', 'generic-hindi-dance', 'punjabi-wedding', 'diwali'],
    workout: ['punjabi-gym', 'punjabi-party', 'hindi-dance', 'english-edm', 'generic-punjabi-party'],
    drive: ['hindi-retro', 'english-pop', 'hindi-romantic', 'generic-english-pop', 'generic-hindi-retro'],
    throwbacks: ['hindi-retro', 'generic-hindi-retro', 'diwali'],
    chill: ['hindi-romantic', 'hindi-sufi', 'english-pop', 'generic-english-pop'],
    focus: ['hindi-sufi', 'hindi-romantic', 'english-pop', 'generic-english-pop'],
    sleep: ['hindi-romantic', 'hindi-sufi'],
    sad: ['hindi-romantic', 'hindi-sufi'],
  };

  const setsForCategory = (catId: string, sets: CuratedSet[]): CuratedSet[] => {
    const prefs = SET_RULES[catId.toLowerCase()] ?? [];
    const picked: CuratedSet[] = [];
    const seen = new Set<string>();
    const norm = (id: string) => id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    for (const p of prefs) {
      const found = sets.find((x) => x.id === p);
      if (found && !seen.has(norm(found.id))) { picked.push(found); seen.add(norm(found.id)); }
    }
    // always offer all-in-one as an option at the end (deduped)
    for (const extraId of ['all-in-one', 'all in one']) {
      const found = sets.find((x) => norm(x.id) === norm(extraId));
      if (found && !seen.has(norm(found.id))) { picked.push(found); seen.add(norm(found.id)); }
    }
    // de-dupe by normalized label too (hides duplicate generic variants like "all in one")
    const byLabel = new Set<string>();
    return picked.filter((x) => {
      const k = norm(x.label);
      if (byLabel.has(k)) return false;
      byLabel.add(k);
      return true;
    });
  };

  const matchSetForCategory = (catId: string, sets: CuratedSet[]): CuratedSet | null => {
    const filtered = setsForCategory(catId, sets);
    return filtered[0] ?? null;
  };

  const activeCatalogSet = useMemo(() => {
    if (catalogSets.length === 0) return null;
    const explicit = selectedSetIds.length > 0 ? catalogSets.find((x) => selectedSetIds.includes(x.id)) : null;
    return explicit ?? matchSetForCategory(categoryId, catalogSets);
  }, [catalogSets, selectedSetIds, categoryId]);

  const catalogByYoutubeId = useMemo(() => {
    const map = new Map<string, CuratedCatalogTrack>();
    for (const t of catalogSongs) {
      if (t.youtubeId && !map.has(t.youtubeId)) map.set(t.youtubeId, t);
    }
    for (const set of catalogSets) {
      for (const t of set.tracks) {
        if (t.youtubeId && !map.has(t.youtubeId)) map.set(t.youtubeId, t);
      }
    }
    return map;
  }, [catalogSets, catalogSongs]);

  useEffect(() => {
    if (catalogSets.length === 0) return;
    const match = matchSetForCategory(categoryId, catalogSets);
    if (match) {
      setSelectedSetIds([match.id]);
      setCatalogSet([]);
      setCatalogIndex(0);
      setCatalogPlaying(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryId, catalogSets.length]);

  // Record curated (YouTube) DJ track plays once per track start, feeding both
  // PostHog and the local daily listening ledger (the main player records the
  // generated local-library DJ sets itself).
  useEffect(() => {
    if (!djOpen || step !== 'set' || !catalogActuallyPlaying) return;
    const t = catalogSet[catalogIndex];
    if (!t) return;
    const key = `${catalogEpoch}:${catalogIndex}:${t.songId}`;
    if (lastCuratedPlayRef.current === key) return;
    lastCuratedPlayRef.current = key;
    const cat = categoryFor(categoryId);
    const info = {
      id: t.songId,
      title: t.title,
      artist: t.artist,
      album: cat.label,
      duration: t.durationSec,
      genre1: t.subtype || undefined,
      language: t.language || undefined,
      tags: t.tags,
    };
    const contextName = `DJ · ${activeCatalogSet?.label ?? cat.label}`;
    ledgerRecordPlay(info, 'dj_curated');
    trackEvent('track_play', {
      ...trackInfo(info),
      trigger: 'dj_curated',
      source_surface: 'dj_curated',
      context_name: contextName,
      context_type: 'dj',
      queue_length: catalogSet.length,
      queue_index: catalogIndex,
      shuffle: false,
      repeat: 'off',
      crossfade: crossfadeOn,
      hook_mode: playHookOnly && !t.playFull,
      video_id: t.youtubeId,
      played_at_hour: new Date().getHours(),
      day_of_week: new Date().getDay(),
    });
  }, [djOpen, step, catalogActuallyPlaying, catalogIndex, catalogEpoch, catalogSet, categoryId, activeCatalogSet, crossfadeOn, playHookOnly]);

  const libraryToCatalogTracks = (ids: string[]): CuratedCatalogTrack[] => {
    const out: CuratedCatalogTrack[] = [];
    for (const id of ids) {
      const t = byId[id];
      if (!t) continue;
      const yt = youtubeIdOfTrack(t);
      if (!yt) continue;
      out.push({
        songId: `lib-${t.id}`,
        title: t.title || 'Unknown',
        artist: t.artist || 'Unknown Artist',
        youtubeId: yt,
        durationSec: t.duration || 0,
        entrySec: 0,
        exitSec: 0,
        playFull: true,
        era: String(t.year ?? ''),
        language: t.language ?? '',
        subtype: t.genre1 ?? '',
        energy: 5,
        tags: [],
        style: 'library',
      });
    }
    return out;
  };

  const vibeSongMatches = (catId: string, t: CuratedCatalogTrack): boolean => {
    const lang = t.language.toLowerCase();
    const sub = t.subtype.toLowerCase();
    const rules: Record<string, { langs?: string[]; subs?: string[] }> = {
      party: { langs: ['hindi', 'punjabi'], subs: ['dance', 'party', 'hiphop', 'wedding', 'pop', 'punjabi'] },
      workout: { langs: ['hindi', 'punjabi', 'english'], subs: ['gym', 'dance', 'party', 'hiphop', 'edm'] },
      drive: { langs: ['hindi', 'english', 'punjabi'], subs: ['retro', 'romantic', 'pop', 'dance', 'sufi'] },
      throwbacks: { langs: ['hindi'], subs: ['retro'] },
      chill: { langs: ['hindi', 'english'], subs: ['romantic', 'sufi', 'pop', 'retro'] },
      focus: { langs: ['hindi', 'english'], subs: ['sufi', 'romantic', 'pop', 'retro'] },
      sleep: { langs: ['hindi', 'english'], subs: ['romantic', 'sufi'] },
      sad: { langs: ['hindi', 'english'], subs: ['romantic', 'sufi'] },
    };
    const r = rules[catId.toLowerCase()];
    if (!r) return true;
    const langOk = !r.langs || r.langs.includes(lang);
    const subOk = !r.subs || r.subs.includes(sub);
    // for throwbacks/sad/sleep be stricter
    if (catId === 'throwbacks') return lang === 'hindi' && sub === 'retro';
    if (catId === 'sad' || catId === 'sleep') return langOk && subOk;
    return langOk && subOk;
  };

  const buildSetTracks = (setIds: string[]): CuratedCatalogTrack[] => {
    const ids = setIds.length > 0 ? setIds : (activeCatalogSet ? [activeCatalogSet.id] : []);
    const picked = ids.map((id) => catalogSets.find((x) => x.id === id)).filter(Boolean) as CuratedSet[];
    const seen = new Set<string>();
    const base: CuratedCatalogTrack[] = [];
    for (const set of picked) {
      for (const t of set.tracks) { if (seen.has(t.songId)) continue; seen.add(t.songId); base.push(t); }
    }
    // expand from full master song pool (much more than 30) but only vibe-matching
    const pool = catalogSongs.length > 0 ? catalogSongs : catalogSets.flatMap((x) => x.tracks);
    const extra: CuratedCatalogTrack[] = [];
    for (const t of pool) {
      if (seen.has(t.songId)) continue;
      if (!vibeSongMatches(categoryId, t)) continue;
      seen.add(t.songId);
      extra.push(t);
    }
    const extrasFromLib = libraryToCatalogTracks(extraTrackIds);
    for (const t of extrasFromLib) { if (!seen.has(t.songId)) { seen.add(t.songId); base.push(t); } }
    return [...base, ...extra];
  };

  const curatedHistoryTitle = (ids: string[]): string => {
    if (ids.length > 1) return `${ids.length} sets mixed`;
    return catalogSets.find((x) => x.id === ids[0])?.label || category.label;
  };

  const recordLibraryHistory = (nextSession: DjSession | null): void => {
    if (!nextSession || nextSession.trackIds.length === 0) return;
    const lib = useLibrary.getState().byId;
    const youtubeIds: string[] = [];
    const youtubeTracks: CuratedCatalogTrack[] = [];
    for (const id of nextSession.trackIds) {
      const yt = youtubeIdOfTrack(lib[id]);
      if (!yt) continue;
      youtubeIds.push(yt);
      const resolved = catalogByYoutubeId.get(yt) ?? libraryToCatalogTracks([id])[0];
      if (resolved) youtubeTracks.push(resolved);
    }
    // YouTube-backed library sets can be replayed through the fast curated
    // player; local-file-only sets keep their session snapshot as fallback.
    const allYoutube = youtubeTracks.length === nextSession.trackIds.length && youtubeTracks.length > 0;
    recordDjHistory({
      title: nextSession.label,
      kind: 'library',
      youtubeIds,
      tracks: allYoutube ? youtubeTracks : undefined,
      session: nextSession,
      categoryId: nextSession.categoryId,
    });
  };

  const resolveHistoryTracks = (entry: DjHistoryEntry): CuratedCatalogTrack[] => {
    const stored = entry.tracks ?? [];
    const ids = entry.youtubeIds.length > 0
      ? entry.youtubeIds
      : stored.map((t) => t.youtubeId).filter(Boolean);
    if (ids.length === 0) return [];
    const known = new Map<string, CuratedCatalogTrack>();
    for (const t of stored) {
      if (t.youtubeId && !known.has(t.youtubeId)) known.set(t.youtubeId, t);
    }
    for (const [id, t] of catalogByYoutubeId) {
      if (!known.has(id)) known.set(id, t);
    }
    if (ids.some((id) => !known.has(id))) {
      for (const t of Object.values(useLibrary.getState().byId)) {
        const yt = youtubeIdOfTrack(t);
        if (!yt || known.has(yt)) continue;
        const converted = libraryToCatalogTracks([t.id])[0];
        if (converted) known.set(yt, converted);
      }
    }
    return ids.map((id) => known.get(id) ?? {
      songId: `yt-${id}`,
      title: 'YouTube track',
      artist: 'YouTube',
      youtubeId: id,
      durationSec: 0,
      entrySec: 0,
      exitSec: 0,
      playFull: true,
      era: '',
      language: '',
      subtype: '',
      energy: 5,
      tags: [],
      style: 'youtube',
    });
  };

  const restoreHistoryEntry = (entry: DjHistoryEntry): void => {
    haptic('medium');
    const resolved = resolveHistoryTracks(entry);
    if (resolved.length > 0 && resolved.length >= entry.songCount) {
      setStageSource('catalog');
      setSelectedSetIds(entry.setIds ?? []);
      setPlannedSetLabel(entry.kind === 'planned' ? `Planned: ${entry.title}` : entry.title);
      setCatalogSet(resolved);
      setCatalogIndex(0);
      setCatalogEpoch((e) => e + 1);
      setCatalogPlaying(false);
      setCatalogActuallyPlaying(false);
    } else if (entry.session) {
      // Restored library sessions keep their saved order, labels and reasons.
      // A snapshot taken mid-generation should not leave a spinner with no job.
      const wasRefining = entry.session.refinement === 'refining';
      setStageSource('library');
      setSelectedSetIds([]);
      setPlannedSetLabel(null);
      setCatalogSet([]);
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
    showToast('Set restored from history');
  };

  const applyCatalogSet = (setIds?: string[], opts?: { record?: boolean }): void => {
    const ids = setIds && setIds.length > 0 ? setIds : (selectedSetIds.length > 0 ? selectedSetIds : (activeCatalogSet ? [activeCatalogSet.id] : []));
    if (ids.length === 0) return;
    setStageSource('catalog');
    setPlannedSetLabel(null);
    setSelectedSetIds(ids);
    const tracksBuilt = shuffleTracks(buildSetTracks(ids));
    setCatalogSet(tracksBuilt);
    setCatalogIndex(0);
    setCatalogEpoch((e) => e + 1);
    setCatalogPlaying(false);
    setCatalogActuallyPlaying(false);
    if (opts?.record !== false && tracksBuilt.length > 0) {
      recordDjHistory({
        title: curatedHistoryTitle(ids),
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

  const goToStep = (next: 'vibe' | 'refine' | 'set'): void => {
    if (next === step) return;
    haptic('selection');
    setStep(next);
  };

  // Keep the active track (and its index) in place when the queue is reordered.
  const applyCatalogOrder = (nextOrder: CuratedCatalogTrack[]): void => {
    if (nextOrder.length !== catalogSet.length) return;
    const activeId = catalogSet[catalogIndex]?.songId;
    setCatalogSet(nextOrder);
    if (activeId) {
      const nextIndex = nextOrder.findIndex((t) => t.songId === activeId);
      if (nextIndex >= 0 && nextIndex !== catalogIndex) setCatalogIndex(nextIndex);
    }
  };

  const handleReorderTracks = (nextIds: string[]): void => {
    if (catalogSet.length === 0) return;
    const bySong = new Map(catalogSet.map((t) => [t.songId, t]));
    const next = nextIds
      .map((id) => bySong.get(id))
      .filter((t): t is CuratedCatalogTrack => Boolean(t));
    if (next.length !== catalogSet.length) return;
    const fromIndex = catalogSet.findIndex((t, i) => t.songId !== next[i]?.songId);
    const movedId = fromIndex >= 0 ? catalogSet[fromIndex].songId : undefined;
    const toIndex = movedId ? next.findIndex((t) => t.songId === movedId) : -1;
    if (fromIndex >= 0 && toIndex >= 0) {
      trackEvent('dj_queue_reordered', {
        method: 'drag',
        from_index: fromIndex,
        to_index: toIndex,
        track_count: next.length,
      });
    }
    applyCatalogOrder(next);
  };

  const moveCatalogTrack = (from: number, delta: number): void => {
    const to = from + delta;
    if (from < 0 || to < 0 || from >= catalogSet.length || to >= catalogSet.length) return;
    const next = [...catalogSet];
    [next[from], next[to]] = [next[to], next[from]];
    haptic('light');
    trackEvent('dj_queue_reordered', { method: 'keyboard', from_index: from, to_index: to, track_count: next.length });
    applyCatalogOrder(next);
  };

  // Up Next reorder: SortableJS handles touch dragging with a GPU-friendly
  // fallback clone and smooth sibling transforms. Motion's Reorder was too
  // heavy for large queues on phones.
  const upNextListRef = useRef<HTMLOListElement | null>(null);
  const reorderHandlerRef = useRef(handleReorderTracks);
  reorderHandlerRef.current = handleReorderTracks;
  const upNextHasRows = djOpen && step === 'set' && catalogSet.length > 0;
  useEffect(() => {
    const list = upNextListRef.current;
    if (!upNextHasRows || !list) return;
    const sortable = Sortable.create(list, {
      animation: 180,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      handle: '.dj-drag-handle',
      draggable: '.dj-upnext-item',
      forceFallback: true,
      fallbackOnBody: true,
      fallbackTolerance: 3,
      fallbackClass: 'dj-sortable-fallback',
      ghostClass: 'dj-sortable-ghost',
      chosenClass: 'dj-sortable-chosen',
      dragClass: 'dj-sortable-drag',
      swapThreshold: 0.65,
      invertSwap: false,
      touchStartThreshold: 4,
      scroll: true,
      scrollSensitivity: 80,
      scrollSpeed: 16,
      bubbleScroll: true,
      delay: 0,
      delayOnTouchOnly: false,
      onStart: () => {
        haptic('medium');
        document.body.classList.add('dj-reordering');
      },
      onEnd: (evt) => {
        document.body.classList.remove('dj-reordering');
        const { oldIndex, newIndex } = evt;
        if (oldIndex == null || newIndex == null || oldIndex === newIndex) return;
        const nextIds = Array.from(list.children)
          .map((el) => (el as HTMLElement).getAttribute('data-song-id'))
          .filter((id): id is string => Boolean(id));
        reorderHandlerRef.current(nextIds);
        haptic('success');
      },
    });
    return () => {
      document.body.classList.remove('dj-reordering');
      sortable.destroy();
    };
  }, [upNextHasRows]);

  // Mirror buildSetTracks so the set picker shows the real expanded count
  // (curated set + matching master-pool songs + added library songs), not the
  // catalog's raw per-set list length.
  const setPillCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const set of catalogSets) counts.set(set.id, buildSetTracks([set.id]).length);
    return counts;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogSets, catalogSongs, categoryId, extraTrackIds, byId]);

  const runAiPlan = async (): Promise<void> => {
    const request = planPrompt.trim();
    if (!request || planBusy) return;
    setPlanBusy(true);
    setPlanStage('reading');
    setPlanError(null);
    setPlanResult(null);
    setYtResults([]);
    try {
      // 1) Understand/validate request before any external/model call.
      const intent = parseDjIntent(request);
      setPlanIntent(intent);
      if (!intent.valid) {
        setPlanError(intent.reason || 'Invalid request.');
        return;
      }

      // 2) Optional external discovery: server-side router picks YouTube search,
      //    Google search (YouTube results), or Gemini Google Search grounding resolved to YouTube IDs
      //    when the request asks for recent/seasonal/online songs. Only single-song results are accepted.
      let externalCandidates: DjPlanCandidate[] = [];
      if (intent.needsExternalSearch) {
        setPlanStage('searching');
        const outcome = await discoverSongs(intent.searchQuery || intent.normalizedRequest, {
          request: intent.normalizedRequest,
          recency: intent.recency ?? undefined,
          limit: 8,
        });
        const results = outcome.results;
        if (outcome.error) {
          // Keep going with local/catalog planning; show one short, non-technical note.
          setPlanError('Online search unavailable. Using saved songs.');
        } else {
          setYtResults(results);
          externalCandidates = results.map((r) => ({
            id: 'yt:' + r.videoId,
            title: r.title,
            artist: r.artist || 'YouTube',
            language: intent.constraints.language || '',
            era: 'recent',
            subtype: 'youtube-search',
            mood: intent.constraints.mood || '',
            energy: undefined,
            duration_sec: undefined,
            source: 'catalog' as const,
            familiarity: 'new',
          }));
        }
      }
      setPlanStage('building');

      // 3) Build eligible candidates only from local library + repo-owned catalog (+ explicit discovery results if requested).
      const libraryCandidates: DjPlanCandidate[] = tracks.map((t) => ({
        id: t.id,
        title: t.title,
        artist: t.artist,
        language: t.language ?? (t as any).meta?.language ?? '',
        era: String(t.year ?? ''),
        subtype: t.genre2 ?? t.genre ?? '',
        mood: (t as any).mood ?? '',
        energy: undefined,
        duration_sec: Math.round(t.duration || 0),
        source: 'library' as const,
      }));
      const catalogCandidates: DjPlanCandidate[] = catalogSongs.map((s) => ({
        id: s.songId,
        title: s.title,
        artist: s.artist,
        language: s.language,
        era: s.era,
        subtype: s.subtype,
        mood: s.style || '',
        energy: s.energy,
        duration_sec: s.durationSec,
        source: 'catalog' as const,
      }));
      // Discovery results go first so the 60-candidate cap never drops them when
      // the catalog/library is large; they remain ordinary planner candidates.
      const candidates = mergePlannerCandidates(externalCandidates, libraryCandidates, catalogCandidates, 60);
      if (candidates.length < 2) {
        setPlanError('Not enough eligible candidates. Add local tracks, load catalog, or use YouTube search.');
        return;
      }

      // 4) Constrained planner (LLM when available, deterministic fallback otherwise).
      const result = await planDjSet({ request: intent.normalizedRequest, candidates, limit: 12, constraints: intent.constraints });
      setPlanResult(result);
      setPlanStage('done');
      trackEvent('dj_plan_requested', { source: result.source, candidate_count: candidates.length, track_count: result.track_ids.length, used_youtube_search: intent.needsExternalSearch });
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Could not plan set.');
    } finally {
      setPlanBusy(false);
    }
  };
  const applyAiPlan = (): void => {
    if (!planResult) return;
    const libraryIds = new Set(tracks.map((t) => t.id));
    const catalogIds = new Set(catalogSongs.map((s) => s.songId));
    const ytById = new Map(ytResults.map((r) => ['yt:' + r.videoId, r] as const));
    const chosenLibrary = planResult.track_ids.filter((id) => libraryIds.has(id));
    const chosenCatalog = planResult.track_ids.filter((id) => catalogIds.has(id));
    const chosenYt = planResult.track_ids.filter((id) => ytById.has(id));

    // If the plan mixes in catalog/YouTube tracks, build a reviewable YouTube set.
    // Discovered results become curated tracks via their real YouTube video IDs.
    if (chosenCatalog.length > 0 || chosenYt.length > 0) {
      const mixed = buildPlannedCuratedSet(
        planResult.track_ids,
        catalogSongs,
        ytResults,
        planIntent?.constraints.language || '',
      );
      if (mixed.length > 0) {
        const promptText = planPrompt.trim();
        setStageSource('catalog');
        setSelectedSetIds([]);
        setPlannedSetLabel('Planned: ' + (promptText.slice(0, 48) || 'AI plan'));
        setCatalogSet(mixed);
        setCatalogIndex(0);
        setCatalogEpoch((e) => e + 1);
        setCatalogPlaying(false);
        setCatalogActuallyPlaying(false);
        recordDjHistory({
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
        label: "Planned: " + (planPrompt.trim().slice(0, 40) || "AI plan"),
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
      recordLibraryHistory(plannedSession);
      setStep('set');
      return;
    }
    setPlanError('The plan did not match available candidates. Try again.');
  };

  if (!djOpen) return null;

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
        const prevOrder = catalogSet.map((t) => t.songId).join('|');
        setCatalogSet(shuffleTracks(catalogSet, (arr) => arr.map((t) => t.songId).join('|') === prevOrder));
        setCatalogIndex(0);
        setCatalogEpoch((e) => e + 1);
        setCatalogPlaying(false);
        setCatalogActuallyPlaying(false);
      }
      setCatalogActuallyPlaying(false);
      setCatalogPlaying(true);
      showToast('Playing curated set');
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
      const tracks = useLibrary.getState().byId ? session.trackIds.map((id) => useLibrary.getState().byId[id]).filter((t) => !!t) : [];
      if (tracks.length > 0) {
        setStageSource('library');
        recordLibraryHistory(session);
        const prevIds = tracks.map((t) => t.id).join('|');
        usePlayer.getState().playTracks(
          shuffleTracks(tracks, (arr) => arr.map((t) => t.id).join('|') === prevIds),
          0,
          `DJ · ${session.label}`,
          'dj'
        );
        showToast('DJ set started playing');
      }
    }
  };
  const playLastSet = (): void => {
    haptic('medium');
    const entry = djHistory[0];
    if (!entry) {
      showToast('No previous set yet');
      return;
    }
    const resolved = resolveHistoryTracks(entry);
    // Every song has a YouTube id (curated, AI-plan, or YT-backed library set):
    // play it through the fast curated player just like a curated set.
    if (resolved.length > 0 && resolved.length >= entry.songCount) {
      setStageSource('catalog');
      setSelectedSetIds(entry.setIds ?? []);
      setPlannedSetLabel(entry.kind === 'planned' ? `Planned: ${entry.title}` : entry.title);
      setCatalogSet(resolved);
      setCatalogIndex(0);
      setCatalogEpoch((e) => e + 1);
      setCatalogActuallyPlaying(false);
      setCatalogPlaying(true);
      setStep('set');
      setHistoryOpen(false);
      showToast('Playing last set');
      trackEvent('dj_history_played', { kind: entry.kind, track_count: resolved.length, source: 'youtube' });
      return;
    }
    // Local-file sets (no YouTube ids) still play through the main audio player.
    const session = entry.session;
    if (session) {
      const lib = useLibrary.getState().byId;
      const localTracks = session.trackIds.map((id) => lib[id]).filter((t): t is Track => Boolean(t));
      if (localTracks.length === 0) {
        showToast('Songs from this set are no longer in your library');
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
      setCatalogSet([]);
      setCatalogPlaying(false);
      setCatalogActuallyPlaying(false);
      setStep('set');
      setHistoryOpen(false);
      usePlayer.getState().playTracks(localTracks, 0, `DJ · ${session.label}`, 'dj');
      showToast('Playing last set');
      trackEvent('dj_history_played', { kind: entry.kind, track_count: localTracks.length, source: 'library' });
      return;
    }
    showToast('This set can no longer be played');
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
        const built = shuffleTracks(buildSetTracks(ids), (arr) =>
          arr.length === catalogSet.length && arr.every((t, i) => t.songId === catalogSet[i]?.songId)
        );
        setCatalogSet(built);
        setCatalogIndex(0);
        setCatalogEpoch((e) => e + 1);
        setCatalogActuallyPlaying(false);
        // Touch browsers block unmuted autoplay that happens after an async
        // timeout; let the user tap Play (a real gesture) so audio is audible.
        setCatalogPlaying(!isTouchDevice());
        setIsGenerating(false);
        if (built.length > 0) {
          recordDjHistory({
            title: curatedHistoryTitle(ids),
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
      recordLibraryHistory(useDj.getState().session);
      setIsGenerating(false);
    }, 220);
  };
  const regenerateWithSkeleton = (): void => {
    haptic('medium');
    setIsGenerating(true);
    window.setTimeout(() => {
      if (catalogSets.length > 0) {
        const keep = selectedSetIds[0] || activeCatalogSet?.id; const others = catalogSets.filter((x) => x.id !== keep);
        const next = others.length > 0 ? others[Math.floor(Math.random() * others.length)] : activeCatalogSet;
        applyCatalogSet(next ? [next.id] : undefined); setIsGenerating(false); return;
      }
      setStageSource('library');
      regenerate();
      recordLibraryHistory(useDj.getState().session);
      setIsGenerating(false);
    }, 180);
  };

  const activeTrack = catalogSet[catalogIndex];
  const activeHookRange = activeTrack ? hookFor(activeTrack) : null;
  const activeUsesHook = Boolean(activeTrack && playHookOnly && !activeTrack.playFull);
  // A restored/planned YouTube set can render the catalog stage even when the
  // curated catalog fetch failed (library-imported or history-snapshot tracks).
  const catalogStageActive = stageSource === 'catalog' && (catalogSets.length > 0 || catalogSet.length > 0);
  return (
    <div className="dj-overlay dj-overlay-v2" role="dialog" aria-modal="true" aria-label="DJ" style={{ ['--dj-vibe' as any]: (category as any).solid || '#C8FF00E6', ['--dj-fg' as any]: '#F5F2ED', ['--dj-muted' as any]: 'rgba(245,242,237,0.72)', ['--dj-surface' as any]: 'rgba(255,255,255,0.07)', ['--dj-surface-strong' as any]: 'rgba(255,255,255,0.14)', ['--dj-border' as any]: 'rgba(255,255,255,0.14)' }}>
      <div className="dj-v2-bg" aria-hidden="true" />
      <AnimatePresence>
        {introPhase === 'vinyl' && (
          <motion.div className="dj-vinyl-intro" aria-label="Starting DJ" role="status" initial={{ opacity: 1 }} exit={{ opacity: 0, scale: 1.04 }} transition={{ duration: 0.45, ease: 'easeOut' }}>
            <motion.div className="dj-vinyl-disc" initial={{ scale: 0.2, rotate: -40, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} exit={{ scale: 1.4, opacity: 0 }} transition={{ type: 'spring', stiffness: 180, damping: 18 }}>
              <div className="dj-vinyl-grooves" />
              <div className="dj-vinyl-label"><SparklesIcon size={30} /></div>
              <div className="dj-vinyl-hole" />
            </motion.div>
            <motion.p className="dj-vinyl-intro-text" initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.15 }}>DJ</motion.p>
            <motion.p className="dj-vinyl-intro-sub" initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.25 }}>Mixing your set</motion.p>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="dj-shell">
        <header className="dj-header">
          <button className="dj-exit-btn" onClick={closeDj} aria-label="Exit DJ and return to your music">
            <ChevronLeftIcon size={22} />
            <span>Exit DJ</span>
          </button>
          <div className="dj-brand">
            <span className="dj-brand-mark" aria-hidden="true"><SparklesIcon size={18} /></span>
            <div>
              <div className="dj-brand-title">DJ</div>
              <div className="dj-brand-sub">Build a set for the moment</div>
            </div>
          </div>
          <button
            type="button"
            className="dj-history-btn"
            aria-label={`DJ set history${djHistory.length > 0 ? `, ${djHistory.length} saved` : ''}`}
            onClick={() => { haptic('light'); setAiInfoOpen(false); setHistoryOpen(true); }}
          >
            <HistoryIcon size={18} />
            <span className="dj-history-label">History</span>
            {djHistory.length > 0 && <span className="dj-history-badge" aria-hidden="true">{djHistory.length}</span>}
          </button>
        </header>

        <div className="dj-scroll">
          {libraryEmpty ? (
            <div className="dj-empty-state">
              <div className="dj-empty-icon"><MusicNoteIcon size={38} /></div>
              <h2>{status === 'loading' ? 'Loading your library.' : 'DJ needs music to work with'}</h2>
              <p>{status === 'loading' ? 'Your local music library is still loading.' : 'Import songs, connect your music folder, or load the demo library. You can also start from curated sets and discovered songs.'}</p>
              <div className="dj-empty-actions">
                <button
                  type="button"
                  className="ds-btn ds-btn-primary"
                  disabled={demoLoading || status === 'loading'}
                  onClick={() => {
                    if (demoLoading) return;
                    setDemoLoading(true);
                    void seedDemoLibrary()
                      .then((res) => showToast(res.added > 0 ? 'Demo library loaded' : 'Demo library is already in your library'))
                      .catch(() => showToast('Could not load the demo library'))
                      .finally(() => setDemoLoading(false));
                  }}
                >
                  {demoLoading ? <SpinnerIcon size={16} /> : <SparklesIcon size={16} />} {demoLoading ? 'Preparing demo tracks…' : `Load Demo Library (${DEMO_TRACK_COUNT} tracks)`}
                </button>
                <button className="ds-btn ds-btn-glass" onClick={closeDj}><ChevronLeftIcon size={18} /> Back to music</button>
              </div>
            </div>
          ) : (
            <div className="dj-layout">
              <div style={{ gridColumn: '1 / -1' }}>
                <div className="dj-steps" aria-label="DJ steps">
                  <button type="button" className={`dj-step-pill ${step === 'vibe' ? 'is-active' : 'is-done'}`} onClick={() => goToStep('vibe')}><span className="dj-step-num">1</span> Pick vibe</button>
                  <button type="button" className={`dj-step-pill ${step === 'refine' ? 'is-active' : step === 'set' ? 'is-done' : ''}`} onClick={() => goToStep('refine')}><span className="dj-step-num">2</span> Pick sets</button>
                  <button type="button" className={`dj-step-pill ${step === 'set' ? 'is-active' : ''}`} onClick={() => { if (session) goToStep('set'); else generateAndOpenSet(); }}><span className="dj-step-num">3</span> Your set</button>
                </div>
              </div>

              <aside className="dj-setup" aria-label="Customize your set" style={{ display: step === 'set' ? 'none' : undefined }}>
                {step === 'vibe' && (
                  <BorderBeam
                    className="dj-ai-beam"
                    size="md"
                    colorVariant="colorful"
                    strength={0.9}
                    active={planBusy}
                    theme="dark"
                    borderRadius={18}
                    duration={1.8}
                  >
                    <section className="dj-panel dj-ai-panel" aria-label="Plan with AI (optional)">
                      <div className="dj-panel-heading dj-ai-heading">
                        <span className="dj-step">AI</span>
                        <h2>Plan with AI <span className="dj-ai-optional">(optional)</span></h2>
                        <button
                          type="button"
                          className="dj-ai-info-btn"
                          aria-label="How Plan with AI works"
                          onClick={() => setAiInfoOpen(true)}
                        >
                          <InfoIcon size={16} />
                        </button>
                      </div>
                      <div className="dj-ai-row">
                        <input
                          aria-label="Describe your DJ set"
                          value={planPrompt}
                          onChange={(e) => setPlanPrompt(e.target.value)}
                          placeholder="Hindi party, mostly familiar, about 30 minutes, build the energy"
                          style={{ flex: '1 1 170px', minWidth: 0, padding: '10px 12px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.14)', background: 'rgba(255,255,255,0.06)', color: 'inherit' }}
                        />
                        <button type="button" className="ds-btn ds-btn-glass" onClick={() => void runAiPlan()} disabled={planBusy || !planPrompt.trim()}>
                          {planBusy ? 'Planning...' : 'Plan with AI'}
                        </button>
                        {planResult && planResult.track_ids.length > 0 && !planBusy && <button type="button" className="ds-btn ds-btn-primary" onClick={applyAiPlan}>Apply plan</button>}
                      </div>
                      {planBusy && (
                        <div className="dj-ai-stages" role="status" aria-label="AI planning stages">
                          {AI_PLAN_STAGES.map((stage) => {
                            const currentIdx = AI_PLAN_STAGES.findIndex((s) => s.key === planStage);
                            const idx = AI_PLAN_STAGES.findIndex((s) => s.key === stage.key);
                            const state = idx < currentIdx ? 'is-done' : idx === currentIdx ? 'is-active' : '';
                            return (
                              <span key={stage.key} className={`dj-ai-stage ${state}`}>
                                {stage.label}
                              </span>
                            );
                          })}
                        </div>
                      )}
                      {planError && <p className="dj-ai-error" role="alert">{planError}</p>}
                      {planResult && !planBusy && (
                        <p className={`dj-ai-result ${planResult.track_ids.length > 0 ? 'is-ready' : 'is-empty'}`} role="status">
                          {planResult.track_ids.length > 0
                            ? `${planResult.track_ids.length} ${planResult.track_ids.length === 1 ? 'track' : 'tracks'} ready`
                            : 'No matching songs found. Try another description.'}
                        </p>
                      )}
                    </section>
                  </BorderBeam>
                )}
                {step === 'vibe' && (
                  <section className="dj-panel">
                    <div className="dj-panel-heading dj-vibe-heading">
                      <span className="dj-step">1</span>
                      <div className="dj-vibe-heading-copy">
                        <h2>Pick a vibe</h2>
                        <p>Choose the mood. Then pick sets and songs on the next step.</p>
                      </div>
                      <button
                        type="button"
                        className="dj-play-last-btn"
                        onClick={playLastSet}
                        disabled={!djHistory[0]}
                        title={djHistory[0] ? `Play ${djHistory[0].title}` : 'No previous set yet'}
                      >
                        <PlayIcon size={15} />
                        <span>Play last set</span>
                      </button>
                    </div>
                    <div className="dj-category-grid" role="group" aria-label="Vibe categories">
                      {DJ_CATEGORIES.map((c) => (
                        <button key={c.id} type="button" className={`dj-category-card ${categoryId === c.id ? 'active' : ''}`} onClick={() => { haptic('selection'); setCategory(c.id); }} aria-pressed={categoryId === c.id} style={{ '--dj-card-gradient': c.gradient } as React.CSSProperties}>
                          <span className="dj-category-dot" aria-hidden="true" />
                          <span className="dj-category-text"><strong>{c.label}</strong><small>{c.tagline}</small></span>
                        </button>
                      ))}
                    </div>
                    <p className="dj-category-desc">{category.description}</p>
                    <div className="dj-step-actions">
                      <button type="button" className="ds-btn ds-btn-primary" onClick={() => goToStep('refine')}>Next: pick sets</button>
                      <button type="button" className="ds-btn ds-btn-glass" onClick={generateAndOpenSet}><SparklesIcon size={16} /> Make my set now</button>
                    </div>
                  </section>
                )}

                {step === 'refine' && (
                  <section className="dj-panel">
                    <div className="dj-panel-heading compact">
                      <span className="dj-step">2</span>
                      <div>
                        <h2>Pick sets & songs</h2>
                        <p>Select one or more sets, then optionally add songs from your library.</p>
                      </div>
                    </div>

                    <div className="dj-filter-group" style={{ marginTop: 4 }}>
                      <span className="dj-filter-label">Sets (select multiple)</span>
                      <div className="dj-set-picker" aria-label="Choose curated sets">
                        {setsForCategory(categoryId, catalogSets).map((set) => {
                          const active = selectedSetIds.includes(set.id) || (selectedSetIds.length === 0 && activeCatalogSet?.id === set.id);
                          return (
                            <button key={set.id} type="button" className={`dj-set-pill ${active ? 'is-active' : ''}`} onClick={() => toggleSetSelection(set.id)} aria-pressed={active} title={set.description}>{set.label} <span className="ds-chip-count">{setPillCounts.get(set.id) ?? set.tracks.length}</span></button>
                          );
                        })}
                      </div>
                      <p className="dj-category-desc" style={{ marginTop: 6 }}>Pick more than one set for a longer mix.</p>
                    </div>

                    <div className="dj-filter-group" style={{ marginTop: 14 }}>
                      <span className="dj-filter-label">Add songs from your library (optional)</span>
                      <div className="dj-search-wrap">
                        <SearchIcon size={18} />
                        <input className="dj-search-input" type="search" placeholder="Search your library to add songs..." value={libQuery} onChange={(e) => setLibQuery(e.target.value)} aria-label="Search library songs to add" />
                        {libQuery && <button type="button" className="dj-clear-btn" onClick={() => setLibQuery('')} aria-label="Clear library search"><CloseIcon size={15} /></button>}
                      </div>
                      {libQuery.trim() && (
                        <div className="dj-seed-results" role="listbox" aria-label="Library search results">
                          {tracks.filter((t) => `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(libQuery.trim().toLowerCase())).slice(0, 8).map((t) => {
                            const added = extraTrackIds.includes(t.id);
                            const hasYt = Boolean((t as any).youtubeId || String((t as any).id || '').startsWith('y-'));
                            return (
                              <button key={t.id} type="button" className={`dj-seed-result ${added ? 'is-selected' : ''}`} onClick={() => { haptic('light'); setExtraTrackIds((prev) => prev.includes(t.id) ? prev.filter((x)=>x!==t.id) : [...prev, t.id]); }} aria-pressed={added}>
                                <MusicNoteIcon size={16} />
                                <span><strong>{t.title}</strong><small>{t.artist}{!hasYt ? ' · local file' : ''}</small></span>
                                <span style={{ marginLeft: 'auto', fontWeight: 800 }}>{added ? 'Added' : 'Add'}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {extraTrackIds.length > 0 && (
                        <div className="dj-seed-pills" style={{ marginTop: 8 }}>
                          {extraTrackIds.map((id) => {
                            const t = byId[id];
                            if (!t) return null;
                            return <button key={id} type="button" className="dj-seed-pill" onClick={() => { haptic('light'); setExtraTrackIds((prev) => prev.filter((x)=>x!==id)); }} aria-label={`Remove ${t.title}`}>{t.title} <CloseIcon size={14} /></button>;
                          })}
                          <span className="dj-category-desc">{extraTrackIds.length} song(s) added</span>
                        </div>
                      )}
                    </div>

                    <div className="dj-step-actions">
                      <button type="button" className="ds-btn ds-btn-glass" onClick={() => goToStep('vibe')}>Back</button>
                      <button type="button" className="ds-btn ds-btn-primary" onClick={generateAndOpenSet}><SparklesIcon size={16} /> Make my set</button>
                    </div>
                  </section>
                )}
              </aside>

              <main className="dj-stage" aria-label="Generated DJ set" style={{ display: step !== 'set' ? 'none' : undefined }}>
                {catalogStageActive ? (
                  <div className="dj-catalog-player">
                    <div className="dj-stage-head dj-stage-head-compact">
                      <div>
                        <span className="dj-kicker">Your set</span>
                        <h1>{plannedSetLabel ?? (selectedSetIds.length > 1 ? `${selectedSetIds.length} sets mixed` : ((catalogSets.find(x=>selectedSetIds.includes(x.id))?.label) || category.label))}</h1>
                        <p className="dj-stage-meta">{catalogSet.length || 0} tracks · {playHookOnly ? 'hook mode' : 'full songs'}</p>
                      </div>
                      <button type="button" className="ds-btn ds-btn-glass dj-back-top" onClick={() => goToStep('refine')}>Back</button>
                    </div>

                    <div className="dj-now-card dj-now-card-v2">
                      <div className="dj-now-media-col">
                      <div className="dj-now-media-vinyl">
                        {catalogSet[catalogIndex] ? (
                          <>
                            {[-3, -2, -1, 0, 1, 2, 3].map((offset) => {
                              const idx = catalogIndex + offset;
                              const t = catalogSet[idx];
                              if (!t) return null;
                              const isActive = idx === catalogIndex;
                              const useHook = playHookOnly && !t.playFull;
                              const range = hookFor(t);
                              const hookStart = useHook && range.entrySec > 0 ? range.entrySec : undefined;
                              const hookEnd = isActive && useHook && range.exitSec > 0 ? range.exitSec : undefined;
                              return (
                                <YouTubeEmbed
                                  key={`${catalogEpoch}-${t.songId}-${useHook ? 'hook' : 'full'}`}
                                  videoId={t.youtubeId}
                                  playing={isActive ? catalogPlaying : false}
                                  startSec={hookStart}
                                  endSec={hookEnd}
                                  hidden
                                  standby={!isActive}
                                  muted={!isActive}
                                  crossfade={crossfadeOn}
                                  timeRef={isActive ? activeTimeRef : undefined}
                                  seekRef={isActive ? activeSeekRef : undefined}
                                  gesturePlayRef={playRefFor(t.songId)}
                                  onEnded={isActive ? () => {
                                    setCatalogIndex((i) => {
                                      const next = i + 1;
                                      if (next < catalogSet.length) { setCatalogPlaying(true); setCatalogActuallyPlaying(false); return next; }
                                      setCatalogPlaying(false); setCatalogActuallyPlaying(false); return i;
                                    });
                                  } : undefined}
                                  onPlayingChange={isActive ? (p) => { setCatalogActuallyPlaying(p); } : undefined}
                                />
                              );
                            })}
                            <div className={`dj-now-vinyl ${catalogActuallyPlaying ? 'is-spinning' : ''} ${catalogPlaying && !catalogActuallyPlaying ? 'is-starting' : ''}`} aria-hidden="true">
                              <div className="dj-now-vinyl-disc">
                                <div className="dj-now-vinyl-label">{catalogSet[catalogIndex].title}</div>
                                <div className="dj-now-vinyl-hole" />
                              </div>
                            </div>
                          </>
                        ) : (
                          <div className="dj-now-empty">Pick a set and press Play</div>
                        )}
                      </div>
                      <div className="dj-vinyl-actions" aria-label="Playback options">
                        <button type="button" className={`dj-vinyl-action-btn ${shuffleFlash ? 'is-active' : ''}`} onClick={() => {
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
                        }} disabled={catalogSet.length === 0} aria-label="Shuffle and play" title="Shuffle">
                          <ShuffleIcon size={18} />
                          <span>Shuffle</span>
                        </button>
                        <button type="button" className={`dj-vinyl-action-btn ${crossfadeOn ? 'is-active' : ''}`} onClick={() => { toggleDjCrossfade(); haptic('light'); }} aria-pressed={crossfadeOn} aria-label="Toggle crossfade" title={crossfadeOn ? 'Crossfade on' : 'Crossfade off'}>
                          <SparklesIcon size={18} />
                          <span>Crossfade</span>
                        </button>
                        <button type="button" className={`dj-vinyl-action-btn ${!playHookOnly ? 'is-active' : ''}`} onClick={() => {
                          haptic('medium');
                          const active = catalogSet[catalogIndex];
                          if (active && !active.playFull && catalogPlaying) setCatalogActuallyPlaying(false);
                          trackEvent('dj_play_mode_toggled', { hook_mode: !playHookOnly, track_id: active?.songId });
                          setPlayHookOnly((v) => !v);
                        }} aria-pressed={!playHookOnly} aria-label={playHookOnly ? 'Switch to full songs' : 'Switch to hook mode'} title={playHookOnly ? 'Hook mode' : 'Full songs'}>
                          <MusicNoteIcon size={18} />
                          <span>{playHookOnly ? 'Hook' : 'Full'}</span>
                        </button>
                      </div>
                      </div>
                      <div className="dj-now-meta-wrap">
                        <div className="dj-now-kicker">{catalogActuallyPlaying ? 'Now playing' : catalogPlaying ? 'Starting…' : 'Ready'}</div>
                        <div className="dj-now-title">{catalogSet[catalogIndex]?.title ?? (activeCatalogSet?.label ?? 'Pick a set')}</div>
                        <div className="dj-now-artist">{catalogSet[catalogIndex]?.artist ?? 'Choose a curated set, then press Play.'}</div>
                        <div className="dj-now-meta">
                          {activeTrack && activeHookRange
                            ? `${activeTrack.language || 'mix'}${activeTrack.subtype ? ` · ${activeTrack.subtype}` : ''} · ${activeUsesHook ? `hook ${activeHookRange.entrySec}s–${activeHookRange.exitSec}s${activeHookRange.custom ? ' · custom' : ''}` : 'full track'}`
                            : (catalogLoading ? 'Loading catalog…' : 'Handpicked by Vispr')}
                        </div>
                        {catalogPlaying && !catalogActuallyPlaying && catalogSet[catalogIndex] && (
                          <div className="dj-now-meta" aria-live="polite">Loading track…</div>
                        )}
                        <div className="dj-now-controls">
                          <button type="button" className="dj-transport-btn" onClick={() => {
                            haptic('light');
                            const prevIndex = Math.max(0, catalogIndex - 1);
                            setCatalogActuallyPlaying(false);
                            const primed = primeTrack(catalogSet[prevIndex]?.songId);
                            setCatalogIndex(prevIndex);
                            setCatalogPlaying(!isTouchDevice() || primed);
                          }} aria-label="Previous track"><PrevIcon size={24} /></button>
                          <button type="button" className="dj-transport-btn primary dj-play-btn" onClick={() => {
                            haptic('medium');
                            if (catalogSet.length === 0) { handleStart(); return; }
                            if (catalogPlaying) { setCatalogPlaying(false); setCatalogActuallyPlaying(false); }
                            else {
                              primeTrack(catalogSet[catalogIndex]?.songId);
                              setCatalogPlaying(true);
                            }
                          }} aria-label={catalogPlaying ? 'Pause' : 'Play'}>
                            {catalogPlaying ? <PauseIcon size={28} /> : <PlayIcon size={28} />}
                          </button>
                          <button type="button" className="dj-transport-btn" onClick={() => {
                            haptic('light');
                            const nextIndex = Math.min(catalogSet.length - 1, catalogIndex + 1);
                            setCatalogActuallyPlaying(false);
                            const primed = primeTrack(catalogSet[nextIndex]?.songId);
                            setCatalogIndex(nextIndex);
                            setCatalogPlaying(!isTouchDevice() || primed);
                          }} aria-label="Next track"><NextIcon size={24} /></button>
                        </div>
                      </div>
                    </div>

                    {activeTrack && activeTrack.durationSec >= 2 && activeHookRange && (
                      <DjWaveform
                        key={`${activeTrack.songId}-${activeUsesHook ? 'hook' : 'full'}`}
                        songId={activeTrack.songId}
                        title={activeTrack.title}
                        durationSec={activeTrack.durationSec}
                        entrySec={activeUsesHook ? activeHookRange.entrySec : 0}
                        exitSec={activeUsesHook ? activeHookRange.exitSec : Math.round(activeTrack.durationSec)}
                        hookMode={activeUsesHook}
                        editable={activeUsesHook}
                        isCustom={activeUsesHook && activeHookRange.custom}
                        timeRef={activeTimeRef}
                        onCommit={(entrySec, exitSec) => {
                          const baseEntry = Math.max(0, Math.round(activeTrack.entrySec));
                          const baseExit = Math.max(baseEntry + 1, Math.round(activeTrack.exitSec > 0 ? activeTrack.exitSec : activeTrack.durationSec));
                          if (entrySec === baseEntry && exitSec === baseExit) clearHookOverride(activeTrack.songId);
                          else setHookOverride(activeTrack.songId, entrySec, exitSec);
                        }}
                        onReset={() => clearHookOverride(activeTrack.songId)}
                        onSeek={(seconds) => {
                          if (!activeTrack) return;
                          const duration = Math.max(0, activeTrack.durationSec || 0);
                          let target = Math.max(0, Math.min(duration || seconds, seconds));
                          if (activeUsesHook && activeHookRange) {
                            target = Math.max(activeHookRange.entrySec, Math.min(activeHookRange.exitSec, target));
                          }
                          activeSeekRef.current?.(target);
                        }}
                      />
                    )}

                    <div className="dj-section-head">
                      <div>
                        <h2 className="dj-section-title">Up next</h2>
                        <p className="dj-section-sub">{playHookOnly ? 'Handpicked by Vispr · each song plays its hook (in/out)' : 'Handpicked by Vispr · playing full songs'}</p>
                      </div>
                    </div>
                    {catalogSet.length > 0 ? (
                      <ol ref={upNextListRef} className="dj-track-list dj-track-list-reorder">
                        {catalogSet.map((t, i) => (
                          <UpNextRow
                            key={t.songId}
                            track={t}
                            index={i}
                            isCurrent={i === catalogIndex}
                            playing={catalogPlaying || catalogActuallyPlaying}
                            hookMode={playHookOnly}
                            range={hookFor(t)}
                            onPlay={() => {
                              haptic('medium');
                              setCatalogActuallyPlaying(false);
                              const primed = primeTrack(t.songId);
                              setCatalogIndex(i);
                              const touch = isTouchDevice();
                              setCatalogPlaying(!touch || primed);
                              if (touch && !primed) showToast('Tap Play to start this track');
                            }}
                            onRemove={() => {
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
                                  if (i >= catalogSet.length - 1) { setCatalogPlaying(false); setCatalogActuallyPlaying(false); return Math.max(0, catalogSet.length - 2); }
                                  setCatalogActuallyPlaying(false);
                                  return idx;
                                }
                                return idx;
                              });
                            }}
                            onMove={(delta) => moveCatalogTrack(i, delta)}
                          />
                        ))}
                      </ol>
                    ) : (
                      <ol className="dj-track-list">
                        {(activeCatalogSet?.tracks ?? []).slice(0, 12).map((t, i) => (
                          <li key={`${t.songId}-${i}`} className="dj-track-card">
                            <button type="button" className="dj-track-main" onClick={() => {
                              haptic('medium');
                              const primed = primeTrack(t.songId);
                              if (activeCatalogSet) {
                                const shuffled = shuffleTracks(activeCatalogSet.tracks);
                                setCatalogSet(shuffled);
                                setSelectedSetIds([activeCatalogSet.id]);
                                const startAt = shuffled.findIndex((x) => x.songId === t.songId);
                                setCatalogActuallyPlaying(false);
                                setCatalogIndex(startAt >= 0 ? startAt : i);
                              } else {
                                setCatalogActuallyPlaying(false);
                                setCatalogIndex(i);
                              }
                              setCatalogPlaying(!isTouchDevice() || primed);
                            }} aria-label={`Play ${t.title}`}>
                              <span className="dj-track-index">{i + 1}</span>
                              <span className="dj-track-art-wrap"><img className="dj-track-art" src={`https://i.ytimg.com/vi/${t.youtubeId}/hqdefault.jpg`} alt="" loading="lazy" /></span>
                              <span className="dj-track-text">
                                <span className="dj-track-title">{t.title}</span>
                                <span className="dj-track-artist">{t.artist}</span>
                                <span className="dj-track-reason">{t.language}{t.subtype ? ` · ${t.subtype}` : ''} · {(!playHookOnly || t.playFull) ? 'full' : (() => { const r = hookFor(t); return `${r.entrySec}s–${r.exitSec}s${r.custom ? ' · custom' : ''}`; })()}</span>
                              </span>
                            </button>
                          </li>
                        ))}
                      </ol>
                    )}
                    <p className="dj-footnote">Handpicked by Vispr and played via YouTube (hidden). Hook mode uses each track's in/out times for DJ-style transitions.</p>
                  </div>
                ) : (
                  <>
                    <div className="dj-stage-head">
                      <div>
                        <span className="dj-kicker">Your set</span>
                        <h1>{session?.label ?? `${category.label} set`}</h1>
                        <p className="dj-stage-meta">
                          {session ? `${session.trackIds.length} tracks` : 'Preparing.'}
                          {estimatedMinutes > 0 ? ` - about ${estimatedMinutes} min` : ''}
                          {' - '}from your library
                        </p>
                      </div>
                      <div className="dj-stage-actions">
                        <button type="button" className="ds-btn ds-btn-glass" onClick={() => goToStep('refine')}>Edit choices</button>
                        <button type="button" className="ds-btn ds-btn-glass" onClick={regenerateWithSkeleton}><SparklesIcon size={17} /> Regenerate</button>
                        <button type="button" className="ds-btn ds-btn-primary" onClick={handleStart} disabled={!session || session.trackIds.length === 0}><PlayIcon size={18} /> Start set</button>
                      </div>
                    </div>
                    <RefinementStatus session={session} onRetry={regenerateWithSkeleton} />
                    {isGenerating ? (
                      <ol className="dj-track-list dj-skeleton-list">{Array.from({ length: 6 }).map((_, i) => <li key={i} className="dj-track-card dj-skeleton-card"><div className="dj-skel-index" /><div className="dj-skel-art" /><div className="dj-skel-lines"><div className="dj-skel-line" /><div className="dj-skel-line short" /></div></li>)}</ol>
                    ) : !session ? (
                      <div className="dj-empty-state"><div className="dj-empty-icon"><SparklesIcon size={36} /></div><h2>Building your set.</h2><p>DJ is picking tracks for your set.</p></div>
                    ) : session.trackIds.length === 0 ? (
                      <div className="dj-empty-state"><div className="dj-empty-icon"><MusicNoteIcon size={36} /></div><h2>No matching tracks found</h2><p>Try a broader vibe, clear the search seed, or import more music.</p><button type="button" className="ds-btn ds-btn-glass" onClick={regenerateWithSkeleton}>Try again</button></div>
                    ) : (
                      <ol className="dj-track-list">
                        {session.trackIds.map((id, i) => (<DjTrackCard key={id} id={id} index={i} total={session.trackIds.length} reason={session.reasons[id] ?? 'Selected for your set'} locked={controls.lockedTrackIds.includes(id)} onKeep={() => keepTrack(id)} onRemove={() => removeTrack(id)} />))}
                      </ol>
                    )}
                    <p className="dj-footnote">Why these songs: DJ uses your saved mood, genre, language, era, favourite and listening tags. It does not listen to audio.</p>
                  </>
                )}
              </main>
            </div>
          )}
        </div>

        {!catalogStageActive && (
          <footer className="dj-player-dock" aria-label="Now playing">
            {playerTrack ? (
              <>
                <button type="button" className="dj-dock-track" onClick={() => { closeDj(); openNowPlaying(); }} aria-label={`Open Now Playing for ${playerTrack.title}`}>
                  <Artwork src={playerTrack.artwork} className="dj-dock-art" placeholderSize={18} alt="" />
                  <span className="dj-dock-text"><strong>{playerTrack.title}</strong><small>{formatArtist(playerTrack)}</small></span>
                </button>
                <div className="dj-dock-controls">
                  <button type="button" className="dj-icon-btn" onClick={() => previous()} aria-label="Previous track"><PrevIcon size={23} /></button>
                  <button type="button" className="dj-dock-play" onClick={togglePlay} aria-label={isPlaying ? 'Pause' : 'Play'}>{isPlaying ? <PauseIcon size={22} /> : <PlayIcon size={22} />}</button>
                  <button type="button" className="dj-icon-btn" onClick={() => next(false)} aria-label="Next track"><NextIcon size={23} /></button>
                </div>
              </>
            ) : (
              <span className="dj-dock-idle">Nothing playing yet - start a set above.</span>
            )}
          </footer>
        )}
      </div>
      {aiInfoOpen && (
        <div className="dj-info-backdrop" onClick={() => setAiInfoOpen(false)}>
          <div
            className="dj-info-modal"
            role="dialog"
            aria-modal="true"
            aria-label="How Plan with AI works"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dj-info-head">
              <span className="dj-step">AI</span>
              <h2>Plan with AI</h2>
              <button
                type="button"
                className="dj-info-close"
                aria-label="Close info"
                onClick={() => setAiInfoOpen(false)}
                autoFocus
              >
                <CloseIcon size={18} />
              </button>
            </div>
            <p>Describe the set you want. Your local library and curated catalog are searched first.</p>
            <p>For recent, seasonal or online song requests, an agent picks a search tool when configured: YouTube search, official Google search restricted to YouTube results, or Gemini Google Search grounding resolved to real YouTube IDs.</p>
            <p>Only individual songs are used (no compilations or playlists). It proposes tracks for review; nothing plays until you choose.</p>
          </div>
        </div>
      )}
      {historyOpen && (
        <div className="dj-info-backdrop" onClick={() => setHistoryOpen(false)}>
          <div
            className="dj-info-modal dj-history-modal"
            role="dialog"
            aria-modal="true"
            aria-label="DJ set history"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dj-info-head">
              <span className="dj-history-mark" aria-hidden="true"><HistoryIcon size={16} /></span>
              <h2>History</h2>
              <button
                type="button"
                className="dj-info-close"
                aria-label="Close history"
                onClick={() => setHistoryOpen(false)}
                autoFocus
              >
                <CloseIcon size={18} />
              </button>
            </div>
            {djHistory.length === 0 ? (
              <div className="dj-history-empty">
                <p>No sets yet.</p>
                <p>Sets you build or apply appear here, up to the last {DJ_HISTORY_LIMIT}.</p>
              </div>
            ) : (
              <>
                <p className="dj-history-note">Your last {djHistory.length} of up to {DJ_HISTORY_LIMIT} sets on this device.</p>
                <ul className="dj-history-list">
                  {djHistory.map((entry) => (
                    <li key={entry.id}>
                      <button
                        type="button"
                        className="dj-history-item"
                        onClick={() => restoreHistoryEntry(entry)}
                        aria-label={`Open ${entry.title}`}
                      >
                        <span className="dj-history-main">
                          <span className="dj-history-title">{entry.title}</span>
                          <span className="dj-history-desc">
                            {entry.songCount} {entry.songCount === 1 ? 'song' : 'songs'} · {DJ_HISTORY_KIND_LABELS[entry.kind]} · {formatHistoryWhen(entry.createdAt)}
                          </span>
                        </span>
                        <span className="dj-history-open" aria-hidden="true"><ChevronRightIcon size={18} /></span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="dj-history-foot">
                  <button
                    type="button"
                    className="dj-text-btn"
                    onClick={() => { clearDjHistory(); showToast('History cleared'); }}
                  >
                    Clear history
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function RefinementStatus({ session, onRetry }: { session: DjSession | null; onRetry: () => void }): JSX.Element | null {
  if (!session) return null;
  if (session.refinement === 'refining') {
    const p = session.refinementProgress;
    return <div className="dj-refine-row is-active" role="status"><SpinnerIcon size={14} /><span>Local heuristic set ready. Improving in the background with an on-device semantic pass{p ? ` (${p.done}/${p.total})` : '.'}</span></div>;
  }
  if (session.refinement === 'refined') return <div className="dj-refine-row is-done" role="status"><SparklesIcon size={14} /><span>{session.refinementNote ?? 'Background semantic pass applied.'} You can start the set now.</span></div>;
  if (session.refinement === 'unavailable') return <div className="dj-refine-row is-local" role="status"><span>{session.refinementNote ?? 'Heuristic set ready; semantic refinement unavailable.'}</span><button type="button" className="dj-text-btn" onClick={onRetry}>Retry</button></div>;
  return <div className="dj-refine-row is-local" role="status"><span>Local heuristic set ready. Semantic pass not running right now.</span></div>;
}

interface UpNextRowProps {
  track: CuratedCatalogTrack;
  index: number;
  isCurrent: boolean;
  playing: boolean;
  hookMode: boolean;
  range: { entrySec: number; exitSec: number; custom: boolean };
  onPlay: () => void;
  onRemove: () => void;
  onMove: (delta: number) => void;
}

function UpNextRow({
  track,
  index,
  isCurrent,
  playing,
  hookMode,
  range,
  onPlay,
  onRemove,
  onMove,
}: UpNextRowProps): JSX.Element {
  const showHook = hookMode && !track.playFull;
  const rangeLabel = showHook
    ? `${range.entrySec}s–${range.exitSec}s${range.custom ? ' · custom' : ''}`
    : 'full';

  return (
    <li data-song-id={track.songId} className={`dj-track-card dj-upnext-item ${isCurrent ? 'is-current' : ''}`}>
      <button type="button" className="dj-track-main" onClick={onPlay} aria-label={`Play ${track.title}`}>
        <span className="dj-track-index">{isCurrent && playing ? '▶' : index + 1}</span>
        <span className="dj-track-art-wrap"><img className="dj-track-art" src={`https://i.ytimg.com/vi/${track.youtubeId}/hqdefault.jpg`} alt="" loading="lazy" /></span>
        <span className="dj-track-text">
          <span className="dj-track-title">{track.title}</span>
          <span className="dj-track-artist">{track.artist}</span>
          <span className="dj-track-reason">{track.language}{track.subtype ? ` · ${track.subtype}` : ''} · {rangeLabel}</span>
        </span>
      </button>
      <div className="dj-track-actions" aria-label={`Actions for ${track.title}`}>
        <span
          className="dj-drag-handle"
          role="button"
          tabIndex={0}
          aria-label={`Reorder ${track.title}. Drag, or press arrow up or arrow down.`}
          title="Drag to reorder"
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') { e.preventDefault(); onMove(-1); }
            else if (e.key === 'ArrowDown') { e.preventDefault(); onMove(1); }
          }}
        >
          <span className="dj-drag-grip" aria-hidden="true"><i /><i /><i /><i /><i /><i /></span>
        </span>
        <button type="button" className="dj-track-action-btn danger" aria-label="Remove from queue" onClick={(e) => { e.stopPropagation(); onRemove(); }}>✕</button>
      </div>
    </li>
  );
}

interface CardProps { id: string; index: number; total: number; reason: string; locked: boolean; onKeep: () => void; onRemove: () => void; }

function DjTrackCard({ id, index, total, reason, locked, onKeep, onRemove }: CardProps): JSX.Element | null {
  const track = useLibrary((s) => s.byId[id]);
  const lessOfArtist = useDj((s) => s.lessOfArtist);
  const playTracks = usePlayer((s) => s.playTracks);
  const currentId = usePlayer((s) => s.queue[s.index]?.id);
  const isPlaying = usePlayer((s) => s.isPlaying);
  if (!track) return null;
  const profile = getTrackProfile(track);
  const energy = inferTrackEnergy(track);
  const genre = profile.genre1 !== 'unknown' ? profile.genre1 : track.genre1 ?? track.genre;
  const isCurrent = currentId === id;
  const arc = total > 1 ? index / (total - 1) : 0;
  const arcLabel = index === 0 ? 'Open' : index === total - 1 ? 'Close' : arc < 0.35 ? 'Build' : arc < 0.75 ? 'Peak' : 'Wind-down';

  return (
    <li className={`dj-track-card ${isCurrent ? 'is-current' : ''}`} style={{ animationDelay: `${Math.min(index, 12) * 28}ms` }}>
      <div className="dj-track-index" aria-hidden="true">{isCurrent && isPlaying ? <span className="dj-eq"><i /><i /><i /></span> : String(index + 1).padStart(2, '0')}</div>
      <button type="button" className="dj-track-main" onClick={() => { haptic('medium'); playTracks(useLibrary.getState().tracks.filter((t) => useDj.getState().session?.trackIds.includes(t.id)).sort((a, b) => (useDj.getState().session?.trackIds.indexOf(a.id) ?? 0) - (useDj.getState().session?.trackIds.indexOf(b.id) ?? 0)), index, `DJ - ${useDj.getState().session?.label ?? 'Set'}`); }} aria-label={`Play ${track.title} by ${formatArtist(track)} and continue the DJ set`}>
        <Artwork src={track.artwork} className="dj-track-art" placeholderSize={22} alt="" />
        <span className="dj-track-info">
          <span className="dj-track-title">{track.title}</span>
          <span className="dj-track-artist">{formatArtist(track)}</span>
          <span className="dj-track-meta">
            <span className="dj-badge dj-badge-arc">{arcLabel}</span>
            {track.mood && <span className="dj-badge">{track.mood}</span>}
            {genre && <span className="dj-badge">{genre}</span>}
            {track.language && <span className="dj-badge">{track.language}</span>}
            {track.year && <span className="dj-badge">{track.year}</span>}
            <span className="dj-badge dj-badge-quiet">{energyLabel(energy)} (tag estimate)</span>
          </span>
          <span className="dj-track-why"><SparklesIcon size={13} /> {reason}</span>
        </span>
      </button>
      <div className="dj-track-actions">
        <button type="button" className={`dj-action-btn ${locked ? 'is-active' : ''}`} onClick={() => { haptic('light'); onKeep(); }} aria-pressed={locked} aria-label={locked ? `Stop keeping ${track.title}` : `Keep ${track.title} in the set`} title={locked ? 'Kept - click to unlock' : 'Keep in set'}><LockIcon size={16} /><span>{locked ? 'Kept' : 'Keep'}</span></button>
        <button type="button" className="dj-action-btn" onClick={() => { haptic('light'); lessOfArtist(track.artist); }} aria-label={`Use less of ${track.artist} in this set`} title={`Less of ${track.artist}`}><span>Less {track.artist.length > 13 ? `${track.artist.slice(0, 12)}.` : track.artist}</span></button>
        <button type="button" className="dj-action-btn dj-action-danger" onClick={() => { haptic('warning'); onRemove(); }} aria-label={`Remove ${track.title} from this set`} title="Remove from set"><TrashIcon size={16} /></button>
      </div>
    </li>
  );
}
