import { expect, test } from '@playwright/test';
import {
  installNetworkMocks,
  loadDemoLibrary,
  openSidebarItem,
  trackAudioElements,
  trackPageErrors,
  waitForAudioPlaying,
} from './helpers';

test.describe('Vispr smoke', () => {
  test('boot -> demo library -> real playback -> Now Playing + queue -> local DJ -> settings', async ({ page }) => {
    const errors = trackPageErrors(page);
    await installNetworkMocks(page);
    // Simulate an unavailable curated catalog so this test exercises the local
    // library DJ path (sessions + Start set) rather than the curated-set path.
    await page.route('**/catalog/dj-catalog.v1.json', (route) => route.abort());
    await trackAudioElements(page);

    // ---------------------------------------------------------------- boot
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Listen Now' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Load demo library of 8 generated tracks/i })).toBeVisible();
    await expect(page.getByText(/New here\? Load the demo library/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Choose Files Instead' })).toBeVisible();

    const sidebar = page.getByRole('complementary', { name: 'Primary navigation' });
    await expect(sidebar).toBeVisible();
    for (const label of ['Listen Now', 'Browse', 'Search', 'Settings']) {
      await expect(sidebar.getByRole('button', { name: label, exact: true })).toBeVisible();
    }
    await expect(sidebar.getByRole('button', { name: 'Open DJ to build a set' })).toBeVisible();

    // -------------------------------------------------------- demo library
    await loadDemoLibrary(page);
    await expect(page.locator('.home-hero-v2')).toBeVisible();
    await expect(page.locator('.home-play-card .home-kicker')).toContainText('Play now · 8 tracks');

    // Library lists all 8 seeded tracks.
    await openSidebarItem(page, 'Songs');
    await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
    const rows = page.locator('.library-page .group .row button.row');
    await expect(rows).toHaveCount(8);
    await expect(page.locator('.library-page')).toContainText('Neon Monsoon');
    await expect(page.locator('.library-page')).toContainText('First Light');

    // -------------------------------------------------------------- play
    await page.locator('.library-page .row', { hasText: 'Neon Monsoon' }).locator('button.row').first().click();
    const playerBar = page.locator('.desktop-playerbar');
    await expect(playerBar).toBeVisible();
    await expect(playerBar.locator('.dp-v2-title')).toHaveText('Neon Monsoon');
    await expect(playerBar.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 15_000 });
    await expect(playerBar.getByRole('button', { name: 'Open DJ' })).toHaveCount(0);
    await waitForAudioPlaying(page);
    await expect(playerBar.locator('[role="alert"]')).toHaveCount(0);

    // ------------------------------------------------------- Now Playing
    await playerBar.locator('.dp-v2-track').click();
    const nowPlaying = page.getByRole('dialog', { name: /Now Playing: Neon Monsoon/ });
    await expect(nowPlaying).toBeVisible();
    await expect(nowPlaying.getByRole('heading', { name: 'Neon Monsoon' })).toBeVisible();
    await expect(nowPlaying.locator('.np-v2-artist')).toContainText('Mira Vale');
    await expect(nowPlaying.getByText('Now Playing', { exact: true })).toBeVisible();
    await expect(nowPlaying.getByRole('button', { name: 'Open DJ' })).toHaveCount(0);

    // Volume slider drives the real audio elements (muted + volume 0 at minimum).
    const volumeSlider = nowPlaying.locator('.np-v2-volume-slider');
    const activeAudioState = () =>
      page.evaluate(() => {
        const els = (window.__visprAudio ?? []).filter((a) => Boolean(a.src) && !a.src.startsWith('data:audio/wav'));
        return { count: els.length, muted: els.every((a) => a.muted), volume: els.map((a) => a.volume) };
      });
    await volumeSlider.focus();
    await volumeSlider.press('Home');
    await expect.poll(activeAudioState).toMatchObject({ count: 1, muted: true, volume: [0] });
    await volumeSlider.press('End');
    await expect.poll(activeAudioState).toMatchObject({ count: 1, muted: false, volume: [1] });

    await nowPlaying.getByRole('button', { name: 'Close Now Playing' }).click();
    await expect(nowPlaying).toBeHidden();

    // ------------------------------------------------------------- queue
    await playerBar.getByRole('button', { name: 'Open queue' }).click();
    const queue = page.getByRole('dialog', { name: 'Play queue' });
    await expect(queue).toBeVisible();
    await expect(queue.locator('.q-sheet-sub')).toContainText('8 tracks');
    await expect(queue.getByText('Up next', { exact: true })).toBeVisible();
    await expect(queue.getByText('Neon Monsoon').first()).toBeVisible();
    await queue.getByRole('button', { name: 'Done' }).click();
    await expect(queue).toBeHidden();

    // ---------------------------------------------------------------- DJ
    await sidebar.getByRole('button', { name: 'Open DJ to build a set' }).click();
    const dj = page.getByRole('dialog', { name: 'DJ', exact: true });
    await expect(dj).toBeVisible();
    await expect(dj).not.toContainText(/AI\s*DJ/i);
    // Optional planner may say 'Plan with AI' (explicit LLM step), but must not brand the DJ engine as AI DJ.
    // The vinyl intro overlay clears after ~1.2s; the set builder uses the local
    // library because the curated catalog request is aborted above.
    await expect(dj.locator('.dj-vinyl-intro')).toHaveCount(0, { timeout: 15_000 });
    // Catalog failure is explained with a retry affordance instead of failing silently.
    const catalogAlert = dj.getByRole('alert');
    await expect(catalogAlert).toContainText("We couldn't load the curated sets");
    await expect(catalogAlert.getByRole('button', { name: 'Retry' })).toBeVisible();
    await dj.getByRole('button', { name: 'Make my set now' }).click();
    const startSet = dj.getByRole('button', { name: /Start set/ });
    await expect(startSet).toBeEnabled();
    await expect(dj.locator('.dj-stage-meta')).toContainText('from your library');
    const djTracks = dj.locator('.dj-track-list .dj-track-main');
    expect(await djTracks.count()).toBeGreaterThan(0);

    await startSet.click();
    const djDock = dj.locator('.dj-player-dock');
    await expect(djDock.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 15_000 });

    // Local-library sets are replayable from step 1 with "Play last set".
    await dj.locator('.dj-step-pill').filter({ hasText: 'Pick vibe' }).click();
    const playLast = dj.getByRole('button', { name: 'Play last set' });
    await expect(playLast).toBeEnabled();
    await playLast.click();
    await expect(page.locator('.toast')).toHaveText('Playing last set');
    await expect(dj.locator('.dj-stage-meta')).toContainText('from your library');
    await expect(djDock.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 15_000 });
    await waitForAudioPlaying(page);
    await dj.getByRole('button', { name: 'Exit DJ and return to your music' }).click();
    await expect(dj).toBeHidden();

    // ----------------------------------------------------------- settings
    await openSidebarItem(page, 'Settings');
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(page.getByText('Privacy', { exact: true })).toBeVisible();
    await expect(page.getByText('Anonymous analytics & daily digest', { exact: true })).toBeVisible();
    await expect(page.getByText(/Install ID: [0-9a-f]{8}…/)).toBeVisible();
    const analyticsSwitch = page.getByRole('switch', { name: 'Anonymous analytics & daily digest' });
    await expect(analyticsSwitch).toHaveAttribute('aria-checked', 'true');
    const analyticsRow = page.locator('.group').filter({ hasText: 'Anonymous analytics & daily digest' });
    await expect(analyticsRow.getByRole('status')).toContainText('Enabled — service configured');
    const about = page.locator('.group').filter({ hasText: 'Version' });
    await expect(about).toBeVisible();
    await expect(about).toContainText('1.2.2');
    await expect(page.locator('body')).not.toContainText('AI DJ');

    expect(errors).toEqual([]);
  });
});
