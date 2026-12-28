import { expect, test } from '@playwright/test';
import { installNetworkMocks, trackPageErrors } from './helpers';

test.describe('Vispr startup', () => {
  test('first launch shows a usable demo entry point (never a blank page)', async ({ page }) => {
    const errors = trackPageErrors(page);
    await installNetworkMocks(page);

    await page.goto('/');

    const demoButton = page.getByRole('button', { name: /Load demo library of 8 generated tracks/i });
    const recovery = page.getByRole('alert');
    // Either first-run onboarding is usable, or a clear recoverable screen is shown.
    await expect(demoButton.or(recovery)).toBeVisible();

    await expect(page.getByRole('heading', { name: 'Listen Now' })).toBeVisible();
    await expect(demoButton).toBeVisible();
    await expect(page.getByText(/New here\? Load the demo library/)).toBeVisible();

    // The demo entry point actually works from a clean profile.
    await demoButton.click();
    await expect(page.locator('.home-hero-v2')).toBeVisible({ timeout: 60_000 });
    expect(errors).toEqual([]);
  });

  test('storage failure still falls back to the demo entry point', async ({ page }) => {
    await installNetworkMocks(page);
    await page.addInitScript(() => {
      // Simulate private mode / blocked IndexedDB.
      IDBFactory.prototype.open = function open() {
        throw new Error('IndexedDB blocked');
      };
    });

    await page.goto('/');

    const demoButton = page.getByRole('button', { name: /Load demo library of 8 generated tracks/i });
    await expect(demoButton.or(page.getByRole('alert'))).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Listen Now' })).toBeVisible();
  });

  test('shows actionable recovery instead of a blank page when startup crashes', async ({ page }) => {
    await installNetworkMocks(page);
    await page.addInitScript(() => {
      // Force a synchronous failure during the first React render.
      window.matchMedia = () => {
        throw new Error('simulated startup failure');
      };
    });

    await page.goto('/');

    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Vispr couldn't start");
    await expect(alert.getByRole('button', { name: 'Reload Vispr' })).toBeVisible();
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect((await page.locator('#root').innerText()).trim().length).toBeGreaterThan(20);
  });
});
