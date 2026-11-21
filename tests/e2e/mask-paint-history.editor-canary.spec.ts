import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

import { LAYER_MASK_TARGET_COPY } from '@/lib/layer/layerMaskActions';
import {
  collectBrowserErrors,
  expectStableAcrossFrames,
  getStatus,
  openFreshEditor,
  settleRender,
} from './helpers';

interface StrokeScreenGeometry {
  end: { x: number; y: number };
  start: { x: number; y: number };
  viewport: { panX: number; panY: number; zoom: number };
  workspace: { height: number; width: number; x: number; y: number };
}

async function documentStrokeOnScreen(
  page: Page,
  startX: number,
  endX: number,
  y: number,
): Promise<StrokeScreenGeometry> {
  const workspace = page.locator('#canvas-workspace');
  const box = await workspace.boundingBox();
  const status = await getStatus(page);

  if (!box) throw new Error('Canvas workspace bounds are unavailable.');

  return {
    start: {
      x: box.x + status.viewport.panX + (startX + 0.5) * status.viewport.zoom,
      y: box.y + status.viewport.panY + (y + 0.5) * status.viewport.zoom,
    },
    end: {
      x: box.x + status.viewport.panX + (endX + 0.5) * status.viewport.zoom,
      y: box.y + status.viewport.panY + (y + 0.5) * status.viewport.zoom,
    },
    viewport: status.viewport,
    workspace: box,
  };
}

async function installSelectedMaskFixture(page: Page, size: number): Promise<void> {
  await page.evaluate(async fixtureSize => {
    const api = window.gimpshopAutomation;
    if (!api) throw new Error('The automation bridge is not ready.');
    await api.createBlankDocument({ width: fixtureSize, height: fixtureSize, name: 'Mask history fixture' });
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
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

  // The first cold editor load resolves its lazy chrome after CanvasView has
  // already exposed #canvas-workspace. Wait until that workspace occupies the
  // desktop editor and its ResizeObserver has published matching canvas
  // dimensions. This is a renderer/layout signal, not a guessed delay.
  await expect.poll(() => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const workspace = document.querySelector<HTMLElement>('#canvas-workspace');
    const box = workspace?.getBoundingClientRect();
    const canvasSize = editor.useEditorStore.getState().canvasSize;
    return Boolean(
      box
      && box.width >= window.innerWidth * 0.5
      && box.height >= window.innerHeight * 0.5
      && Math.abs(box.width - canvasSize.width) < 1
      && Math.abs(box.height - canvasSize.height) < 1,
    );
  }), { message: 'The mounted editor workspace never reached its measured desktop layout.' }).toBe(true);

  // A tiny document auto-fits at a very large zoom. Pin a measurable viewport
  // after the full editor layout is present, then prove both it and the
  // workspace geometry remain unchanged across live frames before input.
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setViewport({ zoom: 1, panX: 64, panY: 64 });
  });
  await expect.poll(async () => (await getStatus(page)).viewport).toEqual({ zoom: 1, panX: 64, panY: 64 });
  await expectStableAcrossFrames(page, async () => {
    const box = await page.locator('#canvas-workspace').boundingBox();
    return { box, viewport: (await getStatus(page)).viewport };
  }, {
    frames: 8,
    message: 'The mounted renderer viewport changed before the mask gesture.',
  });
}

async function readSelectedMask(page: Page): Promise<number[]> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const target = state.activeEditTarget;
    const layer = target?.kind === 'mask' ? state.document?.layers.find(entry => entry.id === target.layerId) : null;
    const mask = layer ? state.resourceBridge?.readMaskPixels?.(layer) : null;
    if (!mask) throw new Error('Selected-mask readback is unavailable.');
    return [...mask.data];
  });
}

async function sampleCanvasPixel(page: Page, x: number, y: number): Promise<number[]> {
  const { start } = await documentStrokeOnScreen(page, x, x, y);
  const pixels = PNG.sync.read(await page.screenshot({
    clip: { x: Math.floor(start.x), y: Math.floor(start.y), width: 1, height: 1 },
  }));
  return [...pixels.data];
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`selection mask targets and the underlying original at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    const errors = collectBrowserErrors(page);
    const { backdrop, editingMask, editingPixels, fromSelection } = LAYER_MASK_TARGET_COPY;
    await page.setViewportSize(viewport);
    await page.addInitScript(() => Object.defineProperty(window, 'showOpenFilePicker', { value: undefined }));
    await openFreshEditor(page);

    const png = new PNG({ width: 200, height: 200 });
    png.data.fill(Buffer.from([205, 41, 68, 255]));
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#project-hub').getByRole('button', { name: 'Open File' }).click();
    await (await chooser).setFiles({ name: 'Mask Original.png', mimeType: 'image/png', buffer: PNG.sync.write(png) });
    await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
    const originalName = (await getStatus(page)).activeLayer!.name;
    const layers = page.getByRole('treegrid', { name: 'Layers' });
    if (!await layers.isVisible()) await page.getByRole('button', { name: 'Layers', exact: true }).click();
    await expect(layers).toBeVisible();
    const original = layers.getByRole('row', { name: originalName, exact: true });
    await page.getByRole('button', { name: /^Duplicate layer / }).click();
    await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(2);
    const copy = layers.getByRole('row', { name: (await getStatus(page)).activeLayer!.name, exact: true });
    await expect(copy.getByText(editingPixels)).toBeVisible();
    const shortcut = page.getByRole('button', { name: fromSelection, exact: true });
    await expect(shortcut).toHaveCount(0);

    await page.getByRole('button', { name: /^Marquee tool,/ }).click();
    const { start } = await documentStrokeOnScreen(page, 38, 38, 38);
    const { end } = await documentStrokeOnScreen(page, 162, 162, 162);
    await page.mouse.move(start.x, start.y);
    const beforeSelect = (await getStatus(page)).history.undoCount;
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 6 });
    expect((await getStatus(page)).history.undoCount).toBe(beforeSelect);
    await expect(shortcut).toHaveCount(0);
    await page.mouse.up();
    await expect(shortcut).toBeVisible();
    const selected = await getStatus(page);
    expect(selected.history.undoCount).toBe(beforeSelect + 1);
    const inside = () => sampleCanvasPixel(page, 100, 100);
    const outside = () => sampleCanvasPixel(page, 27, 100);
    await expect.poll(outside).toEqual([205, 41, 68, 255]);

    await shortcut.press('Enter');
    await expect(copy.getByText(editingMask)).toBeVisible();
    await expect(copy).toBeFocused();
    await expect(page.getByText(backdrop, { exact: true })).toBeVisible();
    const masked = await getStatus(page);
    expect(masked.activeLayer?.hasMask).toBe(true);
    expect(masked.selection).toEqual(selected.selection);
    expect(masked.history.undoCount).toBe(selected.history.undoCount + 1);
    await expect.poll(outside).toEqual([205, 41, 68, 255]);

    await original.getByRole('button', { name: /^Hide layer / }).click();
    await expect(page.getByText(backdrop, { exact: true })).toHaveCount(0);
    await expect.poll(outside).not.toEqual([205, 41, 68, 255]);
    await expect.poll(inside).toEqual([205, 41, 68, 255]);
    await page.keyboard.press('ControlOrMeta+d');
    await expect.poll(async () => (await getStatus(page)).selection).toBeNull();

    const beforeTarget = (await getStatus(page)).history.undoCount;
    await copy.getByRole('button', { name: /^Select pixels for layer / }).click();
    await expect(copy.getByText(editingPixels)).toBeVisible();
    await copy.getByRole('button', { name: /^Select layer mask for / }).click();
    await expect(copy.getByText(editingMask)).toBeVisible();
    expect((await getStatus(page)).history.undoCount).toBe(beforeTarget);

    await page.getByRole('button', { name: /^Brush tool,/ }).click();
    await page.keyboard.press('d');
    const maskBefore = await readSelectedMask(page);
    const stroke = await documentStrokeOnScreen(page, 90, 110, 100);
    await page.mouse.move(stroke.start.x, stroke.start.y);
    await page.mouse.down();
    await page.mouse.move(stroke.end.x, stroke.end.y, { steps: 6 });
    expect((await getStatus(page)).history.undoCount).toBe(beforeTarget);
    await page.mouse.up();
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(beforeTarget + 1);
    expect(await readSelectedMask(page)).not.toEqual(maskBefore);
    await expect.poll(inside).not.toEqual([205, 41, 68, 255]);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(beforeTarget);
    expect(await readSelectedMask(page)).toEqual(maskBefore);
    await expect.poll(inside).toEqual([205, 41, 68, 255]);
    errors.assertClean();
  });
}

/** FNV-1a of the selected mask, computed in the page so a poll does not ship the mask each try. */
async function readSelectedMaskDigest(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const layer = state.document?.layers[0];
    const mask = layer ? state.resourceBridge?.readMaskPixels?.(layer) : null;
    if (!mask) throw new Error('Selected-mask readback is unavailable.');
    let hash = 0x811c9dc5;
    for (let i = 0; i < mask.data.length; i += 1) hash = Math.imul(hash ^ mask.data[i]!, 0x01000193) >>> 0;
    return hash.toString(16);
  });
}

interface MaskHistoryObserver {
  /** Whether the bridge offered GPU dabs at each pointer-down: the product's own CPU/GPU path choice. */
  gpuDabsAtPress: boolean[];
  coverageCalls: Array<{
    kind: string;
    nonZero: number;
    rect: { h: number; w: number; x: number; y: number };
  }>;
  captureRects: Array<Array<{ x: number; y: number; width: number; height: number }>>;
  /** Whole-mask GPU copies taken through `copyMask`; a stroke backs its mask up lazily instead. */
  copyMaskCount: number;
  /** Demand-paged mask backups begun through `beginLazyMaskBackup`: one per stroke. */
  lazyMaskBackupCount: number;
  pointerEvents: Array<{
    clientX: number;
    clientY: number;
    docX: number;
    docY: number;
    localX: number;
    localY: number;
    type: string;
    viewport: { panX: number; panY: number; zoom: number };
  }>;
}

async function observeMaskHistorySettlement(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const bridge = editor.useEditorStore.getState().resourceBridge;
    const capture = bridge?.captureDrawableTiles;
    if (!bridge || !capture) throw new Error('Selected-mask history observer is unavailable.');

    const observer: MaskHistoryObserver = {
      captureRects: [],
      copyMaskCount: 0,
      coverageCalls: [],
      lazyMaskBackupCount: 0,
      gpuDabsAtPress: [],
      pointerEvents: [],
    };
    const copyMask = bridge.copyMask;
    const beginLazyMaskBackup = bridge.beginLazyMaskBackup;
    if (!beginLazyMaskBackup) throw new Error('The renderer bridge offers no demand-paged mask backup.');
    const applyCoverageRegion = bridge.applyCoverageRegion;
    const applyGpuBrushDabs = bridge.applyGpuBrushDabs;
    bridge.captureDrawableTiles = (...args) => {
      observer.captureRects.push(args[3].map(rect => ({ ...rect })));
      return capture(...args);
    };
    bridge.copyMask = (...args) => {
      observer.copyMaskCount += 1;
      return copyMask(...args);
    };
    bridge.beginLazyMaskBackup = (...args) => {
      observer.lazyMaskBackupCount += 1;
      return beginLazyMaskBackup(...args);
    };
    bridge.applyCoverageRegion = (...args) => {
      observer.coverageCalls.push({
        kind: args[1],
        nonZero: args[6].reduce((count, value) => count + (value > 0 ? 1 : 0), 0),
        rect: { ...args[5] },
      });
      return applyCoverageRegion(...args);
    };
    if (applyGpuBrushDabs) {
      bridge.applyGpuBrushDabs = (...args) => {
        observer.coverageCalls.push({
          kind: args[1],
          nonZero: args[7].reduce((count, dab) => count + (dab.flow > 0 ? 1 : 0), 0),
          rect: { ...args[6] },
        });
        return applyGpuBrushDabs(...args);
      };
    }
    const workspace = document.querySelector<HTMLElement>('#canvas-workspace');
    if (!workspace) throw new Error('Selected-mask pointer observer is unavailable.');
    const recordPointer = (event: PointerEvent) => {
      if (event.type === 'pointerdown') observer.gpuDabsAtPress.push(Boolean(bridge.applyGpuBrushDabs));
      const rect = workspace.getBoundingClientRect();
      const viewport = editor.useEditorStore.getState().viewport;
      const localX = event.clientX - rect.left;
      const localY = event.clientY - rect.top;
      observer.pointerEvents.push({
        clientX: event.clientX,
        clientY: event.clientY,
        docX: (localX - viewport.panX) / viewport.zoom,
        docY: (localY - viewport.panY) / viewport.zoom,
        localX,
        localY,
        type: event.type,
        viewport: { ...viewport },
      });
    };
    workspace.addEventListener('pointerdown', recordPointer, true);
    workspace.addEventListener('pointermove', recordPointer, true);
    workspace.addEventListener('pointerup', recordPointer, true);
    (window as unknown as { maskHistoryObserver: MaskHistoryObserver }).maskHistoryObserver = observer;
  });
}

async function readCursor(page: Page): Promise<{ x: number; y: number } | null> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().cursor;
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
  // Even a full-mask stroke on a 64px document stays on compressed 8-bit mask
  // tiles instead of retaining full-document float textures.
  { label: 'full-mask tile branch', size: 64, start: 18, end: 46, y: 32 },
  // With the default 48px brush radius, this stays inside the top-left 256px
  // history cell on both float and RGBA8 renderers.
  { label: 'single-cell tile branch', size: 512, start: 80, end: 160, y: 128 },
] as const) for (const forceRgba8 of [false, true]) for (const evaluator of ['held', 'loaded'] as const) {
  // A stroke picks its dab path at pointer-down: CPU coverage until the lazy
  // GPU dab evaluator (`src/engine/gpuPaint.ts`) has loaded, GPU dabs after.
  // Which one a person gets depends on how fast that chunk arrives, so the
  // result must not: `held` keeps the module request open for the whole
  // gesture, `loaded` waits for the bridge to offer GPU dabs before the press.
  test(`selected-mask Brush ${label} and History undo/redo round-trip on ${forceRgba8 ? 'RGBA8' : 'float'} renderer, GPU dab evaluator ${evaluator}`, async ({ page }) => {
    const heldEvaluatorRequests: Array<() => Promise<void>> = [];
    if (evaluator === 'held') {
      await page.route('**/src/engine/gpuPaint.ts*', (route) => {
        heldEvaluatorRequests.push(() => route.continue());
      });
    }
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
    const gpuDabsOffered = () => page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      return Boolean(editor.useEditorStore.getState().resourceBridge?.applyGpuBrushDabs);
    });
    if (evaluator === 'loaded') {
      await expect.poll(gpuDabsOffered, { message: 'Choosing Brush never loaded the GPU dab evaluator.' }).toBe(true);
    }

    const before = await readSelectedMask(page);
    const beforeDigest = await readSelectedMaskDigest(page);
    const historyBefore = (await getStatus(page)).history.undoCount;
    const geometry = await documentStrokeOnScreen(page, start, end, y);
    expect(geometry.viewport).toEqual({ zoom: 1, panX: 64, panY: 64 });
    await page.mouse.move(geometry.start.x, geometry.start.y);
    await expect.poll(() => readCursor(page)).toEqual({ x: start, y });
    await page.mouse.down();
    const afterPressObserver = await readMaskHistoryObserver(page);
    expect(afterPressObserver.gpuDabsAtPress).toEqual([evaluator === 'loaded']);
    // One demand-paged backup per stroke, begun at the press; no whole-mask copy.
    expect(afterPressObserver.lazyMaskBackupCount).toBe(1);
    expect(afterPressObserver.copyMaskCount).toBe(0);
    if (evaluator === 'held') {
      // The CPU path rasterizes the press dab as one coverage region.
      expect(afterPressObserver.coverageCalls).toEqual([
        expect.objectContaining({ kind: 'mask', nonZero: expect.any(Number) }),
      ]);
      expect(afterPressObserver.coverageCalls[0]?.nonZero).toBeGreaterThan(0);
    }
    // The press alone paints the mask, on either path.
    await expect.poll(() => readSelectedMaskDigest(page), {
      message: 'The press dab never reached the selected mask.',
    }).not.toBe(beforeDigest);
    expect(afterPressObserver.pointerEvents.filter(event => event.type === 'pointerdown')).toEqual([
      expect.objectContaining({
        clientX: geometry.start.x,
        clientY: geometry.start.y,
        docX: start + 0.5,
        docY: y + 0.5,
        viewport: geometry.viewport,
      }),
    ]);
    await page.mouse.move(geometry.end.x, geometry.end.y, { steps: 8 });
    await expect.poll(() => readCursor(page)).toEqual({ x: end, y });
    await page.mouse.up();

    // Read the native mask before waiting on History so a failing precision
    // cell distinguishes a brush write that never settled from a completed
    // write whose command was not published. The History and replay
    // assertions below remain the actual behavior contract.
    const after = await readSelectedMask(page);
    expect(after).not.toEqual(before);

    const observer = await readMaskHistoryObserver(page);
    if (evaluator === 'held') {
      expect(observer.coverageCalls.length).toBeGreaterThan(1);
      expect(observer.coverageCalls.every(call => call.kind === 'mask' && call.nonZero > 0)).toBe(true);
    }
    expect(observer.pointerEvents.at(-1)).toEqual(expect.objectContaining({
      clientX: geometry.end.x,
      clientY: geometry.end.y,
      docX: end + 0.5,
      docY: y + 0.5,
      type: 'pointerup',
      viewport: geometry.viewport,
    }));
    const expectedTileSize = Math.min(256, size);
    // Both float and RGBA8 renderers normalize mask backups to 8-bit tiles, so
    // neither needs a second full-mask GPU copy for history retention.
    expect(observer.captureRects).toEqual([
      [{ x: 0, y: 0, width: expectedTileSize, height: expectedTileSize }],
      [{ x: 0, y: 0, width: expectedTileSize, height: expectedTileSize }],
    ]);
    expect(observer.lazyMaskBackupCount).toBe(1);
    expect(observer.copyMaskCount).toBe(0);

    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(historyBefore + 1);

    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(historyBefore);
    expect(await readSelectedMask(page)).toEqual(before);

    await page.keyboard.press('Control+Shift+z');
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(historyBefore + 1);
    expect(await readSelectedMask(page)).toEqual(after);
    if (evaluator === 'held') {
      expect(heldEvaluatorRequests.length, 'Choosing Brush never requested the GPU dab evaluator.').toBeGreaterThan(0);
      await Promise.all(heldEvaluatorRequests.map((release) => release()));
      await expect.poll(gpuDabsOffered, { message: 'The released GPU dab evaluator never loaded.' }).toBe(true);
    }
    browserErrors.assertClean();
  });
}
