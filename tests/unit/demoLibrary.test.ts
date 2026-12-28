// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEMO_PLAYLISTS,
  DEMO_TRACK_COUNT,
  DEMO_TRACK_DEFS,
  buildDemoTracks,
  demoDurationSec,
  makeDemoArtwork,
  seedDemoLibrary,
} from '../../src/lib/demoLibrary';
import { useLibrary } from '../../src/store/library';
import * as db from '../../src/lib/db';

async function resetDb(): Promise<void> {
  const databases = await indexedDB.databases?.();
  if (databases) await Promise.all(databases.map((d) => d.name && new Promise<void>((res) => { const req = indexedDB.deleteDatabase(d.name!); req.onsuccess = () => res(); req.onerror = () => res(); req.onblocked = () => res(); })));
}

describe('demoLibrary', () => {
  beforeEach(async () => {
    await resetDb();
    useLibrary.setState({ tracks: [], byId: {}, playlists: [], topExcluded: [], scanning: false, scanProgress: 0, scanTotal: 0, status: 'ready', lastScan: undefined, addedThisScan: 0, scanErrors: [], reconnectRequired: false, folderName: undefined });
  });

  it('defines 8 real songs across genres/languages with YouTube IDs', () => {
    expect(DEMO_TRACK_COUNT).toBe(8);
    expect(DEMO_TRACK_DEFS).toHaveLength(8);
    expect(new Set(DEMO_TRACK_DEFS.map((d) => d.id)).size).toBe(8);
    expect(new Set(DEMO_TRACK_DEFS.map((d) => d.youtubeId)).size).toBe(8);
    expect(DEMO_TRACK_DEFS.every((d) => d.id.startsWith('demo-'))).toBe(true);
    expect(DEMO_TRACK_DEFS.every((d) => /^[A-Za-z0-9_-]{8,15}$/.test(d.youtubeId))).toBe(true);
    expect(DEMO_TRACK_DEFS.every((d) => d.durationSec > 60)).toBe(true);
    const languages = new Set(DEMO_TRACK_DEFS.map((d) => d.language));
    expect(languages.size).toBeGreaterThanOrEqual(6);
    expect(languages.has('Hindi')).toBe(true);
    expect(languages.has('English')).toBe(true);
    expect(languages.has('Instrumental')).toBe(true);
  });

  it('builds metadata-only tracks with artwork and no bundled audio blob', () => {
    const tracks = buildDemoTracks(1_700_000_000_000);
    expect(tracks).toHaveLength(8);
    for (const t of tracks) {
      expect(t.youtubeId).toBeTruthy();
      expect(t.duration).toBeGreaterThan(60);
      expect(t.size).toBe(0);
      expect(t.source).toBe('file');
      expect(t.path).toContain('youtube/');
      expect(t.artwork).toMatch(/^data:image\/svg\+xml/);
      expect(t.tags?.length).toBeGreaterThan(0);
    }
  });

  it('demoDurationSec returns the known YouTube duration', () => {
    const kesariya = DEMO_TRACK_DEFS.find((d) => d.title === 'Kesariya')!;
    expect(demoDurationSec(kesariya)).toBe(172);
  });

  it('makeDemoArtwork is deterministic and distinct', () => {
    const a = makeDemoArtwork(DEMO_TRACK_DEFS[0]);
    const b = makeDemoArtwork(DEMO_TRACK_DEFS[0]);
    const c = makeDemoArtwork(DEMO_TRACK_DEFS[1]);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a.startsWith('data:image/svg+xml')).toBe(true);
  });

  it('seeds demo library without storing audio blobs and is idempotent', async () => {
    const first = await seedDemoLibrary();
    expect(first.added).toBe(8);
    expect(first.skipped).toBe(0);
    expect(useLibrary.getState().tracks).toHaveLength(8);
    expect(useLibrary.getState().playlists.length).toBe(DEMO_PLAYLISTS.length);

    // No local audio blobs should be stored for embed-backed demo tracks.
    for (const def of DEMO_TRACK_DEFS) {
      const blob = await db.loadFileBlob(def.id);
      expect(blob).toBeUndefined();
    }

    const second = await seedDemoLibrary();
    expect(second.added).toBe(0);
    expect(second.skipped).toBe(8);
    expect(useLibrary.getState().tracks).toHaveLength(8);
    expect(useLibrary.getState().playlists.length).toBe(DEMO_PLAYLISTS.length);
  });
});
