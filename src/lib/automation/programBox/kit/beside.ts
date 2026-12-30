/** How near each pixel lies to one that is sure. */

/** 1 within so many pixels of a sure one, 0 from twice as far on: elsewhere it is shade or a gleam that looks like a mixture. */
const BESIDE = 250;
/** The rim of a thing is wider: light runs round it. */
export const RIM = 90;
export function besideOf(isSure: Uint8Array, width: number, height: number, part = BESIDE): Float32Array {
  const reach = Math.max(2, Math.round(Math.max(width, height) / part)), far = Float32Array.from(isSure, (one) => (one ? 0 : Infinity)), near = (p: number, q: number): void => { if (far[q]! + 1 < far[p]!) far[p] = far[q]! + 1; };
  for (let p = 0; p < far.length; p += 1) { if (p % width) near(p, p - 1); if (p >= width) near(p, p - width); }
  for (let p = far.length - 1; p >= 0; p -= 1) { if (p % width < width - 1) near(p, p + 1); if (p < far.length - width) near(p, p + width); }
  return far.map((one) => Math.min(1, Math.max(0, 2 - one / reach)));
}
