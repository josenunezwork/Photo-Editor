/** The outlines of a mask, as points along its rim. */
/** One point every so many pixels; no outline of fewer points than the second is given. */
const APART = 2;
export const SHORTEST = 60;

type Point = readonly [number, number];

/** What is known of a large mask already, in squares of so many pixels a side: 0 nothing in it is covered, 1 a part, 2 all. An outline begins in a part, or on the first row of a whole one. */
export interface KnownSquares { readonly side: number; readonly known: Uint8Array }

/** Each outline of the cover, the inside on the right hand, evened by a few points. */
export function ringsOf(cover: Uint8Array, { height, width }: { readonly height: number; readonly width: number }, squares: KnownSquares | null = null): Point[][] {
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && cover[y * width + x]! >= 128, seen = new Uint8Array(cover.length), out: Point[][] = [];
  const from = (sx: number, sy: number): void => {
    const p = sy * width + sx;
    if (cover[p]! < 128 || (sy > 0 && cover[p - width]! >= 128) || seen[p]) return;
    const xs: number[] = [], ys: number[] = [];
    let x = sx, y = sy, d = 0;
    do {
      if (d === 0) seen[y * width + x] = 1;
      xs.push(x); ys.push(y);
      x += d === 0 ? 1 : d === 2 ? -1 : 0; y += d === 1 ? 1 : d === 3 ? -1 : 0;
      const [left, right] = d === 0 ? [inside(x, y - 1), inside(x, y)] : d === 1 ? [inside(x, y), inside(x - 1, y)] : d === 2 ? [inside(x - 1, y), inside(x - 1, y - 1)] : [inside(x - 1, y - 1), inside(x, y - 1)];
      if (!right) d = (d + 1) % 4; else if (left) d = (d + 3) % 4;
    } while (x !== sx || y !== sy || d !== 0);
    const n = xs.length, mean = (of: readonly number[], i: number): number => { let sum = 0; for (let k = -2; k <= 2; k += 1) sum += of[(i + k + n) % n]!; return sum / 5; };
    if (n >= SHORTEST * APART) out.push(Array.from({ length: Math.floor(n / APART) }, (_, i) => [mean(xs, i * APART), mean(ys, i * APART)] as const));
  };
  const side = squares?.side ?? width, wide = Math.ceil(width / side);
  for (let y = 0; y < height; y += 1) for (let cell = 0, row = squares ? Math.floor(y / side) * wide : 0; cell < wide; cell += 1) {
    const known = squares ? squares.known[row + cell]! : 1;
    if (!known || (known === 2 && y % side)) continue;
    for (let x = cell * side; x < Math.min(width, (cell + 1) * side); x += 1) from(x, y);
  }
  return out;
}
