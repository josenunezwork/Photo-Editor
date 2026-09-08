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
  await page.evaluate(async fixtureSize => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    state.newDocument(fixtureSize, fixtureSize, 'transparent');
    state.setHubOpen(false);
    state.setForegroundColor('#000000');
    const layer = editor.useEditorStore.getState().document?.layers[0];
    const bridge = editor.useEditorStore.getState().resourceBridge;

    if (!layer || !bridge) throw new Error('Selected-mask fixture has no raster resource bridge.');

    bridge.applyImage(layer.id, 'layer', fixtureSize, fixtureSize, Uint8Array.from(
      { length: fixtureSize * fixtureSize * 4 },
      (_, index) => index % 4 === 3 ? 255 : index % 4 === 0 ? 220 : 40,
    ), 1);
    editor.useEditorStore.getState().addLayerMask('white');
    editor.useEditorStore.getState().setActiveEditTarget({ kind: 'mask', layerId: layer.id });
  }, size);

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

interface MaskHistoryObserver {
  captureRects: Array<Array<{ x: number; y: number; width: number; height: number }>>;
  copyMaskCount: number;
}

async function observeMaskHistorySettlement(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const bridge = editor.useEditorStore.getState().resourceBridge;
    const capture = bridge?.captureDrawableTiles;
    if (!bridge || !capture) throw new Error('Selected-mask history observer is unavailable.');

    const observer: MaskHistoryObserver = { captureRects: [], copyMaskCount: 0 };
    const copyMask = bridge.copyMask;
    bridge.captureDrawableTiles = (...args) => {
      observer.captureRects.push(args[3].map(rect => ({ ...rect })));
      return capture(...args);
    };
    bridge.copyMask = (...args) => {
      observer.copyMaskCount += 1;
      return copyMask(...args);
    };
    (window as unknown as { maskHistoryObserver: MaskHistoryObserver }).maskHistoryObserver = observer;
  });
}

async function readMaskHistoryObserver(page: Page): Promise<MaskHistoryObserver> {
  return page.evaluate(() => {
    const observer = (window as unknown as { maskHistoryObserver?: MaskHistoryObserver }).maskHistoryObserver;
    if (!observer) throw new Error('Selected-mask history observer did not install.');
    return observer;
  });
}

for (const { label, size, start, end, y } of [
  // This is deliberately retained: one 64px tile costs more than the full
  // snapshot estimate, exercising the full-resource fallback independently of
  // format compatibility.
  { label: 'full-resource fallback', size: 64, start: 18, end: 46, y: 32 },
  // With the default 48px brush radius, this stays inside the top-left 256px
  // history cell. The paired native renderer spec observes the planner's
  // RGBA8-tile versus float/RGBA8-format-fallback decision for this geometry.
  { label: 'inexpensive tile format branch', size: 512, start: 80, end: 160, y: 128 },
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
    await observeMaskHistorySettlement(page);
    await page.keyboard.press('b');
    await expect.poll(async () => (await getStatus(page)).activeTool).toBe('brush');

    const before = await readSelectedMask(page);
    const historyBefore = (await getStatus(page)).history.undoCount;
    const startPoint = await documentPointOnScreen(page, start, y);
    const endPoint = await documentPointOnScreen(page, end, y);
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

    const observer = await readMaskHistoryObserver(page);
    if (size === 512) {
      // The live path must inspect its one cheap tile before it can choose
      // RGBA8 retention or reject the float/RGBA8 storage pair.
      expect(observer.captureRects).toEqual([
        [{ x: 0, y: 0, width: 256, height: 256 }],
        [{ x: 0, y: 0, width: 256, height: 256 }],
      ]);
      // The initial backup is common. Only the incompatible float pair needs
      // a second copy for its retained full-resource final state.
      expect(observer.copyMaskCount).toBe(forceRgba8 ? 1 : 2);
    } else {
      // The 64px case is deliberately too small for CPU tiles and therefore
      // skips capture before taking its complete-resource fallback.
      expect(observer.captureRects).toEqual([]);
      expect(observer.copyMaskCount).toBe(2);
    }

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
