/** How far a finished picture of a made case is from the truth. Free, the same each time; it knows nothing of taste. */
import { boxOf, cut, cutCover, sized, wider, within } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

import { placeOf, type MadeTruth } from './playedPainter';

export interface TruthScore {
  /** How far the light and color of the place are off the truth, in steps of 255: the mean, and what nine of ten stay under. */
  readonly place: number; readonly worst: number;
  /** How much of what had to change is still nearer to the photo as it was given, 0 to 1. */
  readonly rest: number;
  /** Fine detail in the place against the truth's: 1 is as much, under 1 is smeared. */
  readonly detail: number;
  /** How much of all else is not as it was, 0 to 1. */
  readonly outside: number;
  /** Steps at the border of the place that the truth does not have, in steps of 255. */
  readonly join: number;
}
/**
 * From these on it is no longer taken as right. Against one eye on 59 results of 60 cases it agreed on 27 of 30 where a picture was drawn anew, and on
 * 24 of 29 where our free fill did it all: a clean fill that made up other wood or cloth than the truth has counts as wrong here. So for a free fill, and
 * for a thing that was added elsewhere, it sorts what to look at first and does not judge.
 */
export const TRUTH_LIMITS: TruthScore = { place: 9, worst: 20, rest: 0.06, detail: 0.45, outside: 0.012, join: 9 };
export const isNearTruth = (one: TruthScore): boolean => one.place <= TRUTH_LIMITS.place && one.worst <= TRUTH_LIMITS.worst && one.rest <= TRUTH_LIMITS.rest && one.detail >= TRUTH_LIMITS.detail && one.outside <= TRUTH_LIMITS.outside && one.join <= TRUTH_LIMITS.join;

type Planes = readonly [Float32Array, Float32Array, Float32Array];
function planes(from: Pixels, by: number): Planes {
  const { data, height, width } = from;
  return [0, 1, 2].map((c) => {
    const flat = Float32Array.from({ length: width * height }, (_, p) => { const a = data[p * 4 + 3]! / 255; return data[p * 4 + c]! * a + 255 * (1 - a); });
    return by > 0 ? soft(soft(flat, width, by), width, by) : flat;
  }) as unknown as Planes;
}
/** The mean of a square around each pixel. */
function soft(from: Float32Array, width: number, by: number): Float32Array {
  const height = from.length / width, across = new Float32Array(from.length), out = new Float32Array(from.length), run = (read: Float32Array, write: Float32Array, at: number, step: number, n: number): void => {
    let sum = 0;
    for (let k = -by; k <= by; k += 1) sum += read[at + Math.max(0, Math.min(n - 1, k)) * step]!;
    for (let i = 0; i < n; i += 1) { write[at + i * step] = sum / (2 * by + 1); sum += read[at + Math.min(n - 1, i + by + 1) * step]! - read[at + Math.max(0, i - by) * step]!; }
  };
  for (let y = 0; y < height; y += 1) run(from, across, y * width, 1, width);
  for (let x = 0; x < width; x += 1) run(across, out, x, width, height);
  return out;
}
const apart = (a: Planes, b: Planes, p: number): number => Math.max(Math.abs(a[0][p]! - b[0][p]!), Math.abs(a[1][p]! - b[1][p]!), Math.abs(a[2][p]! - b[2][p]!));
const mean = (values: readonly number[]): number => values.reduce((sum, one) => sum + one, 0) / Math.max(1, values.length);
const under = (values: number[], share: number): number => values.length ? values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))]! : 0;
const EDGE = 1000;
/** A thing on a ground of one color may stand anywhere on it: only what lies around it is held against the truth. */
function aroundThing(all: MadeTruth): MadeTruth {
  const { differs, photo, thing, truth } = all, box = thing && boxOf(Uint8Array.from({ length: thing.width * thing.height }, (_, p) => thing.data[p * 4 + 3]!), thing.width);
  if (!box) return all;
  const room = within(wider(box, Math.round(Math.max(box.right - box.left, box.bottom - box.top) * 0.06)), truth);
  return { ...all, photo: cut(photo, room), truth: cut(truth, room), differs: cutCover(differs, truth.width, room) };
}

/** Null when the result does not show the truth's picture at all, so that there is nothing to hold it against. */
export function scoreAgainstTruth(result: Pixels, given: MadeTruth): TruthScore | null {
  const { differs, made, photo, truth } = given.made.kind === 'bare' ? aroundThing(given) : given;
  // In a wider picture the program chose where the photo stands.
  const isWider = made.kind === 'wider', stands = isWider ? placeOf(photo, result) : null;
  const lie = isWider ? stands && { ...stands, tx: stands.tx - made.at[0] * stands.sx, ty: stands.ty - made.at[1] * stands.sy } : made.kind !== 'bare' && Math.abs(result.width / result.height / (truth.width / truth.height) - 1) < 0.03 ? { sx: result.width / truth.width, sy: result.height / truth.height, tx: 0, ty: 0 } : placeOf(truth, result);
  if (!lie) return null;
  const by = Math.min(1, EDGE / Math.max(truth.width, truth.height)), size = { width: Math.round(truth.width * by), height: Math.round(truth.height * by) }, { height, width } = size, count = width * height;
  const seen = sized(result, { width: Math.max(1, Math.round(result.width / lie.sx * by)), height: Math.max(1, Math.round(result.height / lie.sy * by)) }), left = Math.round(lie.tx / lie.sx * by), top = Math.round(lie.ty / lie.sy * by);
  const inFrame = (from: Pixels, x0: number, y0: number): { pixels: Pixels; is: Uint8Array } => { const out: Pixels = { ...size, data: new Uint8ClampedArray(count * 4) }, is = new Uint8Array(count); for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const u = x + x0, v = y + y0, p = y * width + x; if (u < 0 || v < 0 || u >= from.width || v >= from.height) continue; is[p] = 1; out.data.set(from.data.subarray((v * from.width + u) * 4, (v * from.width + u) * 4 + 4), p * 4); } return { pixels: out, is }; };
  const mine = inFrame(seen, left, top), right = sized(truth, size), before = inFrame(sized(photo, { width: Math.round(photo.width * by), height: Math.round(photo.height * by) }), -Math.round(made.at[0] * by), -Math.round(made.at[1] * by));
  const gray: Pixels = { width: truth.width, height: truth.height, data: new Uint8ClampedArray(differs.length * 4).fill(255) };
  differs.forEach((value, p) => { gray.data[p * 4] = value; });
  const share = Float32Array.from({ length: count }, (() => { const small = sized(gray, size); return (_: unknown, p: number) => small.data[p * 4]!; })()), around = soft(soft(share, width, 6), width, 6), wide = soft(soft(share, width, 14), width, 14);
  const fineR = planes(mine.pixels, 0), fineT = planes(right, 0), lightR = planes(mine.pixels, 1), lightT = planes(right, 1), broadR = planes(mine.pixels, 4), broadT = planes(right, 4), broadP = planes(before.pixels, 4);
  const places: number[] = [], joins: number[] = [];
  let changed = 0, still = 0, detailR = 0, detailT = 0, others = 0, moved = 0;
  for (let y = 5; y < height - 5; y += 1) for (let x = 5; x < width - 5; x += 1) {
    const p = y * width + x;
    if (!mine.is[p]) continue;
    if (share[p]! > 128) {
      const from = apart(broadR, broadT, p);
      places.push(from);
      if (before.is[p] && apart(broadP, broadT, p) > 20) { changed += 1; if (apart(broadR, broadP, p) < from * 0.6) still += 1; }
      detailR += (fineR[1][p]! - lightR[1][p]!) ** 2; detailT += (fineT[1][p]! - lightT[1][p]!) ** 2;
    } else if (wide[p]! < 1) { others += 1; if (apart(lightR, lightT, p) > 12) moved += 1; }
    if (around[p]! > 60 && around[p]! < 195) {
      const step = (of: Planes): number => Math.max(...of.map((plane) => Math.hypot(plane[p + 3]! - plane[p - 3]!, plane[p + 3 * width]! - plane[p - 3 * width]!)));
      joins.push(Math.max(0, step(lightR) - step(lightT)));
    }
  }
  const round = (value: number): number => Math.round(value * 1000) / 1000;
  // Where the truth is as smooth as paper its little grain says nothing.
  return { place: round(mean(places)), worst: round(under(places, 0.9)), rest: round(changed ? still / changed : 0), detail: round(Math.sqrt((detailR + places.length * 0.6) / (detailT + places.length * 0.6))), outside: round(moved / Math.max(1, others)), join: round(under(joins, 0.93)) };
}
