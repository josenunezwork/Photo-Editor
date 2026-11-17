import { expect, test } from '@playwright/test';

import { collectBrowserErrors, getStatus, openFreshEditor, openLayeredSample, settleRender } from './helpers';

test('Move selection reveals an offscreen layer while the previous row keeps focus', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openFreshEditor(page);
  await openLayeredSample(page);
  // Five visible rows need a longer stack to keep the hit target genuinely offscreen.
  for (let index = 0; index < 5; index += 1) await page.getByRole('button', { name: 'Add raster layer', exact: true }).click();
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

// Find stays in the header at every stack size. The sample has seven layers; a larger
// document can use eight rows at 900 px. Selected adjustments keep two or four rows.
const ADJUSTMENT_LAYERS = new Set(['Cinematic grade', 'Live design stack', 'Screen light blooms', 'Base gradient plate']);
for (const { width, height, minimumRows, adjustmentRows } of [
  { width: 1280, height: 720, minimumRows: 5, adjustmentRows: 2 },
  { width: 1440, height: 900, minimumRows: 7, adjustmentRows: 4 },
]) {
  test(`Pro shows ${minimumRows} whole layer rows at ${width} × ${height} with guidance and Inspector`, async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await page.setViewportSize({ width, height });
    await openFreshEditor(page);
    await openLayeredSample(page);
    await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
    const layers = page.getByRole('treegrid', { name: 'Layers' });
    const rows = layers.locator('[data-layer-id]');
    const visibleRows = () => layers.evaluate((tree) => {
      const scroller = tree.closest<HTMLElement>('[data-layer-list-scroll]');
      const viewport = tree.closest<HTMLElement>('[data-pro-dock-scroll]');
      const footer = tree.closest('[data-layer-search-query]')?.querySelector('.sticky.bottom-0');
      if (!scroller || !viewport || !footer) throw new Error('The Layers viewport or footer is missing.');
      const top = Math.max(scroller.getBoundingClientRect().top, viewport.getBoundingClientRect().top);
      const bottom = Math.min(scroller.getBoundingClientRect().bottom, viewport.getBoundingClientRect().bottom, footer.getBoundingClientRect().top);
      return [...tree.querySelectorAll('[data-layer-id]')].filter((row) => {
        const rect = row.getBoundingClientRect();
        return rect.top >= top - 0.1 && rect.bottom <= bottom + 0.1;
      }).length;
    });
    const inspectorGroup = page.locator('[data-pro-dock-group="inspector"]');
    const groupHeight = (name: 'stack' | 'inspector') => page.locator(`[data-pro-dock-group="${name}"]`)
      .evaluate((group) => Math.round(group.getBoundingClientRect().height));
    const adjustmentsSeen: string[] = [];
    let plainInspectorHeight = Number.POSITIVE_INFINITY;
    for (let index = 0; index < await rows.count(); index += 1) {
      await rows.nth(index).click();
      await expect(rows.nth(index)).toHaveAttribute('aria-selected', 'true');
      const layerName = await rows.nth(index).getAttribute('aria-label');
      const adjustment = ADJUSTMENT_LAYERS.has(layerName ?? '');
      if (adjustment) {
        adjustmentsSeen.push(layerName!);
        await expect(inspectorGroup).toHaveAttribute('data-adjustment-priority', 'true');
        // Exactly the kept rows: the rest of the dock is the Inspector's.
        await expect.poll(visibleRows).toBe(adjustmentRows);
        const editor = page.locator('[data-pro-dock-scroll="inspector"] [data-inspector-primary="effects"] [data-effect-editor]');
        await expect(editor).toBeInViewport();
        // The editor is whole in the region, or it starts at the region's top and runs past it.
        await expect.poll(() => editor.evaluate((element) => {
          const region = element.closest('[data-pro-dock-scroll]')!.getBoundingClientRect();
          const box = element.getBoundingClientRect();
          return box.top >= region.top - 0.5 && (box.bottom <= region.bottom + 0.5 || box.top - region.top < 1);
        })).toBe(true);
        expect(await groupHeight('inspector')).toBeGreaterThan(plainInspectorHeight === Number.POSITIVE_INFINITY ? 0 : plainInspectorHeight);
      } else {
        await expect(inspectorGroup).not.toHaveAttribute('data-adjustment-priority');
        await expect.poll(visibleRows).toBeGreaterThanOrEqual(minimumRows);
        plainInspectorHeight = Math.min(plainInspectorHeight, await groupHeight('inspector'));
      }
      await expect(page.locator('[data-layer-find-tools="reveal"]')).toBeInViewport({ ratio: 1 });
      await expect(page.locator('[data-layer-search-query] .sticky.bottom-0')).toBeInViewport({ ratio: 1 });
      // The selected layer's blend and opacity strip stays whole above the list.
      const strip = page.locator('[data-selected-layer-strip]');
      await expect(strip).toBeInViewport({ ratio: 1 });
      expect((await strip.boundingBox())?.height).toBeGreaterThanOrEqual(40);
      expect(await layers.evaluate((tree) => tree.closest<HTMLElement>('[data-pro-dock-scroll]')?.scrollTop)).toBe(0);
      // Panel headers sit outside their own scroll regions, so look in the group.
      const inspector = page.locator('[data-pro-dock-group="inspector"]');
      await expect(inspector.getByRole('button', { name: /^Collapse Inspector panel/ })).toBeInViewport({ ratio: 1 });
      await expect(inspector.locator('[data-pro-dock-scroll][aria-label="Inspector"] [data-inspector-primary]').first()).toBeInViewport();
    }
    expect(adjustmentsSeen.sort()).toEqual([...ADJUSTMENT_LAYERS].sort());
    // Moving between two adjustments leaves the divider where it is.
    await layers.getByRole('row', { name: 'Cinematic grade', exact: true }).click();
    await expect(inspectorGroup).toHaveAttribute('data-adjustment-priority', 'true');
    await expect.poll(visibleRows).toBe(adjustmentRows);
    const adjustmentStack = await groupHeight('stack');
    await layers.getByRole('row', { name: 'Base gradient plate', exact: true }).click();
    await expect(layers.getByRole('row', { name: 'Base gradient plate', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(inspectorGroup).toHaveAttribute('data-adjustment-priority', 'true');
    expect(await groupHeight('stack')).toBe(adjustmentStack);
    await layers.getByRole('row', { name: 'Annotation dots', exact: true }).click();
    const guidance = page.getByRole('note').getByRole('button');
    await guidance.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('tooltip')).toBeVisible();
    await expect.poll(visibleRows).toBeGreaterThanOrEqual(minimumRows);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip')).toHaveCount(0);

    const divider = page.getByRole('separator', { name: /Resize Pro dock groups/ });
    const actualSplit = await page.locator('[data-pro-panel-dock]').evaluate((dock) => {
      const stack = dock.querySelector('[data-pro-dock-group="stack"]')!.getBoundingClientRect().height;
      const handle = dock.querySelector('[data-pro-dock-split-handle]')!.getBoundingClientRect().height;
      return Math.round(stack / (dock.getBoundingClientRect().height - handle) * 100);
    });
    await expect(divider).toHaveAttribute('aria-valuenow', String(actualSplit));
    const handle = await divider.boundingBox();
    if (!handle) throw new Error('The dock divider is missing.');
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, handle.y - 40, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator('[data-pro-dock-custom-split]')).toHaveAttribute('data-pro-dock-custom-split', 'true');
    const savedSplit = await divider.getAttribute('aria-valuenow');
    await layers.getByRole('row', { name: 'Editable headline text', exact: true }).click();
    await expect(divider).toHaveAttribute('aria-valuenow', savedSplit!);
    // A divider the person placed outranks an adjustment too.
    const placedStack = await groupHeight('stack');
    await layers.getByRole('row', { name: 'Hero glass card', exact: true }).click();
    await expect(layers.getByRole('row', { name: 'Hero glass card', exact: true })).toHaveAttribute('aria-selected', 'true');
    await layers.getByRole('row', { name: 'Screen light blooms', exact: true }).click();
    await expect(layers.getByRole('row', { name: 'Screen light blooms', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(inspectorGroup).not.toHaveAttribute('data-adjustment-priority');
    await expect(divider).toHaveAttribute('aria-valuenow', savedSplit!);
    expect(await groupHeight('stack')).toBe(placedStack);
    expect(await page.evaluate(() => localStorage.getItem('gimpshop:proPanelDockSplit'))).toBe(savedSplit);
    browserErrors.assertClean();
  });
}


test('the short Essentials list exposes only whole rows', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await openFreshEditor(page);
  await openLayeredSample(page);
  const layers = page.getByRole('treegrid', { name: 'Layers' });
  await expect.poll(() => layers.evaluate(tree => {
    const viewport = tree.closest<HTMLElement>('[data-layer-list-scroll]')!;
    const bounds = viewport.getBoundingClientRect();
    const rows = [...tree.querySelectorAll('[data-layer-id]')].map(row => row.getBoundingClientRect());
    const exposed = rows.filter(row => row.bottom > bounds.top + 1 && row.top < bounds.bottom - 1);
    return exposed.length === 4 && exposed.every(row => row.top >= bounds.top - 0.1 && row.bottom <= bounds.bottom + 0.1);
  })).toBe(true);
});

test('the coarse-pointer Pro Layers header contains the whole Find button', async ({ browser, baseURL }) => {
  const touch = await browser.newContext({ baseURL, viewport: { width: 1024, height: 768 }, hasTouch: true });
  try {
    const touchPage = await touch.newPage();
    await openFreshEditor(touchPage);
    await openLayeredSample(touchPage);
    await touchPage.getByRole('button', { name: /Switch to Pro workspace/ }).click();
    const find = touchPage.locator('[data-layer-find-tools="reveal"]');
    await expect(find).toBeVisible();
    expect(await find.evaluate(button => {
      const box = button.getBoundingClientRect();
      const header = button.closest('header')!.getBoundingClientRect();
      return box.height >= 44 && box.top >= header.top && box.bottom <= header.bottom;
    })).toBe(true);
  } finally { await touch.close(); }
});
