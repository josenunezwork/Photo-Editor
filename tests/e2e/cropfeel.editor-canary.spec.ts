import { expect, test, type Page } from '@playwright/test';
import { openFreshEditor, getStatus, collectBrowserErrors } from './helpers';
import { documentPointOnScreen } from './editor-canary-fixtures';
import { toolOptionsBarCopy } from '@/ui/layout/toolOptionsBarCopy';
import { cropActionStripCopy as COPY } from '@/ui/canvas/overlay/cropActionStripCopy';

async function enterCrop(page: Page) {
  await page.getByRole('button', { name: 'Crop tool, shortcut C', exact: true }).click();
  await page.getByRole('button', { name: toolOptionsBarCopy.cropStartCanvas, exact: true }).click();
  await expect(page.getByRole('group', { name: COPY.preview, exact: true })).toBeVisible();
}

async function fixture(page: Page) {
  await openFreshEditor(page);
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    state.newDocument(600, 400, 'white');
    state.setHubOpen(false);
  });
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`crop straighten previews, cancels and commits once at ${viewport.width}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    const errors = collectBrowserErrors(page);
    await fixture(page);
    const before = await getStatus(page);
    await enterCrop(page);
    const slider = page.getByRole('slider', { name: COPY.straighten, exact: true });
    await slider.press('ArrowRight');
    expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);
    await slider.press('ArrowRight');
    expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);
    expect((await getStatus(page)).document).toEqual(before.document);
    await page.getByRole('button', { name: COPY.cancel, exact: true }).click();
    expect((await getStatus(page)).document).toEqual(before.document);
    await enterCrop(page);
    await slider.press('ArrowRight');
    await page.screenshot({ path: testInfo.outputPath(`straighten-${viewport.width}.png`) });
    await slider.press('Enter');
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);
    expect((await getStatus(page)).document!.width).toBeLessThan(600);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await getStatus(page)).document).toEqual(before.document);
    errors.assertClean();
  });
}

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
