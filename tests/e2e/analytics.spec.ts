import { expect, test } from '@playwright/test';
import {
  ingestedEvents,
  installNetworkMocks,
  loadDemoLibrary,
  openSidebarItem,
  todayKey,
  trackAudioElements,
  trackPageErrors,
  waitForAudioPlaying,
} from './helpers';

test.describe('Vispr analytics', () => {
  test('captures usage, keeps a local ledger, and respects opt-out/opt-in', async ({ page }) => {
    const errors = trackPageErrors(page);
    const network = await installNetworkMocks(page);
    await trackAudioElements(page);

    await page.goto('/');
    await loadDemoLibrary(page);

    // The app queues app_open on startup and flushes after the debounce.
    await expect.poll(() => ingestedEvents(network).map((e) => e.event), { timeout: 20_000 }).toContain('app_open');
    const appOpen = ingestedEvents(network).find((e) => e.event === 'app_open');
    expect(appOpen?.properties.is_first_open).toBe(true);
    expect(appOpen?.properties.has_analytics_key).toBe(true);
    expect(typeof appOpen?.properties.distinct_id).toBe('string');
    expect(appOpen?.properties.$lib).toBe('vispr-web');

    // Play a real track so the store emits track_play and the ledger records it.
    await openSidebarItem(page, 'Songs');
    await page.locator('.library-page .row', { hasText: 'Kesariya' }).locator('button.row').first().click();
    await expect(page.locator('.desktop-playerbar .dp-v2-title')).toHaveText('Kesariya');
    await expect(page.locator('.desktop-playerbar').getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-testid=\"youtube-host\"]')).toBeVisible({ timeout: 25000 });
    await expect(page.locator('[data-testid=\"yt-fake-player\"]').first()).toBeVisible({ timeout: 25000 });

    // Force a flush so the queued track_play reaches the mocked ingest endpoint.
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await expect.poll(() => ingestedEvents(network).map((e) => e.event), { timeout: 20_000 }).toContain('track_play');
    const trackPlay = ingestedEvents(network).find((e) => e.event === 'track_play');
    expect(trackPlay?.properties.track_id).toBe('demo-kesariya');
    expect(trackPlay?.properties.title).toBe('Kesariya');
    expect(trackPlay?.properties.context_type).toBe('collection');

    // Local per-day ledger is written on-device (used by the daily Telegram digest).
    const ledger = await page.evaluate(() => JSON.parse(localStorage.getItem('vispr-analytics-daily-v1') || '{}'));
    const day = ledger[todayKey()];
    expect(day).toBeTruthy();
    expect(day.plays).toBeGreaterThanOrEqual(1);
    expect(day.tracks['demo-kesariya']).toMatchObject({ title: 'Kesariya', plays: 1 });

    // Opt out in Settings: queued events are dropped and future actions are not sent.
    await openSidebarItem(page, 'Settings');
    const analyticsRow = page.locator('div.group').filter({ hasText: 'Anonymous analytics & daily digest' }).first();
    const toggle = analyticsRow.getByRole('switch', { name: 'Anonymous analytics & daily digest' });
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(analyticsRow.getByRole('status')).toContainText('Enabled — service configured');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(analyticsRow.getByRole('status')).toHaveText('Off');

    const ingestCountAtOptOut = network.ingest.length;
    await page.evaluate(() => localStorage.setItem('__e2e_opt_out__', '1'));
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await page.waitForTimeout(800);

    const queueAfterOptOut = await page.evaluate(() => localStorage.getItem('vispr-analytics-queue-v1'));
    expect(queueAfterOptOut).toBeNull();

    // Further navigation/actions must not recreate a queue or hit ingest.
    await openSidebarItem(page, 'Browse');
    await openSidebarItem(page, 'Settings');
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => localStorage.getItem('vispr-analytics-queue-v1'))).toBeNull();
    expect(network.ingest.length).toBe(ingestCountAtOptOut);

    // Opt-out persists across reload.
    await page.reload();
    await expect(page.getByRole('complementary', { name: 'Primary navigation' })).toBeVisible();
    await openSidebarItem(page, 'Settings');
    const toggleAfterReload = page.locator('div.group').filter({ hasText: 'Anonymous analytics & daily digest' }).getByRole('switch').first();
    await expect(toggleAfterReload).toHaveAttribute('aria-checked', 'false');

    // Opt back in: the app records analytics_opt_in and can flush again.
    const ingestCountBeforeOptIn = network.ingest.length;
    const reloadedRow = page.locator('div.group').filter({ hasText: 'Anonymous analytics & daily digest' }).first();
    await expect(reloadedRow.getByRole('status')).toHaveText('Off');
    await toggleAfterReload.click();
    await expect(toggleAfterReload).toHaveAttribute('aria-checked', 'true');
    await expect(reloadedRow.getByRole('status')).toContainText('Enabled — service configured');
    await expect.poll(() => ingestedEvents(network).map((e) => e.event), { timeout: 20_000 }).toContain('analytics_opt_in');
    expect(network.ingest.length).toBeGreaterThan(ingestCountBeforeOptIn);

    expect(errors.filter((e) => !e.includes('favicon'))).toEqual([]);
  });
});
