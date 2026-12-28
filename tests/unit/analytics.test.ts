// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AnalyticsModule from '../../src/lib/analytics';

const QUEUE_KEY = 'vispr-analytics-queue-v1';
const LEDGER_KEY = 'vispr-analytics-daily-v1';

async function loadAnalytics(key = 'phc_test_key'): Promise<typeof AnalyticsModule> {
  vi.resetModules();
  vi.stubEnv('VITE_POSTHOG_KEY', key);
  return import('../../src/lib/analytics');
}

function readQueue(): { qid: string; event: string; properties: Record<string, unknown>; timestamp: string }[] {
  const raw = localStorage.getItem(QUEUE_KEY);
  return raw ? JSON.parse(raw) : [];
}

function seedQueue(events: { event: string; ageMs?: number }[]): void {
  const now = Date.now();
  localStorage.setItem(
    QUEUE_KEY,
    JSON.stringify(
      events.map((e, i) => ({
        qid: `q-${i}`,
        event: e.event,
        properties: { distinct_id: 'seed' },
        timestamp: new Date(now - (e.ageMs ?? 0)).toISOString(),
      })),
    ),
  );
}

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function mockFetchOk() {
  const fn = vi.fn().mockResolvedValue({ ok: true, status: 200 });
  vi.stubGlobal('fetch', fn);
  return fn;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.useFakeTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('analytics without a PostHog key (offline / owner default)', () => {
  it('is unconfigured and records nothing anywhere', async () => {
    const fetch = mockFetchOk();
    const a = await loadAnalytics('');
    expect(a.isAnalyticsConfigured()).toBe(false);
    expect(a.isAnalyticsEnabled()).toBe(true);
    a.track('should_not_queue', { x: 1 });
    a.trackPageView('home');
    a.ledgerRecordPlay({ id: 't1', title: 'T', artist: 'A' }, 'playlists');
    a.ledgerAddListenSeconds('t1', 30);
    await a.flushAnalytics();
    a.initAnalytics();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(localStorage.getItem(QUEUE_KEY)).toBeNull();
    expect(localStorage.getItem(LEDGER_KEY)).toBeNull();
    expect(localStorage.getItem('vispr-analytics-id-v1')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(a.getAnalyticsStatus()).toMatchObject({
      configured: false,
      enabled: true,
      queued: 0,
      status: 'enabled-unconfigured',
      statusLabel: 'Enabled — waiting for configuration',
    });
  });

  it('reports Off when opted out, and never reports ready delivery while unconfigured', async () => {
    const a = await loadAnalytics('');
    expect(a.getAnalyticsStatus().statusLabel).toBe('Enabled — waiting for configuration');
    a.setAnalyticsEnabled(false);
    expect(a.getAnalyticsStatus()).toMatchObject({ enabled: false, status: 'off', statusLabel: 'Off' });
    // Opting back in without a key stays explicitly unconfigured (not "configured").
    a.setAnalyticsEnabled(true);
    expect(a.getAnalyticsStatus()).toMatchObject({
      enabled: true,
      status: 'enabled-unconfigured',
      statusLabel: 'Enabled — waiting for configuration',
    });
    expect(localStorage.getItem(QUEUE_KEY)).toBeNull();
  });
});

describe('analytics with a PostHog key', () => {
  it('creates and persists an anonymous install id and session id', async () => {
    const a = await loadAnalytics();
    expect(a.isAnalyticsConfigured()).toBe(true);
    const id = a.getAnalyticsInstallId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(localStorage.getItem('vispr-analytics-id-v1')).toBe(id);
    expect(a.getAnalyticsInstallId()).toBe(id);
    expect(sessionStorage.getItem('vispr-analytics-session-v1')).toBeNull(); // created lazily with the first event
    a.track('first_event');
    expect(sessionStorage.getItem('vispr-analytics-session-v1')).toBeTruthy();

    // A fresh module instance reuses the persisted id.
    const b = await loadAnalytics();
    expect(b.getAnalyticsInstallId()).toBe(id);
    expect(b.getAnalyticsInstallId()).not.toBe('seed');
  });

  it('queues events with the identity, session and app-version properties', async () => {
    // jsdom's default userAgent differs across platforms (Windows locally, Linux in CI).
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
    );
    const a = await loadAnalytics();
    a.setDeviceLabel('  My Phone  ');
    expect(a.getDeviceLabel()).toBe('My Phone');
    a.setDeviceLabel('x'.repeat(80));
    expect(a.getDeviceLabel()).toHaveLength(40);
    a.setDeviceLabel('');

    a.track('track_play', { track_id: 'demo-1', count: 2, flag: true });
    const queue = readQueue();
    expect(queue).toHaveLength(1);
    const ev = queue[0];
    expect(ev.event).toBe('track_play');
    expect(ev.qid).toMatch(/^[a-z0-9]+-[a-z0-9]+-[a-z0-9]+$/);
    expect(new Date(ev.timestamp).toISOString()).toBe(ev.timestamp);
    expect(ev.properties).toMatchObject({
      distinct_id: a.getAnalyticsInstallId(),
      $lib: 'vispr-web',
      $lib_version: '1.2.2',
      app_version: '1.2.2',
      platform: 'windows',
      standalone: false,
      $process_person_profile: false,
      page_path: '/',
      track_id: 'demo-1',
      count: 2,
      flag: true,
    });
    expect(typeof ev.properties.$session_id).toBe('string');
    expect(ev.properties.$session_id).toBe(sessionStorage.getItem('vispr-analytics-session-v1'));
    // Calls never counted, URLs never include a query string.
    expect(ev.properties.$current_url).toBe('http://localhost/');
  });

  it('sanitises property values', async () => {
    const a = await loadAnalytics();
    a.setDeviceLabel('Pixel');
    a.track('evt', {
      long: 'y'.repeat(300),
      nan: Number.NaN,
      inf: Number.POSITIVE_INFINITY,
      arr: [1, 'a', { nested: true }, 'z'.repeat(130), true],
      obj: { ok: 1 },
      huge: { blob: 'h'.repeat(3000) },
      undef: undefined,
      nil: null,
    });
    const props = readQueue()[0].properties;
    expect(props.long).toBe(`${'y'.repeat(240)}…`);
    expect(props).not.toHaveProperty('nan');
    expect(props).not.toHaveProperty('inf');
    expect(props).not.toHaveProperty('undef');
    expect(props).not.toHaveProperty('nil');
    expect(props).not.toHaveProperty('huge');
    expect(props.arr).toEqual([1, 'a', `${'z'.repeat(120)}…`, true]);
    expect(props.obj).toEqual({ ok: 1 });
    expect(props.device_label).toBe('Pixel');
  });

  it('caps the persisted queue at 300 events, keeping the newest', async () => {
    const a = await loadAnalytics();
    for (let i = 0; i < 320; i++) a.track('evt', { i });
    const queue = readQueue();
    expect(queue).toHaveLength(300);
    expect(queue[0].properties.i).toBe(20);
    expect(queue[299].properties.i).toBe(319);
    expect(a.getAnalyticsStatus().queued).toBe(300);
    expect(a.getAnalyticsStatus()).toMatchObject({
      configured: true,
      enabled: true,
      status: 'enabled-configured',
      statusLabel: 'Enabled — service configured',
    });
  });

  it('flushes a batch to /ingest/batch/ with the key and removes sent events', async () => {
    const fetch = mockFetchOk();
    const a = await loadAnalytics();
    a.track('one');
    a.track('two');
    await a.flushAnalytics();
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/ingest/batch/');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    const body = JSON.parse(init.body);
    expect(body.api_key).toBe('phc_test_key');
    expect(body.batch.map((b: { event: string }) => b.event)).toEqual(['one', 'two']);
    expect(body.batch[0].qid).toBeUndefined();
    expect(body.batch[0].properties.distinct_id).toBe(a.getAnalyticsInstallId());
    expect(readQueue()).toHaveLength(0);
    expect(localStorage.getItem(QUEUE_KEY)).toBeNull();
  });

  it('drops events older than 24h and caps each batch at 40', async () => {
    const fetch = mockFetchOk();
    const a = await loadAnalytics();
    const events = [{ event: 'stale', ageMs: 25 * 60 * 60 * 1000 }];
    for (let i = 0; i < 45; i++) events.push({ event: `fresh-${i}` });
    seedQueue(events);
    await a.flushAnalytics();
    expect(fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.batch).toHaveLength(40);
    expect(body.batch.some((b: { event: string }) => b.event === 'stale')).toBe(false);
    expect(body.batch[0].event).toBe('fresh-0');
    // 5 fresh events remain queued (45 fresh - 40 sent).
    expect(readQueue().map((e) => e.event)).toEqual(['fresh-40', 'fresh-41', 'fresh-42', 'fresh-43', 'fresh-44']);

    fetch.mockClear();
    await vi.advanceTimersByTimeAsync(1_000);
    await a.flushAnalytics();
    expect(readQueue()).toHaveLength(0);
  });

  it('keeps events and backs off exponentially when ingest fails', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetch);
    const a = await loadAnalytics();
    a.track('kept');
    await a.flushAnalytics();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(readQueue()).toHaveLength(1);

    // Within the backoff window nothing is retried.
    await a.flushAnalytics();
    expect(fetch).toHaveBeenCalledTimes(1);

    // The failure scheduled a retry after ~3s; that retry fails again.
    await vi.advanceTimersByTimeAsync(3_100);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(readQueue()).toHaveLength(1);

    // Second retry waits longer (~6s). It was still failing, so nothing fires in the next 3s.
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    // Let the 6s retry succeed this time; the queue drains.
    fetch.mockResolvedValueOnce({ ok: true, status: 200 });
    await vi.advanceTimersByTimeAsync(3_200);
    await Promise.resolve();
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(readQueue()).toHaveLength(0);
  });

  it('treats a non-2xx response as a failure', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    vi.stubGlobal('fetch', fetch);
    const a = await loadAnalytics();
    a.track('kept');
    await a.flushAnalytics();
    expect(readQueue()).toHaveLength(1);
  });

  it('does nothing when the browser is offline', async () => {
    const fetch = mockFetchOk();
    const a = await loadAnalytics();
    seedQueue([{ event: 'queued' }]);
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    try {
      await a.flushAnalytics();
      expect(fetch).not.toHaveBeenCalled();
      expect(readQueue()).toHaveLength(1);
    } finally {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    }
  });

  it('respects opt-out: drops queued events, blocks new ones and survives reload', async () => {
    const fetch = mockFetchOk();
    const a = await loadAnalytics();
    a.track('before_opt_out');
    expect(readQueue()).toHaveLength(1);
    expect(a.getAnalyticsStatus()).toMatchObject({ status: 'enabled-configured', statusLabel: 'Enabled — service configured' });
    a.setAnalyticsEnabled(false);
    expect(a.isAnalyticsEnabled()).toBe(false);
    expect(localStorage.getItem('vispr-analytics-enabled-v1')).toBe('0');
    expect(localStorage.getItem(QUEUE_KEY)).toBeNull();
    expect(a.getAnalyticsStatus()).toMatchObject({ enabled: false, status: 'off', statusLabel: 'Off', queued: 0 });

    a.track('blocked');
    a.trackPageView('settings');
    a.ledgerRecordPlay({ id: 't1', title: 'T', artist: 'A' }, 'playlists');
    await a.flushAnalytics();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(localStorage.getItem(QUEUE_KEY)).toBeNull();
    expect(localStorage.getItem(LEDGER_KEY)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();

    // A reload (new module instance) still sees the opt-out.
    const b = await loadAnalytics();
    expect(b.isAnalyticsEnabled()).toBe(false);
    b.track('still_blocked');
    expect(localStorage.getItem(QUEUE_KEY)).toBeNull();

    // Opting back in records analytics_opt_in and schedules a flush.
    b.setAnalyticsEnabled(true);
    expect(b.isAnalyticsEnabled()).toBe(true);
    expect(readQueue().map((e) => e.event)).toEqual(['analytics_opt_in']);
    // track() schedules the normal 2.5s debounce; the opt-in flush joins it rather than replacing it.
    await vi.advanceTimersByTimeAsync(2_600);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1].body).batch[0].event).toBe('analytics_opt_in');
    expect(readQueue()).toHaveLength(0);
  });

  it('ledger rollups: records plays, sources and listened seconds per day', async () => {
    const a = await loadAnalytics();
    a.ledgerAddListenSeconds('demo-1', 10); // no ledger yet -> ignored
    a.ledgerRecordPlay({ id: 'demo-1', title: 'Neon Monsoon', artist: 'Mira Vale' }, 'playlists');
    a.ledgerRecordPlay({ id: 'demo-1', title: 'Neon Monsoon', artist: 'Mira Vale', artist2: 'Kavi' }, 'dj');
    a.ledgerRecordPlay({ id: 'demo-2', title: 'Slow Tide', artist: 'Ira Sen' });
    a.ledgerAddListenSeconds('demo-1', 42.4);
    a.ledgerAddListenSeconds('demo-1', -5);
    a.ledgerAddListenSeconds('', 20);
    a.ledgerAddListenSeconds('demo-2', 'abc');

    const ledger = JSON.parse(localStorage.getItem(LEDGER_KEY)!);
    const day = ledger[todayKey()];
    expect(day.date).toBe(todayKey());
    expect(day.plays).toBe(3);
    expect(day.seconds).toBe(42);
    expect(day.sources).toEqual({ playlists: 1, dj: 1, other: 1 });
    expect(day.tracks['demo-1']).toMatchObject({
      title: 'Neon Monsoon',
      artist: 'Mira Vale × Kavi',
      plays: 2,
      seconds: 42,
    });
    expect(day.tracks['demo-2']).toMatchObject({ title: 'Slow Tide', artist: 'Ira Sen', plays: 1, seconds: 0 });

    // Unknown track ids still add to the daily total but create no track row.
    a.ledgerAddListenSeconds('unknown', 8);
    const day2 = JSON.parse(localStorage.getItem(LEDGER_KEY)!)[todayKey()];
    expect(day2.seconds).toBe(50);
    expect(day2.tracks.unknown).toBeUndefined();
  });

  it('ledger prunes days older than 14 days', async () => {
    const a = await loadAnalytics();
    const old = new Date();
    old.setDate(old.getDate() - 30);
    const oldKey = `${old.getFullYear()}-${String(old.getMonth() + 1).padStart(2, '0')}-${String(old.getDate()).padStart(2, '0')}`;
    const yday = new Date();
    yday.setDate(yday.getDate() - 1);
    const yKey = `${yday.getFullYear()}-${String(yday.getMonth() + 1).padStart(2, '0')}-${String(yday.getDate()).padStart(2, '0')}`;
    localStorage.setItem(
      LEDGER_KEY,
      JSON.stringify({
        [oldKey]: { date: oldKey, plays: 5, seconds: 100, tracks: {}, sources: {} },
        [yKey]: { date: yKey, plays: 2, seconds: 50, tracks: {}, sources: {} },
      }),
    );
    a.ledgerRecordPlay({ id: 't1', title: 'T', artist: 'A' }, 'track');
    const ledger = JSON.parse(localStorage.getItem(LEDGER_KEY)!);
    expect(ledger[oldKey]).toBeUndefined();
    expect(ledger[yKey]).toBeDefined();
    expect(ledger[todayKey()].plays).toBe(1);
  });

  it('trackInfo and resolvePlaySource produce stable analytics fields', async () => {
    const a = await loadAnalytics();
    expect(
      a.trackInfo({
        id: 'demo-1',
        title: 'Neon Monsoon',
        artist: 'Mira Vale',
        artist2: 'Kavi',
        album: 'After the Rain',
        genre1: 'bollywood',
        genre2: 'pop',
        year: 2022,
        mood: 'romantic',
        language: 'Hindi',
        tags: Array.from({ length: 20 }, (_, i) => `tag-${i}`),
        duration: 203.6,
      }),
    ).toEqual({
      track_id: 'demo-1',
      title: 'Neon Monsoon',
      artist: 'Mira Vale × Kavi',
      album: 'After the Rain',
      genre: 'bollywood',
      genre2: 'pop',
      year: 2022,
      mood: 'romantic',
      language: 'Hindi',
      tags: Array.from({ length: 12 }, (_, i) => `tag-${i}`),
      song_type: undefined,
      duration_seconds: 204,
    });
    expect(a.trackInfo({ id: 'x', title: 'X', artist: 'A', duration: 0 }).duration_seconds).toBeUndefined();
    expect(a.trackInfo({ id: 'x', title: 'X', artist: 'A', artists: ['A', 'B'] }).artist).toBe('A × B');

    expect(a.resolvePlaySource()).toBe('track');
    expect(a.resolvePlaySource(undefined, null)).toBe('track');
    expect(a.resolvePlaySource(undefined, '')).toBe('track');
    expect(a.resolvePlaySource(undefined, 'DJ — Late Night')).toBe('dj');
    expect(a.resolvePlaySource(undefined, 'dj — party')).toBe('dj');
    expect(a.resolvePlaySource(undefined, 'AI DJ — Party')).toBe('dj'); // legacy rows
    expect(a.resolvePlaySource(undefined, 'DJ Party')).toBe('dj');
    expect(a.resolvePlaySource(undefined, 'Made For You')).toBe('mix');
    expect(a.resolvePlaySource(undefined, 'For You')).toBe('recommendation');
    expect(a.resolvePlaySource(undefined, 'Shuffle All')).toBe('shuffle');
    expect(a.resolvePlaySource(undefined, 'Your Station')).toBe('station');
    expect(a.resolvePlaySource(undefined, 'Station mix')).toBe('station');
    expect(a.resolvePlaySource(undefined, 'Browse Bollywood')).toBe('browse');
    expect(a.resolvePlaySource(undefined, 'Search results')).toBe('search');
    expect(a.resolvePlaySource(undefined, 'Recap 2024')).toBe('recap');
    expect(a.resolvePlaySource(undefined, 'Favourites')).toBe('smart_playlist');
    expect(a.resolvePlaySource(undefined, 'Most Listened')).toBe('smart_playlist');
    expect(a.resolvePlaySource(undefined, 'Top 25')).toBe('smart_playlist');
    expect(a.resolvePlaySource(undefined, 'My Playlist')).toBe('collection');
    // Explicit sources always win.
    expect(a.resolvePlaySource('playlists', 'DJ — Party')).toBe('playlists');
    expect(a.resolvePlaySource('legacy_search', 'DJ — Party')).toBe('legacy_search');

    a.trackPageView('settings', { section: 'privacy' });
    expect(readQueue()[0]).toMatchObject({ event: 'page_view', properties: { page: 'settings', section: 'privacy' } });
  });

  it('initAnalytics emits app_open once, flushes, and captures client errors (capped)', async () => {
    const fetch = mockFetchOk();
    const a = await loadAnalytics();
    a.initAnalytics();
    a.initAnalytics(); // second call is ignored
    expect(readQueue().map((e) => e.event)).toEqual(['app_open']);
    const open = readQueue()[0].properties;
    expect(open.is_first_open).toBe(true);
    expect(open.has_analytics_key).toBe(true);
    expect(open).not.toHaveProperty('email');
    expect(localStorage.getItem('vispr-analytics-seen-v1')).toBeTruthy();

    // After the 2.5s flush debounce the queued app_open is sent.
    await vi.advanceTimersByTimeAsync(2_600);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1].body).batch[0].event).toBe('app_open');

    // A reload reports is_first_open: false.
    const b = await loadAnalytics();
    b.initAnalytics();
    expect(readQueue()[0].properties.is_first_open).toBe(false);

    for (let i = 0; i < 8; i++) {
      window.dispatchEvent(new ErrorEvent('error', { message: `boom-${i}-${'e'.repeat(300)}`, filename: 'app.js', lineno: 42 }));
    }
    const errors = readQueue().filter((e) => e.event === 'client_error');
    expect(errors).toHaveLength(5);
    expect(errors[0].properties.error_message).toBe(`boom-0-${'e'.repeat(300)}`.slice(0, 180));
    expect(errors[0].properties.error_source).toBe('app.js');
    expect(errors[0].properties.error_line).toBe(42);
  });
});
