import { describe, expect, it } from 'vitest';
import { buildPlannedCuratedSet, mergePlannerCandidates } from '../../src/lib/djDiscoverMap';
import type { CuratedCatalogTrack } from '../../src/lib/curatedCatalog';
import type { YouTubeSearchResult } from '../../src/lib/youtubeSearch';

const catalogTrack: CuratedCatalogTrack = {
  songId: 's1',
  title: 'Catalog Song',
  artist: 'Catalog Artist',
  youtubeId: 'catvid12345',
  durationSec: 200,
  entrySec: 10,
  exitSec: 70,
  playFull: false,
  era: '2010s',
  language: 'Hindi',
  subtype: 'party',
  energy: 8,
  tags: ['party'],
  style: 'bollywood',
};

const ytResults: YouTubeSearchResult[] = [
  { videoId: 'E8gmARGvPlI', title: 'Last Christmas', artist: 'Wham!', publishedAt: '', thumbnailUrl: '', source: 'youtube' },
  { videoId: 'sYpGJoqr3T8', title: 'Top Christmas Songs', artist: 'Carol Channel', publishedAt: '', thumbnailUrl: '', source: 'youtube' },
  { videoId: 'bad', title: 'Bad ID', artist: 'X', publishedAt: '', thumbnailUrl: '', source: 'youtube' },
];

describe('mergePlannerCandidates', () => {
  it('keeps external results even when library/catalog exceed the cap', () => {
    const external = [{ id: 'yt:E8gmARGvPlI' }, { id: 'yt:sYpGJoqr3T8' }];
    const library = Array.from({ length: 40 }, (_, i) => ({ id: `lib:${i}` }));
    const catalog = Array.from({ length: 400 }, (_, i) => ({ id: `s${i}` }));
    const merged = mergePlannerCandidates(external, library, catalog, 60);
    expect(merged).toHaveLength(60);
    expect(merged.slice(0, 2).map((c) => c.id)).toEqual(['yt:E8gmARGvPlI', 'yt:sYpGJoqr3T8']);
    expect(merged.some((c) => c.id === 'lib:0')).toBe(true);
  });

  it('dedupes by id while preserving first-seen order', () => {
    const merged = mergePlannerCandidates(
      [{ id: 'a' }, { id: 'b' }],
      [{ id: 'b' }, { id: 'c' }],
      [{ id: 'a' }, { id: 'd' }],
      10,
    );
    expect(merged.map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('returns fewer than max when inputs are small and skips malformed entries', () => {
    const merged = mergePlannerCandidates(
      [{ id: 'x' }],
      [{ id: '' } as { id: string }, null as unknown as { id: string }],
      [],
      60,
    );
    expect(merged.map((c) => c.id)).toEqual(['x']);
  });
});

describe('buildPlannedCuratedSet', () => {
  it('converts discovered YouTube IDs into curated tracks and keeps plan order', () => {
    const set = buildPlannedCuratedSet(
      ['yt:E8gmARGvPlI', 's1', 'yt:sYpGJoqr3T8'],
      [catalogTrack],
      ytResults,
      'English',
    );
    expect(set).toHaveLength(3);
    expect(set[0]).toMatchObject({
      songId: 'yt:E8gmARGvPlI',
      youtubeId: 'E8gmARGvPlI',
      title: 'Last Christmas',
      artist: 'Wham!',
      playFull: true,
      entrySec: 0,
      exitSec: 0,
      language: 'English',
      subtype: 'youtube-search',
      style: 'youtube',
    });
    expect(set[1]).toBe(catalogTrack);
    expect(set[2]).toMatchObject({ songId: 'yt:sYpGJoqr3T8', youtubeId: 'sYpGJoqr3T8', title: 'Top Christmas Songs' });
  });

  it('ignores unknown, library, and invalid video IDs', () => {
    const set = buildPlannedCuratedSet(
      ['yt:missing', 'lib:123', 'unknown-catalog', 'yt:bad'],
      [catalogTrack],
      ytResults,
    );
    expect(set).toEqual([]);
  });

  it('uses safe fallbacks for missing metadata', () => {
    const set = buildPlannedCuratedSet(
      ['yt:abcdefghijk'],
      [],
      [{ videoId: 'abcdefghijk', title: '', artist: '', publishedAt: '', thumbnailUrl: '', source: 'youtube' }],
    );
    expect(set[0]).toMatchObject({
      songId: 'yt:abcdefghijk',
      youtubeId: 'abcdefghijk',
      title: 'YouTube video',
      artist: 'YouTube',
      language: '',
    });
  });
});
