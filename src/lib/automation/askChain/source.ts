/**
 * A place is done over from the photo, never from an earlier patch: a patch upon a patch gets softer each time, and what
 * was wrong in the first shows through the second.
 */
import { patches } from './ground';
import type { Picture, Piece } from './types';

export interface Below {
  /** Without what was made at the place before. */
  readonly picture: Picture;
  /** The hole, with all of the patches that were taken off. */
  readonly hole: Uint8Array;
  readonly gone: readonly string[];
}

/** Takes off every filled or painted patch that `hole` overlaps, whole, and makes it part of the hole. */
export function belowPatches(picture: Picture, hole: Uint8Array): Below {
  const { height, width } = picture, all = hole.slice(), gone: string[] = [];
  let isMore = true, stack = picture.stack;
  // A patch taken off makes the hole larger, and that may reach the next one.
  while (isMore) {
    isMore = false;
    stack = stack.map((piece): Piece => {
      if (piece.origin !== 'filled' && piece.origin !== 'painted') return piece;
      const { left, pixels, top } = piece, cover = new Uint8Array(width * height);
      for (let y = Math.max(0, -top); y < Math.min(pixels.height, height - top); y += 1) for (let x = Math.max(0, -left); x < Math.min(pixels.width, width - left); x += 1) cover[(y + top) * width + x + left] = pixels.data[(y * pixels.width + x) * 4 + 3]! ? 255 : 0;
      const { at, count } = patches(cover, width), isHit = new Uint8Array(count + 1);
      at.forEach((n, p) => { if (n && all[p]) isHit[n] = 1; });
      if (!isHit.some(Boolean)) return piece;
      const data = pixels.data.slice();
      at.forEach((n, p) => { if (!isHit[n]) return; all[p] = 1; const x = p % width - left, y = Math.floor(p / width) - top; data[(y * pixels.width + x) * 4 + 3] = 0; });
      for (const one of piece.gone ?? []) if (!gone.includes(one)) gone.push(one);
      isMore = true;
      return { ...piece, pixels: { ...pixels, data } };
    });
  }
  return { picture: { ...picture, stack: stack.filter((piece) => piece.origin === 'photo' || piece.pixels.data.some((value, at) => (at & 3) === 3 && value > 0)) }, hole: all, gone };
}
