import { expect, test } from '@playwright/test';
import {
  installNetworkMocks,
  loadDemoLibrary,
  trackPageErrors,
} from './helpers';

test.describe('Vispr DJ curated catalog', () => {
  test('home DJ banner opens the curated-set DJ view offline', async ({ page }) => {
    const errors = trackPageErrors(page);
    await installNetworkMocks(page);
    await page.goto('/');
    await loadDemoLibrary(page);

    // Home hero banner is restyled in the DJ-mode visual language.
    const banner = page.locator('.home-dj-card');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('DJ Mode');
    await expect(banner).toContainText('Build a set for the moment');
    await expect(banner.locator('.home-dj-cta')).toHaveText(/Open DJ/);
    await expect(banner.locator('.home-dj-disc')).toBeVisible();

    await banner.click();
    const dj = page.getByRole('dialog', { name: 'DJ', exact: true });
    await expect(dj).toBeVisible();
    await expect(dj.locator('.dj-vinyl-intro')).toHaveCount(0, { timeout: 15_000 });

    // The repo-owned catalog is served locally, so "Make my set now" builds a
    // curated set even when every external network request is blocked.
    await dj.getByRole('button', { name: 'Make my set now' }).click();
    await expect(dj.locator('.dj-now-card-v2')).toBeVisible({ timeout: 20_000 });
    await expect(dj.locator('.dj-stage-meta')).toContainText(/tracks.*(hook mode|full songs)/);
    await expect(dj.getByRole('button', { name: 'Shuffle and play' })).toBeVisible();
    await expect(dj.getByRole('button', { name: 'Toggle crossfade' })).toBeVisible();
    await expect(dj.getByRole('button', { name: /Switch to (full songs|hook mode)/ })).toBeVisible();
    await expect(dj.locator('.dj-now-title')).not.toBeEmpty();

    const tracks = dj.locator('.dj-track-list .dj-track-main');
    await expect.poll(() => tracks.count(), { timeout: 15_000 }).toBeGreaterThan(0);

    await dj.getByRole('button', { name: 'Exit DJ and return to your music' }).click();
    await expect(dj).toBeHidden();
    expect(errors).toEqual([]);
  });
});
