/** How far a piece of cloth goes on around the corners that were read off, up to its seams, folds and edges, and which way is up on it. */
import { SRGB8_TO_LINEAR as LINEAR, median } from '@/lib/marketplace/color';
import { boxBlurExtrapolated } from '@/lib/pixelOps/scalarFieldFilter';
import { edgeLine, type Edges } from './edgeLine';
import type { Corner, Segment } from './straight';

/** Steps of light (as its logarithm) and of color between two sides of a pixel, past which one piece ends there: a seam, the shadow of a fold, another thing. */
const LIGHT_STEP = 0.16, COLOR_STEP = 0.07;
/** Gaps in such a line up to twice this, in pixels of the small picture, do not let the piece run through. */
const GAP = 3;
/** Corners with at least so much free cloth between them, or in the place of the print, are the face itself. */
const WHOLE = 0.8, CLEAR = 0.93;
/** A print that is a little too large for the middle is still better there than beside it. */
const NEARLY = 0.8;
/** So much of a side may lie on something else. */
const SPARE = 0.04;
/** Corners that were read off are this far off at most; two edges that show the same lean differ by less than the second. */
const SLIP = 14 * Math.PI / 180, AGREE = 4 * Math.PI / 180;

const blur = (field: Float32Array, width: number, height: number, radius: number): Float32Array => boxBlurExtrapolated(boxBlurExtrapolated(field, width, height, radius), width, height, radius);

/** The pixels of the small picture that hang together with `from` without a line between. */
function pieceAround({ small }: Edges, from: Corner, reach: number): Uint8Array | null {
  const { data, height, width } = small, count = width * height, light = new Float32Array(count), red = new Float32Array(count), blue = new Float32Array(count);
  for (let p = 0; p < count; p += 1) {
    const r = LINEAR[data[p * 4]!]!, g = LINEAR[data[p * 4 + 1]!]!, b = LINEAR[data[p * 4 + 2]!]!, sum = r + g + b + 0.03;
    light[p] = Math.log(0.2126 * r + 0.7152 * g + 0.0722 * b + 0.01); red[p] = (r + 0.01) / sum; blue[p] = (b + 0.01) / sum;
  }
  const fields = [blur(light, width, height, 1), blur(red, width, height, 1), blur(blue, width, height, 1)], isLine = new Uint8Array(count), steps = new Float32Array(count), usual: number[] = [];
  for (let y = 2; y < height - 2; y += 1) for (let x = 2; x < width - 2; x += 1) {
    const p = y * width + x, [l, r, b] = fields.map((one) => Math.hypot(one[p + 2]! - one[p - 2]!, one[p + 2 * width]! - one[p - 2 * width]!)) as [number, number, number];
    steps[p] = l; if (r + b > COLOR_STEP) isLine[p] = 1;
    if (Math.abs(x - from[0]) < reach && Math.abs(y - from[1]) < reach) usual.push(l);
  }
  // A knit or a coarse weave has steps all over: only what stands out from them is a line.
  const least = Math.max(LIGHT_STEP, 2.6 * median(usual));
  for (let p = 0; p < count; p += 1) if (steps[p]! > least) isLine[p] = 1;
  // Single grains are no line: one goes on.
  const share = blur(Float32Array.from(isLine), width, height, 1), isNear = new Uint8Array(count);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (share[y * width + x]! > 0.45) for (let dy = -GAP; dy <= GAP; dy += 1) for (let dx = -GAP; dx <= GAP; dx += 1) { const px = x + dx, py = y + dy; if (px >= 0 && py >= 0 && px < width && py < height) isNear[py * width + px] = 1; }
  let start = -1;
  for (let ring = 0; ring < 12 && start < 0; ring += 1) for (let turn = 0; turn < 16 && start < 0; turn += 1) {
    const x = Math.round(from[0] + ring * 2 * Math.cos(turn * Math.PI / 8)), y = Math.round(from[1] + ring * 2 * Math.sin(turn * Math.PI / 8));
    if (x >= 0 && y >= 0 && x < width && y < height && !isNear[y * width + x]) start = y * width + x;
  }
  if (start < 0) return null;
  const isPiece = new Uint8Array(count), open = [start], [red0, blue0] = [fields[1]![start]!, fields[2]![start]!];
  isPiece[start] = 1;
  while (open.length) {
    const p = open.pop()!, x = p % width;
    for (const next of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) {
      if (next < 0 || next >= count || isPiece[next] || isNear[next] || Math.abs(fields[1]![next]! - red0) + Math.abs(fields[2]![next]! - blue0) > COLOR_STEP) continue;
      isPiece[next] = 1; open.push(next);
    }
  }
  // Up to the line itself, which lies GAP pixels farther.
  const out = isPiece.slice();
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (isPiece[y * width + x]) for (let dy = -GAP + 1; dy < GAP; dy += 1) for (let dx = -GAP + 1; dx < GAP; dx += 1) { const px = x + dx, py = y + dy; if (px >= 0 && py >= 0 && px < width && py < height) out[py * width + px] = 1; }
  return out;
}

/** How much of the place inside these corners is free. */
function shareIn(isFree: (x: number, y: number) => boolean, [tl, tr, br, bl]: readonly [Corner, Corner, Corner, Corner]): number {
  let free = 0;
  for (let j = 0; j < 30; j += 1) for (let i = 0; i < 30; i += 1) { const u = (i + 0.5) / 30, v = (j + 0.5) / 30, at = (n: 0 | 1): number => (tl[n] * (1 - u) + tr[n] * u) * (1 - v) + (bl[n] * (1 - u) + br[n] * u) * v; if (isFree(at(0), at(1))) free += 1; }
  return free / 900;
}

/** `wanted`: how much of the width a print there is to take. The corners of the whole free piece around `given`, all in pixels of the photo; `given` itself where no more can be told. */
export function freeCloth(edges: Edges, given: readonly Corner[], wanted: number, isSpot: boolean): { readonly corners: readonly Corner[]; readonly middle: Corner } {
  const { by, small } = edges, [tl, tr, br, bl] = given.map(([x, y]): Corner => [x / by, y / by]) as [Corner, Corner, Corner, Corner];
  const middle: Corner = [(tl[0] + tr[0] + br[0] + bl[0]) / 4, (tl[1] + tr[1] + br[1] + bl[1]) / 4], own = { corners: given, middle: [middle[0] * by, middle[1] * by] as Corner };
  const piece = pieceAround(edges, middle, Math.max(12, Math.hypot(tr[0] - tl[0], tr[1] - tl[1]) / 2));
  if (!piece) return own;
  const turnOf = ([a, b]: Segment, isDown: boolean): number => (isDown ? Math.atan2(a[0] - b[0], b[1] - a[1]) : Math.atan2(b[1] - a[1], b[0] - a[0]));
  const read = { across: (turnOf([tl, tr], false) + turnOf([bl, br], false)) / 2, down: (turnOf([tl, bl], true) + turnOf([tr, br], true)) / 2 };
  const isFree = (x: number, y: number): boolean => { const px = Math.round(x), py = Math.round(y); return px >= 0 && py >= 0 && px < small.width && py < small.height && piece[py * small.width + px] === 1; };

  // Where a print nearly as large as that lies clear in the middle of the corners, they are the face, and its middle is theirs, creases or not.
  const half = [Math.max(4, Math.round(Math.hypot(tr[0] - tl[0], tr[1] - tl[1]) * 0.45)), Math.max(4, Math.round(Math.hypot(bl[0] - tl[0], bl[1] - tl[1]) * 0.45))] as const, share = shareIn(isFree, [tl, tr, br, bl]), inner = ([tl, tr, br, bl] as const).map((one): Corner => [middle[0] + (one[0] - middle[0]) * wanted * NEARLY, middle[1] + (one[1] - middle[1]) * wanted * NEARLY]) as [Corner, Corner, Corner, Corner], isWhole = share > WHOLE || shareIn(isFree, inner) > CLEAR;

  /** Grows a rectangle that leans by these two turns, side by side, as long as it stays on the piece. */
  const grown = (across: number, down: number, from: Corner = middle): Corner[] => {
    const u: Corner = [Math.cos(across), Math.sin(across)], v: Corner = [-Math.sin(down), Math.cos(down)], at = (a: number, b: number): Corner => [from[0] + u[0] * a + v[0] * b, from[1] + u[1] * a + v[1] * b];
    const reach = from === middle && isWhole ? [half[0], half[1], half[0], half[1]] : [4, 4, 4, 4], isOpen = [true, true, true, true];
    while (isOpen.some(Boolean)) for (let side = 0; side < 4; side += 1) {
      if (!isOpen[side]) continue;
      const next = reach[side]! + 1, isUpright = side % 2 === 0, [start, end] = isUpright ? [-reach[1]!, reach[3]!] : [-reach[0]!, reach[2]!], sign = side < 2 ? -1 : 1;
      let off = 0, all = 0;
      for (let t = start; t <= end; t += 1) { all += 1; if (!isFree(...(isUpright ? at(sign * next, t) : at(t, sign * next)))) off += 1; }
      if (off > all * SPARE) isOpen[side] = false; else reach[side] = next;
    }
    const [left, top, right, foot] = reach as [number, number, number, number];
    return [at(-left, -top), at(right, -top), at(right, foot), at(-left, foot)];
  };
  /** A lean counts when two opposite edges of the piece show it, or when it was plainly read off as a turn of the whole; else it lies upright, for a slip of the eye is seen at once in lettering. */
  const [a, b, c, d] = grown(read.across, read.down) as [Corner, Corner, Corner, Corner], reach = Math.max(6, small.width * 0.02);
  const shown = (one: Segment, other: Segment, isDown: boolean, said: number): number | null => {
    const [first, second] = [one, other].map((side) => edgeLine({ by: 1, photo: small, small }, side[0], side[1], reach)).map((line) => (line ? turnOf(line, isDown) : NaN)) as [number, number];
    return Math.abs(first - second) < AGREE && Math.abs((first + second) / 2 - said) < SLIP ? (first + second) / 2 : null;
  };
  const isTurned = Math.abs(read.across - read.down) < SLIP / 2 && Math.abs(read.across + read.down) / 2 > SLIP / 3;
  const across = isTurned ? read.across : shown([tl, tr], [bl, br], false, read.across) ?? shown([a, b], [d, c], false, read.across) ?? 0, down = isTurned ? read.down : shown([tl, bl], [tr, br], true, read.down) ?? shown([a, d], [b, c], true, read.down) ?? 0;
  const size = (all: readonly Corner[]): number => Math.hypot(all[1]![0] - all[0]![0], all[1]![1] - all[0]![1]) * Math.hypot(all[3]![0] - all[0]![0], all[3]![1] - all[0]![1]);
  let best = grown(across, down);
  // Unless a spot was named, a wider free place close by is better than a narrow one between two folds.
  if (!isSpot && !isWhole) {
    const wide = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]), high = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]), room = (all: readonly Corner[]): number => Math.min(Math.hypot(all[1]![0] - all[0]![0], all[1]![1] - all[0]![1]), 1.3 * Math.hypot(all[3]![0] - all[0]![0], all[3]![1] - all[0]![1]));
    let most = room(best) * 1.15;
    for (let j = -4; j <= 4; j += 1) for (let i = -4; i <= 4; i += 1) {
      const from: Corner = [middle[0] + i / 4 * wide, middle[1] + j / 4 * high];
      if ((!i && !j) || !isFree(...from)) continue;
      const found = grown(across, down, from), value = room(found) * (1 - 0.25 * Math.hypot(i, j) / 5.7);
      if (value > most) { most = value; best = found; }
    }
  }
  if (size(best) < size([tl, tr, br, bl]) * 0.2) return own;
  return { corners: best.map(([x, y]): Corner => [x * by, y * by]), middle: own.middle };
}
