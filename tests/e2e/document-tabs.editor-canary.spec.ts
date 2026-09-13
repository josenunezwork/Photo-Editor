import { expect, test } from '@playwright/test';

import { collectBrowserErrors, openFreshEditor } from './helpers';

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
