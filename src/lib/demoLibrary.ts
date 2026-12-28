/**
 * Built-in demo library.
 *
 * Eight real, well-known songs across genres and languages. Metadata and
 * artwork are bundled so the demo feels like a real library; playback uses the
 * official YouTube embed (visible in the player) and is never bundled as audio
 * files. No recordings are downloaded or stored locally.
 */
import type { Track } from '../types';
import { useLibrary } from '../store/library';
import { track as trackEvent } from './analytics';

export interface DemoTrackDef {
  id: string;
  title: string;
  artist: string;
  album: string;
  trackNo: number;
  genre1: string;
  genre2: string;
  year: number;
  language: string;
  mood: string;
  tags: string[];
  youtubeId: string;
  durationSec: number;
  favourite?: boolean;
  colors: [string, string];
  initials: string;
}

export const DEMO_TRACK_DEFS: DemoTrackDef[] = [
  {
    id: 'demo-kesariya',
    title: 'Kesariya',
    artist: 'Arijit Singh',
    album: 'Brahmastra',
    trackNo: 1,
    genre1: 'bollywood',
    genre2: 'pop',
    year: 2022,
    language: 'Hindi',
    mood: 'romantic',
    tags: ['bollywood', 'romantic', 'hindi', 'film', 'love'],
    youtubeId: 'BddP6PYo2gs',
    durationSec: 172,
    favourite: true,
    colors: ['#ff7a59', '#7b2ff7'],
    initials: 'KS',
  },
  {
    id: 'demo-high-rated-gabru',
    title: 'High Rated Gabru',
    artist: 'Guru Randhawa',
    album: 'High Rated Gabru',
    trackNo: 1,
    genre1: 'punjabi',
    genre2: 'pop',
    year: 2017,
    language: 'Punjabi',
    mood: 'party',
    tags: ['punjabi', 'party', 'dance', 'pop', 'upbeat'],
    youtubeId: 'hjWf8A0YNSE',
    durationSec: 216,
    colors: ['#ffb703', '#fb5607'],
    initials: 'HG',
  },
  {
    id: 'demo-heat-waves',
    title: 'Heat Waves',
    artist: 'Glass Animals',
    album: 'Dreamland',
    trackNo: 1,
    genre1: 'indie',
    genre2: 'pop',
    year: 2020,
    language: 'English',
    mood: 'nostalgic',
    tags: ['indie', 'pop', 'dreamy', 'nostalgic', 'english'],
    youtubeId: 'mRD0-GxqHVo',
    durationSec: 235,
    favourite: true,
    colors: ['#2193b0', '#6dd5ed'],
    initials: 'HW',
  },
  {
    id: 'demo-experience',
    title: 'Experience',
    artist: 'Ludovico Einaudi',
    album: 'In a Time Lapse',
    trackNo: 1,
    genre1: 'ambient',
    genre2: 'classical',
    year: 2013,
    language: 'Instrumental',
    mood: 'calm',
    tags: ['ambient', 'classical', 'instrumental', 'piano', 'focus', 'calm'],
    youtubeId: 'hN_q-_nGv4U',
    durationSec: 382,
    colors: ['#3a1c71', '#d76d77'],
    initials: 'EX',
  },
  {
    id: 'demo-despacito',
    title: 'Despacito',
    artist: 'Luis Fonsi & Daddy Yankee',
    album: 'Despacito',
    trackNo: 1,
    genre1: 'reggaeton',
    genre2: 'latin',
    year: 2017,
    language: 'Spanish',
    mood: 'upbeat',
    tags: ['latin', 'reggaeton', 'spanish', 'dance', 'party', 'summer'],
    youtubeId: 'kJQP7kiw5Fk',
    durationSec: 282,
    colors: ['#f7971e', '#ffd200'],
    initials: 'DS',
  },
  {
    id: 'demo-dynamite',
    title: 'Dynamite',
    artist: 'BTS',
    album: 'BE',
    trackNo: 1,
    genre1: 'korean',
    genre2: 'pop',
    year: 2020,
    language: 'Korean',
    mood: 'energetic',
    tags: ['k-pop', 'korean', 'dance', 'pop', 'energetic', 'upbeat'],
    youtubeId: 'gdZLi9oWNZg',
    durationSec: 223,
    colors: ['#00c6ff', '#0072ff'],
    initials: 'DY',
  },
  {
    id: 'demo-derniere-danse',
    title: 'Dernière danse',
    artist: 'Indila',
    album: 'Mini World',
    trackNo: 1,
    genre1: 'pop',
    genre2: 'acoustic',
    year: 2013,
    language: 'French',
    mood: 'melancholic',
    tags: ['french', 'pop', 'melancholic', 'emotional', 'sad'],
    youtubeId: 'K5KAc5CoCuk',
    durationSec: 215,
    colors: ['#485563', '#29323c'],
    initials: 'DD',
  },
  {
    id: 'demo-lemon',
    title: 'Lemon',
    artist: 'Kenshi Yonezu',
    album: 'BOOTLEG',
    trackNo: 1,
    genre1: 'japanese',
    genre2: 'pop',
    year: 2018,
    language: 'Japanese',
    mood: 'bittersweet',
    tags: ['j-pop', 'japanese', 'bittersweet', 'melodic', 'nostalgic'],
    youtubeId: 'SX_ViT4Ra7k',
    durationSec: 274,
    colors: ['#a8e063', '#56ab2f'],
    initials: 'LM',
  },
];

export const DEMO_PLAYLISTS: { name: string; trackIds: string[] }[] = [
  { name: 'Focus Flow', trackIds: ['demo-experience', 'demo-heat-waves', 'demo-lemon'] },
  { name: 'Weekend Party', trackIds: ['demo-high-rated-gabru', 'demo-dynamite', 'demo-despacito', 'demo-kesariya'] },
];

export const DEMO_TRACK_COUNT = DEMO_TRACK_DEFS.length;

export function demoDurationSec(def: DemoTrackDef): number {
  return def.durationSec;
}

/* ── artwork ─────────────────────────────────────────────────────────── */

function escapeXml(value: string): string {
  return value.replace(/[<>&"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Distinct gradient artwork generated as an inline SVG data URI. */
export function makeDemoArtwork(def: DemoTrackDef): string {
  const [from, to] = def.colors;
  // Stable per-track visual from the YouTube ID chars.
  const seed = def.youtubeId.split('').reduce((n, c) => n + c.charCodeAt(0), 0) + def.year;
  const rng = mulberry32(seed);
  const bars = Array.from({ length: 11 }, (_, i) => {
    const h = 46 + Math.round(rng() * 150);
    const x = 96 + i * 30;
    const y = 350 - h;
    return `<rect x="${x}" y="${y}" width="16" height="${h}" rx="8" fill="rgba(255,255,255,0.82)"/>`;
  }).join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/>` +
    `</linearGradient></defs>` +
    `<rect width="512" height="512" fill="url(#g)"/>` +
    `<circle cx="392" cy="116" r="150" fill="rgba(255,255,255,0.14)"/>` +
    `<circle cx="112" cy="420" r="120" fill="rgba(0,0,0,0.16)"/>` +
    `<text x="44" y="150" font-family="Helvetica,Arial,sans-serif" font-size="104" font-weight="700" fill="rgba(255,255,255,0.92)">${escapeXml(def.initials)}</text>` +
    bars +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/* ── seeding ─────────────────────────────────────────────────────────── */

export interface DemoSeedResult {
  /** How many demo tracks were freshly added (0 when already present). */
  added: number;
  /** How many were already in the library. */
  skipped: number;
  totalTracks: number;
}

const DEMO_BY_ID = new Map(DEMO_TRACK_DEFS.map((d) => [d.id, d]));

export function isDemoTrackId(id: string): boolean {
  return DEMO_BY_ID.has(id);
}

function buildTrack(def: DemoTrackDef, index: number, now: number): Track {
  return {
    id: def.id,
    title: def.title,
    artist: def.artist,
    album: def.album,
    trackNo: def.trackNo,
    genre1: def.genre1,
    genre2: def.genre2,
    year: def.year,
    language: def.language,
    mood: def.mood,
    tags: [...def.tags],
    youtubeId: def.youtubeId,
    // Metadata-only demo row: no local audio file is bundled or downloaded.
    fileName: `${def.youtubeId}.youtube`,
    path: `youtube/${def.youtubeId}`,
    source: 'file',
    size: 0,
    addedAt: now - (DEMO_TRACK_DEFS.length - index) * 3600_000,
    favouritedAt: def.favourite ? now - index * 60_000 : undefined,
    duration: def.durationSec,
    artwork: makeDemoArtwork(def),
  };
}

/** The metadata rows the demo seed will create (handy for tests / previews). */
export function buildDemoTracks(now = Date.now()): Track[] {
  return DEMO_TRACK_DEFS.map((def, i) => buildTrack(def, i, now));
}

async function runSeed(): Promise<DemoSeedResult> {
  const before = useLibrary.getState();
  const existingIds = new Set(before.tracks.map((t) => t.id));
  const missing = DEMO_TRACK_DEFS.filter((d) => !existingIds.has(d.id));

  const newTracks = missing.map((def) => buildTrack(def, DEMO_TRACK_DEFS.indexOf(def), Date.now()));

  if (newTracks.length > 0) {
    await useLibrary.getState().addTracks(newTracks);
  }

  // Demo playlists: created once, matched by name so a user's own playlists are untouched.
  const presentIds = new Set(useLibrary.getState().tracks.map((t) => t.id));
  const playlists = useLibrary.getState().playlists;
  for (const pl of DEMO_PLAYLISTS) {
    if (playlists.some((p) => p.name === pl.name)) continue;
    const playable = pl.trackIds.filter((id) => presentIds.has(id));
    if (playable.length === 0) continue;
    const id = useLibrary.getState().createPlaylist(pl.name);
    useLibrary.getState().addToPlaylist(id, playable);
  }

  const totalTracks = useLibrary.getState().tracks.length;
  const result: DemoSeedResult = {
    added: newTracks.length,
    skipped: DEMO_TRACK_DEFS.length - newTracks.length,
    totalTracks,
  };
  trackEvent('demo_library_loaded', {
    added: result.added,
    skipped: result.skipped,
    total_tracks: totalTracks,
  });
  return result;
}

let inflight: Promise<DemoSeedResult> | null = null;

/**
 * Load the built-in demo library into the user's library. Safe to call twice
 * (existing demo tracks are skipped) and safe when the library already has
 * other tracks (the demo tracks are appended).
 */
export function seedDemoLibrary(): Promise<DemoSeedResult> {
  if (!inflight) {
    inflight = runSeed().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}
