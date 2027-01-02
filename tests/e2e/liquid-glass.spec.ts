import { expect, test, type Page } from '@playwright/test';
import { installNetworkMocks, loadDemoLibrary, trackPageErrors } from './helpers';

const mobileViewport = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
} as const;

async function expectRefracting(page: Page, selector: string): Promise<void> {
  const glass = page.locator(selector);
  await expect(glass).toBeVisible();
  await expect(glass).toHaveAttribute('data-lg-mode', 'pending');
  await expect(glass).toHaveAttribute('data-refract', 'true');
  const filter = await glass.evaluate((el) => getComputedStyle(el).backdropFilter);
  expect(filter).toContain('url(');
}

test('desktop: sidebar selection and player bar use liquid glass surfaces', async ({ page }) => {
  const errors = trackPageErrors(page);
  await installNetworkMocks(page);
  await page.goto('/');
  await loadDemoLibrary(page);

  const sidebar = page.getByRole('complementary', { name: 'Primary navigation' });
  await expectRefracting(page, '.sidebar-item.active .sidebar-active-glass');

  await sidebar.getByRole('button', { name: 'Browse', exact: true }).click();
  await expect(sidebar.getByRole('button', { name: 'Browse', exact: true })).toHaveAttribute('aria-current', 'page');
  await expectRefracting(page, '.sidebar-item.active .sidebar-active-glass');

  await sidebar.getByRole('button', { name: 'Listen Now', exact: true }).click();
  await page.locator('.home-play-primary').click();
  await expect(page.getByRole('dialog', { name: /Now Playing:/ })).toBeVisible();
  await page.getByRole('button', { name: 'Close Now Playing' }).click();
  await expect(page.locator('.desktop-playerbar')).toBeVisible();
  await expectRefracting(page, '.desktop-playerbar .playerbar-glass');
  await expect(page.locator('.desktop-playerbar .dp-v2-play')).toBeVisible();

  expect(errors).toEqual([]);
});

test.describe('mobile liquid glass chrome', () => {
  test.use(mobileViewport);

  test('tab switching slides the glass lens and keeps accessible tab state', async ({ page }) => {
    const errors = trackPageErrors(page);
    await installNetworkMocks(page);
    await page.goto('/');
    await loadDemoLibrary(page);

    const nav = page.locator('nav.tabbar');
    const tabs = nav.locator('.tab-item');
    await expect(tabs).toHaveCount(5);
    await expectRefracting(page, '.tabbar .tabbar-glass');
    await expectRefracting(page, '.tabbar .tab-lens');

    // Touch targets stay comfortably above the 44px minimum on a phone.
    const targets = await tabs.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { width: r.width, height: r.height };
      })
    );
    for (const target of targets) {
      expect(target.width).toBeGreaterThanOrEqual(44);
      expect(target.height).toBeGreaterThanOrEqual(44);
    }

    const steps = [
      { label: 'Browse', index: '1' },
      { label: 'Library', index: '2' },
      { label: 'Search', index: '3' },
      { label: 'Settings', index: '4' },
      { label: 'Listen Now', index: '0' },
    ];

    for (const step of steps) {
      const button = nav.getByRole('button', { name: step.label, exact: true });
      await button.click();
      await expect(button).toHaveAttribute('aria-current', 'page');
      await expect(nav.locator('.tab-item.active')).toHaveCount(1);
      await expect(nav.locator('.tab-item.active')).toHaveText(step.label);
      await expect(nav.locator('.tab-item[aria-current="page"]')).toHaveCount(1);
      const index = await nav.evaluate((el) => getComputedStyle(el).getPropertyValue('--tab-index').trim());
      expect(index).toBe(step.index);
    }

    // Lens settles on the active tab (index 1 = one slot to the right).
    await nav.getByRole('button', { name: 'Browse', exact: true }).click();

    // Switching tabs kicks off the directional stretch/jiggle wobble.
    const wobbleKeys = await nav.locator('.tab-lens').evaluate((el) =>
      el
        .getAnimations()
        .filter((animation) => animation.id === 'tab-lens-jiggle')
        .flatMap((animation) =>
          ((animation.effect as KeyframeEffect | null)?.getKeyframes() ?? []).map(
            (frame) => (frame as unknown as { scale?: string }).scale ?? '',
          ),
        ),
    );
    expect(wobbleKeys.some((scale) => scale.includes('1.17'))).toBe(true);
    expect(wobbleKeys.some((scale) => scale.includes('0.955'))).toBe(true);

    await expect
      .poll(() =>
        nav.locator('.tab-lens').evaluate((el) => {
          const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
          return Math.round(m.e);
        })
      )
      .toBeGreaterThan(40);
    await expect(nav.locator('.tab-item.active')).toHaveText('Browse');

    expect(errors).toEqual([]);
  });

  test('dragging across the tab bar moves the lens, stretches it, previews the target and snaps on release', async ({ page }) => {
    const errors = trackPageErrors(page);
    await installNetworkMocks(page);
    await page.goto('/');
    await loadDemoLibrary(page);

    const nav = page.locator('nav.tabbar');
    const tabs = nav.locator('.tab-item');
    const startBox = await tabs.nth(0).boundingBox();
    const endBox = await tabs.nth(2).boundingBox();
    if (!startBox || !endBox) throw new Error('missing tab geometry');

    const y = startBox.y + startBox.height / 2;
    const startX = startBox.x + startBox.width / 2;
    const endX = endBox.x + endBox.width / 2;
    await page.mouse.move(startX, y);
    await page.mouse.down();

    let peakScaleX = 0;
    let minScaleY = 1;
    let midTranslate = 0;
    for (let i = 1; i <= 16; i++) {
      await page.mouse.move(startX + ((endX - startX) * i) / 16, y);
      await page.waitForTimeout(16);
      const lens = await nav.locator('.tab-lens').evaluate((el) => {
        const m = new DOMMatrixReadOnly(getComputedStyle(el).transform === 'none' ? undefined : getComputedStyle(el).transform);
        return { a: m.a, d: m.d, e: m.e };
      });
      peakScaleX = Math.max(peakScaleX, lens.a);
      minScaleY = Math.min(minScaleY, lens.d);
      midTranslate = Math.max(midTranslate, lens.e);
      if (i === 12) {
        await expect(nav).toHaveClass(/is-dragging/);
        await expect(nav.locator('.tab-item.is-preview')).toHaveText('Library');
        // The route only changes on release; the lens previews the target under the finger.
        await expect(nav.locator('.tab-item[aria-current="page"]')).toHaveText('Listen Now');
        await expect(nav.locator('.tab-item.active')).toHaveCount(0);
      }
    }

    // Motion stretches the lens along the drag axis and squashes it on the other.
    expect(peakScaleX).toBeGreaterThan(1.015);
    expect(minScaleY).toBeLessThan(0.995);
    expect(midTranslate).toBeGreaterThan(60);

    // Pause before release like a real finger settling on a tab (no flick carry).
    await page.waitForTimeout(130);
    await page.mouse.up();

    await expect(nav.locator('.tab-item[aria-current="page"]')).toHaveText('Library');
    await expect(nav.locator('.tab-item.active')).toHaveText('Library');
    await expect(nav).not.toHaveClass(/is-dragging/);
    await expect
      .poll(() =>
        nav.locator('.tab-lens').evaluate((el) => {
          const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
          return Math.round(m.e);
        })
      )
      .toBeGreaterThan(140);
    await expect(nav).not.toHaveClass(/is-snapping/);

    // A plain tap still switches tabs after a drag.
    await nav.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(nav.getByRole('button', { name: 'Search', exact: true })).toHaveAttribute('aria-current', 'page');
    expect(errors).toEqual([]);
  });

  test('touch-dragging the tab bar switches tabs and honors quick flicks', async ({ page }) => {
    const errors = trackPageErrors(page);
    await installNetworkMocks(page);
    await page.goto('/');
    await loadDemoLibrary(page);

    const nav = page.locator('nav.tabbar');
    const tabs = nav.locator('.tab-item');
    const first = await tabs.nth(0).boundingBox();
    const second = await tabs.nth(1).boundingBox();
    if (!first || !second) throw new Error('missing tab geometry');

    const client = await page.context().newCDPSession(page);
    // Simulate iOS Safari dropping/cancelling the pointer stream for touches:
    // the drag must still work purely through native touch listeners.
    await page.evaluate(() => {
      for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
        window.addEventListener(
          type,
          (event) => {
            if ((event as PointerEvent).pointerType === 'touch') event.stopImmediatePropagation();
          },
          true,
        );
      }
    });
    const y = first.y + first.height / 2;
    const startX = first.x + first.width / 2;
    const endX = second.x + second.width * 0.85;

    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: startX, y }],
    });
    let touchScaleX = 0;
    for (let i = 1; i <= 8; i++) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: startX + ((endX - startX) * i) / 8, y }],
      });
      await page.waitForTimeout(16);
      const lens = await nav.locator('.tab-lens').evaluate((el) => {
        const m = new DOMMatrixReadOnly(getComputedStyle(el).transform === 'none' ? undefined : getComputedStyle(el).transform);
        return { a: m.a };
      });
      touchScaleX = Math.max(touchScaleX, lens.a);
      if (i === 5) {
        await expect(nav).toHaveClass(/is-dragging/);
        await expect(nav.locator('.tab-item.is-preview')).toHaveText('Browse');
        await expect(nav.locator('.tab-item[aria-current="page"]')).toHaveText('Listen Now');
      }
    }
    expect(touchScaleX).toBeGreaterThan(1.005);
    await page.waitForTimeout(130);
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    await expect(nav.getByRole('button', { name: 'Browse', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(nav.locator('.tab-item.active')).toHaveText('Browse');

    // Quick flick from Browse into the next slot (Library) commits on release.
    const from = await tabs.nth(1).boundingBox();
    if (!from) throw new Error('missing tab geometry');
    const flickStart = from.x + from.width / 2;
    const flickEnd = from.x + from.width * 1.2;
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: flickStart, y }] });
    for (let i = 1; i <= 4; i++) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: flickStart + ((flickEnd - flickStart) * i) / 4, y }],
      });
      await page.waitForTimeout(12);
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(nav.locator('.tab-item[aria-current="page"]')).toHaveText('Library');
    await expect(nav.locator('.tab-item.active')).toHaveText('Library');

    // Plain touch taps still switch tabs after drag gestures.
    const settingsBox = await tabs.nth(4).boundingBox();
    if (!settingsBox) throw new Error('missing tab geometry');
    await page.touchscreen.tap(settingsBox.x + settingsBox.width / 2, settingsBox.y + settingsBox.height / 2);
    await expect(nav.locator('.tab-item[aria-current="page"]')).toHaveText('Settings');
    await expect(nav.locator('.tab-item.active')).toHaveText('Settings');

    expect(errors).toEqual([]);
  });

  test('scrolling under the navbar fades in the refractive glass edge', async ({ page }) => {
    const errors = trackPageErrors(page);
    await installNetworkMocks(page);
    await page.goto('/');
    await loadDemoLibrary(page);

    const nav = page.locator('nav.tabbar');
    await nav.getByRole('button', { name: 'Browse', exact: true }).click();

    const navbar = page.locator('.navbar');
    const glass = navbar.locator('.navbar-glass');
    await expect(navbar).not.toHaveClass(/is-scrolled/);
    await expect(glass).toHaveCSS('opacity', '0');

    await page.locator('.content-scroll').evaluate((el) => {
      el.scrollTop = 420;
    });
    await expect(navbar).toHaveClass(/is-scrolled/);
    await expect(glass).toHaveCSS('opacity', '1');
    await expectRefracting(page, '.navbar .navbar-glass');

    expect(errors).toEqual([]);
  });

  test('mini player floats in glass between the tab bar and visible YouTube host', async ({ page }) => {
    const errors = trackPageErrors(page);
    await installNetworkMocks(page);
    await page.goto('/');
    await loadDemoLibrary(page);

    await page.locator('.home-play-primary').click();
    const nowPlaying = page.getByRole('dialog', { name: /Now Playing:/ });
    await expect(nowPlaying).toBeVisible();
    await page.getByRole('button', { name: 'Close Now Playing' }).click();
    await expect(nowPlaying).toBeHidden();

    const mini = page.locator('.mini-player');
    await expect(mini).toBeVisible();
    await expectRefracting(page, '.mini-player .mp-v2-glass');
    await expect(mini.locator('.mp-v2-play')).toBeVisible();
    await expect(mini.locator('.mp-v2-controls').getByRole('button')).toHaveCount(3);

    // Official YouTube embed remains a visible, persistent host on screen.
    const host = page.locator('[data-testid="youtube-host"]');
    await expect(host).toBeVisible();

    const layout = await page.evaluate(() => {
      const box = (selector: string) => {
        const el = document.querySelector(selector);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      };
      return {
        mini: box('.mini-player'),
        tabs: box('.tabbar'),
        host: box('[data-testid="youtube-host"]'),
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        documentWidth: document.documentElement.scrollWidth,
      };
    });

    expect(layout.mini).not.toBeNull();
    expect(layout.tabs).not.toBeNull();
    expect(layout.host).not.toBeNull();
    if (!layout.mini || !layout.tabs || !layout.host) throw new Error('missing chrome');

    // Floating mini player sits directly on the docked tab bar, which is flush
    // with the bottom edge of the viewport (no empty strip underneath), and
    // the PiP host stays above the mini player.
    expect(Math.abs(layout.tabs.bottom - layout.viewportHeight)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(layout.tabs.top - layout.mini.bottom)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(layout.tabs.left)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(layout.tabs.right - layout.viewportWidth)).toBeLessThanOrEqual(0.5);
    expect(layout.mini.top).toBeGreaterThanOrEqual(layout.host.bottom);
    expect(layout.mini.bottom).toBeLessThanOrEqual(layout.viewportHeight);
    expect(layout.mini.left).toBeGreaterThanOrEqual(0);
    expect(layout.mini.right).toBeLessThanOrEqual(layout.viewportWidth);
    expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth);

    expect(errors).toEqual([]);
  });
});

test.describe('liquid glass accessibility preferences', () => {
  test.use(mobileViewport);

  test('reduced motion disables tab lens and icon motion', async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await installNetworkMocks(page);
    await page.goto('/');
    await loadDemoLibrary(page);

    const motion = await page.evaluate(() => {
      const lens = document.querySelector('.tab-lens');
      const item = document.querySelector('.tab-item.active');
      const icon = document.querySelector('.tab-item.active .tab-icon-wrap');
      return {
        lensDuration: lens ? getComputedStyle(lens).transitionDuration : null,
        iconAnimation: icon ? getComputedStyle(icon).animationName : null,
        activeClass: item?.className ?? null,
      };
    });
    expect(motion.activeClass).toContain('active');
    expect(motion.lensDuration).toBe('0s');
    expect(motion.iconAnimation).toBe('none');

    expect(errors).toEqual([]);
  });

  test('reduced transparency uses opaque glass with no backdrop filter', async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.addInitScript(() => {
      const native = window.matchMedia.bind(window);
      window.matchMedia = ((query: string) => {
        if (query.includes('prefers-reduced-transparency')) {
          return {
            matches: true,
            media: query,
            onchange: null,
            addEventListener() {},
            removeEventListener() {},
            addListener() {},
            removeListener() {},
            dispatchEvent() {
              return false;
            },
          } as MediaQueryList;
        }
        return native(query);
      }) as typeof window.matchMedia;
    });
    await installNetworkMocks(page);
    await page.goto('/');
    await loadDemoLibrary(page);

    const glasses = page.locator('.tabbar [data-lg-mode]');
    await expect(glasses).toHaveCount(2);
    for (let i = 0; i < 2; i++) {
      const glass = glasses.nth(i);
      await expect(glass).toHaveAttribute('data-lg-mode', 'opaque');
      await expect(glass).toHaveCSS('backdrop-filter', 'none');
      const background = await glass.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(background).not.toBe('rgba(0, 0, 0, 0)');
    }

    expect(errors).toEqual([]);
  });

  test('browsers without SVG backdrop filters fall back to frosted glass', async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.addInitScript(() => {
      const nativeSupports = CSS.supports.bind(CSS);
      CSS.supports = ((property: string, value?: string) => {
        if (String(property).includes('backdrop-filter')) return false;
        return value === undefined ? nativeSupports(property) : nativeSupports(property, value);
      }) as typeof CSS.supports;
    });
    await installNetworkMocks(page);
    await page.goto('/');
    await loadDemoLibrary(page);

    const glasses = page.locator('.tabbar [data-lg-mode]');
    await expect(glasses).toHaveCount(2);
    for (let i = 0; i < 2; i++) {
      const glass = glasses.nth(i);
      await expect(glass).toHaveAttribute('data-lg-mode', 'simple');
      await expect(glass.locator('.lg-fallback')).toHaveCount(1);
      // Safari cannot run SVG filters inside backdrop-filter, so the
      // displacement runs on a full-bleed spectral rim inside the glass.
      await expect(glass.locator('.lg-fallback-refract svg')).toHaveCount(1);
      const refract = await glass.locator('.lg-fallback-refract').evaluate((el) => {
        const svg = el.querySelector('svg');
        return {
          displaced: svg?.querySelectorAll('feDisplacementMap').length ?? 0,
          maps: svg?.querySelectorAll('feImage').length ?? 0,
          source: svg?.querySelector('feDisplacementMap')?.getAttribute('in') ?? '',
        };
      });
      expect(refract.displaced).toBeGreaterThanOrEqual(3);
      expect(refract.maps).toBeGreaterThanOrEqual(1);
      expect(refract.source).toBe('SourceGraphic');

      const style = await glass.evaluate((el) => {
        const cs = getComputedStyle(el);
        const bg = cs.backgroundColor;
        const match = bg.match(/rgba?\(([^)]+)\)/);
        const parts = match ? match[1].split(/[\s,/]+/).filter(Boolean) : [];
        const alpha = parts.length >= 4 ? parseFloat(parts[3]) : 1;
        const rootRect = el.getBoundingClientRect();
        const box = (selector: string) => {
          const node = el.querySelector<HTMLElement>(selector);
          if (!node) return null;
          const r = node.getBoundingClientRect();
          return { w: r.width, h: r.height, dx: Math.abs(r.left - rootRect.left), dy: Math.abs(r.top - rootRect.top) };
        };
        const layers = Array.from(el.querySelectorAll<HTMLElement>('.lg-fallback, .lg-fallback > span'));
        return {
          background: bg,
          alpha,
          // One plain full-bleed frost on the root; Safari reliably paints it.
          backdrop: cs.backdropFilter,
          overflow: cs.overflow,
          fallback: box('.lg-fallback'),
          refract: box('.lg-fallback-refract'),
          rootSize: { w: rootRect.width, h: rootRect.height },
          extraBackdrops: layers.filter((node) => getComputedStyle(node).backdropFilter !== 'none').length,
        };
      });
      expect(style.background).not.toBe('rgba(0, 0, 0, 0)');
      // Transparent tint lets the backdrop actually diffuse through the glass.
      expect(style.alpha).toBeLessThan(0.35);
      expect(style.backdrop).toContain('blur(14px)');
      expect(style.backdrop).toContain('saturate(1.75)');
      expect(style.backdrop).not.toContain('url(');
      // Radius/overflow are kept off the filtered root so Safari cannot clip
      // the blur into an inset rectangle with dead space at the edges.
      expect(style.overflow).toBe('visible');
      expect(style.extraBackdrops).toBe(0);
      // Fallback layers cover the whole glass edge to edge (no inset bands).
      expect(style.fallback).not.toBeNull();
      expect(style.refract).not.toBeNull();
      if (!style.fallback || !style.refract) throw new Error('missing fallback layers');
      expect(style.fallback.dx).toBeLessThanOrEqual(0.5);
      expect(style.fallback.dy).toBeLessThanOrEqual(0.5);
      expect(Math.abs(style.fallback.w - style.rootSize.w)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(style.fallback.h - style.rootSize.h)).toBeLessThanOrEqual(0.5);
      expect(style.refract.dx).toBeLessThanOrEqual(0.5);
      expect(style.refract.dy).toBeLessThanOrEqual(0.5);
      expect(Math.abs(style.refract.w - style.rootSize.w)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(style.refract.h - style.rootSize.h)).toBeLessThanOrEqual(0.5);
    }

    expect(errors).toEqual([]);
  });

  test('iPhone Safari falls back to frosted glass with a displaced spectral rim', async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', {
        get: () =>
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      });
      Object.defineProperty(navigator, 'vendor', { get: () => 'Apple Computer, Inc.' });
    });
    await installNetworkMocks(page);
    await page.goto('/');
    await loadDemoLibrary(page);

    const lens = page.locator('.tabbar .tab-lens');
    await expect(lens).toHaveAttribute('data-lg-mode', 'simple');
    await expect(lens).toHaveAttribute('data-refract', 'false');
    await expect(lens.locator('.lg-fallback')).toHaveCount(1);
    await expect(lens.locator('.lg-fallback-refract svg')).toHaveCount(1);
    await expect(lens.locator('.lg-fallback-rim')).toHaveCount(1);
    const layers = await lens.evaluate((el) => {
      const cs = getComputedStyle(el);
      const rootRect = el.getBoundingClientRect();
      const fallback = el.querySelector<HTMLElement>('.lg-fallback');
      const refract = el.querySelector<HTMLElement>('.lg-fallback-refract');
      const covers = (node: HTMLElement | null) => {
        if (!node) return false;
        const r = node.getBoundingClientRect();
        return (
          Math.abs(r.left - rootRect.left) <= 0.5 &&
          Math.abs(r.right - rootRect.right) <= 0.5 &&
          Math.abs(r.top - rootRect.top) <= 0.5 &&
          Math.abs(r.bottom - rootRect.bottom) <= 0.5
        );
      };
      return {
        root: cs.backdropFilter,
        overflow: cs.overflow,
        fallbackCovers: covers(fallback),
        refractCovers: covers(refract),
        displaced: el.querySelectorAll('.lg-fallback-refract feDisplacementMap').length,
        refractOpacity: refract ? parseFloat(getComputedStyle(refract).opacity) : 0,
      };
    });
    expect(layers.root).not.toContain('url(');
    expect(layers.root).toContain('blur(14px)');
    expect(layers.root).toContain('saturate(1.75)');
    expect(layers.overflow).toBe('visible');
    expect(layers.fallbackCovers).toBe(true);
    expect(layers.refractCovers).toBe(true);
    expect(layers.displaced).toBeGreaterThanOrEqual(3);
    expect(layers.refractOpacity).toBeGreaterThan(0.3);

    expect(errors).toEqual([]);
  });

  test('installed PWA fills the physical viewport and blends the home-indicator strip', async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await installNetworkMocks(page);
    await page.goto('/');
    await loadDemoLibrary(page);

    const contract = await page.evaluate(() => {
      const blocks: string[] = [];
      const rulesText: string[] = [];
      const walk = (rules: CSSRuleList) => {
        for (const rule of Array.from(rules)) {
          rulesText.push(rule.cssText);
          if (rule instanceof CSSMediaRule) {
            if (/display-mode:\s*(standalone|fullscreen)/.test(rule.conditionText)) {
              blocks.push(rule.cssText);
            }
            walk(rule.cssRules);
          }
        }
      };
      for (const sheet of Array.from(document.styleSheets)) {
        let rules: CSSRuleList;
        try {
          rules = sheet.cssRules;
        } catch {
          continue;
        }
        walk(rules);
      }
      const html = getComputedStyle(document.documentElement);
      const body = getComputedStyle(document.body);
      const tabbar = document.querySelector<HTMLElement>('.tabbar');
      const tabbarRect = tabbar?.getBoundingClientRect();
      const lens = document.querySelector<HTMLElement>('.tab-lens');
      return {
        media: blocks.join('\n'),
        css: rulesText.join('\n'),
        htmlBg: html.backgroundColor,
        bodyBg: body.backgroundColor,
        chromeBottom: html.getPropertyValue('--chrome-bottom-bg').trim(),
        tabbar: tabbarRect
          ? { left: tabbarRect.left, right: tabbarRect.right, bottom: tabbarRect.bottom }
          : null,
        lensBackdrop: lens ? getComputedStyle(lens).backdropFilter : '',
      };
    });
    // iOS standalone grows to the large viewport (100vh) instead of staying a
    // status bar short with a dead strip under the docked tab bar.
    expect(contract.media).toContain('100vh');
    expect(contract.media).toContain('.app-mobile');
    expect(contract.css).toContain('safe-area-inset-bottom');
    expect(contract.htmlBg).not.toBe('rgba(0, 0, 0, 0)');
    expect(contract.chromeBottom).not.toBe('');
    expect(contract.htmlBg).toBe(contract.bodyBg);
    expect(contract.tabbar).not.toBeNull();
    expect(contract.tabbar?.left).toBe(0);
    expect(contract.tabbar?.right).toBe(390);
    expect(contract.tabbar?.bottom).toBe(844);

    expect(errors).toEqual([]);
  });
});
