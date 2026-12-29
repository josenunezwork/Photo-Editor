/**
 * A place is done over from the photo, never from an earlier patch: a patch upon a patch gets softer each time, and what
 * was wrong in the first shows through the second. A painting is the exception: a small place in it is mended in it, or every mend
 * would draw all of it anew, and something else would be wrong each time.
 */
import { patches } from './ground';
import type { Gone, Picture, Piece } from './types';

export interface Below {
  /** Without what was made at the place before. */
  readonly picture: Picture;
  /** The hole, with all of the patches that were taken off. */
  readonly hole: Uint8Array;
  readonly gone: readonly Gone[];
}

/** Of a painted patch: past this it is done over, not mended. */
const MOST_MENDED = 0.35;

/** Takes off every filled patch that `hole` overlaps, and every painted one it covers a good part of, whole, and makes it part of the hole. */
export function belowPatches(picture: Picture, hole: Uint8Array): Below {
  const { height, width } = picture, all = hole.slice(), gone: Gone[] = [];
  let isMore = true, stack = picture.stack;
  // A patch taken off makes the hole larger, and that may reach the next one.
  while (isMore) {
    isMore = false;
    stack = stack.map((piece): Piece => {
      // What a program laid is a thing and no patch, even when an image model once drew it.
      if ((piece.origin !== 'filled' && piece.origin !== 'painted') || !piece.gone) return piece;
      const { left, pixels, top } = piece, cover = new Uint8Array(width * height);
      for (let y = Math.max(0, -top); y < Math.min(pixels.height, height - top); y += 1) for (let x = Math.max(0, -left); x < Math.min(pixels.width, width - left); x += 1) cover[(y + top) * width + x + left] = pixels.data[(y * pixels.width + x) * 4 + 3]! ? 255 : 0;
      const { at, count } = patches(cover, width), size = new Uint32Array(count + 1), over = new Uint32Array(count + 1);
      at.forEach((n, p) => { if (!n) return; size[n]! += 1; if (all[p]) over[n]! += 1; });
      const isHit = size.map((whole, n) => (n && over[n]! > (piece.origin === 'painted' ? whole * MOST_MENDED : 0) ? 1 : 0));
      if (!isHit.some(Boolean)) return piece;
      const data = pixels.data.slice();
      at.forEach((n, p) => { if (!isHit[n]) return; all[p] = 1; const x = p % width - left, y = Math.floor(p / width) - top; data[(y * pixels.width + x) * 4 + 3] = 0; });
      // Only what went at the places that are open again.
      for (const one of piece.gone ?? []) { let isOpen = false; for (let y = Math.max(0, one.box.top); y < Math.min(height, one.box.bottom) && !isOpen; y += 1) for (let x = Math.max(0, one.box.left); x < Math.min(width, one.box.right); x += 1) if (isHit[at[y * width + x]!]) { isOpen = true; break; } if (isOpen && !gone.some(({ what }) => what === one.what)) gone.push(one); }
      isMore = true;
      return { ...piece, pixels: { ...pixels, data } };
    });
  }
  return { picture: { ...picture, stack: stack.filter((piece) => piece.origin === 'photo' || piece.pixels.data.some((value, at) => (at & 3) === 3 && value > 0)) }, hole: all, gone };
}

const MOST_GOING = 0.7, MOST_ON = 0.5;
/** The things and the lettering a program laid over the picture, each as marks in its size: they lie exactly there, and stay. Without shadows and grounds, and without those of which most lies in `hole`. */
export function laidOver({ height, stack, width }: Picture, hole?: Uint8Array): Uint8Array[] {
  const asked = hole?.reduce((sum, is) => sum + (is ? 1 : 0), 0) ?? 0;
  return stack.flatMap(({ gone, left, name, pixels, source, top }) => {
    if (gone || source || /shadow/iu.test(name) || (pixels.width >= width && pixels.height >= height)) return [];
    const cover = new Uint8Array(width * height);
    let all = 0, going = 0;
    for (let y = Math.max(0, -top); y < Math.min(pixels.height, height - top); y += 1) for (let x = Math.max(0, -left); x < Math.min(pixels.width, width - left); x += 1) {
      if (pixels.data[(y * pixels.width + x) * 4 + 3]! < 40) continue;
      const p = (y + top) * width + x + left;
      cover[p] = 1; all += 1;
      if (hole?.[p]) going += 1;
    }
    // A place that lies on the thing itself is about the thing.
    return all && going <= all * MOST_GOING && (!hole || going < asked * MOST_ON) ? [cover] : [];
  });
}
