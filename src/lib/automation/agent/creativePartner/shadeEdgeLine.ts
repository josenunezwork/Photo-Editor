import { LINEAR } from './photoStatistics';

type Photo = Readonly<{ data: ArrayLike<number>; width: number; height: number }>;
export type Strip = Readonly<{ x: number; y: number; w: number; h: number }>;
/** A hard shade's edge as the small sample shows it, in pixels of the photo: its middle and softness at each height (0 to 1), and one column of the sample. */
export interface RoughEdge {
  line(v: number): number;
  soft(v: number): number;
  readonly column: number;
  /** The light at `z` widths behind the edge, in stops. */
  light(z: number): number;
}
/** The same edge as the photo itself shows it. */
export interface PlacedEdge extends Pick<RoughEdge, 'line' | 'soft'> {
  /** How much lighter the photo is on the right side of the edge than on the left, in stops. */
  readonly stops: number;
}

/** The strips that are read, how far beside the guessed line the edge is looked for in columns of the sample, and the rows that are taken together. */
const STRIPS = 16, AWAY = 2.6, GROUPS = 900;
/** What a change of light may be off by before it no longer counts, and what a bend of one pixel from one group to the next costs. */
const NEAR = 0.09, BEND = 3;
/** Softnesses that are tried, in pixels, and into how many parts with one of their own the edge is cut. */
const SOFTS = [0.4, 0.6, 0.9, 1.3, 1.9, 2.7, 3.9, 5.5, 7.8, 11, 15.6, 22, 31, 44, 62], PARTS = 8;

const reachOf = (edge: RoughEdge): number => Math.ceil(edge.column * AWAY + 4) + Math.ceil(3 * Math.max(1, edge.soft(0), edge.soft(1), edge.column)) + 2;

/** Narrow pieces of the photo along the edge, from top to bottom: all that has to be read of it at full size. */
export function stripsAlong(edge: RoughEdge, width: number, height: number): readonly Strip[] {
  const reach = reachOf(edge), strips: Strip[] = [];
  for (let i = 0; i < STRIPS; i++) {
    const y = Math.floor(i * height / STRIPS), end = Math.floor((i + 1) * height / STRIPS);
    const lines = [0, 1, 2, 3, 4].map(k => edge.line((y + (end - y) * k / 4) / height));
    const x = Math.max(0, Math.floor(Math.min(...lines) - reach)), to = Math.min(width, Math.ceil(Math.max(...lines) + reach) + 1);
    if (end > y && to > x) strips.push({ x, y, w: to - x, h: end - y });
  }
  return strips;
}

/** The light along the edge, straightened: each group of rows is one row, and column `reach` lies on the guessed line, `aside` of it because rows move by whole pixels. */
function straightened(edge: RoughEdge, strips: readonly Strip[], pixels: readonly Photo[], height: number, reach: number): Readonly<{ light: Float32Array; steps: Float32Array; aside: Float32Array; across: number; groups: number }> {
  const across = 2 * reach + 1, groups = Math.min(height, GROUPS), light = new Float32Array(across * groups), seen = new Uint16Array(across * groups), aside = new Float32Array(groups), rows = new Uint16Array(groups);
  strips.forEach((strip, i) => {
    const { data, width } = pixels[i]!;
    for (let row = 0; row < strip.h; row++) {
      const y = strip.y + row, group = Math.floor(y * groups / height), start = group * across, guess = edge.line((y + 0.5) / height), from = Math.round(guess) - reach - strip.x;
      aside[group]! += Math.round(guess) - guess; rows[group]!++;
      for (let d = Math.max(0, -from), to = Math.min(across, strip.w - from); d < to; d++) {
        const at = (row * width + from + d) * 4;
        light[start + d]! += 0.2126 * LINEAR[data[at]!]! + 0.7152 * LINEAR[data[at + 1]!]! + 0.0722 * LINEAR[data[at + 2]!]!; seen[start + d]!++;
      }
    }
  });
  for (let i = 0; i < light.length; i++) light[i] = seen[i] ? Math.log2(0.0005 + light[i]! / seen[i]!) : NaN;
  const steps = new Float32Array(light.length).fill(NaN);
  for (let g = 0; g < groups; g++) for (let i = g * across + 1, to = (g + 1) * across - 1; i < to; i++) if (light[i - 1]! > -8 && light[i + 1]! > -8) steps[i] = light[i + 1]! - light[i - 1]!;
  return { light, steps, aside: aside.map((sum, g) => sum / Math.max(1, rows[g]!)), across, groups };
}

/** For each group and each place of the edge, how much worse the light is explained with it there than with no edge at all, below 0 is better. Each part of the edge has its own softness. */
function costs(steps: Float32Array, across: number, groups: number, away: number, softs: readonly number[], light: RoughEdge['light']): Float32Array {
  const places = 2 * away + 1, middle = across >> 1, out = new Float32Array(groups * places);
  softs.forEach((soft, part) => {
    const wide = Math.min(middle - away - 1, Math.ceil(2.5 * soft) + 1);
    const wanted = Float32Array.from({ length: 2 * wide + 1 }, (_, i) => light((i - wide + 1) / soft) - light((i - wide - 1) / soft));
    for (let g = Math.ceil(part * groups / softs.length); g < (part + 1) * groups / softs.length; g++) for (let p = 0; p < places; p++) {
      let sum = 0;
      for (let i = 0, at = g * across + middle + p - away - wide; i < wanted.length; i++, at++) {
        const step = steps[at]!;
        if (Number.isNaN(step)) continue;
        const without = (step / NEAR) ** 2, rest = ((step - wanted[i]!) / NEAR) ** 2;
        sum += rest / (1 + rest) - without / (1 + without);
      }
      out[g * places + p] = sum;
    }
  });
  return out;
}

/** The unbroken line from top to bottom that explains the light best. */
function bestPath(cost: Float32Array, places: number, groups: number): { path: Int16Array; total: number } {
  const came = new Int8Array(groups * places), path = new Int16Array(groups);
  let before = cost.slice(0, places);
  for (let g = 1; g < groups; g++) {
    const now = new Float32Array(places);
    for (let p = 0; p < places; p++) {
      let least = Infinity, from = 0;
      for (let d = -2; d <= 2; d++) {
        const q = p + d;
        if (q >= 0 && q < places && before[q]! + Math.abs(d) * BEND < least) { least = before[q]! + Math.abs(d) * BEND; from = d; }
      }
      now[p] = least + cost[g * places + p]!; came[g * places + p] = from;
    }
    before = now;
  }
  let at = before.indexOf(Math.min(...before));
  const total = before[at]!;
  for (let g = groups - 1; g >= 0; g--) { path[g] = at; at += came[g * places + at]!; }
  return { path, total };
}

/** The last fractions of a pixel, for the groups `from` to `to`: how far the line has to move and how soft the edge is there. On a plain wall a fifth of a pixel is a line that can be seen. */
function finelyLaid(steps: Float32Array, across: number, from: number, to: number, lines: Float32Array, start: number, light: RoughEdge['light']): Readonly<{ move: number; soft: number }> {
  const every = Math.max(1, Math.round(start / 5));
  const misfit = (move: number, soft: number): number => {
    let sum = 0;
    for (let g = from; g < to; g++) {
      const line = lines[g]! + move;
      for (let x = Math.max(1, Math.ceil(line - 3 * start - 1)), last = Math.min(across - 2, line + 3 * start + 1); x <= last; x += every) {
        const step = steps[g * across + x]!;
        if (Number.isNaN(step)) continue;
        const rest = ((step - light((x + 1 - line) / soft) + light((x - 1 - line) / soft)) / NEAR) ** 2;
        sum += rest / (1 + rest);
      }
    }
    return sum;
  };
  let move = 0, soft = start, least = misfit(move, soft);
  for (let size = 1; size > 0.06; size /= 2) for (let again = 0; again < 3; again++) {
    const had = least;
    for (const [d, by] of [[size * 0.4, 1], [size * -0.4, 1], [0, 1 + size * 0.25], [0, 1 / (1 + size * 0.25)]] as const) {
      if (Math.abs(move + d) > 0.6 || soft * by > start * 1.25 || soft * by < start / 1.25) continue;
      const value = misfit(move + d, soft * by);
      if (value < least) { least = value; move += d; soft *= by; }
    }
    if (least === had) break;
  }
  return { move, soft };
}

/** The hard edge of a shade, placed on the photo at full size. Null where the strips do not show it. */
export function placeEdge(edge: RoughEdge, strips: readonly Strip[], pixels: readonly Photo[], height: number): PlacedEdge | null {
  const reach = reachOf(edge), away = Math.ceil(edge.column * AWAY + 4), places = 2 * away + 1;
  const { light, steps, aside, across, groups } = straightened(edge, strips, pixels, height, reach);
  const tried = SOFTS.filter(soft => soft <= Math.max(1.3, 2.5 * edge.column, 1.5 * Math.max(edge.soft(0), edge.soft(1)))).map(soft => { const cost = costs(steps, across, groups, away, [soft], edge.light); return { soft, cost, ...bestPath(cost, places, groups) }; });
  const even = tried.reduce((a, b) => b.total < a.total ? b : a);
  if (even.total > -0.5 * groups) return null;
  // The edge is harder near what throws the shade and softer far from it; laid with a wrong softness, the line would lie beside it.
  const softsAlong = (path: Int16Array) => Array.from({ length: PARTS }, (_, part) => {
    const sums = tried.map(({ cost }) => { let sum = 0; for (let g = Math.floor(part * groups / PARTS); g < (part + 1) * groups / PARTS; g++) sum += Math.min(...[-1, 0, 1].map(d => cost[g * places + Math.max(0, Math.min(places - 1, path[g]! + d))]!)); return sum; });
    const i = sums.indexOf(Math.min(...sums)), [a, b, c] = [sums[i - 1], sums[i]!, sums[i + 1]];
    const shift = a === undefined || c === undefined || a - 2 * b + c < 1e-6 ? 0 : (a - c) / (2 * (a - 2 * b + c));
    return tried[i]!.soft * 1.42 ** shift;
  });
  let softs = softsAlong(even.path), best = even;
  for (let again = 0; again < 2; again++) {
    const cost = costs(steps, across, groups, away, softs, edge.light);
    best = { soft: 0, cost, ...bestPath(cost, places, groups) };
    softs = softsAlong(best.path);
  }
  // Between two pixels: the lowest point of what the groups around say together.
  const smooth = Math.max(2, Math.round(groups / 110)), offsets = new Float32Array(groups);
  for (let g = 0; g < groups; g++) {
    const sums = [-1, 0, 1].map(d => { let sum = 0; for (let k = Math.max(0, g - smooth); k <= Math.min(groups - 1, g + smooth); k++) sum += best.cost[k * places + Math.max(0, Math.min(places - 1, best.path[k]! + d))]!; return sum; }) as [number, number, number];
    const bend = sums[0] - 2 * sums[1] + sums[2];
    offsets[g] = aside[g]! + best.path[g]! - away + (bend > 1e-6 ? Math.max(-0.5, Math.min(0.5, (sums[0] - sums[2]) / (2 * bend))) : 0);
  }
  const smoothed = offsets.map((_, g) => { let sum = 0, n = 0; for (let k = Math.max(0, g - smooth); k <= Math.min(groups - 1, g + smooth); k++) { sum += offsets[k]!; n++; } return sum / n; });
  const fine = softs.map((soft, part) => finelyLaid(steps, across, Math.floor(part * groups / PARTS), Math.floor((part + 1) * groups / PARTS), smoothed.map((offset, g) => reach + offset - aside[g]!), soft, edge.light));
  // Right beside the edge the ground is the same on both sides more often than anywhere else.
  const beside = Math.ceil(2.5 * Math.max(...softs)) + 2, depths: number[] = [];
  for (let g = 0; g < groups; g++) {
    const middle = g * across + reach + best.path[g]! - away;
    let sum = 0;
    for (let d = beside; d < beside + 3; d++) sum += light[middle + d]! - light[middle - d]!;
    if (!Number.isNaN(sum)) depths.push(sum / 3);
  }
  const between = (list: ArrayLike<number>, at: number): number => { const low = Math.max(0, Math.min(list.length - 1, Math.floor(at))), high = Math.min(list.length - 1, low + 1); return list[low]! + (list[high]! - list[low]!) * Math.max(0, Math.min(1, at - low)); };
  return { line: v => edge.line(v) + between(smoothed, v * groups - 0.5) + between(fine.map(part => part.move), v * PARTS - 0.5), soft: v => between(fine.map(part => part.soft), v * PARTS - 0.5), stops: depths.sort((a, b) => a - b)[depths.length >> 1] ?? NaN };
}
