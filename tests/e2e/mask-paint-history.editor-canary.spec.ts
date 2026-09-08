import { expect, test, type Page } from '@playwright/test';

import { collectBrowserErrors, getStatus, openFreshEditor, settleRender } from './helpers';

async function documentPointOnScreen(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const workspace = page.locator('#canvas-workspace');
  const box = await workspace.boundingBox();
  const status = await getStatus(page);

  if (!box) throw new Error('Canvas workspace bounds are unavailable.');

  return {
    x: box.x + status.viewport.panX + (x + 0.5) * status.viewport.zoom,
    y: box.y + status.viewport.panY + (y + 0.5) * status.viewport.zoom,
  };
}

async function installSelectedMaskFixture(page: Page, size: number): Promise<void> {
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    state.newDocument(size, size, 'transparent');
    state.setHubOpen(false);
    const layer = editor.useEditorStore.getState().document?.layers[0];
    const bridge = editor.useEditorStore.getState().resourceBridge;

    if (!layer || !bridge) throw new Error('Selected-mask fixture has no raster resource bridge.');

    bridge.applyImage(layer.id, 'layer', size, size, Uint8Array.from(
      { length: size * size * 4 },
      (_, index) => index % 4 === 3 ? 255 : index % 4 === 0 ? 220 : 40,
    ), 1);
    editor.useEditorStore.getState().addLayerMask('white');
    editor.useEditorStore.getState().setActiveEditTarget({ kind: 'mask', layerId: layer.id });
  });

  await expect.poll(async () => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      target: state.activeEditTarget,
      hasMask: state.document?.layers[0]?.hasMask ?? false,
      bridge: Boolean(state.resourceBridge?.readMaskPixels),
    };
  })).toEqual({ target: expect.objectContaining({ kind: 'mask' }), hasMask: true, bridge: true });
  await settleRender(page);
}

async function readSelectedMask(page: Page): Promise<number[]> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const layer = state.document?.layers[0];
    const mask = layer ? state.resourceBridge?.readMaskPixels?.(layer) : null;
    if (!mask) throw new Error('Selected-mask readback is unavailable.');
    return [...mask.data];
  });
}

for (const { label, size, start, end } of [
  // This is deliberately retained: one 64px tile costs more than the full
  // snapshot estimate, exercising the full-resource fallback independently of
  // format compatibility.
  { label: 'full-resource fallback', size: 64, start: 18, end: 46 },
  // With the default 48px brush radius, this stays inside the top-left 256px
  // history cell. The paired native renderer spec observes the planner's
  // RGBA8-tile versus float/RGBA8-format-fallback decision for this geometry.
  { label: 'inexpensive tile format branch', size: 512, start: 80, end: 160 },
] as const) for (const forceRgba8 of [false, true]) {
  test(`selected-mask Brush ${label} and History undo/redo round-trip on ${forceRgba8 ? 'RGBA8' : 'float'} renderer`, async ({ page }) => {
    // The context capability is changed before CanvasView constructs its
    // compositor. The rendering, pointer gesture, capture and history replay
    // remain native browser work.
    await page.addInitScript(({ fallback }) => {
      if (!fallback) return;
      const original = WebGL2RenderingContext.prototype.getExtension;
      WebGL2RenderingContext.prototype.getExtension = function (name: string) {
        return name === 'EXT_color_buffer_float' ? null : original.call(this, name);
      };
    }, { fallback: forceRgba8 });
    const browserErrors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await installSelectedMaskFixture(page, size);
    await page.keyboard.press('b');
    await expect.poll(async () => (await getStatus(page)).activeTool).toBe('brush');

    const before = await readSelectedMask(page);
    const historyBefore = (await getStatus(page)).history.undoCount;
    const startPoint = await documentPointOnScreen(page, start, size / 2);
    const endPoint = await documentPointOnScreen(page, end, size / 2);
    await page.mouse.move(startPoint.x, startPoint.y);
    await page.mouse.down();
    await page.mouse.move(endPoint.x, endPoint.y, { steps: 8 });
    await page.mouse.up();

    // Read the native mask before waiting on History so a failing precision
    // cell distinguishes a brush write that never settled from a completed
    // write whose command was not published. The History and replay
    // assertions below remain the actual behavior contract.
    const after = await readSelectedMask(page);
    expect(after).not.toEqual(before);

    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(historyBefore + 1);

    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(historyBefore);
    expect(await readSelectedMask(page)).toEqual(before);

    await page.keyboard.press('Control+Shift+z');
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(historyBefore + 1);
    expect(await readSelectedMask(page)).toEqual(after);
    browserErrors.assertClean();
  });
}
