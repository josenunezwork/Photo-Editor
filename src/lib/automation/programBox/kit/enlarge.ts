/** A cut thing larger than its own pixels, by the way Image Size's Detail goes: edges stay clean where a plain one gets soft. */
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { detailSourceRows, enlargeBand, type WriteHalf } from '@/lib/detailUpscale';

import { resize, type Picture } from './pictures';

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
/** 0 is natural, 1 is crisp. */
const CRISP = 0.5;
/** So near the outline a rest of the old ground can still lie in the color: made crisp, it would be seen. */
const RIM = 4, SOLID = 250, HOLDS = 64;

const one = new Float32Array(1), bits = new Uint32Array(one.buffer);
/** For 0 to 1: what is too small for a half float is nothing. */
function half(value: number): number {
  one[0] = value;
  const exponent = ((bits[0]! >> 23) & 255) - 112;
  return value > 0 && exponent > 0 ? (exponent << 10) + ((bits[0]! >> 13) & 1023) : 0;
}
const writeHalf: WriteHalf = (values, target, at) => { for (let n = 0; n < values.length; n += 1) target[at + n] = half(values[n]!); };
/** Every half float from 0 to 1 as it is stored: light in the one, cover in the other. */
const UP_TO_ONE = 0x3c00;
let light: Uint8Array | null = null, cover: Uint8Array | null = null;
function tables(): { readonly light: Uint8Array; readonly cover: Uint8Array } {
  const value = (stored: number): number => (stored < 1024 ? 0 : (1 + (stored & 1023) / 1024) * 2 ** ((stored >> 10) - 15));
  light ??= Uint8Array.from({ length: UP_TO_ONE + 1 }, (_, stored) => Math.round(255 * linearToSrgbChannel(value(stored))));
  cover ??= Uint8Array.from({ length: UP_TO_ONE + 1 }, (_, stored) => Math.round(255 * value(stored)));
  return { light, cover };
}

/** 1 for each pixel that has one that is not solid within RIM, across and then down. */
function nearClear(data: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const across = new Uint8Array(width * height), both = new Uint8Array(width * height);
  for (let p = 0; p < across.length; p += 1) if (data[p * 4 + 3]! < SOLID) { const x = p % width; across.fill(1, p - Math.min(RIM, x), p + Math.min(RIM, width - 1 - x) + 1); }
  for (let y = 0; y < height; y += 1) for (let v = Math.max(0, y - RIM); v <= Math.min(height - 1, y + RIM); v += 1) for (let x = 0; x < width; x += 1) if (across[v * width + x]) both[y * width + x] = 1;
  return both;
}

export function enlargeWithDetail(from: Picture, { height, width }: { readonly width: number; readonly height: number }): Picture {
  const band = { width: from.width, height: from.height, targetWidth: width, targetHeight: height, crispness: CRISP, top: 0, bottom: height }, [first, end] = detailSourceRows(band), known = tables();
  const pixels = new Uint16Array((end - first) * from.width * 4), start = first * from.width * 4;
  for (let at = 0; at < pixels.length; at += 1) pixels[at] = half(at % 4 === 3 ? from.data[start + at]! / 255 : LINEAR[from.data[start + at]!]!);
  const tiles = enlargeBand({ ...band, pixels }, writeHalf);
  let tile = tiles.next();
  while (!tile.done) tile = tiles.next();
  const data = new Uint8ClampedArray(width * height * 4), row = width * 4;
  // Its rows come from the bottom up.
  for (let y = 0; y < height; y += 1) for (let x = 0; x < row; x += 1) { const stored = Math.min(UP_TO_ONE, tile.value[(height - 1 - y) * row + x]!); data[y * row + x] = (x % 4 === 3 ? known.cover : known.light)[stored]!; }
  const rim = nearClear(data, width, height);
  if (rim.includes(1)) {
    const plain = resize(from, { width, height, fit: 'stretch' }).data;
    for (let p = 0; p < rim.length; p += 1) if (rim[p] && plain[p * 4 + 3]! >= HOLDS) data.set(plain.subarray(p * 4, p * 4 + 3), p * 4);
  }
  return { width, height, left: from.left, top: from.top, data };
}
