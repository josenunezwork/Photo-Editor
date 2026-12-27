/**
 * Where a result lies on the straight photo: found by laying one picture over the other, so it needs no word from the
 * app about what it did. Places are measured from the middle of a picture, in long edges of it.
 */
export interface Picture { readonly width: number; readonly height: number; readonly data: Uint8Array }
export type Place = readonly [number, number];
export type Way = (x: number, y: number) => Place;
interface Plane { readonly width: number; readonly height: number; readonly values: Float32Array }

function planeOf({ width, height, data }: Picture, edge: number): Plane {
  const scale = Math.min(1, edge / Math.max(width, height)), w = Math.max(2, Math.round(width * scale)), h = Math.max(2, Math.round(height * scale));
  const sums = new Float64Array(w * h), counts = new Float64Array(w * h);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = Math.min(h - 1, Math.floor(y * h / height)) * w + Math.min(w - 1, Math.floor(x * w / width)), i = (y * width + x) * 4;
    sums[at] += data[i]! * 0.3 + data[i + 1]! * 0.59 + data[i + 2]! * 0.11; counts[at] += 1;
  }
  const small = Float32Array.from(sums, (sum, i) => sum / counts[i]!);
  // Each place against its surroundings: a window that evens out the light does not move anything.
  const wide = Math.max(3, Math.round(edge / 12)), across = blur(small, w, h, wide), values = new Float32Array(w * h), spread = new Float32Array(w * h);
  for (let i = 0; i < values.length; i += 1) { values[i] = small[i]! - across[i]!; spread[i] = values[i]! ** 2; }
  const power = blur(spread, w, h, wide);
  for (let i = 0; i < values.length; i += 1) values[i] = values[i]! / Math.sqrt(power[i]! + 9);
  return { width: w, height: h, values: blur(values, w, h, 1) };
}

function blur(source: Float32Array, width: number, height: number, reach: number): Float32Array {
  const run = (from: Float32Array, w: number, h: number) => {
    const to = new Float32Array(from.length);
    for (let y = 0; y < h; y += 1) {
      let sum = 0, count = 0;
      for (let x = -reach; x < w; x += 1) {
        if (x + reach < w) { sum += from[y * w + x + reach]!; count += 1; }
        if (x - reach - 1 >= 0) { sum -= from[y * w + x - reach - 1]!; count -= 1; }
        if (x >= 0) to[x * h + y] = sum / count;
      }
    }
    return to;
  };
  return run(run(source, width, height), height, width);
}

/** Eight numbers of a perspective, then one for the bend of a lens. */
export type Fit = readonly number[];
export const wayOf = (fit: Fit): Way => (x0, y0) => {
  const bend = 1 + fit[8]! * (x0 * x0 + y0 * y0), x = x0 * bend, y = y0 * bend, w = fit[6]! * x + fit[7]! * y + 1;
  return [(fit[0]! * x + fit[1]! * y + fit[2]!) / w, (fit[3]! * x + fit[4]! * y + fit[5]!) / w];
};

function solve(a: Float64Array[], b: Float64Array): number[] | null {
  const n = b.length;
  for (let i = 0; i < n; i += 1) {
    let pivot = i;
    for (let r = i + 1; r < n; r += 1) if (Math.abs(a[r]![i]!) > Math.abs(a[pivot]![i]!)) pivot = r;
    if (Math.abs(a[pivot]![i]!) < 1e-12) return null;
    [a[i], a[pivot]] = [a[pivot]!, a[i]!]; [b[i], b[pivot]] = [b[pivot]!, b[i]!];
    for (let r = 0; r < n; r += 1) if (r !== i) {
      const share = a[r]![i]! / a[i]![i]!;
      for (let c = i; c < n; c += 1) a[r]![c]! -= share * a[i]![c]!;
      b[r]! -= share * b[i]!;
    }
  }
  return Array.from(b, (value, i) => value / a[i]![i]!);
}

/** The fit through some pairs of places, for a start. */
export function fitThrough(way: Way, shape: Place): Fit | null {
  const a = Array.from({ length: 8 }, () => new Float64Array(8)), b = new Float64Array(8);
  for (const sx of [-0.45, 0, 0.45]) for (const sy of [-0.45, 0, 0.45]) {
    const x = sx * shape[0], y = sy * shape[1], [u, v] = way(x, y);
    for (const [row, value] of [[[x, y, 1, 0, 0, 0, -u * x, -u * y], u], [[0, 0, 0, x, y, 1, -v * x, -v * y], v]] as const) {
      for (let i = 0; i < 8; i += 1) { for (let j = 0; j < 8; j += 1) a[i]![j]! += row[i]! * row[j]!; b[i]! += row[i]! * value; }
    }
  }
  const found = solve(a, b);
  return found && [...found, 0];
}

/** What may move: only place, turn and size; or a perspective too; or the bend of a lens as well. */
type Freedom = 'turn' | 'tip' | 'bend';
function improve(result: Plane, truth: Plane, start: Fit, rounds: number, freedom: Freedom): { readonly fit: Fit; readonly alike: number } {
  const longR = Math.max(result.width, result.height), longT = Math.max(truth.width, truth.height), size = freedom === 'bend' ? 9 : freedom === 'tip' ? 8 : 4;
  const read = (x: number, y: number): number => {
    const left = Math.floor(x), top = Math.floor(y), fx = x - left, fy = y - top, at = top * truth.width + left, v = truth.values;
    return (v[at]! * (1 - fx) + v[at + 1]! * fx) * (1 - fy) + (v[at + truth.width]! * (1 - fx) + v[at + truth.width + 1]! * fx) * fy;
  };
  const alikeOf = (fit: Fit, step: number, each?: (row: Float64Array, off: number) => void): number => {
    const way = wayOf(fit), row = new Float64Array(9), few = new Float64Array(4);
    let n = 0, all = 0, ab = 0, aa = 0, bb = 0;
    for (let py = 1; py < result.height - 1; py += step) for (let px = 1; px < result.width - 1; px += step) {
      const x = (px + 0.5 - result.width / 2) / longR, y = (py + 0.5 - result.height / 2) / longR, [u, v] = way(x, y);
      const tx = u * longT + truth.width / 2 - 0.5, ty = v * longT + truth.height / 2 - 0.5;
      all += 1;
      if (!(tx >= 1 && ty >= 1 && tx < truth.width - 2 && ty < truth.height - 2)) continue;
      const seen = result.values[py * result.width + px]!, value = read(tx, ty);
      n += 1; ab += seen * value; aa += seen * seen; bb += value * value;
      if (!each) continue;
      const gx = (read(tx + 0.5, ty) - read(tx - 0.5, ty)) * longT, gy = (read(tx, ty + 0.5) - read(tx, ty - 0.5)) * longT;
      const r2 = x * x + y * y, bend = 1 + fit[8]! * r2, X = x * bend, Y = y * bend, w = fit[6]! * X + fit[7]! * Y + 1, back = -(gx * u + gy * v) / w;
      row[0] = gx * X / w; row[1] = gx * Y / w; row[2] = gx / w; row[3] = gy * X / w; row[4] = gy * Y / w; row[5] = gy / w; row[6] = back * X; row[7] = back * Y;
      if (freedom === 'turn') { few[0] = row[0] + row[4]; few[1] = row[3] - row[1]; few[2] = row[2]; few[3] = row[5]; each(few, seen - value); continue; }
      if (freedom === 'bend') row[8] = r2 * (row[0] * fit[0]! + row[1] * fit[1]! + row[3] * fit[3]! + row[4] * fit[4]! + row[6] * fit[6]! + row[7] * fit[7]!) / bend;
      each(row, seen - value);
    }
    return n < all * 0.4 ? -1 : ab / Math.sqrt(aa * bb + 1e-9);
  };
  let best = { fit: start, alike: alikeOf(start, 1) }, damp = 1e-3;
  for (let round = 0; round < rounds; round += 1) {
    const a = Array.from({ length: size }, () => new Float64Array(size)), b = new Float64Array(size);
    alikeOf(best.fit, 1, (row, off) => {
      const weight = 1 / (1 + off * off);
      for (let i = 0; i < size; i += 1) { for (let j = 0; j < size; j += 1) a[i]![j]! += weight * row[i]! * row[j]!; b[i]! += weight * row[i]! * off; }
    });
    for (let i = 0; i < size; i += 1) a[i]![i]! *= 1 + damp;
    const step = solve(a, b);
    if (!step) break;
    const [size4 = 0, turn4 = 0, x4 = 0, y4 = 0] = step, moves = freedom === 'turn' ? [size4, -turn4, x4, turn4, size4, y4] : step;
    const fit = best.fit.map((value, i) => value + (moves[i] ?? 0)), alike = alikeOf(fit, 1);
    if (alike > best.alike) { const gained = alike - best.alike; best = { fit, alike }; damp /= 4; if (gained < 1e-6) break; } else { damp *= 8; if (damp > 1e4) break; }
  }
  return best;
}

/**
 * Lays the result over the straight photo from every start given, and keeps the closest. The plainest explanation wins: on
 * an even wall a perspective can be had for nothing, so it counts only where a turn explains the picture clearly worse.
 */
export function layOver(result: Picture, truth: Picture, starts: readonly Fit[]): { readonly fit: Fit; readonly alike: number } {
  const sizes = [96, 224, 640].map(edge => [planeOf(result, edge), planeOf(truth, edge)] as const);
  let best: { readonly fit: Fit; readonly alike: number } | null = null;
  for (const freedom of ['turn', 'tip', 'bend'] as const) {
    let found: { readonly fit: Fit; readonly alike: number }[] = [...(best ? [best.fit] : []), ...starts.filter(start => freedom !== 'turn' || isTurn(start))].map(fit => ({ fit, alike: -1 }));
    sizes.forEach(([small, other], i) => {
      // Most starts are far off, which one look tells.
      if (i === 0) found = found.map(({ fit }) => improve(small, other, fit, 0, freedom)).sort((a, b) => b.alike - a.alike).slice(0, 8);
      found = found.map(({ fit }) => improve(small, other, fit, 14, i === 0 && freedom === 'bend' ? 'tip' : freedom)).sort((a, b) => b.alike - a.alike).slice(0, 3 - i);
    });
    if (found[0] && (!best || 1 - found[0].alike < 0.7 * (1 - best.alike))) best = found[0];
    if (best && best.alike > 0.97) break;
  }
  return best!;
}
const isTurn = (fit: Fit): boolean => Math.abs(fit[0]! - fit[4]!) + Math.abs(fit[1]! + fit[3]!) + Math.abs(fit[6]!) + Math.abs(fit[7]!) + Math.abs(fit[8]!) < 1e-6;

export interface Stand {
  /** The most the upright and the level lines are off anywhere, in degrees, and the turn of the whole. */
  readonly upright: number; readonly level: number; readonly turn: number;
  /** Width against height, 1 is as it was; and how far a straight line bows, in shares of the long edge. */
  readonly shape: number; readonly bow: number;
}

/** How a picture of this shape stands on the straight photo, which itself leans by `own` degrees: both that and nothing pass for straight. */
export function standOf(fit: Fit, shape: Place, own: number): Stand {
  const way = wayOf(fit), small = 1e-3, degrees = 180 / Math.PI;
  const off = (angle: number) => (angle >= Math.min(0, -own) && angle <= Math.max(0, -own) ? 0 : Math.min(Math.abs(angle), Math.abs(angle + own)));
  let upright = 0, level = 0, turn = 0, wide = 0, n = 0;
  for (const sx of [-0.42, 0, 0.42]) for (const sy of [-0.42, 0, 0.42]) {
    const x = sx * shape[0], y = sy * shape[1], a = way(x - small, y), b = way(x + small, y), c = way(x, y - small), d = way(x, y + small);
    // The lines of the photo as the result shows them: the way back turns each direction the other way.
    const jx = [(b[0] - a[0]), (b[1] - a[1])] as const, jy = [(d[0] - c[0]), (d[1] - c[1])] as const;
    const down = Math.atan2(jy[0], jx[0]) * degrees, across = Math.atan2(-jx[1], jy[1]) * degrees;
    upright = Math.max(upright, off(down)); level = Math.max(level, off(across));
    turn += (down + across) / 2; wide += Math.log(Math.hypot(jy[1], jx[1]) / Math.hypot(jy[0], jx[0])); n += 1;
  }
  const bent = Math.max(...[[-0.42, 0], [0.42, 0], [0, -0.42], [0, 0.42]].map(([sx, sy]) => {
    const at = (t: number) => (sx ? way(sx * shape[0], t * shape[1]) : way(t * shape[0], sy! * shape[1])), a = at(-0.42), b = at(0.42), m = at(0);
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return Math.abs((m[0] - a[0]) * (b[1] - a[1]) - (m[1] - a[1]) * (b[0] - a[0])) / length;
  }));
  return { upright, level, turn: turn / n, shape: Math.exp(wide / n), bow: bent };
}
