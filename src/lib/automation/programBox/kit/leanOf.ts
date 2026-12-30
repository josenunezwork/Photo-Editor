/** Which way print runs, told by the print itself: along its lines the ink falls into rows, and along its strokes into columns. */

/** How sharply points fall into rows when looked at along one direction. */
function rows(points: readonly (readonly [number, number])[], x: number, y: number, reach: number, fine: number): number {
  const BINS = Math.max(24, Math.round(2 * reach / fine)), bins = new Float32Array(BINS + 2);
  for (const [px, py] of points) { const at = (px * x + py * y + reach) / (2 * reach) * BINS, low = Math.floor(at); if (low >= 0 && low < BINS) { bins[low]! += 1 - at + low; bins[low + 1]! += at - low; } }
  let sum = 0;
  for (let n = 1; n < bins.length; n += 1) sum += (bins[n]! - bins[n - 1]!) ** 2;
  return sum;
}
function best(from: number, to: number, step: number, score: (degrees: number) => number): { readonly at: number; readonly score: number } {
  let found = { at: 0, score: -1 };
  for (let at = from; at <= to + 1e-6; at += step) { const now = score(at); if (now > found.score) found = { at, score: now }; }
  return found;
}
const RAD = Math.PI / 180;

/** Degrees clockwise of the lines, and by how much the strokes lean to the right of upright on them; zeros where the print does not tell. `points`: where ink lies, counted from the middle of the place, none farther than `reach`. */
export function leanOf(points: readonly (readonly [number, number])[], reach: number, tall: number): { readonly turn: number; readonly slant: number } {
  if (points.length < 60) return { turn: 0, slant: 0 };
  const across = (degrees: number): number => rows(points, -Math.sin(degrees * RAD), Math.cos(degrees * RAD), reach, tall / 9), level = across(0), rough = best(-70, 70, 1, across), usual = [-70, -50, -30, -10, 10, 30, 50, 70].map(across).sort((a, b) => a - b)[4]!;
  const fine = best(rough.at - 1, rough.at + 1, 0.2, across), turn = fine.score > usual * 2.2 && fine.score > level * 1.02 ? fine.at : 0;
  const cos = Math.cos(turn * RAD), sin = Math.sin(turn * RAD), line = points.map(([x, y]) => [x * cos + y * sin, y * cos - x * sin] as const).filter(([, v]) => Math.abs(v) < tall * 0.9);
  const down = (degrees: number): number => rows(line, 1, Math.tan(degrees * RAD), reach, tall / 12), lean = best(-28, 28, 1, down);
  return { turn, slant: line.length > 60 && lean.score > down(0) * 1.12 ? lean.at : 0 };
}

/** Degrees by which one line of letters still falls to the right, told by their tops and their feet: only when both say the same. */
export function slopeOf(letters: readonly { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }[]): number {
  const tallest = Math.max(...letters.map(({ bottom, top }) => bottom - top)), all = letters.filter(({ bottom, top }) => bottom - top > tallest * 0.5);
  if (all.length < 3) return 0;
  const slope = (at: (one: (typeof all)[number]) => number): number => {
    const found = all.flatMap((one, n) => all.slice(n + 1).flatMap((other) => { const run = (other.left + other.right - one.left - one.right) / 2; return Math.abs(run) > tallest * 0.5 ? [Math.atan2(at(other) - at(one), run) / RAD] : []; })).map((turn) => (turn > 90 ? turn - 180 : turn < -90 ? turn + 180 : turn)).sort((a, b) => a - b);
    return found.length ? found[found.length >> 1]! : NaN;
  };
  const tops = slope(({ top }) => top), feet = slope(({ bottom }) => bottom);
  return Math.abs(tops - feet) < 2.5 && Math.abs(tops + feet) < 24 ? (tops + feet) / 2 : 0;
}

/** y = a + b · x + c · x² nearest to the points. */
function curve(points: readonly (readonly [number, number])[]): readonly [number, number, number] {
  const sum = (power: number, isY = false): number => points.reduce((all, [x, y]) => all + x ** power * (isY ? y : 1), 0), [n, x, xx, xxx, xxxx] = [0, 1, 2, 3, 4].map((power) => sum(power)) as [number, number, number, number, number], [y, xy, xxy] = [0, 1, 2].map((power) => sum(power, true)) as [number, number, number];
  const three = (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number): number => a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g), all = three(n, x, xx, x, xx, xxx, xx, xxx, xxxx) || 1;
  return [three(y, x, xx, xy, xx, xxx, xxy, xxx, xxxx) / all, three(n, y, xx, x, xy, xxx, xx, xxy, xxxx) / all, three(n, x, y, x, xx, xy, xx, xxx, xxy) / all];
}
/** How one line of letters bends, as on a jar: y = bend · x², x from `middle`, and the degrees it falls there; null where its feet, and its tops if they are all capitals, do not show it plainly. */
export function bendOf(letters: readonly { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }[], middle: number, isUpper: boolean): { readonly turn: number; readonly bend: number } | null {
  const tallest = Math.max(...letters.map(({ bottom, top }) => bottom - top)), all = letters.filter(({ bottom, top }) => bottom - top > tallest * 0.5);
  if (all.length < 5) return null;
  const line = (at: (one: (typeof all)[number]) => number): readonly number[] | null => {
    let kept = all.map((one) => [(one.left + one.right) / 2 - middle, at(one)] as const), found: readonly number[] = [];
    for (let round = 0; round < 4; round += 1) {
      const far = Math.max(1, ...kept.map(([x]) => Math.abs(x)));
      const [a, b, c] = curve(kept.map(([x, y]) => [x / far, y]));
      found = [a, b / far, c / far ** 2];
      const offs = kept.map(([x, y]) => Math.abs(y - a - found[1]! * x - found[2]! * x * x)), worst = Math.max(...offs);
      if (worst < Math.max(1.6, tallest * 0.08)) return found;
      // The tail of a g or a comma is not on the line.
      if (kept.length < 5 || kept.length <= all.length * 0.6) return null;
      kept = kept.filter((_, n) => offs[n]! < worst);
    }
    return null;
  };
  const feet = line(({ bottom }) => bottom), tops = isUpper ? line(({ top }) => top) : feet;
  if (!feet || !tops) return null;
  const half = (Math.max(...all.map(({ right }) => right)) - Math.min(...all.map(({ left }) => left))) / 2, bend = (feet[2]! + tops[2]!) / 2;
  if (Math.abs(bend) * half * half < tallest * 0.04 || Math.abs(feet[2]! - tops[2]!) > Math.abs(bend)) return null;
  return { bend, turn: Math.atan((feet[1]! + tops[1]!) / 2) / RAD };
}
