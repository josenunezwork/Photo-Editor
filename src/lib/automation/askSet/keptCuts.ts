/** What a set knows of its photos, kept small: it meets each photo several times, and cutting is the slowest of all it does. */
import type { KnownPhoto } from './photoFacts';
import type { Pixels } from './types';

interface Runs { readonly values: Uint8Array; readonly lengths: Uint32Array }
/** A product is the photo's own pixels but for its rim: only what differs is kept. */
export interface KeptCut extends Pick<KnownPhoto, 'facts' | 'left' | 'light'> { readonly cover: Runs; readonly product: { readonly left: number; readonly top: number; readonly width: number; readonly height: number; readonly alpha: Runs; readonly at: Uint32Array; readonly colors: Uint8Array } | null }

function runsOf(all: Uint8Array): Runs {
  const values: number[] = [], lengths: number[] = [];
  for (let from = 0, p = 1; p <= all.length; p += 1) if (p === all.length || all[p] !== all[from]) { values.push(all[from]!); lengths.push(p - from); from = p; }
  return { values: Uint8Array.from(values), lengths: Uint32Array.from(lengths) };
}
function inFull({ lengths, values }: Runs, size: number): Uint8Array {
  const all = new Uint8Array(size);
  for (let n = 0, p = 0; n < values.length; n += 1) { all.fill(values[n]!, p, p + lengths[n]!); p += lengths[n]!; }
  return all;
}

export function packCut(photo: Pixels, { cover, facts, left: tint, light, product }: KnownPhoto): KeptCut {
  const all = { facts, light, left: tint, cover: runsOf(cover) };
  if (!product) return { ...all, product: null };
  const { data, height, left, top, width } = product, at: number[] = [], colors: number[] = [], alpha = new Uint8Array(width * height);
  for (let p = 0; p < width * height; p += 1) {
    const from = ((Math.floor(p / width) + top) * photo.width + p % width + left) * 4;
    alpha[p] = data[p * 4 + 3]!;
    if (data[p * 4] !== photo.data[from] || data[p * 4 + 1] !== photo.data[from + 1] || data[p * 4 + 2] !== photo.data[from + 2]) { at.push(p); colors.push(data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!); }
  }
  return { ...all, product: { left, top, width, height, alpha: runsOf(alpha), at: Uint32Array.from(at), colors: Uint8Array.from(colors) } };
}
export function unpackCut(photo: Pixels, { cover, product, ...said }: KeptCut): KnownPhoto {
  const all = { ...said, cover: inFull(cover, photo.width * photo.height) };
  if (!product) return { ...all, product: null };
  const { at, colors, height, left, top, width } = product, data = new Uint8ClampedArray(width * height * 4), alpha = inFull(product.alpha, width * height);
  for (let y = 0; y < height; y += 1) { const from = ((y + top) * photo.width + left) * 4; data.set(photo.data.subarray(from, from + width * 4), y * width * 4); }
  for (let p = 0; p < alpha.length; p += 1) data[p * 4 + 3] = alpha[p]!;
  at.forEach((p, n) => { data.set(colors.subarray(n * 3, n * 3 + 3), p * 4); });
  return { ...all, product: { width, height, data, left, top } };
}
