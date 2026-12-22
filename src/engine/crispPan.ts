import type { Viewport } from '@/model/EditorValueTypes';

/**
 * The pan to draw with, in CSS pixels. When one photo pixel covers a whole number of screen pixels (100%, or 50% on a
 * retina screen) the photo is drawn exactly as it is, but only if it also starts on a whole screen pixel: from half
 * way between two, every pixel is a blend of its neighbors. Zooming about the pointer leaves such fractions, so they
 * are rounded here, for drawing only; the stored view keeps the exact point under the pointer.
 */
export function crispPan({ zoom, panX, panY }: Viewport, dpr: number): [number, number] {
  const screenPixels = zoom * dpr;
  const whole = Math.round(screenPixels);
  if (whole < 1 || Math.abs(screenPixels - whole) > 1e-6) return [panX, panY];
  return [Math.round(panX * dpr) / dpr, Math.round(panY * dpr) / dpr];
}
