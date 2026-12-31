/** The outlines of a mask, as points along its rim. */
/** One point every so many pixels; no outline of fewer points than the second is given. */
const APART = 2;
export const SHORTEST = 60;

type Point = readonly [number, number];

/** What is known of a large mask already, in squares of so many pixels a side: 0 nothing in it is covered, 1 a part, 2 all. An outline begins in a part, or on the first row of a whole one. */
export interface KnownSquares { readonly side: number; readonly known: Uint8Array }

/** The points of one outline, as two rows of numbers: a long one is read many times over. */
export interface RingLine { readonly xs: Float64Array; readonly ys: Float64Array }

/** Each outline of the cover, the inside on the right hand, evened by a few points. */
export function ringsOf(cover: Uint8Array, size: { readonly height: number; readonly width: number }, squares: KnownSquares | null = null): Point[][] {
  return ringLinesOf(cover, size, squares).map(({ xs, ys }) => { const ring: Point[] = []; for (let i = 0; i < xs.length; i += 1) ring.push([xs[i]!, ys[i]!]); return ring; });
}

/** The same outlines, for a reader that counts on them. */
export function ringLinesOf(cover: Uint8Array, { height, width }: { readonly height: number; readonly width: number }, squares: KnownSquares | null = null): RingLine[] {
  const seen = new Uint8Array(cover.length), out: RingLine[] = [], bytes = new DataView(cover.buffer, cover.byteOffset, cover.length);
  const isIn = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && cover[y * width + x]! >= 128;
  const walk = (sx: number, sy: number): void => {
    const xs: number[] = [], ys: number[] = [];
    let x = sx, y = sy, d = 0;
    do {
      if (d === 0) seen[y * width + x] = 1;
      xs.push(x); ys.push(y);
      let left: boolean, right: boolean;
      if (d === 0) { x += 1; left = isIn(x, y - 1); right = isIn(x, y); } else if (d === 1) { y += 1; left = isIn(x, y); right = isIn(x - 1, y); } else if (d === 2) { x -= 1; left = isIn(x - 1, y); right = isIn(x - 1, y - 1); } else { y -= 1; left = isIn(x - 1, y - 1); right = isIn(x, y - 1); }
      if (!right) d = (d + 1) % 4; else if (left) d = (d + 3) % 4;
    } while (x !== sx || y !== sy || d !== 0);
    if (xs.length >= SHORTEST * APART) out.push({ xs: evened(xs), ys: evened(ys) });
  };
  /** An outline is met first at a covered pixel below one that is not. Four at a time are passed where nothing is covered. */
  const read = (y: number, from: number, to: number): void => {
    const row = y * width, end = row + to;
    for (let p = row + from; p < end; p += 1) {
      while (p + 4 <= end && (bytes.getInt32(p) & 0x80808080) === 0) p += 4;
      if (p < end && cover[p]! >= 128 && (y === 0 || cover[p - width]! < 128) && !seen[p]) walk(p - row, y);
    }
  };
  const side = squares?.side ?? width, wide = Math.ceil(width / side);
  for (let y = 0; y < height; y += 1) for (let cell = 0, row = squares ? Math.floor(y / side) * wide : 0; cell < wide; cell += 1) {
    const known = squares ? squares.known[row + cell]! : 1;
    if (!known || (known === 2 && y % side)) continue;
    read(y, cell * side, Math.min(width, (cell + 1) * side));
  }
  return out;
}

/** Every other point, each the mean of five. */
function evened(of: readonly number[]): Float64Array {
  const n = of.length, out = new Float64Array(Math.floor(n / APART));
  for (let i = 0; i < out.length; i += 1) { let sum = 0; for (let k = i * APART - 2; k <= i * APART + 2; k += 1) sum += of[k < 0 ? k + n : k >= n ? k - n : k]!; out[i] = sum / 5; }
  return out;
}
