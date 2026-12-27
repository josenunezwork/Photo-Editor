import { fillSmooth } from '@/lib/fill/smoothFill';
import { FILL_HOLE, FILL_IGNORED, fillTexture } from '@/lib/fill/textureFill';
import type { TextureFillNative } from '@/lib/fill/textureFillWasm';
import type { ScratchCover } from '@/tools/paint/healScratch';

import { cutOut } from './patches';
import type { RestoreImage } from './restoreTypes';

/** How much of the photo around a piece the fill may copy from, in pixels. */
export const SURROUND = 60;

/** The picture with the covered pixels filled: every other piece first, then the ones between them. `pieces` tells for each pixel of the cover which one it belongs to, -1 for none. */
export function fillPieces(picture: RestoreImage, { rect, cover }: ScratchCover, pieces: Int16Array, native: TextureFillNative | null): RestoreImage {
  const { width, height, data: ground } = picture, filled = new Uint8Array(ground);
  const covered = [...new Set(pieces)].filter((piece) => piece >= 0).sort((a, b) => a - b);
  for (const turn of [0, 1]) for (const piece of covered.filter((one) => one % 2 === turn)) {
    let [left, top, right, bottom] = [Infinity, Infinity, -1, -1];
    for (let i = 0; i < pieces.length; i += 1) if (pieces[i] === piece) {
      const x = rect.x + (i % rect.w), y = rect.y + Math.floor(i / rect.w);
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    const x0 = Math.max(0, left - SURROUND), y0 = Math.max(0, top - SURROUND);
    const around = cutOut({ width, height, data: filled }, { x: x0, y: y0, width: Math.min(width, right + SURROUND + 1) - x0, height: Math.min(height, bottom + SURROUND + 1) - y0 });
    const roles = new Uint8Array(around.width * around.height);
    for (let i = 0; i < roles.length; i += 1) {
      const x = x0 + (i % around.width) - rect.x, y = y0 + Math.floor(i / around.width) - rect.y;
      const other = x < 0 || y < 0 || x >= rect.w || y >= rect.h ? -1 : pieces[y * rect.w + x]!;
      if (other === piece) roles[i] = FILL_HOLE;
      else if (around.data[i * 4 + 3] !== 255 || (other >= 0 && (turn === 0 || other % 2 === 1))) roles[i] = FILL_IGNORED;
    }
    const image = { ...around, data: new Uint8ClampedArray(around.data) };
    const fill = fillTexture(image, roles, { seed: 1, native }) ?? fillSmooth(image, roles, { seed: 1, native });
    if (fill) for (let i = 0; i < roles.length; i += 1) if (roles[i] === FILL_HOLE) {
      const to = ((y0 + Math.floor(i / around.width)) * width + x0 + (i % around.width)) * 4;
      for (let c = 0; c < 3; c += 1) filled[to + c] = fill[i * 4 + c]!;
    }
  }
  const out = new Uint8Array(ground);
  for (let i = 0; i < cover.length; i += 1) if (cover[i]! > 0) {
    const to = ((rect.y + Math.floor(i / rect.w)) * width + rect.x + (i % rect.w)) * 4;
    for (let c = 0; c < 3; c += 1) out[to + c] = Math.round(ground[to + c]! + (filled[to + c]! - ground[to + c]!) * cover[i]!);
  }
  return { width, height, data: out };
}
