import type { RestoreImage } from './restoreTypes';

/**
 * A tile of repaired pixels: opaque where the repair changed the photo, clear elsewhere. The clear pixels right beside
 * hide the photo's color. A layer that is turned or scaled mixes neighbors, and black ones would draw a dark line round the repair.
 */
export interface Patch {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** A fold runs right across the photo and changes little of it, so only the tiles on its way are kept. */
const TILE = 256;

export function cutOut({ width, data }: RestoreImage, rect: Rect): RestoreImage & { readonly data: Uint8Array } {
  const out = new Uint8Array(rect.width * rect.height * 4);
  for (let y = 0; y < rect.height; y += 1) {
    const from = ((rect.y + y) * width + rect.x) * 4;
    out.set(data.subarray(from, from + rect.width * 4), y * rect.width * 4);
  }
  return { width: rect.width, height: rect.height, data: out };
}

/** What `after` has other than `before`, where both lie at `x`, `y` of the photo. Nothing is painted where the photo is see-through. */
export function patchesWhereChanged(before: RestoreImage, after: RestoreImage, x: number, y: number): Patch[] {
  const patches: Patch[] = [], differs = (at: number): boolean => before.data[at + 3] === 255
    && (before.data[at] !== after.data[at] || before.data[at + 1] !== after.data[at + 1] || before.data[at + 2] !== after.data[at + 2]);
  for (let top = 0; top < before.height; top += TILE) for (let left = 0; left < before.width; left += TILE) {
    const width = Math.min(TILE, before.width - left), height = Math.min(TILE, before.height - top), data = new Uint8Array(width * height * 4);
    let isChanged = false;
    for (let v = -1; v <= height; v += 1) for (let u = -1; u <= width; u += 1) {
      const row = top + v, column = left + u;
      if (row < 0 || column < 0 || row >= before.height || column >= before.width || !differs((row * before.width + column) * 4)) continue;
      for (let j = Math.max(0, v - 1); j <= Math.min(height - 1, v + 1); j += 1) for (let i = Math.max(0, u - 1); i <= Math.min(width - 1, u + 1); i += 1) {
        const from = ((top + j) * before.width + left + i) * 4, to = (j * width + i) * 4;
        data[to] = after.data[from]!; data[to + 1] = after.data[from + 1]!; data[to + 2] = after.data[from + 2]!;
        if (i === u && j === v) data[to + 3] = 255;
      }
      isChanged = true;
    }
    if (isChanged) patches.push({ x: x + left, y: y + top, width, height, data });
  }
  return patches;
}

/** Puts patches on `target`, which must be larger than all of them together. */
export function layPatches({ width, data }: RestoreImage, patches: readonly Patch[], { x, y } = { x: 0, y: 0 }): void {
  for (const patch of patches) for (let v = 0; v < patch.height; v += 1) for (let u = 0; u < patch.width; u += 1) {
    const from = (v * patch.width + u) * 4, to = ((patch.y - y + v) * width + patch.x - x + u) * 4;
    const isOpaque = patch.data[from + 3] === 255, hidesColor = patch.data[from]! + patch.data[from + 1]! + patch.data[from + 2]! > 0;
    if (!isOpaque && (!hidesColor || data[to + 3])) continue;
    data[to] = patch.data[from]!; data[to + 1] = patch.data[from + 1]!; data[to + 2] = patch.data[from + 2]!;
    if (isOpaque) data[to + 3] = 255;
  }
}

/** The smallest rectangle around all patches, or null when there are none. */
export function boundsOfPatches(patches: readonly Patch[]): Rect | null {
  if (!patches.length) return null;
  const x = Math.min(...patches.map((p) => p.x)), y = Math.min(...patches.map((p) => p.y));
  return { x, y, width: Math.max(...patches.map((p) => p.x + p.width)) - x, height: Math.max(...patches.map((p) => p.y + p.height)) - y };
}
