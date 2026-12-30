/**
 * How much of the drawn picture is laid on at each pixel. All of it where something wanted changed; beside that it
 * fades out where both pictures agree, and only as far as it must: a few pixels where they are the same, far where the
 * light is still a little another one. It does not fade across a thing that was drawn beside its place, or that would
 * show twice.
 */
import { made, soft, softer, type Plane, type Planes } from './plane';
import type { Change } from './changed';

/** At this much of what counts as a change, two pictures of one thing laid over each other show. */
const DOUBLE = 0.55;
/** The way out: the fewest pixels, and how many for each step of 255 the light differs, for a long edge of 1400. */
const LEAST = 2.5, FOR_A_STEP = 30;
/** The rim of a thing is half its own color and half what is behind it: too little to count, and yet it shows. So a place reaches so many pixels further, as long as they differ by so much. */
const RIM = 5, SEEN = 9;
function rimmed(taken: Uint8Array, was: Planes, now: Planes, width: number, most: number): Uint8Array {
  const out = taken.slice();
  let edge: number[] = [];
  taken.forEach((is, p) => { if (is) edge.push(p); });
  for (let n = 0; n < most && edge.length; n += 1) {
    const next: number[] = [];
    for (const p of edge) { const x = p % width; for (const q of [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < out.length && !out[q] && (n === 0 || was.some(({ of }, c) => Math.abs(of[q]! - now[c]!.of[q]!) > SEEN))) { out[q] = 1; next.push(q); } }
    edge = next;
  }
  return out;
}

/** 0 to 1 for each pixel. `isKept`: nothing is laid on there, whatever changed. */
export function coverOf(taken: Uint8Array, was: Planes, now: Planes, { hair, nearLimit }: Change, isKept: (p: number) => boolean): Plane {
  const { height, width } = hair, long = Math.max(width, height), scale = long / 1400, wanted = rimmed(taken, was, now, width, Math.max(2, Math.round(RIM * scale))), cost = new Float32Array(wanted.length), far = new Float32Array(wanted.length).fill(9), light = made(hair, () => 0), odd = made(hair, () => 0);
  // Only what lies beside the wanted places is compared: a dark lamp that is gone would else speak for the wall beside it.
  const fine = Math.max(1, Math.round(long / 800)), wide = Math.max(5, Math.round(long / 110)), beside = made(hair, (p) => (wanted[p] ? 0 : 1)), few = soft(beside, fine), many = softer(beside, wide);
  was.forEach((of, c) => {
    const off = made(of, (p) => (wanted[p] ? 0 : now[c]!.of[p]! - of.of[p]!)), a = soft(off, fine), b = softer(off, wide);
    for (let p = 0; p < cost.length; p += 1) if (!wanted[p]) { const slow = b.of[p]! / Math.max(0.02, many.of[p]!); light.of[p] = Math.max(light.of[p]!, Math.abs(slow)); odd.of[p] = Math.max(odd.of[p]!, Math.abs(a.of[p]! / few.of[p]! - slow)); }
  });
  for (let p = 0; p < cost.length; p += 1) {
    if (wanted[p]) { far[p] = 0; continue; }
    const steps = Math.max(0, light.of[p]! - 0.5), other = Math.max(0, odd.of[p]! - hair.of[p]!) / nearLimit;
    cost[p] = 1 / (scale * (LEAST + FOR_A_STEP * steps)) + (other > DOUBLE ? 0.6 * (other - DOUBLE) / (1 - DOUBLE) : 0);
  }
  const D = Math.SQRT2, step = (p: number, q: number, long: number): void => { const to = far[q]! + cost[p]! * long; if (to < far[p]!) far[p] = to; };
  // The ways bend around things, so once over the picture is not enough; three times is.
  for (let n = 0; n < 3; n += 1) {
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x; if (far[p] === 0) continue; if (x) step(p, p - 1, 1); if (y) { step(p, p - width, 1); if (x) step(p, p - width - 1, D); if (x < width - 1) step(p, p - width + 1, D); } }
    for (let y = height - 1; y >= 0; y -= 1) for (let x = width - 1; x >= 0; x -= 1) { const p = y * width + x; if (far[p] === 0) continue; if (x < width - 1) step(p, p + 1, 1); if (y < height - 1) { step(p, p + width, 1); if (x < width - 1) step(p, p + width + 1, D); if (x) step(p, p + width - 1, D); } }
  }
  return made(hair, (p) => (isKept(p) ? 0 : far[p]! >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * far[p]!)));
}
