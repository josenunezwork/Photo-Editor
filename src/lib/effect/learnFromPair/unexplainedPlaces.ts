import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { deltaE2000Lab, srgb8ToLab } from '@/lib/marketplace/color';

import type { PairLaidOver } from './layPairOver';

/** A part of the photo that no adjustment turns into what the after shows. */
export interface UnexplainedPlace {
  /** `ground`: what lies around the thing is another one; `gone` and `new`: something was there before, or is there now; `other`: it looks different. */
  readonly kind: 'ground' | 'gone' | 'new' | 'other';
  /** In shares of the photo. */
  readonly left: number; readonly top: number; readonly right: number; readonly bottom: number;
  /** How much of the photo it is, 0..1. */
  readonly share: number;
}

/** From here a difference stands out by itself, in color steps. */
const STANDS_OUT = 9;
const SMALLEST = 0.004;

/** How much is drawn round each pixel. */
const drawing = (data: Uint8Array | Uint8ClampedArray, pixel: number, width: number): number =>
  Math.abs(data[pixel * 4 + 1]! - (data[pixel * 4 + 5] ?? data[pixel * 4 + 1]!)) + Math.abs(data[pixel * 4 + 1]! - (data[(pixel + width) * 4 + 1] ?? data[pixel * 4 + 1]!));

/** Finds what is left of the difference between the steps on the before and the after, as places a person can look at. */
export function readUnexplained({ width, height, before, after, sameDrawing }: PairLaidOver, drawn: Raster): UnexplainedPlace[] {
  const size = width * height, off = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) {
    if (!after.data[i * 4 + 3]) continue;
    const apart = deltaE2000Lab(srgb8ToLab(drawn.data[i * 4]!, drawn.data[i * 4 + 1]!, drawn.data[i * 4 + 2]!), srgb8ToLab(after.data[i * 4]!, after.data[i * 4 + 1]!, after.data[i * 4 + 2]!));
    off[i] = apart > (sameDrawing[i]! > 0.8 ? STANDS_OUT * 1.6 : STANDS_OUT) ? 1 : 0;
  }
  // Thin lines along edges come from a slip by a pixel: a place is where most of a small square is off.
  const solid = new Uint8Array(size);
  for (let y = 2; y < height - 2; y += 1) for (let x = 2; x < width - 2; x += 1) {
    let sum = 0;
    for (let v = -2; v <= 2; v += 1) for (let u = -2; u <= 2; u += 1) sum += off[(y + v) * width + x + u]!;
    solid[y * width + x] = sum >= 17 ? 1 : 0;
  }
  const places: UnexplainedPlace[] = [], queue = new Int32Array(size);
  for (let from = 0; from < size; from += 1) {
    if (solid[from] !== 1) continue;
    let head = 0, tail = 0, left = width, right = 0, top = height, bottom = 0, was = 0, is = 0;
    const sides = new Set<string>();
    queue[tail++] = from; solid[from] = 2;
    while (head < tail) {
      const pixel = queue[head++]!, x = pixel % width, y = (pixel - x) / width;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      if (x < 4) sides.add('left'); if (x > width - 5) sides.add('right'); if (y < 4) sides.add('top'); if (y > height - 5) sides.add('bottom');
      was += drawing(before.data, pixel, width); is += drawing(after.data, pixel, width);
      // A gap of a pixel or two does not make two places.
      for (let v = -2; v <= 2; v += 1) for (let u = -2; u <= 2; u += 1) {
        const near = pixel + v * width + u;
        if (near >= 0 && near < size && solid[near] === 1 && Math.abs(near % width - x) <= 2) { solid[near] = 2; queue[tail++] = near; }
      }
    }
    const share = tail / size;
    if (share < SMALLEST) continue;
    const ground = share > 0.12 && sides.size >= 3;
    places.push({
      kind: ground ? 'ground' : was > is * 1.5 ? 'gone' : is > was * 1.5 ? 'new' : 'other',
      left: left / width, top: top / height, right: (right + 1) / width, bottom: (bottom + 1) / height, share,
    });
  }
  return places.sort((a, b) => b.share - a.share).slice(0, 4);
}
