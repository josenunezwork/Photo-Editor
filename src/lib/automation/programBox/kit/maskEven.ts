/** An outline as if cut with scissors: steps, notches and frayed bits smaller than `px` go, and the rim is as soft as in a sharp photo. */
import { HALF, withoutThin, type Size } from './maskPixels';

type Cover = Uint8Array;
/** From wholly out to wholly in, in pixels, straight across the rim. */
const RAMP = 1.6;

function blurred(from: Float32Array, { height, width }: Size, sigma: number): Float32Array {
  const reach = Math.ceil(sigma * 3), weights = Float32Array.from({ length: reach * 2 + 1 }, (_, n) => Math.exp(-((n - reach) ** 2) / (2 * sigma * sigma))), all = weights.reduce((sum, one) => sum + one, 0), across = new Float32Array(from.length), out = new Float32Array(from.length);
  for (let n = 0; n < weights.length; n += 1) weights[n] = weights[n]! / all;
  for (let y = 0; y < height; y += 1) for (let x = 0, row = y * width; x < width; x += 1) { let sum = 0; for (let n = -reach; n <= reach; n += 1) sum += from[row + Math.min(width - 1, Math.max(0, x + n))]! * weights[n + reach]!; across[row + x] = sum; }
  for (let y = 0; y < height; y += 1) for (let n = -reach; n <= reach; n += 1) { const row = Math.min(height - 1, Math.max(0, y + n)) * width, weight = weights[n + reach]!; for (let x = 0; x < width; x += 1) out[y * width + x] = out[y * width + x]! + across[row + x]! * weight; }
  return out;
}

/** What is thinner than that, a cord or a wire, stays as it was: a rim evened there would take it away. */
export function evened(cover: Cover, size: Size, px: number): Cover {
  const body = new Uint8Array(cover.length), sigma = Math.max(0.7, px / 2);
  for (let p = 0; p < body.length; p += 1) body[p] = cover[p]! >= HALF ? 255 : 0;
  const wide = withoutThin(body, size, Math.max(2, Math.round(px * 1.5))), smooth = blurred(Float32Array.from(wide, (value) => value / 255), size, sigma), steep = sigma * Math.sqrt(2 * Math.PI) / RAMP, out = new Uint8Array(cover.length);
  for (let p = 0; p < out.length; p += 1) { const soft = Math.round(255 * Math.min(1, Math.max(0, 0.5 + (smooth[p]! - 0.5) * steep))); out[p] = body[p] && !wide[p] ? Math.max(soft, cover[p]!) : soft; }
  return out;
}
