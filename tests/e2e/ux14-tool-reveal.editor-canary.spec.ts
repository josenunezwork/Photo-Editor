import { expect, test } from '@playwright/test';

import { collectBrowserErrors, getStatus, openFreshEditor } from './helpers';

test('a canvas tool shortcut reveals the selected rail button without taking focus from the canvas', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ height: 720, width: 1280 });
  await openFreshEditor(page);
  await page.getByRole('button', { name: 'Create a quick 1600 by 1000 pixel transparent canvas' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.width).toBe(1600);

  await page.getByRole('button', {
    exact: true,
    name: 'Switch to Pro workspace. Current workspace: Essentials.',
  }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');

  const canvas = page.locator('#canvas-workspace');
  const toolbar = page.getByRole('toolbar', { name: 'Editor tools', exact: true });
  const textTool = page.getByRole('button', { name: 'Text tool, shortcut T', exact: true });
  const initialGeometry = await textTool.evaluate((button) => {
    const rail = button.closest('[role="toolbar"]');
    if (!rail) throw new Error('The Text tool must belong to the editor tool rail.');
    const tool = button.getBoundingClientRect();
    const viewport = rail.getBoundingClientRect();
    return { toolBottom: tool.bottom, viewportBottom: viewport.bottom };
  });
  expect(initialGeometry.toolBottom).toBeGreaterThan(initialGeometry.viewportBottom);

  await canvas.focus();
  await page.keyboard.press('t');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('text');
  await expect(textTool).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => textTool.evaluate((button) => {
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
  await page.keyboard.press('t');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('text');
  await expect.poll(() => toolbar.evaluate((rail) => rail.scrollTop)).toBe(0);
  await expect(canvas).toBeFocused();
  browserErrors.assertClean();
});
