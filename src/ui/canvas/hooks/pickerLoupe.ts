import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { samplePixels } from '@/ui/canvas/pixelOps/coverage';
import type { PickerSampleWindow } from '@/ui/canvas/pixelOps/pickerSample';
import { inkCasing, type CanvasInk } from '@/ui/canvas/overlay/canvasInk';

/** Pixels across the magnified view. Odd, so one pixel is the middle one. */
export const PICKER_LOUPE_CELLS = 11;
/**
 * Pixels across one read. Much wider than the view, so the view follows the
 * pointer from memory while it stays near, which at a precise zoom is always.
 */
export const PICKER_PATCH_SIZE = 65;
/** The canvas is drawn at 2x its CSS size, so every cell edge lands on a device pixel. */
const CELL = 16;
export const PICKER_LOUPE_CANVAS_SIZE = PICKER_LOUPE_CELLS * CELL;
const REACH = (PICKER_LOUPE_CELLS - 1) / 2;

/** The pixels one pick reads from: the merged photo, or the active layer in its own pixels. */
export interface PickerSurfacePoint {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PickerPatch {
  readonly pixels: ReadbackPixels;
  readonly left: number;
  readonly top: number;
}

export function pickerPatch(pixels: ReadbackPixels, window: PickerSampleWindow): PickerPatch {
  return { pixels, left: window.rect.x, top: window.rect.y };
}

/** Whether the patch holds every on-surface pixel the magnified view shows around `at`. */
export function patchCovers(patch: PickerPatch, at: PickerSurfacePoint): boolean {
  return Math.max(0, at.x - REACH) >= patch.left
    && Math.max(0, at.y - REACH) >= patch.top
    && Math.min(at.width - 1, at.x + REACH) < patch.left + patch.pixels.width
    && Math.min(at.height - 1, at.y + REACH) < patch.top + patch.pixels.height;
}

/** The colour a click at `at` averages, from pixels already read. */
export function samplePatch(patch: PickerPatch, at: PickerSurfacePoint, sampleSize: number): ReturnType<typeof samplePixels> {
  return samplePixels(patch.pixels, at.x - patch.left, at.y - patch.top, sampleSize);
}

/** `#336699` as `51, 102, 153`. Read from the hex, so the two lines cannot disagree. */
export function rgbReadout(hex: string): string {
  return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16).toString()).join(', ');
}

/**
 * Draws the pixels around `at` as flat squares, with the averaged ones outlined.
 * The outline sits outside the sampled pixels so it never covers a colour being
 * picked. See-through pixels are mixed with a checkerboard; off the photo stays empty.
 */
export function paintPickerLoupe(canvas: HTMLCanvasElement, patch: PickerPatch, at: PickerSurfacePoint, sampleSize: number, ink: CanvasInk): void {
  const context = canvas.getContext('2d');
  if (!context) return;
  context.clearRect(0, 0, PICKER_LOUPE_CANVAS_SIZE, PICKER_LOUPE_CANVAS_SIZE);
  const { data, width, height } = patch.pixels;
  for (let row = 0; row < PICKER_LOUPE_CELLS; row += 1) {
    for (let column = 0; column < PICKER_LOUPE_CELLS; column += 1) {
      const x = at.x - REACH + column - patch.left;
      const y = at.y - REACH + row - patch.top;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const offset = (y * width + x) * 4;
      const alpha = (data[offset + 3] ?? 255) / 255;
      const board = (row + column) % 2 === 0 ? 204 : 255;
      const channel = (index: number) => Math.round((data[offset + index] ?? 0) * alpha + board * (1 - alpha)).toString();
      context.fillStyle = `rgb(${channel(0)},${channel(1)},${channel(2)})`;
      context.fillRect(column * CELL, row * CELL, CELL, CELL);
    }
  }
  const start = (REACH - Math.floor(sampleSize / 2)) * CELL;
  const side = sampleSize * CELL;
  context.lineWidth = 2;
  context.strokeStyle = inkCasing(ink, 0.9);
  context.strokeRect(start - 3, start - 3, side + 6, side + 6);
  context.strokeStyle = ink.ink;
  context.strokeRect(start - 1, start - 1, side + 2, side + 2);
}
