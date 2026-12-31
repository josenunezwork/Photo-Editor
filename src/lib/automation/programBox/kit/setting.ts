/** Setting things that were cut out: on a line, as large as they are to be, with the shadow of a thing that stands or hangs. */
import { enlargeWithDetail } from './enlarge';
import { legsOf, treads, type Leg } from './feet';
import { checkedPicture, cut, inkBox, inRange, resize, type Box, type Picture } from './pictures';
import { markStood } from './standing';
import { markShadow } from './whole';

/** What a cut-out knows of itself goes with it when it is set. */
export interface Named extends Picture { readonly name?: string; readonly cutOff?: readonly string[] }
export interface Shadow extends Picture { readonly name: string }
export interface ArrangeOptions {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly columns?: number;
  readonly gap?: number;
  readonly heights?: readonly number[];
  readonly same?: boolean;
}

/** Past the first a thing gets soft the plain way, and past the second also the way that keeps its edges. */
const PLAIN_ENLARGED = 1.3, MOST_ENLARGED = 1.6;
/** Just under what the plain way allows: things in a row are all enlarged by one way. */
const ARRANGE_MOST_ENLARGED = 1.29;

/** The line on which the lowest solid pixels lie, from the picture's own top. */
export function lowest({ data, height, width }: Picture): number {
  for (let y = height - 1; y >= 0; y -= 1) for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]! >= 128) return y + 1;
  return height;
}

/** From this cover on one sees it: what is fainter round a cut is haze, and glass is not. */
const SEEN = 32;
/** What one sees of it, in its own pixels; all of it when nothing is that solid. */
function seenBox({ data, height, width }: Picture): Box {
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0, at = 3; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) if (data[at]! >= SEEN) {
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = y + 1;
  }
  return right ? { left, top, right, bottom } : { left: 0, top: 0, right: width, bottom: height };
}

export interface Place { readonly centerX?: number; readonly foot?: number; readonly width?: number; readonly height?: number }
/** How tall it may stand and be sharp still. */
export function tallest(thing: Named): number {
  const all = cut(checkedPicture(thing), inkBox(thing)), { bottom, top } = seenBox(all);
  return Math.max(1, Math.floor((bottom - top) * MOST_ENLARGED));
}

/** As tall (or as wide) as you say, its lowest point on y = foot. What is not said stays as it is. */
export function stand(thing: Named, how: Place = {}): Named {
  const place = '`stand(thing, {centerX, foot, height})`: ', all = cut(checkedPicture(thing), inkBox(thing)), seen = seenBox(all), wide = seen.right - seen.left, called = `“${thing.name ?? 'It'}”`, { centerX = all.left + (seen.left + seen.right) / 2, foot = all.top + lowest(all), height, width } = how;
  inRange(centerX, -30_000, 30_000, `${place}centerX`); inRange(foot, -30_000, 30_000, `${place}foot`);
  if (height !== undefined) inRange(height, 1, 30_000, `${place}height`); else if (width !== undefined) inRange(width, 1, 30_000, `${place}width`);
  const by = height !== undefined ? height / (seen.bottom - seen.top) : width !== undefined ? width / wide : 1;
  if (by > MOST_ENLARGED + 1e-9) throw new Error(`${called} is ${all.width.toString()} × ${all.height.toString()} in the photo and would be enlarged ${by.toFixed(1)} times: it gets soft. The largest that stays sharp is height: ${Math.floor((seen.bottom - seen.top) * MOST_ENLARGED).toString()} (width: ${Math.floor(wide * MOST_ENLARGED).toString()}). Take just that, not less, with \`foot\` to match; what stands beside it gets smaller by as much. Let \`answer\` say that it is no larger so that it stays sharp.`);
  const size = { width: Math.max(1, Math.round(all.width * by)), height: Math.max(1, Math.round(all.height * by)) }, now = by === 1 ? all : by > PLAIN_ENLARGED ? enlargeWithDetail(all, size) : resize(all, { ...size, fit: 'stretch' });
  return markStood({ ...now, left: Math.round(centerX - (seen.left + wide / 2) * now.width / all.width), top: Math.round(foot - lowest(now)), ...(thing.name === undefined ? {} : { name: thing.name }), ...(thing.cutOff === undefined ? {} : { cutOff: thing.cutOff }) });
}

/** Sets cut-out things side by side or in rows inside a box, aligned by their feet and never enlarged past 1.3×. */
export function arrange(list: readonly Named[], how: ArrangeOptions): Named[] {
  const place = '`arrange(things, { left, top, right, bottom })`: ';
  if (!Array.isArray(list) || !list.length) throw new Error('arrange(things, { left, top, right, bottom }) needs a list with at least one picture.');
  const left = inRange(how?.left, -30_000, 30_000, `${place}left`);
  const top = inRange(how?.top, -30_000, 30_000, `${place}top`);
  const right = inRange(how?.right, -30_000, 30_000, `${place}right`);
  const bottom = inRange(how?.bottom, -30_000, 30_000, `${place}bottom`);
  if (!(right > left) || !(bottom > top)) throw new Error('arrange(things, { left, top, right, bottom }) needs right larger than left and bottom larger than top: the place all of them have together.');
  const columns = how.columns ?? list.length;
  inRange(columns, 1, 1000, `${place}columns`, 'It is how many stand in one row.');
  if (!Number.isInteger(columns)) throw new Error(`${place}columns must be a whole number, not ${columns.toString()}.`);
  if (how.gap !== undefined) inRange(how.gap, 0, 30_000, `${place}gap`, 'It is the space between them in pixels.');
  if (how.heights !== undefined) {
    if (!Array.isArray(how.heights) || how.heights.length !== list.length) {
      throw new Error(`${place}heights must give one positive number for each of the ${list.length.toString()} things.`);
    }
    for (const h of how.heights) inRange(h, 1e-6, 1e9, `${place}heights`, 'Each number is how tall that thing really is.');
  }
  const all = list.map((one) => cut(checkedPicture(one))), sizes = all.map((one) => { const { bottom, left: from, right: to, top: head } = seenBox(one); return { width: to - from, height: bottom - head }; });
  const tall = sizes.map((one, n) => (how.heights ? how.heights[n]! : how.same ? 1000 : one.height));
  const wide = sizes.map((one, n) => tall[n]! * one.width / one.height);
  const rows: number[][] = [];
  for (let n = 0; n < all.length; n += columns) rows.push(all.slice(n, n + columns).map((_, k) => n + k));
  const air = how.gap ?? Math.round((right - left) * (rows.length > 1 ? 0.04 : 0.03));
  const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);
  const high = rows.map((row) => Math.max(...row.map((n) => tall[n]!)));
  const column = rows[0]!.map((_, k) => Math.max(...rows.flatMap((row) => (row[k] === undefined ? [] : [wide[row[k]!]!]))));
  const by = Math.min(
    (right - left - air * (column.length - 1)) / sum(column),
    (bottom - top - air * (rows.length - 1)) / sum(high),
    ...sizes.map((one, n) => ARRANGE_MOST_ENLARGED * one.height / tall[n]!),
  );
  if (!(by > 0)) throw new Error('There is no room for so many with that gap. Make the box wider or the gap smaller.');
  // What is left of the width goes between them, up to a point: the same everywhere.
  const between = column.length > 1 ? Math.min(how.gap ?? air * 2.5, (right - left - sum(column) * by) / (column.length - 1)) : 0;
  const down = rows.length > 1 ? Math.min(Math.max(air, between), (bottom - top - sum(high) * by) / (rows.length - 1)) : 0;
  const start = (left + right - sum(column) * by - between * (column.length - 1)) / 2;
  let foot = (top + bottom - sum(high) * by - down * (rows.length - 1)) / 2;
  const out: Named[] = [];
  rows.forEach((row, r) => {
    let x = start;
    foot += high[r]! * by;
    row.forEach((n, k) => {
      const source = list[n]!;
      const named: Named = {
        ...all[n]!,
        ...(source.name === undefined ? {} : { name: source.name }),
        ...(source.cutOff === undefined ? {} : { cutOff: source.cutOff }),
      };
      out.push(stand(named, { height: tall[n]! * by, centerX: x + column[k]! * by / 2, foot }));
      x += column[k]! * by + between;
    });
    foot += down;
  });
  return out;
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

/** Beside its feet a thing rises from the floor: the higher it hangs there, as a share of its height, the fainter is its shadow, and the floor below it is dark, too. */
const LIFTED = 0.07;

/** The soft shadow of a thing that stands on a floor (default) or hangs on a wall (`on: 'wall'`). Add it before the thing. */
export function shadow(thing: Named, { on, strength = on === 'wall' ? 0.5 : 0.72, toRight = on === 'wall' ? 0.3 : 0.12 }: { readonly on?: 'floor' | 'wall'; readonly strength?: number; readonly toRight?: number } = {}): Shadow {
  const { data, height, left, top, width } = checkedPicture(thing);
  inRange(strength, 0, 1, 'shadow(thing, {strength})'); inRange(toRight, -2, 2, 'shadow(thing, {toRight})');
  if (on !== undefined && on !== 'floor' && on !== 'wall') throw new Error(`shadow(thing, { on }) takes 'floor' or 'wall', not ${String(on)}.`);
  if (on === 'wall') return wallShadow(thing, strength, toRight);
  const foot = lowest(thing), { behind, first, floor: ground, last, under } = floorUnder(data, width, height, foot), farther = Math.max(0, foot - height * BACK - [...behind.map(({ at }) => at), ...ground].reduce((one, other) => Math.min(one, other))), soft = Math.max(3, Math.round(Math.max(width, height) * 0.025)), room = soft * 4, lean = Math.round(Math.abs(toRight) * height * 0.5), across = width + lean + room * 2, /* A foot farther back throws its shadow as far as the foremost, from higher up. */ up = Math.round(height * (FLAT + BACK) + farther) + room, down = up + room, from = room + (toRight < 0 ? lean : 0), wide = new Float32Array(across * down), near = new Float32Array(across * down);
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
