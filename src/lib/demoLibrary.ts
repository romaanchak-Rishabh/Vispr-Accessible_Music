/**
 * Built-in demo library.
 *
 * Synthesises eight short, original instrumental tracks entirely in the browser
 * (chord pads, bass, plucked arpeggios, melody, kick/hat on energetic tracks),
 * generates gradient artwork as inline SVG, and seeds them into the normal
 * library store + IndexedDB file store. No network requests, no bundled audio
 * files and no third-party recordings — so the deployed app is usable in one
 * click without importing anything, and it still works offline.
 */
import type { Track } from '../types';
import * as db from './db';
import { useLibrary } from '../store/library';
import { track as trackEvent } from './analytics';

type ScaleName = 'minor' | 'major';

interface DemoSynthSpec {
  bpm: number;
  bars: number;
  /** Root note as a MIDI number (middle C = 60). */
  root: number;
  scale: ScaleName;
  /** One entry per bar (cycles): chord tone offsets in semitones from root. */
  chords: number[][];
  arpStepBeats: number;
  arpPattern: number[];
  melodyBeats: number[];
  kickBeats: number[];
  kick: boolean;
  hat: boolean;
  padGain: number;
  pluckGain: number;
  bassGain: number;
  melodyGain: number;
  seed: number;
}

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
  favourite?: boolean;
  colors: [string, string];
  initials: string;
  synth: DemoSynthSpec;
}

const MINOR_PROG = [
  [0, 3, 7],
  [-4, 0, 3],
  [3, 7, 10],
  [-2, 2, 5],
];
const MAJOR_PROG = [
  [0, 4, 7],
  [7, 11, 14],
  [9, 12, 16],
  [5, 9, 12],
];

const SPEC_BASE = {
  padGain: 0.085,
  pluckGain: 0.11,
  bassGain: 0.2,
  melodyGain: 0.085,
  hat: false,
  kick: false,
  kickBeats: [] as number[],
};

export const DEMO_TRACK_DEFS: DemoTrackDef[] = [
  {
    id: 'demo-neon-monsoon',
    title: 'Neon Monsoon',
    artist: 'Mira Vale',
    album: 'After the Rain',
    trackNo: 1,
    genre1: 'bollywood',
    genre2: 'pop',
    year: 2022,
    language: 'Hindi',
    mood: 'romantic',
    tags: ['bollywood', 'romantic', 'rain', 'melodic'],
    favourite: true,
    colors: ['#ff7a59', '#7b2ff7'],
    initials: 'NM',
    synth: {
      ...SPEC_BASE,
      bpm: 92,
      bars: 9,
      root: 57,
      scale: 'minor',
      chords: MINOR_PROG,
      arpStepBeats: 0.5,
      arpPattern: [0, 1, 2, 1, 3, 2, 1, 2],
      melodyBeats: [0.5, 1.5, 2.5, 3.25],
      hat: true,
      padGain: 0.1,
      seed: 11,
    },
  },
  {
    id: 'demo-chandni-street-party',
    title: 'Chandni Street Party',
    artist: 'Kohinoor Club',
    album: 'Loud & Bright',
    trackNo: 1,
    genre1: 'punjabi',
    genre2: 'pop',
    year: 2024,
    language: 'Punjabi',
    mood: 'party',
    tags: ['party', 'punjabi', 'dance', 'dhol', 'wedding'],
    colors: ['#ffb703', '#fb5607'],
    initials: 'CS',
    synth: {
      ...SPEC_BASE,
      bpm: 124,
      bars: 11,
      root: 60,
      scale: 'minor',
      chords: MINOR_PROG,
      arpStepBeats: 0.25,
      arpPattern: [0, 2, 1, 2, 3, 2, 1, 2, 0, 2, 1, 3, 2, 1, 2, 1],
      melodyBeats: [0, 1, 1.75, 2.5, 3],
      kick: true,
      kickBeats: [0, 1, 2, 3],
      hat: true,
      pluckGain: 0.13,
      bassGain: 0.23,
      seed: 23,
    },
  },
  {
    id: 'demo-paper-satellites',
    title: 'Paper Satellites',
    artist: 'The Paper Satellites',
    album: 'Low Orbit',
    trackNo: 2,
    genre1: 'indie',
    genre2: 'pop',
    year: 2021,
    language: 'English',
    mood: 'nostalgic',
    tags: ['indie', 'road trip', 'guitar', 'dreamy'],
    colors: ['#2193b0', '#6dd5ed'],
    initials: 'PS',
    synth: {
      ...SPEC_BASE,
      bpm: 102,
      bars: 10,
      root: 55,
      scale: 'major',
      chords: MAJOR_PROG,
      arpStepBeats: 0.5,
      arpPattern: [0, 1, 2, 3, 2, 1, 2, 1],
      melodyBeats: [0.25, 1.25, 2.25, 3],
      hat: true,
      seed: 37,
    },
  },
  {
    id: 'demo-midnight-study-loop',
    title: 'Midnight Study Loop',
    artist: 'Lumen Park',
    album: 'Late Pages',
    trackNo: 1,
    genre1: 'lo-fi',
    genre2: 'ambient',
    year: 2023,
    language: 'Instrumental',
    mood: 'chill',
    tags: ['chill', 'study', 'lofi', 'focus'],
    favourite: true,
    colors: ['#3a1c71', '#d76d77'],
    initials: 'MS',
    synth: {
      ...SPEC_BASE,
      bpm: 76,
      bars: 7,
      root: 53,
      scale: 'major',
      chords: MAJOR_PROG,
      arpStepBeats: 1,
      arpPattern: [0, 1, 2, 1],
      melodyBeats: [1, 2.5],
      padGain: 0.13,
      pluckGain: 0.1,
      bassGain: 0.17,
      seed: 41,
    },
  },
  {
    id: 'demo-golden-hour-drive',
    title: 'Golden Hour Drive',
    artist: 'Aarav & Nisha',
    album: 'Highway Tape',
    trackNo: 2,
    genre1: 'pop',
    genre2: 'bollywood',
    year: 2019,
    language: 'Hindi',
    mood: 'upbeat',
    tags: ['drive', 'upbeat', 'road trip', 'romantic'],
    colors: ['#f7971e', '#ffd200'],
    initials: 'GH',
    synth: {
      ...SPEC_BASE,
      bpm: 110,
      bars: 10,
      root: 59,
      scale: 'major',
      chords: MAJOR_PROG,
      arpStepBeats: 0.5,
      arpPattern: [0, 2, 1, 2, 3, 2, 1, 2],
      melodyBeats: [0.5, 1.5, 2.5, 3.25],
      kick: true,
      kickBeats: [0, 2],
      hat: true,
      seed: 53,
    },
  },
  {
    id: 'demo-static-hearts',
    title: 'Static Hearts',
    artist: 'Nova Ray',
    album: 'Night Voltage',
    trackNo: 1,
    genre1: 'electronic',
    genre2: 'edm',
    year: 2025,
    language: 'English',
    mood: 'energetic',
    tags: ['workout', 'party', 'synth', 'energy'],
    colors: ['#00c6ff', '#0072ff'],
    initials: 'SH',
    synth: {
      ...SPEC_BASE,
      bpm: 128,
      bars: 11,
      root: 57,
      scale: 'minor',
      chords: MINOR_PROG,
      arpStepBeats: 0.25,
      arpPattern: [0, 2, 3, 2, 1, 2, 3, 2, 0, 2, 1, 2, 3, 2, 1, 2],
      melodyBeats: [0, 1.5, 2, 3],
      kick: true,
      kickBeats: [0, 1, 2, 3],
      hat: true,
      pluckGain: 0.12,
      bassGain: 0.24,
      seed: 67,
    },
  },
  {
    id: 'demo-slow-tide',
    title: 'Slow Tide',
    artist: 'Ira Sen',
    album: 'Salt & Silence',
    trackNo: 3,
    genre1: 'acoustic',
    genre2: 'folk',
    year: 2018,
    language: 'English',
    mood: 'melancholic',
    tags: ['sad', 'acoustic', 'heartbreak', 'calm'],
    colors: ['#485563', '#29323c'],
    initials: 'ST',
    synth: {
      ...SPEC_BASE,
      bpm: 72,
      bars: 7,
      root: 52,
      scale: 'minor',
      chords: MINOR_PROG,
      arpStepBeats: 1,
      arpPattern: [0, 1, 2, 1],
      melodyBeats: [0.5, 2, 3.25],
      padGain: 0.12,
      pluckGain: 0.12,
      bassGain: 0.17,
      melodyGain: 0.09,
      seed: 71,
    },
  },
  {
    id: 'demo-first-light',
    title: 'First Light',
    artist: 'Kavi',
    album: 'Morning Pages',
    trackNo: 1,
    genre1: 'ambient',
    genre2: 'classical',
    year: 2020,
    language: 'Instrumental',
    mood: 'calm',
    tags: ['sleep', 'focus', 'calm', 'meditation'],
    colors: ['#a8e063', '#56ab2f'],
    initials: 'FL',
    synth: {
      ...SPEC_BASE,
      bpm: 60,
      bars: 6,
      root: 55,
      scale: 'major',
      chords: MAJOR_PROG,
      arpStepBeats: 2,
      arpPattern: [0, 2, 1, 3],
      melodyBeats: [1, 3],
      padGain: 0.14,
      pluckGain: 0.08,
      bassGain: 0.14,
      melodyGain: 0.07,
      seed: 83,
    },
  },
];

export const DEMO_PLAYLISTS: { name: string; trackIds: string[] }[] = [
  { name: 'Focus Flow', trackIds: ['demo-midnight-study-loop', 'demo-first-light', 'demo-slow-tide'] },
  { name: 'Weekend Party', trackIds: ['demo-chandni-street-party', 'demo-static-hearts', 'demo-golden-hour-drive', 'demo-neon-monsoon'] },
];

export const DEMO_TRACK_COUNT = DEMO_TRACK_DEFS.length;

/* ── synthesis ───────────────────────────────────────────────────────── */

const SAMPLE_RATE = 16000;
const INT16_MAX = 32767;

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

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function demoDurationSec(spec: DemoSynthSpec): number {
  return (spec.bars * 4 * 60) / spec.bpm;
}

type VoiceKind = 'pad' | 'pluck' | 'bass' | 'melody';

function addTone(
  buf: Float32Array,
  rate: number,
  startSec: number,
  durSec: number,
  freq: number,
  amp: number,
  shape: 'sine' | 'triangle',
  kind: VoiceKind,
): void {
  const start = Math.max(0, Math.floor(startSec * rate));
  const end = Math.min(buf.length, Math.floor((startSec + durSec) * rate));
  const n = end - start;
  if (n <= 0) return;
  const phaseStep = freq / rate;
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const left = durSec - t;
    let env: number;
    if (kind === 'pad') {
      env = Math.min(1, t / 0.28) * Math.min(1, Math.max(0, left) / 0.45);
    } else if (kind === 'pluck') {
      env = Math.min(1, t / 0.006) * Math.exp(-t * 5.5) * Math.min(1, Math.max(0, left) / 0.03);
    } else if (kind === 'bass') {
      env = Math.min(1, t / 0.01) * Math.min(1, Math.max(0, left) / 0.06) * (0.65 + 0.35 * Math.exp(-t * 2));
    } else {
      env = Math.min(1, t / 0.04) * Math.min(1, Math.max(0, left) / 0.2) * (0.8 + 0.2 * Math.exp(-t * 1.5));
    }
    // Triangle from the phase directly - avoids an asin(sin()) pair per sample.
    const s = shape === 'sine' ? Math.sin(2 * Math.PI * phase) : 1 - 4 * Math.abs(phase - 0.5);
    buf[start + i] += s * env * amp;
    phase += phaseStep;
    if (phase >= 1) phase -= 1;
  }
}

function addKick(buf: Float32Array, rate: number, startSec: number, amp: number): void {
  const start = Math.max(0, Math.floor(startSec * rate));
  const dur = 0.16;
  const n = Math.min(buf.length - start, Math.floor(dur * rate));
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const freq = 44 + 95 * Math.exp(-t * 34);
    const env = Math.exp(-t * 17) * Math.min(1, t / 0.003);
    buf[start + i] += Math.sin(2 * Math.PI * phase) * env * amp;
    phase += freq / rate;
  }
}

function addHat(buf: Float32Array, rate: number, startSec: number, amp: number, rng: () => number): void {
  const start = Math.max(0, Math.floor(startSec * rate));
  const n = Math.min(buf.length - start, Math.floor(0.045 * rate));
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const white = rng() * 2 - 1;
    // First-difference "high-pass" keeps only the crisp top end.
    const crisp = white - prev;
    prev = white;
    buf[start + i] += crisp * Math.exp(-t * 85) * amp;
  }
}

/** Render a demo track to normalised mono PCM samples (range roughly -0.88..0.88). */
export function synthesizeDemoPcm(spec: DemoSynthSpec, rate = SAMPLE_RATE): Float32Array {
  const bar = (4 * 60) / spec.bpm;
  const beat = 60 / spec.bpm;
  const total = Math.floor(spec.bars * bar * rate);
  const buf = new Float32Array(total);
  const rng = mulberry32(spec.seed);
  const scale = spec.scale === 'minor' ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9];
  const root = spec.root;
  let melodyIndex = 2;

  for (let b = 0; b < spec.bars; b++) {
    const chord = spec.chords[b % spec.chords.length];
    const barStart = b * bar;

    // 1. Warm chord pad (one octave above root so it sits behind the arps).
    for (const off of chord) {
      addTone(buf, rate, barStart, bar * 1.02, midiToHz(root + off), spec.padGain, 'sine', 'pad');
    }

    // 2. Bass on the chord root, one octave below the pad.
    const bassBeats = spec.kick ? [0, 1.5, 2, 3.5] : [0, 2];
    for (const bb of bassBeats) {
      addTone(buf, rate, barStart + bb * beat, beat * 0.9, midiToHz(root + chord[0] - 12), spec.bassGain, 'triangle', 'bass');
    }

    // 3. Kick + hats for the energetic tracks.
    if (spec.kick) {
      for (const kb of spec.kickBeats) addKick(buf, rate, barStart + kb * beat, 0.34);
    }
    if (spec.hat) {
      for (let h = 0; h < 8; h++) {
        addHat(buf, rate, barStart + (h * beat) / 2, h % 2 === 1 ? 0.05 : 0.032, rng);
      }
    }

    // 4. Plucked arpeggio walking the chord tones, with an upper octave flourish.
    const step = beat * spec.arpStepBeats;
    const stepsPerBar = Math.max(1, Math.round(bar / step));
    for (let s = 0; s < stepsPerBar; s++) {
      const toneIdx = spec.arpPattern[s % spec.arpPattern.length];
      const chordTone = chord[toneIdx % chord.length] + 12 * Math.floor(toneIdx / chord.length) + 12;
      addTone(
        buf,
        rate,
        barStart + s * step,
        Math.min(step * 1.7, 0.55),
        midiToHz(root + chordTone),
        spec.pluckGain,
        'triangle',
        'pluck',
      );
    }

    // 5. Sparse pentatonic melody line.
    if (spec.melodyBeats.length > 0) {
      for (let m = 0; m < spec.melodyBeats.length; m++) {
        const stepDir = [-2, -1, -1, 1, 1, 2, 0][Math.floor(rng() * 7)];
        melodyIndex = Math.max(0, Math.min(scale.length * 2 - 1, melodyIndex + stepDir));
        const octave = Math.floor(melodyIndex / scale.length) * 12;
        const semi = scale[melodyIndex % scale.length] + octave;
        addTone(
          buf,
          rate,
          barStart + spec.melodyBeats[m] * beat,
          beat * (m === spec.melodyBeats.length - 1 ? 1.1 : 0.8),
          midiToHz(root + 12 + semi),
          spec.melodyGain,
          'sine',
          'melody',
        );
      }
    }
  }

  // Normalise to a comfortable peak, then apply short fade in / longer fade out.
  let peak = 0;
  for (let i = 0; i < total; i++) {
    const a = Math.abs(buf[i]);
    if (a > peak) peak = a;
  }
  const gain = peak > 0 ? 0.86 / peak : 0;
  const fadeIn = Math.min(total, Math.floor(0.02 * rate));
  const fadeOut = Math.min(total, Math.floor(0.65 * rate));
  for (let i = 0; i < total; i++) {
    let v = buf[i] * gain;
    if (i < fadeIn) v *= i / fadeIn;
    const fromEnd = total - 1 - i;
    if (fromEnd < fadeOut) v *= fromEnd / fadeOut;
    buf[i] = Math.max(-1, Math.min(1, v));
  }
  return buf;
}

function writeWavHeader(view: DataView, dataBytes: number, rate: number): void {
  const ascii = (off: number, str: string): void => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);
}

/** Encode mono float samples as a 16-bit PCM WAV Blob. */
export function encodeWav(samples: Float32Array, rate = SAMPLE_RATE): Blob {
  const dataBytes = samples.length * 2;
  const out = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(out);
  writeWavHeader(view, dataBytes, rate);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(s * INT16_MAX), true);
  }
  return new Blob([out], { type: 'audio/wav' });
}

export function synthesizeDemoWav(def: DemoTrackDef): Blob {
  return encodeWav(synthesizeDemoPcm(def.synth));
}

/* ── artwork ─────────────────────────────────────────────────────────── */

function escapeXml(value: string): string {
  return value.replace(/[<>&"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/** Distinct gradient artwork generated as an inline SVG data URI. */
export function makeDemoArtwork(def: DemoTrackDef): string {
  const [from, to] = def.colors;
  const rng = mulberry32(def.synth.seed);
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

function buildTrack(def: DemoTrackDef, index: number, now: number, size: number): Track {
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
    fileName: `${def.title}.wav`,
    path: `demo/${def.id}.wav`,
    source: 'file',
    size,
    addedAt: now - (DEMO_TRACK_DEFS.length - index) * 3600_000,
    favouritedAt: def.favourite ? now - index * 60_000 : undefined,
    duration: Math.round(demoDurationSec(def.synth)),
    artwork: makeDemoArtwork(def),
  };
}

/** The metadata rows the demo seed will create (handy for tests / previews). */
export function buildDemoTracks(now = Date.now(), size = 0): Track[] {
  return DEMO_TRACK_DEFS.map((def, i) => buildTrack(def, i, now, size));
}

async function runSeed(): Promise<DemoSeedResult> {
  const before = useLibrary.getState();
  const existingIds = new Set(before.tracks.map((t) => t.id));
  const missing = DEMO_TRACK_DEFS.filter((d) => !existingIds.has(d.id));

  const newTracks: Track[] = [];
  for (let i = 0; i < missing.length; i++) {
    const def = missing[i];
    const wav = synthesizeDemoWav(def);
    try {
      await db.saveFileBlob(def.id, new File([wav], `${def.title}.wav`, { type: 'audio/wav' }));
    } catch {
      // Storage failed for this file — skip it rather than adding an unplayable row.
      continue;
    }
    newTracks.push(buildTrack(def, DEMO_TRACK_DEFS.indexOf(def), Date.now(), wav.size));
    // Yield between tracks so the button's loading state can paint.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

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
