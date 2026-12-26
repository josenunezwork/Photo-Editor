import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';

import type { RestoreImage, SoftnessParams } from './restoreTypes';

/** The long edge it is measured at: a camera with more pixels than that spreads each edge over several of them. */
const MEASURE_EDGE = 3000;
/** Strips across the photo that are read, and their height in pixels. */
const STRIPS = 5;
const STRIP = 80;
/** Steps in light that count as an edge, and the share of them, the strongest, that tell. */
const LEAST_STEP = 12;
const STRONGEST = 0.15;
/** Weights of a blur with a radius of one pixel. */
const BLUR = [0.06136, 0.24477, 0.38774, 0.24477, 0.06136] as const;
/**
 * The share of a step that this blur takes: a third or more from a crisp edge. In a soft picture it is less than this at the
 * middle one of the strongest edges, and even at a crisper one among them.
 */
const SOFT = { middle: 0.215, crisper: 0.285 } as const;

/** Whether even the strongest edges of a photo are soft, and what sharpens them. */
export function findSoftness(photo: RestoreImage): SoftnessParams | null {
  const { width, height, data } = downsamplePixelBuffer({ width: photo.width, height: photo.height, data: photo.data as Uint8Array }, MEASURE_EDGE);
  const high = Math.min(STRIP, Math.floor(height / STRIPS)), steps: { readonly step: number; readonly loss: number }[] = [];
  for (let strip = 0; strip < STRIPS; strip += 1) {
    const top = Math.round(((height - high) * (strip + 0.5)) / STRIPS), light = new Float32Array(width * high), row = new Float32Array(width * high), blurred = new Float32Array(width * high);
    for (let i = 0; i < light.length; i += 1) {
      const at = (top * width + i) * 4;
      light[i] = 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;
    }
    for (let y = 0; y < high; y += 1) for (let x = 2; x < width - 2; x += 1) for (let k = 0; k < 5; k += 1) row[y * width + x]! += light[y * width + x + k - 2]! * BLUR[k]!;
    for (let y = 2; y < high - 2; y += 1) for (let x = 2; x < width - 2; x += 1) for (let k = 0; k < 5; k += 1) blurred[y * width + x]! += row[(y + k - 2) * width + x]! * BLUR[k]!;
    for (let y = 3; y < high - 3; y += 2) for (let x = 3; x < width - 3; x += 2) {
      const i = y * width + x, step = Math.hypot(light[i + 1]! - light[i - 1]!, light[i + width]! - light[i - width]!);
      if (step >= LEAST_STEP) steps.push({ step, loss: 1 - Math.hypot(blurred[i + 1]! - blurred[i - 1]!, blurred[i + width]! - blurred[i - width]!) / step });
    }
  }
  const told = steps.sort((a, b) => b.step - a.step).slice(0, Math.floor(steps.length * STRONGEST)).map(({ loss }) => loss).sort((a, b) => a - b);
  if (told.length < 30) return null;
  const middle = told[told.length >> 1]!;
  if (middle >= SOFT.middle || told[Math.floor(told.length * 0.8)]! >= SOFT.crisper) return null;
  // An edge that spreads over r pixels is √(r² + 1) wide after the blur, so its step loses 1 - r / √(r² + 1).
  const left = 1 - middle, radius = left / Math.sqrt(1 - left * left);
  return { radius: Math.round(radius * (Math.max(photo.width, photo.height) / Math.max(width, height)) * 100) / 100, strength: 1 };
}
