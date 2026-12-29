import type { CuratedCatalogTrack, CuratedSet } from '../../lib/curatedCatalog';
import type { DjHistoryEntry } from '../../lib/djHistory';
import type { DjHookRange } from '../../lib/djHookPrefs';
import { DJ_CATEGORIES, type DjCategory } from '../../lib/djEngine';
import type { Track } from '../../types';

export function categoryFor(id: string): DjCategory {
  return DJ_CATEGORIES.find((c) => c.id === id) ?? DJ_CATEGORIES[0];
}

/** Fisher-Yates shuffle; when `avoid` is given, retries so the new order differs from it. */
export function shuffleTracks<T>(tracks: T[], avoid?: (candidate: T[]) => boolean): T[] {
  if (tracks.length <= 1) return [...tracks];
  const out = [...tracks];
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
export function isTouchDevice(): boolean {
  try {
    return window.matchMedia?.('(pointer: coarse)').matches || (navigator.maxTouchPoints ?? 0) > 0;
  } catch {
    return false;
  }
}

/** YouTube video id for a local-library track, whether imported as y-<id> or tagged directly. */
export function youtubeIdOfTrack(track: Track | undefined): string {
  if (!track) return '';
  const direct = (track as Track & { youtubeId?: unknown }).youtubeId;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  return track.id.startsWith('y-') ? track.id.slice(2) : '';
}

export function formatHistoryWhen(timestamp: number): string {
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

export interface DjTrackRange extends DjHookRange {
  custom: boolean;
}

/** Effective hook range: the user's saved custom IN/OUT wins over the catalog default. */
export function hookRangeFor(track: CuratedCatalogTrack, overrides: Record<string, DjHookRange>): DjTrackRange {
  const baseEntry = Math.max(0, Math.round(track.entrySec));
  const fallbackExit = track.exitSec > 0 ? track.exitSec : track.durationSec;
  const baseExit = Math.max(baseEntry + 1, Math.round(fallbackExit));
  const override = overrides[track.songId];
  if (override) {
    return { entrySec: override.entrySec, exitSec: Math.max(override.entrySec + 1, override.exitSec), custom: true };
  }
  return { entrySec: baseEntry, exitSec: baseExit, custom: false };
}

export function libraryToCatalogTracks(ids: string[], byId: Record<string, Track>): CuratedCatalogTrack[] {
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
}

const SET_RULES: Record<string, string[]> = {
  party: ['punjabi-party', 'hindi-dance', 'generic-punjabi-party', 'generic-hindi-punjabi', 'generic-hindi-dance', 'punjabi-wedding', 'diwali', 'christmas-party', 'new-year-party'],
  workout: ['punjabi-gym', 'punjabi-party', 'hindi-dance', 'english-edm', 'generic-punjabi-party'],
  drive: ['hindi-retro', 'english-pop', 'hindi-romantic', 'generic-english-pop', 'generic-hindi-retro'],
  throwbacks: ['hindi-retro', 'generic-hindi-retro', 'diwali'],
  chill: ['hindi-romantic', 'hindi-sufi', 'english-pop', 'generic-english-pop'],
  focus: ['hindi-sufi', 'hindi-romantic', 'english-pop', 'generic-english-pop'],
  sleep: ['hindi-romantic', 'hindi-sufi'],
  sad: ['hindi-romantic', 'hindi-sufi'],
};

export function setsForCategory(catId: string, sets: CuratedSet[]): CuratedSet[] {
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
}

export function matchSetForCategory(catId: string, sets: CuratedSet[]): CuratedSet | null {
  return setsForCategory(catId, sets)[0] ?? null;
}

export function vibeSongMatches(catId: string, t: CuratedCatalogTrack): boolean {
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
}

export interface BuildSetTracksInput {
  setIds: string[];
  activeCatalogSet: CuratedSet | null;
  catalogSets: CuratedSet[];
  catalogSongs: CuratedCatalogTrack[];
  categoryId: string;
  extraTrackIds: string[];
  byId: Record<string, Track>;
}

export function buildSetTracks(input: BuildSetTracksInput): CuratedCatalogTrack[] {
  const { activeCatalogSet, catalogSets, catalogSongs, categoryId, extraTrackIds, byId } = input;
  const ids = input.setIds.length > 0 ? input.setIds : (activeCatalogSet ? [activeCatalogSet.id] : []);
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
  const extrasFromLib = libraryToCatalogTracks(extraTrackIds, byId);
  for (const t of extrasFromLib) { if (!seen.has(t.songId)) { seen.add(t.songId); base.push(t); } }
  return [...base, ...extra];
}

export function curatedHistoryTitle(ids: string[], catalogSets: CuratedSet[], category: DjCategory): string {
  if (ids.length > 1) return `${ids.length} sets mixed`;
  return catalogSets.find((x) => x.id === ids[0])?.label || category.label;
}

export function buildCatalogByYoutubeId(
  catalogSets: CuratedSet[],
  catalogSongs: CuratedCatalogTrack[],
): Map<string, CuratedCatalogTrack> {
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
}

export function resolveHistoryTracks(
  entry: DjHistoryEntry,
  catalogByYoutubeId: Map<string, CuratedCatalogTrack>,
  byId: Record<string, Track>,
): CuratedCatalogTrack[] {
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
    for (const t of Object.values(byId)) {
      const yt = youtubeIdOfTrack(t);
      if (!yt || known.has(yt)) continue;
      const converted = libraryToCatalogTracks([t.id], byId)[0];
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
}

/** Curated AI/last-set label: "Planned: <title>" for planned entries, otherwise the title. */
export function historyPlaybackLabel(entry: DjHistoryEntry): string {
  return entry.kind === 'planned' ? `Planned: ${entry.title}` : entry.title;
}
