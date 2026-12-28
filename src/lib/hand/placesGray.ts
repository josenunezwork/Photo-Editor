import { LINEAR } from './patch';
import { rimOf, squareSum, sumsOf, type OfferedPlace } from './placesStain';
import { boxBlurPlane } from './shape';
import type { HandPhoto } from './snapPath';

/** Less color than this counts as none; around a place that lost its color there is at least so much, on such a part of its rim. */
const NONE = 0.075, SOME = 0.14, MOSTLY = 0.6;
/** Smallest and largest place, as shares of the photo. */
const LEAST = 0.0006, MOST = 0.2;

/** Gray places in the middle of colored stuff: a faded patch, or a thing whose color is gone. */
export function findGray(photo: HandPhoto): OfferedPlace[] {
  const { width: w, height: h, data } = photo, n = w * h, warm = new Float32Array(n), cold = new Float32Array(n), found: OfferedPlace[] = [];
  for (let i = 0; i < n; i += 1) { const l = Math.log(LINEAR[data[i * 4 + 1]!]! + 0.006); warm[i] = Math.log(LINEAR[data[i * 4]!]! + 0.006) - l; cold[i] = Math.log(LINEAR[data[i * 4 + 2]!]! + 0.006) - l; }
  const a = boxBlurPlane(warm, w, h, 2, 2, true), b = boxBlurPlane(cold, w, h, 2, 2, true), color = a.map((v, i) => Math.hypot(v, b[i]!)), done = new Uint8Array(n);
  for (let at = 0; at < n; at += 1) {
    if (done[at] || color[at]! >= NONE) continue;
    const place = [at];
    done[at] = 1;
    for (let k = 0; k < place.length; k += 1) { const i = place[k]!, x = i % w; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && !done[j] && color[j]! < NONE) { done[j] = 1; place.push(j); } }
    if (place.length < LEAST * n || place.length > MOST * n) continue;
    const own = new Uint8Array(n), plane = new Float32Array(n);
    for (const i of place) { own[i] = 1; plane[i] = 1; }
    const sums = sumsOf(plane, w, h), near = Math.max(4, Math.round(Math.sqrt(place.length) * 0.08)), far = 2 * near;
    let ring = 0, colored = 0, full = 0;
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
      const i = y * w + x;
      if (own[i] || squareSum(sums, w, h, x, y, near)[0] > 0 || squareSum(sums, w, h, x, y, far)[0] === 0) continue;
      ring += 1;
      if (color[i]! > SOME) { colored += 1; full += color[i]!; }
    }
    if (ring < 20 || colored < MOSTLY * ring) continue;
    // Shine, print and gaps between leaves are gray too, but thin or torn.
    const line = rimOf((x, y) => x >= 0 && y >= 0 && x < w && y < h && own[y * w + x] === 1, at % w, Math.floor(at / w), 110);
    let area = 0, about = 0;
    line.forEach((p, i) => { const q = line[(i + 1) % line.length]!; area += p.x * q.y - q.x * p.y; about += Math.hypot(q.x - p.x, q.y - p.y); });
    const round = Math.min(1, 2 * Math.PI * Math.abs(area) / about / about * 1.6), filled = Math.min(1, 2 * place.length / Math.max(1, Math.abs(area)));
    found.push({ outline: line, soft: near, score: full / colored * (colored / ring) ** 2 * round * filled * Math.min(1, place.length / (0.004 * n)) });
  }
  return found;
}
