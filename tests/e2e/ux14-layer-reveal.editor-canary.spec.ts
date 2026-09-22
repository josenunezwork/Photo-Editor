import { expect, test } from '@playwright/test';

import { collectBrowserErrors, getStatus, openFreshEditor, openLayeredSample, settleRender } from './helpers';

test('a canvas-selected layer is revealed without taking canvas focus or resetting a deliberate scroll', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await settleRender(page);

  const layers = page.getByRole('treegrid', { name: 'Layers' });
  const target = layers.locator('[data-layer-id]').first();
  const targetId = await target.getAttribute('data-layer-id');
  if (!targetId) throw new Error('The layered sample has no first row.');

  const scrollState = () => layers.evaluate((tree) => {
    const scroller = tree.parentElement;
    if (!scroller) throw new Error('The layer list has no scroll viewport.');
    return { max: scroller.scrollHeight - scroller.clientHeight, top: scroller.scrollTop };
  });
  await expect.poll(async () => (await scrollState()).max).toBeGreaterThan(5);
  await layers.evaluate((tree) => {
    const scroller = tree.parentElement;
    if (!scroller) throw new Error('The layer list has no scroll viewport.');
    scroller.scrollTop = scroller.scrollHeight;
  });
  await expect.poll(async () => {
    const { max, top } = await scrollState();
    return top >= max - 1;
  }).toBe(true);
  await expect(target).not.toBeInViewport();

  const canvas = page.locator('#canvas-workspace');
  await canvas.focus();
  await page.evaluate(async (layerId) => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    // Canvas auto-selection publishes through this same store action. The
    // browser assertion below measures the panel's actual scroll and focus.
    useEditorStore.getState().setActiveLayer(layerId);
  }, targetId);
  await expect.poll(async () => (await getStatus(page)).activeLayer?.id).toBe(targetId);
  await expect(target).toBeInViewport();
  await expect(canvas).toBeFocused();

  await layers.evaluate((tree) => {
    const scroller = tree.parentElement;
    if (!scroller) throw new Error('The layer list has no scroll viewport.');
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
  await expect(target).not.toBeInViewport();
  await expect(canvas).toBeFocused();
  browserErrors.assertClean();
});
