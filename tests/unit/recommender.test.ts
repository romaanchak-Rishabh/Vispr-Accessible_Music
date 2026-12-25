// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildDemoTracks } from '../../src/lib/demoLibrary';
import {
  buildTasteProfile,
  getEmbeddingStatus,
  getRecommendations,
  getSmartRecommendations,
} from '../../src/lib/recommender';

const tracks = buildDemoTracks(1_700_000_000_000);

describe('buildTasteProfile', () => {
  it('normalises affinity by total plays and adds recency, playlist and favourite signals', () => {
    const slowTide = tracks.find((t) => t.id === 'demo-slow-tide')!;
    const taste = buildTasteProfile(
      tracks,
      { 'demo-chandni-street-party': 3, 'demo-neon-monsoon': 1 },
      [slowTide],
      [{ trackIds: ['demo-first-light', 'demo-slow-tide'] }],
      new Set(['demo-chandni-street-party']),
    );
    expect(taste.artistScores.get('kohinoor club')).toBeCloseTo(0.75, 6);
    expect(taste.artistScores.get('mira vale')).toBeCloseTo(0.25, 6);
    expect(taste.artistScores.get('ira sen')).toBeCloseTo(0.3, 6); // recency boost only\n    expect(taste.artistScores.has('kavi')).toBe(false); // playlists feed co-occurrence, not artist affinity
    expect(taste.genreScores.get('punjabi')).toBeCloseTo(0.75, 6);
    expect(taste.genreScores.get('bollywood')).toBeCloseTo(0.25, 6);
    expect(taste.genreScores.get('pop')).toBeCloseTo(0.5, 6); // 0.375 + 0.125 from genre2 weight 0.5
    expect(taste.eraScores.get('2020s')).toBeCloseTo(1, 6);
    expect(taste.playlistCoOccurrences.get('demo-first-light')).toEqual(new Set(['demo-slow-tide']));
    expect(taste.playlistCoOccurrences.get('demo-slow-tide')).toEqual(new Set(['demo-first-light']));
    expect(taste.favourites.has('demo-chandni-street-party')).toBe(true);
    expect(taste.recentlyPlayed.has('demo-slow-tide')).toBe(true);
    expect(taste.playCounts['demo-chandni-street-party']).toBe(3);
  });
});

describe('getRecommendations', () => {
  it('returns [] for an empty library', () => {
    expect(getRecommendations([], {}, [], [], new Set())).toEqual([]);
  });

  it('falls back to starter picks with reasons when there is no play history', () => {
    const recs = getRecommendations(
      tracks,
      {},
      [],
      [{ trackIds: ['demo-first-light', 'demo-slow-tide'] }],
      new Set(['demo-chandni-street-party']),
      tracks.length,
      1,
    );
    expect(recs).toHaveLength(tracks.length);
    expect(new Set(recs.map((r) => r.track.id)).size).toBe(tracks.length);
    expect(recs.every((r) => r.score === 0)).toBe(true);

    const byId = Object.fromEntries(recs.map((r) => [r.track.id, r]));
    expect(byId['demo-chandni-street-party'].reasons).toContain('In your favourites');
    expect(byId['demo-first-light'].reasons).toEqual(expect.arrayContaining(['Saved in a playlist', 'Recently added']));
    expect(byId['demo-slow-tide'].reasons).toEqual(expect.arrayContaining(['Saved in a playlist', 'Recently added']));
    // static-hearts was added third-last, so it is inside the newest quarter; first-light is not favourited.
    expect(byId['demo-static-hearts'].reasons).toContain('Recently added');
    expect(byId['demo-first-light'].reasons).not.toContain('In your favourites');
    // Oldest track (neon-monsoon) is neither favourited nor in a playlist nor newest.
    expect(byId['demo-neon-monsoon'].reasons).toEqual([]);
  });

  it('respects the requested count in starter mode', () => {
    const recs = getRecommendations(tracks, {}, [], [], new Set(), 3);
    expect(recs).toHaveLength(3);
    expect(new Set(recs.map((r) => r.track.id)).size).toBe(3);
  });

  it('ranks a heavily played + favourited track first with grounded reasons', () => {
    const recs = getRecommendations(
      tracks,
      { 'demo-chandni-street-party': 10 },
      [],
      [],
      new Set(['demo-chandni-street-party']),
      tracks.length,
      12345,
    );
    expect(recs).toHaveLength(tracks.length);
    expect(recs[0].track.id).toBe('demo-chandni-street-party');
    expect(recs[0].reasons).toEqual(expect.arrayContaining(['You listen to Kohinoor Club', 'Favourited']));
    expect(recs[0].score).toBeGreaterThan(recs[1].score);
    const scores = recs.map((r) => r.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it('adds a Favourited reason and boosts favourites over identical non-favourites', () => {
    const base = tracks.find((t) => t.id === 'demo-slow-tide')!;
    const twin = { ...base, id: 'twin', title: 'Twin', favouritedAt: undefined };
    const fav = { ...base, id: 'fav', title: 'Fav' };
    const lib = [fav, twin];
    const recs = getRecommendations(lib, { fav: 4, twin: 4 }, [], [], new Set(['fav']), 2, 7);
    expect(recs[0].track.id).toBe('fav');
    expect(recs[0].reasons).toContain('Favourited');
    expect(recs[1].reasons).not.toContain('Favourited');
  });

  it('is deterministic for a fixed seed and track set', () => {
    const args = [tracks, { 'demo-static-hearts': 6 }, [], [], new Set(['demo-static-hearts']), tracks.length, 99] as const;
    expect(getRecommendations(...args)).toEqual(getRecommendations(...args));
  });

  it('penalises recently played tracks relative to an identical fresh track', () => {
    const base = tracks.find((t) => t.id === 'demo-slow-tide')!;
    const recent = { ...base, id: 'recent', title: 'Recent' };
    const fresh = { ...base, id: 'fresh', title: 'Fresh' };
    const recs = getRecommendations(
      [recent, fresh],
      { recent: 3, fresh: 3 },
      [recent],
      [],
      new Set(),
      2,
      5,
    );
    expect(recs[0].track.id).toBe('fresh');
    expect(recs[1].track.id).toBe('recent');
  });
});

describe('getSmartRecommendations', () => {
  it('returns [] for an empty library without touching embeddings', async () => {
    await expect(getSmartRecommendations([], {}, [], [], new Set())).resolves.toEqual([]);
  });

  it('reports embedding status as unavailable until the TF.js model is loaded', () => {
    expect(getEmbeddingStatus()).toBe('unavailable');
  });
});
