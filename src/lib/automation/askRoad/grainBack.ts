/**
 * A filling that many pieces of ground agreed on is their mean: the light is right, the grain is gone, and at full size the place is a smear.
 * So where a filling is that smooth it gets the grain of a piece of the photo's own ground nearby, as strong as it is all around.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { boxOfValue, stepsToValue } from '@/lib/pixelOps/stepsToValue';

/** Whether a place is smooth shows in what is finer than so many pixels to each side, at least and at most, and by the place's length; what is lent is all that is finer than the second: threads and boards, too. */
const FINE = [3, 10, 45] as const, COARSE = [4, 32, 24] as const;
/** Smoother than such a share of the ground around it is too smooth; ground with less grain than that, in steps of a logarithm, has none. */
const SMOOTH = 0.7, GRAIN = 0.006;
/** Ground that lends its grain has about as much of it as is usual there, and no edge or mark that stands out, lies all in the open but for such a share, and light that is nearer counts more than a way that is shorter. */
const USUAL = [0.6, 1.7] as const, OPEN = 0.92, LIGHT = 60, SAME = 0.35;
/** So many squares from the place its ground is read. */
const BESIDE = 3;
/** What is usual at a place in the hole is told by so many squares of that ground, the nearest ones. */
const NEAREST = 16;
/** So small a smooth spot is left. */
const LEAST = 3;
/** Ground to lend from is looked for so many squares from the place first, and farther off only where there is none that near. */
const FIRST = 8;
const ROOM = 8;

/** The logarithm of the light of a pixel, by the sum of its three colors. */
const LIGHTS = Float32Array.from({ length: 766 }, (_, sum) => Math.log(sum / 3 + ROOM));
/** Left, top, right, bottom of a part. */
type Part = readonly [number, number, number, number];
/** Some cells, and their pixels with some more all around. */
interface Near { readonly i0: number; readonly j0: number; readonly i1: number; readonly j1: number; readonly part: Part }

/** Changes `filled`, pixels as large as `image`, inside of the hole. `image`: the photo it was filled from. */
export function grainBack(image: Pixels, filled: Uint8Array | Uint8ClampedArray, roles: Uint8Array): void {
  const { height, width } = image, box = boxOfValue(roles, FILL_HOLE, width);
  if (!box) return;
  const [left, top, right, bottom] = box, long = Math.max(right - left, bottom - top), within = ([least, most, share]: readonly [number, number, number]): number => Math.min(most, Math.max(least, Math.round(long / share))), by = within(COARSE), l = Math.max(0, left - long), t = Math.max(0, top - long), w = Math.min(width, right + long) - l, h = Math.min(height, bottom + long) - t, wide = Math.floor(w / by), high = Math.floor(h / by), size = wide * high;
  if (size < 30) return;
  const inside = new Uint8Array(size), open = new Uint8Array(size);
  for (let j = 0, q = 0; j < high; j += 1) for (let i = 0; i < wide; i += 1, q += 1) {
    let known = 0, gone = 0;
    for (let v = 0; v < by; v += 1) for (let p = (t + j * by + v) * width + l + i * by, end = p + by; p < end; p += 1) { const role = roles[p]; if (role === FILL_HOLE) gone += 1; else if (role === FILL_KNOWN) known += 1; }
    if (known === by * by) open[q] = 1; else if (gone > by * by / 2) inside[q] = 1;
  }
  /** The light of a part of what is looked at; `had`: of a smaller one in it, that is read already. */
  const lightIn = ([l0, t0, r0, b0]: Part, had?: { readonly light: Float32Array; readonly part: Part }): Float32Array => {
    const long = r0 - l0, out = new Float32Array(long * (b0 - t0)), read = (y: number, from: number, to: number): void => { for (let p = (y + t) * width + l + from, end = p + to - from, n = (y - t0) * long + from - l0; p < end; p += 1, n += 1) { const of = roles[p] === FILL_HOLE ? filled : image.data; out[n] = LIGHTS[of[p * 4]! + of[p * 4 + 1]! + of[p * 4 + 2]!]!; } };
    const [hl, ht, hr, hb] = had?.part ?? [l0, b0, l0, b0], across = hr - hl;
    for (let y = t0; y < b0; y += 1) if (!had || y < ht || y >= hb) read(y, l0, r0); else { read(y, l0, hl); out.set(had.light.subarray((y - ht) * across, (y - ht + 1) * across), (y - t0) * long + hl - l0); read(y, hr, r0); }
    return out;
  };
  // What is usual is told by the ground right beside the place: farther off lie other things.
  const far = stepsToValue(inside, 1, wide, high, BESIDE + 1), beside: number[] = [], much = new Float32Array(size), fineBy = within(FINE);
  for (let q = 0; q < size; q += 1) if (open[q] && far[q]! <= BESIDE) beside.push(q);
  if (beside.length < 12) return;
  const middleOf = (of: Float32Array): number => Float32Array.from(beside, (q) => of[q]!).sort()[beside.length >> 1] ?? 0;
  /** The cells no more than so many from the place, and their pixels with so many more all around. */
  const near = (cells: number, room: number): Near => { const i0 = Math.max(0, Math.floor((left - l) / by) - cells), j0 = Math.max(0, Math.floor((top - t) / by) - cells), i1 = Math.min(wide, Math.ceil((right - l) / by) + cells), j1 = Math.min(high, Math.ceil((bottom - t) / by) + cells); return { i0, j0, i1, j1, part: [Math.max(0, i0 * by - room), Math.max(0, j0 * by - room), Math.min(w, i1 * by + room), Math.min(h, j1 * by + room)] }; };
  /** How much of what is fine these cells show, from left, top to right, bottom. `light` is that of a part around them. */
  const muchIn = (light: Float32Array, of: Part, [i0, j0, i1, j1]: Part): void => {
    if (i1 <= i0 || j1 <= j0) return;
    const part = [Math.max(0, i0 * by - fineBy), Math.max(0, j0 * by - fineBy), Math.min(w, i1 * by + fineBy), Math.min(h, j1 * by + fineBy)] as const, long = part[2] - part[0], fine = blurred(cut(light, of, part), long, part[3] - part[1], fineBy);
    for (let j = j0; j < j1; j += 1) for (let i = i0; i < i1; i += 1) { let sum = 0; for (let v = 0; v < by; v += 1) for (let p = (j * by + v - part[1]) * long + i * by - part[0], end = p + by, q = (j * by + v - of[1]) * (of[2] - of[0]) + i * by - of[0]; p < end; p += 1, q += 1) sum = Math.fround(sum + Math.abs(light[q]! - fine[p]!) / by / by); much[j * wide + i] = sum; }
  };
  // Most fillings have grain enough: that shows right around the place, and nothing else has to be read for it.
  const first = near(BESIDE + 1, fineBy), firstLight = lightIn(first.part);
  muchIn(firstLight, first.part, [first.i0, first.j0, first.i1, first.j1]);
  // Where a wall and a rough stone meet each cell takes after the ground nearest to it, or the wall would get the grain of the stone.
  const usual = new Float32Array(size), smooth = new Uint8Array(size);
  for (let q = 0; q < size; q += 1) if (inside[q]) {
    const x = q % wide, y = Math.floor(q / wide), near = beside.map((p) => [(p % wide - x) ** 2 + (Math.floor(p / wide) - y) ** 2, much[p]!] as const).sort((a, b) => a[0] - b[0]).slice(0, NEAREST).map(([, is]) => is).sort((a, b) => a - b);
    usual[q] = near[near.length >> 1]!;
    if (usual[q]! >= GRAIN && much[q]! < SMOOTH * usual[q]!) smooth[q] = 1;
  }
  const { components, labels } = labelComponents(smooth, wide, high), spots: number[][] = components.map(() => []);
  for (let q = 0; q < size; q += 1) if (labels[q]) spots[labels[q]! - 1]!.push(q);
  if (!spots.some((cells) => cells.length >= LEAST)) return;
  const broad = new Float32Array(size), mean = new Float32Array(size), more = new Float32Array(size), across = new Int32Array(size), down = new Int32Array(size);
  /** The ground so many cells from the place, and which of it may lend its grain. */
  const look = (cells: number, had: Near & { readonly light: Float32Array }): Near & { readonly far: number; readonly light: Float32Array; readonly calm: Float32Array; readonly lends: Uint8Array } => {
    const seen = near(cells + 1, by), { i0, i1, j0, j1, part } = seen, long = part[2] - part[0], light = lightIn(part, had), calm = blurred(light, long, part[3] - part[1], by), lends = new Uint8Array(size);
    // Of the cells nearer to the place that is told already: only those around them are new.
    for (const band of [[i0, j0, i1, had.j0], [i0, had.j1, i1, j1], [i0, had.j0, had.i0, had.j1], [had.i1, had.j0, i1, had.j1]] as const) muchIn(light, part, band);
    for (let j = j0; j < j1; j += 1) for (let i = i0; i < i1; i += 1) {
      let most = 0, sum = 0;
      for (let v = 0; v < by; v += 1) for (let p = (j * by + v - part[1]) * long + i * by - part[0], end = p + by; p < end; p += 1) { const off = Math.abs(light[p]! - calm[p]!); if (off > most) most = off; sum = Math.fround(sum + calm[p]! / by / by); }
      broad[j * wide + i] = most; mean[j * wide + i] = sum;
    }
    const usualBroad = middleOf(broad);
    for (let j = j0; j < j1; j += 1) for (let i = i0, q = j * wide + i0; i < i1; i += 1, q += 1) if (open[q] && broad[q]! < USUAL[1] * usualBroad) lends[q] = 1;
    return { ...seen, far: i0 || j0 || i1 < wide || j1 < high ? cells : Infinity, light, calm, lends };
  };
  let seen = look(FIRST, { ...first, light: firstLight });
  for (const cells of spots) {
    if (cells.length < LEAST) continue;
    const xs = cells.map((q) => q % wide), ys = cells.map((q) => Math.floor(q / wide)), least = cells.map((q) => USUAL[0] * usual[q]!), most = cells.map((q) => USUAL[1] * usual[q]!), lightest = cells.map((q) => mean[q]!), minX = xs.reduce((a, b) => Math.min(a, b)), maxX = xs.reduce((a, b) => Math.max(a, b)), minY = ys.reduce((a, b) => Math.min(a, b)), maxY = ys.reduce((a, b) => Math.max(a, b)), misses = cells.length - OPEN * cells.length;
    let best = { cost: Infinity, dx: 0, dy: 0 };
    const search = ({ far, lends }: typeof seen): void => { for (let dy = 1 - high; dy < high; dy += 1) for (let dx = 1 - wide; dx < wide; dx += 1) {
      // A way that costs more by its length alone is not walked, nor one on which too many of them find no ground.
      const way = Math.sqrt(dx * dx + dy * dy);
      if (way >= best.cost || way > far) continue;
      let good = 0, off = 0, bad = 0;
      for (let n = 0; n < xs.length && bad <= misses + 1e-6; n += 1) { const x = xs[n]! + dx, y = ys[n]! + dy, at = y * wide + x, apart = x >= 0 && y >= 0 && x < wide && y < high && lends[at] && much[at]! > least[n]! && much[at]! < most[n]! ? Math.abs(mean[at]! - lightest[n]!) : SAME; if (apart < SAME) { good += 1; off += apart; } else bad += 1; }
      if (good < OPEN * cells.length) continue;
      const cost = way + (off / Math.max(1, good)) * LIGHT + (1 - good / cells.length) * 200;
      if (cost < best.cost) best = { cost, dx, dy };
    } };
    search(seen);
    // What lies farther off than the best one costs could only be worse: until then more of the ground is read.
    while (best.cost > seen.far) { seen = look(seen.far * 3, seen); best = { cost: Infinity, dx: 0, dy: 0 }; search(seen); }
    if (best.cost === Infinity) {
      // No piece of ground is that large: its halves are looked for by themselves.
      const isAcross = maxX - minX > maxY - minY, of = isAcross ? xs : ys, middle = isAcross ? (maxX + minX) / 2 : (maxY + minY) / 2;
      if (Math.max(maxX - minX, maxY - minY) > 1) spots.push(cells.filter((_, n) => of[n]! <= middle), cells.filter((_, n) => of[n]! > middle));
      continue;
    }
    for (const q of cells) { more[q] = 1 - much[q]! / usual[q]!; across[q] = best.dx * by; down[q] = best.dy * by; }
  }
  const { calm, light, part: [l0, t0, r0] } = seen;
  /** What the square at `i`, `j` lends the pixel at `x`, `y`. */
  const lent = (i: number, j: number, x: number, y: number, share: number, own: number): number => {
    const q = Math.min(high - 1, Math.max(0, j)) * wide + Math.min(wide - 1, Math.max(0, i));
    if (!more[q]) return 0;
    const u = x + across[q]!, v = y + down[q]!, from = (v - t0) * (r0 - l0) + u - l0;
    return u < 0 || v < 0 || u >= w || v >= h || roles[(v + t) * width + u + l] !== FILL_KNOWN ? 0 : share * more[q]! * (light[from]! - calm[from]! - own);
  };
  const isLent = (i: number, j: number): boolean => more[Math.min(high - 1, Math.max(0, j)) * wide + Math.min(wide - 1, Math.max(0, i))] !== 0;
  for (let y = top - t; y < Math.min(high * by, bottom - t); y += 1) for (let x = left - l, before = NaN, isAny = false; x < Math.min(wide * by, right - l); x += 1) {
    const u = (x + 0.5) / by - 0.5, v = (y + 0.5) / by - 0.5, i = Math.floor(u), j = Math.floor(v), to = (y + t) * width + x + l;
    if (i !== before) { before = i; isAny = isLent(i, j) || isLent(i + 1, j) || isLent(i, j + 1) || isLent(i + 1, j + 1); }
    if (!isAny || roles[to] !== FILL_HOLE) continue;
    // Each pixel mixes the pieces of the squares around it, so that no two of them meet in a step.
    const p = (y - t0) * (r0 - l0) + x - l0, own = light[p]! - calm[p]!, a = u - i, b = v - j;
    const change = lent(i, j, x, y, (1 - a) * (1 - b), own) + lent(i + 1, j, x, y, a * (1 - b), own) + lent(i, j + 1, x, y, (1 - a) * b, own) + lent(i + 1, j + 1, x, y, a * b, own);
    if (change) { const times = Math.exp(change); for (let c = 0; c < 3; c += 1) filled[to * 4 + c] = (filled[to * 4 + c]! + ROOM) * times - ROOM; }
  }
}

/** A part of what is read for a larger one, `of`. */
function cut(from: Float32Array, of: Part, [l, t, r, b]: Part): Float32Array {
  const across = of[2] - of[0], long = r - l;
  if (long === across && from.length === long * (b - t)) return from;
  const out = new Float32Array(long * (b - t));
  for (let y = t; y < b; y += 1) { const at = (y - of[1]) * across + l - of[0]; out.set(from.subarray(at, at + long), (y - t) * long); }
  return out;
}
/** The mean of a square around each pixel. */
function blurred(from: Float32Array, wide: number, high: number, by: number): Float32Array {
  // Of the rows with their means across only those within reach are held.
  const held = Math.min(high, 2 * by + 2), then = new Float32Array(held * wide), out = new Float32Array(from.length), sums = new Float64Array(wide);
  const across = (y: number): number => {
    const row = y * wide, to = (y % held) * wide, first = Math.min(wide, by + 1), last = Math.max(first, wide - by);
    let sum = 0, known = 0, x = 0;
    for (; x < Math.min(by, wide); x += 1) { sum += from[row + x]!; known += 1; }
    for (x = 0; x < first; x += 1) { if (x + by < wide) { sum += from[row + x + by]!; known += 1; } then[to + x] = sum / known; }
    for (; x < last; x += 1) { sum += from[row + x + by]! - from[row + x - by - 1]!; then[to + x] = sum / known; }
    for (; x < wide; x += 1) { sum -= from[row + x - by - 1]!; known -= 1; then[to + x] = sum / known; }
    return to;
  };
  // Row by row, with a sum for each column: memory is read in order.
  let known = Math.min(by, high);
  for (let y = 0; y < known; y += 1) for (let x = 0, p = across(y); x < wide; x += 1, p += 1) sums[x]! += then[p]!;
  for (let y = 0; y < high; y += 1) {
    if (y + by < high) { known += 1; for (let x = 0, p = across(y + by); x < wide; x += 1, p += 1) sums[x]! += then[p]!; }
    if (y - by - 1 >= 0) { known -= 1; for (let x = 0, p = ((y - by - 1) % held) * wide; x < wide; x += 1, p += 1) sums[x]! -= then[p]!; }
    for (let x = 0, p = y * wide; x < wide; x += 1, p += 1) out[p] = sums[x]! / known;
  }
  return out;
}
