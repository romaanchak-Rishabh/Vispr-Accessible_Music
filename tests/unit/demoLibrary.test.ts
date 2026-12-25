// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEMO_PLAYLISTS,
  DEMO_TRACK_COUNT,
  DEMO_TRACK_DEFS,
  buildDemoTracks,
  demoDurationSec,
  encodeWav,
  makeDemoArtwork,
  seedDemoLibrary,
  synthesizeDemoPcm,
  synthesizeDemoWav,
} from '../../src/lib/demoLibrary';
import { getTrackProfile } from '../../src/lib/classifier';
import { useLibrary } from '../../src/store/library';
import * as db from '../../src/lib/db';

function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(new Uint8Array(fr.result as ArrayBuffer));
    fr.onerror = () => reject(fr.error);
    fr.readAsArrayBuffer(blob);
  });
}

function readWavHeader(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (off: number) => String.fromCharCode(...bytes.slice(off, off + 4));
  return {
    riff: tag(0),
    wave: tag(8),
    fmt: tag(12),
    data: tag(36),
    audioFormat: view.getUint16(20, true),
    channels: view.getUint16(22, true),
    sampleRate: view.getUint32(24, true),
    byteRate: view.getUint32(28, true),
    blockAlign: view.getUint16(32, true),
    bitsPerSample: view.getUint16(34, true),
    dataBytes: view.getUint32(40, true),
    riffSize: view.getUint32(4, true),
  };
}

beforeEach(async () => {
  await db.purgeAllLibrary();
  await db.savePlaylists([]);
  useLibrary.setState({
    tracks: [],
    byId: {},
    albums: [],
    artists: [],
    playlists: [],
    status: 'ready',
  });
});

describe('demo library definitions', () => {
  it('ships 8 original tracks with unique ids and titles', () => {
    expect(DEMO_TRACK_COUNT).toBe(8);
    expect(new Set(DEMO_TRACK_DEFS.map((d) => d.id)).size).toBe(8);
    expect(new Set(DEMO_TRACK_DEFS.map((d) => d.title)).size).toBe(8);
    expect(DEMO_TRACK_DEFS.every((d) => d.id.startsWith('demo-'))).toBe(true);
    expect(DEMO_TRACK_DEFS.every((d) => !/dj|ai/i.test(d.title) || d.title === 'Static Hearts' || d.title === 'Slow Tide' || d.title === 'Midnight Study Loop')).toBe(true);
  });

  it('covers the promised genres, languages, moods and years', () => {
    const genres = new Set(DEMO_TRACK_DEFS.map((d) => d.genre1));
    for (const g of ['bollywood', 'punjabi', 'pop', 'indie', 'lo-fi', 'electronic', 'acoustic', 'ambient']) {
      expect(genres.has(g)).toBe(true);
    }
    const moods = new Set(DEMO_TRACK_DEFS.map((d) => d.mood));
    expect(moods.size).toBeGreaterThanOrEqual(7);
    const languages = new Set(DEMO_TRACK_DEFS.map((d) => d.language));
    expect(languages.has('Hindi')).toBe(true);
    expect(languages.has('Punjabi')).toBe(true);
    expect(languages.has('English')).toBe(true);
    for (const d of DEMO_TRACK_DEFS) {
      expect(d.year).toBeGreaterThanOrEqual(2018);
      expect(d.year).toBeLessThanOrEqual(2025);
      expect(d.tags.length).toBeGreaterThanOrEqual(3);
      expect(d.genre2).toBeTruthy();
      expect(d.synth.bars).toBeGreaterThanOrEqual(6);
    }
  });

  it('uses valid classifier genres and infers the right era', () => {
    for (const t of buildDemoTracks(1_700_000_000_000)) {
      const p = getTrackProfile(t);
      expect(p.genre1).toBe(t.genre1);
      expect(p.genre2).toBe(t.genre2);
      expect(p.genre1).not.toBe('unknown');
      expect(p.era).toMatch(/^(2010s|2020s)$/);
      expect(p.confidence).toBe(1);
    }
  });

  it('builds playable metadata rows with 2 favourites and demo playlist definitions', () => {
    const tracks = buildDemoTracks(1_700_000_000_000, 1234);
    expect(tracks).toHaveLength(8);
    expect(tracks.filter((t) => t.favouritedAt).length).toBe(2);
    expect(tracks.every((t) => t.source === 'file' && t.fileName.endsWith('.wav') && t.size === 1234)).toBe(true);
    expect(new Set(tracks.map((t) => t.duration)).size).toBeGreaterThan(1);
    expect(DEMO_PLAYLISTS).toHaveLength(2);
    const ids = new Set(tracks.map((t) => t.id));
    for (const pl of DEMO_PLAYLISTS) {
      expect(pl.trackIds.length).toBeGreaterThanOrEqual(3);
      expect(pl.trackIds.every((id) => ids.has(id))).toBe(true);
    }
  });
});

describe('demo track synthesis', () => {
  it('produces audible, deterministic PCM with a short fade in/out', () => {
    const a = synthesizeDemoPcm(DEMO_TRACK_DEFS[0].synth);
    const b = synthesizeDemoPcm(DEMO_TRACK_DEFS[0].synth);
    expect(a.length).toBe(b.length);
    expect(a).toEqual(b);
    let peak = 0;
    for (const s of a) peak = Math.max(peak, Math.abs(s));
    expect(peak).toBeGreaterThan(0.5);
    expect(peak).toBeLessThanOrEqual(1);
    expect(Math.abs(a[0])).toBeLessThan(0.01);
    expect(Math.abs(a[a.length - 1])).toBeLessThan(0.01);
  });

  it('different tracks produce different audio', () => {
    const a = synthesizeDemoPcm(DEMO_TRACK_DEFS[0].synth);
    const b = synthesizeDemoPcm(DEMO_TRACK_DEFS[1].synth);
    expect(a.length).not.toBe(b.length);
  });

  it('writes a valid 16-bit mono PCM WAV header', async () => {
    const def = DEMO_TRACK_DEFS[3];
    const blob = synthesizeDemoWav(def);
    expect(blob.type).toBe('audio/wav');
    const bytes = await readBlobBytes(blob);
    const h = readWavHeader(bytes);
    expect(h.riff).toBe('RIFF');
    expect(h.wave).toBe('WAVE');
    expect(h.fmt).toBe('fmt ');
    expect(h.data).toBe('data');
    expect(h.audioFormat).toBe(1);
    expect(h.channels).toBe(1);
    expect(h.sampleRate).toBe(16_000);
    expect(h.bitsPerSample).toBe(16);
    expect(h.blockAlign).toBe(2);
    expect(h.byteRate).toBe(32_000);
    expect(h.dataBytes).toBe(synthesizeDemoPcm(def.synth).length * 2);
    expect(h.riffSize).toBe(h.dataBytes + 36);
    expect(bytes.length).toBe(44 + h.dataBytes);
    const seconds = demoDurationSec(def.synth);
    expect(seconds).toBeGreaterThanOrEqual(18);
    expect(seconds).toBeLessThanOrEqual(36);
    expect(Math.abs(h.dataBytes / 32_000 - seconds)).toBeLessThan(0.01);
  });

  it('encodes arbitrary PCM samples with clamping', async () => {
    const blob = encodeWav(new Float32Array([0, 0.5, -0.5, 2, -2]), 8000);
    const bytes = await readBlobBytes(blob);
    const view = new DataView(bytes.buffer);
    expect(bytes.length).toBe(44 + 10);
    expect(readWavHeader(bytes).sampleRate).toBe(8000);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(16384);
    // -0.5 * 32767 = -16383.5, and Math.round() rounds half toward +Infinity.
    expect(view.getInt16(48, true)).toBe(-16383);
    expect(view.getInt16(50, true)).toBe(32767);
    expect(view.getInt16(52, true)).toBe(-32767);
  });
});

describe('demo artwork', () => {
  it('is a distinct inline SVG data URI per track', () => {
    const arts = DEMO_TRACK_DEFS.map(makeDemoArtwork);
    expect(new Set(arts).size).toBe(8);
    for (const [i, uri] of arts.entries()) {
      expect(uri.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
      const svg = decodeURIComponent(uri.slice(uri.indexOf(',') + 1));
      expect(svg.startsWith('<svg ')).toBe(true);
      expect(svg).toContain(DEMO_TRACK_DEFS[i].colors[0]);
      expect(svg).toContain(DEMO_TRACK_DEFS[i].initials);
    }
  });
});

describe('seedDemoLibrary', () => {
  it('adds 8 tracks, stores blobs in IndexedDB, creates 2 playlists and 2 favourites', async () => {
    const res = await seedDemoLibrary();
    expect(res).toEqual({ added: 8, skipped: 0, totalTracks: 8 });
    const state = useLibrary.getState();
    expect(state.tracks).toHaveLength(8);
    expect(state.byId['demo-neon-monsoon']?.title).toBe('Neon Monsoon');
    expect(state.tracks.filter((t) => t.favouritedAt).length).toBe(2);
    expect(state.playlists.map((p) => p.name).sort()).toEqual(['Focus Flow', 'Weekend Party']);
    expect(state.playlists.every((p) => p.trackIds.length >= 3)).toBe(true);

    const stored = await db.loadTracks();
    expect(stored).toHaveLength(8);
    for (const t of state.tracks) {
      const file = await db.loadFileBlob(t.id);
      // fake-indexeddb does not structured-clone jsdom Blobs faithfully (size is lost), so here
      // we only assert a blob was stored; byte persistence is covered by the Playwright E2E test.
      expect(file, `blob for ${t.id}`).toBeTruthy();
      expect(t.size).toBeGreaterThan(500_000);
    }
  });

  it('is idempotent (second call adds nothing and creates no duplicates)', async () => {
    await seedDemoLibrary();
    const res = await seedDemoLibrary();
    expect(res).toEqual({ added: 0, skipped: 8, totalTracks: 8 });
    const state = useLibrary.getState();
    expect(state.tracks).toHaveLength(8);
    expect(state.playlists).toHaveLength(2);
    expect(state.playlists.every((p) => p.trackIds.length >= 3)).toBe(true);
    expect(await db.loadTracks()).toHaveLength(8);
  });

  it('appends to an existing library without touching user tracks or playlists', async () => {
    const userTrack = {
      ...buildDemoTracks()[0],
      id: 'user-track-1',
      title: 'My Own Song',
      fileName: 'my-own-song.mp3',
      path: 'dir/my-own-song.mp3',
      favouritedAt: undefined,
    };
    await db.saveTracks([userTrack]);
    useLibrary.setState({
      tracks: [userTrack],
      byId: { [userTrack.id]: userTrack },
      playlists: [{ id: 'pl-user', name: 'My Playlist', createdAt: 1, trackIds: [userTrack.id] }],
    });
    const res = await seedDemoLibrary();
    expect(res.added).toBe(8);
    expect(res.totalTracks).toBe(9);
    const state = useLibrary.getState();
    expect(state.tracks[0].id).toBe('user-track-1');
    expect(state.playlists.map((p) => p.name)).toContain('My Playlist');
    expect(state.playlists.find((p) => p.name === 'My Playlist')?.trackIds).toEqual(['user-track-1']);
    // User track stays a favourite-free row; only the 2 demo favourites are set.
    expect(state.tracks.filter((t) => t.favouritedAt).length).toBe(2);
  });

  it('de-duplicates on concurrent calls', async () => {
    const [a, b] = await Promise.all([seedDemoLibrary(), seedDemoLibrary()]);
    expect(a).toBe(b);
    expect(useLibrary.getState().tracks).toHaveLength(8);
  });
});
