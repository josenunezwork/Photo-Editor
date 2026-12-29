/**
 * How much of the drawn picture is laid on at each pixel. All of it where something wanted changed; beside that it
 * fades out where both pictures agree, and only as far as it must: a few pixels where they are the same, far where the
 * light is still a little another one. It does not fade across a thing that was drawn beside its place, or that would
 * show twice.
 */
import { made, type Plane } from './plane';
import type { Change } from './changed';

/** At this much of what counts as a change, two pictures of one thing laid over each other show. */
const DOUBLE = 0.55;
/** The way out: the fewest pixels, and how many for each step of 255 the light differs, for a long edge of 1400. */
const LEAST = 2.5, FOR_A_STEP = 9;

/** 0 to 1 for each pixel. `isKept`: nothing is laid on there, whatever changed. */
export function coverOf(wanted: Uint8Array, change: Change, isKept: (p: number) => boolean): Plane {
  const { height, width } = change.near, scale = Math.max(width, height) / 1400, cost = new Float32Array(wanted.length), far = new Float32Array(wanted.length).fill(9);
  for (let p = 0; p < cost.length; p += 1) {
    const steps = Math.max(0, change.wide.of[p]! - 0.5), odd = change.odd.of[p]! / change.nearLimit;
    cost[p] = 1 / (scale * (LEAST + FOR_A_STEP * steps)) + (odd > DOUBLE ? 0.6 * (odd - DOUBLE) / (1 - DOUBLE) : 0);
    if (wanted[p]) far[p] = 0;
  }
  const D = Math.SQRT2, step = (p: number, q: number, long: number): void => { const to = far[q]! + cost[p]! * long; if (to < far[p]!) far[p] = to; };
  // The ways bend around things, so once over the picture is not enough; three times is.
  for (let n = 0; n < 3; n += 1) {
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x; if (far[p] === 0) continue; if (x) step(p, p - 1, 1); if (y) { step(p, p - width, 1); if (x) step(p, p - width - 1, D); if (x < width - 1) step(p, p - width + 1, D); } }
    for (let y = height - 1; y >= 0; y -= 1) for (let x = width - 1; x >= 0; x -= 1) { const p = y * width + x; if (far[p] === 0) continue; if (x < width - 1) step(p, p + 1, 1); if (y < height - 1) { step(p, p + width, 1); if (x < width - 1) step(p, p + width + 1, D); if (x) step(p, p + width - 1, D); } }
  }
  return made(change.near, (p) => (isKept(p) ? 0 : far[p]! >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * far[p]!)));
}
