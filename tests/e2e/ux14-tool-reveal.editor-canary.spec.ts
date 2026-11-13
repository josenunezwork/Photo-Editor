import { expect, test } from '@playwright/test';

import { clickStartMoreOption, collectBrowserErrors, getStatus, openFreshEditor } from './helpers';

// With a fine pointer the Pro rail's two columns fit every tool at 1280 x 720
// (responsive-canary.spec.ts pins that), so nothing is below the fold to reveal.
// A coarse pointer's 44 px targets keep the last row of each column, Hand
// among them, below it at this size.
test.use({ hasTouch: true, viewport: { height: 720, width: 1280 } });

test('a canvas tool shortcut reveals the selected rail button without taking focus from the canvas', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches), 'this case is the coarse-pointer tier').toBe(true);
  await clickStartMoreOption(page);
  await expect.poll(async () => (await getStatus(page)).document?.width).toBe(1600);

  await page.getByRole('button', {
    exact: true,
    name: 'Switch to Pro workspace. Current workspace: Essentials.',
  }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');

  const canvas = page.locator('#canvas-workspace');
  const toolbar = page.getByRole('toolbar', { name: 'Editor tools', exact: true });
  const handTool = page.getByRole('button', { name: 'Hand tool, shortcut H', exact: true });
  const initialGeometry = await handTool.evaluate((button) => {
    const rail = button.closest('[role="toolbar"]');
    if (!rail) throw new Error('The Hand tool must belong to the editor tool rail.');
    const tool = button.getBoundingClientRect();
    const viewport = rail.getBoundingClientRect();
    return { toolBottom: tool.bottom, viewportBottom: viewport.bottom };
  });
  expect(initialGeometry.toolBottom).toBeGreaterThan(initialGeometry.viewportBottom);

  await canvas.focus();
  await page.keyboard.press('h');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('hand');
  await expect(handTool).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => handTool.evaluate((button) => {
    const rail = button.closest<HTMLElement>('[role="toolbar"]');
    if (!rail) return false;
    const tool = button.getBoundingClientRect();
    const viewport = rail.getBoundingClientRect();
    const visibleTop = viewport.top + rail.clientTop;
    const visibleBottom = visibleTop + rail.clientHeight;
    return tool.top >= visibleTop - 1 && tool.bottom <= visibleBottom + 1;
  })).toBe(true);
  await expect(canvas).toBeFocused();
  await expect(toolbar).toBeVisible();

  await toolbar.evaluate((rail) => {
    rail.scrollTop = 0;
  });
  await page.keyboard.press('h');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('hand');
  await expect.poll(() => toolbar.evaluate((rail) => rail.scrollTop)).toBe(0);
  await expect(canvas).toBeFocused();
  browserErrors.assertClean();
});
