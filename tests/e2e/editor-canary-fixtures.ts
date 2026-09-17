import { writeFile } from 'node:fs/promises';

import { expect, type Page, type TestInfo } from '@playwright/test';
import { writePsdUint8Array, type Psd } from 'ag-psd';
import { PNG } from 'pngjs';

import {
  getStatus,
  settleRender,
} from './helpers';

export interface ProjectManifest {
  document: {
    selection: { asset: string; feather: number; height: number; width: number } | null;
  };
  layers: Array<{ maskAsset: string | null; rasterAsset: string | null }>;
}

export interface WorkspaceClip {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface WorkspaceRaster {
  bytes: Buffer;
  height: number;
  pixels: Uint8Array;
  width: number;
}

export const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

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
export const GPU_PHASE_TIMEOUT_MS = 60_000;
/**
 * Exposure fusion reads two full raster layers and writes a third on the CPU.
 * Its poll was sized at 30 s on the Mac; the same run saw `layerCount` still 7
 * at 30 s on the two-core runner (:2221). Six times the hardware ceiling, the
 * upper end of the slowdown CI6 measured for the open phase.
 */
export const FUSION_TIMEOUT_MS = 180_000;

export function solidPsdPixels(width: number, height: number, color: readonly [number, number, number, number]) {
  const data = new Uint8Array(width * height * 4);

  for (let index = 0; index < data.length; index += 4) {
    data.set(color, index);
  }

  return { data, height, width };
}

export function wandBandsPsdPixels(width: number, height: number) {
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

export function tonalBrushPsdPixels(width: number, height: number) {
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

export function psbHeader(): Uint8Array {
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

export async function overlayInkPixels(page: Page): Promise<number> {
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

export async function documentPointOnScreen(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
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
export async function documentCornerOnScreen(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const workspace = page.locator('#canvas-workspace');
  const box = await workspace.boundingBox();
  const status = await getStatus(page);
  if (!box) throw new Error('Canvas workspace bounds are unavailable.');
  return {
    x: box.x + status.viewport.panX + x * status.viewport.zoom,
    y: box.y + status.viewport.panY + y * status.viewport.zoom,
  };
}

export async function activeVectorAnchorPoint(page: Page): Promise<{ x: number; y: number }> {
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

export async function hasActiveVectorAnchor(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const active = state.document?.layers.find((layer) => layer.id === state.document?.activeLayerId);
    return Boolean(active?.vector?.shapes[0]?.path.subpaths[0]?.anchors[0]);
  });
}

export async function workspaceScreenshotClip(page: Page): Promise<WorkspaceClip> {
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

export async function captureWorkspaceRaster(page: Page, clip: WorkspaceClip): Promise<WorkspaceRaster> {
  const bytes = await page.screenshot({ animations: 'disabled', clip });
  const decoded = PNG.sync.read(bytes);

  return {
    bytes,
    height: decoded.height,
    pixels: new Uint8Array(decoded.data),
    width: decoded.width,
  };
}

export function changedPixelsNear(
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



/**
 * White field with one high-contrast black rectangle at [16,48) x [12,36).
 * Anchors placed strictly INSIDE that rectangle let the committed boundary
 * prove edge snapping: a straight-line polygon can never reach past its own
 * anchors, so bounds wider than the anchor box mean the livewire pulled the
 * path out onto the real edge.
 */
export function magneticSubjectPsdPixels(width: number, height: number) {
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
export function colorRangeHalvesPsdPixels(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const color = x < width / 2 ? [220, 40, 30, 255] : [40, 60, 230, 255];
      data.set(color, (y * width + x) * 4);
    }
  }

  return { data, height, width };
}

export async function openPsdDocument(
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
