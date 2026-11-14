import { expect, test } from '@playwright/test';

import { collectBrowserErrors, getStatus, openFreshEditor, openLayeredSample, settleRender } from './helpers';

test('Move selection reveals an offscreen layer while the previous row keeps focus', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await settleRender(page);

  const layers = page.getByRole('treegrid', { name: 'Layers' });
  await expect(layers.locator('[aria-selected="true"]')).toBeInViewport({ ratio: 1 });
  const target = layers.getByRole('row', { name: 'Annotation dots', exact: true });
  const retainedFocus = layers.getByRole('row', { name: 'Base gradient plate', exact: true });
  const targetId = await target.getAttribute('data-layer-id');
  if (!targetId) throw new Error('The layered sample has no Annotation dots row.');

  const scrollState = () => layers.evaluate((tree) => {
    const scroller = tree.closest<HTMLElement>('[data-layer-list-scroll]');
    if (!scroller) throw new Error('The layer list has no scrolling container.');
    return { max: scroller.scrollHeight - scroller.clientHeight, top: scroller.scrollTop };
  });
  await expect.poll(async () => (await scrollState()).max).toBeGreaterThan(5);
  await layers.evaluate((tree) => {
    const scroller = tree.closest<HTMLElement>('[data-layer-list-scroll]');
    if (!scroller) throw new Error('The layer list has no scrolling container.');
    scroller.scrollTop = scroller.scrollHeight;
  });
  await expect.poll(async () => {
    const { max, top } = await scrollState();
    return top >= max - 1;
  }).toBe(true);
  await expect(target).not.toBeInViewport({ ratio: 1 });

  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    useEditorStore.getState().setActiveTool('move');
    useEditorStore.getState().updateToolOptions({ moveAutoSelect: 'layer' });
  });
  const hitName = await page.evaluate(async () => {
    const [{ useEditorStore }, { moveTargetLayer }] = await Promise.all([
      import('/src/state/editorStore.ts'),
      import('/src/ui/canvas/hooks/gestureGeometry.ts'),
    ]);
    const document = useEditorStore.getState().document;
    if (!document) throw new Error('The layered sample is not open.');
    return moveTargetLayer(document, { x: 100, y: 100 }, 'layer')?.name ?? null;
  });
  expect(hitName).toBe('Annotation dots');

  await retainedFocus.focus();
  await expect(retainedFocus).toBeFocused();
  const canvas = page.locator('#canvas-workspace');
  const canvasBox = await canvas.boundingBox();
  const status = await getStatus(page);
  if (!canvasBox) throw new Error('The canvas workspace has no layout box.');
  const point = {
    x: canvasBox.x + status.viewport.panX + 100 * status.viewport.zoom,
    y: canvasBox.y + status.viewport.panY + 100 * status.viewport.zoom,
  };
  expect(point.x).toBeGreaterThan(canvasBox.x);
  expect(point.y).toBeGreaterThan(canvasBox.y);
  expect(point.x).toBeLessThan(canvasBox.x + canvasBox.width);
  expect(point.y).toBeLessThan(canvasBox.y + canvasBox.height);
  await page.mouse.click(point.x, point.y);
  await expect.poll(async () => (await getStatus(page)).activeLayer?.id).toBe(targetId);
  await expect(target).toBeInViewport({ ratio: 1 });
  await expect.poll(() => target.evaluate((row) => {
    const rect = row.getBoundingClientRect();
    return row.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  })).toBe(true);
  await expect(retainedFocus).toBeFocused();

  await layers.evaluate((tree) => {
    const scroller = tree.closest<HTMLElement>('[data-layer-list-scroll]');
    if (!scroller) throw new Error('The layer list has no scrolling container.');
    scroller.scrollTop = scroller.scrollHeight;
  });
  await expect.poll(async () => {
    const { max, top } = await scrollState();
    return top >= max - 1;
  }).toBe(true);
  await page.evaluate(async (layerId) => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    useEditorStore.getState().setLayerLocked(layerId, true);
  }, targetId);
  await expect.poll(async () => {
    const { max, top } = await scrollState();
    return top >= max - 1;
  }).toBe(true);
  await expect(target).not.toBeInViewport({ ratio: 1 });
  await expect(retainedFocus).toBeFocused();
  browserErrors.assertClean();
});
