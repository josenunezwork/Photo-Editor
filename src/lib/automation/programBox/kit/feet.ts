/** The legs a thing stands on, read off its outline. Seen from a little above, a leg farther back ends higher in the photo, and it stands on the same floor all the same. */

/** So far above its end, as a share of the thing's height, the width of a leg is taken; and so much the outline rises on both sides of it, or it is a bump. */
const END = 0.02, RISES = 0.04;
/** A foot is round or flat below: a quarter of that way up it has half of that width, and a point has a quarter. */
const BLUNT = 0.36;
/** Up to so many times its width a leg goes up and stays no thinner than this share of it: a loop, a tag on a cord and the head of a lamp do not. */
const LONG = 2, THIN = 0.3;
/** The legs of one thing are alike. A strap or a sleeve beside a flat base is not like that base. */
const ALIKE = 2.5;
/** How far up the floor of its legs goes, as a share of how far they stand apart. Hands and horns end higher than that. */
const PLANE = 0.65;

export interface Leg { readonly left: number; readonly right: number; /** The line below its lowest pixel. */ readonly at: number }
/** Its end, without the round of it. */
export const treads = ({ at }: Leg, height: number, under: number): boolean => under > at - upOf(height) / 4;
/** At least so many rows, or a round end is one pixel wide at its lowest row and passes for a point. */
const ROWS = 8;
const upOf = (height: number): number => Math.max(ROWS, Math.round(height * END));

/** From the lowest on, those that stand on one floor; none where the thing stands on something else. `under`: the line below the lowest solid pixel of each column. */
export function legsOf(data: Uint8ClampedArray, width: number, height: number, under: ArrayLike<number>): readonly Leg[] {
  let deepest = 0;
  for (let x = 0; x < width; x += 1) deepest = Math.max(deepest, under[x]!);
  const solid = (x: number, y: number): boolean => data[(y * width + x) * 4 + 3]! >= 128, up = upOf(height), rises = height * RISES, legs: Leg[] = [];
  /** How far the outline rises to one side before it comes lower than `at`; past the thing's own side there is nothing. */
  const riseFrom = (x: number, by: number, at: number): number => { let most = 0; for (let q = x; ; q += by) { if (q < 0 || q >= width) return at; if (under[q]! > at) return most; most = Math.max(most, at - under[q]!); if (most >= rises) return most; } };
  const isLeg = ({ at, left, right }: Leg): boolean => {
    const wide = right - left + 1;
    let blunt = 0;
    for (let x = left; x <= right; x += 1) if (under[x]! > at - up / 4) blunt += 1;
    if (blunt < wide * BLUNT) return false;
    // Up along it, also where it leans: the piece of each row that goes on from the one below.
    for (let y = at - up, from = left, to = right, high = 0; high < wide * LONG; y -= 1, high += 1) {
      if (y < 0) return false;
      let x = (from + to) >> 1;
      for (let off = 0; !solid(x, y); off += 1) { if (off > to - from) return false; const beside = ((from + to) >> 1) + (off % 2 ? 1 : -1) * ((off >> 1) + 1); if (beside >= 0 && beside < width) x = beside; }
      from = x; to = x;
      while (from > 0 && solid(from - 1, y)) from -= 1;
      while (to < width - 1 && solid(to + 1, y)) to += 1;
      if (to - from + 1 < wide * THIN) return false;
      // It has come to the body.
      if (to - from + 1 > wide * ALIKE) return true;
    }
    return true;
  };
  for (let x = 0; x < width; x += 1) {
    const at = under[x]!;
    if (at <= up || (x > 0 && under[x - 1]! > at) || (x < width - 1 && under[x + 1]! > at)) continue;
    let left = x, right = x;
    while (left > 0 && under[left - 1]! <= at && under[left - 1]! > at - up) left -= 1;
    while (right < width - 1 && under[right + 1]! <= at && under[right + 1]! > at - up) right += 1;
    if ((left > 0 && under[left - 1]! > at) || (right < width - 1 && under[right + 1]! > at) || riseFrom(left - 1, -1, at) < rises || riseFrom(right + 1, 1, at) < rises) continue;
    legs.push({ at, left, right });
    x = right;
  }
  const [lowest, ...others] = legs.sort((one, other) => other.at - one.at);
  if (!lowest || lowest.at < deepest || !isLeg(lowest)) return [];
  const stand = [lowest], wide = lowest.right - lowest.left + 1;
  for (const one of others) {
    const own = one.right - one.left + 1, all = [...stand, one];
    if (own * ALIKE >= wide && own <= wide * ALIKE && lowest.at - one.at <= PLANE * (Math.max(...all.map(({ right }) => right)) - Math.min(...all.map(({ left }) => left))) && isLeg(one)) stand.push(one);
  }
  return stand;
}

/** Seen from a little above, a round foot rises to both sides by about this share of its half width; what rises more is the belly over it, or the round of a ball. */
const RISE = 0.25;
/** But a foot that has a corner ends there, as a box and the ring under a bowl do, if that is no higher than this: the outline goes up by so much more on its outer side. */
const HIGHEST = 0.38, LOWEST = 0.1, CORNER = 0.35, BESIDE = 0.03;
/** Its outline is read over so many columns, as a share of the thing's width, and where it goes up steeper than this it is the side of the thing. */
const STEP = 0.015, STEEP = 1.3;
/** How flat a round place on the floor looks: at least and at most, and under legs and below a thing in the air, which do not tell it. */
const FLATTEST = 0.2, ROUNDEST = 0.4, UNDER_LEGS = 0.25;
/** A foot whose near side is straight has a far side, too: so deep, as a share of its width as that is seen on the floor. */
const DEEP = 0.15;

/** Seen from its corner a box, a book or a card stands on both its lower edges: straight from the lowest pixel to both sides, each at least so long and off a straight line by no more than this, as shares of the thing's width, and going up between these two. */
const EDGE = 0.1, STRAIGHT = 0.02, RISING = 0.03, FALLING = 1.2;
/** What lies flat throws as much as if it were so high, as a share of its width, or it looks printed on the floor. */
const FLATLY = 0.08;
/** A pen or a spoon that lies there goes up to one side only, no steeper than this, and it is so thin along all of its way, as a share of its width. */
const SLOPES = 0.7, STICK = 0.15;

export interface Floor {
  /** Where the floor lies under each column, from the top of the picture: along the near side of the foot, level beside it, and from one leg straight to the next. */
  readonly floor: Float32Array;
  /** How much farther up the far side of the foot lies there. */
  readonly depth: Float32Array;
  /** How flat a round place on this floor looks: its height by its width. */
  readonly flat: number;
  /** The columns that touch the floor. */
  readonly stands: readonly number[];
  /** It stands on legs, and what they carry does not stand out before them. */
  readonly isOnLegs: boolean;
  /** It is open inside, and stands on the lowest place of its round. */
  readonly isLoop: boolean;
  /** Infinity, or for a thing that one sees from its corner the height of its sides: what is seen over that is its top, which lies farther back and not higher up. */
  readonly top: number;
}

/** A thing seen from its corner, or null. */
function cornerOn(under: ArrayLike<number>, tallAt: (x: number) => number, first: number, last: number, foot: number): Floor | null {
  const wide = last - first + 1, end = Math.max(1, Math.round(wide * 0.015)), from = first + end, to = last - end;
  let low = first, high = last;
  while (under[low]! < foot) low += 1;
  while (under[high]! < foot) high -= 1;
  const corner = (low + high) >> 1, isStraight = (side: number): boolean => { const rise = (foot - under[side]!) / Math.abs(side - corner), way = Math.sign(side - corner); if (rise < RISING || rise > FALLING) return false; for (let x = corner; x !== side; x += way) if (Math.abs(foot - Math.abs(x - corner) * rise - under[x]!) > Math.max(1.5, wide * STRAIGHT)) return false; return true; };
  const left = corner - first, right = last - corner, middleOf = (all: number[]): number => all.sort((a, b) => a - b)[all.length >> 1]!;
  const floor = Float32Array.from(under), stands = Array.from({ length: wide }, (_, n) => first + n), rest = { floor, isLoop: false, isOnLegs: false, stands };
  for (let x = 0; x < floor.length; x += 1) if (x < first || x > last) floor[x] = floor[x < first ? first : last]!;
  if (Math.min(left, right) >= wide * EDGE && isStraight(from) && isStraight(to)) {
    const sides = [first, last].map((x, n) => middleOf(Array.from({ length: end + 1 }, (_, off) => tallAt(n ? x - off : x + off)))), high = Math.max(...sides);
    // Over the height of its sides one sees its top, which is as deep as its foot.
    const depth = Float32Array.from(floor, (_, x) => (x < first || x > last ? 0 : Math.max(0, tallAt(x) - high)));
    return { ...rest, depth, flat: Math.min(ROUNDEST, Math.max(FLATTEST, (2 * foot - under[from]! - under[to]!) / wide)), top: Math.max(1.05 * high, FLATLY * wide) };
  }
  const tall = Array.from({ length: wide - 2 * end }, (_, n) => tallAt(from + n)), side = left < right ? to : from, slope = (foot - under[side]!) / Math.max(1, Math.abs(side - corner));
  if (Math.min(left, right) < wide * EDGE && slope <= SLOPES && Math.max(...tall) <= wide * STICK && isStraight(side)) { const thick = middleOf(tall); return { ...rest, depth: new Float32Array(floor.length).fill(thick * FLATTEST), flat: FLATTEST, top: thick }; }
  return null;
}

/** As a share of what lies between its outermost pixels in each row. */
const OPEN = 0.5;
/** What ends no higher than this over the lowest pixel, as a share of the thing's height, touches the floor as well. */
const TOUCHES = 0.01;

/** The first and the last column of the foot. */
function widthOfFoot(under: ArrayLike<number>, first: number, last: number, foot: number, height: number): readonly [left: number, right: number] {
  // All that comes down to it counts: a shoe stands on its heel and on its toe.
  const touches = foot - Math.max(1, Math.round(height * TOUCHES)), step = Math.max(3, Math.round((last - first) * STEP)), beside = Math.max(3, Math.round((last - first) * BESIDE));
  let low = first, high = last;
  while (under[low]! < touches) low += 1;
  while (under[high]! < touches) high -= 1;
  let lowTo = low, highFrom = high;
  while (lowTo < high && under[lowTo + 1]! >= touches) lowTo += 1;
  while (highFrom > low && under[highFrom - 1]! >= touches) highFrom -= 1;
  // Two wheels have a round each, and how far that touches goes by itself.
  const isOne = lowTo >= highFrom, middle = (low + high) >> 1, [from, to] = isOne ? [middle, middle] : [(low + lowTo) >> 1, (highFrom + high) >> 1], rise = (x: number): number => (x < first || x > last ? Infinity : foot - under[x]!);
  const mayGoOn = (x: number, way: 1 | -1): boolean => { const far = Math.min(last, Math.max(first, x + way * step)); return x !== (way > 0 ? last : first) && rise(far) - rise(x) <= STEEP * Math.abs(far - x); };
  const halfOf = (left: number, right: number, way: 1 | -1): number => (isOne ? (right - left + 1) / 2 : way < 0 ? from - left + 1 : right - to + 1);
  let left = low, right = high, hasGrown = true;
  // The foot may be narrow to one side, as at the corner of a box: the other side then still makes it wide.
  while (hasGrown) {
    hasGrown = false;
    if (mayGoOn(left, -1) && Math.max(rise(left - 1), isOne ? rise(right) : 0) <= HIGHEST * Math.max(step, halfOf(left, right, -1)) + 1) { left -= 1; hasGrown = true; }
    if (mayGoOn(right, 1) && Math.max(isOne ? rise(left) : 0, rise(right + 1)) <= HIGHEST * Math.max(step, halfOf(left, right, 1)) + 1) { right += 1; hasGrown = true; }
  }
  const endOf = (end: number, center: number, way: 1 | -1): number => {
    const half = Math.max(step, isOne ? (right - left) / 2 : Math.abs(end - center));
    let corner = end, most = CORNER, round = end;
    for (let x = end; x !== center && rise(x) >= LOWEST * half; x -= way) { const turn = (rise(x + way * beside) - 2 * rise(x) + rise(x - way * beside)) / beside; if (turn > most) { most = turn; corner = x; } }
    while (round !== center && rise(round) > RISE * half + 1) round -= way;
    return most > CORNER ? corner : round;
  };
  return [endOf(left, from, -1), endOf(right, to, 1)];
}
/** Whether so much is open inside its outline that the thing is a loop, as a ring and a strap are. */
function isOpen(data: Uint8ClampedArray, width: number, height: number): boolean {
  let solid = 0, all = 0;
  for (let y = 0; y < height; y += 1) {
    let from = -1, to = -1;
    for (let x = 0, at = y * width * 4 + 3; x < width; x += 1, at += 4) if (data[at]! >= 128) { if (from < 0) from = x; to = x; solid += 1; }
    if (from >= 0) all += to - from + 1;
  }
  return solid < (1 - OPEN) * all;
}

export function floorUnder(data: Uint8ClampedArray, width: number, height: number): Floor {
  const under = Float32Array.from({ length: width }, (_, x) => { let y = height; while (y > 0 && data[((y - 1) * width + x) * 4 + 3]! < 128) y -= 1; return y; }), foot = under.reduce((most, at) => Math.max(most, at), 0);
  const floor = new Float32Array(width).fill(foot), depth = new Float32Array(width);
  if (!foot) return { depth, flat: FLATTEST, floor, isLoop: false, isOnLegs: false, stands: [], top: Infinity };
  const legs = legsOf(data, width, height, under), stands: number[] = [];
  let first = under.findIndex((at) => at > 0), last = width - 1;
  while (!under[last]) last -= 1;
  if (legs.length > 1) { for (const leg of [...legs].sort((one, other) => one.left - other.left)) for (let x = leg.left; x <= leg.right; x += 1) if (treads(leg, height, under[x]!)) stands.push(x); }
  else {
    const corner = cornerOn(under, (x) => { let y = under[x]!; while (y > 0 && data[((y - 1) * width + x) * 4 + 3]! >= 128) y -= 1; return under[x]! - y; }, first, last, foot);
    if (corner) return corner;
    if (isOpen(data, width, height)) return { depth: depth.fill(width), flat: UNDER_LEGS, floor, isLoop: true, isOnLegs: false, stands: Array.from({ length: width }, (_, x) => x).filter((x) => under[x]! >= foot - Math.max(1, Math.round(height * TOUCHES))), top: Infinity };
    [first, last] = widthOfFoot(under, first, last, foot, height);
    // What lies higher than a straight line from one place to another does not touch the floor: the arch of a sole.
    for (let x = first; x <= last; x += 1) {
      while (stands.length > 1) { const one = stands.at(-2)!, two = stands.at(-1)!; if ((under[two]! - under[one]!) * (x - one) > (under[x]! - under[one]!) * (two - one)) break; stands.pop(); }
      stands.push(x);
    }
  }
  for (let n = 0; n <= stands.length; n += 1) {
    const from = stands[n - 1], to = stands[n], start = under[from ?? to!]!, end = under[to ?? from!]!, begins = from ?? -1, ends = to ?? width;
    for (let x = Math.max(0, begins); x < ends; x += 1) floor[x] = start + (end - start) * (x - begins) / (ends - begins);
  }
  if (legs.length > 1) return { depth: depth.fill(UNDER_LEGS * legs.reduce((sum, { left, right }) => sum + right - left + 1, 0) / legs.length), flat: UNDER_LEGS, floor, isLoop: false, isOnLegs: true, stands, top: Infinity };
  // Its two ends lie in the middle of the foot; its far side is as far behind them as its near side is before them.
  const wide = Math.max(1, last - first), sag = Float32Array.from(floor, (at, x) => Math.max(0, at - (floor[first]! + (floor[last]! - floor[first]!) * Math.min(1, Math.max(0, (x - first) / wide))))), most = sag.reduce((one, other) => Math.max(one, other), 0), flat = Math.min(ROUNDEST, Math.max(FLATTEST, 2 * most / wide));
  // Rows are whole, so its outline lies on that line in steps.
  const touching = Array.from({ length: wide + 1 }, (_, n) => first + n).filter((x) => x < width && floor[x]! - under[x]! <= 1);
  return { depth: depth.map((_, x) => Math.max(2 * sag[x]!, DEEP * flat * wide)), flat, floor, isLoop: false, isOnLegs: false, stands: touching, top: Infinity };
}

/** From its front to its back a thing measures about so much of its width. */
const BODY = 0.3;
/** For a thing in the air, whose outline tells of no foot: on the level of its lowest row, `foot`, a round that is as wide as the thing. */
export function floorBelow(width: number, foot: number): Floor {
  const depth = Float32Array.from({ length: width }, (_, x) => BODY * UNDER_LEGS * width * Math.sqrt(1 - ((x + 0.5) / width * 2 - 1) ** 2));
  return { depth, flat: UNDER_LEGS, floor: depth.map((deep) => foot + deep / 2), isLoop: false, isOnLegs: false, stands: [], top: Infinity };
}
