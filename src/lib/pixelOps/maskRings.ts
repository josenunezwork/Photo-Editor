/** The outlines of a mask, as points along its rim. */
/** One point every so many pixels; no outline of fewer points than the second is given. */
const APART = 2;
export const SHORTEST = 60;

type Point = readonly [number, number];

/** Each outline of the cover, the inside on the right hand, evened by a few points. */
export function ringsOf(cover: Uint8Array, { height, width }: { readonly height: number; readonly width: number }): Point[][] {
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && cover[y * width + x]! >= 128, seen = new Uint8Array(cover.length), out: Point[][] = [];
  for (let p = 0; p < cover.length; p += 1) {
    const sx = p % width, sy = (p - sx) / width;
    if (cover[p]! < 128 || seen[p] || inside(sx, sy - 1)) continue;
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
  }
  return out;
}
