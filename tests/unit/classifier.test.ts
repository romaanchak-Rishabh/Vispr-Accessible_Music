// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  DEMO_TRACK_DEFS,
  buildDemoTracks,
  demoDurationSec,
} from '../../src/lib/demoLibrary';
import {
  classifyTrack,
  clearProfileCache,
  getTrackProfile,
} from '../../src/lib/classifier';
import { getMoodTracks, moodScore, MOOD_DEFS } from '../../src/lib/moodMatcher';
import type { Track } from '../../src/types';

function makeTrack(partial: Partial<Track> & { title: string; artist: string }): Track {
  return {
    id: `t-${partial.title}`,
    album: 'Test Album',
    fileName: 'x.mp3',
    path: 'dir/x.mp3',
    source: 'dir',
    size: 1,
    addedAt: 1,
    ...partial,
  };
}

describe('classifier', () => {
  it('trusts manual genre overrides and reports full confidence', () => {
    const t = makeTrack({ title: 'Anything', artist: 'Nobody', genre1: 'bollywood', genre2: 'pop', year: 2023 });
    const p = classifyTrack(t);
    expect(p).toEqual({ genre1: 'bollywood', genre2: 'pop', era: '2020s', confidence: 1 });
  });

  it('maps years to eras and accepts legacy strings', () => {
    const mk = (year?: number) => makeTrack({ title: 'x', artist: 'y', genre1: 'pop', year });
    expect(classifyTrack(mk(2024)).era).toBe('2020s');
    expect(classifyTrack(mk(2014)).era).toBe('2010s');
    expect(classifyTrack(mk(2003)).era).toBe('2000s');
    expect(classifyTrack(mk(1995)).era).toBe('1990s');
    expect(classifyTrack(mk(1982)).era).toBe('1980s');
    expect(classifyTrack(mk(1974)).era).toBe('1970s');
    expect(classifyTrack(mk(1965)).era).toBe('before');
    expect(classifyTrack(mk(undefined)).era).toBe('unknown');

    const legacy = makeTrack({ title: 'Old', artist: 'Singer', genre: 'Bollywood Hindi Film', year: 1998 });
    const p = classifyTrack(legacy);
    expect(p.genre1).toBe('bollywood');
    expect(p.era).toBe('1990s');
  });

  it('infers genres from keywords and explicit genre tags when no override exists', () => {
    const punjabi = makeTrack({ title: 'Bhangra Nights', artist: 'DJ Folk', genre: 'Punjabi Bhangra' });
    const p = classifyTrack(punjabi);
    expect(p.genre1).toBe('punjabi');
    expect(p.confidence).toBeGreaterThan(0);

    const lofi = makeTrack({ title: 'Rainy Desk', artist: 'Someone', genre: 'lo-fi beats' });
    expect(classifyTrack(lofi).genre1).toBe('lo-fi');
  });

  it('falls back to unknown for tracks with no signals', () => {
    clearProfileCache();
    const t = makeTrack({ title: 'Untitled', artist: 'Nobody' });
    const p = classifyTrack(t);
    expect(p.genre1).toBe('unknown');
    expect(p.genre2).toBe('unknown');
    expect(p.era).toBe('unknown');
    expect(p.confidence).toBe(0);
  });

  it('caches profiles by track id', () => {
    clearProfileCache();
    const t = makeTrack({ title: 'Cache Me', artist: 'A', genre1: 'pop' });
    const first = getTrackProfile(t);
    const mutated = { ...t, genre1: 'rock' };
    expect(getTrackProfile(mutated)).toBe(first);
    clearProfileCache();
    expect(getTrackProfile(mutated).genre1).toBe('rock');
  });
});

describe('mood matcher', () => {
  const tracks = buildDemoTracks(1_700_000_000_000);

  it('scores tracks toward their tagged mood and ranks the right track first', () => {
    const byId = Object.fromEntries(tracks.map((t) => [t.id, t]));
    expect(['demo-high-rated-gabru','demo-despacito','demo-dynamite']).toContain(getMoodTracks(tracks, 'party')[0].id);
    expect(['demo-experience','demo-heat-waves','demo-lemon']).toContain(getMoodTracks(tracks, 'chill')[0].id);
    expect(getMoodTracks(tracks, 'sleep').map((t) => t.id).slice(0, 4)).toContain('demo-experience');
    expect(['demo-dynamite','demo-high-rated-gabru','demo-despacito']).toContain(getMoodTracks(tracks, 'workout')[0].id);
    expect(Object.keys(MOOD_DEFS).sort()).toEqual(['chill', 'commute', 'focus', 'party', 'sad', 'sleep', 'workout']);
    expect(getMoodTracks(tracks, 'sad')[0].id).toBe('demo-derniere-danse');
    expect(byId['demo-derniere-danse'].mood).toBe('melancholic');
    expect(moodScore(byId['demo-derniere-danse'], 'sad')).toBeGreaterThanOrEqual(40);
    expect(moodScore(byId['demo-high-rated-gabru'], 'sad')).toBeLessThan(moodScore(byId['demo-derniere-danse'], 'sad'));
  });

  it('excludes tracks scoring 0 and unknown mood keys', () => {
    const silent = makeTrack({ title: 'Silent', artist: 'Nobody', genre1: 'unknown' });
    expect(moodScore(silent, 'sleep')).toBeGreaterThanOrEqual(0);
    expect(getMoodTracks([silent], 'not-a-mood')).toEqual([]);
    const result = getMoodTracks(tracks, 'party', 2);
    expect(result).toHaveLength(2);
    expect(result.every((t) => moodScore(t, 'party') > 0)).toBe(true);
  });

  it('returns a copy sorted descending by score with no score-0 rows', () => {
    for (const key of Object.keys(MOOD_DEFS)) {
      const res = getMoodTracks(tracks, key);
      const scores = res.map((t) => moodScore(t, key));
      expect(scores.every((s) => s > 0)).toBe(true);
      expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    }
  });
});

describe('demo library metadata sanity (shared fixture)', () => {
  it('has distinct keys, youtube ids and non-empty tags', () => {
    const ids = new Set<string>();
    const yt = new Set<string>();
    for (const def of DEMO_TRACK_DEFS) {
      expect(ids.has(def.id)).toBe(false);
      ids.add(def.id);
      expect(yt.has(def.youtubeId)).toBe(false);
      yt.add(def.youtubeId);
      expect(demoDurationSec(def)).toBe(def.durationSec);
      expect(def.tags.length).toBeGreaterThanOrEqual(3);
      expect(new Set(def.tags).size).toBe(def.tags.length);
    }
  });
});
