/**
 * Human-directed Patch tool core.  The caller supplies both the selected target
 * and the drag offset; this module never discovers a region or source itself.
 */
import type { PixelBuffer } from '@/lib/export/encode';
import { healRegion } from './heal';

export interface PatchSelection {
  width: number;
  height: number;
  data: ArrayLike<number>;
}

export interface PatchResult {
  output: Uint8ClampedArray;
  rect: { x: number; y: number; w: number; h: number };
}

/**
 * Poisson-blends pixels copied from the source offset into an explicit
 * selection. Source coordinates are layer-local; callers convert the visible
 * document drag before reaching this pure function.
 */
export function patchSelection(
  image: PixelBuffer,
  selection: PatchSelection,
  offset: Readonly<{ x: number; y: number }>,
): PatchResult | null {
  if (selection.width !== image.width || selection.height !== image.height) return null;
  const dx = Math.round(offset.x);
  const dy = Math.round(offset.y);
  let x0 = image.width;
  let y0 = image.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < image.height; y += 1) for (let x = 0; x < image.width; x += 1) {
    if ((selection.data[y * image.width + x] ?? 0) <= 0.5) continue;
    const sx = x + dx;
    const sy = y + dy;
    if (sx < 0 || sy < 0 || sx >= image.width || sy >= image.height) return null;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  if (x1 < x0 || y1 < y0) return null;

  // Include a one-pixel fixed boundary around the selected target when
  // available so the harmonic correction closes the seam cleanly.
  const rx0 = Math.max(0, x0 - 1);
  const ry0 = Math.max(0, y0 - 1);
  const rx1 = Math.min(image.width, x1 + 2);
  const ry1 = Math.min(image.height, y1 + 2);
  const width = rx1 - rx0;
  const height = ry1 - ry0;
  if (width < 3 || height < 3) return null;
  const source = new Uint8ClampedArray(width * height * 4);
  const destination = new Uint8ClampedArray(width * height * 4);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const tx = rx0 + x;
    const ty = ry0 + y;
    const targetIndex = (ty * image.width + tx) * 4;
    const localIndex = (y * width + x) * 4;
    const sx = Math.min(image.width - 1, Math.max(0, tx + dx));
    const sy = Math.min(image.height - 1, Math.max(0, ty + dy));
    const sourceIndex = (sy * image.width + sx) * 4;
    for (let channel = 0; channel < 4; channel += 1) {
      source[localIndex + channel] = image.data[sourceIndex + channel] ?? 0;
      destination[localIndex + channel] = image.data[targetIndex + channel] ?? 0;
    }
    mask[y * width + x] = (selection.data[ty * image.width + tx] ?? 0) > 0.5 ? 1 : 0;
  }
  const healed = healRegion(source, destination, mask, width, height, { cap: 256 });
  const output = new Uint8ClampedArray(image.data);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (!mask[y * width + x]) continue;
    const targetIndex = ((ry0 + y) * image.width + rx0 + x) * 4;
    const localIndex = (y * width + x) * 4;
    output[targetIndex] = healed[localIndex];
    output[targetIndex + 1] = healed[localIndex + 1];
    output[targetIndex + 2] = healed[localIndex + 2];
  }
  return { output, rect: { x: rx0, y: ry0, w: width, h: height } };
}
