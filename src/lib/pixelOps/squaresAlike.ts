/** Whether the folds and the grain of one picture are still to be seen in another, whatever its color is now. */

/** From 0 for nothing in common to 1 for the same: what a new color leaves of them lies above this, and bare ground that was laid there below. */
const TRACE = 0.35;
/** Cells to a side; of a square with fewer than so many of them too little is known, and all such are read together. */
const SQUARE = 16, FEW = 40;

export interface SquaresAlike {
  /** For each cell 1 where its square shows the light and dark of the first picture. */
  readonly alike: Uint8Array;
  /** How much light and dark the first picture has in its square. */
  readonly much: Float64Array;
}

/** Of the cells in `on`. The even light across a square does not count, for bare ground has that as well. */
export function squaresAlike(one: ArrayLike<number>, other: ArrayLike<number>, on: Uint8Array, width: number, height: number, least = TRACE): SquaresAlike {
  const across = Math.floor(width / SQUARE) + 1, squareOf = (p: number): number => Math.floor(Math.floor(p / width) / SQUARE) * across + Math.floor((p % width) / SQUARE) + 1;
  const few = squareOf(width * height - 1) + 1, cells = new Uint32Array(few + 1), which = new Uint32Array(on.length);
  for (let p = 0; p < on.length; p += 1) if (on[p]) cells[squareOf(p)]! += 1;
  for (let p = 0; p < on.length; p += 1) if (on[p]) { const square = squareOf(p); which[p] = cells[square]! < FEW ? few : square; }
  const sums = [0, 1, 2].map(() => new Float64Array(few + 1)) as [Float64Array, Float64Array, Float64Array], pairs = new Float64Array(few + 1);
  for (const step of [1, 3]) for (const isAcross of [true, false]) {
    const own = Array.from({ length: 5 }, () => new Float64Array(few + 1)) as [Float64Array, Float64Array, Float64Array, Float64Array, Float64Array], count = new Float64Array(few + 1), by = isAcross ? step : step * width;
    for (let p = 0; p + by < on.length; p += 1) {
      const at = which[p]!;
      if (!at || (isAcross && (p % width) + step >= width) || which[p + by] !== at) continue;
      const was = one[p + by]! - one[p]!, now = other[p + by]! - other[p]!;
      count[at]! += 1; own[0][at]! += was * now; own[1][at]! += was * was; own[2][at]! += now * now; own[3][at]! += was; own[4][at]! += now;
    }
    for (let at = 1; at <= few; at += 1) {
      const many = Math.max(1, count[at]!), was = own[3][at]!, now = own[4][at]!;
      pairs[at]! += count[at]!; sums[0][at]! += own[0][at]! - was * now / many; sums[1][at]! += own[1][at]! - was * was / many; sums[2][at]! += own[2][at]! - now * now / many;
    }
  }
  const isAlike = Uint8Array.from(pairs, (_, at) => Number(at > 0 && sums[0][at]! > least * Math.sqrt(Math.max(0, sums[1][at]! * sums[2][at]!))));
  return { alike: Uint8Array.from(which, (at) => isAlike[at]!), much: Float64Array.from(which, (at) => sums[1][at]! / Math.max(1, pairs[at]!)) };
}
