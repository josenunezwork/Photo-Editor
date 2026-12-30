/** A finder takes pale print and shine on a thing for the ground, and leaves holes there. The same cut with all that its outline closes in; whether a hole was an opening after all, a look tells. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import type { Thing } from './contract';

/** Smaller holes than this share of the thing nobody sees. Around a hole its soft rim goes with it, so far of the longer side. */
const LEAST = 0.0004, RIM = 0.004;

/** Null when it has no holes. */
export function withoutHoles(photo: Pixels, { box, pixels }: Pick<Thing, 'box' | 'pixels'>): Pixels | null {
  const { height, width } = pixels, { components, labels } = labelComponents(Uint8Array.from({ length: width * height }, (_, p) => Number(pixels.data[p * 4 + 3]! < 128)), width, height, 4), all = labels.reduce((sum, id) => sum + Number(id === 0), 0);
  const holes = components.filter(({ touchesFrame }) => !touchesFrame);
  if (holes.reduce((sum, { pixels: many }) => sum + many, 0) < all * LEAST) return null;
  const outside = new Set(components.filter(({ touchesFrame }) => touchesFrame).map(({ id }) => id)), rim = Math.max(1, Math.round(Math.max(width, height) * RIM)), data = pixels.data.slice(), near = new Uint8Array(width * height);
  // The soft edge to the outside stays as it was found.
  for (let p = 0; p < near.length; p += 1) if (outside.has(labels[p]!)) { const x = p % width, y = (p - x) / width; for (let v = Math.max(0, y - rim); v <= Math.min(height - 1, y + rim); v += rim) for (let u = Math.max(0, x - rim); u <= Math.min(width - 1, x + rim); u += rim) near[v * width + u] = 1; }
  const inside = new Set(holes.map(({ id }) => id));
  for (let p = 0; p < near.length; p += 1) {
    const cover = data[p * 4 + 3]!;
    if (cover === 255 || (!inside.has(labels[p]!) && (near[p] || outside.has(labels[p]!)))) continue;
    const x = p % width, from = (((p - x) / width + box.top) * photo.width + x + box.left) * 4;
    data.set(photo.data.subarray(from, from + 3), p * 4); data[p * 4 + 3] = 255;
  }
  return { width, height, data };
}

/** Pieces that hang in the air and are smaller than this share of the largest one are rests of the ground, or a tip that nobody can place. */
const CRUMB = 0.004;
/** The same without what floats loose beside it. */
export function withoutCrumbs(pixels: Pixels): Pixels {
  const { height, width } = pixels, { components, labels } = labelComponents(Uint8Array.from({ length: width * height }, (_, p) => Number(pixels.data[p * 4 + 3]! >= 25)), width, height, 8), most = components.reduce((sum, one) => Math.max(sum, one.pixels), 0), loose = new Set(components.filter((one) => one.pixels < most * CRUMB).map(({ id }) => id));
  if (!loose.size) return pixels;
  const data = pixels.data.slice();
  labels.forEach((id, p) => { if (loose.has(id)) data[p * 4 + 3] = 0; });
  return { width, height, data };
}
