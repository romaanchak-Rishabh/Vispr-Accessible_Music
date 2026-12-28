/**
 * Lightweight, offline-safe product analytics for the whole Vispr app.
 *
 * - Anonymous install id (random UUID) stored on device. No account / email.
 * - Optional device label shown in events and in the daily Telegram digest.
 * - Events are queued in localStorage and sent in batches to PostHog Cloud
 *   through the same-origin `/ingest` reverse proxy (Vercel rewrite / Vite proxy).
 * - Once a day the app sends a short listening digest to the owner's Telegram
 *   via `/api/notify` (Vercel Python function / Vite dev middleware).
 * - Everything is best-effort and wrapped in try/catch: analytics can never
 *   break playback or the rest of the app.
 */

import { formatArtist } from '../types';
import type { Track } from '../types';

export const ANALYTICS_APP_VERSION = '1.2.2';

const POSTHOG_KEY = String(import.meta.env.VITE_POSTHOG_KEY ?? '').trim();
const INGEST_BASE = '/ingest';
const DIGEST_ENDPOINT = '/api/notify';

const KEYS = {
  id: 'vispr-analytics-id-v1',
  session: 'vispr-analytics-session-v1',
  label: 'vispr-analytics-label-v1',
  enabled: 'vispr-analytics-enabled-v1',
  seen: 'vispr-analytics-seen-v1',
  queue: 'vispr-analytics-queue-v1',
  ledger: 'vispr-analytics-daily-v1',
  digest: 'vispr-analytics-digest-v1',
} as const;

const MAX_QUEUE = 300;
const MAX_BATCH = 40;
const FLUSH_DEBOUNCE_MS = 2500;
const RETRY_BASE_MS = 3000;
const RETRY_MAX_MS = 60_000;
const EVENT_TTL_MS = 24 * 60 * 60 * 1000;
const LEDGER_KEEP_DAYS = 14;

export type AnalyticsProps = Record<string, unknown>;

interface QueuedEvent {
  qid: string;
  event: string;
  properties: Record<string, unknown>;
  timestamp: string;
}

interface DayTrack {
  title: string;
  artist: string;
  plays: number;
  seconds: number;
}

interface DayLedger {
  date: string;
  plays: number;
  seconds: number;
  tracks: Record<string, DayTrack>;
  sources: Record<string, number>;
}

let initialized = false;
let memoryId = '';
let memorySession = '';
let memoryQueue: QueuedEvent[] | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let inflight = false;
let retryCount = 0;
let backoffUntil = 0;
let qidCounter = 0;
let errorCount = 0;

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable / quota — keep going with in-memory state */
  }
}

function safeRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

function makeUuid(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    /* fall through */
  }
  return `anon-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/* ------------------------------------------------------------------ */
/* Identity & preferences                                              */
/* ------------------------------------------------------------------ */

export function getAnalyticsInstallId(): string {
  if (memoryId) return memoryId;
  const existing = safeGet(KEYS.id);
  if (existing) {
    memoryId = existing;
    return existing;
  }
  memoryId = makeUuid();
  safeSet(KEYS.id, memoryId);
  return memoryId;
}

function getSessionId(): string {
  if (memorySession) return memorySession;
  try {
    const existing = sessionStorage.getItem(KEYS.session);
    if (existing) {
      memorySession = existing;
      return existing;
    }
  } catch {
    /* ignore */
  }
  memorySession = makeUuid();
  try {
    sessionStorage.setItem(KEYS.session, memorySession);
  } catch {
    /* ignore */
  }
  return memorySession;
}

/** Analytics is on by default; the user can turn it off in Settings. */
export function isAnalyticsEnabled(): boolean {
  return safeGet(KEYS.enabled) !== '0';
}

export function setAnalyticsEnabled(enabled: boolean): void {
  const next = Boolean(enabled);
  if (next === isAnalyticsEnabled()) return;
  safeSet(KEYS.enabled, next ? '1' : '0');
  if (!next) {
    // Stop immediately: drop anything queued and unsent.
    memoryQueue = [];
    safeRemove(KEYS.queue);
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  } else {
    track('analytics_opt_in');
    scheduleFlush(400);
  }
}

export function getDeviceLabel(): string {
  try {
    return (safeGet(KEYS.label) ?? '').slice(0, 40);
  } catch {
    return '';
  }
}

export function setDeviceLabel(label: string): void {
  const clean = String(label ?? '').trim().slice(0, 40);
  if (clean) safeSet(KEYS.label, clean);
  else safeRemove(KEYS.label);
}

export function isAnalyticsConfigured(): boolean {
  return Boolean(POSTHOG_KEY);
}

/* ------------------------------------------------------------------ */
/* Environment context                                                 */
/* ------------------------------------------------------------------ */

function isStandalone(): boolean {
  try {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}

function detectPlatform(): string {
  try {
    const ua = navigator.userAgent || '';
    if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
    if (/android/i.test(ua)) return 'android';
    if (/windows/i.test(ua)) return 'windows';
    if (/macintosh|mac os x/i.test(ua)) return 'macos';
    if (/linux/i.test(ua)) return 'linux';
    return 'other';
  } catch {
    return 'unknown';
  }
}

function baseProps(): Record<string, unknown> {
  return {
    distinct_id: getAnalyticsInstallId(),
    $lib: 'vispr-web',
    $lib_version: ANALYTICS_APP_VERSION,
    $session_id: getSessionId(),
    $process_person_profile: false,
    $current_url: `${window.location.origin}${window.location.pathname}`,
    page_path: window.location.pathname,
    app_version: ANALYTICS_APP_VERSION,
    platform: detectPlatform(),
    standalone: isStandalone(),
    device_label: getDeviceLabel() || undefined,
  };
}

function sanitizeProps(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'string') {
      out[key] = value.length > 240 ? `${value.slice(0, 240)}…` : value;
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) out[key] = value;
    } else if (typeof value === 'boolean') {
      out[key] = value;
    } else if (Array.isArray(value)) {
      out[key] = value
        .slice(0, 25)
        .map((v) => (typeof v === 'string' && v.length > 120 ? `${v.slice(0, 120)}…` : v))
        .filter((v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean');
    } else if (typeof value === 'object') {
      try {
        const serialized = JSON.stringify(value);
        if (serialized.length <= 2000) out[key] = value;
      } catch {
        /* skip unserializable */
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Queue & transport                                                   */
/* ------------------------------------------------------------------ */

function loadQueue(): QueuedEvent[] {
  if (memoryQueue) return memoryQueue;
  try {
    const raw = safeGet(KEYS.queue);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        memoryQueue = parsed.filter(
          (e): e is QueuedEvent =>
            Boolean(e) && typeof e.event === 'string' && typeof e.timestamp === 'string' && typeof e.qid === 'string'
        );
        return memoryQueue;
      }
    }
  } catch {
    /* corrupted queue — start fresh */
  }
  memoryQueue = [];
  return memoryQueue;
}

function persistQueue(): void {
  const queue = loadQueue();
  if (queue.length === 0) {
    safeRemove(KEYS.queue);
    return;
  }
  try {
    safeSet(KEYS.queue, JSON.stringify(queue));
  } catch {
    // Quota exceeded: keep newest half in storage, memory still has everything.
    try {
      safeSet(KEYS.queue, JSON.stringify(queue.slice(-Math.floor(MAX_QUEUE / 2))));
    } catch {
      /* ignore */
    }
  }
}

function scheduleFlush(delay = FLUSH_DEBOUNCE_MS): void {
  if (!isBrowser() || flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushAnalytics();
  }, Math.max(0, delay));
}

/**
 * Queue an analytics event. Safe to call from anywhere, any number of times;
 * never throws and never blocks.
 */
export function track(event: string, props?: AnalyticsProps): void {
  try {
    if (!isBrowser() || !isAnalyticsEnabled()) return;
    if (!POSTHOG_KEY) return; // Not configured — anything queued would have nowhere to go.
    const queue = loadQueue();
    const now = Date.now();
    queue.push({
      qid: `${now.toString(36)}-${(qidCounter++).toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      event,
      properties: sanitizeProps({ ...baseProps(), ...(props ?? {}) }),
      timestamp: new Date(now).toISOString(),
    });
    if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
    persistQueue();
    scheduleFlush(queue.length >= 15 ? 600 : FLUSH_DEBOUNCE_MS);
  } catch {
    /* analytics must never break the app */
  }
}

/** Send queued events now (no-op when offline, opted out, already sending, or not configured). */
export async function flushAnalytics(opts?: { keepalive?: boolean }): Promise<void> {
  try {
    if (!isBrowser() || inflight || !POSTHOG_KEY || !isAnalyticsEnabled()) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const queue = loadQueue();
    const cutoff = Date.now() - EVENT_TTL_MS;
    for (let i = queue.length - 1; i >= 0; i--) {
      if (Date.parse(queue[i].timestamp) < cutoff) queue.splice(i, 1);
    }
    if (queue.length === 0) {
      persistQueue();
      return;
    }
    const now = Date.now();
    if (!opts?.keepalive && now < backoffUntil) {
      scheduleFlush(backoffUntil - now);
      return;
    }
    const batch = queue.slice(0, MAX_BATCH);
    const body = JSON.stringify({
      api_key: POSTHOG_KEY,
      batch: batch.map((e) => ({ event: e.event, properties: e.properties, timestamp: e.timestamp })),
    });
    inflight = true;
    try {
      const res = await fetch(`${INGEST_BASE}/batch/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: Boolean(opts?.keepalive),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const sent = new Set(batch.map((e) => e.qid));
      const current = loadQueue();
      const remaining = current.filter((e) => !sent.has(e.qid));
      memoryQueue = remaining;
      persistQueue();
      retryCount = 0;
      backoffUntil = 0;
      if (remaining.length > 0) scheduleFlush(remaining.length >= MAX_BATCH ? 900 : FLUSH_DEBOUNCE_MS);
    } catch {
      retryCount = Math.min(retryCount + 1, 6);
      const wait = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (retryCount - 1));
      backoffUntil = Date.now() + wait;
      scheduleFlush(wait);
    } finally {
      inflight = false;
    }
  } catch {
    inflight = false;
  }
}

/* ------------------------------------------------------------------ */
/* Local daily ledger (for the Telegram daily digest)                  */
/* ------------------------------------------------------------------ */

function dayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function dayKeyDaysAgo(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return dayKey(d);
}

function loadLedger(): Record<string, DayLedger> {
  try {
    const raw = safeGet(KEYS.ledger);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, DayLedger>) : {};
  } catch {
    return {};
  }
}

function saveLedger(ledger: Record<string, DayLedger>): void {
  try {
    const keepFrom = dayKeyDaysAgo(LEDGER_KEEP_DAYS);
    const kept: Record<string, DayLedger> = {};
    for (const [key, day] of Object.entries(ledger)) {
      if (key >= keepFrom) kept[key] = day;
    }
    safeSet(KEYS.ledger, JSON.stringify(kept));
  } catch {
    /* ignore storage errors */
  }
}

/** Record that a track started playing (updates the local per-day ledger). */
export function ledgerRecordPlay(
  track: Pick<Track, 'id' | 'title' | 'artist'> & Partial<Pick<Track, 'artist2' | 'artists'>>,
  source?: string
): void {
  try {
    if (!isBrowser() || !isAnalyticsEnabled() || !POSTHOG_KEY) return;
    const ledger = loadLedger();
    const key = dayKey(new Date());
    const day: DayLedger = ledger[key] ?? { date: key, plays: 0, seconds: 0, tracks: {}, sources: {} };
    day.plays += 1;
    const artist = formatArtist(track);
    const entry = day.tracks[track.id] ?? { title: track.title, artist, plays: 0, seconds: 0 };
    entry.title = track.title;
    entry.artist = artist;
    entry.plays += 1;
    day.tracks[track.id] = entry;
    const src = (source || 'other').slice(0, 40);
    day.sources[src] = (day.sources[src] ?? 0) + 1;
    ledger[key] = day;
    saveLedger(ledger);
  } catch {
    /* ignore */
  }
}

/** Add listened seconds to the local per-day ledger. */
export function ledgerAddListenSeconds(trackId: string, seconds: number): void {
  try {
    if (!isBrowser() || !isAnalyticsEnabled() || !POSTHOG_KEY || !trackId) return;
    const secs = Math.round(Number(seconds) || 0);
    if (secs <= 0) return;
    const ledger = loadLedger();
    const key = dayKey(new Date());
    const day = ledger[key];
    if (!day) return;
    day.seconds += secs;
    const entry = day.tracks[trackId];
    if (entry) entry.seconds += secs;
    ledger[key] = day;
    saveLedger(ledger);
  } catch {
    /* ignore */
  }
}

function buildDigestPayload(day: DayLedger): Record<string, unknown> {
  const tracks = Object.values(day.tracks);
  const trackTop = [...tracks]
    .sort((a, b) => b.plays - a.plays || b.seconds - a.seconds)
    .slice(0, 5)
    .map((t) => ({
      title: t.title.slice(0, 80),
      artist: t.artist.slice(0, 80),
      plays: t.plays,
      seconds: Math.round(t.seconds),
    }));
  const artistAgg = new Map<string, { plays: number; seconds: number }>();
  for (const t of tracks) {
    const name = (t.artist || 'Unknown Artist').slice(0, 80);
    const cur = artistAgg.get(name) ?? { plays: 0, seconds: 0 };
    cur.plays += t.plays;
    cur.seconds += t.seconds;
    artistAgg.set(name, cur);
  }
  const artistTop = [...artistAgg.entries()]
    .sort((a, b) => b[1].plays - a[1].plays || b[1].seconds - a[1].seconds)
    .slice(0, 5)
    .map(([artist, v]) => ({ artist, plays: v.plays, seconds: Math.round(v.seconds) }));
  const sources = Object.entries(day.sources)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
  return {
    kind: 'daily_digest',
    date: day.date,
    plays: day.plays,
    seconds: Math.round(day.seconds),
    unique_tracks: tracks.length,
    unique_artists: artistAgg.size,
    top_tracks: trackTop,
    top_artists: artistTop,
    sources: Object.fromEntries(sources),
    device_label: getDeviceLabel() || undefined,
    install_id: getAnalyticsInstallId(),
    app_version: ANALYTICS_APP_VERSION,
  };
}

function maybeSendDailyDigest(): void {
  try {
    if (!isBrowser() || !isAnalyticsEnabled() || !POSTHOG_KEY) return;
    const today = dayKey(new Date());
    if (safeGet(KEYS.digest) === today) return;
    // Mark today as handled up-front so multiple tabs don't double-send.
    safeSet(KEYS.digest, today);
    const ledger = loadLedger();
    for (let ago = 1; ago <= 7; ago++) {
      const key = dayKeyDaysAgo(ago);
      const day = ledger[key];
      if (!day || !day.plays) continue;
      const payload = buildDigestPayload(day);
      // Also record the digest in PostHog so the dashboard shows daily totals.
      track('daily_digest', {
        digest_date: day.date,
        plays: day.plays,
        listened_seconds: Math.round(day.seconds),
        unique_tracks: payload.unique_tracks,
        unique_artists: payload.unique_artists,
        top_track: (payload.top_tracks as { title?: string }[] | undefined)?.[0]?.title,
        top_artist: (payload.top_artists as { artist?: string }[] | undefined)?.[0]?.artist,
      });
      void sendDigestToTelegram(payload).then((sent) => {
        // If Telegram/network was unavailable, allow a later app open today to retry.
        if (!sent && safeGet(KEYS.digest) === today) safeRemove(KEYS.digest);
      });
      return;
    }
  } catch {
    /* digest is best-effort */
  }
}

async function sendDigestToTelegram(payload: Record<string, unknown>): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    const res = await fetch(DIGEST_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    });
    return res.ok;
  } catch {
    // Digest is best-effort; it will not block anything.
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Event helpers                                                       */
/* ------------------------------------------------------------------ */

/** Common track properties for analytics events. */
export function trackInfo(track: Track | Partial<Track>): Record<string, unknown> {
  const t = track as Partial<Track>;
  return {
    track_id: t.id,
    title: t.title,
    artist: t.artist ? formatArtist(t as Pick<Track, 'artist' | 'artist2' | 'artists'>) : undefined,
    album: t.album,
    genre: t.genre1 ?? t.genre,
    genre2: t.genre2,
    year: t.year,
    mood: t.mood,
    language: t.language,
    tags: t.tags?.slice(0, 12),
    song_type: t.songType,
    duration_seconds: typeof t.duration === 'number' && t.duration > 0 ? Math.round(t.duration) : undefined,
  };
}

/** Derive a readable source/context for playback events from the queue context. */
export function resolvePlaySource(source?: string, contextName?: string | null): string {
  if (source) return source;
  const name = (contextName ?? '').trim().toLowerCase();
  if (!name) return 'track';
  if (name.startsWith('dj')) return 'dj';
  // Legacy context names from before the DJ copy dropped the "AI" prefix.
  if (name.startsWith('ai dj')) return 'dj';
  if (name.startsWith('made for you')) return 'mix';
  if (name.startsWith('for you')) return 'recommendation';
  if (name.includes('shuffle')) return 'shuffle';
  if (name === 'your station' || name.startsWith('station')) return 'station';
  if (name.includes('browse')) return 'browse';
  if (name.includes('search')) return 'search';
  if (name.includes('recap') || name.includes('wrapped')) return 'recap';
  if (name.includes('favourites') || name.includes('most listened') || name.includes('top 25')) return 'smart_playlist';
  return 'collection';
}

export function trackPageView(page: string, props?: AnalyticsProps): void {
  track('page_view', { page, ...(props ?? {}) });
}

/* ------------------------------------------------------------------ */
/* Init                                                                */
/* ------------------------------------------------------------------ */

/**
 * Call once on startup (main.tsx). Sets up online retry, pagehide flush,
 * error capture, app_open and the daily digest check.
 */
export function initAnalytics(): void {
  if (!isBrowser() || initialized) return;
  initialized = true;
  try {
    loadQueue();

    window.addEventListener('online', () => {
      retryCount = 0;
      backoffUntil = 0;
      scheduleFlush(500);
    });

    window.addEventListener('pagehide', () => {
      void flushAnalytics({ keepalive: true });
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        void flushAnalytics({ keepalive: true });
      } else {
        scheduleFlush(800);
        maybeSendDailyDigest();
      }
    });

    const reportError = (message: string, source?: string, line?: number): void => {
      if (errorCount >= 5) return;
      errorCount += 1;
      track('client_error', {
        error_message: String(message || 'Unknown error').slice(0, 180),
        error_source: source ? String(source).slice(0, 120) : undefined,
        error_line: line,
        page: window.location.pathname,
      });
    };
    window.addEventListener('error', (event) => {
      if (!event) return;
      reportError(event.message || 'Script error', event.filename, event.lineno);
    });
    window.addEventListener('unhandledrejection', (event) => {
      const reason = event?.reason;
      const msg = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason ?? 'Unhandled rejection');
      reportError(msg, 'unhandledrejection');
    });

    const firstOpen = !safeGet(KEYS.seen);
    if (firstOpen) safeSet(KEYS.seen, new Date().toISOString());
    const viewport = { w: window.innerWidth, h: window.innerHeight };
    track('app_open', {
      is_first_open: firstOpen,
      display_mode: isStandalone() ? 'standalone' : 'browser',
      touch: (() => {
        try {
          return window.matchMedia('(pointer: coarse)').matches;
        } catch {
          return false;
        }
      })(),
      viewport_w: viewport.w,
      viewport_h: viewport.h,
      screen_w: window.screen?.width,
      screen_h: window.screen?.height,
      locale: navigator.language,
      timezone: (() => {
        try {
          return Intl.DateTimeFormat().resolvedOptions().timeZone;
        } catch {
          return undefined;
        }
      })(),
      timezone_offset_min: new Date().getTimezoneOffset(),
      referrer_host: (() => {
        try {
          return document.referrer ? new URL(document.referrer).hostname : undefined;
        } catch {
          return undefined;
        }
      })(),
      has_analytics_key: Boolean(POSTHOG_KEY),
    });

    if (isAnalyticsEnabled() && POSTHOG_KEY) {
      window.setTimeout(() => {
        maybeSendDailyDigest();
      }, 1800);
      // Catch the day rollover for apps left open in the background.
      window.setInterval(() => {
        if (document.visibilityState === 'visible') maybeSendDailyDigest();
      }, 30 * 60 * 1000);
    }
    scheduleFlush(1200);
  } catch {
    /* ignore */
  }
}

/**
 * Manual self-check / debugging helper (used by tests and the Settings page):
 * returns whether the client is configured and how many events are queued.
 */
export type AnalyticsStatusKind = 'enabled-configured' | 'enabled-unconfigured' | 'off';

export const ANALYTICS_STATUS_LABELS: Record<AnalyticsStatusKind, string> = {
  'enabled-configured': 'Enabled — service configured',
  'enabled-unconfigured': 'Enabled — waiting for configuration',
  off: 'Off',
};

/** Status never implies delivery unless the service is both enabled and configured. */
export function getAnalyticsStatusKind(configured: boolean, enabled: boolean): AnalyticsStatusKind {
  if (!enabled) return 'off';
  return configured ? 'enabled-configured' : 'enabled-unconfigured';
}

export function getAnalyticsStatus(): {
  configured: boolean;
  enabled: boolean;
  queued: number;
  installId: string;
  label: string;
  status: AnalyticsStatusKind;
  statusLabel: string;
} {
  const configured = Boolean(POSTHOG_KEY);
  const enabled = isAnalyticsEnabled();
  const status = getAnalyticsStatusKind(configured, enabled);
  return {
    configured,
    enabled,
    queued: enabled && configured ? loadQueue().length : 0,
    installId: getAnalyticsInstallId(),
    label: getDeviceLabel(),
    status,
    statusLabel: ANALYTICS_STATUS_LABELS[status],
  };
}
