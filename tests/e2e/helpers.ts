import { expect, type Page } from '@playwright/test';

export interface RecordedRequest {
  url: string;
  body: unknown;
}

export interface MockNetwork {
  /** Parsed JSON bodies of POSTs to /ingest/** (PostHog batch proxy). */
  ingest: RecordedRequest[];
  /** Parsed JSON bodies of POSTs to /api/notify (Telegram digest). */
  notify: RecordedRequest[];
  /** Calls to the Gemini endpoint (should stay empty unless a test drives it). */
  gemini: RecordedRequest[];
  /** External requests that were blocked to keep the test offline and deterministic. */
  blocked: string[];
}

function parseBody(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/**
 * Keep browser tests hermetic:
 * - /ingest/**        -> 200 {} (PostHog batch proxy)
 * - /api/notify       -> 200 {ok:true} (daily digest)
 * - /api/**           -> 404 JSON (no local Vercel server running)
 * - generativelanguage.googleapis.com -> empty Gemini response
 * - every other external URL          -> aborted (catalog JSON, fonts, etc.)
 */
export async function installNetworkMocks(page: Page): Promise<MockNetwork> {
  const network: MockNetwork = { ingest: [], notify: [], gemini: [], blocked: [] };

  await page.route(/^https?:\/\/(?!127\.0\.0\.1:4173(?::\d+)?(?:\/|$)|generativelanguage\.googleapis\.com(?:\/|$)|www\.youtube\.com\/iframe_api(?:$|\?)|www\.youtube-nocookie\.com(?:\/|$)|youtube\.com(?:\/|$))/, (route) => {
    network.blocked.push(route.request().url());
    return route.abort();
  });

  // Mock YouTube IFrame API so demo tracks (YouTube-backed) can be exercised offline.
  await page.route('https://www.youtube.com/iframe_api', (route) => {
    const body = `
      (function(){
        window.YT = window.YT || {};
        window.YT.PlayerState = { ENDED:0, PLAYING:1, PAUSED:2, BUFFERING:3, CUED:5 };
        window.YT.Player = function(el, opts){
          var state = 2; var time = (opts && opts.playerVars && opts.playerVars.start) || 0; var duration = 200;
          var listeners = opts && opts.events || {};
          var iframe = document.createElement('div'); iframe.setAttribute('data-testid','yt-fake-player'); iframe.style.width='100%'; iframe.style.height='100%';
          if (typeof el === 'string') { var host = document.getElementById(el); if (host) host.appendChild(iframe); } else if (el && el.appendChild) { el.appendChild(iframe); }
          var api = {
            playVideo: function(){ state=1; listeners.onStateChange && listeners.onStateChange({data:1}); },
            pauseVideo: function(){ state=2; listeners.onStateChange && listeners.onStateChange({data:2}); },
            seekTo: function(s){ time = Math.max(0, Number(s)||0); },
            getCurrentTime: function(){ if(state===1) time += 0.25; return time; },
            getDuration: function(){ return duration; },
            getPlayerState: function(){ return state; },
            mute: function(){}, unMute: function(){}, setVolume: function(){},
            destroy: function(){ try{ iframe.remove(); }catch(e){} },
            loadVideoById: function(arg){ var v = typeof arg==='string'?arg:(arg&&arg.videoId)||''; api.__videoId=v; time = (arg&&arg.startSeconds)||0; state=1; listeners.onStateChange && listeners.onStateChange({data:1}); },
            cueVideoById: function(arg){ var v = typeof arg==='string'?arg:(arg&&arg.videoId)||''; api.__videoId=v; time = (arg&&arg.startSeconds)||0; state=5; },
          };
          setTimeout(function(){ listeners.onReady && listeners.onReady({ target: api }); }, 0);
          return api;
        };
        if (typeof window.onYouTubeIframeAPIReady === 'function') window.onYouTubeIframeAPIReady();
      })();
    `;
    return route.fulfill({ status: 200, contentType: 'application/javascript', body });
  });

  await page.route('https://www.youtube-nocookie.com/**', (route) => {
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><body></body></html>' });
  });

  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    network.gemini.push({ url: route.request().url(), body: parseBody(route.request().postData()) });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '{}' }] } }] }),
    });
  });

  await page.route('**/ingest/**', (route) => {
    const request = route.request();
    network.ingest.push({ url: request.url(), body: parseBody(request.postData()) });
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":1}' });
  });

  await page.route('**/api/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/notify') {
      network.notify.push({ url: request.url(), body: parseBody(request.postData()) });
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
    }
    return route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: `unmocked API route in E2E: ${url.pathname}` }),
    });
  });

  return network;
}

export interface IngestBatch {
  api_key?: string;
  batch?: { event: string; properties: Record<string, unknown>; timestamp: string }[];
}

/** Flatten every event received by the mocked ingest endpoint so far. */
export function ingestedEvents(network: MockNetwork): { event: string; properties: Record<string, unknown>; timestamp: string }[] {
  const out: { event: string; properties: Record<string, unknown>; timestamp: string }[] = [];
  for (const req of network.ingest) {
    const body = req.body as IngestBatch | null;
    if (body && Array.isArray(body.batch)) out.push(...body.batch);
  }
  return out;
}

/** Collect unexpected page errors for the lifetime of a test. */
export function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // Deliberately blocked external requests (catalog, fonts) log resource errors.
    if (/net::ERR_FAILED|Failed to load resource/i.test(text)) return;
    errors.push(`console.error: ${text}`);
  });
  return errors;
}

declare global {
  interface Window {
    __visprAudio?: HTMLAudioElement[];
  }
}

/**
 * Install before navigation: records every `new Audio()` the app creates so
 * tests can assert the real audio element is playing (not just store state).
 */
export async function trackAudioElements(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const NativeAudio = window.Audio;
    const created: HTMLAudioElement[] = [];
    function TrackedAudio(this: unknown, ...args: unknown[]): HTMLAudioElement {
      const el = new NativeAudio(...(args as []));
      created.push(el);
      return el;
    }
    TrackedAudio.prototype = NativeAudio.prototype;
    Object.setPrototypeOf(TrackedAudio, NativeAudio);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).Audio = TrackedAudio;
    window.__visprAudio = created;
  });
}

/** Wait until one of the app's audio elements is really playing a track. */
export async function waitForAudioPlaying(page: Page, timeout = 25_000): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          (window.__visprAudio ?? []).some(
            (a) => Boolean(a.src) && !a.src.startsWith('data:audio/wav') && !a.paused && a.currentTime > 0
          )
        ),
      { timeout, intervals: [200, 400, 800, 1000] }
    )
    .toBe(true);
}

/** Wait until the visible/persistent YouTube host is active (demo YouTube playback). */
export async function waitForYouTubePlaying(page: Page, timeout = 25_000): Promise<void> {
  await expect(page.locator('[data-testid="youtube-host"]')).toBeVisible({ timeout });
  await expect(page.locator('[data-testid="yt-fake-player"]').first()).toBeVisible({ timeout });
}

/** Today's local YYYY-MM-DD key, matching the app's daily ledger. */
export function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Click the demo-library loader and wait until the library UI is ready. */
export async function loadDemoLibrary(page: Page): Promise<void> {
  const loadButton = page.getByRole('button', { name: /Load demo library/i });
  await loadButton.waitFor({ state: 'visible' });
  await loadButton.click();
  // Seeding demo metadata is fast; wait for the library home to render.
  await page.locator('.home-hero-v2').waitFor({ state: 'visible', timeout: 60_000 });
}

/** Click a sidebar navigation item by its visible label. */
export async function openSidebarItem(page: Page, label: string): Promise<void> {
  const sidebar = page.getByRole('complementary', { name: 'Primary navigation' });
  await sidebar.getByRole('button', { name: label, exact: true }).click();
}
