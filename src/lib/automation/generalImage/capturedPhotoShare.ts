/**
 * How much of the photo a captured picture shows, held with the picture itself. A turn that goes on with another picture
 * therefore reads that picture's own share. A picture with no share on record counts as the whole photo, so losing one
 * asks a question and never skips one.
 */
import type { AreaEditRect } from './areaEdit';
import type { GeneralImagePixels } from './types';

const shares = new WeakMap<GeneralImagePixels, number>();
/** Longest side of the small picture the photo's visible pixels are counted on. */
const SAMPLE_EDGE = 512;

export const capturedPhotoShare = (picture: GeneralImagePixels | null | undefined): number => (picture && shares.get(picture)) ?? 1;

export function rememberPhotoShare<T extends GeneralImagePixels>(picture: T, share: number): T {
  if (share > 0 && share <= 1) shares.set(picture, share);
  return picture;
}
/** For a copy of the picture, or a result painted on it: both show the same part of the photo. */
export const carryPhotoShare = <T extends GeneralImagePixels>(from: GeneralImagePixels, to: T): T => rememberPhotoShare(to, capturedPhotoShare(from));

/**
 * The visible photo pixels inside `crop` as a share of all visible photo pixels; empty canvas is not photo. It is counted
 * on a small copy of the document, and a pixel of that copy counts as shown when the crop touches it.
 */
export function cropPhotoShare(readSample: (longestEdge: number) => { width: number; height: number; data: Uint8Array }, document: Readonly<{ width: number; height: number }>, crop: AreaEditRect): number {
  let sample;
  try { sample = readSample(SAMPLE_EDGE); } catch { return 1; }
  const { width, height, data } = sample;
  const left = Math.floor(crop.x * width / document.width), right = Math.ceil((crop.x + crop.width) * width / document.width);
  const top = Math.floor(crop.y * height / document.height), bottom = Math.ceil((crop.y + crop.height) * height / document.height);
  let visible = 0, shown = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (!data[(y * width + x) * 4 + 3]) continue;
    visible += 1;
    if (x >= left && x < right && y >= top && y < bottom) shown += 1;
  }
  return shown === 0 ? 1 : shown / visible;
}
