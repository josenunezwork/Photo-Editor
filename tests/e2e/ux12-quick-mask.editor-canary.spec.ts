import { expect, test, type Locator } from '@playwright/test';

import { collectBrowserErrors, libraryApi, openFreshEditor, settleRender } from './helpers';
import { toolOptionsBarCopy } from '@/ui/layout/toolOptionsBarCopy';

test.use({ viewport: { width: 375, height: 812 } });

async function expectInitiallyContainedInOptionsViewport(options: Locator, pill: Locator): Promise<void> {
  const viewport = options.locator('[class*="overflow-x-auto"]');

  await expect(viewport).toBeVisible();
  await expect(pill).toBeVisible();
  expect(await viewport.evaluate((element) => element.scrollLeft)).toBe(0);

  const [viewportBox, pillBox] = await Promise.all([viewport.boundingBox(), pill.boundingBox()]);

  if (!viewportBox || !pillBox) {
    throw new Error('The Tool Options viewport or Quick Mask state pill has no bounds.');
  }

  expect(pillBox.x).toBeGreaterThanOrEqual(viewportBox.x);
  expect(pillBox.x + pillBox.width).toBeLessThanOrEqual(viewportBox.x + viewportBox.width);
}

test('Quick Mask names rerouted and paused tools before their options at a narrow viewport', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await libraryApi(page).createBlankDocument(320, 200, 'Quick Mask tool options');
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setHubOpen(false);
  });
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await settleRender(page);

  await page.keyboard.press('b');
  await expect(page.getByRole('region', { name: 'Brush tool options' })).toBeVisible();
  await page.keyboard.press('Shift+Q');

  const brushOptions = page.getByRole('region', { name: 'Brush tool options' });
  const brushQuickMaskPill = brushOptions.getByText(toolOptionsBarCopy.quickMaskPaintState, { exact: true });
  await expectInitiallyContainedInOptionsViewport(brushOptions, brushQuickMaskPill);
  await expect(brushOptions.getByRole('slider', { name: 'Brush size' })).toBeVisible();
  await expect(brushOptions.getByLabel('Tool blend mode')).toHaveCount(0);

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setActiveTool('clone');
  });
  const cloneOptions = page.getByRole('region', { name: 'Clone tool options' });
  const cloneQuickMaskPill = cloneOptions.getByText(toolOptionsBarCopy.quickMaskPausedState, { exact: true });
  await expectInitiallyContainedInOptionsViewport(cloneOptions, cloneQuickMaskPill);
  await expect(cloneOptions.getByRole('button', { name: 'Set source' })).toHaveCount(0);
  await expect(cloneOptions.getByLabel('Clone source alignment')).toHaveCount(0);

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setActiveTool('move');
  });
  const moveOptions = page.getByRole('region', { name: 'Move tool options' });
  await expect(moveOptions.getByLabel('Move auto-select')).toBeVisible();
  await expect(moveOptions.getByText(/^Quick Mask ·/)).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().quickMaskActive;
  })).toBe(true);

  browserErrors.assertClean();
});
