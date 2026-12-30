/** How near each pixel lies to one that is sure. */

/** 1 within so many pixels of a sure one, 0 from twice as far on: elsewhere it is shade or a gleam that looks like a mixture. */
const BESIDE = 250;
/** The rim of a thing is wider: light runs round it. */
export const RIM = 90;
export function besideOf(isSure: Uint8Array, width: number, height: number, part = BESIDE): Float32Array {
  const reach = Math.max(2, Math.round(Math.max(width, height) / part)), far = new Float32Array(isSure.length);
  for (let p = 0; p < far.length; p += 1) far[p] = isSure[p] ? 0 : Infinity;
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) far[p] = Math.min(far[p]!, x > 0 ? far[p - 1]! + 1 : Infinity, y > 0 ? far[p - width]! + 1 : Infinity);
  for (let y = height - 1, p = far.length - 1; y >= 0; y -= 1) for (let x = width - 1; x >= 0; x -= 1, p -= 1) far[p] = Math.min(far[p]!, x < width - 1 ? far[p + 1]! + 1 : Infinity, y < height - 1 ? far[p + width]! + 1 : Infinity);
  for (let p = 0; p < far.length; p += 1) far[p] = Math.min(1, Math.max(0, 2 - far[p]! / reach));
  return far;
}
