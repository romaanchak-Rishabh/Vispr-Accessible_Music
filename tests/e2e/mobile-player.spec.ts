import { expect, test } from '@playwright/test';
import {
  installNetworkMocks,
  loadDemoLibrary,
  trackAudioElements,
  trackPageErrors,
  waitForAudioPlaying,
} from './helpers';

// Chromium project with iPhone-like viewport + UA (keeps defaultBrowserType).
test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
});

test.describe('Vispr mobile player (iPhone)', () => {
  test('players have no DJ button and the volume slider uses Web Audio gain on iOS', async ({ page }) => {
    const errors = trackPageErrors(page);
    await installNetworkMocks(page);
    await trackAudioElements(page);

    // Record Web Audio gain nodes created by the iOS volume path.
    await page.addInitScript(() => {
      const NativeAC = window.AudioContext;
      const gains: GainNode[] = [];
      (window as unknown as { __visprGains?: GainNode[] }).__visprGains = gains;
      function TrackedAudioContext(this: unknown, ...args: unknown[]): AudioContext {
        const ctx = new (NativeAC as unknown as new (...a: unknown[]) => AudioContext)(...args);
        const origCreateGain = ctx.createGain.bind(ctx);
        ctx.createGain = () => {
          const g = origCreateGain();
          gains.push(g);
          return g;
        };
        return ctx;
      }
      TrackedAudioContext.prototype = NativeAC.prototype;
      Object.setPrototypeOf(TrackedAudioContext, NativeAC);
      (window as unknown as { AudioContext: unknown }).AudioContext = TrackedAudioContext;
    });

    await page.goto('/');
    await loadDemoLibrary(page);

    // iOS UA should keep the mobile layout and mini player.
    const mobileApp = page.locator('.app-mobile');
    await expect(mobileApp).toBeVisible();
    await expect(page.locator('.desktop-playerbar')).toHaveCount(0);

    // Start playing from the home "Play now" action; it opens Now Playing.
    await page.locator('.home-play-primary').click();
    const nowPlaying = page.getByRole('dialog', { name: /Now Playing:/ });
    await expect(nowPlaying).toBeVisible();
    await waitForAudioPlaying(page);

    // No DJ button inside the main player.
    await expect(nowPlaying.getByRole('button', { name: 'Open DJ' })).toHaveCount(0);

    const audioState = () =>
      page.evaluate(() => {
        const els = (window.__visprAudio ?? []).filter((a) => Boolean(a.src) && !a.src.startsWith('data:audio/wav'));
        const gains = (window as unknown as { __visprGains?: GainNode[] }).__visprGains ?? [];
        return {
          muted: els.map((a) => a.muted),
          volume: els.map((a) => a.volume),
          gains: gains.map((g) => g.gain.value),
        };
      });

    const volumeSlider = nowPlaying.locator('.np-v2-volume-slider');
    await volumeSlider.focus();
    await volumeSlider.press('Home');
    await expect.poll(audioState).toMatchObject({ muted: [true], volume: [1] });
    await expect.poll(async () => (await audioState()).gains.some((v) => v === 0)).toBe(true);

    await volumeSlider.press('End');
    await expect.poll(audioState).toMatchObject({ muted: [false], volume: [1] });
    await expect.poll(async () => (await audioState()).gains.some((v) => v === 1)).toBe(true);

    // Close the main player: the mini player shows transport controls without DJ.
    await nowPlaying.getByRole('button', { name: 'Close Now Playing' }).click();
    await expect(nowPlaying).toBeHidden();
    const mini = page.locator('.mini-player');
    await expect(mini).toBeVisible();
    await expect(mini.getByRole('button', { name: 'Open DJ' })).toHaveCount(0);
    await expect(mini.locator('.mp-v2-controls').getByRole('button')).toHaveCount(3);
    await expect(mini.getByRole('button', { name: 'Previous track' })).toBeVisible();
    await expect(mini.getByRole('button', { name: 'Next track' })).toBeVisible();
    await expect(mini.locator('.mp-v2-play')).toBeVisible();

    expect(errors).toEqual([]);
  });
});
