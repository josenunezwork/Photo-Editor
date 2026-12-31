/** Where the floor lies under each column of a thing that stands on it, seen from a little above: along the whole round of a foot, and not at its lowest row alone. */
import { legsOf, treads } from '@/lib/automation/programBox/kit/feet';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';

/** The outline is read over so many columns, as a share of the thing's width. */
const STEP = 0.02;
/** A foot ends where its outline turns up steeper than this, or where one that had come to be so steep turns flatter again, as beside the ring under a bowl. */
const UPRIGHT = 2, TURNS = 0.7, FLATTER = 0.75;
/** The round of a foot rises by no more than this share of its half width: what rises more is the round of a ball, which touches the floor only as far as it is about flat. */
const ROUND = 0.4, FLAT = 0.2;

/** The last column of the foot, from its middle to one side. */
function endOfFoot(under: Float32Array, middle: number, way: 1 | -1, first: number, last: number, step: number): number {
  let steepest = 0, turned = middle, flat = middle, isFlat = true;
  for (let x = middle; x >= first && x <= last; x += way) {
    const on = x + way * step, slope = on < first || on > last ? Infinity : (under[x]! - under[on]!) / step;
    if (isFlat && slope <= FLAT) flat = x; else isFlat = false;
    if (slope > steepest) { steepest = slope; turned = x; }
    // Rows are whole: over so short a way one row more or less is no turn.
    if (slope <= UPRIGHT && !(steepest >= TURNS && slope < steepest * FLATTER - 1 / step)) continue;
    return under[middle]! - under[turned]! <= ROUND * Math.abs(turned - middle) ? turned : flat;
  }
  return flat;
}

/** Between the places where it stands the floor runs straight, and beside them it goes on level. Rows count from the top of the picture; `under` is the line below the lowest solid one of each column. */
export function floorLine({ data, height, width }: Picture): { readonly floor: Float32Array; readonly under: Float32Array } {
  const under = Float32Array.from({ length: width }, (_, x) => { let y = height; while (y > 0 && data[((y - 1) * width + x) * 4 + 3]! < 128) y -= 1; return y; });
  const foot = under.reduce((most, at) => Math.max(most, at), 0), first = under.findIndex((at) => at > 0), floor = new Float32Array(width).fill(foot), stands: number[] = [];
  if (first < 0) return { floor, under };
  let last = width - 1;
  while (!under[last]) last -= 1;
  const legs = legsOf(data, width, height, under);
  if (legs.length > 1) for (const leg of [...legs].sort((one, other) => one.left - other.left)) for (let x = leg.left; x <= leg.right; x += 1) { if (treads(leg, height, under[x]!)) stands.push(x); }
  else {
    const low = under.indexOf(foot), middle = (low + under.lastIndexOf(foot)) >> 1, step = Math.max(4, Math.round((last - first) * STEP)), start = under[middle] === foot ? middle : low;
    const from = endOfFoot(under, start, -1, first, last, step), to = endOfFoot(under, start, 1, first, last, step);
    // What lies higher than a straight line from one place to another does not touch the floor: the arch of a sole.
    for (let x = from; x <= to; x += 1) {
      while (stands.length > 1) { const one = stands.at(-2)!, two = stands.at(-1)!; if ((under[two]! - under[one]!) * (x - one) > (under[x]! - under[one]!) * (two - one)) break; stands.pop(); }
      stands.push(x);
    }
  }
  for (let n = 0; n <= stands.length; n += 1) {
    const from = stands[n - 1], to = stands[n], start = under[from ?? to!]!, end = under[to ?? from!]!, begins = from ?? -1, ends = to ?? width;
    for (let x = Math.max(0, begins); x < ends; x += 1) floor[x] = start + (end - start) * (x - begins) / (ends - begins);
  }
  return { floor, under };
}
