import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import {
  assertNoViewportOverflow,
  collectBrowserErrors,
  getStatus,
  openFreshEditor,
  openLayeredSample,
  settleRender,
} from './helpers';

const screenshotDirectory = resolve('docs/screenshots');

async function capture(page: Page, name: string): Promise<void> {
  await page.screenshot({
    animations: 'disabled',
    caret: 'hide',
    fullPage: false,
    path: resolve(screenshotDirectory, name),
    quality: 90,
    type: 'jpeg',
  });
}

async function setCanvasZoom(page: Page, percent: number): Promise<void> {
  const input = page.getByRole('textbox', { name: 'Canvas zoom percentage' });
  await input.fill(percent.toString());
  await input.press('Enter');
  await expect(input).toHaveValue(percent.toString());
  await settleRender(page);
}

test('refresh the canonical documentation screenshots', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await mkdir(screenshotDirectory, { recursive: true });
  await openFreshEditor(page);
  await openLayeredSample(page);
  await setCanvasZoom(page, 47);
  await expect(page.getByText('Opened layered sample project', { exact: true })).toBeHidden({ timeout: 8_000 });
  await expect(page.locator('[data-essential-focus-dock="true"]')).toBeVisible();
  await assertNoViewportOverflow(page);
  await capture(page, 'essentials-workspace.jpg');

  await page.getByRole('button', { name: 'Switch to Pro workspace. Current workspace: Essentials.', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect.poll(async () => (await getStatus(page)).experienceMode).toBe('pro');
  await expect(page.getByText('Pro workspace enabled. Full tools, precision panels, and automation.', { exact: true })).toBeHidden({ timeout: 8_000 });
  await expect(page.getByRole('complementary', { name: 'Pro workspace panel dock', exact: true })).toBeVisible();
  const dockResizeHandle = page.getByRole('separator', { name: /Resize panel dock/ });
  const dockResizeBox = await dockResizeHandle.boundingBox();

  if (!dockResizeBox) {
    throw new Error('The panel dock resize handle is not visible.');
  }

  await page.mouse.move(dockResizeBox.x + dockResizeBox.width / 2, dockResizeBox.y + dockResizeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(dockResizeBox.x - 96, dockResizeBox.y + dockResizeBox.height / 2, { steps: 6 });
  await page.mouse.up();
  const widenedDockWidth = Number(await dockResizeHandle.getAttribute('aria-valuenow'));
  expect(widenedDockWidth).toBeGreaterThanOrEqual(380);
  expect(widenedDockWidth).toBeLessThanOrEqual(390);
  await page.mouse.move(600, 640);
  await page.locator('#canvas-workspace').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toBeHidden({ timeout: 3_000 });
  await expect(page.getByText('State: No unsaved changes', { exact: true })).toBeVisible();
  await settleRender(page);
  await assertNoViewportOverflow(page);
  await capture(page, 'pro-workspace.jpg');

  await page.getByRole('button', { name: 'File', exact: true }).click();
  // Matched on the stable prefix, deliberately. This locator used to spell the ellipsis as three
  // ASCII dots, which silently stopped matching when the menu migrated to the Unicode `…` that
  // `check-ui-contract` rule 2 now requires — and nothing caught it, because `docs:check` validates
  // the screenshot FILES (dimensions, alt text, byte budget) rather than the capture that produces
  // them. The refresh script was dead for weeks while the images quietly went stale.
  await page.getByRole('menuitem', { name: /^Export for Web/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Export for Web', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'Layer', exact: true }).click();
  await expect(dialog).toContainText('476 × 152');
  await expect(dialog).toContainText('Output is cropped to the selected layer bounds on transparency.');
  await expect(dialog).not.toContainText('Rendering preview…');
  await capture(page, 'export-for-web.jpg');

  browserErrors.assertClean();
});
