import type { TextureFillNative } from '@/lib/fill/textureFillWasm';

import { SURROUND, fillPieces } from './fillPieces';
import type { WaterStain } from './findWaterStains';
import { liftStainsInPlace } from './measureStain';
import { cutOut, patchesWhereChanged, type Patch } from './patches';
import type { RestoreImage } from './restoreTypes';

/** How far to each side of the outline a line may stay, and where the ground beside it is read, in pixels of the picture stains are measured in. */
const LINE = 4;
const GROUND = 8;
/** The outline is looked at in squares of this size, and filled where it differs from its ground by so many levels. */
const LOOK = 14;
const SHOWS = 1;
const GRAY = 80;
/** The size of one filled piece in pixels, and how many may lie side by side: an odd number, so that no two beside each other are filled together. */
const PIECE = 160;
const ROW = 101;

/**
 * The hair-thin line that stays along the outline of a lifted water stain, filled from both sides. The lift is an adjustment over
 * the photo, so the pixels that come back are as dark as it needs them. `photo` is left as it is.
 */
export function mendStainRims(photo: RestoreImage, stains: readonly WaterStain[], native: TextureFillNative | null): Patch[] {
  return stains.flatMap((stain) => {
    const up = stain.width / stain.columns, room = Math.ceil(SURROUND + GROUND * up), x = Math.max(0, Math.floor(stain.x) - room), y = Math.max(0, Math.floor(stain.y) - room);
    const rect = { x, y, width: Math.min(photo.width, Math.ceil(stain.x + stain.width) + room) - x, height: Math.min(photo.height, Math.ceil(stain.y + stain.height) + room) - y }, { width: w, height: h } = rect;
    const before = cutOut(photo, rect), lifted = { ...before, data: before.data.slice() }, here = stains.map((one) => ({ ...one, x: one.x - x, y: one.y - y }));
    liftStainsInPlace(lifted, here);
    // How much it lifts is read from a plain gray: white paper ends at white, and would tell of less.
    const gray = { width: w, height: h, data: new Uint8Array(w * h * 4).fill(GRAY) };
    liftStainsInPlace(gray, here);
    const far = new Float32Array(w * h).fill(GROUND + 1);
    for (let v = 0; v < h; v += 1) for (let u = 0; u < w; u += 1) {
      const p = Math.max(0, Math.min(stain.columns - 1.001, (u + 0.5 + x - stain.x) / up - 0.5)), q = Math.max(0, Math.min(stain.rows - 1.001, (v + 0.5 + y - stain.y) / up - 0.5)), i = Math.floor(p), j = Math.floor(q), at = j * stain.columns + i;
      if (u + x < stain.x || v + y < stain.y || u + x >= stain.x + stain.width || v + y >= stain.y + stain.height) continue;
      far[v * w + u] = (stain.far[at]! * (1 - p + i) + stain.far[at + 1]! * (p - i)) * (1 - q + j) + (stain.far[at + stain.columns]! * (1 - p + i) + stain.far[at + stain.columns + 1]! * (p - i)) * (q - j);
    }
    const size = Math.max(8, Math.round(LOOK * up)), across = Math.ceil(w / size), sums = new Float64Array(across * Math.ceil(h / size) * 8);
    for (let i = 0; i < far.length; i += 1) {
      const off = Math.abs(far[i]!), isGround = off > LINE;
      if (off > GROUND || (!isGround && off > LINE * 0.4)) continue;
      const to = (Math.floor(Math.floor(i / w) / size) * across + Math.floor((i % w) / size)) * 8 + (isGround ? 4 : 0);
      for (let c = 0; c < 3; c += 1) sums[to + c]! += lifted.data[i * 4 + c]!;
      sums[to + 3]! += 1;
    }
    const shows = Uint8Array.from({ length: sums.length / 8 }, (_, n) => { const on = sums[n * 8 + 3]!, beside = sums[n * 8 + 7]!; return Number(on > 0 && beside > 0 && [0, 1, 2].some((c) => Math.abs(sums[n * 8 + c]! / on - sums[n * 8 + 4 + c]! / beside) > SHOWS)); });
    const cover = Float32Array.from(far, (value, i) => (shows[Math.floor(Math.floor(i / w) / size) * across + Math.floor((i % w) / size)] ? Math.max(0, Math.min(1, (LINE - Math.abs(value)) * up)) : 0));
    const pieces = Int16Array.from(cover, (value, i) => (value > 0 ? Math.floor(Math.floor(i / w) / PIECE) * ROW + Math.floor((i % w) / PIECE) : -1));
    const filled = fillPieces(lifted, { rect: { x: 0, y: 0, w, h }, cover }, pieces, native), after = { ...before, data: before.data.slice() };
    for (let i = 0; i < cover.length; i += 1) if (cover[i]! > 0) for (let c = i * 4; c < i * 4 + 3; c += 1) after.data[c] = Math.max(0, Math.min(255, Math.round((filled.data[c]! * GRAY) / Math.max(1, gray.data[c]!))));
    return patchesWhereChanged(before, after, x, y);
  });
}
