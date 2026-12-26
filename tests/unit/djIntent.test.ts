import { describe, expect, it } from 'vitest';
import { parseDjIntent } from '../../src/lib/djIntent';
import { planDjSet } from '../../src/lib/djPlanner';

describe('parseDjIntent', () => {
  it('rejects empty/invalid requests', () => {
    expect(parseDjIntent('').valid).toBe(false);
    expect(parseDjIntent('   ').valid).toBe(false);
    expect(parseDjIntent('ab').valid).toBe(false);
    expect(parseDjIntent('!!!').valid).toBe(false);
  });

  it('parses normal music requests', () => {
    const r = parseDjIntent('Hindi party, mostly familiar, about 30 minutes, build the energy');
    expect(r.valid).toBe(true);
    expect(r.constraints.language?.toLowerCase()).toBe('hindi');
    expect(r.constraints.energy).toBe('high');
    expect(r.constraints.familiarity).toBe('familiar');
    expect(r.constraints.target_minutes).toBe(30);
  });

  it('parses language mix requests by weight and keeps songs in the search query', () => {
    const mix = parseDjIntent('new year songs, mostly english but few hindi');
    expect(mix.valid).toBe(true);
    expect(mix.needsExternalSearch).toBe(true);
    expect(mix.searchQuery).toBe('new year songs');
    expect(mix.constraints.language).toBe('english');

    const hindiMix = parseDjIntent('new year songs, mostly hindi with few english');
    expect(hindiMix.constraints.language).toBe('hindi');
    expect(hindiMix.searchQuery).toBe('new year songs');

    const single = parseDjIntent('plan a hindi new year song for me');
    expect(single.searchQuery).toBe('new year song');
    expect(single.constraints.language).toBe('hindi');
  });

  it('marks christmas/new requests for external YouTube search', () => {
    const r = parseDjIntent('christmas songs');
    expect(r.valid).toBe(true);
    expect(r.needsExternalSearch).toBe(true);
    expect(r.constraints.language?.toLowerCase()).toBe('english');
    expect(r.searchQuery.toLowerCase()).toBe('christmas songs');
  });

  it('marks recent-week requests for external search', () => {
    const r = parseDjIntent('newly released famous hindi songs from last week');
    expect(r.valid).toBe(true);
    expect(r.needsExternalSearch).toBe(true);
    expect(r.recency).toBe('week');
    expect(r.constraints.language?.toLowerCase()).toBe('hindi');
  });

  it('keeps local-only requests local', () => {
    const r = parseDjIntent('calm punjabi songs for driving');
    expect(r.valid).toBe(true);
    expect(r.needsExternalSearch).toBe(false);
    expect(r.constraints.language?.toLowerCase()).toBe('punjabi');
  });
});

describe('planDjSet local fallback behavior', () => {
  const candidates = [
    { id: 'a', title: 'Party Song', artist: 'A', language: 'Hindi', subtype: 'dance', mood: 'party', energy: 8, duration_sec: 180, source: 'library' as const },
    { id: 'b', title: 'Slow Song', artist: 'B', language: 'Punjabi', subtype: 'romantic', mood: 'calm', energy: 2, duration_sec: 200, source: 'catalog' as const },
    { id: 'c', title: 'Drive Song', artist: 'C', language: 'English', subtype: 'pop', mood: 'feel-good', energy: 5, duration_sec: 210, source: 'catalog' as const },
  ];

  it('does not return unrelated random tracks when nothing matches', async () => {
    // force local fallback by making fetch fail
    const original = globalThis.fetch;
    globalThis.fetch = (async () => { throw new Error('no network'); }) as any;
    try {
      const plan = await planDjSet({ request: 'christmas songs', candidates, constraints: { mood: 'christmas', language: 'English', energy: null, familiarity: null, target_minutes: null }, limit: 8 });
      expect(plan.source).toBe('fallback');
      expect(plan.track_ids).toEqual([]);
      expect(plan.note.toLowerCase()).toContain('no matching');
    } finally {
      globalThis.fetch = original;
    }
  });

  it('prefers matching language/energy when available', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () => { throw new Error('no network'); }) as any;
    try {
      const plan = await planDjSet({ request: 'english driving song', candidates, constraints: { mood: null, language: 'English', energy: null, familiarity: null, target_minutes: null }, limit: 8 });
      expect(plan.track_ids[0]).toBe('c');
    } finally {
      globalThis.fetch = original;
    }
  });
});
