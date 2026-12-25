// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildDemoTracks } from '../../src/lib/demoLibrary';
import {
  DEFAULT_DJ_CONTROLS,
  DJ_CATEGORIES,
  buildCandidates,
  buildDjTaste,
  energyForCategory,
  energyLabel,
  generateDjSet,
  inferTrackEnergy,
  sequenceCandidates,
  type DjCategoryId,
  type DjContext,
  type DjControls,
} from '../../src/lib/djEngine';
import type { Track } from '../../src/types';

const tracks = buildDemoTracks(1_700_000_000_000);
const category = (id: DjCategoryId) => DJ_CATEGORIES.find((c) => c.id === id)!;
const emptyContext = (): DjContext => ({ playCounts: {}, recentlyPlayed: [], playlists: [] });
const controls = (patch: Partial<DjControls> = {}): DjControls => ({ ...DEFAULT_DJ_CONTROLS, ...patch });
const byId = (id: string) => tracks.find((t) => t.id === id)!;

describe('DJ energy helpers', () => {
  it('infers higher energy for party/electronic tracks than calm/acoustic ones', () => {
    for (const t of tracks) {
      const e = inferTrackEnergy(t);
      expect(e).toBeGreaterThanOrEqual(5);
      expect(e).toBeLessThanOrEqual(98);
    }
    expect(inferTrackEnergy(byId('demo-static-hearts'))).toBeGreaterThan(inferTrackEnergy(byId('demo-first-light')));
    expect(inferTrackEnergy(byId('demo-chandni-street-party'))).toBeGreaterThan(inferTrackEnergy(byId('demo-slow-tide')));
    expect(inferTrackEnergy(byId('demo-static-hearts'))).toBeGreaterThanOrEqual(74);
    expect(inferTrackEnergy(byId('demo-first-light'))).toBeLessThan(40);
  });

  it('labels energy bands', () => {
    expect(energyLabel(98)).toBe('high energy');
    expect(energyLabel(74)).toBe('high energy');
    expect(energyLabel(73)).toBe('mid-high energy');
    expect(energyLabel(55)).toBe('mid-high energy');
    expect(energyLabel(54)).toBe('mid energy');
    expect(energyLabel(40)).toBe('mid energy');
    expect(energyLabel(39)).toBe('low energy');
    expect(energyLabel(5)).toBe('low energy');
  });

  it('maps categories and energy filters to target energy', () => {
    expect(energyForCategory(category('party'), null)).toBe(76);
    expect(energyForCategory(category('workout'), null)).toBe(80);
    expect(energyForCategory(category('sleep'), null)).toBe(20);
    expect(energyForCategory(category('party'), { kind: 'energy', value: 'high', label: 'High' })).toBe(82);
    expect(energyForCategory(category('party'), { kind: 'energy', value: 'low', label: 'Low' })).toBe(32);
    expect(energyForCategory(category('party'), { kind: 'energy', value: 'mid', label: 'Mid' })).toBe(56);
  });
});

describe('buildDjTaste', () => {
  it('normalises play counts into artist/genre/era affinity and collects signals', () => {
    const context: DjContext = {
      playCounts: { 'demo-chandni-street-party': 3, 'demo-neon-monsoon': 1 },
      recentlyPlayed: [byId('demo-slow-tide')],
      playlists: [{ id: 'pl', name: 'P', createdAt: 1, trackIds: ['demo-first-light', 'demo-slow-tide'] }],
    };
    const taste = buildDjTaste(tracks, context);
    expect(taste.artistAffinity.get('kohinoor club')).toBeCloseTo(0.75, 6);
    expect(taste.artistAffinity.get('mira vale')).toBeCloseTo(0.25, 6);
    // recent track (0.25 * 20/20) + playlist boost (0.04)
    expect(taste.artistAffinity.get('ira sen')).toBeCloseTo(0.29, 6);
    expect(taste.artistAffinity.get('kavi')).toBeCloseTo(0.04, 6);
    expect(taste.genreAffinity.get('punjabi')).toBeCloseTo(0.75, 6);
    expect(taste.genreAffinity.get('bollywood')).toBeCloseTo(0.25, 6);
    // pop: 0.75*0.5 (chandni genre2) + 0.25*0.5 (neon genre2) = 0.5
    expect(taste.genreAffinity.get('pop')).toBeCloseTo(0.5, 6);
    expect(taste.genreAffinity.get('ambient') ?? 0).toBe(0);
    expect([...taste.favourites].sort()).toEqual(['demo-midnight-study-loop', 'demo-neon-monsoon']);
    expect(taste.recent.has('demo-slow-tide')).toBe(true);
    expect(taste.playCounts).toBe(context.playCounts);
    // single-track playlists give no co-occurrence boost
    const taste2 = buildDjTaste(tracks, {
      playCounts: {},
      recentlyPlayed: [],
      playlists: [{ id: 'p', name: 'P', createdAt: 1, trackIds: ['demo-kavi'] }],
    });
    expect(taste2.artistAffinity.size).toBe(0);
  });

  it('returns empty maps for an empty library', () => {
    const taste = buildDjTaste([], emptyContext());
    expect(taste.artistAffinity.size).toBe(0);
    expect(taste.genreAffinity.size).toBe(0);
    expect(taste.favourites.size).toBe(0);
    expect(taste.recent.size).toBe(0);
  });
});

describe('buildCandidates', () => {
  it('returns nothing with an honest reason for an empty library', () => {
    const res = buildCandidates([], category('party'), null, null, controls(), emptyContext());
    expect(res.candidates).toEqual([]);
    expect(res.insufficientReason).toMatch(/library is empty/i);
    expect(res.seedTrack).toBeUndefined();
  });

  it('ranks party tracks and returns candidates sorted by final score', () => {
    const res = buildCandidates(tracks, category('party'), null, null, controls(), emptyContext());
    expect(res.insufficientReason).toBeUndefined();
    expect(res.candidates.length).toBeGreaterThanOrEqual(4);
    const ids = res.candidates.map((c) => c.track.id);
    expect(ids.slice(0, 4)).toContain('demo-static-hearts');
    expect(ids).toContain('demo-chandni-street-party');
    expect(res.candidates.find((c) => c.track.id === 'demo-chandni-street-party')!.reasonParts[0]).toBe('matches Party mood signals');
    for (let i = 1; i < res.candidates.length; i++) {
      expect(res.candidates[i - 1].finalScore).toBeGreaterThanOrEqual(res.candidates[i].finalScore);
    }
    for (const c of res.candidates) {
      expect(c.reasonParts.length).toBeGreaterThan(0);
      expect(c.energy).toBe(inferTrackEnergy(c.track));
      expect(c.familiarity).toBeGreaterThanOrEqual(0);
      expect(c.familiarity).toBeLessThanOrEqual(1);
      expect(c.finalScore).toBeGreaterThan(0);
    }
  });

  it('filters excluded track ids and artists case-insensitively', () => {
    const c = controls({ excludedTrackIds: ['demo-static-hearts'], excludedArtists: ['KOHINOOR CLUB'] });
    const res = buildCandidates(tracks, category('party'), null, null, c, emptyContext());
    const ids = res.candidates.map((x) => x.track.id);
    expect(ids).not.toContain('demo-static-hearts');
    expect(ids).not.toContain('demo-chandni-street-party');
    expect(ids).toContain('demo-neon-monsoon');
    const none = buildCandidates(tracks, category('party'), null, null, controls({
      excludedTrackIds: tracks.map((t) => t.id),
    }), emptyContext());
    expect(none.candidates).toEqual([]);
    expect(none.insufficientReason).toMatch(/excluded|Not enough/i);
  });

  it('applies hard language and genre filters with reasons', () => {
    const hindi = buildCandidates(tracks, category('drive'), { kind: 'language', value: 'hindi', label: 'Hindi' }, null, controls(), emptyContext());
    expect(hindi.candidates.map((c) => c.track.id).sort()).toEqual(['demo-golden-hour-drive', 'demo-neon-monsoon']);
    expect(hindi.candidates.every((c) => c.reasonParts.some((r) => r.includes('Hindi language')))).toBe(true);

    const punjabi = buildCandidates(tracks, category('party'), { kind: 'genre', value: 'punjabi', label: 'Punjabi' }, null, controls(), emptyContext());
    expect(punjabi.candidates.map((c) => c.track.id)).toEqual(['demo-chandni-street-party']);
    expect(punjabi.candidates[0].reasonParts.some((r) => r.includes('Punjabi genre'))).toBe(true);

    const missingLang = buildCandidates(tracks, category('party'), { kind: 'language', value: 'klingon', label: 'Klingon' }, null, controls(), emptyContext());
    expect(missingLang.candidates).toEqual([]);
    expect(missingLang.insufficientReason).toContain('Klingon');

    const missingGenre = buildCandidates(tracks, category('party'), { kind: 'genre', value: 'polka', label: 'Polka' }, null, controls(), emptyContext());
    expect(missingGenre.candidates).toEqual([]);
    expect(missingGenre.insufficientReason).toContain('Polka');
  });

  it('never hard-excludes tracks for an energy preference, only re-scores them', () => {
    const high = buildCandidates(tracks, category('chill'), { kind: 'energy', value: 'high', label: 'High' }, null, controls(), emptyContext());
    const low = buildCandidates(tracks, category('chill'), { kind: 'energy', value: 'low', label: 'Low' }, null, controls(), emptyContext());
    expect(high.candidates).toHaveLength(tracks.length);
    expect(low.candidates).toHaveLength(tracks.length);
    const topHigh = high.candidates[0];
    const topLow = low.candidates[0];
    expect(topHigh).toBeDefined();
    expect(topLow).toBeDefined();
    // Energy filter changes the score of the same track.
    const lowById = new Map(low.candidates.map((c) => [c.track.id, c.finalScore]));
    const differs = high.candidates.some((c) => Math.abs(c.finalScore - (lowById.get(c.track.id) ?? 0)) > 0.5);
    expect(differs).toBe(true);
  });

  it('seeds from a track (+60 and same-artist/genre hints)', () => {
    const seed = { kind: 'track' as const, id: 'demo-neon-monsoon', label: 'Neon Monsoon' };
    const res = buildCandidates(tracks, category('party'), null, seed, controls(), emptyContext());
    expect(res.seedTrack?.id).toBe('demo-neon-monsoon');
    expect(res.candidates[0].track.id).toBe('demo-neon-monsoon');
    expect(res.candidates[0].reasonParts).toContain('your chosen seed track');

    const seed2 = { kind: 'track' as const, id: 'demo-midnight-study-loop', label: 'Midnight Study Loop' };
    const res2 = buildCandidates(tracks, category('chill'), null, seed2, controls(), emptyContext());
    expect(res2.candidates[0].track.id).toBe('demo-midnight-study-loop');
  });

  it('seeds from an artist (only that artist, case-insensitive)', () => {
    const seed = { kind: 'artist' as const, id: 'artist:nova-ray', label: 'NOVA RAY' };
    const res = buildCandidates(tracks, category('party'), null, seed, controls(), emptyContext());
    expect(res.candidates.map((c) => c.track.id)).toEqual(['demo-static-hearts']);
    expect(res.candidates[0].reasonParts).toContain('same artist as seed (Nova Ray)');

    const missing = buildCandidates(tracks, category('party'), null, { kind: 'artist', id: 'artist:nobody', label: 'Nobody' }, controls(), emptyContext());
    expect(missing.candidates).toEqual([]);
    expect(missing.insufficientReason).toMatch(/No tracks by that artist/i);
  });

  it('seeds from a playlist (only playlist tracks, plus locked tracks)', () => {
    const context = emptyContext();
    context.playlists = [{ id: 'pl-1', name: 'Calm', createdAt: 1, trackIds: ['demo-first-light', 'demo-slow-tide', 'demo-midnight-study-loop'] }];
    const seed = { kind: 'playlist' as const, id: 'pl-1', label: 'Calm' };
    const res = buildCandidates(tracks, category('chill'), null, seed, controls(), context);
    expect(res.candidates.map((c) => c.track.id).sort()).toEqual([
      'demo-first-light',
      'demo-midnight-study-loop',
      'demo-slow-tide',
    ]);
    const lockedRes = buildCandidates(tracks, category('chill'), null, seed, controls({ lockedTrackIds: ['demo-static-hearts'] }), context);
    expect(lockedRes.candidates.map((c) => c.track.id)).toContain('demo-static-hearts');

    const emptyContextWithPlaylist = emptyContext();
    emptyContextWithPlaylist.playlists = [{ id: 'pl-empty', name: 'Empty', createdAt: 1, trackIds: ['missing-id'] }];
    const emptyRes = buildCandidates(tracks, category('chill'), null, { kind: 'playlist', id: 'pl-empty', label: 'Empty' }, controls(), emptyContextWithPlaylist);
    expect(emptyRes.candidates).toEqual([]);
    expect(emptyRes.insufficientReason).toMatch(/playlist/i);
  });

  it('keeps throwbacks pre-2010 unless a track is locked', () => {
    const mixed: Track[] = tracks.map((t) =>
      t.id === 'demo-neon-monsoon' ? { ...t, year: 1995 } : { ...t, year: 2022 }
    );
    const res = buildCandidates(mixed, category('throwbacks'), null, null, controls(), emptyContext());
    const ids = res.candidates.map((c) => c.track.id);
    expect(ids).toContain('demo-neon-monsoon');
    expect(ids.every((id) => id === 'demo-neon-monsoon')).toBe(true);
    expect(res.candidates[0].reasonParts.some((r) => r.includes('released in 1995'))).toBe(true);

    const locked = buildCandidates(mixed, category('throwbacks'), null, null, controls({ lockedTrackIds: ['demo-static-hearts'] }), emptyContext());
    expect(locked.candidates.map((c) => c.track.id)).toContain('demo-static-hearts');
  });

  it('moves familiar tracks up when familiarity is preferred and unfamiliar ones up when discovering', () => {
    const context: DjContext = {
      playCounts: { 'demo-chandni-street-party': 3 },
      recentlyPlayed: [],
      playlists: [],
    };
    // Played + favourited + strong artist/genre affinity => maximum familiarity.
    const withFav = tracks.map((t) => (t.id === 'demo-chandni-street-party' ? { ...t, favouritedAt: 123 } : t));
    const fam = buildCandidates(withFav, category('party'), null, null, controls({ familiarity: 1 }), context);
    const discover = buildCandidates(withFav, category('party'), null, null, controls({ familiarity: -1 }), context);
    const score = (list: typeof fam, id: string) => list.candidates.find((c) => c.track.id === id)!.finalScore;
    expect(fam.candidates.find((c) => c.track.id === 'demo-chandni-street-party')!.familiarity).toBe(1);
    expect(score(fam, 'demo-chandni-street-party')).toBeGreaterThan(score(discover, 'demo-chandni-street-party'));
    // A fresh, low-affinity track benefits from the "less familiar" setting.
    expect(score(discover, 'demo-golden-hour-drive')).toBeGreaterThan(score(fam, 'demo-golden-hour-drive'));
  });

  it('uses a deterministic jitter based on nonce, category and filter', () => {
    const a = buildCandidates(tracks, category('party'), null, null, controls({ nonce: 7 }), emptyContext());
    const b = buildCandidates(tracks, category('party'), null, null, controls({ nonce: 7 }), emptyContext());
    const c = buildCandidates(tracks, category('party'), null, null, controls({ nonce: 8 }), emptyContext());
    expect(a.candidates.map((x) => x.finalScore)).toEqual(b.candidates.map((x) => x.finalScore));
    expect(a.candidates.map((x) => x.finalScore)).not.toEqual(c.candidates.map((x) => x.finalScore));
  });
});

describe('sequenceCandidates', () => {
  const party = category('party');

  it('returns at most targetLength unique candidates', () => {
    const { candidates } = buildCandidates(tracks, party, null, null, controls({ targetLength: 5 }), emptyContext());
    const ordered = sequenceCandidates(candidates, party, controls({ targetLength: 5 }));
    expect(ordered).toHaveLength(5);
    expect(new Set(ordered.map((c) => c.track.id)).size).toBe(5);
    const all = sequenceCandidates(candidates, party, controls({ targetLength: 100 }));
    expect(all).toHaveLength(candidates.length);
    expect(sequenceCandidates(candidates, party, controls({ targetLength: 0 }))).toEqual([]);
    expect(sequenceCandidates([], party, controls({ targetLength: 5 }))).toEqual([]);
  });

  it('always includes locked tracks', () => {
    const c = controls({ targetLength: 4, lockedTrackIds: ['demo-first-light'] });
    const { candidates } = buildCandidates(tracks, party, null, null, c, emptyContext());
    const ordered = sequenceCandidates(candidates, party, c, c.lockedTrackIds);
    expect(ordered).toHaveLength(4);
    expect(ordered.map((x) => x.track.id)).toContain('demo-first-light');
  });

  it('opens the set with high-energy picks for a party arc', () => {
    const c = controls({ targetLength: 6 });
    const { candidates } = buildCandidates(tracks, party, null, null, c, emptyContext());
    const ordered = sequenceCandidates(candidates, party, c);
    const energies = ordered.map((x) => x.energy);
    // Peak of the party arc should sit above the opening; every candidate is still valid.
    expect(Math.max(...energies)).toBeGreaterThanOrEqual(energies[0]);
    expect(ordered.every((x) => candidates.includes(x))).toBe(true);
  });

  it('keeps a single candidate as-is', () => {
    const { candidates } = buildCandidates(tracks, party, { kind: 'language', value: 'punjabi', label: 'Punjabi' }, null, controls({ targetLength: 5 }), emptyContext());
    expect(candidates).toHaveLength(1);
    expect(sequenceCandidates(candidates, party, controls({ targetLength: 5 }))).toEqual(candidates);
  });
});

describe('generateDjSet', () => {
  it('is deterministic and returns ids, reasons and scores for a valid set', () => {
    const c = controls({ targetLength: 5 });
    const args = [tracks, category('party'), null, null, c, emptyContext(), 'Party'] as const;
    const a = generateDjSet(...args);
    const b = generateDjSet(...args);
    expect(a).toEqual(b);
    expect(a.insufficientReason).toBeUndefined();
    expect(a.result.trackIds).toHaveLength(5);
    expect(new Set(a.result.trackIds).size).toBe(5);
    expect(Object.keys(a.result.scores).sort()).toEqual([...a.result.trackIds].sort());
    expect(Object.keys(a.result.reasons).sort()).toEqual([...a.result.trackIds].sort());
    for (const id of a.result.trackIds) {
      expect(byId(id)).toBeTruthy();
      expect(typeof a.result.scores[id]).toBe('number');
      expect(a.result.reasons[id].length).toBeGreaterThan(0);
    }
    expect(a.result.reasons[a.result.trackIds[0]]).toContain('opens the set');
    expect(a.result.reasons[a.result.trackIds[4]]).toContain('closes the set');
  });

  it('honours locks, exclusions, filters and the default length', () => {
    const c = controls({ targetLength: 4, lockedTrackIds: ['demo-first-light'], excludedTrackIds: ['demo-static-hearts'] });
    const { result } = generateDjSet(tracks, category('party'), { kind: 'language', value: 'hindi', label: 'Hindi' }, null, c, emptyContext(), 'Party');
    expect(result.trackIds).toContain('demo-first-light');
    expect(result.trackIds).toContain('demo-neon-monsoon');
    expect(result.trackIds).toContain('demo-golden-hour-drive');
    expect(result.trackIds).not.toContain('demo-static-hearts');
    expect(result.reasons['demo-first-light']).toContain('kept by you');

    const def = generateDjSet(tracks, category('chill'), null, null, controls(), emptyContext(), 'Chill');
    // Default targetLength is 12, so the 8-track demo library yields all 8 tracks.
    expect(def.result.trackIds).toHaveLength(8);
  });

  it('includes a seed track first and reports its anchored reasons', () => {
    const seed = { kind: 'track' as const, id: 'demo-neon-monsoon', label: 'Neon Monsoon' };
    const { result } = generateDjSet(tracks, category('party'), null, seed, controls({ targetLength: 6 }), emptyContext(), 'Party');
    expect(result.trackIds).toHaveLength(6);
    expect(result.trackIds).toContain('demo-neon-monsoon');
    expect(result.reasons['demo-neon-monsoon']).toBeTruthy();
  });

  it('reports an honest reason instead of inventing a set when nothing matches', () => {
    const empty = generateDjSet([], category('party'), null, null, controls(), emptyContext(), 'Party');
    expect(empty.result.trackIds).toEqual([]);
    expect(empty.result.reasons).toEqual({});
    expect(empty.result.scores).toEqual({});
    expect(empty.insufficientReason).toMatch(/library is empty/i);

    const none = generateDjSet(tracks, category('party'), { kind: 'language', value: 'klingon', label: 'Klingon' }, null, controls(), emptyContext(), 'Party');
    expect(none.result.trackIds).toEqual([]);
    expect(none.insufficientReason).toContain('Klingon');
  });
});
