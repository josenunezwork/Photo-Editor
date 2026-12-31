/**
 * What a filling cuts through. A shadow with an edge, the end of a strap or a piece that the mark left out ran on over the rim of the mark; now it
 * breaks off there and gives the filling away. Where such a piece ends close by it belongs to what went, and goes along. What goes on farther is
 * a crack, a board or another thing: that stays.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { grown } from '@/lib/automation/cutTool/grown';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

/** Steps of a logarithm in one of the three colors: with less than the first it ran on over the rim, with more than the second it breaks off there. */
const RAN_ON = 0.12, BREAKS = 0.3;
/** Along so much of the rim, in shares of the place's length, and so many pixels at least. */
const ALONG = 0.02, LEAST = 8;
/** One piece goes on while its color is no farther than that from where it breaks off, and no pixel farther than that from the one before. */
const ITS_OWN = 0.8, NEXT = 0.25;
/** It is no larger than such a share of what goes, and reaches no farther from it than such a share of its length. */
const LARGEST = 0.12, FARTHEST = 0.25;
/** The soft rim of the piece. */
const HAIR = 2;

export interface Broken { /** The pieces that go along. */ readonly pieces: Uint8Array; /** So many pixels of the rim cut something off, whether it goes along or not. */ readonly many: number }

/** `went`: 1 where `after` was filled anew; `stays`: 1 where nothing may go. All of one size. */
export function brokenOff(before: Pixels, after: Pixels, went: Uint8Array, stays: Uint8Array): Broken {
  const { height, width } = before, size = width * height, light = Float32Array.from({ length: 256 }, (_, value) => Math.log(value + 8)), cut = new Uint8Array(size), pieces = new Uint8Array(size);
  const step = ({ data }: Pixels, p: number, q: number): number => { let most = 0; for (let c = 0; c < 3; c += 1) { const by = Math.abs(light[data[p * 4 + c]!]! - light[data[q * 4 + c]!]!); if (by > most) most = by; } return most; };
  let area = 0, left = width, top = height, right = 0, bottom = 0, many = 0;
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) if (went[p]) { area += 1; if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y; }
  for (let y = Math.max(2, top - 1); y <= Math.min(height - 4, bottom + 1); y += 1) for (let x = Math.max(2, left - 1); x <= Math.min(width - 4, right + 1); x += 1) for (const on of [1, width]) {
    const p = y * width + x;
    if (went[p] === went[p + on]) continue;
    // Two pixels to each side: a filling runs out softly over the rim itself.
    const a = p - on, b = p + on * 2, outer = went[p] ? b : a;
    if (!went[outer] && step(before, a, b) < RAN_ON && step(after, a, b) > BREAKS) { cut[outer] = 1; many += 1; }
  }
  const long = Math.max(right - left, bottom - top), least = Math.max(LEAST, ALONG * long), { components, labels } = labelComponents(grown(cut, width, height, 1), width, height), starts = new Map<number, number[]>();
  for (let p = 0; p < size; p += 1) if (cut[p]) { const all = starts.get(labels[p]!); if (all) all.push(p); else starts.set(labels[p]!, [p]); }
  for (const { id } of components) {
    const piece = starts.get(id) ?? [];
    if (piece.length < least) continue;
    const middle = [0, 1, 2].map((c) => piece.map((p) => light[before.data[p * 4 + c]!]!).sort((one, other) => one - other)[piece.length >> 1]!), seen = new Set(piece), far = FARTHEST * long;
    let isWhole = true;
    for (const p of piece) {
      const x = p % width, y = Math.floor(p / width);
      if (seen.size > LARGEST * area || stays[p] || x < left - far || x > right + far || y < top - far || y > bottom + far) { isWhole = false; break; }
      for (const q of [x ? p - 1 : p, x < width - 1 ? p + 1 : p, y ? p - width : p, y < height - 1 ? p + width : p]) if (!seen.has(q) && !went[q] && step(before, p, q) < NEXT && middle.every((one, c) => Math.abs(one - light[before.data[q * 4 + c]!]!) < ITS_OWN)) { seen.add(q); piece.push(q); }
    }
    if (isWhole) for (const p of piece) pieces[p] = 1;
  }
  return { many, pieces: pieces.includes(1) ? grown(pieces, width, height, HAIR).map((is, p) => Number(is && !stays[p])) as Uint8Array<ArrayBuffer> : pieces };
}
