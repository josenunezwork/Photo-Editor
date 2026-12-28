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

/** From here a difference stands out by itself, in color steps; where another thing is drawn, half of it does. */
const STANDS_OUT = 9;
const SMALLEST = 0.004;
/** Places nearer than this share of the photo are one for a person. */
const NEAR = 0.06;

/** How much is drawn round each pixel. */
const drawing = (data: Uint8Array | Uint8ClampedArray, pixel: number, width: number): number =>
  Math.abs(data[pixel * 4 + 1]! - (data[pixel * 4 + 5] ?? data[pixel * 4 + 1]!)) + Math.abs(data[pixel * 4 + 1]! - (data[(pixel + width) * 4 + 1] ?? data[pixel * 4 + 1]!));

/** Finds what is left of the difference between the steps on the before and the after, as places a person can look at. */
export function readUnexplained({ width, height, before, after, sameDrawing, partsReplaced }: PairLaidOver, drawn: Raster): UnexplainedPlace[] {
  const size = width * height, off = new Uint8Array(size);
  /** What the after shows of the photo: a crop has its own edges. */
  const seen = { left: width, right: 0, top: height, bottom: 0 };
  for (let i = 0; i < size; i += 1) {
    if (!after.data[i * 4 + 3]) continue;
    const x = i % width, y = (i - x) / width;
    seen.left = Math.min(seen.left, x); seen.right = Math.max(seen.right, x); seen.top = Math.min(seen.top, y); seen.bottom = Math.max(seen.bottom, y);
    const apart = deltaE2000Lab(srgb8ToLab(drawn.data[i * 4]!, drawn.data[i * 4 + 1]!, drawn.data[i * 4 + 2]!), srgb8ToLab(after.data[i * 4]!, after.data[i * 4 + 1]!, after.data[i * 4 + 2]!));
    off[i] = apart > STANDS_OUT * (sameDrawing[i]! > 0.8 ? 1.6 : sameDrawing[i]! < 0.15 ? 0.5 : 1) ? 1 : 0;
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
    queue[tail++] = from; solid[from] = 2;
    while (head < tail) {
      const pixel = queue[head++]!, x = pixel % width, y = (pixel - x) / width;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      was += drawing(before.data, pixel, width); is += drawing(after.data, pixel, width);
      // A gap of a pixel or two does not make two places.
      for (let v = -2; v <= 2; v += 1) for (let u = -2; u <= 2; u += 1) {
        const near = pixel + v * width + u;
        if (near >= 0 && near < size && solid[near] === 1 && Math.abs(near % width - x) <= 2) { solid[near] = 2; queue[tail++] = near; }
      }
    }
    const share = tail / size;
    if (share < SMALLEST) continue;
    const rim = width * 0.05, sides = [left - seen.left, seen.right - right, top - seen.top, seen.bottom - bottom].filter(gap => gap < rim).length;
    const ground = share > 0.12 && sides >= 3;
    places.push({
      kind: ground ? 'ground' : was > is * 1.5 ? 'gone' : is > was * 1.5 ? 'new' : 'other',
      left: left / width, top: top / height, right: (right + 1) / width, bottom: (bottom + 1) / height, share,
    });
  }
  places.sort((a, b) => b.share - a.share);
  // Another ground says it all: what stands or lies on it came with it.
  const ground = places.find(({ kind }) => kind === 'ground');
  if (ground) return [ground];
  // A replaced flat backdrop whose color sits near the old light studio sweep still shows up in `sameDrawing === 0` around the unexplained rim/shadow.
  if (partsReplaced && places.length > 0) {
    const rim = width * 0.05, visited = new Uint8Array(size);
    for (let from = 0; from < size; from += 1) {
      if (visited[from] || !after.data[from * 4 + 3] || sameDrawing[from]! !== 0) continue;
      let head = 0, tail = 0, left = width, right = 0, top = height, bottom = 0, touchesOff = false;
      queue[tail++] = from; visited[from] = 1;
      while (head < tail) {
        const pixel = queue[head++]!, x = pixel % width, y = (pixel - x) / width;
        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
        if (solid[pixel] === 2) touchesOff = true;
        for (const next of [x > 0 ? pixel - 1 : -1, x + 1 < width ? pixel + 1 : -1, pixel - width, pixel + width]) {
          if (next >= 0 && next < size && !visited[next] && after.data[next * 4 + 3] && sameDrawing[next]! === 0) {
            visited[next] = 1; queue[tail++] = next;
          }
        }
      }
      const share = tail / size;
      const sides = [left - seen.left, seen.right - right, top - seen.top, seen.bottom - bottom].filter(gap => gap < rim).length;
      if (touchesOff && share > 0.12 && sides >= 3) {
        return [{ kind: 'ground', left: left / width, top: top / height, right: (right + 1) / width, bottom: (bottom + 1) / height, share }];
      }
    }
  }
  const joined: UnexplainedPlace[] = [];
  for (const place of places) {
    const at = joined.findIndex(one => one.kind === place.kind && one.left < place.right + NEAR && place.left < one.right + NEAR && one.top < place.bottom + NEAR && place.top < one.bottom + NEAR);
    const one = joined[at];
    if (!one) { joined.push(place); continue; }
    joined[at] = {
      kind: one.kind, left: Math.min(one.left, place.left), top: Math.min(one.top, place.top), right: Math.max(one.right, place.right), bottom: Math.max(one.bottom, place.bottom),
      share: one.share + place.share,
    };
  }
  return joined.slice(0, 3);
}
