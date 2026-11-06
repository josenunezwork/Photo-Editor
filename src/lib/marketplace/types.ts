/**
 * Shared raster shapes for the marketplace pipeline.
 *
 * RGBA is straight-alpha sRGB8, row-major, four bytes per pixel. Alpha planes
 * are `Float32Array` in [0, 1], one value per pixel on the same grid. These
 * are the interface pins the batch CLI builds against.
 */

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Integer pixel rectangle: `x`/`y` inclusive, `width`/`height` in pixels. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type Verdict = 'pass' | 'warn' | 'fail';

export function assertRgba(image: RgbaImage, label: string): void {
  const { width, height, data } = image;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new RangeError(`${label} dimensions must be positive integers.`);
  }
  if (data.length !== width * height * 4) throw new RangeError(`${label} must hold width × height × 4 bytes.`);
}

export function assertPlane(plane: ArrayLike<number>, size: Size, label: string): void {
  if (plane.length !== size.width * size.height) throw new RangeError(`${label} must hold one value per pixel.`);
}

export function worstVerdict(verdicts: Iterable<Verdict>): Verdict {
  let worst: Verdict = 'pass';
  for (const verdict of verdicts) {
    if (verdict === 'fail') return 'fail';
    if (verdict === 'warn') worst = 'warn';
  }
  return worst;
}
