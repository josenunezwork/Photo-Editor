import { readFile, writeFile } from 'node:fs/promises';

import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writePsdUint8Array, type Psd } from 'ag-psd';
import { strFromU8, unzipSync } from 'fflate';
import { PNG } from 'pngjs';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';

import {
  type CanvasArtifact,
  canvasArtifact,
  mainCanvas,
  collectBrowserErrors,
  expectCanvasArtifactsEqual,
  getStatus,
  openFreshEditor,
  sha256,
  settleRender,
} from './helpers';
import { openCompactLayerPanelDocument } from './compact-editor-fixtures';

type GeometryOperation = 'flip-horizontal' | 'flip-vertical' | 'rotate-90-cw' | 'rotate-90-ccw';

interface RasterState {
  document: { height: number; revision: number; width: number };
  history: { redo: number; undo: number };
  layer: {
    id: string;
    offset: { x: number; y: number };
    quad: unknown;
    rotation: number;
    size: { h: number; w: number };
    sourceSize: { h: number; w: number };
    text: unknown;
    vector: unknown;
  };
  pixels: { data: number[]; height: number; width: number };
  mask: { data: number[]; height: number; width: number } | null;
  selection: { data: number[]; height: number; width: number } | null;
}

/**
 * Full visible compositor capture for geometry whose subject sits outside the
 * shared helper's center crop. The screenshot is still the page compositor's
 * visible canvas, with presentation overlays hidden and two stable frames.
 */
async function fullCanvasArtifact(page: Page, testInfo: TestInfo, name: string): Promise<CanvasArtifact> {
  const box = await mainCanvas(page).boundingBox();
  if (!box) throw new Error('The main WebGL canvas does not have a visible bounding box.');
  const clip = { x: Math.round(box.x), y: Math.round(box.y), width: Math.max(1, Math.floor(box.width)), height: Math.max(1, Math.floor(box.height)) };
  const capture = async (): Promise<{ bytes: Buffer; hash: string }> => {
    const bytes = await page.screenshot({
      animations: 'disabled',
      clip,
      style: [
        '#canvas-workspace > canvas.pointer-events-none',
        // UX8: the four floating seats in the canvas's bottom-right corner (view
        // bar, notification bell, Jobs launcher, contextual strip) rasterise at
        // alternating sub-pixel phases, so a whole-canvas hash that keeps them in
        // frame only settles by luck. The assertions read document pixels, never
        // the chrome, so hiding the chrome is the region the assertions sample.
        '#canvas-workspace > [data-canvas-bottom-controls="true"]',
        '#canvas-workspace [aria-label^="Recent notifications"]',
        '[data-automation-workspace-host="true"]',
        '#canvas-workspace [data-canvas-toast-stack="true"]',
        '#canvas-workspace > div > [aria-live="assertive"][role="alert"]',
        '#canvas-workspace > div > [aria-live="polite"][role="status"]',
      ].join(', ') + ' { visibility: hidden !important; }',
    });
    return { bytes, hash: sha256(bytes) };
  };
  let previous = await capture();
  let identicalRuns = 0;
  const deadline = Date.now() + 10_000;
  while (identicalRuns < 2) {
    if (Date.now() > deadline) throw new Error(`The full canvas never settled while capturing "${name}".`);
    await page.evaluate(() => new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    }));
    const current = await capture();
    identicalRuns = current.hash === previous.hash ? identicalRuns + 1 : 0;
    previous = current;
  }
  const decoded = PNG.sync.read(previous.bytes);
  await testInfo.attach(name + '.png', { body: previous.bytes, contentType: 'image/png' });
  return { bytes: previous.bytes, hash: previous.hash, height: decoded.height, pixels: new Uint8Array(decoded.data), width: decoded.width };
}

function asymmetricPixels(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      data[offset] = (17 + x * 31 + y * 7) % 256;
      data[offset + 1] = (23 + x * 11 + y * 43) % 256;
      data[offset + 2] = (5 + x * 53 + y * 19) % 256;
      data[offset + 3] = 255;
    }
  }
  return data;
}

function transformRgba(input: readonly number[], width: number, height: number, operation: GeometryOperation): number[] {
  const rotated = operation.startsWith('rotate');
  const outputWidth = rotated ? height : width;
  const output = new Array<number>(input.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const targetX = operation === 'flip-horizontal' ? width - 1 - x
        : operation === 'rotate-90-cw' ? height - 1 - y
          : operation === 'rotate-90-ccw' ? y : x;
      const targetY = operation === 'flip-vertical' ? height - 1 - y
        : operation === 'rotate-90-cw' ? x
          : operation === 'rotate-90-ccw' ? width - 1 - x : y;
      const sourceOffset = (y * width + x) * 4;
      const targetOffset = (targetY * outputWidth + targetX) * 4;
      for (let channel = 0; channel < 4; channel += 1) output[targetOffset + channel] = input[sourceOffset + channel]!;
    }
  }
  return output;
}

function transformScalar(input: readonly number[], width: number, height: number, operation: GeometryOperation): number[] {
  const rotated = operation.startsWith('rotate');
  const outputWidth = rotated ? height : width;
  const output = new Array<number>(input.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const targetX = operation === 'flip-horizontal' ? width - 1 - x
        : operation === 'rotate-90-cw' ? height - 1 - y
          : operation === 'rotate-90-ccw' ? y : x;
      const targetY = operation === 'flip-vertical' ? height - 1 - y
        : operation === 'rotate-90-cw' ? x
          : operation === 'rotate-90-ccw' ? width - 1 - x : y;
      output[targetY * outputWidth + targetX] = input[y * width + x]!;
    }
  }
  return output;
}

function cropScalar(input: readonly number[], width: number, x: number, y: number, cropWidth: number, cropHeight: number): number[] {
  const output: number[] = [];
  for (let row = 0; row < cropHeight; row += 1) {
    const start = (y + row) * width + x;
    output.push(...input.slice(start, start + cropWidth));
  }
  return output;
}

async function documentCornerOnScreen(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const workspace = page.locator('#canvas-workspace');
  const box = await workspace.boundingBox();
  const status = await getStatus(page);
  if (!box) throw new Error('Canvas workspace bounds are unavailable.');
  return {
    x: box.x + status.viewport.panX + x * status.viewport.zoom,
    y: box.y + status.viewport.panY + y * status.viewport.zoom,
  };
}

async function installAsymmetricDocument(page: Page, testInfo: TestInfo): Promise<Uint8Array> {
  const width = 7;
  const height = 5;
  const pixels = asymmetricPixels(width, height);
  const psd: Psd = { children: [{ imageData: { data: pixels, width, height }, name: 'RF2 asymmetric' }], imageData: { data: pixels, width, height }, width, height };
  const path = testInfo.outputPath('rf2-asymmetric.psd');
  await writeFile(path, writePsdUint8Array(psd, { noBackground: true }));
  await page.locator('input[type="file"][accept*=".psd"]').setInputFiles(path);
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('rf2-asymmetric');
  await settleRender(page);
  return pixels;
}

async function readRasterState(page: Page): Promise<RasterState> {
  return page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const document = state.document;
    const layer = document?.layers.find((candidate) => candidate.type === 'raster');
    const readback = layer && state.resourceBridge?.readLayerPixels?.(layer);
    if (!document || !layer || !readback) throw new Error('RF2 raster readback unavailable.');
    const maskReadback = layer.hasMask ? state.resourceBridge?.readMaskPixels?.(layer) : null;
    return {
      document: { height: document.height, revision: document.revision, width: document.width },
      history: { redo: state.history.redoStack.length, undo: state.history.undoStack.length },
      layer: {
        id: layer.id, offset: layer.offset, quad: layer.quad ?? null, rotation: layer.rotation,
        size: layer.size, sourceSize: layer.sourceSize, text: layer.text ?? null, vector: layer.vector ?? null,
      },
      pixels: { data: Array.from(readback.data), height: readback.height, width: readback.width },
      mask: maskReadback ? { data: Array.from(maskReadback.data), height: maskReadback.height, width: maskReadback.width } : null,
      selection: document.selection
        ? { data: Array.from(document.selection.data), height: document.selection.height, width: document.selection.width }
        : null,
    };
  });
}

async function installFractionalSelectionAndMask(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { createSelectionFromMask } = await import('/src/model/Selection.ts');
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const document = state.document;
    const layer = document?.layers.find((candidate) => candidate.type === 'raster');
    if (!document || !layer || !state.resourceBridge) throw new Error('RF2 selection fixture unavailable.');
    const selection = Float32Array.from({ length: document.width * document.height }, (_, index) => {
      const x = index % document.width;
      const y = Math.floor(index / document.width);
      return x >= 1 && x < document.width - 1 && y >= 1 && y < document.height - 1 ? ((x + y) % 3) / 2 : 0;
    });
    state.setSelectionDirect(createSelectionFromMask(document.width, document.height, selection), 'RF2 fractional selection');
    state.addLayerMask('white');
    const current = useEditorStore.getState();
    const target = current.document?.layers.find((candidate) => candidate.id === layer.id);
    if (!target) throw new Error('RF2 mask target disappeared.');
    current.resourceBridge?.uploadMask(target.id, target.sourceSize.w, target.sourceSize.h,
      Float32Array.from({ length: target.sourceSize.w * target.sourceSize.h }, (_, index) => ((index * 5) % 11) / 10));
  });
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);
  await settleRender(page);
}

async function chooseImageMenu(page: Page, item: string): Promise<void> {
  await page.getByRole('button', { exact: true, name: 'Image' }).click();
  // A leaf's accessible name carries its shortcut chord after the label
  // ('Image Size… Cmd+Alt+I'); match the whole label plus at most that chord.
  const label = item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const entry = page.getByRole('menu', { name: 'Image' }).getByRole('menuitem', { name: new RegExp(`^${label}(?: \\S+)?$`) });
  await expect(entry).toBeEnabled();
  await entry.click();
  await settleRender(page);
}

async function changeSize(page: Page, title: string, action: string, width: number, height: number): Promise<void> {
  const dialog = page.getByRole('dialog', { name: title });
  await expect(dialog).toBeVisible();
  // The size fields hold a draft until blur/Enter, so a bare fill() followed by a
  // click can race the commit. Enter commits in place (the field prevents the
  // form submit), exactly as the ux2 round corrected for the PSD export case.
  const widthField = dialog.getByRole('spinbutton', { name: 'Width in pixels', exact: true });
  await widthField.fill(width.toString());
  await widthField.press('Enter');
  const heightField = dialog.getByRole('spinbutton', { name: 'Height in pixels', exact: true });
  await heightField.fill(height.toString());
  await heightField.press('Enter');
  await expect(widthField).toHaveValue(width.toString());
  await expect(heightField).toHaveValue(height.toString());
  await dialog.getByRole('button', { name: action, exact: true }).click();
  await expect(dialog).toBeHidden();
  await settleRender(page);
}

test('RF2 whole-document menu flips and quarter-turns preserve exact asymmetric bytes through undo and redo', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await installAsymmetricDocument(page, testInfo);
  await installFractionalSelectionAndMask(page);
  const initial = await readRasterState(page);
  expect(initial.pixels.data).toEqual(Array.from(source));
  expect(initial.selection?.data.some((value) => value > 0 && value < 1)).toBe(true);

  for (const operation of ['flip-horizontal', 'flip-vertical', 'rotate-90-cw', 'rotate-90-ccw'] as const) {
    const before = await readRasterState(page);
    const beforeViewport = (await getStatus(page)).viewport;
    const beforeArtifact = await canvasArtifact(page, testInfo, operation + '-before');
    await chooseImageMenu(page, operation === 'flip-horizontal' ? 'Flip Horizontal'
      : operation === 'flip-vertical' ? 'Flip Vertical'
        : operation === 'rotate-90-cw' ? 'Rotate 90° CW' : 'Rotate 90° CCW');
    await expect.poll(async () => (await readRasterState(page)).document.revision).toBe(before.document.revision + 1);
    const after = await readRasterState(page);
    const afterArtifact = await canvasArtifact(page, testInfo, operation + '-after');
    expect(after.history.redo).toBe(0);
    expect(after.pixels.data).toEqual(transformRgba(before.pixels.data, before.pixels.width, before.pixels.height, operation));
    expect(after.mask?.data).toEqual(transformRgba(before.mask?.data ?? [], before.mask?.width ?? 0, before.mask?.height ?? 0, operation));
    expect(afterArtifact.hash).not.toBe(beforeArtifact.hash);
    expect(after.selection?.data).toEqual(transformScalar(before.selection?.data ?? [], before.selection?.width ?? 0, before.selection?.height ?? 0, operation));
    if (operation.startsWith('rotate')) {
      expect(after.pixels.width).toBe(before.pixels.height);
      expect(after.pixels.height).toBe(before.pixels.width);
      expect(after.selection).toMatchObject({ width: before.selection?.height, height: before.selection?.width });
      const expectedFit = await page.evaluate(async () => {
        const { useEditorStore } = await import('/src/state/editorStore.ts');
        const { fitViewport } = await import('/src/state/slices/viewportSlice.ts');
        const { document, canvasSize } = useEditorStore.getState();
        return fitViewport(document, canvasSize);
      });
      expect((await getStatus(page)).viewport).toEqual(expectedFit);
    } else {
      expect((await getStatus(page)).viewport).toEqual(beforeViewport);
    }
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await readRasterState(page)).history.redo).toBe(1);
    expect({ ...(await readRasterState(page)), history: before.history }).toEqual(before);
    expect((await getStatus(page)).viewport).toEqual(beforeViewport);
    expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, operation + '-undone'), beforeArtifact);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(async () => (await readRasterState(page)).history.undo).toBe(before.history.undo + 1);
    expect(await readRasterState(page)).toEqual(after);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await readRasterState(page)).document.revision).toBe(before.document.revision);
  }
  errors.assertClean();
});

test('RF2 canvas resize keeps a fractional document selection and source/mask bytes intact', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await installAsymmetricDocument(page, testInfo);
  await installFractionalSelectionAndMask(page);
  const before = await readRasterState(page);
  const beforeArtifact = await canvasArtifact(page, testInfo, 'canvas-resize-before');
  await chooseImageMenu(page, 'Canvas Size…');
  await changeSize(page, 'Canvas Size', 'Apply', 9, 8);
  const after = await readRasterState(page);
  expect(after.document).toMatchObject({ width: 9, height: 8 });
  expect(after.pixels).toEqual(before.pixels);
  expect(after.mask).toEqual(before.mask);
  expect(after.layer.sourceSize).toEqual(before.layer.sourceSize);
  expect(after.selection).toMatchObject({ width: 9, height: 8 });
  expect(after.selection?.data.some((value) => value > 0 && value < 1)).toBe(true);
  expect((await canvasArtifact(page, testInfo, 'canvas-resize-after')).hash).not.toBe(beforeArtifact.hash);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readRasterState(page)).document).toEqual(before.document);
  errors.assertClean();
});

test('RF2 image scale and crop to selection update selected dimensions with reversible pixel evidence', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await installAsymmetricDocument(page, testInfo);
  await installFractionalSelectionAndMask(page);
  const beforeScale = await readRasterState(page);
  await chooseImageMenu(page, 'Image Size…');
  await changeSize(page, 'Image Size', 'Scale', 14, 10);
  const scaled = await readRasterState(page);
  expect(scaled.document).toMatchObject({ width: 14, height: 10 });
  expect(scaled.pixels).toMatchObject({ width: 14, height: 10 });
  expect(scaled.selection).toMatchObject({ width: 14, height: 10 });
  expect(scaled.mask).toMatchObject({ width: 14, height: 10 });
  expect(scaled.pixels.data.some((value) => value !== 0)).toBe(true);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readRasterState(page)).document).toEqual(beforeScale.document);
  await settleRender(page);
  expect((await readRasterState(page)).pixels).toEqual(beforeScale.pixels);

  await page.evaluate(async () => {
    const { createSelectionFromMask } = await import('/src/model/Selection.ts');
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    state.setSelectionDirect(createSelectionFromMask(7, 5, Float32Array.from({ length: 35 }, (_, index) => {
      const x = index % 7; const y = Math.floor(index / 7);
      return x >= 1 && x < 6 && y >= 1 && y < 4 ? 1 : 0;
    })), 'RF2 crop selection');
  });
  const beforeCrop = await readRasterState(page);
  await chooseImageMenu(page, 'Crop to Selection');
  const cropDialog = page.getByRole('alertdialog', { name: 'Crop to Selection' });
  await expect(cropDialog).toBeVisible();
  await cropDialog.getByRole('button', { name: 'Crop to Selection', exact: true }).click();
  await expect(cropDialog).toBeHidden();
  await settleRender(page);
  const cropped = await readRasterState(page);
  expect(cropped.document).toMatchObject({ width: 5, height: 3 });
  // Crop changes the document viewport and layer geometry. Raster-family
  // sources remain non-destructively backed by their original resource
  // dimensions; the translated texture is clipped by the new document.
  expect(cropped.pixels).toEqual(beforeCrop.pixels);
  expect(cropped.mask).toEqual(beforeCrop.mask);
  expect(cropped.layer.sourceSize).toEqual(beforeCrop.layer.sourceSize);
  expect(cropped.layer.size).toEqual(beforeCrop.layer.size);
  expect(cropped.layer.offset).toEqual({ x: beforeCrop.layer.offset.x - 1, y: beforeCrop.layer.offset.y - 1 });
  expect(cropped.selection).toMatchObject({ width: 5, height: 3 });
  expect(cropped.selection?.data).toEqual(cropScalar(beforeCrop.selection?.data ?? [], beforeCrop.selection?.width ?? 0, 1, 1, 5, 3));
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readRasterState(page)).document).toEqual(beforeCrop.document);
  const restoredCrop = await readRasterState(page);
  expect(restoredCrop.history).toEqual({ ...beforeCrop.history, redo: 1 });
  expect({ ...restoredCrop, history: beforeCrop.history }).toEqual(beforeCrop);
  errors.assertClean();
});

test('RF2 native Crop tool drag and Enter commit translate the document without baking raster resources', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await installAsymmetricDocument(page, testInfo);
  const before = await readRasterState(page);
  const beforeArtifact = await canvasArtifact(page, testInfo, 'native-crop-before');

  const cropTool = page.getByRole('button', { name: 'Crop tool, shortcut C' });
  await expect(cropTool).toBeVisible();
  await cropTool.click();
  await expect(page.getByLabel('Crop aspect ratio')).toBeVisible();
  await settleRender(page);

  const start = await documentCornerOnScreen(page, 1, 1);
  const end = await documentCornerOnScreen(page, 6, 4);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Apply crop' })).toBeVisible();
  const canvas = page.locator('#canvas-workspace');
  await canvas.focus();
  await expect(canvas).toBeFocused();
  await canvas.press('Enter');
  await expect.poll(async () => (await readRasterState(page)).document.revision).toBe(before.document.revision + 1);
  const cropped = await readRasterState(page);
  expect(cropped.document).toMatchObject({ width: 5, height: 3 });
  expect(cropped.pixels).toEqual(before.pixels);
  expect(cropped.layer.sourceSize).toEqual(before.layer.sourceSize);
  expect(cropped.layer.size).toEqual(before.layer.size);
  expect(cropped.layer.offset).toEqual({ x: before.layer.offset.x - 1, y: before.layer.offset.y - 1 });
  expect((await canvasArtifact(page, testInfo, 'native-crop-after')).hash).not.toBe(beforeArtifact.hash);
  expect(source).toEqual(Uint8Array.from(cropped.pixels.data));

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readRasterState(page)).document).toEqual(before.document);
  const restoredCrop = await readRasterState(page);
  expect(restoredCrop.history).toEqual({ ...before.history, redo: 1 });
  expect({ ...restoredCrop, history: before.history }).toEqual(before);
  errors.assertClean();
});

test('Inspector rotation after a perspective edit rotates the corners once and Undo restores them exactly', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openCompactLayerPanelDocument(page);
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await page.getByRole('treegrid', { name: 'Layers' }).getByRole('row', { name: 'Hero glass card', exact: true }).click();
  await page.getByRole('button', { name: /^Free Transform tool/ }).click();
  const inspector = page.getByRole('button', { name: /^(?:Expand|Collapse) Inspector panel/ });
  if ((await inspector.getAttribute('aria-expanded')) !== 'true') await inspector.click();
  const position = page.getByRole('button', { name: /^Position & transform/ });
  if ((await position.getAttribute('aria-expanded')) !== 'true') await position.click();
  // Install perspective through the native action; this case owns the Inspector's real input path.
  const before = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const layer = state.document?.layers.find((candidate) => candidate.name === 'Hero glass card');
    if (!layer) throw new Error('The perspective layer is missing.');
    state.setLayerCorner(layer.id, 0, { x: layer.offset.x + 13, y: layer.offset.y + 9 });
    const next = useEditorStore.getState();
    return { layer: next.document?.layers.find((candidate) => candidate.id === layer.id), depth: next.history.undoStack.length };
  });
  await settleRender(page);
  const pixels = await fullCanvasArtifact(page, testInfo, 'inspector-perspective-before-angle');
  const angle = page.getByRole('spinbutton', { name: 'Layer rotation degrees', exact: true });
  await angle.fill('30');
  await angle.press('Enter');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(before.depth + 1);
  const rotated = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().document?.layers.find((candidate) => candidate.name === 'Hero glass card');
  });
  expect(rotated?.rotation).toBeCloseTo(Math.PI / 6);
  expect(rotated?.quad).not.toEqual(before.layer?.quad);
  await settleRender(page);
  expect((await fullCanvasArtifact(page, testInfo, 'inspector-perspective-after-angle')).hash).not.toBe(pixels.hash);
  await angle.fill('30');
  await angle.press('Enter');
  expect((await getStatus(page)).history.undoCount).toBe(before.depth + 1);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().document?.layers.find((candidate) => candidate.name === 'Hero glass card');
  })).toEqual(before.layer);
  await settleRender(page);
  expectCanvasArtifactsEqual(await fullCanvasArtifact(page, testInfo, 'inspector-perspective-angle-undo'), pixels);
  errors.assertClean();
});

test('RF2 rotated editable text and vector layers retain a perspective quad and survive save/reopen', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openCompactLayerPanelDocument(page);
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await settleRender(page);

  const workspace = page.locator('#canvas-workspace');
  const workspaceBox = await workspace.boundingBox();
  expect(workspaceBox).not.toBeNull();
  let viewport = (await getStatus(page)).viewport;
  const documentPoint = (x: number, y: number) => ({
    x: workspaceBox!.x + viewport.panX + x * viewport.zoom,
    y: workspaceBox!.y + viewport.panY + y * viewport.zoom,
  });
  const inspectorPanel = page.getByRole('button', { name: /^(?:Expand|Collapse) Inspector panel/ });
  await expect(inspectorPanel).toBeVisible();
  if ((await inspectorPanel.getAttribute('aria-expanded')) !== 'true') await inspectorPanel.click();
  const positionSection = page.getByRole('button', { name: new RegExp('^' + textPlacementCopy.canvasPosition) });
  if ((await positionSection.getAttribute('aria-expanded')) !== 'true') await positionSection.click();

  // Ctrl/Cmd-drag explicitly distorts one corner. Editable raster layers retain
  // their canonical source and display dimensions while the quad becomes the
  // active geometry representation.
  await page.getByRole('treegrid', { name: 'Layers' }).getByRole('row', { name: 'Hero glass card', exact: true }).click();
  await page.getByRole('button', { name: /^Free Transform tool/ }).click();
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('transform');
  const heroBefore = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const layer = state.document?.layers.find((candidate) => candidate.name === 'Hero glass card');
    if (!layer) throw new Error('RF2 hero layer unavailable before quad edit.');
    const source = state.resourceBridge?.readLayerPixels?.(layer);
    if (!source) throw new Error('RF2 hero source unavailable before quad edit.');
    return {
      id: layer.id,
      offset: layer.offset,
      quad: layer.quad ?? null,
      rotation: layer.rotation,
      size: layer.size,
      sourceSize: layer.sourceSize,
      text: layer.text ?? null,
      vector: layer.vector ?? null,
      source: { width: source.width, height: source.height, data: Array.from(source.data) },
    };
  });
  // Take hold of the view at 100%, centred on the corner about to be dragged.
  // The drag is specified in document pixels (13 x 9); an untouched fit renders
  // the editor box at whatever zoom the box allows, which can leave that drag
  // shorter than the transform tool's pointer threshold.
  await page.evaluate(async ({ x, y }) => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    state.setViewport({
      zoom: 1,
      panX: Math.round(state.canvasSize.width / 2 - x),
      panY: Math.round(state.canvasSize.height / 2 - y),
    });
  }, { x: heroBefore.offset.x + 13, y: heroBefore.offset.y + 9 });
  await expect.poll(async () => (await getStatus(page)).viewport.zoom).toBe(1);
  await settleRender(page);
  viewport = (await getStatus(page)).viewport;
  const beforeQuadArtifact = await fullCanvasArtifact(page, testInfo, 'rf2-editable-before-quad');
  const cornerStart = documentPoint(heroBefore.offset.x, heroBefore.offset.y);
  const cornerEnd = documentPoint(heroBefore.offset.x + 13, heroBefore.offset.y + 9);
  const historyBeforeGesture = (await getStatus(page)).history.undoCount;
  await page.mouse.move(cornerStart.x, cornerStart.y);
  await page.mouse.down();
  await page.mouse.move(cornerEnd.x, cornerEnd.y, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(historyBeforeGesture);
  await expect.poll(async () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().document?.layers.find((layer) => layer.name === 'Hero glass card')?.quad ?? null;
  })).toBeNull();
  await settleRender(page);
  expectCanvasArtifactsEqual(await fullCanvasArtifact(page, testInfo, 'rf2-escape-restores-transform'), beforeQuadArtifact);
  await page.keyboard.down('ControlOrMeta');
  await page.mouse.move(cornerStart.x, cornerStart.y);
  await page.mouse.down();
  await page.mouse.move(cornerEnd.x, cornerEnd.y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('ControlOrMeta');
  await expect.poll(async () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return Boolean(useEditorStore.getState().document?.layers.find((layer) => layer.name === 'Hero glass card')?.quad);
  })).toBe(true);
  await settleRender(page);
  const afterQuadArtifact = await fullCanvasArtifact(page, testInfo, 'rf2-editable-after-quad');
  expect(afterQuadArtifact.hash).not.toBe(beforeQuadArtifact.hash);
  const heroAfterQuad = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const layer = state.document?.layers.find((candidate) => candidate.name === 'Hero glass card');
    if (!layer || !layer.quad) throw new Error('RF2 hero quad unavailable after corner edit.');
    const source = state.resourceBridge?.readLayerPixels?.(layer);
    if (!source) throw new Error('RF2 hero source unavailable after quad edit.');
    return {
      id: layer.id,
      offset: layer.offset,
      quad: layer.quad,
      rotation: layer.rotation,
      size: layer.size,
      sourceSize: layer.sourceSize,
      text: layer.text ?? null,
      vector: layer.vector ?? null,
      source: { width: source.width, height: source.height, data: Array.from(source.data) },
    };
  });
  const expectedQuadCorners = [
    { x: heroBefore.offset.x + 13, y: heroBefore.offset.y + 9 },
    { x: heroBefore.offset.x + heroBefore.size.w, y: heroBefore.offset.y },
    { x: heroBefore.offset.x + heroBefore.size.w, y: heroBefore.offset.y + heroBefore.size.h },
    { x: heroBefore.offset.x, y: heroBefore.offset.y + heroBefore.size.h },
  ];
  expect(heroAfterQuad.quad.corners).toEqual(expectedQuadCorners);
  expect(heroAfterQuad.offset).toEqual(heroBefore.offset);
  expect(heroAfterQuad.rotation).toBe(heroBefore.rotation);
  expect(heroAfterQuad.size).toEqual(heroBefore.size);
  expect(heroAfterQuad.sourceSize).toEqual(heroBefore.sourceSize);
  expect(heroAfterQuad.text).toEqual(heroBefore.text);
  expect(heroAfterQuad.vector).toEqual(heroBefore.vector);
  expect(heroAfterQuad.source).toEqual(heroBefore.source);
  const rotation = page.getByRole('spinbutton', { name: 'Layer rotation degrees', exact: true });
  const historyBeforeRotation = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().history.undoStack.length;
  });
  await rotation.fill('30');
  await rotation.press('Enter');
  await expect.poll(async () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().document?.layers.find((layer) => layer.name === 'Hero glass card')?.rotation;
  })).toBeCloseTo(Math.PI / 6);
  await settleRender(page);
  expect((await fullCanvasArtifact(page, testInfo, 'rf2-inspector-rotation-after-perspective')).hash).not.toBe(afterQuadArtifact.hash);
  expect(await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().history.undoStack.length;
  })).toBe(historyBeforeRotation + 1);
  await rotation.fill('30');
  await rotation.press('Enter');
  expect(await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().history.undoStack.length;
  })).toBe(historyBeforeRotation + 1);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const layer = useEditorStore.getState().document?.layers.find((candidate) => candidate.name === 'Hero glass card');
    return { quad: layer?.quad, rotation: layer?.rotation };
  })).toEqual({ quad: heroAfterQuad.quad, rotation: heroAfterQuad.rotation });
  await settleRender(page);
  expectCanvasArtifactsEqual(await fullCanvasArtifact(page, testInfo, 'rf2-inspector-rotation-undo'), afterQuadArtifact);
  await page.getByRole('button', { name: 'Rotate layer right 90 degrees' }).click();
  await expect.poll(async () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const layer = useEditorStore.getState().document?.layers.find((candidate) => candidate.name === 'Hero glass card');
    return layer?.rotation ?? 0;
  })).not.toBe(0);
  await settleRender(page);

  const vectorTool = page.getByRole('button', { name: /Shape tool/ });
  if (await vectorTool.count()) await vectorTool.click();
  else await page.keyboard.press('Shift+P');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('shape');
  const bounds = await workspace.boundingBox();
  const status = await getStatus(page);
  expect(bounds).not.toBeNull();
  const point = (x: number, y: number) => ({ x: bounds!.x + status.viewport.panX + (x + 0.5) * status.viewport.zoom, y: bounds!.y + status.viewport.panY + (y + 0.5) * status.viewport.zoom });
  const shapeStart = point(28, 32);
  const shapeEnd = point(140, 100);
  await page.mouse.move(shapeStart.x, shapeStart.y);
  await page.mouse.down();
  await page.mouse.move(shapeEnd.x, shapeEnd.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).activeLayer?.type).toBe('raster');
  await expect.poll(async () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return Boolean(useEditorStore.getState().document?.layers.some((layer) => layer.vector));
  })).toBe(true);
  await settleRender(page);

  const beforeArtifact = await canvasArtifact(page, testInfo, 'rf2-editable-before-rotate');
  const before = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const document = useEditorStore.getState().document;
    if (!document) throw new Error('RF2 compact document unavailable.');
    return document.layers.map((layer) => ({ id: layer.id, name: layer.name, quad: layer.quad ?? null, text: layer.text ?? null, vector: layer.vector ?? null, sourceSize: layer.sourceSize, size: layer.size }));
  });
  await chooseImageMenu(page, 'Rotate 90° CW');
  const rotatedArtifact = await canvasArtifact(page, testInfo, 'rf2-editable-after-rotate');
  expect(rotatedArtifact.hash).not.toBe(beforeArtifact.hash);
  const rotated = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const document = useEditorStore.getState().document;
    if (!document) throw new Error('RF2 rotated document unavailable.');
    return { dimensions: [document.width, document.height], layers: document.layers.map((layer) => ({ id: layer.id, name: layer.name, quad: layer.quad ?? null, text: layer.text ?? null, vector: layer.vector ?? null, sourceSize: layer.sourceSize, size: layer.size })) };
  });
  expect(rotated.dimensions).toEqual([240, 384]);
  for (const layer of before) {
    const after = rotated.layers.find((candidate) => candidate.id === layer.id);
    expect(after).toBeDefined();
    expect(after?.text).toEqual(layer.text);
    expect(after?.vector).toEqual(layer.vector);
  }
  const beforeHero = before.find((layer) => layer.id === heroBefore.id);
  const rotatedHero = rotated.layers.find((layer) => layer.id === heroBefore.id);
  expect(beforeHero?.quad).not.toBeNull();
  expect(rotatedHero?.quad).not.toBeNull();
  expect(rotatedHero?.sourceSize).toEqual({ w: beforeHero?.sourceSize.h, h: beforeHero?.sourceSize.w });
  expect(rotatedHero?.size).toEqual({ w: beforeHero?.size.h, h: beforeHero?.size.w });
  const expectedRotatedQuad = beforeHero?.quad?.corners
    ? [beforeHero.quad.corners[3], beforeHero.quad.corners[0], beforeHero.quad.corners[1], beforeHero.quad.corners[2]]
      .map((corner) => ({ x: 240 - corner.y, y: corner.x }))
    : null;
  expect(rotatedHero?.quad?.corners).toEqual(expectedRotatedQuad);
  const rotatedHeroSource = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const layer = state.document?.layers.find((candidate) => candidate.name === 'Hero glass card');
    const source = layer ? state.resourceBridge?.readLayerPixels?.(layer) : null;
    return source ? { width: source.width, height: source.height, data: Array.from(source.data) } : null;
  });
  expect(rotatedHeroSource).toEqual({
    width: heroBefore.source.height,
    height: heroBefore.source.width,
    data: transformRgba(heroBefore.source.data, heroBefore.source.width, heroBefore.source.height, 'rotate-90-cw'),
  });

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: PROJECT_LINKED_COPY.saveProjectFile, exact: true }).click();
  const download = await downloadPromise;
  const archivePath = testInfo.outputPath('rf2-rotated-editable.gimpshop');
  await download.saveAs(archivePath);
  const files = unzipSync(new Uint8Array(await readFile(archivePath)));
  const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as { layers: Array<{ quad?: unknown; text?: unknown; vector?: unknown }> };
  expect(manifest.layers.some((layer) => layer.text !== undefined)).toBe(true);
  expect(manifest.layers.some((layer) => layer.vector !== undefined)).toBe(true);
  expect(manifest.layers.some((layer) => layer.quad !== undefined)).toBe(true);

  await page.locator('input[type="file"][accept*=".gimpshop"]').setInputFiles(archivePath);
  await expect(page.getByText('Opened rf2-rotated-editable.gimpshop', { exact: true })).toBeVisible();
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'rf2-editable-reopened'), rotatedArtifact, { maxChangedPixelRatio: 0.01, maxChannelDelta: 4 });
  const reopened = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const document = useEditorStore.getState().document;
    if (!document) throw new Error('RF2 archive did not reopen.');
    return { dimensions: [document.width, document.height], layers: document.layers.map((layer) => ({ id: layer.id, name: layer.name, quad: layer.quad ?? null, text: layer.text ?? null, vector: layer.vector ?? null, sourceSize: layer.sourceSize, size: layer.size })) };
  });
  expect(reopened.dimensions).toEqual(rotated.dimensions);
  expect(reopened.layers.map(({ id: _id, ...layer }) => layer)).toEqual(rotated.layers.map(({ id: _id, ...layer }) => layer));
  expect(before.length).toBe(reopened.layers.length);

  const vectorName = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().document?.layers.find((layer) => layer.vector)?.name ?? null;
  });
  expect(vectorName).not.toBeNull();
  await page.locator(`[data-layer-name="${vectorName!}"]`).click();
  const fillEnabled = page.getByRole('button', { name: 'Fill enabled', exact: true });
  await expect(fillEnabled).toBeVisible();
  const vectorBeforeState = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const layer = state.document?.layers.find((candidate) => candidate.vector);
    if (!layer?.vector) throw new Error('RF2 reopened vector layer unavailable.');
    const source = state.resourceBridge?.readLayerPixels?.(layer);
    if (!source) throw new Error('RF2 reopened vector source unavailable.');
    return {
      vectorGeometry: layer.vector.shapes.map(({ id, path, fill, stroke }) => ({
        id,
        path,
        fill: { color: fill.color, alpha: fill.alpha, gradient: fill.gradient ?? null },
        stroke,
      })),
      fillEnabled: layer.vector.shapes.map(({ fill }) => fill.enabled),
      quad: layer.quad ?? null,
      size: layer.size,
      sourceSize: layer.sourceSize,
      source: { width: source.width, height: source.height, data: Array.from(source.data) },
    };
  });
  const vectorBeforeEdit = await fullCanvasArtifact(page, testInfo, 'rf2-vector-before-reedit');
  await fillEnabled.click();
  await settleRender(page);
  expect((await fullCanvasArtifact(page, testInfo, 'rf2-vector-after-reedit')).hash).not.toBe(vectorBeforeEdit.hash);
  const vectorAfterState = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const layer = state.document?.layers.find((candidate) => candidate.vector);
    if (!layer?.vector) throw new Error('RF2 edited vector layer unavailable.');
    const source = state.resourceBridge?.readLayerPixels?.(layer);
    if (!source) throw new Error('RF2 edited vector source unavailable.');
    return {
      vectorGeometry: layer.vector.shapes.map(({ id, path, fill, stroke }) => ({
        id,
        path,
        fill: { color: fill.color, alpha: fill.alpha, gradient: fill.gradient ?? null },
        stroke,
      })),
      fillEnabled: layer.vector.shapes.map(({ fill }) => fill.enabled),
      quad: layer.quad ?? null,
      size: layer.size,
      sourceSize: layer.sourceSize,
      source: { width: source.width, height: source.height, data: Array.from(source.data) },
    };
  });
  expect(vectorAfterState.vectorGeometry).toEqual(vectorBeforeState.vectorGeometry);
  expect(vectorAfterState.fillEnabled[0]).toBe(!vectorBeforeState.fillEnabled[0]);
  expect(vectorAfterState.fillEnabled.slice(1)).toEqual(vectorBeforeState.fillEnabled.slice(1));
  expect(vectorAfterState.quad).toEqual(vectorBeforeState.quad);
  expect(vectorAfterState.size).toEqual(vectorBeforeState.size);
  expect(vectorAfterState.sourceSize).toEqual(vectorBeforeState.sourceSize);
  expect(vectorAfterState.source).not.toEqual(vectorBeforeState.source);

  const textName = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().document?.layers.find((layer) => layer.text)?.name ?? null;
  });
  expect(textName).not.toBeNull();
  await page.getByRole('treegrid', { name: 'Layers' }).getByRole('row', { name: textName!, exact: true }).click();
  const textInput = page.locator('[data-inspector-primary="text"] textarea[aria-label="Text layer content"]');
  await expect(textInput).toBeVisible();
  const textBeforeEdit = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const layer = state.document?.layers.find((candidate) => candidate.text);
    if (!layer?.text) throw new Error('RF2 reopened text layer unavailable.');
    const source = state.resourceBridge?.readLayerPixels?.(layer);
    if (!source) throw new Error('RF2 reopened text source unavailable.');
    return {
      content: layer.text.content,
      quad: layer.quad ?? null,
      size: layer.size,
      sourceSize: layer.sourceSize,
      source: { width: source.width, height: source.height, data: Array.from(source.data) },
    };
  });
  const textBeforeArtifact = await fullCanvasArtifact(page, testInfo, 'rf2-text-before-reedit');
  await textInput.focus();
  await textInput.press('ControlOrMeta+A');
  await textInput.press('ArrowRight');
  await expect.poll(async () => textInput.evaluate((input) => {
    const textarea = input as HTMLTextAreaElement;
    return { start: textarea.selectionStart, end: textarea.selectionEnd };
  })).toEqual({ start: textBeforeEdit.content.length, end: textBeforeEdit.content.length });
  await page.keyboard.type('!');
  await expect(textInput).toHaveValue(textBeforeEdit.content + '!');
  await textInput.blur();
  await expect.poll(async () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().document?.layers.find((layer) => layer.text)?.text?.content ?? null;
  })).toBe(textBeforeEdit.content + '!');
  await settleRender(page);
  expect((await fullCanvasArtifact(page, testInfo, 'rf2-text-after-reedit')).hash).not.toBe(textBeforeArtifact.hash);
  const textAfterEdit = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const layer = state.document?.layers.find((candidate) => candidate.text);
    if (!layer?.text) throw new Error('RF2 edited text layer unavailable.');
    const source = state.resourceBridge?.readLayerPixels?.(layer);
    if (!source) throw new Error('RF2 edited text source unavailable.');
    return {
      content: layer.text.content,
      quad: layer.quad ?? null,
      size: layer.size,
      sourceSize: layer.sourceSize,
      source: { width: source.width, height: source.height, data: Array.from(source.data) },
    };
  });
  expect(textAfterEdit.content).toBe(textBeforeEdit.content + '!');
  expect(textAfterEdit.quad).toEqual(textBeforeEdit.quad);
  expect(textAfterEdit.size).toEqual(textBeforeEdit.size);
  expect(textAfterEdit.sourceSize).toEqual(textBeforeEdit.sourceSize);
  expect(textAfterEdit.source).not.toEqual(textBeforeEdit.source);
  errors.assertClean();
});
