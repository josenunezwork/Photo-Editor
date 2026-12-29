/**
 * Where a drawn picture lies over the photo it was made from. An image model gives back nearly the same framing: a few
 * pixels off, a hair larger, and here and there drawn a little beside its place. First one stretch and shift for all
 * (blocks of lines looked for near their place, the most that agree decide), then a slow field for the rest.
 */
import { linesOf, lightOf, type Plane, type Planes } from './plane';

/** Where each place of the photo lies in the drawing: both in pixels of the size they were compared at. */
export interface Lie {
  readonly at: (x: number, y: number) => readonly [number, number];
  /** Of the blocks with lines in them, the share that lies where the others say. */
  readonly agree: number;
  /** The most it was off anywhere, in shares of the long edge. */
  readonly off: number;
}
interface Found { readonly x: number; readonly y: number; readonly dx: number; readonly dy: number; readonly fits: number }
type Flat = readonly [number, number, number, number, number, number];

const HERE: Flat = [1, 0, 0, 0, 1, 0];
/** Weaker than this a block is bare ground and lies anywhere. */
const LINES = 1.6;
const FITS = 0.6;

/** Blocks of `was` looked for in `now` around where `near` says, `reach` pixels to every side. */
function blocks(was: Plane, now: Plane, near: Flat, side: number, step: number, reach: number): { found: Found[]; lined: number } {
  const { height, width } = was, a4 = was.of, b4 = now.of, found: Found[] = [];
  let lined = 0;
  for (let top = 0; top + side <= height; top += step) for (let left = 0; left + side <= width; left += step) {
    let sum = 0, square = 0;
    const n = side * side;
    for (let y = top; y < top + side; y += 1) for (let x = left; x < left + side; x += 1) { const v = was.of[y * width + x]!; sum += v; square += v * v; }
    const own = square - sum * sum / n;
    if (Math.sqrt(own / n) < LINES) continue;
    lined += 1;
    const cx = left + side / 2, cy = top + side / 2, gx = Math.round(near[0] * cx + near[1] * cy + near[2] - cx), gy = Math.round(near[3] * cx + near[4] * cy + near[5] - cy), many = 2 * reach + 1, fit = new Float32Array(many * many).fill(-1);
    // Every third pixel of every third row finds the place; the places around it are then compared whole.
    const fitAt = (u: number, v: number, by: number): number => {
      const l = left + gx + u, t = top + gy + v;
      if (l < 0 || t < 0 || l + side > width || t + side > height) return -1;
      let m = 0, sa = 0, aa = 0, sb = 0, bb = 0, ab = 0;
      for (let y = 0; y < side; y += by) { const a = (top + y) * width + left, b = (t + y) * width + l; for (let x = 0; x < side; x += by) { const p = a4[a + x]!, q = b4[b + x]!; m += 1; sa += p; aa += p * p; sb += q; bb += q * q; ab += p * q; } }
      const spread = (aa - sa * sa / m) * (bb - sb * sb / m);
      return spread > 0 ? (ab - sa * sb / m) / Math.sqrt(spread) : -1;
    };
    for (let v = -reach; v <= reach; v += 1) for (let u = -reach; u <= reach; u += 1) fit[(v + reach) * many + u + reach] = fitAt(u, v, 3);
    let rough = 0;
    for (let k = 1; k < fit.length; k += 1) if (fit[k]! > fit[rough]!) rough = k;
    const ru = rough % many, rv = (rough - ru) / many;
    fit.fill(-1);
    for (let v = Math.max(0, rv - 2); v <= Math.min(many - 1, rv + 2); v += 1) for (let u = Math.max(0, ru - 2); u <= Math.min(many - 1, ru + 2); u += 1) fit[v * many + u] = fitAt(u - reach, v - reach, 1);
    let best = 0;
    for (let k = 1; k < fit.length; k += 1) if (fit[k]! > fit[best]!) best = k;
    if (fit[best]! < FITS) continue;
    const u = best % many, v = (best - u) / many;
    // At the end of the reach the true place may lie beyond it.
    if (u === 0 || v === 0 || u === many - 1 || v === many - 1) continue;
    const peak = (a: number, b: number, c: number): number => { const bend = a - 2 * b + c; return bend < 0 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * bend))) : 0; };
    found.push({ x: cx, y: cy, dx: gx + u - reach + peak(fit[best - 1]!, fit[best]!, fit[best + 1]!), dy: gy + v - reach + peak(fit[best - many]!, fit[best]!, fit[best + many]!), fits: fit[best]! });
  }
  return { found, lined };
}

/** The stretch and shift that most of them agree on within `within` pixels; a turn is not among what a model does by itself. */
function agreed(found: readonly Found[], within: number): { flat: Flat; those: Found[] } {
  if (found.length < 4) return { flat: HERE, those: [...found] };
  const span = 40, fitOf = (some: readonly Found[]): Flat => {
    // Across and down each on its own: place = scale * place + shift.
    const line = (at: (one: Found) => number, to: (one: Found) => number): readonly [number, number] => { let n = 0, sx = 0, sy = 0, xx = 0, xy = 0; for (const one of some) { const x = at(one), y = to(one), w = one.fits; n += w; sx += x * w; sy += y * w; xx += x * x * w; xy += x * y * w; } const spread = n * xx - sx * sx, k = spread > n * n * span ? Math.min(0.12, Math.max(-0.12, (n * xy - sx * sy) / spread)) : 0; return [1 + k, (sy - k * sx) / n]; };
    const [a, c] = line(({ x }) => x, ({ dx }) => dx), [e, f] = line(({ y }) => y, ({ dy }) => dy);
    return [a, 0, c, 0, e, f];
  }, fitting = (flat: Flat, by: number): Found[] => found.filter(({ dx, dy, x, y }) => Math.hypot(flat[0] * x + flat[2] - x - dx, flat[4] * y + flat[5] - y - dy) <= by);
  let best: Found[] = [], seed = 7;
  const any = (): Found => { seed = (seed * 1103515245 + 12345) % 2147483648; return found[seed % found.length]!; };
  for (let n = 0; n < 300; n += 1) { const those = fitting(fitOf([any(), any(), any()]), within); if (those.length > best.length) best = those; }
  let flat = fitOf(best);
  for (let n = 0; n < 4; n += 1) { const those = fitting(flat, within); if (those.length < 3) break; best = those; flat = fitOf(those); }
  return { flat, those: best };
}

/** `coarse`: both at about 300 pixels, `fine`: at the size all else is compared at. */
export function lieOf(coarse: readonly [Planes, Planes], fine: readonly [Planes, Planes]): Lie {
  const [w0, n0] = coarse.map((of) => linesOf(lightOf(of), 6)) as [Plane, Plane], [was, now] = fine.map((of) => linesOf(lightOf(of), 10)) as [Plane, Plane], up = was.width / w0.width, down = was.height / w0.height;
  const first = agreed(blocks(w0, n0, HERE, 40, 20, Math.round(Math.max(w0.width, w0.height) * 0.05)).found, 2).flat, near: Flat = [first[0], 0, first[2] * up, 0, first[4], first[5] * down];
  const side = Math.max(32, Math.round(Math.max(was.width, was.height) / 26)), { found, lined } = blocks(was, now, near, side, Math.round(side * 0.8), Math.max(6, Math.round(up * 1.6))), { flat, those } = agreed(found, 4);
  // What is left over changes slowly over the picture. One block that says another thing than those around it is a thing that was moved.
  const rest = those.map(({ dx, dy, fits, x, y }) => ({ x, y, fits, u: x + dx - flat[0] * x - flat[2], v: y + dy - flat[4] * y - flat[5] })), reach = side * 1.6;
  const calm = rest.filter((one) => { const around = rest.filter((other) => other !== one && Math.hypot(other.x - one.x, other.y - one.y) < reach * 1.5); if (around.length < 2) return false; const mid = (of: (r: typeof one) => number): number => { const all = around.map(of).sort((a, b) => a - b); return all[all.length >> 1]!; }; return Math.hypot(one.u - mid((r) => r.u), one.v - mid((r) => r.v)) < 1.2; });
  const cell = Math.max(8, side >> 1), cols = Math.ceil(was.width / cell) + 1, rows = Math.ceil(was.height / cell) + 1, us = new Float32Array(cols * rows), vs = new Float32Array(cols * rows);
  let most = 0;
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
    let n = 0.6, u = 0, v = 0;
    for (const one of calm) { const d = ((one.x - c * cell) ** 2 + (one.y - r * cell) ** 2) / (reach * reach); if (d < 6) { const w = Math.exp(-d) * one.fits; n += w; u += one.u * w; v += one.v * w; } }
    us[r * cols + c] = u / n; vs[r * cols + c] = v / n;
  }
  const at = (x: number, y: number): readonly [number, number] => { const g = Math.min(cols - 1.001, Math.max(0, x / cell)), h = Math.min(rows - 1.001, Math.max(0, y / cell)), c = Math.floor(g), r = Math.floor(h), fx = g - c, fy = h - r, p = r * cols + c, mix = (of: Float32Array): number => (of[p]! * (1 - fx) + of[p + 1]! * fx) * (1 - fy) + (of[p + cols]! * (1 - fx) + of[p + cols + 1]! * fx) * fy; return [flat[0] * x + flat[2] + mix(us), flat[4] * y + flat[5] + mix(vs)]; };
  for (const [x, y] of [[0, 0], [was.width, 0], [0, was.height], [was.width, was.height]] as const) { const [u, v] = at(x, y); most = Math.max(most, Math.hypot(u - x, v - y)); }
  return { at, agree: lined ? those.length / lined : 0, off: most / Math.max(was.width, was.height) };
}
