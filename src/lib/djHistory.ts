import { useSyncExternalStore } from 'react';
import type { CuratedCatalogTrack } from './curatedCatalog';
import type { DjSession } from '../store/dj';

export type DjHistoryKind = 'curated' | 'planned' | 'library';

export interface DjHistoryEntry {
  id: string;
  title: string;
  kind: DjHistoryKind;
  createdAt: number;
  songCount: number;
  /**
   * Ordered YouTube video IDs for the set. Curated/AI sets and YouTube-backed
   * library sets can all be replayed through the curated YouTube player.
   */
  youtubeIds: string[];
  /** Snapshot for curated/planned YouTube sets so they can be reopened offline. */
  tracks?: CuratedCatalogTrack[];
  /** Snapshot for local-library DJ sessions. */
  session?: DjSession;
  setIds?: string[];
  categoryId?: string;
  prompt?: string;
}

export interface DjHistoryInput {
  title: string;
  kind: DjHistoryKind;
  youtubeIds?: string[];
  tracks?: CuratedCatalogTrack[];
  session?: DjSession;
  setIds?: string[];
  categoryId?: string;
  prompt?: string;
}

export const DJ_HISTORY_LIMIT = 10;
export const DJ_HISTORY_KIND_LABELS: Record<DjHistoryKind, string> = {
  curated: 'Curated set',
  planned: 'AI plan',
  library: 'From library',
};

const STORAGE_KEY = 'vispr-dj-history-v1';

let cache: DjHistoryEntry[] | null = null;
const listeners = new Set<() => void>();

function makeId(now: number): string {
  return `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function asNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeTrack(input: unknown): CuratedCatalogTrack | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Partial<CuratedCatalogTrack>;
  const songId = typeof raw.songId === 'string' ? raw.songId : '';
  const title = typeof raw.title === 'string' ? raw.title : '';
  const youtubeId = typeof raw.youtubeId === 'string' ? raw.youtubeId : '';
  if (!songId || !title || !youtubeId) return null;
  return {
    songId,
    title,
    artist: typeof raw.artist === 'string' ? raw.artist : 'Unknown Artist',
    youtubeId,
    durationSec: Math.max(0, asNumber(raw.durationSec)),
    entrySec: Math.max(0, Math.round(asNumber(raw.entrySec))),
    exitSec: Math.max(0, Math.round(asNumber(raw.exitSec))),
    playFull: Boolean(raw.playFull),
    era: typeof raw.era === 'string' ? raw.era : '',
    language: typeof raw.language === 'string' ? raw.language : '',
    subtype: typeof raw.subtype === 'string' ? raw.subtype : '',
    energy: asNumber(raw.energy),
    tags: Array.isArray(raw.tags) ? raw.tags.filter((x): x is string => typeof x === 'string') : [],
    style: typeof raw.style === 'string' ? raw.style : '',
  };
}

function sanitizeSession(input: unknown): DjSession | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Partial<DjSession>;
  if (!Array.isArray(raw.trackIds)) return null;
  const trackIds = raw.trackIds.filter((x): x is string => typeof x === 'string');
  if (trackIds.length === 0) return null;
  const refinement = raw.refinement === 'refined' || raw.refinement === 'refining' || raw.refinement === 'unavailable'
    ? raw.refinement
    : 'idle';
  const progress = raw.refinementProgress && typeof raw.refinementProgress === 'object'
    ? { done: asNumber(raw.refinementProgress.done), total: asNumber(raw.refinementProgress.total) }
    : null;
  const now = Date.now();
  return {
    trackIds,
    reasons: raw.reasons && typeof raw.reasons === 'object' ? raw.reasons as Record<string, string> : {},
    scores: raw.scores && typeof raw.scores === 'object' ? raw.scores as Record<string, number> : {},
    label: typeof raw.label === 'string' && raw.label ? raw.label : 'DJ set',
    categoryId: typeof raw.categoryId === 'string' ? raw.categoryId as DjSession['categoryId'] : 'party',
    custom: raw.custom ?? null,
    seed: raw.seed ?? null,
    refinement,
    refinementNote: typeof raw.refinementNote === 'string' ? raw.refinementNote : null,
    refinementProgress: progress,
    insufficientReason: typeof raw.insufficientReason === 'string' ? raw.insufficientReason : null,
    updatedAt: asNumber(raw.updatedAt, now),
    generation: asNumber(raw.generation, now),
  };
}

function sanitizeEntry(input: unknown): DjHistoryEntry | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 140) : '';
  const kind = raw.kind === 'curated' || raw.kind === 'planned' || raw.kind === 'library' ? raw.kind : null;
  if (!title || !kind) return null;

  const tracks = Array.isArray(raw.tracks)
    ? raw.tracks.map(sanitizeTrack).filter((t): t is CuratedCatalogTrack => Boolean(t))
    : undefined;
  const session = raw.session ? sanitizeSession(raw.session) : undefined;
  let youtubeIds = Array.isArray(raw.youtubeIds)
    ? raw.youtubeIds
        .map((x) => (typeof x === 'string' ? x.trim() : ''))
        .filter((x) => x.length > 0)
    : [];
  // Older history entries only stored track/session snapshots; derive the IDs on read.
  if (youtubeIds.length === 0 && tracks && tracks.length > 0) youtubeIds = tracks.map((t) => t.youtubeId);
  if (youtubeIds.length === 0 && session) {
    youtubeIds = session.trackIds
      .filter((id) => id.startsWith('y-'))
      .map((id) => id.slice(2));
  }
  const snapshotCount = Math.max(tracks?.length ?? 0, session?.trackIds.length ?? 0);
  const songCount = snapshotCount > 0 ? snapshotCount : youtubeIds.length;
  if (songCount === 0) return null;

  const createdAt = asNumber(raw.createdAt, Date.now());
  const entry: DjHistoryEntry = {
    id: typeof raw.id === 'string' && raw.id ? raw.id : makeId(createdAt),
    title,
    kind,
    createdAt,
    songCount,
    youtubeIds,
  };
  if (tracks && tracks.length > 0) entry.tracks = tracks;
  if (session) entry.session = session;
  if (Array.isArray(raw.setIds)) {
    const setIds = raw.setIds.filter((x): x is string => typeof x === 'string').slice(0, 20);
    if (setIds.length > 0) entry.setIds = setIds;
  }
  if (typeof raw.categoryId === 'string' && raw.categoryId) entry.categoryId = raw.categoryId;
  if (typeof raw.prompt === 'string' && raw.prompt) entry.prompt = raw.prompt.slice(0, 500);
  return entry;
}

function sanitize(input: unknown): DjHistoryEntry[] {
  if (!Array.isArray(input)) return [];
  return input
    .map(sanitizeEntry)
    .filter((e): e is DjHistoryEntry => Boolean(e))
    .slice(0, DJ_HISTORY_LIMIT);
}

function emit(): void {
  for (const listener of listeners) listener();
}

function read(): DjHistoryEntry[] {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    cache = raw ? sanitize(JSON.parse(raw)) : [];
  } catch {
    cache = [];
  }
  return cache;
}

function persist(): void {
  if (!cache) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Storage may be unavailable (private mode / quota); keep the in-memory copy.
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): DjHistoryEntry[] {
  return read();
}

function signatureOf(entry: {
  kind: DjHistoryKind;
  title: string;
  songCount?: number;
  youtubeIds?: string[];
  tracks?: CuratedCatalogTrack[];
  session?: DjSession;
}): string {
  // Prefer canonical YouTube IDs when they identify the whole set so a set
  // restored/reshuffled from another source still updates its existing entry.
  // Mixed/partial library sets keep their full track IDs so local songs are
  // not collapsed together by their YouTube subset.
  const youtubeIds = (entry.youtubeIds ?? []).filter(Boolean);
  const songCount = entry.songCount ?? Math.max(entry.tracks?.length ?? 0, entry.session?.trackIds.length ?? 0, youtubeIds.length);
  const ids = youtubeIds.length > 0 && youtubeIds.length >= songCount
    ? youtubeIds
    : entry.session
      ? entry.session.trackIds
      : entry.tracks
        ? entry.tracks.map((t) => t.youtubeId || t.songId)
        : youtubeIds;
  // Order-insensitive so reshuffling the same set updates its existing entry.
  const trackIds = ids.slice().sort().join(',');
  return `${entry.kind}|${entry.title}|${trackIds}`;
}

/** Persist one set into the local last-10 history (identical sets move to the top). */
export function recordDjHistory(input: DjHistoryInput): DjHistoryEntry | null {
  const title = input.title.trim().slice(0, 140);
  const tracks = input.tracks && input.tracks.length > 0 ? input.tracks : undefined;
  const session = input.session && input.session.trackIds.length > 0 ? input.session : undefined;
  let youtubeIds = (input.youtubeIds ?? [])
    .map((id) => (typeof id === 'string' ? id.trim() : ''))
    .filter((id) => id.length > 0);
  if (youtubeIds.length === 0 && tracks) youtubeIds = tracks.map((t) => t.youtubeId).filter(Boolean);
  if (youtubeIds.length === 0 && session) {
    youtubeIds = session.trackIds
      .filter((id) => id.startsWith('y-'))
      .map((id) => id.slice(2));
  }
  const snapshotCount = Math.max(tracks?.length ?? 0, session?.trackIds.length ?? 0);
  const songCount = snapshotCount > 0 ? snapshotCount : youtubeIds.length;
  if (!title || songCount === 0) return null;

  const now = Date.now();
  const entry: DjHistoryEntry = {
    id: makeId(now),
    title,
    kind: input.kind,
    createdAt: now,
    songCount,
    youtubeIds,
  };
  if (tracks) entry.tracks = tracks;
  if (session) entry.session = session;
  if (input.setIds && input.setIds.length > 0) entry.setIds = [...input.setIds];
  if (input.categoryId) entry.categoryId = input.categoryId;
  if (input.prompt) entry.prompt = input.prompt.slice(0, 500);

  const signature = signatureOf(entry);
  const current = read();
  cache = [entry, ...current.filter((item) => signatureOf(item) !== signature)].slice(0, DJ_HISTORY_LIMIT);
  persist();
  emit();
  return entry;
}

export function clearDjHistory(): void {
  const current = read();
  if (current.length === 0) return;
  cache = [];
  persist();
  emit();
}

export function getDjHistory(): DjHistoryEntry[] {
  return read();
}

/** Last 10 DJ sets built on this device, newest first. */
export function useDjHistory(): DjHistoryEntry[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
