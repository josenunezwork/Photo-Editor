/** How strongly a JPEG has to be pressed so that its file is no heavier than asked: read off pieces of the picture, so that a large one need not be written many times. */
import { encode } from 'jpeg-js';

import type { Picture } from './pictures';

/** Pieces of so many pixels a side, all together at most so many pixels. */
const PIECE = 64, SAMPLE = 500_000;
/** The best it is saved with, and the least that still looks good. */
const BEST = 92, LEAST = 55;
/** The head of the file, and a little room: other writers press a little differently. */
const HEAD = 700, ROOM = 0.93;

/** Tiles spread evenly over the picture, side by side. */
function sampleOf({ data, height, width }: Picture): { readonly width: number; readonly height: number; readonly data: Uint8Array } {
  const cols = Math.max(1, Math.floor(width / PIECE)), rows = Math.max(1, Math.floor(height / PIECE)), all = cols * rows, many = Math.min(all, Math.floor(SAMPLE / PIECE / PIECE)), across = Math.ceil(Math.sqrt(many)), down = Math.ceil(many / across), out = new Uint8Array(across * down * PIECE * PIECE * 4);
  for (let n = 0; n < across * down; n += 1) {
    const at = Math.floor((n % many + 0.5) * all / many), x = at % cols * PIECE, y = Math.floor(at / cols) * PIECE, left = n % across * PIECE, top = Math.floor(n / across) * PIECE;
    for (let row = 0; row < PIECE; row += 1) { const from = (Math.min(height - 1, y + row) * width + x) * 4; out.set(data.subarray(from, from + Math.min(PIECE, width - x) * 4), ((top + row) * across * PIECE + left) * 4); }
  }
  return { width: across * PIECE, height: down * PIECE, data: out };
}

/** From 1 to 100. `isEnough`: whether it still looks good then; if not, the picture has to be smaller. */
export function qualityFor(picture: Picture, bytes: number): { readonly quality: number; readonly isEnough: boolean } {
  const sample = sampleOf(picture), times = picture.width * picture.height / (sample.width * sample.height), weighs = (quality: number): number => HEAD + (encode(sample, quality).data.length - HEAD) * times;
  let low = LEAST, high = BEST;
  if (weighs(BEST) <= bytes * ROOM) return { quality: BEST, isEnough: true };
  if (weighs(LEAST) > bytes * ROOM) return { quality: LEAST, isEnough: false };
  while (high - low > 1) { const middle = (low + high) >> 1; if (weighs(middle) <= bytes * ROOM) low = middle; else high = middle; }
  return { quality: low, isEnough: true };
}

const qualities = new WeakMap<object, number>();
export function rememberQuality<T extends object>(picture: T, quality: number): T { qualities.set(picture, quality); return picture; }
/** What this picture is to be saved with, where its file was asked to be light. */
export const qualityOf = (picture: object): number | undefined => qualities.get(picture);
