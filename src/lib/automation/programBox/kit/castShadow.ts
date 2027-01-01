/** The soft shadow of a thing that stands on a floor or hangs on a wall. Apart from setting it down (setting.ts): the last look needs only this. */
import { legsOf, treads, type Leg } from './feet';
import { checkedPicture, inRange, type Picture } from './pictures';
import type { Named } from './setting';
import { markShadow } from './whole';

export interface Shadow extends Picture { readonly name: string }

/** The line on which the lowest solid pixels lie, from the picture's own top. */
export function lowest({ data, height, width }: Picture): number {
  for (let y = height - 1; y >= 0; y -= 1) for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]! >= 128) return y + 1;
  return height;
}

/** Three passes of a mean, along the rows and along the columns: as good as a soft light. */
function blurred(of: Float32Array, width: number, height: number, by: number): void {
  const many = 2 * by + 1, line = new Float32Array(width), sums = new Float64Array(width), nothing = new Float32Array(width), /** The rows as they were, as far back as the mean reaches. */ was = Array.from({ length: by + 1 }, () => new Float32Array(width));
  for (let pass = 0; pass < 3; pass += 1) {
    for (let y = 0; y < height; y += 1) {
      const row = of.subarray(y * width, (y + 1) * width);
      let sum = 0;
      for (let i = 0; i <= Math.min(by, width - 1); i += 1) sum += row[i]!;
      for (let i = 0; i < width; i += 1) { line[i] = sum / many; sum += (i + by + 1 < width ? row[i + by + 1]! : 0) - (i - by >= 0 ? row[i - by]! : 0); }
      row.set(line);
    }
    // All columns side by side: a walk down each of them would wait for memory at every step.
    sums.fill(0);
    for (let y = 0; y <= Math.min(by, height - 1); y += 1) for (let x = 0, p = y * width; x < width; x += 1, p += 1) sums[x]! += of[p]!;
    for (let y = 0; y < height; y += 1) {
      const row = of.subarray(y * width, (y + 1) * width), next = y + by + 1 < height ? of.subarray((y + by + 1) * width, (y + by + 2) * width) : nothing;
      was[y % (by + 1)]!.set(row);
      const last = y - by >= 0 ? was[(y - by) % (by + 1)]! : nothing;
      for (let x = 0; x < width; x += 1) { row[x] = sums[x]! / many; sums[x]! += next[x]! - last[x]!; }
    }
  }
}

/** Soft shadow of a hanging frame: its own shape shifted slightly down and right, fading out within about 5 % of its size. */
function wallShadow(thing: Named, strength: number, toRight: number): Shadow {
  const { data, height, left, top, width } = checkedPicture(thing);
  const size = Math.max(width, height), drop = Math.max(2, Math.round(size * 0.015));
  const rightShift = toRight === 0 ? 0 : Math.round(drop * toRight / 0.3);
  const soft = Math.max(2, Math.round(size * 0.02));
  // Keep transparent margin well beyond the 5 % fade-out so pixels inspected far from the frame stay in bounds.
  const room = Math.max(soft * 4, Math.round(size * 0.22));
  const across = width + room * 2, down = height + room * 2, wide = new Float32Array(across * down);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) wide[(y + room) * across + x + room] = data[(y * width + x) * 4 + 3]! / 255;
  blurred(wide, across, down, soft);
  const out = new Uint8ClampedArray(across * down * 4);
  for (let p = 0; p < across * down; p += 1) out[p * 4 + 3] = Math.round(255 * Math.min(0.85, strength * wide[p]!));
  return markShadow({ width: across, height: down, left: left + rightShift - room, top: top + drop - room, data: out, name: `Shadow of ${thing.name ?? 'it'}` });
}

/** Behind a shadow lying on the ground, seen from a little above: this much of its height. */
const FLAT = 0.16;
/** What ends higher than the foot by less than this share of the height stands on the floor too, farther back: the heel of a shoe, a hind leg. */
const BACK = 0.2;
/** Seen from a little above, a foot is flat below, or nearly so, for a little way on one side: one that rises faster is the round of a ball. */
const FLAT_FOOT = 0.35, WAY = 0.03;
/** Where the floor lies under each column: at the foot that stands there, and between two feet on the line from one to the other. What lies lower on both sides of it is a belly, and what rises faster than one to one is the side of the thing. */
function floorUnder(data: Uint8ClampedArray, width: number, height: number, foot: number): { readonly floor: Float32Array; /** The lowest solid pixel of each column, and the outermost columns that stand. */ readonly under: Float32Array; readonly first: number; readonly last: number; /** Legs farther back that end between two lower ones. */ readonly behind: readonly Leg[] } {
  const under = Float32Array.from({ length: width }, (_, x) => { let y = foot; while (y > 0 && data[((y - 1) * width + x) * 4 + 3]! < 128) y -= 1; return y; }), floor = new Float32Array(width).fill(-1), stands: number[] = [];
  const right = under.slice(), rightRise = under.slice();
  for (let x = width - 2; x >= 0; x -= 1) { right[x] = Math.max(right[x]!, right[x + 1]!); rightRise[x] = Math.max(rightRise[x]!, rightRise[x + 1]! - 1); }
  const step = Math.max(2, Math.round(width * WAY)), isFlat = (x: number): boolean => [x - step, x + step].some((beside) => beside >= 0 && beside < width && Math.abs(under[beside]! - under[x]!) <= step * FLAT_FOOT);
  for (let x = 0, left = 0, leftRise = 0; x < width; x += 1) {
    const at = under[x]!;
    left = Math.max(left, at); leftRise = Math.max(leftRise - 1, at);
    if (at > foot - height * BACK && isFlat(x) && at >= Math.min(left, right[x]!) - 1 && at >= Math.max(leftRise, rightRise[x]!) - 1) { floor[x] = at; stands.push(x); }
  }
  // A leg may end higher than that; between two others it stands by itself, and at the side the floor goes on to it.
  const all = legsOf(data, width, height, under), legs = (all.length > 1 ? all : []).filter(({ left, right: end }) => !stands.some((x) => x >= left && x <= end)), isBehind = ({ at, left, right: end }: Leg): boolean => (right[end + 1] ?? 0) > at && under.subarray(0, left).some((one) => one > at), behind = legs.filter(isBehind);
  for (const leg of legs) if (!isBehind(leg)) for (let x = leg.left; x <= leg.right; x += 1) if (treads(leg, height, under[x]!)) { floor[x] = under[x]!; stands.push(x); }
  stands.sort((one, other) => one - other);
  for (let n = 0; n <= stands.length; n += 1) {
    const from = stands[n - 1], to = stands[n], first = from ?? -1, last = to ?? width, start = floor[from ?? to ?? 0]!, end = floor[to ?? from ?? 0]!;
    for (let x = first + 1; x < last; x += 1) floor[x] = stands.length ? start + (end - start) * (x - first) / (last - first) : foot;
  }
  return { behind, floor, under, first: stands[0] ?? 0, last: stands.at(-1) ?? width - 1 };
}

/** How soft a shadow on the floor is by itself, of the longer side of its thing. */
export const SOFT = 0.025;
/** Beside its feet a thing rises from the floor: the higher it hangs there, as a share of its height, the fainter is its shadow, and the floor below it is dark, too. */
const LIFTED = 0.07;

/** The soft shadow of a thing that stands on a floor (default) or hangs on a wall (`on: 'wall'`). Add it before the thing. */
export function shadow(thing: Named, { on, softer = 1, strength = on === 'wall' ? 0.5 : 0.72, toRight = on === 'wall' ? 0.3 : 0.12 }: { readonly on?: 'floor' | 'wall'; readonly strength?: number; readonly toRight?: number; /** So many times as soft on the floor. */ readonly softer?: number } = {}): Shadow {
  const { data, height, left, top, width } = checkedPicture(thing);
  inRange(strength, 0, 1, 'shadow(thing, {strength})'); inRange(toRight, -2, 2, 'shadow(thing, {toRight})');
  if (on !== undefined && on !== 'floor' && on !== 'wall') throw new Error(`shadow(thing, { on }) takes 'floor' or 'wall', not ${String(on)}.`);
  if (on === 'wall') return wallShadow(thing, strength, toRight);
  const foot = lowest(thing), { behind, first, floor: ground, last, under } = floorUnder(data, width, height, foot), farther = Math.max(0, foot - height * BACK - [...behind.map(({ at }) => at), ...ground].reduce((one, other) => Math.min(one, other))), soft = softer === 1 ? Math.max(3, Math.round(Math.max(width, height) * SOFT)) : Math.max(1, Math.round(Math.max(width, height) * SOFT * softer)), room = soft * 4, lean = Math.round(Math.abs(toRight) * height * 0.5), across = width + lean + room * 2, /* A foot farther back throws its shadow as far as the foremost, from higher up. */ up = Math.round(height * (FLAT + BACK) + farther) + room, down = up + room, from = room + (toRight < 0 ? lean : 0), wide = new Float32Array(across * down), near = new Float32Array(across * down);
  const cast = (column: number, stands: number, lift: number): void => {
    const floor = up - foot + stands, faint = Math.exp(-lift / (height * LIFTED));
    for (let y = 0; y < floor; y += 1) {
      const back = (floor - y - 0.5) / FLAT, row = Math.round(stands - 1 - back), x = Math.round(column + from + toRight * back * 0.5);
      if (row < 0 || x < 0 || x >= across) continue;
      const solid = (back < lift ? 1 : data[(row * width + column) * 4 + 3]! / 255) * faint, p = y * across + x;
      wide[p] = Math.max(wide[p]!, solid * (1 - back / height) ** 1.5);
      if (back < height * 0.05) near[p] = Math.max(near[p]!, solid * faint ** 2);
    }
  };
  for (let column = 0; column < width; column += 1) { const stands = Math.round(ground[column]!); cast(column, stands, column < first || column > last ? Math.max(0, stands - under[column]!) : 0); }
  for (const { at, left: start, right: end } of behind) { const beside = (end - start) >> 1; for (let column = Math.max(0, start - beside); column <= Math.min(width - 1, end + beside); column += 1) if (under[column]! <= at) cast(column, at, at - under[column]!); }
  blurred(wide, across, down, soft); blurred(near, across, down, Math.max(1, Math.round(soft / 3)));
  const out = new Uint8ClampedArray(across * down * 4);
  // The light comes from above and a little from behind: some of the shadow lies in front, where one sees it.
  const fore = Math.round(soft * 0.8) * across;
  for (let p = 0; p < across * down; p += 1) out[p * 4 + 3] = Math.round(255 * Math.min(0.85, strength * (p < fore ? 0 : wide[p - fore]!) + strength * 0.6 * near[p]!));
  return markShadow({ width: across, height: down, left: left - from, top: top + foot - up, data: out, name: `Shadow of ${thing.name ?? 'it'}` });
}
