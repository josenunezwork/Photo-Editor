/**
 * A picture from the service is never see-through, so a cut-out goes there on white. A new background covers that white.
 * A thing that is taken out or put in brings some of it along wherever it meets the see-through part.
 */
import type { AreaEditRect } from './areaEdit';
import type { DirectPicturePart } from './directPicture';

/** A small picture of the photo, RGBA. */
export interface SmallPhoto { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

const SOLID = 250;
/** Rounded corners and a soft border are less than this share of a photo; what surrounds a cut-out is more. */
const CUT_OUT_SHARE = 0.05;
/** A few soft pixels of a small picture say nothing about the place around a mark. */
const STRAY_SHARE = 0.01;

function clearShare({ width, data }: SmallPhoto, left: number, top: number, right: number, bottom: number): number {
  let clear = 0;
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) if (data[(y * width + x) * 4 + 3]! < SOLID) clear += 1;
  return clear / Math.max(1, (right - left) * (bottom - top));
}

export function isCutOut(small: SmallPhoto): boolean {
  return clearShare(small, 0, 0, small.width, small.height) >= CUT_OUT_SHARE;
}

/** Whether this place of a cut-out meets its see-through part, so that white would stand beside what is taken out or put in there. */
export function meetsSeeThrough(cutOut: SmallPhoto, { x, y, width, height }: AreaEditRect, photo: DirectPicturePart['photo']): boolean {
  const across = cutOut.width / photo.width, down = cutOut.height / photo.height;
  return clearShare(cutOut, Math.floor(x * across), Math.floor(y * down),
    Math.min(cutOut.width, Math.ceil((x + width) * across)), Math.min(cutOut.height, Math.ceil((y + height) * down))) > STRAY_SHARE;
}
