import { expect, test, type Page } from '@playwright/test';
import { openFreshEditor, getStatus, collectBrowserErrors, settleRender } from './helpers';
import { documentCornerOnScreen, documentPointOnScreen } from './editor-canary-fixtures';
import { createCropDocument } from './crop-fixtures';
import { canvasHudZoomActionLabel } from '@/lib/shell/canvasHud';
import { toolOptionsBarCopy } from '@/ui/layout/toolOptionsBarCopy';
import { cropActionStripCopy as COPY } from '@/ui/canvas/overlay/cropActionStripCopy';

async function enterCrop(page: Page) {
  await page.getByRole('button', { name: 'Crop tool, shortcut C', exact: true }).click();
  await page.getByRole('button', { name: toolOptionsBarCopy.cropStartCanvas, exact: true }).click();
  await expect(page.getByRole('group', { name: COPY.preview, exact: true })).toBeVisible();
}

async function fixture(page: Page) {
  await openFreshEditor(page);
  await createCropDocument(page, 600, 400, 'White');
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
}

async function cropRect(page: Page) {
  const [x, y, w, h] = await Promise.all([COPY.x, COPY.y, COPY.width, COPY.height].map(async name => (
    Number(await page.getByRole('spinbutton', { name, exact: true }).inputValue())
  )));
  return { x, y, w, h };
}

async function expectCanvasHit(page: Page, point: { x: number; y: number }) {
  expect(await page.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y);
    return hit?.matches('#canvas-workspace, #canvas-workspace > [data-canvas-tool-surface]') ?? false;
  }, point)).toBe(true);
}

async function sourceRaster(page: Page) {
  return page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const layer = state.document?.layers[0];
    const pixels = layer && state.resourceBridge?.readLayerPixels?.(layer);
    if (!layer || !pixels) throw new Error('Crop source raster is unavailable.');
    const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(pixels.data).buffer);
    return {
      layer,
      rasterWidth: pixels.width,
      rasterHeight: pixels.height,
      bytes: Array.from(new Uint8Array(hash)),
    };
  });
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`fitted crop handles and straighten stay usable at ${viewport.width}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    const errors = collectBrowserErrors(page);
    await fixture(page);
    const before = await getStatus(page);
    const original = await sourceRaster(page);
    await enterCrop(page);
    await page.getByRole('button', { name: canvasHudZoomActionLabel('fit', true), exact: true }).click();
    await settleRender(page);
    // The document-creation toast can briefly cover the top-middle target.
    await expect(page.locator('[data-canvas-toast-stack="true"]')).toBeHidden();
    const strip = page.getByRole('group', { name: COPY.preview, exact: true });
    const stripBox = await strip.boundingBox();
    const workspace = page.locator('#canvas-workspace');
    const workspaceBox = await workspace.boundingBox();
    expect(stripBox!.y + stripBox!.height).toBeLessThanOrEqual(workspaceBox!.y);
    const apply = strip.getByRole('button', { name: COPY.apply, exact: true });
    const cancel = strip.getByRole('button', { name: COPY.cancel, exact: true });
    await expect(apply).toHaveText(COPY.applyText);
    await expect(cancel).toHaveText(COPY.cancelText);

    const full = await cropRect(page);
    expect(full).toEqual({ x: 0, y: 0, w: 600, h: 400 });
    const middle = await documentCornerOnScreen(page, full.w / 2, full.y);
    const fittedRight = await documentCornerOnScreen(page, full.w, full.y);
    await expectCanvasHit(page, middle);
    await expectCanvasHit(page, { x: middle.x, y: middle.y + 4 });
    await expectCanvasHit(page, fittedRight);
    await expectCanvasHit(page, { x: fittedRight.x - 4, y: fittedRight.y + 4 });
    await drag(page, middle, { x: middle.x, y: middle.y + 32 });
    const afterMiddle = await cropRect(page);
    expect(afterMiddle).toMatchObject({ x: 0, w: full.w });
    expect(afterMiddle.y).toBeGreaterThan(full.y);
    expect(afterMiddle.y + afterMiddle.h).toBe(full.h);
    const right = await documentCornerOnScreen(page, afterMiddle.x + afterMiddle.w, afterMiddle.y);
    await expectCanvasHit(page, right);
    await drag(page, right, { x: right.x - 32, y: right.y + 32 });
    const afterRight = await cropRect(page);
    expect(afterRight.x).toBe(0);
    expect(afterRight.w).toBeLessThan(afterMiddle.w);
    expect(afterRight.y).toBeGreaterThan(afterMiddle.y);
    expect(afterRight.y + afterRight.h).toBe(full.h);
    expect(await strip.boundingBox()).toEqual(stripBox);

    const slider = page.getByRole('slider', { name: COPY.straighten, exact: true });
    await slider.press('ArrowRight');
    expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);
    await slider.press('ArrowRight');
    expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);
    expect((await getStatus(page)).document).toEqual(before.document);
    await cancel.click();
    await expect(strip).toHaveCount(0);
    await expect(workspace).toBeFocused();
    expect((await getStatus(page)).document).toEqual(before.document);
    expect((await getStatus(page)).history).toEqual(before.history);
    expect(await sourceRaster(page)).toEqual(original);
    await enterCrop(page);
    const draw = strip.getByRole('button', { name: COPY.draw, exact: true });
    await draw.press('Enter');
    await expect(draw).toHaveAttribute('aria-pressed', 'true');
    await expect(workspace).toBeFocused();
    const start = await documentPointOnScreen(page, 100, 150);
    const end = await documentPointOnScreen(page, 450, 180);
    await drag(page, start, end);
    await expect(draw).toHaveAttribute('aria-pressed', 'false');
    const expectedAngle = -Math.atan2(30, 350) * 180 / Math.PI;
    expect(Math.abs(Number(await slider.inputValue()) - expectedAngle)).toBeLessThan(0.25);
    expect((await getStatus(page)).history).toEqual(before.history);
    expect((await getStatus(page)).document).toEqual(before.document);
    await page.screenshot({ path: testInfo.outputPath(`straighten-${viewport.width}.png`) });
    await apply.click();
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);
    expect((await getStatus(page)).document!.width).toBeLessThan(600);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await getStatus(page)).document).toEqual(before.document);
    expect((await getStatus(page)).history).toEqual({ ...before.history, redoCount: 1 });
    expect(await sourceRaster(page)).toEqual(original);
    errors.assertClean();
  });
}

test('drawing a first crop or a replacement leaves the canvas steady until release', async ({ page }) => {
  await fixture(page);
  const before = await getStatus(page);
  await page.getByRole('button', { name: 'Crop tool, shortcut C', exact: true }).click();
  const workspace = page.locator('#canvas-workspace');
  const strip = page.getByRole('group', { name: COPY.preview, exact: true });
  const start = await documentPointOnScreen(page, 140, 80);
  const end = await documentPointOnScreen(page, 330, 250);
  const initialCanvas = await workspace.boundingBox();
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 6 });
  await expect(strip).toHaveCount(0);
  expect(await workspace.boundingBox()).toEqual(initialCanvas);
  await page.mouse.up();
  await expect(strip).toBeVisible();
  await settleRender(page);
  const seatedCanvas = await workspace.boundingBox();
  const replacementStart = await documentPointOnScreen(page, 400, 100);
  const replacementEnd = await documentPointOnScreen(page, 550, 300);
  await page.mouse.move(replacementStart.x, replacementStart.y);
  await page.mouse.down();
  await expect(strip).toBeVisible();
  expect(await workspace.boundingBox()).toEqual(seatedCanvas);
  await page.mouse.move(replacementEnd.x, replacementEnd.y, { steps: 6 });
  expect(await workspace.boundingBox()).toEqual(seatedCanvas);
  await page.mouse.up();
  expect((await cropRect(page)).x).toBeGreaterThan(390);
  expect((await getStatus(page)).history).toEqual(before.history);

  const slider = strip.getByRole('slider', { name: COPY.straighten, exact: true });
  await slider.press('ArrowRight');
  await slider.press('Enter');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await getStatus(page)).document).toEqual(before.document);
});

test('crop session aspect, horizon gesture, nudge, Escape and double-click use real input', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await fixture(page);
  await enterCrop(page);
  const before = await getStatus(page);
  await page.getByRole('button', { name: COPY.custom, exact: true }).click();
  const customW = page.getByRole('spinbutton', { name: COPY.customWidth });
  await customW.fill('4');
  await page.getByRole('spinbutton', { name: COPY.customHeight }).fill('5');
  await page.getByRole('button', { name: COPY.flip, exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: COPY.width })).toHaveValue('500');
  const straighten = page.getByRole('slider', { name: COPY.straighten, exact: true });
  await straighten.press('ArrowRight');
  const previousAngle = await straighten.inputValue();
  await page.getByRole('button', { name: COPY.draw, exact: true }).click();
  const tiny = await documentPointOnScreen(page, 200, 200);
  await page.mouse.move(tiny.x, tiny.y);
  await page.mouse.down();
  await page.mouse.move(tiny.x + 1, tiny.y + 1);
  await page.mouse.up();
  await expect(straighten).toHaveValue(previousAngle);
  await page.getByRole('button', { name: COPY.draw, exact: true }).click();
  const start = await documentPointOnScreen(page, 100, 150), end = await documentPointOnScreen(page, 450, 180);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 6 });
  await page.mouse.up();
  const angle = await page.getByRole('slider', { name: COPY.straighten, exact: true }).inputValue();
  expect(Number(angle)).toBeLessThan(-4);
  expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);
  const canvas = page.locator('#canvas-workspace');
  await canvas.focus();
  await canvas.press('ArrowRight');
  await canvas.press('Escape');
  await expect(page.getByRole('group', { name: COPY.preview, exact: true })).toHaveCount(0);
  await enterCrop(page);
  await expect(customW).toHaveValue('4');
  await expect(page.getByRole('button', { name: COPY.flip, exact: true })).toHaveAttribute('aria-pressed', 'true');
  const point = await documentPointOnScreen(page, 300, 200);
  await page.mouse.dblclick(point.x, point.y);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);
  errors.assertClean();
});

test('Crop to Selection does not keep an unrelated straighten draft', async ({ page }) => {
  await fixture(page);
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const { createSelectionFromNormalizedMask } = await import('/src/model/Selection.ts');
    const data = new Float32Array(600 * 400);
    for (let y = 30; y < 230; y++) data.fill(1, y * 600 + 40, y * 600 + 340);
    useEditorStore.getState().setSelectionDirect(createSelectionFromNormalizedMask(600, 400, data));
  });
  const before = await getStatus(page);
  await enterCrop(page);
  await page.getByRole('slider', { name: COPY.straighten, exact: true }).press('ArrowRight');
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Crop to Selection', exact: true }).click();
  await page.getByRole('alertdialog', { name: 'Crop to Selection', exact: true }).getByRole('button', { name: 'Crop to Selection', exact: true }).click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);
  const layers = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().document!.layers.map(layer => ({ rotation: layer.rotation, offset: layer.offset }));
  });
  expect(layers).toEqual([{ rotation: 0, offset: { x: -40, y: -30 } }]);
  expect((await getStatus(page)).document).toMatchObject({ width: 300, height: 200 });
});
