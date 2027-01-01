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
const upOf = (height: number): number => Math.max(4, Math.round(height * END));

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
