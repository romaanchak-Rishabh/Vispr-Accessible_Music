import type { CuratedCatalogTrack } from './curatedCatalog';
import type { YouTubeSearchResult } from './youtubeSearch';

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Merge planner candidate groups with discovery (external) results first so
 * the candidate cap can never drop fresh YouTube search/grounding results when the
 * library or catalog is large. Preserves order and removes duplicate IDs.
 */
export function mergePlannerCandidates<T extends { id: string }>(
  external: T[],
  library: T[],
  catalog: T[],
  max = 60,
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const c of [...external, ...library, ...catalog]) {
    if (!c || typeof c.id !== 'string' || !c.id.trim() || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Turn a validated planner selection into the same reviewable curated-set
 * structure used for handpicked sets. Discovered YouTube results are treated
 * as curated songs by their real YouTube video id (`yt:<videoId>` candidate id
 * -> `youtubeId` + `yt:<videoId>` song id); cached catalog tracks keep their
 * original ids. Non-catalog/library ids are ignored.
 */
export function buildPlannedCuratedSet(
  trackIds: string[],
  catalogSongs: CuratedCatalogTrack[],
  ytResults: YouTubeSearchResult[],
  language = '',
): CuratedCatalogTrack[] {
  const catalogById = new Map(catalogSongs.map((s) => [s.songId, s]));
  const ytById = new Map(ytResults.map((r) => ['yt:' + r.videoId, r] as const));
  const out: CuratedCatalogTrack[] = [];
  for (const id of trackIds) {
    if (typeof id !== 'string') continue;
    if (id.startsWith('yt:')) {
      const r = ytById.get(id);
      if (!r || !VIDEO_ID_RE.test(r.videoId)) continue;
      out.push({
        songId: id,
        title: r.title || 'YouTube video',
        artist: r.artist || 'YouTube',
        youtubeId: r.videoId,
        durationSec: 0,
        entrySec: 0,
        exitSec: 0,
        playFull: true,
        era: 'recent',
        language: language || '',
        subtype: 'youtube-search',
        energy: 5,
        tags: ['youtube', 'search'],
        style: 'youtube',
      });
      continue;
    }
    const c = catalogById.get(id);
    if (c) out.push(c);
  }
  return out;
}
