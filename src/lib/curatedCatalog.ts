export interface CuratedCatalogTrack {
  songId: string;
  title: string;
  artist: string;
  youtubeId: string;
  durationSec: number;
  entrySec: number;
  exitSec: number;
  playFull: boolean;
  era: string;
  language: string;
  subtype: string;
  energy: number;
  tags: string[];
  style: string;
}

interface RawTrack {
  song_id: string;
  title: string;
  artist: string;
  youtube_ids?: string[];
  duration_sec?: number;
  entry_sec?: number;
  exit_sec?: number;
  play_full?: boolean;
  era?: string;
  language?: string;
  subtype?: string;
  energy?: number;
  tags?: string[];
  style?: string;
}

interface Catalog {
  sets?: Record<string, RawTrack[]>;
}

export interface CuratedSet {
  id: string;
  label: string;
  description: string;
  tracks: CuratedCatalogTrack[];
}

const CATALOG_URL = 'https://raw.githubusercontent.com/aareeray/naux-party/main/data/catalog.json';

let cache: { sets: CuratedSet[]; all: CuratedCatalogTrack[]; songs: CuratedCatalogTrack[] } | null = null;

function mapTrack(raw: RawTrack): CuratedCatalogTrack | null {
  const youtubeId = raw.youtube_ids?.[0];
  if (!youtubeId || !raw.title) return null;
  return {
    songId: raw.song_id,
    title: raw.title,
    artist: raw.artist || 'Unknown Artist',
    youtubeId,
    durationSec: raw.duration_sec ?? 0,
    entrySec: Math.max(0, raw.entry_sec ?? 0),
    exitSec: Math.max(0, raw.exit_sec ?? 0),
    playFull: Boolean(raw.play_full),
    era: raw.era ?? '',
    language: raw.language ?? '',
    subtype: raw.subtype ?? '',
    energy: raw.energy ?? 5,
    tags: raw.tags ?? [],
    style: raw.style ?? '',
  };
}

function niceLabel(id: string): string {
  return id
    .replace(/^generic[- ]/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase())
    .trim();
}

function describeSet(_id: string, tracks: CuratedCatalogTrack[]): string {
  const langs = [...new Set(tracks.map((t) => t.language).filter(Boolean))];
  const subs = [...new Set(tracks.map((t) => t.subtype).filter(Boolean))];
  const bits = [...langs.slice(0, 2), ...subs.slice(0, 2)].map(niceLabel);
  return bits.length > 0 ? bits.join(' · ') : 'Curated mix';
}

export async function loadCuratedCatalog(): Promise<{ sets: CuratedSet[]; all: CuratedCatalogTrack[]; songs: CuratedCatalogTrack[] }> {
  if (cache) return cache;
  const res = await fetch(CATALOG_URL);
  if (!res.ok) throw new Error(`Catalog fetch failed (${res.status})`);
  const data = (await res.json()) as Catalog;
  const all: CuratedCatalogTrack[] = [];
  const songs: CuratedCatalogTrack[] = [];
  const seenAll = new Set<string>();
  const sets: CuratedSet[] = [];
  for (const [id, list] of Object.entries(data.sets ?? {})) {
    if (!Array.isArray(list) || list.length === 0) continue;
    const tracks: CuratedCatalogTrack[] = [];
    const seen = new Set<string>();
    for (const raw of list) {
      const t = mapTrack(raw);
      if (!t || seen.has(t.songId)) continue;
      seen.add(t.songId);
      tracks.push(t);
      if (!seenAll.has(t.songId)) { seenAll.add(t.songId); all.push(t); }
    }
    if (tracks.length === 0) continue;
    sets.push({ id, label: niceLabel(id), description: describeSet(id, tracks), tracks });
  }
  const seenSong = new Set<string>();
  for (const raw of ((data as any).songs ?? []) as RawTrack[]) {
    const t = mapTrack(raw);
    if (!t || seenSong.has(t.songId)) continue;
    seenSong.add(t.songId);
    songs.push(t);
  }
  cache = { sets, all, songs };
  return cache;
}

// Back-compat: flatten for old callers (not used now)
export function pickCuratedSet(tracks: CuratedCatalogTrack[], opts: { language?: string; energy?: 'low' | 'medium' | 'high' | null; limit?: number; seed?: string }): CuratedCatalogTrack[] {
  const limit = opts.limit ?? 12;
  let pool = tracks.slice();
  if (opts.language) {
    const byLang = pool.filter((t) => t.language.toLowerCase() === opts.language!.toLowerCase());
    if (byLang.length >= 6) pool = byLang;
  }
  if (opts.energy) {
    const want = opts.energy === 'high' ? [7, 10] : opts.energy === 'medium' ? [4, 7] : [1, 5];
    const byEnergy = pool.filter((t) => t.energy >= want[0] && t.energy <= want[1]);
    if (byEnergy.length >= 6) pool = byEnergy;
  }
  return pool.slice(0, limit);
}
