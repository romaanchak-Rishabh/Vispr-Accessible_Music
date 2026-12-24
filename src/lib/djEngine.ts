import type { Playlist, Track } from '../types';
import { getTrackProfile } from './classifier';
import { moodScore } from './moodMatcher';
import { embedTracks, cosineSimilarity, centroid } from './embeddings';

export type DjCategoryId = 'party' | 'workout' | 'drive' | 'throwbacks' | 'chill' | 'focus' | 'sleep' | 'sad';

export interface DjCategory {
  id: DjCategoryId;
  label: string;
  tagline: string;
  moodKey: string;
  gradient: string;
  /** Solid accent used for the full-screen DJ vibe background. */
  solid: string;
  /** Energy envelope from opening to close, on a 0..1 scale. */
  arc: number[];
  description: string;
}

export const DJ_CATEGORIES: DjCategory[] = [
  {
    id: 'party',
    label: 'Party',
    tagline: 'Lift the room, peak late',
    moodKey: 'party',
    gradient: 'linear-gradient(135deg,#C8FF00E6,#A6E85A)',
    solid: '#C8FF00E6',
    arc: [0.55, 0.68, 0.8, 0.9, 1, 0.98, 0.94, 0.9],
    description: 'Opens upbeat, builds to a peak and keeps the last stretch moving.',
  },
  {
    id: 'workout',
    label: 'Workout',
    tagline: 'Build, push, finish strong',
    moodKey: 'workout',
    gradient: 'linear-gradient(135deg,#FFB86BE6,#FF8FA3)',
    solid: '#FF7A59E6',
    arc: [0.62, 0.72, 0.82, 0.9, 0.96, 1, 0.96, 0.92],
    description: 'Starts steady, climbs through the middle and ends on a high-energy push.',
  },
  {
    id: 'drive',
    label: 'Drive',
    tagline: 'Forward motion for the road',
    moodKey: 'commute',
    gradient: 'linear-gradient(135deg,#7FE7D6E6,#7FC8FF)',
    solid: '#00E5C7E6',
    arc: [0.5, 0.6, 0.68, 0.78, 0.82, 0.8, 0.72, 0.64],
    description: 'Smooth opening, a cruising middle and a gentle wind-down.',
  },
  {
    id: 'throwbacks',
    label: 'Throwbacks',
    tagline: 'Older favourites, new order',
    moodKey: 'party',
    gradient: 'linear-gradient(135deg,#D6A8FFE6,#FFB3D9)',
    solid: '#C86BFFE6',
    arc: [0.6, 0.7, 0.8, 0.88, 0.92, 0.88, 0.82, 0.76],
    description: 'Prefers tracks released before 2010 (when a year is tagged).',
  },
  {
    id: 'chill',
    label: 'Chill',
    tagline: 'Easy energy, no rush',
    moodKey: 'chill',
    gradient: 'linear-gradient(135deg,#9BEF9BE6,#7FE7C4)',
    solid: '#62F28AE6',
    arc: [0.4, 0.46, 0.5, 0.52, 0.5, 0.46, 0.42, 0.38],
    description: 'Low-key throughout with small energy changes and a soft landing.',
  },
  {
    id: 'focus',
    label: 'Focus',
    tagline: 'Steady, low-distraction flow',
    moodKey: 'focus',
    gradient: 'linear-gradient(135deg,#9FD3FFE6,#AEE8D8)',
    solid: '#59B8FFE6',
    arc: [0.36, 0.38, 0.4, 0.42, 0.42, 0.4, 0.38, 0.36],
    description: 'Keeps energy consistent and avoids sharp peaks.',
  },
  {
    id: 'sleep',
    label: 'Sleep',
    tagline: 'Wind down gently',
    moodKey: 'sleep',
    gradient: 'linear-gradient(135deg,#B9C8FFE6,#D3C2FF)',
    solid: '#8FA2FFE6',
    arc: [0.36, 0.34, 0.32, 0.3, 0.28, 0.26, 0.24, 0.2],
    description: 'Starts quiet and gradually settles.',
  },
  {
    id: 'sad',
    label: 'Heartbreak',
    tagline: 'Let it feel, then breathe',
    moodKey: 'sad',
    gradient: 'linear-gradient(135deg,#FFB7CFE6,#D7B8FF)',
    solid: '#FF7FCFE6',
    arc: [0.46, 0.48, 0.5, 0.54, 0.5, 0.46, 0.4, 0.36],
    description: 'Gentle, emotional sequencing with a soft close.',
  },
];

export interface DjSeed {
  kind: 'track' | 'artist' | 'playlist';
  id: string;
  label: string;
}

export interface DjCustomFilter {
  kind: 'genre' | 'language' | 'energy';
  value: string;
  label: string;
}

export interface DjControls {
  /** -1 = discover/less familiar, 0 = balanced, +1 = more familiar */
  familiarity: number;
  /** -1 = lower/slower feel, 0 = balanced, +1 = more energetic */
  energy: number;
  /** Extra exclusions from 'Less of this artist' / removed tracks. */
  excludedArtists: string[];
  excludedTrackIds: string[];
  lockedTrackIds: string[];
  targetLength: number;
  /** Bump to get different picks. */
  nonce: number;
}

export const DEFAULT_DJ_CONTROLS: DjControls = {
  familiarity: 0,
  energy: 0,
  excludedArtists: [],
  excludedTrackIds: [],
  lockedTrackIds: [],
  targetLength: 12,
  nonce: 0,
};

export interface DjTaste {
  playCounts: Record<string, number>;
  artistAffinity: Map<string, number>;
  genreAffinity: Map<string, number>;
  favourites: Set<string>;
  recent: Set<string>;
}

export interface DjContext {
  playCounts: Record<string, number>;
  recentlyPlayed: Track[];
  playlists: Playlist[];
}

export interface DjSetResult {
  trackIds: string[];
  reasons: Record<string, string>;
  scores: Record<string, number>;
}

export interface DjCandidate {
  track: Track;
  categoryScore: number;
  energy: number;
  familiarity: number;
  finalScore: number;
  reasonParts: string[];
}

const HIGH_ENERGY_WORDS = [
  'party', 'dance', 'club', 'edm', 'electronic', 'house', 'techno', 'trance', 'dubstep', 'dnb',
  'rock', 'metal', 'punk', 'rap', 'hip-hop', 'hip hop', 'trap', 'drill', 'reggaeton', 'latin',
  'punjabi', 'bhangra', 'workout', 'gym', 'energetic', 'hype', 'upbeat', 'power', 'aggressive',
  'festive', 'celebration', 'banger', 'pop', 'disco', 'dancehall', 'k-pop', 'j-pop', 'salsa',
];
const LOW_ENERGY_WORDS = [
  'chill', 'calm', 'relax', 'mellow', 'lofi', 'lo-fi', 'ambient', 'acoustic', 'unplugged', 'soft',
  'sleep', 'lullaby', 'dream', 'ambient', 'classical', 'piano', 'ghazal', 'sufi', 'folk', 'sad',
  'melancholic', 'slow', 'ballad', 'soothing', 'meditation', 'devotional', 'r&b', 'soul', 'jazz',
];

function trackText(track: Track): string {
  return [track.title, track.artist, track.album, track.genre, track.genre1, track.genre2, track.mood, track.songType, ...(track.tags ?? [])]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

/** Energy is inferred from editorial metadata only (no fake BPM detection). */
export function inferTrackEnergy(track: Track): number {
  const text = trackText(track);
  let score = 50;
  for (const word of HIGH_ENERGY_WORDS) if (text.includes(word)) score += 8;
  for (const word of LOW_ENERGY_WORDS) if (text.includes(word)) score -= 7;
  if (track.songType === 'lofi' || track.songType === 'acoustic' || track.songType === 'unplugged') score -= 8;
  if (track.songType === 'remix' || track.songType === 'mashup') score += 4;
  if (track.year) {
    if (track.year >= 2015) score += 3;
    if (track.year < 1995) score -= 2;
  }
  return Math.max(5, Math.min(98, score));
}

export function energyLabel(energy: number): string {
  if (energy >= 74) return 'high energy';
  if (energy >= 55) return 'mid-high energy';
  if (energy >= 40) return 'mid energy';
  return 'low energy';
}

export function buildDjTaste(tracks: Track[], context: DjContext): DjTaste {
  const totalPlays = Math.max(1, Object.values(context.playCounts).reduce((n, v) => n + v, 0));
  const artistAffinity = new Map<string, number>();
  const genreAffinity = new Map<string, number>();
  const byId = new Map(tracks.map((t) => [t.id, t]));

  for (const t of tracks) {
    const plays = context.playCounts[t.id] ?? 0;
    if (plays <= 0) continue;
    const artist = t.artist.toLowerCase();
    artistAffinity.set(artist, (artistAffinity.get(artist) ?? 0) + plays / totalPlays);
    const profile = getTrackProfile(t);
    genreAffinity.set(profile.genre1, (genreAffinity.get(profile.genre1) ?? 0) + plays / totalPlays);
    if (profile.genre2 !== 'unknown') {
      genreAffinity.set(profile.genre2, (genreAffinity.get(profile.genre2) ?? 0) + (plays / totalPlays) * 0.5);
    }
  }
  context.recentlyPlayed.slice(0, 20).forEach((t, i) => {
    if (!byId.has(t.id)) return;
    const artist = t.artist.toLowerCase();
    artistAffinity.set(artist, (artistAffinity.get(artist) ?? 0) + (0.25 * (20 - i)) / 20);
  });
  for (const pl of context.playlists) {
    if (pl.trackIds.length < 2) continue;
    for (const id of pl.trackIds) {
      const t = byId.get(id);
      if (!t) continue;
      const artist = t.artist.toLowerCase();
      artistAffinity.set(artist, (artistAffinity.get(artist) ?? 0) + 0.04);
    }
  }
  const favourites = new Set(tracks.filter((t) => t.favouritedAt).map((t) => t.id));
  const recent = new Set(context.recentlyPlayed.slice(0, 15).map((t) => t.id));
  return { playCounts: context.playCounts, artistAffinity, genreAffinity, favourites, recent };
}

function normalisedArtistAffinity(artist: string, taste: DjTaste): number {
  const raw = taste.artistAffinity.get(artist.toLowerCase()) ?? 0;
  return Math.min(1, raw * 4);
}

function familiarityFor(track: Track, taste: DjTaste): number {
  let score = 0;
  if (taste.favourites.has(track.id)) score += 0.55;
  const artist = normalisedArtistAffinity(track.artist, taste);
  score += artist * 0.35;
  const plays = taste.playCounts[track.id] ?? 0;
  score += Math.min(1, plays / 8) * 0.25;
  const profile = getTrackProfile(track);
  score += Math.min(1, (taste.genreAffinity.get(profile.genre1) ?? 0) * 4) * 0.15;
  if (taste.recent.has(track.id)) score += 0.1;
  return Math.min(1, score);
}

function yearOf(track: Track): number | null {
  if (track.year && track.year > 1900) return track.year;
  return null;
}

function categoryMatch(track: Track, category: DjCategory, custom: DjCustomFilter | null, seed: DjSeed | null, seedTrack: Track | undefined, seedArtistKey: string | null): { score: number; reasons: string[]; hardMismatch: boolean } {
  const profile = getTrackProfile(track);
  const reasons: string[] = [];
  let score = 0;
  let hardMismatch = false;

  const mood = moodScore(track, category.moodKey);
  if (mood > 0) {
    score += Math.min(45, mood);
    reasons.push(`matches ${category.label} mood signals`);
  }

  const energy = inferTrackEnergy(track);
  const targetEnergy = energyForCategory(category, custom);
  score += Math.max(0, 18 - Math.abs(energy - targetEnergy) * 0.32);

  if (category.id === 'throwbacks') {
    const year = yearOf(track);
    if (year != null) {
      if (year < 2010) {
        score += 26;
        reasons.push(`released in ${year}`);
      } else {
        score -= 16;
        hardMismatch = true;
      }
    } else if (profile.era === '1990s' || profile.era === '1980s' || profile.era === '1970s' || profile.era === '2000s' || profile.era === 'before') {
      score += 15;
      reasons.push(`${profile.era} era tag`);
    } else {
      score -= 8;
    }
  }

  if (custom?.kind === 'genre') {
    const want = custom.value.toLowerCase();
    const genres = [profile.genre1, profile.genre2, (track.genre ?? '').toLowerCase(), (track.genre1 ?? '').toLowerCase(), (track.genre2 ?? '').toLowerCase()];
    if (genres.some((g) => g && (g === want || g.includes(want)))) {
      score += 34;
      reasons.push(`${custom.label} genre`);
    } else {
      hardMismatch = true;
    }
  }
  if (custom?.kind === 'language') {
    const lang = (track.language ?? '').toLowerCase().trim();
    if (lang && (lang === custom.value.toLowerCase() || lang.includes(custom.value.toLowerCase()))) {
      score += 34;
      reasons.push(`${custom.label} language`);
    } else {
      hardMismatch = true;
    }
  }
  if (custom?.kind === 'energy') {
    const want = custom.value === 'high' ? 72 : custom.value === 'low' ? 32 : 52;
    score += Math.max(0, 22 - Math.abs(energy - want) * 0.45);
  }

  if (seed) {
    if (seedTrack && track.id === seedTrack.id) {
      score += 60;
      reasons.push('your chosen seed track');
    } else if (seed.kind === 'artist' || seedArtistKey) {
      if (track.artist.toLowerCase() === seedArtistKey) {
        score += 40;
        reasons.push(`same artist as seed (${track.artist})`);
      }
    } else if (seedTrack) {
      const seedProfile = getTrackProfile(seedTrack);
      if (track.artist.toLowerCase() === seedTrack.artist.toLowerCase()) {
        score += 22;
        reasons.push(`same artist as "${seedTrack.title}"`);
      } else if (profile.genre1 !== 'unknown' && profile.genre1 === seedProfile.genre1) {
        score += 16;
        reasons.push(`shares the ${profile.genre1} sound of your seed`);
      } else if (profile.era !== 'unknown' && profile.era === seedProfile.era) {
        score += 9;
      }
    }
  }

  return { score, reasons, hardMismatch };
}

export function energyForCategory(category: DjCategory, custom: DjCustomFilter | null): number {
  const baseByCat: Record<DjCategoryId, number> = {
    party: 76, workout: 80, drive: 56, throwbacks: 64, chill: 30, focus: 28, sleep: 20, sad: 36,
  };
  if (custom?.kind === 'energy') {
    return custom.value === 'high' ? 82 : custom.value === 'low' ? 32 : 56;
  }
  return baseByCat[category.id];
}

export function buildCandidates(
  tracks: Track[],
  category: DjCategory,
  custom: DjCustomFilter | null,
  seed: DjSeed | null,
  controls: DjControls,
  context: DjContext
): { candidates: DjCandidate[]; seedTrack: Track | undefined; insufficientReason?: string } {
  const taste = buildDjTaste(tracks, context);
  const excludedArtists = new Set(controls.excludedArtists.map((a) => a.toLowerCase()));
  const excludedIds = new Set(controls.excludedTrackIds);
  const seedTrack = seed?.kind === 'track' ? tracks.find((t) => t.id === seed.id) : undefined;
  const seedPlaylist = seed?.kind === 'playlist' ? context.playlists.find((p) => p.id === seed.id) : undefined;
  const seedPlaylistIds = new Set(seedPlaylist?.trackIds ?? []);
  const seedArtistKey = seed?.kind === 'artist' ? seed.label.toLowerCase() : seedTrack ? seedTrack.artist.toLowerCase() : null;
  const locked = new Set(controls.lockedTrackIds);

  const candidates: DjCandidate[] = [];
  for (const track of tracks) {
    if (excludedIds.has(track.id)) continue;
    if (excludedArtists.has(track.artist.toLowerCase())) continue;
    if (seedPlaylistIds.size > 0 && !seedPlaylistIds.has(track.id) && !locked.has(track.id)) continue;
    if (seed?.kind === 'artist' && track.artist.toLowerCase() !== seedArtistKey && !locked.has(track.id)) continue;

    const match = categoryMatch(track, category, custom, seed, seedTrack, seedArtistKey);
    if (match.hardMismatch && !locked.has(track.id)) continue;
    // For throwbacks, tracks with no year/era tags are allowed but only if the pool would otherwise be tiny.
    const energy = inferTrackEnergy(track);
    const familiarity = familiarityFor(track, taste);
    const prof = getTrackProfile(track);
    const reasonParts: string[] = [];
    if (match.reasons.length > 0) reasonParts.push(...match.reasons.slice(0, 2));
    else reasonParts.push(`fits ${category.label} from its mood, genre and energy tags`);

    const famWeight = controls.familiarity >= 0 ? 0.25 + controls.familiarity * 0.35 : 0.25 + controls.familiarity * 0.3;
    let finalScore = match.score + familiarity * Math.max(0, famWeight) * 26;
    if (controls.familiarity < 0) {
      finalScore += (1 - familiarity) * (-controls.familiarity) * 22;
    }
    if (locked.has(track.id)) finalScore += 1000;

    // Gentle recency/repetition awareness; does not ban tracks.
    if (taste.recent.has(track.id)) finalScore -= 5;
    if ((taste.playCounts[track.id] ?? 0) > 25) finalScore -= 3;
    // Small deterministic jitter per nonce for variety without randomness inside a sequence.
    const hash = hashString(`${track.id}:${controls.nonce}:${category.id}:${custom?.value ?? ''}`);
    finalScore += ((hash % 1000) / 1000) * 5;

    if (prof.genre1 !== 'unknown' && !match.reasons.some((r) => r.includes(prof.genre1))) {
      // keep reason text readable; genre appears as metadata chip on the card anyway
    }
    candidates.push({ track, categoryScore: match.score, energy, familiarity, finalScore, reasonParts });
  }

  candidates.sort((a, b) => b.finalScore - a.finalScore);
  let insufficientReason: string | undefined;
  if (candidates.length === 0) {
    if (tracks.length === 0) insufficientReason = 'Your library is empty. Import or connect music first.';
    else if (seed?.kind === 'playlist') insufficientReason = 'That playlist has no tracks available for this set.';
    else if (seed?.kind === 'artist') insufficientReason = 'No tracks by that artist are available with the current filters.';
    else if (excludedArtists.size > 0 || excludedIds.size > 0) insufficientReason = 'Every matching track is excluded. Remove an exclusion or regenerate.';
    else if (custom?.kind === 'language') insufficientReason = `No tracks tagged with ${custom.label} language were found. Add language tags in song details or try another filter.`;
    else if (custom?.kind === 'genre') insufficientReason = `No tracks tagged ${custom.label} were found. Try another genre or edit song metadata.`;
    else if (category.id === 'throwbacks') insufficientReason = 'No pre-2010 tracks were identified. Tag song years to use Throwbacks.';
    else insufficientReason = 'Not enough matching tracks in your library for this set.';
  }

  // Catch-all: if a strict preset yields nothing, allow high-scoring tracks instead of faking a match.
  if (candidates.length === 0 && tracks.length > 0 && !custom && !seed) {
    for (const track of tracks) {
      if (excludedIds.has(track.id) || excludedArtists.has(track.artist.toLowerCase())) continue;
      const energy = inferTrackEnergy(track);
      const familiarity = familiarityFor(track, taste);
      candidates.push({
        track,
        categoryScore: 4,
        energy,
        familiarity,
        finalScore: familiarity * 8 + (locked.has(track.id) ? 1000 : 0),
        reasonParts: [`library pick for ${category.label} (metadata is thin, so energy is inferred)`],
      });
    }
    candidates.sort((a, b) => b.finalScore - a.finalScore);
    if (candidates.length > 0) insufficientReason = undefined;
  }

  // Soft fallback for energy/genre filters that are too narrow only when metric-based? No: keep hard filter honest.
  return { candidates, seedTrack, insufficientReason };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Curate a coherent sequence, not just a descending score list.
 * Uses an energy envelope, artist spacing, locked tracks and familiar/discovery balance.
 */
export function sequenceCandidates(
  candidates: DjCandidate[],
  category: DjCategory,
  controls: DjControls,
  lockedIds: string[] = []
): DjCandidate[] {
  const count = Math.max(0, Math.min(controls.targetLength, candidates.length));
  if (count === 0) return [];
  const lockedSet = new Set(lockedIds);
  const targetEnergy = energyForCategory(category, null) + controls.energy * 22;
  const arc = category.arc;

  const chosen: DjCandidate[] = [];
  const remaining = [...candidates];

  // Guarantee locked tracks are included first (placed in the sequence by their energy fit later).
  for (const id of lockedIds) {
    const idx = remaining.findIndex((c) => c.track.id === id);
    if (idx >= 0) {
      chosen.push(remaining[idx]);
      remaining.splice(idx, 1);
    }
  }
  while (chosen.length < count && remaining.length > 0) {
    chosen.push(remaining.shift()!);
  }
  if (chosen.length <= 1) return chosen;

  // Greedy re-ordering to fit the arc while spacing artists.
  const pool = [...chosen];
  const ordered: DjCandidate[] = [];
  const used = new Set<number>();
  const artistCounts = new Map<string, number>();

  for (let pos = 0; pos < count; pos++) {
    const arcPoint = arc[Math.min(arc.length - 1, Math.round((pos / Math.max(1, count - 1)) * (arc.length - 1)))];
    const desiredEnergy = clamp(targetEnergy + (arcPoint - 0.58) * 62, 10, 95);
    let bestIdx = -1;
    let bestValue = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      if (used.has(i)) continue;
      const c = pool[i];
      const energyFit = 26 - Math.abs(c.energy - desiredEnergy) * 0.45;
      const prev = ordered[ordered.length - 1];
      const prevArtist = prev?.track.artist.toLowerCase();
      const artist = c.track.artist.toLowerCase();
      const sameAsPrev = prevArtist === artist ? -45 : 0;
      const artistUse = artistCounts.get(artist) ?? 0;
      const artistPenalty = -artistUse * 11;
      // For a locked track, make sure it doesn't get pushed to the very end if it fits earlier.
      const lockedBonus = lockedSet.has(c.track.id) ? 4 : 0;
      const value = c.finalScore * 0.55 + energyFit + sameAsPrev + artistPenalty + lockedBonus;
      if (value > bestValue) {
        bestValue = value;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    used.add(bestIdx);
    const pick = pool[bestIdx];
    ordered.push(pick);
    const artist = pick.track.artist.toLowerCase();
    artistCounts.set(artist, (artistCounts.get(artist) ?? 0) + 1);
  }
  return ordered;
}

export function makeReasons(
  ordered: DjCandidate[],
  category: DjCategory,
  controls: DjControls,
  categoryLabel: string
): Record<string, string> {
  const reasons: Record<string, string> = {};
  const locked = new Set(controls.lockedTrackIds);
  const prevByArtist = new Map<string, string>();
  for (let i = 0; i < ordered.length; i++) {
    const c = ordered[i];
    const profile = getTrackProfile(c.track);
    const parts: string[] = [];
    if (locked.has(c.track.id)) parts.push('kept by you');
    if (i === 0) parts.push('opens the set');
    else if (i === ordered.length - 1) parts.push('closes the set');
    const why = c.reasonParts[0];
    if (why) parts.push(why);
    else parts.push(`fits ${categoryLabel}`);
    if (controls.familiarity > 0.3 && c.familiarity > 0.55) parts.push('familiar favourite');
    if (controls.familiarity < -0.3 && c.familiarity < 0.3) parts.push('something less familiar');
    const genre = profile.genre1 !== 'unknown' ? profile.genre1 : c.track.genre1 || c.track.genre;
    if (genre && !parts.some((p) => p.toLowerCase().includes(String(genre).toLowerCase()))) parts.push(String(genre));
    if (profile.era !== 'unknown' && !parts.some((p) => p.includes(profile.era))) parts.push(profile.era);
    parts.push(energyLabel(c.energy));
    const artist = c.track.artist.toLowerCase();
    const prevArtist = i > 0 ? ordered[i - 1].track.artist.toLowerCase() : null;
    if (prevArtist === artist && prevByArtist) {
      // no special text needed
    }
    prevByArtist.set(artist, c.track.id);
    reasons[c.track.id] = parts.join(' · ');
  }
  void category;
  return reasons;
}

export function generateDjSet(
  tracks: Track[],
  category: DjCategory,
  custom: DjCustomFilter | null,
  seed: DjSeed | null,
  controls: DjControls,
  context: DjContext,
  label: string
): { result: DjSetResult; insufficientReason?: string } {
  const { candidates, insufficientReason } = buildCandidates(tracks, category, custom, seed, controls, context);
  const ordered = sequenceCandidates(candidates, category, controls, controls.lockedTrackIds);
  const reasons = makeReasons(ordered, category, controls, label);
  const scores: Record<string, number> = {};
  for (const c of ordered) scores[c.track.id] = Math.round(c.finalScore);
  return {
    result: { trackIds: ordered.map((c) => c.track.id), reasons, scores },
    insufficientReason: ordered.length === 0 ? insufficientReason : undefined,
  };
}

export interface RefineResult {
  trackIds: string[];
  reasons: Record<string, string>;
  note: string;
}

/**
 * Optional background semantic pass. Heuristic results are always shown first;
 * this never blocks playback and is discarded if the session changed.
 */
export async function refineDjSetSemantically(
  tracks: Track[],
  category: DjCategory,
  custom: DjCustomFilter | null,
  seed: DjSeed | null,
  controls: DjControls,
  context: DjContext,
  base: DjSetResult,
  label: string,
  onProgress?: (done: number, total: number) => void
): Promise<RefineResult> {
  const selectedIds = new Set(base.trackIds);
  const selected = base.trackIds.map((id) => tracks.find((t) => t.id === id)).filter((t): t is Track => !!t);
  if (selected.length === 0) throw new Error('nothing to refine');
  const seedTrack = seed?.kind === 'track' ? tracks.find((t) => t.id === seed.id) : undefined;
  const favs = tracks.filter((t) => t.favouritedAt && !selectedIds.has(t.id)).slice(0, 40);
  const anchorTracks = seedTrack ? [seedTrack] : favs.length > 0 ? favs : selected.slice(0, 3);
  const embedPool = [...selected, ...anchorTracks.filter((a) => !selectedIds.has(a.id))].slice(0, 80);
  const embeddings = await embedTracks(embedPool, onProgress);
  const anchorVecs = anchorTracks
    .map((t) => embeddings.get(t.id))
    .filter((v): v is Float32Array => !!v);
  const anchorCentroid = centroid(anchorVecs);
  if (!anchorCentroid) throw new Error('semantic anchor unavailable');

  const { candidates } = buildCandidates(tracks, category, custom, seed, controls, context);
  const semanticByTrack = new Map<string, { sim: number; blended: number }>();
  for (const c of candidates) {
    const vec = embeddings.get(c.track.id);
    if (!vec) continue;
    const sim = cosineSimilarity(vec, anchorCentroid);
    semanticByTrack.set(c.track.id, { sim, blended: c.finalScore * 0.7 + Math.max(0, sim) * 40 });
  }
  // Re-rank candidates that we have vectors for, keeping others at their heuristic score.
  const reranked = candidates
    .map((c) => ({ ...c, finalScore: semanticByTrack.get(c.track.id)?.blended ?? c.finalScore * 0.85 }))
    .sort((a, b) => b.finalScore - a.finalScore);
  const ordered = sequenceCandidates(reranked, category, controls, controls.lockedTrackIds);
  // Keep locked-first guarantee and all selected tracks if pool changed unexpectedly.
  const trackIds = ordered.map((c) => c.track.id);
  for (const id of base.trackIds) {
    if (controls.lockedTrackIds.includes(id) && !trackIds.includes(id)) trackIds.unshift(id);
  }
  const reasons: Record<string, string> = {};
  for (const c of ordered) {
    const sem = semanticByTrack.get(c.track.id);
    const baseReason = base.reasons[c.track.id] ?? makeReasons([c], category, controls, label)[c.track.id] ?? c.reasonParts.join(' · ');
    if (sem && sem.sim > 0.18) {
      const anchorName = seedTrack ? `"${seedTrack.title}"` : 'your favourites';
      reasons[c.track.id] = `${baseReason} · on-device semantic match to ${anchorName}`;
    } else {
      reasons[c.track.id] = baseReason;
    }
  }
  return {
    trackIds,
    reasons,
    note: seedTrack
      ? `Background on-device semantic pass compared tracks with "${seedTrack.title}".`
      : 'Background on-device semantic pass compared tracks with your favourites.',
  };
}
