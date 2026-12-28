import { labelComponents } from '@/lib/marketplace/morphology';
import { outlineAnswer, reduceToSubject, type OutlinePhoto, type OutlinePlace } from '@/lib/marketplace/outlineFromPhoto';

export type { OutlineAnswer, OutlinePlace } from '@/lib/marketplace/outlineFromPhoto';

/**
 * What is wrong with an outline although no old backdrop shows in it. `outline-ragged`: a long stretch of it wavers where the
 * photo shows no clear edge, as where fur hides a candle's foot. `part-torn`: a part that stands apart has an outline as
 * jagged as something cut out of the middle of a scene, a plant without its pot.
 */
export type OutlineFaultReason = 'outline-ragged' | 'part-torn';
export interface OutlineFault { readonly reason: OutlineFaultReason; readonly place: OutlinePlace }

/** The photo's step at the outline must be this many times its largest step on the ground just outside to count as an edge. */
const CLEAR = 1.8;
/** Shares of the product's longer side: the window that says a place is unclear, the clear places joined over, and the shortest stretch asked about. */
const WINDOW = 0.07, JOIN = 0.06, STRETCH = 0.2;
/** Off a smooth curve by this share of the side a stretch is ragged. Good outlines measured 0.0042 or less (a watch's lugs), ragged feet 0.008 and more. */
const RAGGED = 0.006;
/** Whole turns a part's outline makes. A cable measured 3.7, spoons and cups 2.5 or less, torn sheets 6.8, a plant without its pot 21. */
const TORN = 5;
/** The smallest part asked about, as a share of the side squared. */
const PART = 0.0008;
/** Pixels of the working grid, for a product 850 long, between two points of a line, and where the photo is read across it. */
const SPACING = 2, REACH = 4, OUTSIDE = [8, 10, 12, 14, 16] as const, ACROSS = [-2, 0, 2] as const;

interface Ring { readonly x: Float64Array; readonly y: Float64Array; readonly part: number }

/** Follows the outer outline of each part, product on the right. */
function outerRings(labels: ArrayLike<number>, width: number, height: number, parts: ReadonlySet<number>): Ring[] {
  const rings: Ring[] = [], found = new Set<number>(), dx = [1, 0, -1, 0], dy = [0, 1, 0, -1];
  const on = (x: number, y: number, part: number) => x >= 0 && y >= 0 && x < width && y < height && labels[y * width + x] === part;
  for (let i = 0; i < width * height; i++) {
    const part = labels[i]!;
    // The first pixel of a part, row by row, lies on its outer outline.
    if (!parts.has(part) || found.has(part)) continue;
    found.add(part);
    const x0 = i % width, y0 = Math.floor(i / width), xs: number[] = [], ys: number[] = [];
    let x = x0, y = y0, d = 0;
    do {
      xs.push(x + dx[d]! / 2); ys.push(y + dy[d]! / 2);
      x += dx[d]!; y += dy[d]!;
      // The two pixels ahead of this corner: on the right of the line, and on its left.
      const right = on(x + (d === 0 || d === 3 ? 0 : -1), y + (d < 2 ? 0 : -1), part), left = on(x + (d < 2 ? 0 : -1), y + (d === 1 || d === 2 ? 0 : -1), part);
      d = !right ? (d + 1) % 4 : left ? (d + 3) % 4 : d;
    } while (x !== x0 || y !== y0 || d !== 0);
    rings.push({ x: Float64Array.from(xs), y: Float64Array.from(ys), part });
  }
  return rings;
}

/** Evened along the closed line. */
function evened(line: Float64Array, sigma: number): Float64Array {
  const n = line.length, reach = Math.min(Math.ceil(sigma * 3), n >> 1), weights = Array.from({ length: reach + 1 }, (_, k) => Math.exp(-k * k / (2 * sigma * sigma)));
  const sum = weights.reduce((all, w, k) => all + (k ? 2 * w : w), 0);
  return line.map((v, i) => { let to = v * weights[0]!; for (let k = 1; k <= reach; k++) to += weights[k]! * (line[(i + k) % n]! + line[(i - k + n) % n]!); return to / sum; });
}

/** The line with its points `apart` pixels from one another. */
function spaced({ x, y, part }: Ring, sigma: number, apart: number): Ring {
  const ex = evened(x, sigma), ey = evened(y, sigma), n = ex.length, at = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) at[i + 1] = at[i]! + Math.hypot(ex[(i + 1) % n]! - ex[i]!, ey[(i + 1) % n]! - ey[i]!);
  const count = Math.max(8, Math.round(at[n]! / apart)), outX = new Float64Array(count), outY = new Float64Array(count);
  for (let k = 0, i = 0; k < count; k++) {
    const goal = at[n]! * k / count;
    while (at[i + 1]! < goal) i++;
    const t = (goal - at[i]!) / Math.max(1e-9, at[i + 1]! - at[i]!);
    outX[k] = ex[i]! + t * (ex[(i + 1) % n]! - ex[i]!); outY[k] = ey[i]! + t * (ey[(i + 1) % n]! - ey[i]!);
  }
  return { x: outX, y: outY, part };
}

function turns({ x, y }: Ring): number {
  const n = x.length;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const [ax, ay, bx, by] = [x[(i + 1) % n]! - x[i]!, y[(i + 1) % n]! - y[i]!, x[(i + 2) % n]! - x[(i + 1) % n]!, y[(i + 2) % n]! - y[(i + 1) % n]!];
    sum += Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
  }
  return sum / (2 * Math.PI);
}

/** Below this many pixels to a unit, "just outside" a small product would still be on its edge, and every clear edge would count as unclear. */
const LEAST_UNIT = 0.5;

/** For each point, whether the photo shows no edge there that stands out from the ground outside. Never at the photo's frame. */
function unclearAt(photo: OutlinePhoto, { x, y }: Ring, scale: number): boolean[] {
  const unit = Math.max(LEAST_UNIT, scale), { width, height, rgba } = photo, n = x.length, r = Math.max(1, Math.round(unit));
  const color = (px: number, py: number, c: number) => {
    // A small mean, so that the photo's grain is no edge.
    let sum = 0;
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) sum += rgba[(Math.max(0, Math.min(height - 1, py + j)) * width + Math.max(0, Math.min(width - 1, px + i))) * 4 + c]!;
    return sum / (2 * r + 1) ** 2;
  };
  return Array.from({ length: n }, (_, i) => {
    const px = x[i]!, py = y[i]!, tx = x[(i + 1) % n]! - x[(i - 1 + n) % n]!, ty = y[(i + 1) % n]! - y[(i - 1 + n) % n]!, long = Math.hypot(tx, ty) || 1;
    if (px < 3 || py < 3 || px > width - 4 || py > height - 4) return false;
    // Product on the right: outward is left of the line.
    const ox = ty / long, oy = -tx / long;
    const step = (d: number) => {
      const at = (e: number, c: number) => color(Math.floor(px + ox * e * unit), Math.floor(py + oy * e * unit), c);
      return Math.max(...[0, 1, 2].map(c => Math.abs(at(d - REACH / 2, c) - at(d + REACH / 2, c))));
    };
    return Math.max(...ACROSS.map(step)) < CLEAR * Math.max(...OUTSIDE.map(step));
  });
}

/** How far points lie from the smooth curve (a cubic along the line) nearest to all of them, as the root of the mean square. */
function offCurve(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length, basis: number[][] = [];
  for (let degree = 0; degree < 4; degree++) {
    const next = Array.from({ length: n }, (_, i) => (2 * i / (n - 1) - 1) ** degree);
    for (const b of basis) { const dot = next.reduce((s, v, i) => s + v * b[i]!, 0); for (let i = 0; i < n; i++) next[i]! -= dot * b[i]!; }
    const long = Math.sqrt(next.reduce((s, v) => s + v * v, 0)) || 1;
    basis.push(next.map(v => v / long));
  }
  const left = (line: readonly number[]) => basis.reduce((rest, b) => { const dot = rest.reduce((s, v, i) => s + v * b[i]!, 0); return rest.map((v, i) => v - dot * b[i]!); }, [...line]);
  const rx = left(xs), ry = left(ys);
  return Math.sqrt(rx.reduce((s, v, i) => s + v * v + ry[i]! ** 2, 0) / n);
}

/** Runs of points in unclear parts of the line, as [first, count]. */
function unclearRuns(unclear: readonly boolean[], side: number, apart: number): [number, number][] {
  const n = unclear.length, half = Math.max(1, Math.round(WINDOW * side / apart / 2)), join = Math.round(JOIN * side / apart), least = STRETCH * side / apart;
  const near = unclear.map((_, i) => { let sum = 0; for (let k = -half; k <= half; k++) sum += Number(unclear[(i + k + n) % n]); return sum > half; });
  const start = near.indexOf(false);
  if (start < 0) return [];
  const runs: [number, number][] = [];
  for (let k = 0; k < n; k++) {
    if (!near[(start + k) % n]) continue;
    const last = runs.at(-1);
    if (last && k - last[0] - last[1] <= join) last[1] = k - last[0] + 1; else runs.push([k, 1]);
  }
  return runs.filter(([, count]) => count >= least).map(([first, count]) => [start + first, count]);
}

/** Each part and unclear stretch with how far it goes: from 1 it is a fault. */
export function measureOutline(photo: OutlinePhoto, alpha: Uint8Array): readonly (OutlineFault & { readonly amount: number })[] {
  const grid = reduceToSubject(photo, alpha);
  if (!grid) return [];
  const { small, smallAlpha, x0, y0, by } = grid, { width, height } = small;
  const { labels, components } = labelComponents(smallAlpha.map(v => Number(v >= 128)), width, height, 4);
  let left = width, right = 0, top = height, bottom = 0;
  smallAlpha.forEach((v, i) => { if (v >= 128) { const x = i % width, y = (i - x) / width; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); } });
  const side = Math.max(right - left, bottom - top) + 1, unit = side / 850, apart = SPACING * unit;
  const large = components.filter(({ pixels }) => pixels >= PART * side * side), main = large.reduce((most, c) => c.pixels > most.pixels ? c : most, large[0] ?? { id: 0, pixels: 0 }).id;
  const found: (OutlineFault & { amount: number })[] = [];
  const placeOf = (xs: readonly number[], ys: readonly number[]): OutlinePlace => ({
    left: Math.max(0, (x0 + Math.min(...xs) * by) / photo.width), top: Math.max(0, (y0 + Math.min(...ys) * by) / photo.height),
    right: Math.min(1, (x0 + Math.max(...xs) * by) / photo.width), bottom: Math.min(1, (y0 + Math.max(...ys) * by) / photo.height) });
  for (const ring of outerRings(labels, width, height, new Set(large.map(({ id }) => id)))) {
    const line = spaced(ring, 0.005 * side, apart), n = line.x.length, all = turns(line);
    if (ring.part !== main) found.push({ reason: 'part-torn', amount: all / TORN, place: placeOf([...line.x], [...line.y]) });
    if (n * SPACING * unit < 0.3 * side) continue;
    for (const [first, count] of unclearRuns(unclearAt(small, line, unit), side, apart)) {
      const at = Array.from({ length: count }, (_, k) => (first + k) % n), xs = at.map(i => line.x[i]!), ys = at.map(i => line.y[i]!);
      found.push({ reason: 'outline-ragged', amount: offCurve(xs, ys) / side / RAGGED, place: placeOf(xs, ys) });
    }
  }
  return found.sort((a, b) => b.amount - a.amount);
}

/** `seen` is what a person leaves who was told of the fault and used the outline all the same: a place without size, in its middle. */
export interface ShownFault extends OutlineFault { readonly seen: OutlinePlace }

/** The faults of an outline, the worst first, less those they were told of (`seen` among `places`). */
export function outlineFaults(photo: OutlinePhoto, alpha: Uint8Array, places: readonly OutlinePlace[]): readonly ShownFault[] {
  const told = places.filter(({ left, top, right, bottom }) => left === right && top === bottom);
  return measureOutline(photo, alpha).filter(({ amount, place }) => amount >= 1
    && !told.some(({ left: x, top: y }) => x >= place.left && x <= place.right && y >= place.top && y <= place.bottom)).map(({ reason, place }) => {
    const x = (place.left + place.right) / 2, y = (place.top + place.bottom) / 2;
    return { reason, place, seen: { left: x, top: y, right: x, bottom: y } };
  });
}

/**
 * What the run says of an outline, drawn by itself or shown by a person: one that nothing else holds is held for a fault the
 * person was not told of. An answer given before the run may be about old backdrop alone, so a fault is always asked here.
 */
export function checkedOutlineAnswer(...asked: Parameters<typeof outlineAnswer>): { readonly mask: Uint8Array; readonly held: NonNullable<ReturnType<typeof outlineAnswer>>['held'] | OutlineFaultReason } | null {
  const answer = outlineAnswer(...asked), [photo, , , , , places] = asked;
  return answer && !answer.held ? { mask: answer.mask, held: outlineFaults(photo, answer.mask, places ?? [])[0]?.reason ?? null } : answer;
}

/** A bad outline is named before the size: a smaller result would only bring the same outline back. */
export const outlineFaultOr = (reason: string, held: string | null | undefined): string => held === 'outline-ragged' || held === 'part-torn' ? held : reason;
