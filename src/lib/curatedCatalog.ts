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
  song_id?: unknown;
  title?: unknown;
  artist?: unknown;
  youtube_id?: unknown;
  youtube_ids?: unknown;
  duration_sec?: unknown;
  entry_sec?: unknown;
  exit_sec?: unknown;
  play_full?: unknown;
  era?: unknown;
  language?: unknown;
  subtype?: unknown;
  energy?: unknown;
  tags?: unknown;
  style?: unknown;
}

interface CatalogDocument {
  schema_version?: unknown;
  source?: unknown;
  sets?: Record<string, RawTrack[]>;
}

export interface CuratedSet {
  id: string;
  label: string;
  description: string;
  tracks: CuratedCatalogTrack[];
}

// Repo-owned, versioned catalog (no runtime dependency on external repos).
const CATALOG_URL = '/catalog/dj-catalog.v1.json';

let cache: { sets: CuratedSet[]; all: CuratedCatalogTrack[]; songs: CuratedCatalogTrack[] } | null = null;
let inflight: Promise<{ sets: CuratedSet[]; all: CuratedCatalogTrack[]; songs: CuratedCatalogTrack[] }> | null = null;

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asStringArray(value: unknown, max = 12): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean).slice(0, max);
}

function asInt(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function isYoutubeId(value: string): boolean {
  return /^[A-Za-z0-9_-]{11}$/.test(value);
}

function mapTrack(raw: RawTrack): CuratedCatalogTrack | null {
  const youtubeIds = asStringArray(raw.youtube_ids, 8).filter(isYoutubeId);
  const youtubeId = isYoutubeId(asString(raw.youtube_id)) ? asString(raw.youtube_id) : (youtubeIds[0] ?? '');
  const title = asString(raw.title).slice(0, 200);
  const artist = asString(raw.artist).slice(0, 200);
  const songId = asString(raw.song_id).slice(0, 140);
  if (!title || !youtubeId || !songId) return null;
  const durationSec = Math.max(0, asInt(raw.duration_sec, 0));
  let entrySec = clamp(asInt(raw.entry_sec, 0), 0, durationSec || 86400);
  let exitSec = clamp(asInt(raw.exit_sec, 0), 0, durationSec || 86400);
  if (durationSec > 0 && exitSec > durationSec) exitSec = durationSec;
  if (exitSec > 0 && entrySec >= exitSec) entrySec = Math.max(0, exitSec - 15);
  return {
    songId,
    title,
    artist,
    youtubeId,
    durationSec,
    entrySec,
    exitSec,
    playFull: raw.play_full === true,
    era: asString(raw.era).slice(0, 40),
    language: asString(raw.language).slice(0, 40),
    subtype: asString(raw.subtype).slice(0, 40),
    energy: clamp(asInt(raw.energy, 5), 0, 10),
    tags: asStringArray(raw.tags, 12).map((t) => t.slice(0, 40)),
    style: asString(raw.style).slice(0, 40),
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
  // Original copy (not sourced from external catalog).
  const langs = [...new Set(tracks.map((t) => t.language).filter(Boolean))];
  const subs = [...new Set(tracks.map((t) => t.subtype).filter(Boolean))];
  const bits = [...langs.slice(0, 2), ...subs.slice(0, 2)].map(niceLabel);
  return bits.length > 0 ? bits.join(' · ') : 'Curated mix';
}

export function __resetCuratedCatalogCacheForTests(): void {
  cache = null;
  inflight = null;
}

export async function loadCuratedCatalog(): Promise<{ sets: CuratedSet[]; all: CuratedCatalogTrack[]; songs: CuratedCatalogTrack[] }> {
  if (cache) return cache;
  if (inflight) return inflight;
  inflight = (async () => {
    const res = await fetch(CATALOG_URL, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Catalog fetch failed (${res.status})`);
    const data = (await res.json()) as CatalogDocument;
    if (!data || typeof data !== 'object' || !data.sets || typeof data.sets !== 'object') {
      throw new Error('Catalog format is invalid');
    }
    const all: CuratedCatalogTrack[] = [];
    const songs: CuratedCatalogTrack[] = [];
    const seenAll = new Set<string>();
    const sets: CuratedSet[] = [];
    for (const [id, list] of Object.entries(data.sets ?? {})) {
      if (!Array.isArray(list) || list.length === 0) continue;
      const tracks: CuratedCatalogTrack[] = [];
      const seen = new Set<string>();
      for (const raw of list) {
        const t = mapTrack(raw as RawTrack);
        if (!t || seen.has(t.songId)) continue;
        seen.add(t.songId);
        tracks.push(t);
        if (!seenAll.has(t.songId)) {
          seenAll.add(t.songId);
          all.push(t);
        }
        if (/^generic-/i.test(id) && !seenAll.has(`song:${t.songId}`)) {
          songs.push(t);
          seenAll.add(`song:${t.songId}`);
        }
      }
      if (tracks.length === 0) continue;
      sets.push({
        id,
        label: niceLabel(id),
        description: describeSet(id, tracks),
        tracks,
      });
    }
    // Fallback if the catalog has no generic-* buckets: use first track per song.
    const sourceSongs = songs.length > 0 ? songs : all;
    cache = { sets, all, songs: sourceSongs };
    return cache;
  })();
  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}
