// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CuratedCatalogTrack } from '../../src/lib/curatedCatalog';
import {
  clearDjHistory,
  DJ_HISTORY_LIMIT,
  getDjHistory,
  recordDjHistory,
} from '../../src/lib/djHistory';
import type { DjSession } from '../../src/store/dj';

function track(songId: string): CuratedCatalogTrack {
  return {
    songId,
    title: `Title ${songId}`,
    artist: 'Artist',
    youtubeId: `yt-${songId}`,
    durationSec: 180,
    entrySec: 10,
    exitSec: 60,
    playFull: false,
    era: 'post2020',
    language: 'hindi',
    subtype: 'party',
    energy: 7,
    tags: [],
    style: 'pop',
  };
}

function session(trackIds: string[], label = 'Party'): DjSession {
  return {
    trackIds,
    reasons: Object.fromEntries(trackIds.map((id) => [id, 'Picked for you'])),
    scores: Object.fromEntries(trackIds.map((id) => [id, 1])),
    label,
    categoryId: 'party',
    custom: null,
    seed: null,
    refinement: 'idle',
    refinementNote: null,
    refinementProgress: null,
    insufficientReason: null,
    updatedAt: 1_700_000_000_000,
    generation: 1,
  };
}

describe('DJ set history', () => {
  beforeEach(() => {
    clearDjHistory();
  });

  it('keeps only the last 10 sets, newest first, with song counts', () => {
    for (let i = 0; i < 12; i++) {
      recordDjHistory({
        title: `Set ${i + 1}`,
        kind: 'curated',
        tracks: [track(`song-${i}-a`), track(`song-${i}-b`)],
      });
    }

    const history = getDjHistory();
    expect(history).toHaveLength(DJ_HISTORY_LIMIT);
    expect(history.map((e) => e.title)).toEqual([
      'Set 12', 'Set 11', 'Set 10', 'Set 9', 'Set 8',
      'Set 7', 'Set 6', 'Set 5', 'Set 4', 'Set 3',
    ]);
    expect(history[0].songCount).toBe(2);
    expect(history[0].kind).toBe('curated');
    expect(history[0].youtubeIds).toEqual(['yt-song-11-a', 'yt-song-11-b']);
    const persisted = JSON.parse(localStorage.getItem('vispr-dj-history-v1') ?? '[]');
    expect(persisted).toHaveLength(10);
    expect(persisted[0].youtubeIds).toEqual(['yt-song-11-a', 'yt-song-11-b']);
  });

  it('stores ordered YouTube IDs for AI-planned sets', () => {
    recordDjHistory({
      title: 'Late night',
      kind: 'planned',
      tracks: [track('first'), track('second')],
      prompt: 'late night mix',
    });

    const [entry] = getDjHistory();
    expect(entry.youtubeIds).toEqual(['yt-first', 'yt-second']);
    expect(entry.tracks?.map((t) => t.youtubeId)).toEqual(['yt-first', 'yt-second']);
    expect(JSON.parse(localStorage.getItem('vispr-dj-history-v1') ?? '[]')[0].youtubeIds).toEqual(['yt-first', 'yt-second']);
  });

  it('stores YouTube IDs for YouTube-backed library sessions and derives them from y- IDs', () => {
    const saved = session(['y-aaaaaaaaaaa', 'y-bbbbbbbbbbb'], 'Imported set');
    recordDjHistory({ title: saved.label, kind: 'library', session: saved });
    expect(getDjHistory()[0].youtubeIds).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);

    recordDjHistory({
      title: 'Explicit IDs',
      kind: 'library',
      session: session(['lib-1', 'lib-2']),
      youtubeIds: ['ccccccccccc', 'ddddddddddd'],
    });
    const [entry] = getDjHistory();
    expect(entry.youtubeIds).toEqual(['ccccccccccc', 'ddddddddddd']);
    expect(entry.youtubeIds).toHaveLength(entry.songCount);
  });

  it('keeps different mixed library sets even when they share a YouTube subset', () => {
    recordDjHistory({
      title: 'Mixed Mix',
      kind: 'library',
      session: session(['y-aaaaaaaaaaa', 'lib-1']),
      youtubeIds: ['aaaaaaaaaaa'],
    });
    recordDjHistory({
      title: 'Mixed Mix',
      kind: 'library',
      session: session(['y-aaaaaaaaaaa', 'lib-2']),
      youtubeIds: ['aaaaaaaaaaa'],
    });

    const history = getDjHistory();
    expect(history).toHaveLength(2);
    expect(history.map((e) => e.session?.trackIds)).toEqual([
      ['y-aaaaaaaaaaa', 'lib-2'],
      ['y-aaaaaaaaaaa', 'lib-1'],
    ]);
  });

  it('hydrates YouTube IDs for legacy history entries that only stored snapshots', async () => {
    vi.resetModules();
    localStorage.setItem('vispr-dj-history-v1', JSON.stringify([
      {
        id: 'legacy-curated',
        title: 'Legacy curated',
        kind: 'curated',
        createdAt: 3,
        songCount: 2,
        tracks: [track('a'), track('b')],
      },
      {
        id: 'legacy-library',
        title: 'Legacy library',
        kind: 'library',
        createdAt: 2,
        songCount: 2,
        session: session(['y-aaaaaaaaaaa', 'y-bbbbbbbbbbb']),
      },
      {
        id: 'legacy-local',
        title: 'Legacy local',
        kind: 'library',
        createdAt: 1,
        songCount: 1,
        session: session(['lib-1']),
      },
    ]));

    const legacy = await import('../../src/lib/djHistory');
    const history = legacy.getDjHistory();
    expect(history.find((e) => e.id === 'legacy-curated')?.youtubeIds).toEqual(['yt-a', 'yt-b']);
    expect(history.find((e) => e.id === 'legacy-library')?.youtubeIds).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
    expect(history.find((e) => e.id === 'legacy-local')?.youtubeIds).toEqual([]);
  });

  it('moves an identical set to the top instead of duplicating it', () => {
    recordDjHistory({ title: 'Party Mix', kind: 'curated', tracks: [track('a'), track('b')] });
    recordDjHistory({ title: 'Chill Mix', kind: 'curated', tracks: [track('c')] });
    // Same songs, different order after a reshuffle: still the same set.
    recordDjHistory({ title: 'Party Mix', kind: 'curated', tracks: [track('b'), track('a')] });

    const history = getDjHistory();
    expect(history.map((e) => e.title)).toEqual(['Party Mix', 'Chill Mix']);
    expect(history[0].songCount).toBe(2);
  });

  it('snapshots local-library sessions and can be cleared', () => {
    const saved = session(['lib-1', 'lib-2'], 'Late night party');
    recordDjHistory({ title: saved.label, kind: 'library', session: saved, categoryId: 'party' });

    const [entry] = getDjHistory();
    expect(entry.kind).toBe('library');
    expect(entry.songCount).toBe(2);
    expect(entry.session?.trackIds).toEqual(['lib-1', 'lib-2']);
    expect(entry.tracks).toBeUndefined();
    expect(entry.youtubeIds).toEqual([]);

    clearDjHistory();
    expect(getDjHistory()).toEqual([]);
    expect(JSON.parse(localStorage.getItem('vispr-dj-history-v1') ?? 'null')).toEqual([]);
  });

  it('ignores empty titles and empty sets', () => {
    expect(recordDjHistory({ title: '   ', kind: 'curated', tracks: [track('a')] })).toBeNull();
    expect(recordDjHistory({ title: 'Empty', kind: 'curated', tracks: [] })).toBeNull();
    expect(getDjHistory()).toEqual([]);
  });
});
