import { openCompactLayerPanelDocument } from './compact-editor-fixtures';
import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';

import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writePsdUint8Array, type Psd } from 'ag-psd';
import { strFromU8, unzipSync } from 'fflate';
import { PNG } from 'pngjs';

import {
  canvasArtifact,
  collectBrowserErrors,
  expectCanvasArtifactsEqual,
  getStatus,
  mainCanvas,
  openFreshEditor,
  openLayeredSample,
  settleRender,
  sha256,
} from './helpers';

interface ProjectManifest {
  document: {
    selection: { asset: string; feather: number; height: number; width: number } | null;
  };
  layers: Array<{ maskAsset: string | null; rasterAsset: string | null }>;
}

interface WorkspaceClip {
  height: number;
  width: number;
  x: number;
  y: number;
}

interface WorkspaceRaster {
  bytes: Buffer;
  height: number;
  pixels: Uint8Array;
  width: number;
}

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

/**
 * Ceilings for the phases that re-run a whole document's GPU work — a project
 * reopen, a context restore, a compositor render under a patched call stack, a
 * refused import queued behind the open pipeline. Each is sized like the
 * layered-sample open ceiling in `helpers.ts`: the two-core Linux runner draws
 * through SwiftShader, and CI run 35181774551 cut every one of these phases at
 * the 10 s expect default (the reopen at :1065, the restore polls at :1372,
 * the render-stack events at :1464, the PSB refusal at :1627) while the same
 * journeys pass on hardware GL. The assertions are unchanged; only the wait is
 * sized to the slowest supported machine.
 */
const GPU_PHASE_TIMEOUT_MS = 60_000;
/**
 * Exposure fusion reads two full raster layers and writes a third on the CPU.
 * Its poll was sized at 30 s on the Mac; the same run saw `layerCount` still 7
 * at 30 s on the two-core runner (:2221). Six times the hardware ceiling, the
 * upper end of the slowdown CI6 measured for the open phase.
 */
const FUSION_TIMEOUT_MS = 180_000;

function solidPsdPixels(width: number, height: number, color: readonly [number, number, number, number]) {
  const data = new Uint8Array(width * height * 4);

  for (let index = 0; index < data.length; index += 4) {
    data.set(color, index);
  }

  return { data, height, width };
}

function wandBandsPsdPixels(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = x < 8 || (x >= 24 && x < 32)
        ? 0
        : x < 16
          ? 20
          : 255;
      const base = (y * width + x) * 4;
      data.set([value, value, value, 255], base);
    }
  }

  return { data, height, width };
}

function tonalBrushPsdPixels(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  const colors = [
    [220, 40, 30],
    [30, 210, 80],
    [40, 60, 230],
    [230, 190, 30],
  ] as const;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const color = colors[(Math.floor(x / 12) + Math.floor(y / 12)) % colors.length] ?? colors[0];
      const base = (y * width + x) * 4;
      data[base] = color[0];
      data[base + 1] = color[1];
      data[base + 2] = color[2];
      data[base + 3] = x < 12 ? 0 : x < 24 ? 96 : 255;
    }
  }
  return { data, height, width };
}

function psbHeader(): Uint8Array {
  const bytes = new Uint8Array(26);
  bytes.set([0x38, 0x42, 0x50, 0x53], 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(4, 2, false);
  view.setUint16(12, 3, false);
  view.setUint32(14, 1, false);
  view.setUint32(18, 1, false);
  view.setUint16(22, 8, false);
  view.setUint16(24, 3, false);
  return bytes;
}

async function overlayInkPixels(page: Page): Promise<number> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-workspace > canvas.pointer-events-none');
    const pixels = canvas?.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
    let ink = 0;

    for (let index = 3; index < (pixels?.length ?? 0); index += 4) {
      if ((pixels?.[index] ?? 0) > 8) {
        ink += 1;
      }
    }

    return ink;
  });
}

async function documentPointOnScreen(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const workspace = page.locator('#canvas-workspace');
  const box = await workspace.boundingBox();
  const status = await getStatus(page);

  if (!box) {
    throw new Error('Canvas workspace bounds are unavailable.');
  }

  return {
    x: box.x + status.viewport.panX + (x + 0.5) * status.viewport.zoom,
    y: box.y + status.viewport.panY + (y + 0.5) * status.viewport.zoom,
  };
}

/**
 * Maps an exact document COORDINATE (not a pixel center) to screen space.
 * Transform handles live on the layer's geometric corners; the +0.5
 * pixel-center convention of `documentPointOnScreen` is 0.707 document px off
 * the corner, which at a small document's autofit zoom (13.8× for 96×48)
 * exceeds the corner hit radius (9 screen px ÷ zoom ≈ 0.65 document px) and
 * silently turns a perspective grab into the legacy rubber-band scale.
 */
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

async function activeVectorAnchorPoint(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const active = state.document?.layers.find((layer) => layer.id === state.document?.activeLayerId);
    const anchor = active?.vector?.shapes[0]?.path.subpaths[0]?.anchors[0];

    if (!anchor) {
      throw new Error('The active vector anchor is unavailable.');
    }

    return {
      x: Number(anchor.x.toFixed(6)),
      y: Number(anchor.y.toFixed(6)),
    };
  });
}

async function hasActiveVectorAnchor(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const active = state.document?.layers.find((layer) => layer.id === state.document?.activeLayerId);
    return Boolean(active?.vector?.shapes[0]?.path.subpaths[0]?.anchors[0]);
  });
}

async function workspaceScreenshotClip(page: Page): Promise<WorkspaceClip> {
  const workspaceBox = await page.locator('#canvas-workspace').boundingBox();
  const viewport = page.viewportSize();

  if (!workspaceBox || !viewport) {
    throw new Error('Canvas workspace or viewport bounds are unavailable.');
  }

  const x = Math.max(0, Math.floor(workspaceBox.x));
  const y = Math.max(0, Math.floor(workspaceBox.y));

  return {
    height: Math.max(1, Math.min(viewport.height - y, Math.ceil(workspaceBox.y + workspaceBox.height) - y)),
    width: Math.max(1, Math.min(viewport.width - x, Math.ceil(workspaceBox.x + workspaceBox.width) - x)),
    x,
    y,
  };
}

async function captureWorkspaceRaster(page: Page, clip: WorkspaceClip): Promise<WorkspaceRaster> {
  const bytes = await page.screenshot({ animations: 'disabled', clip });
  const decoded = PNG.sync.read(bytes);

  return {
    bytes,
    height: decoded.height,
    pixels: new Uint8Array(decoded.data),
    width: decoded.width,
  };
}

function changedPixelsNear(
  before: WorkspaceRaster,
  after: WorkspaceRaster,
  clip: WorkspaceClip,
  screenPoint: { x: number; y: number },
  radiusCssPixels = 12,
  minimumChannelDelta = 12,
): number {
  expect({ height: after.height, width: after.width }).toEqual({ height: before.height, width: before.width });
  const scaleX = after.width / clip.width;
  const scaleY = after.height / clip.height;
  const centerX = (screenPoint.x - clip.x) * scaleX;
  const centerY = (screenPoint.y - clip.y) * scaleY;
  const radiusX = Math.max(1, radiusCssPixels * scaleX);
  const radiusY = Math.max(1, radiusCssPixels * scaleY);
  const left = Math.max(0, Math.floor(centerX - radiusX));
  const right = Math.min(after.width - 1, Math.ceil(centerX + radiusX));
  const top = Math.max(0, Math.floor(centerY - radiusY));
  const bottom = Math.min(after.height - 1, Math.ceil(centerY + radiusY));
  let changed = 0;

  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const normalizedX = (x - centerX) / radiusX;
      const normalizedY = (y - centerY) / radiusY;
      if (normalizedX * normalizedX + normalizedY * normalizedY > 1) continue;

      const offset = (y * after.width + x) * 4;
      const delta = Math.max(
        Math.abs((after.pixels[offset] ?? 0) - (before.pixels[offset] ?? 0)),
        Math.abs((after.pixels[offset + 1] ?? 0) - (before.pixels[offset + 1] ?? 0)),
        Math.abs((after.pixels[offset + 2] ?? 0) - (before.pixels[offset + 2] ?? 0)),
        Math.abs((after.pixels[offset + 3] ?? 0) - (before.pixels[offset + 3] ?? 0)),
      );

      if (delta >= minimumChannelDelta) changed += 1;
    }
  }

  return changed;
}

test('wand hover preview stays presentation-only and real click keeps the selection behavior', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const pixels = wandBandsPsdPixels(40, 32);
  const psd: Psd = {
    children: [{ imageData: pixels, name: 'Wand bands' }],
    height: pixels.height,
    imageData: pixels,
    width: pixels.width,
  };
  const psdPath = testInfo.outputPath('wand-preview-bands.psd');
  await writeFile(psdPath, writePsdUint8Array(psd, { noBackground: true }));
  await page.locator('input[type="file"][accept*=".psd"]').setInputFiles(psdPath);
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('wand-preview-bands');
  await settleRender(page);

  await page.keyboard.press('w');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('wand');
  const workspace = page.locator('#canvas-workspace');
  const showPreview = page.getByRole('radio', { name: 'Show magic wand tolerance preview' });
  const hidePreview = page.getByRole('radio', { name: 'Hide magic wand tolerance preview' });
  const hardEdges = page.getByRole('radio', { name: 'Use hard magic wand selection edge' });
  const threshold = page.getByRole('slider', { name: 'Magic wand threshold value' });
  await expect(showPreview).toBeChecked();
  await hardEdges.click();
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');

  let seed = await documentPointOnScreen(page, 3, 16);
  const before = await getStatus(page);
  expect(before.selection).toBeNull();
  expect(before.history.undoCount).toBe(0);

  // CDP-backed mouse input exercises the actual pointermove path; no event is
  // dispatched through page.evaluate or element.dispatchEvent.
  await page.mouse.move(seed.x, seed.y);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'true');
  await expect(workspace).toHaveAttribute('data-wand-preview-bounds', '0,0,8,32');
  await expect.poll(() => overlayInkPixels(page)).toBeGreaterThan(0);
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);

  await hidePreview.click();
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
  await page.mouse.move(seed.x + 4, seed.y);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);

  await showPreview.click();
  await page.mouse.move(seed.x + 8, seed.y);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'true');
  await page.keyboard.press('Escape');
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);

  // Real scrub input changes 15 -> 25 while pointer-leave keeps the overlay
  // hidden. Returning to the same seed reveals the recomputed wider region.
  await page.mouse.move(seed.x, seed.y);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'true');
  const thresholdBox = await threshold.boundingBox();
  if (!thresholdBox) throw new Error('Magic wand threshold scrubber bounds are unavailable.');
  await page.mouse.move(thresholdBox.x + thresholdBox.width / 2, thresholdBox.y + thresholdBox.height / 2);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
  await page.mouse.down();
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'true');
  await expect(workspace).toHaveAttribute('data-wand-preview-bounds', '0,0,8,32');
  await page.mouse.move(
    thresholdBox.x + thresholdBox.width / 2 + 40,
    thresholdBox.y + thresholdBox.height / 2,
    { steps: 8 },
  );
  await expect(threshold).toHaveAttribute('aria-valuenow', '25');
  await expect(workspace).toHaveAttribute('data-wand-preview-bounds', '0,0,16,32');
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);
  await page.mouse.up();
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');

  seed = await documentPointOnScreen(page, 3, 16);
  await page.mouse.move(seed.x, seed.y);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'true');
  await expect(workspace).toHaveAttribute('data-wand-preview-bounds', '0,0,16,32');

  await page.getByRole('radio', { name: 'Select all matching pixels' }).click();
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
  seed = await documentPointOnScreen(page, 3, 16);
  await page.mouse.move(seed.x, seed.y);
  await expect(workspace).toHaveAttribute('data-wand-preview-bounds', '0,0,32,32');

  // A captured Space-pan cannot retain the pre-pan preview outside the canvas.
  await page.keyboard.down('Space');
  await page.mouse.down();
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
  await page.mouse.move(seed.x + 20, seed.y + 10);
  await page.mouse.up();
  await page.keyboard.up('Space');

  await page.keyboard.press('b');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('brush');
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
  await page.keyboard.press('w');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('wand');

  seed = await documentPointOnScreen(page, 3, 16);
  await page.mouse.move(seed.x, seed.y);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'true');
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);
  const after = await getStatus(page);
  expect(after.selection?.bounds).toEqual({ x: 0, y: 0, w: 32, h: 32 });
  expect(after.selection).toMatchObject({ feather: 0, height: 32, width: 40 });
  expect(after.history.undoCount).toBe(1);
  await expect(workspace).toHaveAttribute('data-wand-preview-active', 'false');
browserErrors.assertClean();
});

test('bounded inline text keeps document-box geometry while its live draft auto-fits', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    module.useEditorStore.getState().newDocument(320, 180, 'transparent');
    module.useEditorStore.getState().setHubOpen(false);
    module.useEditorStore.getState().addTextLayer({ content: 'Short', position: { x: 24, y: 32 }, boxWidth: 120, boxHeight: 34, overflow: 'auto-fit', fontSize: 30 });
  });
  await settleRender(page);
  const origin = await documentCornerOnScreen(page, 24, 32);
  await page.mouse.dblclick(origin.x + 2, origin.y + 2);
  const editor = page.locator('[data-inline-text-editor="true"] textarea');
  await expect(editor).toBeVisible();
  const before = await editor.evaluate((node) => {
    const preview = node.parentElement?.querySelector<HTMLElement>('[data-inline-text-layout-preview="true"]');
    if (!preview) throw new Error('The inline text layout preview is missing.');
    return { parent: node.parentElement?.parentElement?.getBoundingClientRect(), editor: node.parentElement?.parentElement?.getBoundingClientRect(), preview: preview.getBoundingClientRect(), font: Number.parseFloat(getComputedStyle(preview).fontSize), caret: preview.querySelector('[data-inline-text-caret="true"]')?.getBoundingClientRect() };
  });
  await editor.press('ControlOrMeta+A');
  const selected = await editor.evaluate((node) => ({
    start: (node as HTMLTextAreaElement).selectionStart,
    end: (node as HTMLTextAreaElement).selectionEnd,
    value: (node as HTMLTextAreaElement).value,
  }));
  expect(selected).toEqual({ start: 0, end: 'Short'.length, value: 'Short' });
  // Select-all intentionally hides the caret behind the custom selection.
  // Collapse it through the real textarea key path before inspecting the
  // visual caret, then select again for the replacement draft below.
  await editor.press('ArrowRight');
  await expect(page.locator('[data-inline-text-caret="true"]')).toBeVisible();
  const collapsedCaret = await page.locator('[data-inline-text-caret="true"]').boundingBox();
  await editor.press('ControlOrMeta+A');
  const draft = 'A substantially longer live draft that must auto-fit inside this exact bounded title box';
  await page.keyboard.type(draft);
  await expect(editor).toHaveValue(draft);
  const after = await editor.evaluate((node) => {
    const preview = node.parentElement?.querySelector<HTMLElement>('[data-inline-text-layout-preview="true"]');
    if (!preview) throw new Error('The inline text layout preview is missing.');
    return {
      font: Number.parseFloat(getComputedStyle(preview).fontSize),
      caret: node.parentElement?.querySelector('[data-inline-text-caret="true"]')?.getBoundingClientRect(),
    };
  });
  expect(before.parent?.width).toBeCloseTo((await documentCornerOnScreen(page, 144, 32)).x - origin.x, 0);
  expect(before.editor!.height).toBeCloseTo((await documentCornerOnScreen(page, 24, 66)).y - origin.y, 0);
  expect(before.preview.width).toBeCloseTo(before.editor!.width, 0);
  expect(before.preview.height).toBeCloseTo(before.editor!.height, 0);
  expect(before.parent?.left).toBeCloseTo(origin.x, 0);
  expect(before.parent?.top).toBeCloseTo(origin.y, 0);
  expect(collapsedCaret?.height).toBeGreaterThan(0);
  expect(after.font).toBeLessThan(before.font);
  expect(after.caret?.height).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Commit' }).click();
  await settleRender(page);
  await expect(page.locator('[data-inline-text-layout-preview="true"]')).toHaveCount(0);
  const committed = await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const textModule = await (0, eval)('import("/src/lib/text/text.ts")') as typeof import('@/lib/text/text');
    const layer = module.useEditorStore.getState().document?.layers.find((candidate) => candidate.text);
    if (!layer?.text) return null;
    const pixels = textModule.renderTextToPixels(layer.text, layer.sourceSize.w, layer.sourceSize.h);
    let minX = layer.sourceSize.w;
    let minY = layer.sourceSize.h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < layer.sourceSize.h; y += 1) for (let x = 0; x < layer.sourceSize.w; x += 1) {
      if (pixels[(y * layer.sourceSize.w + x) * 4 + 3] > 0) {
        minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      }
    }
    return { text: layer.text, sourceSize: layer.sourceSize, size: layer.size, rasterBounds: { minX, minY, maxX, maxY } };
  });
  expect(committed?.text.content).toBe(draft);
  expect(committed?.text).toMatchObject({ boxWidth: 120, boxHeight: 34, overflow: 'auto-fit', x: 24, y: 32 });
  expect(committed?.sourceSize).toEqual({ w: 320, h: 180 });
  expect(committed?.size).toEqual({ w: 320, h: 180 });
  expect(committed?.rasterBounds).toEqual(expect.objectContaining({ minX: expect.any(Number), minY: expect.any(Number) }));
  expect(committed!.rasterBounds.minX).toBeGreaterThanOrEqual(24);
  expect(committed!.rasterBounds.minY).toBeGreaterThanOrEqual(32);
  expect(committed!.rasterBounds.maxX).toBeLessThan(24 + 120);
  expect(committed!.rasterBounds.maxY).toBeLessThan(32 + 34);
  browserErrors.assertClean();
});

test('the mounted crop command intersects layout frames and history restores the exact frame set', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const store = module.useEditorStore.getState();
    store.newDocument(100, 50, 'transparent');
    store.setHubOpen(false);
    store.setLayoutFrames([
      { id: 'partial', name: 'Partial', x: 10, y: 5, width: 45, height: 30, columns: 3, gutter: 3, margin: { top: 2, right: 4, bottom: 2, left: 4 }, safeArea: { top: 3, right: 3, bottom: 3, left: 3 }, visible: true },
      { id: 'outside', name: 'Outside', x: 70, y: 5, width: 20, height: 20, columns: 1, gutter: 0, margin: { top: 0, right: 0, bottom: 0, left: 0 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true },
    ]);
  });
  const cropTool = page.getByRole('button', { name: 'Crop tool, shortcut C' });
  await expect(cropTool).toBeVisible();
  await cropTool.click();
  await expect(page.getByLabel('Crop aspect ratio')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Open documents' })).toBeVisible();
  await settleRender(page);
  const start = await documentCornerOnScreen(page, 20, 0);
  const end = await documentCornerOnScreen(page, 60, 45);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Apply crop' })).toBeVisible();
  await page.getByRole('button', { name: 'Apply crop' }).click();
  await expect.poll(() => getStatus(page).then((status) => status.document)).toEqual(expect.objectContaining({ width: 40, height: 45 }));
  const cropped = await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    return module.useEditorStore.getState().document?.layoutFrames;
  });
  expect(cropped).toEqual([expect.objectContaining({ id: 'partial', x: 0, y: 5, width: 35, height: 30 })]);
  await page.keyboard.press('Meta+z');
  await expect.poll(() => getStatus(page).then((status) => status.document)).toEqual(expect.objectContaining({ width: 100, height: 50 }));
  const undone = await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    return module.useEditorStore.getState().document?.layoutFrames;
  });
  expect(undone).toEqual([
    expect.objectContaining({ id: 'partial', x: 10, y: 5, width: 45, height: 30 }),
    expect.objectContaining({ id: 'outside', x: 70, y: 5, width: 20, height: 20 }),
  ]);
  await page.keyboard.press('Meta+Shift+z');
  await expect.poll(() => getStatus(page).then((status) => status.document)).toEqual(expect.objectContaining({ width: 40, height: 45 }));
  const redone = await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    return module.useEditorStore.getState().document?.layoutFrames;
  });
  expect(redone).toEqual([expect.objectContaining({ id: 'partial', x: 0, y: 5, width: 35, height: 30 })]);
  browserErrors.assertClean();
});

test('tonal and effect brushes dispatch from real shortcuts, change pixels, and undo exactly', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const pixels = tonalBrushPsdPixels(96, 48);
  const psd: Psd = {
    children: [{ imageData: pixels, name: 'Tonal brush bands' }],
    height: pixels.height,
    imageData: pixels,
    width: pixels.width,
  };
  const psdPath = testInfo.outputPath('tonal-brush-bands.psd');
  await writeFile(psdPath, writePsdUint8Array(psd, { noBackground: true }));
  await page.locator('input[type="file"][accept*=".psd"]').setInputFiles(psdPath);
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('tonal-brush-bands');

  await page.keyboard.press('m');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('marquee');
  const selectionStart = await documentPointOnScreen(page, 8, 6);
  const selectionEnd = await documentPointOnScreen(page, 88, 42);
  await page.mouse.move(selectionStart.x, selectionStart.y);
  await page.mouse.down();
  await page.mouse.move(selectionEnd.x, selectionEnd.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);

  const tools = [
    { rateLabel: 'Dodge and burn exposure', shortcut: 'o', tool: 'dodgeBurn' },
    { rateLabel: 'Sponge rate', shortcut: 'Shift+o', tool: 'sponge' },
    { rateLabel: 'Blur and sharpen rate', shortcut: 'Shift+u', tool: 'blurSharpen' },
    { rateLabel: 'Smudge rate', shortcut: 'u', tool: 'smudge' },
  ] as const;
  const start = await documentPointOnScreen(page, 20, 24);
  const end = await documentPointOnScreen(page, 76, 24);

  for (const { rateLabel, shortcut, tool } of tools) {
    await page.mouse.move(2, 2);
    await settleRender(page);
    const before = await canvasArtifact(page, testInfo, tool + '-before');
    const undoBefore = (await getStatus(page)).history.undoCount;
    await page.keyboard.press(shortcut);
    await expect.poll(async () => (await getStatus(page)).activeTool).toBe(tool);
    const size = page.getByRole('slider', { exact: true, name: 'Brush size' });
    await size.focus();
    await page.keyboard.press('End');
    const rate = page.getByRole('slider', { exact: true, name: rateLabel });
    await rate.focus();
    await page.keyboard.press('End');
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 12 });
    await page.mouse.up();
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);
    await page.mouse.move(2, 2);
    await settleRender(page);
    const after = await canvasArtifact(page, testInfo, tool + '-after');
    expect(after.hash, tool + ' should change rendered pixels').not.toBe(before.hash);
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore);
    await settleRender(page);
    const undone = await canvasArtifact(page, testInfo, tool + '-undone');
    expectCanvasArtifactsEqual(undone, before);
  }

  browserErrors.assertClean();
});

test('built-in image brush tip paints through the real picker and undo restores exactly', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.getByRole('button', { name: 'Create a quick 1600 by 1000 pixel transparent canvas' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('Untitled');
  await page.keyboard.press('b');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('brush');

  await page.getByRole('button', { name: /^Brush tip: /u }).click();
  await page.getByRole('button', { name: 'Rough Round', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Brush tip: Rough Round' })).toBeVisible();
  const size = page.getByRole('slider', { exact: true, name: 'Brush size' });
  await size.focus();
  await page.keyboard.press('End');

  await page.mouse.move(2, 2);
  await settleRender(page);
  const before = await canvasArtifact(page, testInfo, 'image-tip-before');
  const undoBefore = (await getStatus(page)).history.undoCount;
  const start = await documentPointOnScreen(page, 620, 500);
  const end = await documentPointOnScreen(page, 980, 500);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);
  await page.mouse.move(2, 2);
  await settleRender(page);
  const after = await canvasArtifact(page, testInfo, 'image-tip-after');
  expect(after.hash).not.toBe(before.hash);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'image-tip-undone'), before);
  browserErrors.assertClean();
});

test('radial symmetry paints one real brush drag into deterministic rotational copies', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.getByRole('button', { name: 'Create a quick 1600 by 1000 pixel transparent canvas' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('Untitled');
  await expect.poll(async () => (await getStatus(page)).document?.width).toBe(1600);

  await page.keyboard.press('b');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('brush');
  const symmetryMode = page.getByRole('combobox', { name: 'Symmetry painting mode' });
  await expect(page.getByRole('spinbutton', { name: 'Radial symmetry segments' })).toHaveCount(0);
  await symmetryMode.click();
  await page.getByRole('option', { name: 'Radial', exact: true }).click();

  const segments = page.getByRole('spinbutton', { name: 'Radial symmetry segments' });
  await expect(segments).toHaveAttribute('min', '2');
  await expect(segments).toHaveAttribute('max', '16');
  await segments.fill('4');
  await page.keyboard.press('Enter');
  await expect(segments).toHaveValue('4');
  await expect(segments).toBeInViewport();
  await segments.focus();
  await page.keyboard.press('ArrowUp');
  await expect(segments).toHaveValue('5');
  await page.keyboard.press('ArrowDown');
  await expect(segments).toHaveValue('4');

  const rotationsOnly = page.getByRole('radio', { name: 'Use rotations only' });
  const mirrored = page.getByRole('radio', { name: 'Mirror each radial symmetry segment' });
  await expect(rotationsOnly).toBeChecked();
  await rotationsOnly.focus();
  await page.keyboard.press('ArrowRight');
  await expect(mirrored).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(mirrored).toBeChecked();
  await page.keyboard.press('ArrowLeft');
  await expect(rotationsOnly).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rotationsOnly).toBeChecked();

  const flow = page.getByRole('slider', { exact: true, name: 'Brush flow' });
  await flow.focus();
  await page.keyboard.press('End');
  await expect(flow).toHaveAttribute('aria-valuenow', '100');

  // Capture through the page compositor: this includes the WebGL document and
  // the unchanged radial guide, so only actual paint should differ afterward.
  await page.mouse.move(2, 2);
  await settleRender(page);
  const clip = await workspaceScreenshotClip(page);
  const before = await captureWorkspaceRaster(page, clip);
  const statusBefore = await getStatus(page);
  expect(statusBefore.history.undoCount).toBe(0);

  const dragStart = await documentPointOnScreen(page, 1040, 360);
  const dragEnd = await documentPointOnScreen(page, 1120, 360);
  const expectedDocumentPoints = [
    { x: 1080, y: 360 },
    { x: 940, y: 780 },
    { x: 520, y: 640 },
    { x: 660, y: 220 },
  ];
  const expectedScreenPoints = await Promise.all(
    expectedDocumentPoints.map((point) => documentPointOnScreen(page, point.x, point.y)),
  );
  const untouchedCenter = await documentPointOnScreen(page, 800, 500);

  // CDP-backed mouse input reaches the real pointer pipeline; this test never
  // dispatches an event from page.evaluate or calls an automation paint API.
  await page.mouse.move(dragStart.x, dragStart.y);
  await page.mouse.down();
  await page.mouse.move(dragEnd.x, dragEnd.y, { steps: 8 });
  await page.mouse.up();
  await page.mouse.move(2, 2);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBeGreaterThan(statusBefore.document?.revision ?? 0);
  await settleRender(page);

  let painted = await captureWorkspaceRaster(page, clip);
  await expect.poll(async () => {
    painted = await captureWorkspaceRaster(page, clip);
    return Math.min(...expectedScreenPoints.map((point) => changedPixelsNear(before, painted, clip, point)));
  }, { message: 'Each N=4 radial transform should present visible brush pixels.' }).toBeGreaterThan(20);
  expect(changedPixelsNear(before, painted, clip, untouchedCenter, 10)).toBe(0);
  expect((await getStatus(page)).history.undoCount).toBe(1);

  await testInfo.attach('radial-symmetry-before.png', { body: before.bytes, contentType: 'image/png' });
  await testInfo.attach('radial-symmetry-painted.png', { body: painted.bytes, contentType: 'image/png' });

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.redoCount).toBe(1);
  await settleRender(page);
  const undone = await captureWorkspaceRaster(page, clip);
  for (const point of expectedScreenPoints) {
    expect(changedPixelsNear(before, undone, clip, point)).toBeLessThanOrEqual(2);
  }
  await testInfo.attach('radial-symmetry-undone.png', { body: undone.bytes, contentType: 'image/png' });
  browserErrors.assertClean();
});

test('transform corner and edge drags warp a layer non-destructively and undo exactly', async ({ page }, testInfo) => {
  // Regression spec for an IMP47-found data-loss defect (real-input only —
  // unit suites cannot see it): a quad drag published per-frame previews
  // through the store, then committed with the stale DRAG-START document as
  // `pushCompletedCommand`'s expected predecessor, so the fence silently
  // dropped the command — the warp stuck with NO history entry and Undo
  // could not revert it. Fixed by exact preview-object lineage in
  // `useCanvasInteraction.ts` (the drag-start document is republished as the
  // live predecessor immediately before the commit); the store-level fence
  // semantics are pinned in editorStore.previewCommitPredecessor.test.ts.
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  // A controlled fixture: one 96x48 layer at the origin, so its four transform
  // handles sit at exactly (0,0), (96,0), (96,48), and (0,48) in document space.
  const pixels = tonalBrushPsdPixels(96, 48);
  const psd: Psd = {
    children: [{ imageData: pixels, name: 'Perspective bands' }],
    height: pixels.height,
    imageData: pixels,
    width: pixels.width,
  };
  const psdPath = testInfo.outputPath('perspective-bands.psd');
  await writeFile(psdPath, writePsdUint8Array(psd, { noBackground: true }));
  await page.locator('input[type="file"][accept*=".psd"]').setInputFiles(psdPath);
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('perspective-bands');

  // The tiny fixture opens beyond 1300% zoom, which shrinks the corner hit
  // radius (9 screen px ÷ zoom) below a document pixel. Wait for the real
  // workspace measurement before Actual Size: invoking it against the initial
  // 52×38 placeholder would center the fixture at a negative pan and make the
  // top-left handle miss the canvas entirely.
  await expect.poll(async () => {
    const box = await page.locator('#canvas-workspace').boundingBox();
    return Boolean(box && box.width > 96 && box.height > 48);
  }).toBe(true);
  await page.evaluate(async () => {
    const api = (window as Window & {
      gimpshopAutomation?: { runEditorCommand: (input: { id: string }) => Promise<unknown> };
    }).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.runEditorCommand({ id: 'editor.view.actual-size' });
  });
  await expect.poll(async () => (await getStatus(page)).viewport.zoom).toBe(1);

  // Free Transform moved to the command chord (Cmd/Ctrl+T) when the Text tool
  // took the bare `t` shortcut; the keymap accepts either primary modifier.
  await page.keyboard.press('Control+t');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('transform');

  // The perspective status row renders in the Properties panel, which the
  // Essentials focus dock only shows while its Inspector tab is selected —
  // and inside its collapsed "Position & transform" disclosure.
  await page.getByRole('tab', { name: /^Inspector panel/ }).click();
  const positionSection = page.getByRole('button', { name: /^Position & transform/ });
  if ((await positionSection.getAttribute('aria-expanded')) !== 'true')
    await positionSection.click();
  const perspectiveRow = page.getByText('Perspective active — drag the corners on canvas to adjust');
  await expect(perspectiveRow).toHaveCount(0);

  await page.mouse.move(2, 2);
  await settleRender(page);
  const before = await canvasArtifact(page, testInfo, 'perspective-before');
  const undoBefore = (await getStatus(page)).history.undoCount;

  // Real CDP drag of the top-left corner handle inward: perspective, not scale.
  const topLeft = await documentCornerOnScreen(page, 0, 0);
  const workspaceBox = await page.locator('#canvas-workspace').boundingBox();
  expect(workspaceBox && topLeft.x >= workspaceBox.x && topLeft.y >= workspaceBox.y).toBeTruthy();
  const warpTarget = await documentCornerOnScreen(page, 26, 10);
  await page.mouse.move(topLeft.x, topLeft.y);
  await page.mouse.down();
  await page.mouse.move(warpTarget.x, warpTarget.y, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);

  await page.mouse.move(2, 2);
  await settleRender(page);
  const warped = await canvasArtifact(page, testInfo, 'perspective-after');
  expect(warped.hash, 'a corner drag should change rendered pixels').not.toBe(before.hash);
  await expect(perspectiveRow).toHaveCount(1);

  // Skew: the top edge midpoint slides along its own direction.
  const edgeStart = await documentCornerOnScreen(page, 61, 5);
  const edgeEnd = await documentCornerOnScreen(page, 81, 5);
  await page.mouse.move(edgeStart.x, edgeStart.y);
  await page.mouse.down();
  await page.mouse.move(edgeEnd.x, edgeEnd.y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 2);
  await page.mouse.move(2, 2);
  await settleRender(page);
  const skewed = await canvasArtifact(page, testInfo, 'perspective-skewed');
  expect(skewed.hash, 'an edge drag should change rendered pixels again').not.toBe(warped.hash);

  // Both edits are non-destructive: two Undos restore the original frame exactly.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'perspective-undone-once'), warped);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'perspective-undone'), before);
  await expect(perspectiveRow).toHaveCount(0);

  browserErrors.assertClean();
});

test('a warped styled layer keeps history, and Reset clears the perspective', async ({ page }, testInfo) => {
  // Same predecessor-fence regression class as the corner-drag spec above;
  // green since the quad commit republishes its drag-start document.
  // Five presented-frame captures of a styled quad through SwiftShader: CI run
  // 35181774551 reached the Reset step at 132 s on the two-core runner.
  test.slow();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  // This journey needs the Layers treegrid and the Properties panel (the
  // perspective row and Reset control) on screen at once; the Essentials
  // focus dock shows one panel at a time, so run it in the Pro split dock.
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  // The dock-width change lands before its ResizeObserver publishes the new
  // canvas size. Fit only after that measurement so every document corner is
  // genuinely pointable inside the reduced Pro workspace.
  await settleRender(page);
  await page.evaluate(async () => {
    const api = (window as Window & {
      gimpshopAutomation?: { runEditorCommand: (input: { id: string }) => Promise<unknown> };
    }).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.runEditorCommand({ id: 'editor.view.fit-on-screen' });
  });
  await settleRender(page);
  // The perspective row and Reset control live inside the Properties panel's
  // collapsed "Position & transform" disclosure.
  const positionSection = page.getByRole('button', { name: /^Position & transform/ });
  if ((await positionSection.getAttribute('aria-expanded')) !== 'true')
    await positionSection.click();

  const list = page.getByRole('treegrid', { name: 'Layers' });
  const perspectiveRow = page.getByText('Perspective active — drag the corners on canvas to adjust');

  // "Hero glass card" is a 640x360 layer at (170,150) carrying a drop shadow
  // and stroke, so this proves that the layer-style path follows the quad.
  const name = 'Hero glass card';
  await list.getByRole('row', { name, exact: true }).click();
  // The focused Layers treegrid intentionally owns its local keyboard model,
  // so choose the tool through a real toolbar click instead of expecting the
  // global chord to cross that shortcut boundary.
  await page.getByRole('button', { name: /^Free Transform tool/ }).click();
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('transform');
  await page.mouse.move(2, 2);
  await settleRender(page);

  const before = await canvasArtifact(page, testInfo, name + '-before');
  const undoBefore = (await getStatus(page)).history.undoCount;
  const from = await documentCornerOnScreen(page, 170, 150);
  const to = await documentCornerOnScreen(page, 250, 205);
  const workspaceBox = await page.locator('#canvas-workspace').boundingBox();
  expect(
    workspaceBox
      && from.x >= workspaceBox.x
      && from.x <= workspaceBox.x + workspaceBox.width
      && from.y >= workspaceBox.y
      && from.y <= workspaceBox.y + workspaceBox.height,
    name + ' transform handle must be pointable inside the workspace',
  ).toBeTruthy();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // This topology case asserts the committed warp; the corner/edge case above
  // retains interpolated gestures. One captured move avoids unused preview renders.
  await page.mouse.move(to.x, to.y);
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);
  await page.mouse.move(2, 2);
  await settleRender(page);
  expect((await getStatus(page)).activeLayer).toMatchObject({ name, hasMask: false, styleCount: 3 });

  let warped = await canvasArtifact(page, testInfo, name + '-warped');
  await expect.poll(async () => {
    warped = await canvasArtifact(page, testInfo, name + '-warped-presented');
    return warped.hash;
  }, { message: name + ' should present pixels through the warp' }).not.toBe(before.hash);
  await expect(perspectiveRow).toHaveCount(1);

  // Reset clears the perspective as a separate reversible step.
  await page.getByRole('button', { name: 'Reset layer transform' }).first().click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 2);
  await settleRender(page);
  await expect(perspectiveRow).toHaveCount(0);

  // Undo the reset, then the warp: the original frame returns byte-identically.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore);
  await settleRender(page);
  await expect(perspectiveRow).toHaveCount(0);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, name + '-undone'), before);

  browserErrors.assertClean();
});

test('a masked Screen warp preserves the isolated backdrop across Reset and Undo', async ({ page }, testInfo) => {
  // Regression for a GPU sampler-state leak found while closing the quad
  // history defect. Texture.setFilter binds unit 0; changing a linked mask
  // between NEAREST and LINEAR after the backdrop was bound made the Screen
  // shader sample the opaque mask as uBase, turning this isolated group black.
  // Five masked-Screen captures through SwiftShader: CI run 35181774551 cut this
  // journey at 132 s on the two-core runner.
  test.slow();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await settleRender(page);
  await page.evaluate(async () => {
    const api = (window as Window & {
      gimpshopAutomation?: { runEditorCommand: (input: { id: string }) => Promise<unknown> };
    }).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.runEditorCommand({ id: 'editor.view.fit-on-screen' });
  });
  await settleRender(page);

  const positionSection = page.getByRole('button', { name: /^Position & transform/ });
  if ((await positionSection.getAttribute('aria-expanded')) !== 'true')
    await positionSection.click();

  const name = 'Screen light blooms';
  await page.getByRole('treegrid', { name: 'Layers' }).getByRole('row', { name, exact: true }).click();
  await page.getByRole('button', { name: /^Free Transform tool/ }).click();
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('transform');
  await page.mouse.move(2, 2);
  await settleRender(page);

  expect((await getStatus(page)).activeLayer).toMatchObject({
    blendMode: 'screen',
    effectCount: 1,
    hasMask: true,
    name,
  });
  const before = await canvasArtifact(page, testInfo, name + '-before');
  const undoBefore = (await getStatus(page)).history.undoCount;
  const from = await documentCornerOnScreen(page, 0, 0);
  const to = await documentCornerOnScreen(page, 150, 90);
  const workspaceBox = await page.locator('#canvas-workspace').boundingBox();
  expect(
    workspaceBox
      && from.x >= workspaceBox.x
      && from.x <= workspaceBox.x + workspaceBox.width
      && from.y >= workspaceBox.y
      && from.y <= workspaceBox.y + workspaceBox.height,
    name + ' transform handle must be pointable inside the workspace',
  ).toBeTruthy();

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // This topology case asserts the committed warp; the corner/edge case above
  // retains interpolated gestures. One captured move avoids unused preview renders.
  await page.mouse.move(to.x, to.y);
  await page.mouse.up();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);
  await page.mouse.move(2, 2);
  await settleRender(page);
  await expect(page.getByText('Perspective active — drag the corners on canvas to adjust')).toHaveCount(1);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, name + '-warped'), before);

  await page.getByRole('button', { name: 'Reset layer transform' }).first().click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 2);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, name + '-reset'), before);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore + 1);
  await settleRender(page);
  await expect(page.getByText('Perspective active — drag the corners on canvas to adjust')).toHaveCount(1);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, name + '-reset-undone'), before);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(undoBefore);
  await settleRender(page);
  await expect(page.getByText('Perspective active — drag the corners on canvas to adjust')).toHaveCount(0);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, name + '-warp-undone'), before);

  browserErrors.assertClean();
});

test('sample, comparison, mode toggle, and project roundtrip preserve the rendered document', async ({ page }, testInfo) => {
  // Two document opens and five captures: CI run 35181774551 reached the
  // reopen at ~110 s on the two-core runner and was cut at 133 s.
  test.slow();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);

  const blank = await canvasArtifact(page, testInfo, 'empty-editor');
  await openLayeredSample(page);

  const status = await getStatus(page);
  expect(status.document).toMatchObject({ name: 'Layered sample project', width: 1600, height: 1000 });
  expect(status.structure).toMatchObject({ layerCount: 7, maskCount: 1 });
  expect(status.structure.effectCount).toBeGreaterThan(0);

  const canonical = await canvasArtifact(page, testInfo, 'sample-after');
  expect(canonical.hash).not.toBe(blank.hash);

  await page.getByRole('button', { name: 'Compare effects' }).click();
  await expect(page.locator('#canvas-workspace')).toHaveAttribute('data-effect-comparison-active', 'true');
  await settleRender(page);
  const comparison = await canvasArtifact(page, testInfo, 'sample-before-after-comparison');
  expect(comparison.hash).not.toBe(canonical.hash);

  await page.keyboard.press('Escape');
  await expect(page.locator('#canvas-workspace')).toHaveAttribute('data-effect-comparison-active', 'false');
  await settleRender(page);
  const comparisonClosed = await canvasArtifact(page, testInfo, 'sample-comparison-closed');
  expectCanvasArtifactsEqual(comparisonClosed, canonical);

  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect.poll(async () => (await getStatus(page)).experienceMode).toBe('pro');
  await settleRender(page);
  const proMode = await canvasArtifact(page, testInfo, 'sample-pro-mode');
  expectCanvasArtifactsEqual(proMode, canonical);

  await page.keyboard.press('Control+a');
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);

  const downloadPromise = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  const download = await downloadPromise;
  const projectPath = testInfo.outputPath('layered-sample.gimpshop');
  await download.saveAs(projectPath);
  const archive = new Uint8Array(await readFile(projectPath));
  const files = unzipSync(archive);
  const manifestBytes = files['manifest.json'];
  expect(manifestBytes).toBeDefined();
  const manifest = JSON.parse(strFromU8(manifestBytes)) as ProjectManifest;
  const rasterAssets = manifest.layers.flatMap((layer) => layer.rasterAsset ? [layer.rasterAsset] : []);
  const maskAssets = manifest.layers.flatMap((layer) => layer.maskAsset ? [layer.maskAsset] : []);
  const selectionAsset = manifest.document.selection?.asset;

  expect(rasterAssets).toHaveLength(5);
  expect(maskAssets).toHaveLength(1);
  expect(selectionAsset).toBe('selection.png');
  expect(manifest.document.selection).toMatchObject({ width: 1600, height: 1000, feather: 0 });

  for (const path of [...rasterAssets, ...maskAssets, selectionAsset ?? '']) {
    const bytes = files[path];
    expect(bytes, path + ' should be present in the project archive').toBeDefined();
    expect(bytes.subarray(0, PNG_SIGNATURE.length), path + ' should be a PNG').toEqual(PNG_SIGNATURE);
  }

  await page.locator('input[type="file"][accept*=".gimpshop"]').setInputFiles(projectPath);
  // The reopen is a second document-open phase: five raster decodes and the
  // first composite, under the same ceiling class as `openLayeredSample`.
  await expect(page.getByText('Opened ' + basename(projectPath), { exact: true }))
    .toBeVisible({ timeout: GPU_PHASE_TIMEOUT_MS });
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);
  await settleRender(page);
  const reopened = await canvasArtifact(page, testInfo, 'sample-project-reopened');
  expectCanvasArtifactsEqual(reopened, canonical, { maxChangedPixelRatio: 0.005, maxChannelDelta: 3 });
  expect(await mainCanvas(page).getAttribute('data-effect-comparison-active')).toBe('false');

  await testInfo.attach('artifact-hashes.json', {
    body: Buffer.from(JSON.stringify({
      archive: sha256(archive),
      beforeEffects: comparison.hash,
      empty: blank.hash,
      reopened: reopened.hash,
      sample: canonical.hash,
    }, null, 2) + '\n'),
    contentType: 'application/json',
  });
  browserErrors.assertClean();
});

test('layer panel multi-select uses real modifiers, keyboard extension, and one native batch drag', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openCompactLayerPanelDocument(page);

  const list = page.getByRole('treegrid', { name: 'Layers' });
  const headline = list.getByRole('row', { name: 'Editable headline text', exact: true });
  const hero = list.getByRole('row', { name: 'Hero glass card', exact: true });
  const blooms = list.getByRole('row', { name: 'Screen light blooms', exact: true });
  const annotation = list.getByRole('row', { name: 'Annotation dots', exact: true });
  const layerRows = page.locator('[role="row"][data-layer-id]');
  const headlineRow = page.locator('[role="row"][data-layer-name="Editable headline text"]');
  const annotationRow = page.locator('[role="row"][data-layer-name="Annotation dots"]');
  const selectedNames = async () => layerRows.evaluateAll((rows) => (
    rows
      .filter((row) => row.getAttribute('aria-selected') === 'true')
      .map((row) => row.getAttribute('aria-label'))
  ));

  await expect(list).toHaveAttribute('aria-multiselectable', 'true');
  await headline.click();
  await expect(headline).toHaveAttribute('aria-selected', 'true');
  expect(await selectedNames()).toEqual(['Editable headline text']);

  // These are Playwright/CDP-backed modifier inputs. No DOM click or drag
  // event is synthesized from page.evaluate.
  await hero.click({ modifiers: ['Shift'] });
  await expect(headline).toHaveAttribute('aria-selected', 'true');
  await expect(hero).toHaveAttribute('aria-selected', 'true');
  expect(await selectedNames()).toEqual(['Editable headline text', 'Hero glass card']);

  await hero.focus();
  await hero.press('Shift+ArrowDown');
  await expect(blooms).toHaveAttribute('aria-selected', 'true');
  await expect(blooms).toHaveAttribute('tabindex', '0');
  expect(await selectedNames()).toEqual([
    'Editable headline text',
    'Hero glass card',
    'Screen light blooms',
  ]);

  await hero.click({ modifiers: ['Meta'] });
  await expect(hero).toHaveAttribute('aria-selected', 'false');
  await expect(headline).toHaveAttribute('aria-selected', 'true');
  await expect(blooms).toHaveAttribute('aria-selected', 'true');
  expect(await selectedNames()).toEqual(['Editable headline text', 'Screen light blooms']);

  await hero.focus();
  await hero.press('Control+Space');
  expect(await selectedNames()).toEqual([
    'Editable headline text',
    'Hero glass card',
    'Screen light blooms',
  ]);
  await hero.press('Control+Space');
  expect(await selectedNames()).toEqual(['Editable headline text', 'Screen light blooms']);

  const opacitySlider = page.getByRole('slider', { name: 'Opacity for 2 selected layers', exact: true });
  // The readout beside this slider is a pointer affordance now, not a second slider: the
  // pair used to publish two adjacent focusable controls with one name (h4-3). The slider
  // carries the value for assistive technology; the readout carries it on screen.
  const opacityReadout = page.locator('[data-scrub-readout="Opacity for 2 selected layers"]');
  await expect(opacitySlider).toHaveAttribute('aria-valuetext', 'Mixed');
  await expect(opacityReadout).toHaveText('Mixed');
  await expect(opacityReadout).toHaveAttribute('aria-hidden', 'true');
  await opacitySlider.focus();
  const beforeOpacity = Number(await opacitySlider.getAttribute('aria-valuenow'));
  await opacitySlider.press('ArrowLeft');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await expect(opacitySlider).toHaveAttribute('aria-valuenow', (beforeOpacity - 1).toString());
  await expect(opacitySlider).toHaveAttribute('aria-valuetext', (beforeOpacity - 1).toString() + '%');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Undo Change layer opacity/ }).click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await expect(opacitySlider).toHaveAttribute('aria-valuenow', beforeOpacity.toString());
  await expect(opacitySlider).toHaveAttribute('aria-valuetext', 'Mixed');
  await expect(opacityReadout).toHaveText('Mixed');
  expect(await selectedNames()).toEqual(['Editable headline text', 'Screen light blooms']);

  const order = async () => layerRows.evaluateAll((rows) => (
    rows.map((row) => row.getAttribute('aria-label'))
  ));
  expect(await order()).toEqual([
    'Cinematic grade',
    'Live design stack',
    'Annotation dots',
    'Editable headline text',
    'Hero glass card',
    'Screen light blooms',
    'Base gradient plate',
  ]);
  expect((await getStatus(page)).history.undoCount).toBe(0);

  const sourceBox = await headline.boundingBox();
  const targetBox = await annotation.boundingBox();
  if (!sourceBox || !targetBox) {
    throw new Error('Layer rows must have mounted bounds before native drag input.');
  }

  await headline.dragTo(annotation, {
    sourcePosition: { x: Math.min(80, sourceBox.width - 4), y: sourceBox.height / 2 },
    targetPosition: { x: Math.min(80, targetBox.width - 4), y: 2 },
  });
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await expect.poll(order).toEqual([
    'Cinematic grade',
    'Live design stack',
    'Editable headline text',
    'Screen light blooms',
    'Annotation dots',
    'Hero glass card',
    'Base gradient plate',
  ]);
  await expect(headline).toHaveAttribute('aria-selected', 'true');
  await expect(blooms).toHaveAttribute('aria-selected', 'true');
  expect(await selectedNames()).toEqual(['Editable headline text', 'Screen light blooms']);

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Undo Reorder layer/ }).click();
  await expect.poll(async () => (await getStatus(page)).history.redoCount).toBe(1);
  await expect.poll(order).toEqual([
    'Cinematic grade',
    'Live design stack',
    'Annotation dots',
    'Editable headline text',
    'Hero glass card',
    'Screen light blooms',
    'Base gradient plate',
  ]);
  await expect(headline).toHaveAttribute('aria-selected', 'true');
  await expect(blooms).toHaveAttribute('aria-selected', 'true');
  expect(await selectedNames()).toEqual(['Editable headline text', 'Screen light blooms']);

  await expect(headline.getByRole('button', { name: 'Hide 2 selected layers' })).toBeVisible();
  await headline.click({ button: 'right' });
  expect(await selectedNames()).toEqual(['Editable headline text', 'Screen light blooms']);
  await expect(headlineRow).toHaveAttribute('tabindex', '0');
  await expect(page.getByRole('menuitem', { name: 'Rename', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Duplicate 2 Selected Layers', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Delete 2 Selected Layers', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Hide 2 Selected Layers', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Lock 2 Selected Layers', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Groups', exact: true }).hover();
  await expect(page.getByRole('menuitem', { name: 'Group 2 Selected Layers', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await headline.click({ button: 'right' });
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role="menu"]') !== null)).toBe(true);
  await page.getByRole('menuitem', { name: 'Hide 2 Selected Layers', exact: true }).click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  expect(await selectedNames()).toEqual(['Editable headline text', 'Screen light blooms']);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Undo Hide layer/ }).click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);

  await annotation.click({ button: 'right' });
  expect(await selectedNames()).toEqual(['Annotation dots']);
  await expect(annotationRow).toHaveAttribute('tabindex', '0');
  await expect(page.getByRole('menuitem', { name: 'Rename', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Duplicate', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Delete', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Hide', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Lock', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Groups', exact: true }).hover();
  await expect(page.getByRole('menuitem', { name: 'Group layer', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role="menu"]') !== null)).toBe(true);
  await page.keyboard.press('Escape');

  const group = list.getByRole('row', { name: 'Live design stack', exact: true });
  await group.getByRole('button', { name: 'Collapse group' }).click();
  await expect(annotation).toHaveCount(0);
  const visibleTabStops = page.locator('[role="row"][data-layer-id][tabindex="0"]');
  await expect(visibleTabStops).toHaveCount(1);
  await visibleTabStops.first().focus();
  await expect(visibleTabStops.first()).toBeFocused();
  await group.getByRole('button', { name: 'Expand group' }).click();
  await expect(annotation).toBeVisible();
  await expect(annotation).toHaveAttribute('tabindex', '0');

  const layerSearch = page.getByRole('searchbox', { name: 'Search layers' });
  await layerSearch.fill('Hero glass card');
  await expect(annotation).toHaveCount(0);
  await expect(visibleTabStops).toHaveCount(1);
  await visibleTabStops.first().focus();
  await expect(visibleTabStops.first()).toBeFocused();
  await layerSearch.fill('');
  await expect(annotation).toBeVisible();
  await expect(annotation).toHaveAttribute('tabindex', '0');
  browserErrors.assertClean();
});

test('document tabs preserve layered pixels and require confirmation before closing dirty work', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await settleRender(page);

  const sample = await canvasArtifact(page, testInfo, 'tabs-layered-sample');
  const tabs = page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab');
  await expect(tabs).toHaveCount(1);
  await expect(page.getByRole('tab', { name: 'Layered sample project' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'Create a new blank document tab' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.name, { timeout: 30_000 }).toBe('Untitled');
  await expect(tabs).toHaveCount(2);
  await expect(page.getByRole('tab', { name: 'Untitled, unsaved changes' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Add raster layer' }).click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(2);
  await settleRender(page);
  const blank = await canvasArtifact(page, testInfo, 'tabs-new-blank');
  expect(blank.hash).not.toBe(sample.hash);

  await page.getByRole('tab', { name: 'Layered sample project' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.name, { timeout: 30_000 }).toBe('Layered sample project');
  await settleRender(page);
  const restoredSample = await canvasArtifact(page, testInfo, 'tabs-restored-layered-sample');
  expectCanvasArtifactsEqual(restoredSample, sample, { maxChangedPixelRatio: 0.005, maxChannelDelta: 3 });

  await page.getByRole('tab', { name: 'Untitled, unsaved changes' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.name, { timeout: 30_000 }).toBe('Untitled');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
  await expect.poll(async () => (await getStatus(page)).history.redoCount).toBe(1);
  // Closing a dirty tab now routes through the themed Radix CloseDocumentDialog
  // (the former native window.confirm was removed). Cancelling keeps the tab; the
  // dialog is activated by keyboard because Radix absorbs the first synthetic
  // pointer event that arrives while the dialog is still animating in.
  await page.getByRole('button', { name: 'Close Untitled, unsaved changes' }).click();
  const firstCloseDialog = page.getByRole('alertdialog', { name: 'Close Document' });
  await expect(firstCloseDialog).toBeVisible();
  await expect(firstCloseDialog).toContainText('Untitled');
  await firstCloseDialog.getByRole('button', { name: 'Cancel', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(firstCloseDialog).toBeHidden();
  await expect(tabs).toHaveCount(2);

  await page.getByRole('button', { name: 'Close Untitled, unsaved changes' }).click();
  const secondCloseDialog = page.getByRole('alertdialog', { name: 'Close Document' });
  await expect(secondCloseDialog).toBeVisible();
  await expect(secondCloseDialog).toContainText('Unsaved changes will be lost');
  await secondCloseDialog.getByRole('button', { name: 'Close without saving' }).focus();
  await page.keyboard.press('Enter');
  await expect(secondCloseDialog).toBeHidden();
  await expect(tabs).toHaveCount(1);
  await expect.poll(async () => (await getStatus(page)).document?.name, { timeout: 30_000 }).toBe('Layered sample project');
  await expect(tabs.first()).toBeFocused();
  browserErrors.assertClean();
});

test('an exact raw checkpoint restores WebGL pixels and GPU-backed history after context loss', async ({ page }, testInfo) => {
  // The restore re-uploads eight layers' raw checkpoint through SwiftShader:
  // CI run 35181774551 was 105 s into this journey when the 10 s poll cut it.
  test.slow();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  await page.getByRole('button', { name: 'Layer', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Duplicate Layer…' }).click();
  await page.getByRole('dialog', { name: 'Duplicate Layer' }).getByRole('button', { name: 'Duplicate', exact: true }).click();
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(8);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await settleRender(page);
  const beforeLoss = await canvasArtifact(page, testInfo, 'raw-checkpoint-before-context-loss');

  // CanvasView snapshots after 2.5 seconds of committed-state quiet. Keep a
  // small margin so this exercises the exact all-resource checkpoint path.
  await page.waitForTimeout(3_100);
  const extensionAvailable = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-workspace > canvas');
    const gl = canvas?.getContext('webgl2');
    return Boolean(gl?.getExtension('WEBGL_lose_context'));
  });
  expect(extensionAvailable).toBe(true);

  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-workspace > canvas');
    const gl = canvas?.getContext('webgl2');
    const extension = gl?.getExtension('WEBGL_lose_context');

    if (!extension) {
      throw new Error('WEBGL_lose_context is unavailable.');
    }

    extension.loseContext();
    window.setTimeout(() => extension.restoreContext(), 100);
  });

  await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 15_000 });
  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount, { timeout: GPU_PHASE_TIMEOUT_MS })
    .toBe(8);
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount, { timeout: GPU_PHASE_TIMEOUT_MS })
    .toBe(1);
  await settleRender(page);
  const afterRestore = await canvasArtifact(page, testInfo, 'raw-checkpoint-after-context-restore');
  expectCanvasArtifactsEqual(afterRestore, beforeLoss, { maxChangedPixelRatio: 0.001, maxChannelDelta: 2 });

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(7);
  await expect.poll(async () => (await getStatus(page)).history.redoCount).toBe(1);
  browserErrors.assertClean();
});

test('a real WebGL loss can occur inside the compositor render call stack', async ({ page }) => {
  // The patched render must run once through SwiftShader before the events
  // exist: CI run 35181774551 cut the 10 s events poll at 63 s into this journey.
  test.slow();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await settleRender(page);
  // The mounted CanvasView keeps this checkpoint path available during restore.
  await page.waitForTimeout(3_100);
  const waitForRenderer = () => expect.poll(() => page.evaluate(() => new Promise<boolean>((settle) => {
    const fallback = window.setTimeout(() => settle(false), 100);
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: {
        kind: 'status',
        ownerToken: 'a180-status',
        settle: (value: { rendererHealthy: boolean }) => {
          window.clearTimeout(fallback);
          settle(value.rendererHealthy);
        },
      },
    }));
  })), { timeout: 30_000 }).toBe(true);

  const waiterLeaseToken = await page.evaluate(async () => {
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const original = Compositor.prototype.render;
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-workspace > canvas');
    const gl = canvas?.getContext('webgl2');
    const extension = gl?.getExtension('WEBGL_lose_context');
    if (!canvas || !extension) throw new Error('WEBGL_lose_context is unavailable.');
    const events: string[] = [];
    let waiterSettlements = 0;
    canvas.addEventListener('webglcontextlost', () => {
      events.push('waiter:context-lost');
      window.setTimeout(() => extension.restoreContext(), 100);
    }, { once: true });
    Compositor.prototype.render = function loseContextAfterRender(...args) {
      Compositor.prototype.render = original;
      window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
        detail: { kind: 'status', ownerToken: 'a180-waiter', settle: (value: { waiters: number }) => {
          events.push(value.waiters === 1 ? 'waiter:pending-before-render' : 'waiter:missing-before-render');
        } },
      }));
      const result = original.apply(this, args);
      events.push('waiter:after-original-render');
      extension.loseContext();
      events.push('waiter:after-lose-context-call');
      queueMicrotask(() => window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
        detail: { kind: 'status', ownerToken: 'a180-waiter', settle: (value: { proof: boolean; pendingCapture: boolean; waiters: number }) => {
          events.push(value.proof || value.pendingCapture || value.waiters !== 0 ? 'waiter:post-render-protocol-live' : 'waiter:post-render-protocol-revoked');
        } },
      })));
      return result;
    };
    Object.defineProperty(window, '__a180SameStackLoss', {
      configurable: true,
      value: {
        events,
        get waiterSettlements() { return waiterSettlements; },
        restore() {
          Compositor.prototype.render = original;
          delete (window as Window & { __a180SameStackLoss?: unknown }).__a180SameStackLoss;
        },
      },
    });
    const shown = await new Promise<{ code: string; leaseToken?: string }>((settle) => {
      window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
        detail: { kind: 'show', ownerToken: 'a180-waiter', settle },
      }));
    });
    if (shown.code !== 'shown' || !shown.leaseToken) throw new Error('The waiter preview was not shown.');
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: { kind: 'await', ownerToken: 'a180-waiter', leaseToken: shown.leaseToken, settle: (value: unknown) => {
        waiterSettlements += 1;
        events.push(value === null ? 'waiter:null' : 'waiter:frame');
      } },
    }));
    return shown.leaseToken;
  });

  await expect.poll(() => page.evaluate(() => (
    (window as Window & { __a180SameStackLoss?: { events: string[] } }).__a180SameStackLoss?.events
  )), { timeout: GPU_PHASE_TIMEOUT_MS }).toEqual(expect.arrayContaining([
    'waiter:after-original-render',
    'waiter:after-lose-context-call',
    'waiter:pending-before-render',
    'waiter:null',
    'waiter:post-render-protocol-revoked',
    'waiter:context-lost',
  ]));
  const waiterEvents = await page.evaluate(() => (
    (window as Window & { __a180SameStackLoss?: { events: string[] } }).__a180SameStackLoss?.events ?? []
  ));
  expect(waiterEvents.indexOf('waiter:null')).toBeLessThan(waiterEvents.indexOf('waiter:context-lost'));
  expect(waiterEvents.indexOf('waiter:post-render-protocol-revoked')).toBeLessThan(
    waiterEvents.indexOf('waiter:context-lost'),
  );
  const waiterOutcome = await page.evaluate(({ token }) => new Promise<unknown>((settle) => {
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: { kind: 'await', ownerToken: 'a180-waiter', leaseToken: token, settle },
    }));
  }), { token: waiterLeaseToken });
  expect(waiterOutcome).toBeNull();
  expect(await page.evaluate(() => (
    (window as Window & { __a180SameStackLoss?: { waiterSettlements: number } }).__a180SameStackLoss?.waiterSettlements
  ))).toBe(1);
  await waitForRenderer();
  const captureLeaseToken = await page.evaluate(async () => {
    const target = window as Window & { __a180SameStackLoss?: { restore: () => void } };
    target.__a180SameStackLoss?.restore();
    const shown = await new Promise<{ code: string; leaseToken?: string }>((settle) => {
      window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
        detail: { kind: 'show', ownerToken: 'a180-capture', settle },
      }));
    });
    if (shown.code !== 'shown' || !shown.leaseToken) throw new Error('The capture preview was not shown.');
    const frame = await new Promise<object | null>((settle) => {
      window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
        detail: { kind: 'await', ownerToken: 'a180-capture', leaseToken: shown.leaseToken, settle },
      }));
    });
    if (!frame) throw new Error('The restored renderer did not mint a displayed-frame proof.');

    const { Compositor } = await import('/src/engine/Compositor.ts');
    const originalRender = Compositor.prototype.render;
    const originalCapture = Compositor.prototype.captureCompositeSample;
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-workspace > canvas');
    const gl = canvas?.getContext('webgl2');
    const extension = gl?.getExtension('WEBGL_lose_context');
    if (!canvas || !extension) throw new Error('WEBGL_lose_context is unavailable after restoration.');
    const events: string[] = [];
    let captureCalls = 0;
    let captureSettlements = 0;
    canvas.addEventListener('webglcontextlost', () => {
      events.push('capture:context-lost');
      window.setTimeout(() => extension.restoreContext(), 100);
    }, { once: true });
    Compositor.prototype.captureCompositeSample = function countCapture(...args) {
      captureCalls += 1;
      events.push('capture:readback');
      return originalCapture.apply(this, args);
    };
    Compositor.prototype.render = function loseContextAfterCaptureRepaint(...args) {
      Compositor.prototype.render = originalRender;
      window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
        detail: { kind: 'status', ownerToken: 'a180-capture', settle: (value: { proof: boolean; pendingCapture: boolean }) => {
          events.push(value.proof && value.pendingCapture ? 'capture:pending-proof-before-render' : 'capture:missing-before-render');
        } },
      }));
      const result = originalRender.apply(this, args);
      events.push('capture:after-original-render');
      extension.loseContext();
      events.push('capture:after-lose-context-call');
      queueMicrotask(() => window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
        detail: { kind: 'status', ownerToken: 'a180-capture', settle: (value: { proof: boolean; pendingCapture: boolean; waiters: number }) => {
          events.push(value.proof || value.pendingCapture || value.waiters !== 0 ? 'capture:post-render-protocol-live' : 'capture:post-render-protocol-revoked');
        } },
      })));
      return result;
    };
    Object.defineProperty(window, '__a180SameStackLoss', {
      configurable: true,
      value: {
        events,
        get captureCalls() { return captureCalls; },
        get captureSettlements() { return captureSettlements; },
        restore() {
          Compositor.prototype.render = originalRender;
          Compositor.prototype.captureCompositeSample = originalCapture;
          delete (window as Window & { __a180SameStackLoss?: unknown }).__a180SameStackLoss;
        },
      },
    });
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: { kind: 'inspect', ownerToken: 'a180-capture', frame, settle: (value: unknown) => {
        captureSettlements += 1;
        events.push(value === null ? 'capture:null' : 'capture:result');
      } },
    }));
    return shown.leaseToken;
  });

  await expect.poll(() => page.evaluate(() => (
    (window as Window & { __a180SameStackLoss?: { events: string[] } }).__a180SameStackLoss?.events
  ))).toEqual(expect.arrayContaining([
    'capture:after-original-render',
    'capture:after-lose-context-call',
    'capture:pending-proof-before-render',
    'capture:null',
    'capture:post-render-protocol-revoked',
    'capture:context-lost',
  ]));
  const captureState = await page.evaluate(() => {
    const harness = (window as Window & { __a180SameStackLoss?: {
      captureCalls: number;
      captureSettlements: number;
      events: string[];
    } }).__a180SameStackLoss;
    return harness && {
      captureCalls: harness.captureCalls,
      captureSettlements: harness.captureSettlements,
      events: harness.events,
    };
  });
  expect(captureState?.captureCalls).toBe(0);
  expect(captureState?.captureSettlements).toBe(1);
  expect(captureState?.events.indexOf('capture:null')).toBeLessThan(captureState?.events.indexOf('capture:context-lost') ?? -1);
  const staleCaptureProof = await page.evaluate(({ token }) => new Promise<unknown>((settle) => {
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: { kind: 'await', ownerToken: 'a180-capture', leaseToken: token, settle },
    }));
  }), { token: captureLeaseToken });
  expect(staleCaptureProof).toBeNull();
  await waitForRenderer();
  expect(await page.evaluate(() => (
    (window as Window & { __a180SameStackLoss?: { captureCalls: number; captureSettlements: number } }).__a180SameStackLoss
  ))).toMatchObject({ captureCalls: 0, captureSettlements: 1 });
  await page.evaluate(() => {
    const target = window as Window & { __a180SameStackLoss?: { restore: () => void } };
    target.__a180SameStackLoss?.restore();
  });

  const restored = await page.evaluate(() => new Promise<{ code: string; leaseToken?: string }>((settle) => {
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: { kind: 'show', ownerToken: 'a180-restored', settle },
    }));
  }));
  expect(restored.code).toBe('shown');
  const fresh = await page.evaluate(({ token }) => new Promise<unknown>((settle) => {
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: { kind: 'await', ownerToken: 'a180-restored', leaseToken: token, settle },
    }));
  }), { token: restored.leaseToken! });
  expect(fresh).not.toBeNull();
  browserErrors.assertClean();
});

test('PSD opens as a layered document tab and exports the truthful common subset on demand', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  const sampleName = (await getStatus(page)).document?.name;
  const psbPath = testInfo.outputPath('unsupported-large-document.psb');
  await writeFile(psbPath, psbHeader());
  await page.locator('input[type="file"][accept*=".psb"]').setInputFiles(psbPath);
  // The refusal is published by the open pipeline, behind whatever the layered
  // sample's first composite still owes the main thread on software GL.
  await expect(page.getByText('PSB Large Document files are not supported.', { exact: true }))
    .toBeVisible({ timeout: GPU_PHASE_TIMEOUT_MS });
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe(sampleName);

  const psd: Psd = {
    children: [
      {
        blendMode: 'pass through',
        children: [
          {
            imageData: solidPsdPixels(2, 1, [40, 120, 255, 255]),
            left: 1,
            name: 'PSD title',
            text: {
              style: {
                fillColor: { r: 40, g: 120, b: 255 },
                font: { name: 'ArialMT' },
                fontSize: 18,
              },
              text: 'PSD title',
              transform: [1, 0, 0, 1, 1, 1],
            },
            top: 1,
          },
          { imageData: solidPsdPixels(4, 3, [20, 30, 50, 255]), name: 'Group base' },
        ],
        name: 'PSD group',
      },
      {
        imageData: solidPsdPixels(4, 3, [220, 80, 40, 255]),
        mask: {
          defaultColor: 255,
          imageData: solidPsdPixels(4, 3, [255, 255, 255, 255]),
        },
        name: 'PSD background',
      },
    ],
    height: 3,
    imageData: solidPsdPixels(4, 3, [220, 80, 40, 255]),
    width: 4,
  };
  const psdPath = testInfo.outputPath('layered-import.psd');
  await writeFile(psdPath, writePsdUint8Array(psd, { noBackground: true }));

  await page.locator('input[type="file"][accept*=".psd"]').setInputFiles(psdPath);
  // UX4 E4-6 moved this sentence. The open toast used to reduce every warning to
  // a count — "2 fidelity warnings · 1 compatibility warning" — which is the
  // `fidelity` this assertion used to match; it now leads with the most
  // consequential warning's OWN sentence and keeps the count as the tail. Pin
  // the shape rather than the sentence, and read the whole live stack: a toast
  // is transient, and `allInnerTexts` returns `[]` rather than throwing while
  // the stack is still empty (`expect.poll` does not retry a thrown error).
  let openedSummary = '';
  await expect
    .poll(async () => {
      const stackText = (await page.locator('[data-canvas-toast-stack="true"]').allInnerTexts()).join('\n');
      if (stackText.includes('Opened layered-import.psd')) {
        openedSummary = stackText;
      }
      return openedSummary;
    })
    .toMatch(/Opened layered-import\.psd · \S/);
  expect(openedSummary).not.toMatch(/\d+ (?:fidelity|compatibility) warnings?/);
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe('layered-import');
  const importedStatus = await getStatus(page);
  expect(importedStatus.structure).toMatchObject({ layerCount: 4, maskCount: 1 });
  await expect(page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab')).toHaveCount(2);
  await expect(page.getByRole('tab', { name: 'layered-import' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Export for Web…/ }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export for Web' });

  // D6-2 — the focus scope used to take the first tabbable candidate, which is
  // the header's own close button, so the first Enter after opening the largest
  // dialog in the app dismissed it. It opens on its first real field now, and
  // Enter from there runs the form rather than closing.
  const exportScale = exportDialog.getByRole('spinbutton', { exact: true, name: 'Scale %' });
  await expect(exportScale).toBeFocused();
  await exportScale.press('Enter');
  await expect(exportDialog).toBeVisible();

  // D6-1 — the size queue, the metadata and the scope are all configured on
  // this one surface, so an Escape meant to undo a mistyped scale must not take
  // the rest of that work with it. Radix registers its Escape handler on the
  // owner document with `capture: true`, so the dismissable layer decides before
  // any component's own bubble-phase handler runs: that ordering is the
  // load-bearing assumption, and only a real browser can prove it.
  const queuedSizes = exportDialog.getByRole('list', { name: 'Queued export sizes' });
  const committedScale = await exportScale.inputValue();
  const queuedCountBefore = await queuedSizes.getAttribute('data-export-size-count');
  const queuedTextBefore = await queuedSizes.innerText();
  await exportScale.fill('250');
  await expect(exportScale).toHaveValue('250');
  await exportScale.press('Escape');
  await expect(exportDialog).toBeVisible();
  await expect(exportScale).toHaveValue(committedScale);
  await expect(queuedSizes).toHaveAttribute('data-export-size-count', queuedCountBefore ?? '');
  expect(await queuedSizes.innerText()).toBe(queuedTextBefore);
  // The draft went with the revert, so the second Escape closes as before.
  await page.keyboard.press('Escape');
  await expect(exportDialog).toBeHidden();

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Export for Web…/ }).click();
  await expect(exportScale).toBeFocused();

  await exportDialog.getByRole('radio', { name: 'Layer', exact: true }).click();
  const scopedWidth = exportDialog.getByRole('spinbutton', { name: 'Width' });
  const scopedHeight = exportDialog.getByRole('spinbutton', { name: 'Height' });
  await expect(scopedWidth).toHaveValue('2');
  await expect(scopedHeight).toHaveValue('1');
  await scopedWidth.fill('4');
  await expect(scopedHeight).toHaveValue('1');
  await expect(exportDialog.getByRole('list', { name: 'Queued export sizes' })).toContainText('2 × 1');
  await scopedWidth.press('Enter');
  await expect(scopedHeight).toHaveValue('2');
  await expect(exportDialog.getByRole('list', { name: 'Queued export sizes' })).toContainText('4 × 2');
  await exportDialog.getByRole('radio', { name: 'Black', exact: true }).click();
  const metadataDisclosure = exportDialog.getByRole('button', { name: /Metadata.*Optional/i });
  await expect(metadataDisclosure).toHaveAttribute('aria-expanded', 'false');
  await metadataDisclosure.click();
  const authorMetadata = exportDialog.getByRole('textbox', { name: 'Author', exact: true });
  const copyrightMetadata = exportDialog.getByRole('textbox', { name: 'Copyright', exact: true });
  const descriptionMetadata = exportDialog.getByRole('textbox', { name: 'Description', exact: true });
  await authorMetadata.fill('José Núñez');
  await copyrightMetadata.fill('© 2026 A&B');
  await descriptionMetadata.fill('Layered delivery\nLocal metadata only');
  const exportFormatSelect = exportDialog.getByRole('combobox', { name: 'Export format' });
  const chooseExportFormat = async (label: 'BMP' | 'JPEG' | 'PNG' | 'WebP') => {
    await exportFormatSelect.click();
    await page.getByRole('option', { name: label, exact: true }).click();
  };
  for (const unsupportedFormat of ['WebP', 'BMP'] as const) {
    await chooseExportFormat(unsupportedFormat);
    await expect(exportDialog.getByText('3 fields retained · Not included in ' + unsupportedFormat, { exact: true })).toBeVisible();
    await expect(authorMetadata).toBeDisabled();
    await expect(authorMetadata).toHaveValue('José Núñez');
    await expect(copyrightMetadata).toHaveValue('© 2026 A&B');
    await expect(descriptionMetadata).toHaveValue('Layered delivery\nLocal metadata only');
  }
  await chooseExportFormat('JPEG');
  await expect(exportDialog.getByText('3 fields set · Included in JPEG', { exact: true })).toBeVisible();
  await expect(authorMetadata).toBeEnabled();
  await expect(authorMetadata).toHaveValue('José Núñez');
  await chooseExportFormat('PNG');
  await exportDialog.getByRole('textbox', { name: 'Export preset name' }).fill('PSD layer delivery');
  await exportDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(exportDialog).toContainText('Saved PSD layer delivery locally.');
  const savedExportPresets: unknown = await page.evaluate(() => {
    const raw = localStorage.getItem('gimpshop:export-workspace-presets');
    return raw ? JSON.parse(raw) : null;
  });
  expect(savedExportPresets).toEqual(expect.arrayContaining([
    expect.objectContaining({
      name: 'PSD layer delivery',
      previewBackdrop: 'black',
      scope: 'active-layer',
      sizes: [expect.objectContaining({ scale: 2 })],
    }),
  ]));
  expect(JSON.stringify(savedExportPresets)).not.toContain('José Núñez');
  expect(JSON.stringify(savedExportPresets)).not.toContain('© 2026 A&B');
  const [metadataDownload] = await Promise.all([
    page.waitForEvent('download'),
    exportDialog.getByRole('button', { name: 'Export file', exact: true }).click(),
  ]);
  const metadataPngPath = testInfo.outputPath('layered-export-metadata.png');
  await metadataDownload.saveAs(metadataPngPath);
  expect(await metadataDownload.failure()).toBeNull();
  const metadataPng = new Uint8Array(await readFile(metadataPngPath));
  expect(Array.from(metadataPng.subarray(0, PNG_SIGNATURE.byteLength))).toEqual(Array.from(PNG_SIGNATURE));
  const metadataPngText = new TextDecoder().decode(metadataPng);
  expect(metadataPngText).toContain('Author\0\0\0\0\0José Núñez');
  expect(metadataPngText).toContain('Copyright\0\0\0\0\0© 2026 A&B');
  expect(metadataPngText).toContain('Description\0\0\0\0\0Layered delivery\nLocal metadata only');
  await expect(exportDialog).toBeHidden();

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Export for Web…/ }).click();
  const reopenedExportDialog = page.getByRole('dialog', { name: 'Export for Web' });
  await expect(reopenedExportDialog.getByRole('radio', { name: 'Layer', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(reopenedExportDialog.getByRole('radio', { name: 'Black', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(reopenedExportDialog.getByRole('spinbutton', { name: 'Width' })).toHaveValue('4');
  await expect(reopenedExportDialog.getByRole('spinbutton', { name: 'Height' })).toHaveValue('2');
  await expect(reopenedExportDialog.getByRole('combobox', { name: 'Saved export preset' })).toContainText('PSD layer delivery');
  await expect(reopenedExportDialog.getByRole('textbox', { name: 'Author', exact: true })).toHaveValue('José Núñez');
  await expect(reopenedExportDialog.getByRole('textbox', { name: 'Copyright', exact: true })).toHaveValue('© 2026 A&B');
  await expect(reopenedExportDialog.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue('Layered delivery\nLocal metadata only');
  await reopenedExportDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(reopenedExportDialog).toBeHidden();

  await page.getByRole('button', { name: 'File', exact: true }).click();
  const layeredInterchangeItem = page.getByRole('menuitem', { name: 'Layered Interchange', exact: true });
  await layeredInterchangeItem.hover();
  const exportPhotoshopItem = page.getByRole('menuitem', { name: 'Export Photoshop (.psd)', exact: true });
  await expect(exportPhotoshopItem).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    exportPhotoshopItem.click(),
  ]);
  const exportedPath = testInfo.outputPath('layered-export.psd');
  await download.saveAs(exportedPath);
  const exported = new Uint8Array(await readFile(exportedPath));
  expect(String.fromCharCode(...exported.subarray(0, 4))).toBe('8BPS');

  await page.getByRole('tab', { name: sampleName ?? 'Layered sample project' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe(sampleName);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Export for Web…/ }).click();
  const sampleExportDialog = page.getByRole('dialog', { name: 'Export for Web' });
  const sampleMetadataDisclosure = sampleExportDialog.getByRole('button', { name: /Metadata.*Optional/i });
  await expect(sampleMetadataDisclosure).toHaveAttribute('aria-expanded', 'false');
  await sampleMetadataDisclosure.click();
  await expect(sampleExportDialog.getByRole('textbox', { name: 'Author', exact: true })).toHaveValue('');
  await expect(sampleExportDialog.getByRole('textbox', { name: 'Copyright', exact: true })).toHaveValue('');
  await expect(sampleExportDialog.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue('');
  await sampleExportDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  browserErrors.assertClean();
});

// UX4 round 4, Export for Web. Three defects the PSD case above cannot reach: it
// runs on a 4x3 import, so its dimension fields were never wide enough to clip,
// and its queue is driven by a saved preset rather than the quick scales.
test('Export for Web shows a four-digit dimension in full, orders the right column by the decision, and escapes the four-scale dead end', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  // 1600 x 1000 — both dimension fields render four digits.
  await openLayeredSample(page);

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Export for Web…/ }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export for Web' });
  await expect(exportDialog.getByRole('spinbutton', { exact: true, name: 'Scale %' })).toBeFocused();
  // Gate on quiet ground, BEFORE anything is measured or clicked: the dialog
  // renders a live composite, and a layout read taken mid-render measures the
  // loading veil's geometry rather than the settled field's.
  await expect(exportDialog.locator('[data-export-preview]')).toHaveAttribute('data-export-preview', 'ready');

  // G2 — the right column now reads top-to-bottom as the decision the operator
  // is making. Pinned by DOM order rather than by pixels, so a spacing change
  // cannot fake it and a reorder cannot hide behind one.
  const sections = exportDialog.locator('div.min-w-0.space-y-3 > section');
  await expect(sections).toHaveCount(5);
  await expect(sections.nth(0)).toContainText('Export scope');
  await expect(sections.nth(1)).toContainText('Output');
  await expect(sections.nth(2)).toContainText('Responsive size queue');
  await expect(sections.nth(3)).toContainText('Metadata');
  await expect(sections.nth(4)).toContainText('Saved preset');

  // G1 — three fields in the 330px track left each dimension ~99px, and a
  // four-digit width rendered as "160(". Width and Height now share their own
  // two-column row: the value has to fit the box it is drawn in.
  const exportWidth = exportDialog.getByRole('spinbutton', { exact: true, name: 'Width' });
  const exportHeight = exportDialog.getByRole('spinbutton', { exact: true, name: 'Height' });
  await expect(exportWidth).toHaveValue(/^\d{4}$/);
  await expect(exportHeight).toHaveValue(/^\d{4}$/);
  await expect
    .poll(() => exportWidth.evaluate((element: HTMLInputElement) => element.scrollWidth <= element.clientWidth))
    .toBe(true);
  await expect
    .poll(() => exportHeight.evaluate((element: HTMLInputElement) => element.scrollWidth <= element.clientWidth))
    .toBe(true);

  // E4-3 — the counter promises eight slots, but each quick-scale button
  // disables itself once its own scale is queued, so a 50/100/200/300 ladder
  // dead ended at four with every add affordance greyed out. "Add size" is the
  // exit, and it walks the scale ladder to the queue's real cap.
  const queue = exportDialog.getByRole('list', { name: 'Queued export sizes' });
  await expect(queue).toHaveAttribute('data-export-size-count', '1');
  for (const quickScale of ['50%', '200%', '300%'] as const) {
    await exportDialog.getByRole('button', { exact: true, name: quickScale }).click();
  }
  await expect(queue).toHaveAttribute('data-export-size-count', '4');
  for (const quickScale of ['50%', '100%', '200%', '300%'] as const) {
    await expect(exportDialog.getByRole('button', { exact: true, name: quickScale })).toBeDisabled();
  }

  // Enabled it is "Add size"; refused it carries its reason, because a tooltip on a
  // disabled button can never open. The prefix match spans both states, and the full
  // refused name is asserted below where the queue is actually full.
  const addSize = exportDialog.getByRole('button', { name: /^Add size/u });
  await expect(addSize).toBeEnabled();
  // Poll the count attribute, never the row text: the rows re-render as the
  // preview remeasures each queued target.
  for (const expectedCount of ['5', '6', '7', '8'] as const) {
    await addSize.click();
    await expect(queue).toHaveAttribute('data-export-size-count', expectedCount);
  }
  await expect(addSize).toBeDisabled();
  await expect(
    exportDialog.getByRole('button', { exact: true, name: 'Add size. The export queue is full' }),
  ).toBeDisabled();

  await exportDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(exportDialog).toBeHidden();
  browserErrors.assertClean();
});

/**
 * White field with one high-contrast black rectangle at [16,48) x [12,36).
 * Anchors placed strictly INSIDE that rectangle let the committed boundary
 * prove edge snapping: a straight-line polygon can never reach past its own
 * anchors, so bounds wider than the anchor box mean the livewire pulled the
 * path out onto the real edge.
 */
function magneticSubjectPsdPixels(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const inside = x >= 16 && x < 48 && y >= 12 && y < 36;
      const value = inside ? 0 : 255;
      data.set([value, value, value, 255], (y * width + x) * 4);
    }
  }

  return { data, height, width };
}

/** Left half saturated red, right half saturated blue. */
function colorRangeHalvesPsdPixels(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const color = x < width / 2 ? [220, 40, 30, 255] : [40, 60, 230, 255];
      data.set(color, (y * width + x) * 4);
    }
  }

  return { data, height, width };
}

async function openPsdDocument(
  page: Page,
  testInfo: TestInfo,
  fileName: string,
  pixels: { data: Uint8Array; height: number; width: number },
  layerName: string,
): Promise<void> {
  const psd: Psd = {
    children: [{ imageData: pixels, name: layerName }],
    height: pixels.height,
    imageData: pixels,
    width: pixels.width,
  };
  const psdPath = testInfo.outputPath(fileName + '.psd');
  await writeFile(psdPath, writePsdUint8Array(psd, { noBackground: true }));
  await page.locator('input[type="file"][accept*=".psd"]').setInputFiles(psdPath);
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe(fileName);
  await settleRender(page);
}

test('magnetic lasso snaps real anchor clicks onto the subject edge and commits once', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openPsdDocument(page, testInfo, 'magnetic-subject', magneticSubjectPsdPixels(64, 48), 'Magnetic subject');

  // Real keyboard dispatch through toolForKey, not a store write.
  await page.keyboard.press('Shift+W');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('magneticLasso');
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);

  // Every anchor sits INSIDE the black rectangle, four pixels clear of its edges.
  const anchors = [
    await documentPointOnScreen(page, 20, 16),
    await documentPointOnScreen(page, 43, 16),
    await documentPointOnScreen(page, 43, 31),
    await documentPointOnScreen(page, 20, 31),
  ];

  await page.mouse.click(anchors[0]!.x, anchors[0]!.y);
  await expect.poll(() => overlayInkPixels(page)).toBeGreaterThan(0);
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);

  // A live path is drawn on pointer move and stays presentation-only.
  await page.mouse.move(anchors[1]!.x, anchors[1]!.y, { steps: 6 });
  await expect.poll(() => overlayInkPixels(page)).toBeGreaterThan(0);
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);

  await page.mouse.click(anchors[1]!.x, anchors[1]!.y);
  await page.mouse.click(anchors[2]!.x, anchors[2]!.y);

  // Backspace drops the last anchor without touching the document.
  await page.keyboard.press('Backspace');
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);

  await page.mouse.click(anchors[2]!.x, anchors[2]!.y);
  await page.mouse.click(anchors[3]!.x, anchors[3]!.y);
  await page.mouse.move(anchors[0]!.x, anchors[0]!.y, { steps: 6 });
  expect((await getStatus(page)).selection).toBeNull();

  await page.keyboard.press('Enter');
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);
  await settleRender(page);

  const committed = await getStatus(page);
  const bounds = committed.selection?.bounds;
  if (!bounds) throw new Error('The magnetic lasso committed no selection bounds.');
  // Anchor box is x 20..43, y 16..31. Anything outside it can only come from
  // the livewire snapping onto the rectangle at x 16/47 and y 12/35.
  expect(bounds.x).toBeLessThan(20);
  expect(bounds.y).toBeLessThan(16);
  expect(bounds.x + bounds.w).toBeGreaterThan(44);
  expect(bounds.y + bounds.h).toBeGreaterThan(32);
  expect(bounds.x).toBeGreaterThanOrEqual(10);
  expect(bounds.y).toBeGreaterThanOrEqual(6);
  expect(bounds.w).toBeLessThanOrEqual(42);
  expect(bounds.h).toBeLessThanOrEqual(34);
  expect(committed.selection).toMatchObject({ feather: 0, height: 48, width: 64 });
  expect(committed.history.undoCount).toBe(1);
  // Marching ants render for the committed boundary.
  await expect.poll(() => overlayInkPixels(page)).toBeGreaterThan(0);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(0);
  browserErrors.assertClean();
});

test('Select ▸ Color Range previews live, commits once, and one Undo clears it', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await openPsdDocument(page, testInfo, 'color-range-halves', colorRangeHalvesPsdPixels(64, 48), 'Color halves');

  // Real eyedropper click seeds the dialog's reference swatch from the canvas.
  await page.keyboard.press('i');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('picker');
  const redSample = await documentPointOnScreen(page, 10, 24);
  await page.mouse.click(redSample.x, redSample.y);
  await expect.poll(() => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().foregroundColor;
  })).toMatch(/^#d/i);

  const beforeUndoCount = (await getStatus(page)).history.undoCount;
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Color Range…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Color Range', exact: true });
  await expect(dialog).toBeVisible();

  // The live preview is presentation-only: ants render, the document does not move.
  await expect(dialog.locator('[data-color-range-summary]')).toContainText('Matches 32 × 48 px');
  await expect.poll(() => overlayInkPixels(page)).toBeGreaterThan(0);
  expect((await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(beforeUndoCount);

  // Real typing into the threshold field widens the match to the whole canvas.
  // Threshold is a draft field since the UX3 numeric-field round: it holds the
  // keystrokes locally and commits on blur/Enter, so the summary assertion that
  // follows the fill would otherwise read the pre-edit match. Enter commits in
  // place — DraftNumberInput preventDefaults it and blurs rather than
  // submitting the form.
  const threshold = dialog.getByLabel('Threshold', { exact: true });
  await threshold.fill('255');
  await threshold.press('Enter');
  await expect(dialog.locator('[data-color-range-summary]')).toContainText('Matches 64 × 48 px');
  expect((await getStatus(page)).selection).toBeNull();

  await threshold.fill('40');
  await threshold.press('Enter');
  await expect(dialog.locator('[data-color-range-summary]')).toContainText('Matches 32 × 48 px');
  await dialog.getByRole('button', { name: 'Select', exact: true }).click();
  await expect(dialog).toBeHidden();

  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);
  const committed = await getStatus(page);
  expect(committed.selection?.bounds).toEqual({ x: 0, y: 0, w: 32, h: 48 });
  expect(committed.history.undoCount).toBe(beforeUndoCount + 1);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).selection).toBeNull();
  expect((await getStatus(page)).history.undoCount).toBe(beforeUndoCount);
  browserErrors.assertClean();
});

test('lens correction resamples the layer from real menu and slider input, and resets exactly', async ({ page }, testInfo) => {
  // Four captures and a resampling shader's first compile through SwiftShader:
  // CI run 35181774551 cut this journey at the Main slider, 132 s in.
  test.slow();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  const layers = page.getByRole('treegrid', { name: 'Layers' });
  await layers.getByRole('row', { name: 'Hero glass card', exact: true }).click();
  await settleRender(page);

  const effectCountBefore = (await getStatus(page)).structure.effectCount;
  const before = await canvasArtifact(page, testInfo, 'lens-correction-before');

  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  // Filter groups the op registry one submenu per category; Lens Correction
  // lives under Distort. The leaf is scoped through the submenu's own menu so a
  // same-named row elsewhere in the tree cannot satisfy the click.
  await page.getByRole('menuitem', { name: 'Distort', exact: true }).click();
  await page.getByRole('menu', { name: 'Distort' }).getByRole('menuitem', { name: 'Lens Correction', exact: true }).click();
  await expect
    .poll(async () => (await getStatus(page)).structure.effectCount)
    .toBe(effectCountBefore + 1);
  await settleRender(page);

  // Every parameter defaults to zero, and the shader short-circuits that case to a
  // straight copy rather than a same-grid resample — so simply adding the op must not
  // move a single pixel.
  expectCanvasArtifactsEqual(
    await canvasArtifact(page, testInfo, 'lens-correction-identity'),
    before,
  );

  // The Essentials focus dock keeps one panel visible at a time, and the
  // effect's controls live in the Inspector tab — the canvas menu added the
  // effect, but its sliders are not on screen until that tab is selected.
  await page.getByRole('tab', { name: /^Inspector panel/ }).click();

  // Crank Main to its maximum. A subtle setting viewed below 100% zoom minifies into
  // plausible-looking noise; an extreme is the only reading a screenshot can trust.
  const main = page.getByRole('slider', { name: 'Main', exact: true });
  await main.focus();
  await main.press('End');
  await expect(main).toHaveAttribute('aria-valuenow', '100');
  await settleRender(page);

  const distorted = await canvasArtifact(page, testInfo, 'lens-correction-extreme');
  expect({ width: distorted.width, height: distorted.height })
    .toEqual({ width: before.width, height: before.height });

  let changedPixels = 0;
  for (let offset = 0; offset < distorted.pixels.length; offset += 4) {
    const moved = Math.max(
      Math.abs((distorted.pixels[offset] ?? 0) - (before.pixels[offset] ?? 0)),
      Math.abs((distorted.pixels[offset + 1] ?? 0) - (before.pixels[offset + 1] ?? 0)),
      Math.abs((distorted.pixels[offset + 2] ?? 0) - (before.pixels[offset + 2] ?? 0)),
      Math.abs((distorted.pixels[offset + 3] ?? 0) - (before.pixels[offset + 3] ?? 0)),
    );

    if (moved > 8) {
      changedPixels += 1;
    }
  }

  const totalPixels = distorted.pixels.length / 4;
  expect(changedPixels / totalPixels, 'lens correction must visibly move pixels at main = 100')
    .toBeGreaterThan(0.02);

  await page.getByRole('button', { name: 'Reset Lens Correction to defaults' }).click();
  await expect(main).toHaveAttribute('aria-valuenow', '0');
  await settleRender(page);

  expectCanvasArtifactsEqual(
    await canvasArtifact(page, testInfo, 'lens-correction-reset'),
    before,
  );

  browserErrors.assertClean();
});

test('exposure fusion merges the multi-selected raster layers into one new layer and undoes exactly', async ({ page }) => {
  // The fusion poll below may run to FUSION_TIMEOUT_MS; the default ceiling
  // cannot hold it after a software-GL open.
  test.slow();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  const layers = page.getByRole('treegrid', { name: 'Layers' });
  const hero = layers.getByRole('row', { name: 'Hero glass card', exact: true });
  const blooms = layers.getByRole('row', { name: 'Screen light blooms', exact: true });
  const merged = layers.getByRole('row', { name: 'HDR Merge', exact: true });
  const layerLabels = async (): Promise<Array<string | null>> => (
    page.locator('[role="row"][data-layer-id]').evaluateAll((rows) => (
      rows.map((row) => row.getAttribute('aria-label'))
    ))
  );

  // Real CDP-backed modifier input, not a synthesized DOM event.
  await hero.click();
  await blooms.click({ modifiers: ['Shift'] });
  await expect(hero).toHaveAttribute('aria-selected', 'true');
  await expect(blooms).toHaveAttribute('aria-selected', 'true');

  const before = await getStatus(page);
  const labelsBefore = await layerLabels();

  await page.getByRole('button', { name: 'Layer', exact: true }).click();
  // UX7 (R7-F) nested the six multi-selection commands under Selected Layers.
  await page.getByRole('menuitem', { name: 'Selected Layers', exact: true }).click();
  const fusionItem = page.getByRole('menuitem', { name: 'Merge Selected as HDR (Exposure Fusion)', exact: true });
  // Enabled is itself the assertion that two eligible raster layers are selected.
  await expect(fusionItem).toBeEnabled();
  await fusionItem.click();

  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount, { timeout: FUSION_TIMEOUT_MS })
    .toBe(before.structure.layerCount + 1);
  await expect(merged).toBeVisible();
  await expect(merged).toHaveAttribute('aria-selected', 'true');
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 1);

  // A merge reads its sources; it never consumes them.
  await expect(hero).toBeVisible();
  await expect(blooms).toBeVisible();

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Undo Exposure fusion merge/ }).click();

  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount)
    .toBe(before.structure.layerCount);
  await expect(merged).toHaveCount(0);
  expect(await layerLabels()).toEqual(labelsBefore);
  // Undo restores the exact selection set the merge was invoked on.
  await expect(hero).toHaveAttribute('aria-selected', 'true');
  await expect(blooms).toHaveAttribute('aria-selected', 'true');

  browserErrors.assertClean();
});

test('the shape tool turns one real drag into a live vector layer that re-renders on edit', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  // Pro keeps the Inspector docked, so the vector section is reachable by real click.
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await openPsdDocument(page, testInfo, 'shape-canvas', solidPsdPixels(64, 48, [40, 40, 48, 255]), 'Backdrop');

  // Real keyboard dispatch through toolForKey, not a store write.
  await page.keyboard.press('Shift+P');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('shape');

  const before = await getStatus(page);
  const emptyCanvas = await canvasArtifact(page, testInfo, 'shape-before');

  const start = await documentPointOnScreen(page, 12, 10);
  const end = await documentPointOnScreen(page, 51, 37);

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });

  // The pending outline is presentation-only: it inks the overlay canvas while
  // leaving the document and History untouched.
  await expect.poll(() => overlayInkPixels(page)).toBeGreaterThan(0);
  expect((await getStatus(page)).structure.layerCount).toBe(before.structure.layerCount);
  expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);

  await page.mouse.up();

  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount)
    .toBe(before.structure.layerCount + 1);
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 1);
  await settleRender(page);

  // Artifact proof: the rasterized geometry actually reached the layer texture.
  const withShape = await canvasArtifact(page, testInfo, 'shape-drawn');
  expect(withShape.hash, 'the committed shape must change composited pixels').not.toBe(emptyCanvas.hash);

  // The Inspector shows the live sidecar, not a generic raster layer.
  const fillToggle = page.getByRole('button', { name: 'Fill enabled', exact: true });
  await expect(fillToggle).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rasterize vector layer', exact: true })).toBeVisible();

  // Turning fill off must re-rasterize from the geometry - pixels and sidecar can
  // never disagree in a committed document.
  await fillToggle.click();
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 2);
  await settleRender(page);

  const withoutFill = await canvasArtifact(page, testInfo, 'shape-fill-off');
  expect(withoutFill.hash, 'disabling fill must re-render the layer').not.toBe(withShape.hash);
  await expect(page.getByRole('button', { name: 'Fill disabled', exact: true })).toBeVisible();

  // Undo chain: the style edit, then the layer itself.
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 1);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'shape-fill-restored'), withShape);
  await expect(page.getByRole('button', { name: 'Fill enabled', exact: true })).toBeVisible();

  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount)
    .toBe(before.structure.layerCount);
  expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'shape-undone'), emptyCanvas);
  await expect(page.getByRole('button', { name: 'Rasterize vector layer', exact: true })).toHaveCount(0);

  browserErrors.assertClean();
});

test('Direct Selection keeps a real vector drag reversible across two zoom levels', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await openPsdDocument(page, testInfo, 'direct-select-canvas', solidPsdPixels(64, 48, [40, 40, 48, 255]), 'Backdrop');

  await page.keyboard.press('Shift+P');
  const start = await documentCornerOnScreen(page, 12, 10);
  const end = await documentCornerOnScreen(page, 51, 37);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => hasActiveVectorAnchor(page)).toBe(true);

  await page.keyboard.press('a');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('directSelect');
  const zoomInput = page.getByRole('textbox', { name: 'Canvas zoom percentage' });
  const workspace = page.locator('#canvas-workspace');

  // An off-centre real press followed by a one-screen-pixel preview and Escape
  // must leave both committed geometry and History unchanged.
  await zoomInput.fill('50%');
  await zoomInput.press('Enter');
  await expect.poll(async () => (await getStatus(page)).viewport.zoom).toBe(0.5);
  await workspace.focus();
  await expect(workspace).toBeFocused();
  await expect(page.locator('[data-radix-popper-content-wrapper] [role="tooltip"]')).toHaveCount(0);
  const beforeEscapeAnchor = await activeVectorAnchorPoint(page);
  const atHalf = await documentCornerOnScreen(page, beforeEscapeAnchor.x, beforeEscapeAnchor.y);
  const beforeEscape = await getStatus(page);
  await page.mouse.move(atHalf.x + 6, atHalf.y);
  await page.mouse.down();
  await page.mouse.move(atHalf.x + 7, atHalf.y, { steps: 2 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect((await getStatus(page)).history.undoCount).toBe(beforeEscape.history.undoCount);
  expect(await activeVectorAnchorPoint(page)).toEqual(beforeEscapeAnchor);

  // Switching tools while the pointer remains captured abandons the preview;
  // its late pointerup must not commit against the previous tool/source.
  const beforeToolSwitch = await getStatus(page);
  const beforeToolSwitchAnchor = await activeVectorAnchorPoint(page);
  const beforeToolSwitchScreen = await documentCornerOnScreen(page, beforeToolSwitchAnchor.x, beforeToolSwitchAnchor.y);
  await page.mouse.move(beforeToolSwitchScreen.x + 6, beforeToolSwitchScreen.y);
  await page.mouse.down();
  await page.mouse.move(beforeToolSwitchScreen.x + 7, beforeToolSwitchScreen.y, { steps: 2 });
  await page.keyboard.press('v');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('move');
  await page.mouse.up();
  expect((await getStatus(page)).history.undoCount).toBe(beforeToolSwitch.history.undoCount);
  expect(await activeVectorAnchorPoint(page)).toEqual(beforeToolSwitchAnchor);
  await page.keyboard.press('a');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('directSelect');

  for (const zoom of [0.5, 2]) {
    await zoomInput.fill(`${(zoom * 100).toString()}%`);
    await zoomInput.press('Enter');
    await expect.poll(async () => (await getStatus(page)).viewport.zoom).toBe(zoom);
    await workspace.focus();
    await expect(workspace).toBeFocused();
    await expect(page.locator('[data-radix-popper-content-wrapper] [role="tooltip"]')).toHaveCount(0);

    const original = await activeVectorAnchorPoint(page);
    const anchorScreen = await documentCornerOnScreen(page, original.x, original.y);
    const beforeCommit = await getStatus(page);
    await page.mouse.move(anchorScreen.x + 6, anchorScreen.y);
    await page.mouse.down();
    await page.mouse.move(anchorScreen.x + 7, anchorScreen.y, { steps: 2 });
    await page.mouse.up();

    const committed = {
      x: Number((original.x + 1 / zoom).toFixed(6)),
      y: original.y,
    };
    await expect.poll(() => activeVectorAnchorPoint(page)).toEqual(committed);
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(beforeCommit.history.undoCount + 1);

    await page.locator('#canvas-workspace').press('Control+z');
    await expect.poll(() => activeVectorAnchorPoint(page)).toEqual(original);
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(beforeCommit.history.undoCount);

    await page.locator('#canvas-workspace').press('Control+Shift+z');
    await expect.poll(() => activeVectorAnchorPoint(page)).toEqual(committed);
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(beforeCommit.history.undoCount + 1);
  }

  browserErrors.assertClean();
});

test('the pen tool commits real anchor clicks, converts to a selection, and rasterizes reversibly', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.getByRole('button', { name: /Switch to Pro workspace/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await openPsdDocument(page, testInfo, 'pen-canvas', solidPsdPixels(64, 48, [40, 40, 48, 255]), 'Backdrop');

  await page.keyboard.press('p');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('pen');

  const before = await getStatus(page);
  const emptyCanvas = await canvasArtifact(page, testInfo, 'pen-before');

  const anchors = [
    await documentPointOnScreen(page, 16, 12),
    await documentPointOnScreen(page, 48, 14),
    await documentPointOnScreen(page, 40, 36),
  ];

  for (const anchor of anchors) {
    await page.mouse.click(anchor.x, anchor.y);
  }

  // Anchors and the pending segment are overlay-only until the path is committed.
  await expect.poll(() => overlayInkPixels(page)).toBeGreaterThan(0);
  expect((await getStatus(page)).structure.layerCount).toBe(before.structure.layerCount);
  expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);

  // Clicking back on the first anchor closes the subpath and commits it.
  await page.mouse.click(anchors[0]!.x, anchors[0]!.y);

  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount)
    .toBe(before.structure.layerCount + 1);
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 1);
  await settleRender(page);

  const withPath = await canvasArtifact(page, testInfo, 'pen-committed');
  expect(withPath.hash, 'the committed path must change composited pixels').not.toBe(emptyCanvas.hash);
  await expect(page.getByRole('button', { name: 'Vector path to selection', exact: true })).toBeVisible();

  // Path to selection: real click on a docked panel control, not a store call.
  expect((await getStatus(page)).selection).toBeNull();
  await page.getByRole('button', { name: 'Vector path to selection', exact: true }).click();
  await expect.poll(async () => (await getStatus(page)).selection?.active).toBe(true);
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 2);

  const selected = await getStatus(page);
  const bounds = selected.selection?.bounds;
  if (!bounds) throw new Error('Vector path to selection produced no selection bounds.');
  // The anchor triangle spans x 16..48, y 12..36; the selection must land on it.
  expect(bounds.x).toBeGreaterThanOrEqual(10);
  expect(bounds.y).toBeGreaterThanOrEqual(6);
  expect(bounds.x + bounds.w).toBeLessThanOrEqual(56);
  expect(bounds.y + bounds.h).toBeLessThanOrEqual(44);

  // Rasterize detaches the geometry: the vector section disappears, the pixels stay.
  await page.getByRole('button', { name: 'Rasterize vector layer', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Rasterize vector layer', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Vector path to selection', exact: true })).toHaveCount(0);
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 3);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'pen-rasterized'), withPath);

  // Full Undo chain: rasterize is reversible and restores the editable sidecar.
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('button', { name: 'Rasterize vector layer', exact: true })).toBeVisible();
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount)
    .toBe(before.history.undoCount + 2);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).selection).toBeNull();

  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount)
    .toBe(before.structure.layerCount);
  expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'pen-undone'), emptyCanvas);

  browserErrors.assertClean();
});

/**
 * CR8c-wire — the editor seat nobody opted into stays exactly as it was.
 *
 * The Guard is bound to one fact: a session in which the operator explicitly
 * selected and still retains the keyless local planner as the Agent Run source
 * (CR8 §2.1 constraint 1). Nothing else may produce it — not a missing key, not
 * an absent companion, not a default. This is the negative half, on the seat
 * where it matters most: an ordinary editing session that never opens Agent Run
 * at all. `agent-run.browser.spec.ts` holds the positive half, where the choice
 * is made and the same hand edits are measured.
 *
 * The chunk assertion is the load-bearing one. A composite that renders nothing
 * would look identical to one that never mounted, so this watches the network
 * instead: the publication fails closed to `false`, so `editor-coach-lazy` is
 * never asked for and the coach costs this session nothing at all.
 */
test('never mounts the editor Guard for a session that made no keyless choice', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const coachRequests: string[] = [];
  page.on('request', (request) => {
    if (/editor-coach-lazy/u.test(request.url())) coachRequests.push(request.url());
  });

  await openFreshEditor(page);
  await openCompactLayerPanelDocument(page);
  await page
    .getByRole('treegrid', { name: 'Layers' })
    .getByRole('row', { exact: true, name: 'Base gradient plate' })
    .click();
  await settleRender(page);

  const before = await getStatus(page);
  const guard = page.getByRole('group', { exact: true, name: 'Guard' });
  await expect(guard).toHaveCount(0);

  // The same two edits the positive scenario measures: one inert, one that
  // drives every pixel of the plate to an endpoint.
  for (const [index, item] of ['Exposure', 'Threshold'].entries()) {
    await page.getByRole('button', { exact: true, name: 'Image' }).click();
    // The Image menu's op tail is grouped one submenu per registry category;
    // both of these are Tone ops.
    await page.getByRole('menuitem', { exact: true, name: 'Tone' }).click();
    const entry = page.getByRole('menu', { name: 'Tone' }).getByRole('menuitem', { exact: true, name: item });
    await expect(entry).toBeEnabled();
    await entry.click();
    await expect
      .poll(async () => (await getStatus(page)).history.undoCount)
      .toBe(before.history.undoCount + index + 1);
  }
  await settleRender(page);

  await expect(guard).toHaveCount(0);
  expect(coachRequests, 'the coach root is never fetched').toEqual([]);

  browserErrors.assertClean();
});

/**
 * D8-4 — pressing a tool shortcut leaves focus on the canvas, so the rail
 * button's `aria-pressed` flips silently and the status bar's Tool field
 * re-renders inside a footer that carries no live region: nothing told a
 * keyboard or screen-reader user what B, E or V had just done. The Tool Options
 * identity block is the one display that already rebuilds per tool, so it is
 * the channel, rather than a competing sixth sr-only sentence on the canvas.
 *
 * The half jsdom cannot show is the second one: the announced string derives
 * from the tool alone, so changing an ordinary option must leave the region
 * byte-identical instead of re-announcing over the user's work.
 */
test('a tool shortcut announces the tool it switched to, and an option change stays silent', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  // Quiet ground: the bar is measured by its own ResizeObserver, so let the row
  // settle before the shortcut rather than after it.
  await page.locator('#canvas-workspace').focus();
  await page.keyboard.press('b');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('brush');
  const brushOptions = page.getByRole('region', { exact: true, name: 'Brush tool options' });
  const brushAnnouncement = await brushOptions.locator('[role="status"]').getAttribute('aria-label');
  expect(brushAnnouncement).toContain('Brush');

  await page.keyboard.press('e');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('eraser');

  const eraserOptions = page.getByRole('region', { exact: true, name: 'Eraser tool options' });
  const announcement = eraserOptions.locator('[role="status"]');
  // Exactly one, so a tool switch cannot produce two competing sentences.
  await expect(announcement).toHaveCount(1);
  await expect(announcement).toHaveAttribute('aria-live', 'polite');
  await expect(announcement).toHaveAttribute('aria-atomic', 'true');
  // `shortcutAccessibleLabel` builds this sentence, but it lives in
  // `@/lib/shell/keymap`, which imports React and the editor store and cannot be
  // loaded in a Playwright process — so the two facts it joins are asserted
  // rather than the joined string retyped here.
  const announced = await announcement.getAttribute('aria-label');
  expect(announced).toContain('Eraser');
  expect(announced).toContain('E');
  expect(announced, 'the switch must change what the region says').not.toBe(brushAnnouncement);
  const spoken = await announcement.textContent();

  // An unrelated option must not make the region speak again.
  const size = eraserOptions.getByRole('slider', { exact: true, name: 'Brush size' });
  const sizeBefore = await size.getAttribute('aria-valuenow');
  expect(sizeBefore, 'the size slider should report a value').not.toBeNull();
  await size.press('ArrowRight');
  await expect(size).not.toHaveAttribute('aria-valuenow', sizeBefore ?? '');
  await expect(announcement).toHaveAttribute('aria-label', announced ?? '');
  expect(await announcement.textContent()).toBe(spoken);
  browserErrors.assertClean();
});
