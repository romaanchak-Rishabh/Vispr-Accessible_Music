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

  test('DJ mode keeps mobile actions on one line, moves AI description to an info modal, and shows compact planning stages', async ({ page }) => {
    const errors = trackPageErrors(page);
    await installNetworkMocks(page);

    let releasePlan: (() => void) | undefined;
    await page.route('**/api/dj_plan', async (route) => {
      await new Promise<void>((resolve) => { releasePlan = resolve; });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          plan: {
            track_ids: ['o-sajna-neha-kakkar', 'tareefan-qaran'],
            reasons: {},
          },
        }),
      });
    });

    await page.goto('/');
    await loadDemoLibrary(page);

    const banner = page.locator('.home-dj-card');
    await expect(banner).toBeVisible();
    const catalogLoaded = page.waitForResponse((r) => r.url().includes('/catalog/dj-catalog.v1.json'));
    await banner.click();
    await catalogLoaded.catch(() => undefined);
    const dj = page.getByRole('dialog', { name: 'DJ', exact: true });
    await expect(dj).toBeVisible();
    await expect(dj.locator('.dj-vinyl-intro')).toHaveCount(0, { timeout: 15_000 });

    // DJ always opens on step 1, with "Play last set" to the right of the heading.
    await expect(dj.locator('.dj-step-pill.is-active')).toContainText('Pick vibe');
    const playLast = dj.getByRole('button', { name: 'Play last set' });
    await expect(playLast).toBeVisible();
    await expect(playLast).toBeDisabled();
    const headingPlacement = await dj.locator('.dj-vibe-heading').evaluate((row) => {
      const h2 = row.querySelector('h2')!.getBoundingClientRect();
      const btn = row.querySelector('.dj-play-last-btn')!.getBoundingClientRect();
      const box = row.getBoundingClientRect();
      return {
        h2Left: h2.left,
        h2Right: h2.right,
        h2Top: h2.top,
        h2Bottom: h2.bottom,
        btnLeft: btn.left,
        btnRight: btn.right,
        btnTop: btn.top,
        btnBottom: btn.bottom,
        rowRight: box.right,
      };
    });
    expect(headingPlacement.btnLeft).toBeGreaterThanOrEqual(headingPlacement.h2Right);
    expect(headingPlacement.btnLeft).toBeGreaterThan(headingPlacement.h2Left);
    expect(headingPlacement.btnRight).toBeLessThanOrEqual(headingPlacement.rowRight + 1);
    expect(headingPlacement.btnTop).toBeLessThan(headingPlacement.h2Bottom);
    expect(headingPlacement.btnBottom).toBeGreaterThan(headingPlacement.h2Top);

    // The three steps stay on a single row.
    const steps = dj.locator('.dj-steps .dj-step-pill');
    await expect(steps).toHaveCount(3);
    const stepTops = await steps.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(stepTops).size).toBe(1);

    // Vibe actions ("Next: pick sets" + "Make my set now") stay on one row.
    const vibeActions = dj.locator('.dj-step-actions .ds-btn');
    await expect(vibeActions).toHaveCount(2);
    const vibeTops = await vibeActions.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(vibeTops).size).toBe(1);

    // The long AI description lives in a modal opened from the info icon.
    await expect(dj.locator('.dj-ai-panel p').filter({ hasText: /Describe the set/ })).toHaveCount(0);
    await dj.getByRole('button', { name: 'How Plan with AI works' }).click();
    const infoModal = dj.getByRole('dialog', { name: 'How Plan with AI works' });
    await expect(infoModal).toBeVisible();
    await expect(infoModal).toContainText('Only individual songs are used');
    await infoModal.getByRole('button', { name: 'Close info' }).click();
    await expect(infoModal).toBeHidden();

    // While planning: border beam active, short stages only, no verbose diagnostics.
    await dj.getByLabel('Describe your DJ set').fill('party mix');
    await dj.getByRole('button', { name: 'Plan with AI', exact: true }).click();
    await expect(dj.locator('.dj-ai-stages')).toBeVisible();
    await expect(dj.locator('.dj-ai-stage')).toHaveText(['Reading', 'Searching', 'Building']);
    await expect(dj.locator('.dj-ai-beam')).toHaveAttribute('data-active', '');
    await expect(dj.getByText(/Understanding:/)).toHaveCount(0);
    await expect(dj.getByText(/Search tool:/)).toHaveCount(0);

    await expect.poll(() => Boolean(releasePlan)).toBe(true);
    releasePlan?.();
    await expect(dj.locator('.dj-ai-stages')).toHaveCount(0);
    await expect(dj.locator('.dj-ai-result')).toContainText('2 tracks ready');
    await expect(dj.locator('.dj-ai-beam')).not.toHaveAttribute('data-active', '');

    // Refine actions ("Back" + "Make my set") stay on one row too.
    await dj.getByRole('button', { name: 'Next: pick sets' }).click();
    const refineActions = dj.locator('.dj-step-actions .ds-btn');
    await expect(refineActions).toHaveCount(2);
    const refineTops = await refineActions.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(refineTops).size).toBe(1);
    await dj.getByRole('button', { name: 'Back', exact: true }).click();

    // On mobile the Apply plan CTA should span the full AI row (no blank right side).
    const applyPlan = dj.getByRole('button', { name: 'Apply plan' });
    await expect(applyPlan).toBeVisible();
    const widths = await dj.locator('.dj-ai-row').evaluate((row) => {
      const button = row.querySelector('.ds-btn-primary') as HTMLElement;
      const input = row.querySelector('input') as HTMLElement;
      return {
        row: row.getBoundingClientRect().width,
        button: button.getBoundingClientRect().width,
        input: input.getBoundingClientRect().width,
      };
    });
    expect(widths.button).toBeGreaterThanOrEqual(widths.row - 1.5);
    expect(widths.button).toBeGreaterThanOrEqual(widths.input - 1.5);

    // Applying the plan records it in history with title, song count and YouTube IDs.
    await applyPlan.click();
    await expect(dj.locator('.dj-stage-head h1')).toContainText('Planned: party mix');
    const storedHistory = await page.evaluate(() => JSON.parse(localStorage.getItem('vispr-dj-history-v1') ?? '[]'));
    expect(storedHistory[0].kind).toBe('planned');
    expect(storedHistory[0].youtubeIds).toEqual(['KCsWYpWHxdA', 'RcbdKqBESz8']);

    // "Play last set" on step 1 immediately replays the latest planned set.
    await dj.locator('.dj-step-pill').filter({ hasText: 'Pick vibe' }).click();
    await expect(playLast).toBeEnabled();
    await playLast.click();
    await expect(page.locator('.toast')).toHaveText('Playing last set');
    await expect(dj.locator('.dj-now-card-v2')).toBeVisible();
    await expect(dj.locator('.dj-now-title')).toHaveText('O Sajna (New)');
    await expect(dj.locator('.dj-stage-head h1')).toContainText('Planned: party mix');

    const historyButton = dj.getByRole('button', { name: /DJ set history/ });
    await historyButton.click();
    const historyModal = dj.getByRole('dialog', { name: 'DJ set history' });
    await expect(historyModal).toBeVisible();
    const historyItem = historyModal.locator('.dj-history-item');
    await expect(historyItem).toHaveCount(1);
    await expect(historyItem.locator('.dj-history-title')).toHaveText('party mix');
    await expect(historyItem.locator('.dj-history-desc')).toContainText('2 songs');
    await expect(historyItem.locator('.dj-history-desc')).toContainText('AI plan');
    await expect(historyItem.locator('.dj-history-desc')).toContainText('Just now');

    // Opening a history entry restores it and closes the modal.
    await historyItem.click();
    await expect(historyModal).toBeHidden();
    await expect(dj.locator('.dj-stage-head h1')).toContainText('Planned: party mix');

    // Clearing history shows the empty state.
    await historyButton.click();
    await historyModal.getByRole('button', { name: 'Clear history' }).click();
    await expect(historyModal).toContainText('No sets yet.');
    await historyModal.getByRole('button', { name: 'Close history' }).click();
    await expect(historyModal).toBeHidden();

    expect(errors).toEqual([]);
  });
});
