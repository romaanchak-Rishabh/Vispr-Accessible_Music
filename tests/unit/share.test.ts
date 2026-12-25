// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import LZString from 'lz-string';
import {
  createSharePayload,
  decodeSharePayload,
  detectConflicts,
  parseSharePayload,
  sharePlaylist,
  shareTracks,
  tryParseShareText,
  type SharePayload,
  type ShareTrack,
} from '../../src/lib/share';
import type { Track } from '../../src/types';

function makeTrack(partial: Partial<Track> & Pick<Track, 'id' | 'title' | 'artist'>): Track {
  return {
    album: 'Album',
    fileName: 'x.mp3',
    path: 'dir/x.mp3',
    source: 'dir',
    size: 1,
    addedAt: 1,
    ...partial,
  };
}

const trackA = makeTrack({
  id: 'y-dQw4w9WgXcQ',
  title: 'Neon Monsoon',
  artist: 'Mira Vale',
  artist2: 'Kavi',
  album: 'After the Rain',
  albumArtist: 'Mira Vale',
  genre1: 'bollywood',
  genre2: 'pop',
  year: 2022,
  trackNo: 1,
  duration: 203,
  artwork: 'data:image/svg+xml,big',
});
const trackB = makeTrack({ id: 'local-2', title: 'Slow Tide', artist: 'Ira Sen', album: 'Salt & Silence', year: 2018, duration: 240 });

function encode(payload: SharePayload): string {
  const cleaned = JSON.parse(JSON.stringify(payload, (_k, v) => (v === undefined ? null : v)));
  return LZString.compressToBase64(JSON.stringify(cleaned));
}

function stubClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  return writeText;
}

describe('createSharePayload', () => {
  it('maps library tracks to the compact share shape', () => {
    const payload = createSharePayload([trackA, trackB], 'track');
    expect(payload.v).toBe(1);
    expect(payload.type).toBe('track');
    expect(payload.tracks).toHaveLength(2);
    expect(payload.tracks[0]).toEqual({
      id: 'y-dQw4w9WgXcQ',
      title: 'Neon Monsoon',
      artist: 'Mira Vale',
      artist2: 'Kavi',
      album: 'After the Rain',
      albumArtist: 'Mira Vale',
      genre1: 'bollywood',
      genre2: 'pop',
      year: 2022,
      trackNo: 1,
      duration: 203,
      youtubeId: 'dQw4w9WgXcQ',
      fileName: 'x.mp3',
    });
    // Binary/local-only fields never travel in a share payload.
    expect(payload.tracks[0].artwork).toBeUndefined();
    expect(payload.tracks[0]).not.toHaveProperty('audioData');
    expect(payload.tracks[1].youtubeId).toBeUndefined();
    expect(payload.tracks[1].title).toBe('Slow Tide');
  });

  it('keeps metadata for playlists, albums, artists and mixes', () => {
    expect(createSharePayload([trackA], 'playlist', { playlistName: 'Road Trip' }).playlistName).toBe('Road Trip');
    expect(createSharePayload([trackA], 'album', { albumTitle: 'After the Rain' }).albumTitle).toBe('After the Rain');
    expect(createSharePayload([trackA], 'artist', { artistName: 'Mira Vale' }).artistName).toBe('Mira Vale');
    expect(createSharePayload([trackA], 'mix', { name: 'Friday Mix' }).name).toBe('Friday Mix');
  });
});

describe('encode / decode round-trip', () => {
  it('decodes an LZString-compressed payload', () => {
    const payload = createSharePayload([trackA, trackB], 'playlist', { playlistName: 'Road Trip' });
    const decoded = decodeSharePayload(encode(payload));
    expect(decoded.v).toBe(1);
    expect(decoded.type).toBe('playlist');
    expect(decoded.playlistName).toBe('Road Trip');
    expect(decoded.tracks[0]).toEqual(payload.tracks[0]);
    expect(decoded.tracks[1]).toMatchObject({ id: 'local-2', title: 'Slow Tide', artist: 'Ira Sen', album: 'Salt & Silence', year: 2018, duration: 240 });
    expect(JSON.stringify(decoded)).not.toContain('artwork');
    expect(JSON.stringify(decoded)).not.toContain('audioData');
    expect(decoded.tracks[0]).not.toHaveProperty('artwork');
  });

  it('accepts plain base64 JSON for backwards compatibility', () => {
    const payload = createSharePayload([trackB], 'track');
    const plain = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
    const decoded = decodeSharePayload(plain);
    expect(decoded.tracks[0].title).toBe('Slow Tide');
  });

  it('rejects garbage and malformed payloads', () => {
    expect(() => decodeSharePayload('not-valid-base64-@@@')).toThrow();
    expect(() => decodeSharePayload('')).toThrow();
    expect(() => parseSharePayload('{"v":2,"tracks":[]}')).toThrow('Invalid share file');
    expect(() => parseSharePayload('{"v":1}')).toThrow('Invalid share file');
    expect(() => parseSharePayload('{"v":1,"tracks":[{"id":"a","title":"t"}]}')).toThrow('Malformed track');
    expect(() => parseSharePayload('not json')).toThrow();
  });

  it('normalises unknown share types to track', () => {
    const parsed = parseSharePayload(JSON.stringify({ v: 1, type: 'weird', tracks: [trackB] }));
    expect(parsed.type).toBe('track');
  });
});

describe('tryParseShareText', () => {
  const payload = createSharePayload([trackA], 'track');
  const encoded = encode(payload);

  it('parses raw JSON', () => {
    expect(tryParseShareText(JSON.stringify(payload))?.tracks[0].title).toBe('Neon Monsoon');
  });

  it('parses compressed share text with surrounding chat messages', () => {
    const parsed = tryParseShareText(`Check this out 🎵 ${encoded} enjoy!`);
    expect(parsed?.v).toBe(1);
    expect(parsed?.tracks[0].id).toBe('y-dQw4w9WgXcQ');
    expect(parsed?.type).toBe('track');
  });

  it('returns null for unrelated text', () => {
    expect(tryParseShareText('just a normal sentence')).toBeNull();
    expect(tryParseShareText('')).toBeNull();
    expect(tryParseShareText('{"v":2,"tracks":[]}')).toBeNull();
  });
});

describe('detectConflicts', () => {
  const incoming = createSharePayload([trackA, trackB]).tracks;
  const existingA = makeTrack({
    id: 'y-dQw4w9WgXcQ',
    title: 'Neon Monsoon',
    artist: 'Mira Vale',
    album: 'After the Rain',
    duration: 203,
  });

  it('classifies new, exact and conflicting tracks', () => {
    const exact = detectConflicts(incoming, [existingA]);
    expect(exact[0]).toMatchObject({ status: 'exact' });
    expect(exact[0].existing?.title).toBe('Neon Monsoon');
    expect(exact[1]).toMatchObject({ status: 'new' });
    expect(exact[1].existing).toBeUndefined();

    const changed = { ...existingA, duration: 999 };
    expect(detectConflicts([incoming[0]], [changed])[0].status).toBe('conflict');

    // Without a youtubeId the track id is matched directly.
    expect(detectConflicts([incoming[1]], [trackB])[0].status).toBe('exact');
  });

  it('matches youtube ids even when the existing row uses a different id format', () => {
    const existingById = makeTrack({ id: 'y-dQw4w9WgXcQ', title: 'Neon Monsoon', artist: 'Mira Vale', album: 'After the Rain', duration: 203 });
    const incomingWithYt: ShareTrack = { ...incoming[0], id: 'some-other-id', youtubeId: 'dQw4w9WgXcQ' };
    expect(detectConflicts([incomingWithYt], [existingById])[0].status).toBe('exact');

    const existingShort = makeTrack({ id: 'dQw4w9WgXcQ', title: 'Neon Monsoon', artist: 'Mira Vale', album: 'After the Rain', duration: 203 });
    // A non `y-` prefixed id only matches by exact id, so the youtubeId lookup is skipped.
    expect(detectConflicts([{ ...incoming[0], id: 'x' }], [existingShort])[0].status).toBe('new');
  });
});

describe('shareTracks / sharePlaylist', () => {
  it('copies the encoded payload to the clipboard when Web Share is unavailable', async () => {
    const writeText = stubClipboard();
    await sharePlaylist('Road Trip', [trackA, trackB]);
    expect(writeText).toHaveBeenCalledTimes(1);
    const text = writeText.mock.calls[0][0] as string;
    const decoded = decodeSharePayload(text);
    expect(decoded.type).toBe('playlist');
    expect(decoded.playlistName).toBe('Road Trip');
    expect(decoded.tracks.map((t) => t.title)).toEqual(['Neon Monsoon', 'Slow Tide']);
  });

  it('prefers the native share sheet when available and swallows user cancel', async () => {
    const share = vi.fn().mockRejectedValue(new Error('AbortError'));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await shareTracks([trackB]);
    expect(share).toHaveBeenCalledTimes(1);
    expect(share.mock.calls[0][0].title).toBe('Slow Tide');
    expect(writeText).toHaveBeenCalledTimes(1);
    const decoded = decodeSharePayload(writeText.mock.calls[0][0] as string);
    expect(decoded.tracks[0].title).toBe('Slow Tide');
  });
});
