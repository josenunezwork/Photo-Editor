import { expect, test } from '@playwright/test';

import { DOCUMENT_NAVIGATOR_COPY } from '@/ui/layout/documentNavigatorCopy';

import { collectBrowserErrors, openFreshEditor } from './helpers';

for (const viewport of [{ width: 375, height: 812 }, { width: 1024, height: 768 }]) {
  test.describe(`document finder on a ${viewport.width.toString()}px touch screen`, () => {
    test.use({ hasTouch: true, isMobile: viewport.width < 700, viewport });

    test('contains the full touch target and restores focus after touch and keyboard review', async ({ page }) => {
      const browserErrors = collectBrowserErrors(page);
      await openFreshEditor(page);
      await page.evaluate(async () => {
        const api = window.gimpshopAutomation;
        if (!api) throw new Error('Automation bridge unavailable.');
        await api.createBlankDocument({ height: 32, name: 'Touch document', width: 32 });
      });
      await page.getByRole('button', { name: 'Continue editing Touch document (unsaved changes)' }).click();
      const finder = page.getByRole('button', { name: DOCUMENT_NAVIGATOR_COPY.open, exact: true });
      await expect.poll(() => finder.evaluate((button) => {
        const target = button.getBoundingClientRect();
        const strip = button.closest('nav')?.getBoundingClientRect();
        return {
          fullTouchTarget: target.width >= 44 && target.height >= 44,
          contained: Boolean(strip && target.left >= strip.left && target.right <= strip.right
            && target.top >= strip.top && target.bottom <= strip.bottom),
        };
      })).toEqual({ fullTouchTarget: true, contained: true });

      const dialog = page.getByRole('dialog', { name: DOCUMENT_NAVIGATOR_COPY.title, exact: true });
      await finder.tap();
      await expect(dialog.getByLabel(DOCUMENT_NAVIGATOR_COPY.search, { exact: true })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(finder).toBeFocused();
      await finder.press('Enter');
      await expect(dialog.getByLabel(DOCUMENT_NAVIGATOR_COPY.search, { exact: true })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(finder).toBeFocused();
      browserErrors.assertClean();
    });
  });
}

test('document tabs keep overflow navigation and the active keyboard tab reachable on narrow screens', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.evaluate(async () => {
    const api = window.gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.createBlankDocument({ height: 32, name: 'First narrow document', width: 32 });
  });
  await page.getByRole('button', { name: 'Continue editing First narrow document (unsaved changes)' }).click();

  for (let index = 2; index <= 4; index += 1) {
    await page.getByRole('button', { name: 'Create a new blank document tab' }).click();
  }

  const tabList = page.getByRole('tablist', { name: 'Open document tabs' });
  const tabs = tabList.getByRole('tab');
  await expect(tabs).toHaveCount(4);

  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await expect.poll(() => tabList.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
    const beforeScroll = await tabList.evaluate((node) => node.scrollLeft);
    const next = page.getByRole('button', { name: 'Show more document tabs' });

    if (await next.isVisible()) {
      await next.press('Enter');
      await expect.poll(() => tabList.evaluate((node, previous) => node.scrollLeft > previous, beforeScroll)).toBe(true);
    } else {
      await page.getByRole('button', { name: 'Show previous document tabs' }).press('Enter');
      await expect.poll(() => tabList.evaluate((node, previous) => node.scrollLeft < previous, beforeScroll)).toBe(true);
    }
    await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
  }

  browserErrors.assertClean();
});
