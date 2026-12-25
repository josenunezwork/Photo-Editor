import type { Viewport } from '@/model/EditorValueTypes';

/** One photo pixel covers a whole number of screen pixels: 100% and its multiples, or 50% on a retina screen. */
function wholeScreenPixels(screenPixels: number): boolean {
  return Math.round(screenPixels) >= 1 && Math.abs(screenPixels - Math.round(screenPixels)) <= 1e-6;
}

/**
 * Whether a photo shown at 100% or more has photo pixels that end within a screen pixel. Taking the nearest one would
 * then draw some of them a screen pixel wider than others: at 107% every 14th, which puts steps in every slanted edge.
 */
export function photoPixelsMeetWithinScreenPixels(zoom: number, dpr: number): boolean {
  return zoom >= 1 && !wholeScreenPixels(zoom * dpr);
}

/**
 * The pan to draw with, in CSS pixels. When one photo pixel covers a whole number of screen pixels (100%, or 50% on a
 * retina screen) the photo is drawn exactly as it is, but only if it also starts on a whole screen pixel: from half
 * way between two, every pixel is a blend of its neighbors. Zooming about the pointer leaves such fractions, so they
 * are rounded here, for drawing only; the stored view keeps the exact point under the pointer.
 */
export function crispPan({ zoom, panX, panY }: Viewport, dpr: number): [number, number] {
  if (!wholeScreenPixels(zoom * dpr)) return [panX, panY];
  return [Math.round(panX * dpr) / dpr, Math.round(panY * dpr) / dpr];
}
