import { expect, test } from '@playwright/test';

import {
  canvasArtifact,
  collectBrowserErrors,
  expectCanvasArtifactsEqual,
  expectStableAcrossFrames,
  getStatus,
  openFreshEditor,
  openLayeredSample,
  settleRender,
} from './helpers';

async function installHudSelection(page: Parameters<typeof getStatus>[0], empty: boolean): Promise<void> {
  await page.evaluate(async (isEmpty) => {
    const selection = await import('/src/model/Selection.ts');
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const document = state.document;
    if (!document) throw new Error('Canvas HUD fixture requires an open document.');
    const mask = new Float32Array(document.width * document.height);
    if (!isEmpty) {
      for (let y = Math.floor(document.height / 4); y < Math.ceil(document.height * 3 / 4); y += 1) {
        for (let x = Math.floor(document.width / 4); x < Math.ceil(document.width * 3 / 4); x += 1) {
          mask[y * document.width + x] = 1;
        }
      }
    }
    state.setSelectionDirect(selection.createSelectionFromMask(document.width, document.height, mask), 'Canvas HUD fixture selection');
    state.setActiveTool('bucket');
    state.setViewport({ panX: 12, panY: 16, zoom: 0.15 });
  }, empty);
}

test('the selection HUD protects a bucket document from its Fit press', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await installHudSelection(page, false);
  await settleRender(page);

  const before = await getStatus(page);
  const beforePixels = await canvasArtifact(page, testInfo, 'selection-hud-fit-before');
  await page.getByRole('button', { name: 'Fit selection in view' }).click();
  await expect.poll(async () => (await getStatus(page)).viewport.zoom).not.toBe(before.viewport.zoom);
  const after = await getStatus(page);

  expect(after.activeTool).toBe('bucket');
  expect(after.history.undoCount).toBe(before.history.undoCount);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'selection-hud-fit-after'), beforePixels);
  errors.assertClean();
});

test('an all-zero selection remains visible until its recovery action changes only selection state', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await installHudSelection(page, true);
  await expect(page.locator('[data-selection-hud="empty"]')).toBeVisible();
  await expect(page.getByText('Selection is empty · no pixels will be affected', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fit selection in view' })).toHaveCount(0);
  const before = await getStatus(page);
  const beforePixels = await canvasArtifact(page, testInfo, 'empty-selection-before-deselect');

  await page.getByRole('button', { name: 'Deselect' }).click();
  await expect.poll(async () => (await getStatus(page)).selection).toBeNull();
  const after = await getStatus(page);

  expect(after.history.undoCount).toBe(before.history.undoCount + 1);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'empty-selection-after-deselect'), beforePixels);
  errors.assertClean();
});

test.describe('at 390 x 844 with a coarse pointer', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { height: 844, width: 390 } });

  test('HUD recovery controls meet the touch floor and chrome scrolling never zooms the canvas', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openLayeredSample(page);
    await installHudSelection(page, false);
    const controls = page.locator('[data-selection-hud="active"] button');
    await expect(controls).toHaveCount(4);
    for (const control of await controls.all()) {
      const box = await control.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(box?.width).toBeGreaterThanOrEqual(44);
    }

    const before = await getStatus(page);
    const bar = page.locator('[data-canvas-bottom-controls="true"]');
    await bar.evaluate((node) => { node.scrollLeft = 0; });
    await bar.hover();
    await page.mouse.wheel(300, 0);
    await expect.poll(async () => bar.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
    await expectStableAcrossFrames(page, async () => (await getStatus(page)).viewport, {
      message: 'Scrolling canvas chrome must not reach the canvas zoom handler.',
    });
    expect((await getStatus(page)).viewport).toEqual(before.viewport);
    errors.assertClean();
  });
});
