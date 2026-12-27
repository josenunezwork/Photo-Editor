/**
 * Carries the light beside a hole over what was put into it.
 *
 * Pieces are copied from places that are lit differently, and each takes a little colour to suit its neighbours. On a
 * plain wall nothing in the middle says what the colour ought to be, so it wanders: a grey board comes out pink here and
 * green there. The outline does say it. So where the outline is one even ground, the slow part of what was filled is
 * replaced by the smooth surface that spans the outline, and only the grain stays. A shadow or a thing that touches the
 * hole is left out of that, and what lies near it stays as it was filled.
 */
import { FILL_HOLE, FILL_KNOWN, spanSurface, type TextureFillImage } from './textureFill';
import type { TextureFillNative } from './textureFillWasm';

/** Cells along the hole's longer side. */
const CELLS = 160;
/** How far along the outline, in cells, its light is evened out, and over how many cells the filling's own is averaged. */
const ALONG = 6;
const SLOW = 2;
/** The outline is even while its cells differ from those around them by less than this on average: brightness, then colour. */
const EVEN_LIGHT = 3.2;
const EVEN_COLOR = 2.2;
/** Farther than this from the light the outline has as a whole, a cell shows a shadow or another thing. */
const ELSE = 9;
/** With more of the outline than this taken up by those it says nothing. */
const MOST_ELSE = 0.4;
/** What was put in shows a joint or a cable where it differs by this much from the cells this far to its two sides. */
const LINE = 6;
const STANDS_OUT = 14;

/** The plane through most of `points` (x, y, value), in the least squares, as a function. */
export function planeThrough(points: readonly (readonly [number, number, number])[]): (x: number, y: number) => number {
  let kept = points, plane = (_x: number, _y: number): number => 0;
  for (let round = 0; round < 6; round += 1) {
    const n = kept.length, mx = kept.reduce((s, p) => s + p[0], 0) / n, my = kept.reduce((s, p) => s + p[1], 0) / n, mv = kept.reduce((s, p) => s + p[2], 0) / n;
    let xx = 1e-6, xy = 0, yy = 1e-6, xv = 0, yv = 0;
    for (const [x, y, v] of kept) { xx += (x - mx) ** 2; xy += (x - mx) * (y - my); yy += (y - my) ** 2; xv += (x - mx) * (v - mv); yv += (y - my) * (v - mv); }
    const det = xx * yy - xy * xy, a = (xv * yy - yv * xy) / det, b = (yv * xx - xv * xy) / det;
    plane = (x, y) => mv + a * (x - mx) + b * (y - my);
    const off = points.map(([x, y, v]) => Math.abs(v - plane(x, y)));
    const most = Math.max(ELSE / 2, 2 * off.slice().sort((p, q) => p - q)[off.length >> 1]!);
    const next = points.filter((_, k) => off[k]! <= most);
    if (next.length < 6) break;
    kept = next;
  }
  return plane;
}

/** Changes the hole's pixels of `image` in place; `roles` says which they are. */
export function carryLight(image: TextureFillImage, roles: Uint8Array, native: TextureFillNative | null | undefined): void {
  const { width, height, data } = image;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 1) {
    const row = roles.subarray(y * width, (y + 1) * width), first = row.indexOf(FILL_HOLE);
    if (first < 0) continue;
    x0 = Math.min(x0, first); x1 = Math.max(x1, row.lastIndexOf(FILL_HOLE)); y0 = Math.min(y0, y); y1 = y;
  }
  if (y1 < 0) return;
  const f = Math.max(1, Math.ceil(Math.max(x1 - x0, y1 - y0) / CELLS));
  x0 -= 2 * f; y0 -= 2 * f;
  const w = Math.ceil((x1 + 1 - x0) / f) + 2, h = Math.ceil((y1 + 1 - y0) / f) + 2;
  // Each cell's mean, of its hole's pixels if it has any and else of its known ones: brightness, then two of colour.
  const mean = new Float64Array(w * h * 3), hole = new Uint8Array(w * h), count = new Uint32Array(w * h);
  for (const role of [FILL_HOLE, FILL_KNOWN]) for (let y = Math.max(0, y0); y < Math.min(height, y0 + h * f); y += 1) {
    const row = Math.floor((y - y0) / f) * w;
    for (let x = Math.max(0, x0); x < Math.min(width, x0 + w * f); x += 1) {
      const p = y * width + x;
      if (roles[p] !== role) continue;
      const q = row + Math.floor((x - x0) / f);
      if (role === FILL_HOLE) hole[q] = 1; else if (hole[q]) continue;
      const light = (data[p * 4]! + data[p * 4 + 1]! + data[p * 4 + 2]!) / 3;
      mean[q * 3] = mean[q * 3]! + light; mean[q * 3 + 1] = mean[q * 3 + 1]! + data[p * 4]! - light; mean[q * 3 + 2] = mean[q * 3 + 2]! + data[p * 4 + 2]! - light;
      count[q] = count[q]! + 1;
    }
  }
  const outline: number[] = [];
  for (let q = 0; q < hole.length; q += 1) {
    if (count[q]! > 0) for (let c = 0; c < 3; c += 1) mean[q * 3 + c] = mean[q * 3 + c]! / count[q]!;
    const x = q % w;
    if (hole[q] || count[q]! < (f * f) / 2) continue;
    if ((x > 0 && hole[q - 1]) || (x < w - 1 && hole[q + 1]) || (q >= w && hole[q - w]) || (q + w < hole.length && hole[q + w])) outline.push(q);
  }
  if (outline.length < 12) return;

  // What the outline shows as a whole, and the cells of it that show just that.
  const across = (q: number): number => q % w, down = (q: number): number => Math.floor(q / w);
  const planes = [0, 1, 2].map((c) => planeThrough(outline.map((q) => [across(q), down(q), mean[q * 3 + c]!])));
  const ground = outline.filter((q) => planes.every((plane, c) => Math.abs(mean[q * 3 + c]! - plane(across(q), down(q))) < ELSE));
  if (ground.length < outline.length * (1 - MOST_ELSE)) return;
  const surface = new Float64Array(w * h * 3);
  for (let q = 0; q < hole.length; q += 1) for (let c = 0; c < 3; c += 1) surface[q * 3 + c] = planes[c]!(across(q), down(q));
  const off = [0, 0, 0];
  for (const q of ground) {
    const sum = [0, 0, 0];
    let n = 0;
    for (const other of ground) if (Math.abs(across(other) - across(q)) <= ALONG && Math.abs(down(other) - down(q)) <= ALONG) { n += 1; for (let c = 0; c < 3; c += 1) sum[c] = sum[c]! + mean[other * 3 + c]!; }
    for (let c = 0; c < 3; c += 1) { surface[q * 3 + c] = sum[c]! / n; off[c] = off[c]! + Math.abs(mean[q * 3 + c]! - sum[c]! / n) / ground.length; }
  }
  const even = (value: number, most: number): number => Math.max(0, Math.min(1, 2 * (1 - value / most)));
  const share = [even(off[0]!, EVEN_LIGHT), even(Math.max(off[1]!, off[2]!), EVEN_COLOR)] as const;
  if (share[0] === 0 && share[1] === 0) return;

  // The smooth surface that spans those cells, and how much of the outline near each place is ground.
  const free = new Uint8Array(w * h).fill(1), trust = new Float64Array(w * h * 3).fill(1);
  for (const q of ground) free[q] = 0;
  spanSurface(surface, free, w, h, native);
  if (ground.length < outline.length) {
    const says = new Set(ground);
    for (const q of outline) { free[q] = 0; trust[q * 3] = says.has(q) ? 1 : 0; }
    spanSurface(trust, free, w, h, native);
  }

  // What is missing in the hole, without the grain. A line that was put there is no light, and does not count.
  let missing = new Float64Array(w * h * 3), says = new Float64Array(w * h).fill(1);
  for (let q = 0; q < hole.length; q += 1) {
    if (!hole[q]) continue;
    for (let c = 0; c < 3; c += 1) missing[q * 3 + c] = (surface[q * 3 + c]! - mean[q * 3 + c]!) * share[c === 0 ? 0 : 1] * trust[q * 3]!;
    const line = [1, w].some((step) => {
      let k = LINE;
      while (k > 0 && !(count[q - k * step]! > 0 && count[q + k * step]! > 0)) k -= 1;
      const one = mean[(q - k * step) * 3]!, other = mean[(q + k * step) * 3]!;
      return k > 1 && Math.abs(mean[q * 3]! - (one + other) / 2) > Math.max(STANDS_OUT, Math.abs(one - other));
    });
    if (line) for (let j = -w; j <= w; j += w) for (let i = -1; i <= 1; i += 1) if (hole[q + j + i]) says[q + j + i] = 0;
  }
  for (let round = 0; round < 2; round += 1) for (const step of [1, w]) {
    const next = new Float64Array(missing.length), heard = new Float64Array(says.length).fill(1);
    for (let q = 0; q < hole.length; q += 1) {
      if (!hole[q]) continue;
      let r = 0, g = 0, b = 0, all = 0, n = 0;
      for (let k = -SLOW; k <= SLOW; k += 1) {
        const other = q + k * step;
        if (other < 0 || other >= hole.length || (step === 1 && down(other) !== down(q))) continue;
        // Beside the hole nothing is missing.
        const weight = says[other]!;
        n += 1; all += weight;
        r += weight * missing[other * 3]!; g += weight * missing[other * 3 + 1]!; b += weight * missing[other * 3 + 2]!;
      }
      heard[q] = all / n;
      if (all > 0) { next[q * 3] = r / all; next[q * 3 + 1] = g / all; next[q * 3 + 2] = b / all; }
    }
    missing = next;
    says = heard;
  }
  for (let y = Math.max(0, y0); y <= y1; y += 1) {
    const v = Math.max(0, Math.min(h - 1.001, (y - y0 + 0.5) / f - 0.5)), j = Math.floor(v), fy = v - j;
    for (let x = Math.max(0, x0); x <= x1; x += 1) {
      const p = y * width + x;
      if (roles[p] !== FILL_HOLE) continue;
      const u = Math.max(0, Math.min(w - 1.001, (x - x0 + 0.5) / f - 0.5)), i = Math.floor(u), fx = u - i;
      const a = (j * w + i) * 3, b = a + 3, c = a + w * 3, d = c + 3;
      const wa = (1 - fx) * (1 - fy), wb = fx * (1 - fy), wc = (1 - fx) * fy, wd = fx * fy;
      const at = (k: number): number => missing[a + k]! * wa + missing[b + k]! * wb + missing[c + k]! * wc + missing[d + k]! * wd;
      const light = at(0), red = at(1), blue = at(2);
      data[p * 4] = data[p * 4]! + light + red;
      data[p * 4 + 1] = data[p * 4 + 1]! + light - red - blue;
      data[p * 4 + 2] = data[p * 4 + 2]! + light + blue;
    }
  }
}
