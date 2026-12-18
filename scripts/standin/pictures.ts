/**
 * Stand-in pictures: plain product shots drawn in code, never photographs, so a scripted run can seed a project and a
 * stand-in engine can tell which picture it was sent from the pixels alone.
 *
 * The index lives in the backdrop colour, not in a separate corner patch. A patch the look's subject separation can see
 * is a second piece on the backdrop: it changes which photos a look holds and why, which is the thing the seed exists to
 * produce honestly. A flat backdrop tint is part of the plain background every rule already expects. The decoder reads
 * two opposite corners of the backdrop and accepts only when both name the same palette entry, so a JPEG re-encode or a
 * downscale keeps the index and an ordinary photo decodes as no index at all.
 *
 * Pure apart from `encodeStandInJpeg`, which needs a browser canvas; tests encode with their own JPEG codec.
 */

/** The drawn pictures are square, this many pixels on a side. */
export const STANDIN_PICTURE_EDGE = 320;

/** Per-channel backdrop levels. Three levels on three channels give 27 distinct backdrops, 32 apart on some channel. */
const BACKDROP_LEVELS = [176, 208, 240] as const;

/** How many pictures can carry a distinct index. */
export const STANDIN_PICTURE_LIMIT = BACKDROP_LEVELS.length ** 3;

/** The product colour: dark and neutral, far from every backdrop. */
const PRODUCT_RGB = [52, 60, 76] as const;

/**
 * `fits`: a product large enough that a framing look only shrinks it. `too-small`: a product so small that a framing
 * look would have to enlarge it past its limit, which the on-device run holds as "too small" (the reason the repeat
 * offer groups by).
 */
export type StandInPictureKind = 'fits' | 'too-small';

/** Product box as a fraction of the picture edge, per kind. */
const PRODUCT_FRACTION: Readonly<Record<StandInPictureKind, { readonly width: number; readonly height: number }>> = {
  fits: { width: 0.62, height: 0.54 },
  'too-small': { width: 0.13, height: 0.11 },
};

export interface StandInPicture {
  readonly index: number;
  readonly kind: StandInPictureKind;
  /** `standin-01.jpg` and up: one-based, never a photo name and never a held-out name. */
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** Straight sRGB RGBA, opaque. */
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
}

function checkIndex(index: number): void {
  if (!Number.isSafeInteger(index) || index < 0 || index >= STANDIN_PICTURE_LIMIT) {
    throw new RangeError(`A stand-in picture index must be 0 to ${(STANDIN_PICTURE_LIMIT - 1).toString()}; got ${String(index)}.`);
  }
}

/** The backdrop colour that encodes `index`. */
export function standInBackdrop(index: number): readonly [number, number, number] {
  checkIndex(index);
  const levels = BACKDROP_LEVELS;
  return [levels[index % 3]!, levels[Math.floor(index / 3) % 3]!, levels[Math.floor(index / 9) % 3]!];
}

export function standInPictureName(index: number): string {
  checkIndex(index);
  return `standin-${(index + 1).toString().padStart(2, '0')}.jpg`;
}

/**
 * Draws picture `index`: the index's backdrop with one rounded product box in the middle. The product is offset a
 * little per index so no two pictures share a byte-identical layout besides their colour.
 */
export function drawStandInPicture(index: number, kind: StandInPictureKind, edge = STANDIN_PICTURE_EDGE): StandInPicture {
  checkIndex(index);
  if (!Number.isSafeInteger(edge) || edge < 64 || edge > 4096) throw new RangeError(`A stand-in picture edge must be 64 to 4096; got ${String(edge)}.`);
  const rgba = new Uint8ClampedArray(edge * edge * 4);
  const [br, bg, bb] = standInBackdrop(index);
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = br; rgba[i + 1] = bg; rgba[i + 2] = bb; rgba[i + 3] = 255; }
  const fraction = PRODUCT_FRACTION[kind];
  const width = Math.max(8, Math.round(edge * fraction.width));
  const height = Math.max(8, Math.round(edge * fraction.height));
  const shift = ((index % 5) - 2) * Math.max(1, Math.round(edge / 160));
  const left = Math.round((edge - width) / 2) + shift;
  const top = Math.round((edge - height) / 2) - shift;
  const radius = Math.max(2, Math.round(Math.min(width, height) * 0.12));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Rounded corners: leave the backdrop where the pixel lies outside the corner's circle.
      const cx = x < radius ? radius - x : x >= width - radius ? x - (width - radius - 1) : 0;
      const cy = y < radius ? radius - y : y >= height - radius ? y - (height - radius - 1) : 0;
      if (cx * cx + cy * cy > radius * radius) continue;
      const at = ((top + y) * edge + left + x) * 4;
      rgba[at] = PRODUCT_RGB[0]; rgba[at + 1] = PRODUCT_RGB[1]; rgba[at + 2] = PRODUCT_RGB[2];
    }
  }
  return { index, kind, name: standInPictureName(index), width: edge, height: edge, rgba };
}

/** Largest per-channel distance from a palette colour the decoder still accepts (JPEG and resampling error). */
const DECODE_TOLERANCE = 12;
/** Largest per-channel spread inside a sampled corner block; a photo's corner is rarely this flat. */
const FLAT_SPREAD = 28;

/** Mean and spread of a corner block from 3% to 9% of each dimension, measured from the given corner. */
function cornerBlock(rgba: ArrayLike<number>, width: number, height: number, fromRight: boolean, fromBottom: boolean) {
  const x0 = Math.floor(width * 0.03), x1 = Math.max(x0 + 1, Math.ceil(width * 0.09));
  const y0 = Math.floor(height * 0.03), y1 = Math.max(y0 + 1, Math.ceil(height * 0.09));
  const sum = [0, 0, 0], low = [255, 255, 255], high = [0, 0, 0];
  let count = 0;
  for (let y = y0; y < y1; y++) {
    const row = fromBottom ? height - 1 - y : y;
    for (let x = x0; x < x1; x++) {
      const column = fromRight ? width - 1 - x : x;
      const at = (row * width + column) * 4;
      for (let c = 0; c < 3; c++) {
        const value = rgba[at + c]!;
        sum[c]! += value;
        if (value < low[c]!) low[c] = value;
        if (value > high[c]!) high[c] = value;
      }
      count++;
    }
  }
  return { mean: sum.map(value => value / count), spread: Math.max(high[0]! - low[0]!, high[1]! - low[1]!, high[2]! - low[2]!) };
}

function nearestIndex(mean: readonly number[]): number | null {
  const levels = mean.map(value => {
    let best = 0;
    for (let level = 1; level < BACKDROP_LEVELS.length; level++) {
      if (Math.abs(value - BACKDROP_LEVELS[level]!) < Math.abs(value - BACKDROP_LEVELS[best]!)) best = level;
    }
    return Math.abs(value - BACKDROP_LEVELS[best]!) <= DECODE_TOLERANCE ? best : -1;
  });
  if (levels.some(level => level < 0)) return null;
  return levels[0]! + levels[1]! * 3 + levels[2]! * 9;
}

/**
 * The stand-in index a picture carries, or null when it is not a stand-in picture: both the top-left and the
 * bottom-right backdrop corners must be flat and name the same palette entry. Reads straight RGBA at any size.
 */
export function decodeStandInIndex(rgba: ArrayLike<number>, width: number, height: number): number | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 16 || height < 16 || rgba.length < width * height * 4) return null;
  const first = cornerBlock(rgba, width, height, false, false);
  const second = cornerBlock(rgba, width, height, true, true);
  if (first.spread > FLAT_SPREAD || second.spread > FLAT_SPREAD) return null;
  const index = nearestIndex(first.mean);
  return index !== null && index === nearestIndex(second.mean) ? index : null;
}

/** Encodes a drawn picture as JPEG bytes with the page's canvas. Browser only. */
export async function encodeStandInJpeg(picture: StandInPicture, quality = 0.92): Promise<Uint8Array> {
  const image = new ImageData(picture.rgba, picture.width, picture.height);
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(picture.width, picture.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas unavailable');
    context.putImageData(image, 0, 0);
    return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer());
  }
  const canvas = document.createElement('canvas');
  canvas.width = picture.width;
  canvas.height = picture.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas unavailable');
  context.putImageData(image, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(made => (made ? resolve(made) : reject(new Error('Encode failed'))), 'image/jpeg', quality));
  return new Uint8Array(await blob.arrayBuffer());
}
