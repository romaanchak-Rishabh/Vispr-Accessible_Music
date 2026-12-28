import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  installNetworkMocks,
  loadDemoLibrary,
  trackPageErrors,
} from './helpers';

const CATALOG_URL = '**/catalog/dj-catalog.v1.json';
const catalogBody = readFileSync(
  resolve(process.cwd(), 'public/catalog/dj-catalog.v1.json'),
  'utf8',
);

test.describe('Vispr DJ catalog loading states', () => {
  test('failed fetch shows error + Retry, local-library planning still works, and Retry recovers', async ({ page }) => {
    const errors = trackPageErrors(page);
    await installNetworkMocks(page);
    let attempts = 0;
    await page.route(CATALOG_URL, (route) => {
      attempts += 1;
      if (attempts === 1) return route.abort();
      return route.fulfill({ status: 200, contentType: 'application/json', body: catalogBody });
    });
    await page.goto('/');
    await loadDemoLibrary(page);

    const sidebar = page.getByRole('complementary', { name: 'Primary navigation' });
    await sidebar.getByRole('button', { name: 'Open DJ to build a set' }).click();
    const dj = page.getByRole('dialog', { name: 'DJ', exact: true });
    await expect(dj).toBeVisible();
    await expect(dj.locator('.dj-vinyl-intro')).toHaveCount(0, { timeout: 15_000 });

    // Plain-language failure with an actionable Retry button (never silent).
    const alert = dj.getByRole('alert');
    await expect(alert).toContainText("We couldn't load the curated sets");
    await expect(alert).toContainText('Your own library still works');
    const retry = alert.getByRole('button', { name: 'Retry' });
    await expect(retry).toBeVisible();

    // Local-library planning remains usable while the catalog is unavailable.
    await dj.getByRole('button', { name: 'Make my set now' }).click();
    await expect(dj.locator('.dj-stage-meta')).toContainText('from your library');
    await expect(dj.getByRole('button', { name: /Start set/ })).toBeEnabled();

    // Retry succeeds and the curated sets become selectable.
    await dj.locator('.dj-step-pill').filter({ hasText: 'Pick vibe' }).click();
    await expect(alert).toBeVisible();
    await retry.click();
    await expect(alert).toHaveCount(0, { timeout: 15_000 });
    await dj.locator('.dj-step-pill').filter({ hasText: 'Pick sets' }).click();
    const setPicker = dj.getByLabel('Choose curated sets');
    await expect(setPicker.locator('.dj-set-pill').first()).toBeVisible({ timeout: 15_000 });
    expect(attempts).toBe(2);
    expect(errors).toEqual([]);
  });

  test('loading then empty catalog shows an explicit non-error empty state', async ({ page }) => {
    const errors = trackPageErrors(page);
    await installNetworkMocks(page);
    await page.route(CATALOG_URL, async (route) => {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 1800));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ schema_version: 1, source: 'test-empty', sets: {} }),
      });
    });
    await page.goto('/');

    const sidebar = page.getByRole('complementary', { name: 'Primary navigation' });
    await sidebar.getByRole('button', { name: 'Open DJ to build a set' }).click();
    const dj = page.getByRole('dialog', { name: 'DJ', exact: true });
    await expect(dj).toBeVisible();

    // The loading state is visible while the catalog request is in flight.
    await expect(dj.locator('[data-catalog-status="loading"]')).toContainText('Loading curated sets');
    await expect(dj.locator('.dj-vinyl-intro')).toHaveCount(0, { timeout: 15_000 });

    // Empty catalog is explicit (not a swallowed error) and keeps the local library path available.
    const emptyNotice = dj.locator('[data-catalog-status="empty"]');
    await expect(emptyNotice).toContainText('No curated sets are available right now', { timeout: 15_000 });
    await expect(dj.getByRole('alert')).toHaveCount(0);
    await expect(dj.getByRole('button', { name: /Load Demo Library/ })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
