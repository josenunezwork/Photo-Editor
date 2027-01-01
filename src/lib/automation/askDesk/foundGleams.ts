/**
 * The light of a lamp or a window on a glossy thing looks like a piece of another color to whoever tells pieces apart by color, and is no thing.
 * It is known by its rim: light adds to every color and dies out softly, while a label, a button or an egg in front of the thing begins at a line.
 */
import { holesFilled, type Size } from '@/lib/automation/programBox/kit/maskPixels';
import { stepsTo } from '@/lib/pixelOps/stepsTo';

/** So much of the line around it runs over the thing it lies on: what ends where the thing ends is a side of it, and no gleam. */
const WITHIN = 0.7;
/** From the thing to the full light takes at least so many pixels of the copy, and this share of the way from its rim to its middle. */
const SOFT = 4, FADES = 0.5;
/** No color may be darker in it than around it by more than this, and all three together are lighter by so much. */
const DARKER = 3, LIGHTER = 24;
/** The line of a piece is a step or two off the photo's, and the rim of the thing holds some of the ground. */
const OFF = 2, LEAST_WAY = 8, MOST_WAY = 60;
/** Its rim is looked at in so many directions, from so many steps inside of its line to so many outside; a mean of fewer pixels is grain. In one direction alone a line may be a print or a fold under the light. */
const SIDES = 6, NEAR_IN = 10, NEAR_OUT = 6, ENOUGH = 12;
/** It gets lighter outward by more than this share of the light: more than grain and the shade of the thing below. */
const RISES = 0.05;

/** `found`, a piece, and `on`, the thing it lies on, on the same copy of the photo. */
export function isGleam(data: Uint8Array, found: Uint8Array, on: Uint8Array, size: Size): boolean {
  // Its bright middle is often a piece of its own, and the soft light around it another one with a hole.
  const { height, width } = size, piece = holesFilled(found, size, found.length);
  const inward = stepsTo((p) => !piece[p], width, height, MOST_WAY), deep = inward.reduce((most, one) => Math.max(most, one), 0), way = Math.min(MOST_WAY, Math.max(LEAST_WAY, deep * 2));
  const outward = stepsTo((p) => piece[p]! > 0, width, height, way + 1), rim = stepsTo((p) => !on[p], width, height, OFF + 1);
  // Its mean color at every step, from the middle of the piece out over the thing.
  const sums = new Float64Array((deep + way + 1) * 4);
  let around = 0, onIt = 0;
  for (let p = 0; p < piece.length; p += 1) {
    const out = outward[p]!, isOn = rim[p]! > OFF;
    if (out > way) continue;
    if (out === OFF) { around += 1; onIt += Number(isOn); }
    if (!isOn) continue;
    const at = (deep + (out ? out : -inward[p]!)) * 4;
    for (let c = 0; c < 3; c += 1) sums[at + c]! += data[p * 4 + c]!;
    sums[at + 3]! += 1;
  }
  if (onIt < around * WITHIN) return false;
  const colors: number[][] = [];
  for (let at = 0; at < sums.length; at += 4) if (sums[at + 3]! > 0) colors.push([0, 1, 2].map((c) => sums[at + c]! / sums[at + 3]!));
  const light = colors.map(([r = 0, g = 0, b = 0]) => r + g + b), top = Math.max(...light), base = Math.min(...light), lit = colors[light.indexOf(top)]!, own = colors[light.indexOf(base)]!;
  if (light.indexOf(base) < light.indexOf(top) || top - base < LIGHTER || lit.some((one, c) => one < own[c]! - DARKER)) return false;
  const steepest = light.slice(1).reduce((most, one, n) => Math.max(most, light[n]! - one), 0);
  // From its middle to where half of the light is gone: its own size, however far out its line was drawn.
  const reach = light.reduce((last, one, n) => (one >= (top + base) / 2 ? n + 1 : last), 0), soft = Math.max(SOFT, reach * FADES);
  return (top - base) / steepest >= soft && !hasSide({ data, piece, rim, inward, outward, deep, high: top - base, soft }, size);
}

interface Rim { readonly data: Uint8Array; readonly piece: Uint8Array; readonly rim: ArrayLike<number>; readonly inward: ArrayLike<number>; readonly outward: ArrayLike<number>; readonly deep: number; readonly high: number; readonly soft: number }
/** A thing lit from one side: there it is lighter than what is behind it and across from there darker, and the mean all round shows no line at all. Light only adds, so in no direction does it get lighter outward. */
function hasSide({ data, deep, high, inward, outward, piece, rim, soft }: Rim, { width }: Size): boolean {
  let many = 0, across = 0, down = 0;
  for (let p = 0; p < piece.length; p += 1) if (piece[p]) { many += 1; across += p % width; down += Math.floor(p / width); }
  const steps = NEAR_IN + NEAR_OUT + 1, sums = new Float64Array(SIDES * steps), counts = new Uint32Array(SIDES * steps);
  for (let p = 0; p < piece.length; p += 1) {
    const out = outward[p]!, step = (out ? out : -inward[p]!) + NEAR_IN;
    if (out > NEAR_OUT || step < 0 || rim[p]! <= OFF) continue;
    const turn = (Math.atan2(Math.floor(p / width) - down / many, p % width - across / many) / Math.PI + 1) / 2, at = Math.min(SIDES - 1, Math.floor(turn * SIDES)) * steps + step;
    sums[at]! += data[p * 4]! + data[p * 4 + 1]! + data[p * 4 + 2]!; counts[at]! += 1;
  }
  let lines = 0;
  for (let side = 0; side < SIDES; side += 1) {
    let least = Infinity, before = -Infinity, steepest = 0;
    for (let step = Math.max(0, NEAR_IN - deep); step < steps; step += 1) {
      const at = side * steps + step;
      if (counts[at]! < ENOUGH) continue;
      const light = sums[at]! / counts[at]!;
      if (light - least > high * RISES) return true;
      steepest = Math.max(steepest, before - light); least = Math.min(least, light); before = light;
    }
    lines += Number(steepest * soft > high);
  }
  return lines > 1;
}
