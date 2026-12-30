/**
 * Makes the walls, doors and shelves of a photo stand plumb. They lean because the camera was tipped or turned: each by another
 * angle, all toward one point, so no turn of the whole photo mends it. The lines are found in the photo itself, and unless most
 * of them agree nothing is done.
 */
import { blank, scaled, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';

/** Lines are looked for on a copy this large; the steps of light and the distances in pixels below were set on that size. */
const EDGE = 640, LEAST_EDGE = 64;
/** So many pixels of the copy more on each side of a named place, or an edge right on its border would not count. */
const MARGIN = 8;
/** Steeper than this (20 degrees) nothing leans by accident; and the steps in which slopes are tried. */
const MOST_SLOPE = 0.36, SLOPE_STEP = 0.004;
/** All lines that count must agree this well, and stand this well afterwards: half a degree. */
const AGREE = Math.tan(0.5 * Math.PI / 180);
/** In degrees: leaning less than the first it is upright already; and so much must be gained. */
const LEAST_LEAN = 0.25, LEAST_GAIN = 0.05;
/** Over the height of the photo things may narrow by so much: past that the far end nears the horizon. */
const MOST_NARROWS = 0.65;
/** So much of each side must be left after the crop, or the photo was meant to look that way. */
const LEAST_LEFT = 0.65;
/** The longest side of a picture in the kit. */
const MOST_EDGE = 30_000;

/** x = at + slope * y, counted from the middle. */
interface Line { readonly at: number; readonly slope: number; readonly support: number }
export interface Lean {
  /** A line that crosses the middle row `x` pixels of the photo right of its middle has the slope `roll + narrows * x`. */
  readonly roll: number;
  readonly narrows: number;
  /** How many lines say so, and how far the worst of them leans. */
  readonly lines: number;
  readonly degrees: number;
}

function grayOf({ data, height, width }: Pixels): Float32Array {
  return Float32Array.from({ length: width * height }, (_, p) => 255 + (0.2126 * data[p * 4]! + 0.7152 * data[p * 4 + 1]! + 0.0722 * data[p * 4 + 2]! - 255) * data[p * 4 + 3]! / 255);
}

/** The long straight edges that are nearly upright, the strongest first; with `isLevel` those that are nearly level. */
function linesIn(gray: Float32Array, size: Size, isLevel: boolean): Line[] {
  const width = isLevel ? size.height : size.width, height = isLevel ? size.width : size.height, side = isLevel ? size.width : 1, down = isLevel ? 1 : size.width, edges: number[] = [];
  for (let y = 2; y < height - 2; y += 1) for (let x = 2; x < width - 2; x += 1) {
    const p = x * side + y * down, strength = Math.abs(gray[p + side]! - gray[p - side]!);
    if (strength < 12 || Math.abs(gray[p + down]! - gray[p - down]!) > 0.65 * strength) continue;
    if (strength < Math.abs(gray[p + 2 * side]! - gray[p]!) || strength <= Math.abs(gray[p]! - gray[p - 2 * side]!)) continue;
    // Past 64 a step counts no more, or one black frame would outvote all else.
    edges.push(x + 0.5 - width / 2, y + 0.5 - height / 2, Math.min(strength, 64));
  }
  const bins = width + 2 * Math.ceil(height * MOST_SLOPE) + 4, middle = Math.floor(bins / 2), votes = new Float32Array(bins), peaks: Line[] = [], steps = Math.round(MOST_SLOPE / SLOPE_STEP);
  for (let step = -steps; step <= steps; step += 1) {
    const slope = step * SLOPE_STEP;
    votes.fill(0);
    for (let n = 0; n < edges.length; n += 3) votes[Math.round(edges[n]! - slope * edges[n + 1]!) + middle]! += edges[n + 2]!;
    for (let n = 1; n < bins - 1; n += 1) if (votes[n]! >= height * 2 && votes[n]! >= votes[n - 1]! && votes[n]! > votes[n + 1]!) peaks.push({ at: n - middle, slope, support: votes[n]! });
  }
  peaks.sort((one, other) => other.support - one.support);
  const lines: Line[] = [], tried: Line[] = [], rows = new Uint8Array(height);
  for (const peak of peaks) {
    if (tried.length >= 96 || lines.length >= 32) break;
    if (tried.some((one) => Math.abs(one.at - peak.at) < 3 && Math.abs(one.slope - peak.slope) * height < 5)) continue;
    tried.push(peak);
    rows.fill(0);
    let count = 0, sx = 0, sy = 0, sxy = 0, syy = 0, strength = 0;
    for (let n = 0; n < edges.length; n += 3) {
      const x = edges[n]!, y = edges[n + 1]!;
      if (Math.abs(x - peak.at - peak.slope * y) > 1.35) continue;
      rows[Math.floor(y + height / 2)] = 1;
      count += 1; sx += x; sy += y; sxy += x * y; syy += y * y; strength += edges[n + 2]!;
    }
    const covered = rows.reduce((sum, one) => sum + one, 0);
    // A fifth of the height, and nearly half of its own length: lettering and leaves line up by chance, but with gaps.
    if (covered < height * 0.2 || covered < (rows.lastIndexOf(1) - rows.indexOf(1) + 1) * 0.48) continue;
    const slope = (sxy - sx * sy / count) / (syy - sy * sy / count), at = (sx - slope * sy) / count;
    if (Math.abs(slope - peak.slope) * height > 5 || Math.abs(at - peak.at) > 2 || lines.some((one) => Math.abs(one.at - at) < Math.max(5, width * 0.014))) continue;
    lines.push({ at, slope, support: covered ** 2 / height * Math.sqrt(strength / count) });
  }
  return lines;
}

/** The one point most lines run to, as `roll` and `narrows`; at least three lines and half of all support must agree. */
function agreed(lines: readonly Line[], width: number, height: number): { readonly roll: number; readonly narrows: number; readonly those: readonly Line[] } | null {
  let those: readonly Line[] = [], most = 0;
  const narrowing = (one: Line, other: Line): number => (one.slope - other.slope) / (one.at - other.at), supportOf = (some: readonly Line[]): number => some.reduce((sum, { support }) => sum + support, 0);
  lines.forEach((one, n) => {
    for (const other of lines.slice(n + 1)) {
      if (Math.abs(one.at - other.at) < width * 0.18) continue;
      const narrows = narrowing(one, other), roll = one.slope - narrows * one.at;
      if (Math.abs(narrows * height) > MOST_NARROWS) continue;
      const some = lines.filter(({ at, slope }) => Math.abs(slope - roll - narrows * at) <= AGREE), support = supportOf(some);
      if (support > most) { most = support; those = some; }
    }
  });
  if (those.length < 3 || most < supportOf(lines) * 0.5) return null;
  // The smallest worst error, not the smallest mean: one door left leaning is what a person sees. It lies where two lines say the same.
  let least = Infinity, narrows = 0, roll = 0;
  those.forEach((one, n) => {
    for (const other of those.slice(n + 1)) {
      const by = narrowing(one, other);
      if (!Number.isFinite(by) || Math.abs(by * height) > MOST_NARROWS) continue;
      const off = those.map(({ at, slope }) => slope - by * at), low = Math.min(...off), high = Math.max(...off);
      if (high - low < least) { least = high - low; narrows = by; roll = (low + high) / 2; }
    }
  });
  return Number.isFinite(least) && Math.abs(roll) <= MOST_SLOPE ? { roll, narrows, those } : null;
}

/** How the upright lines of a photo lean; with `at` only those in that place are asked. `upright`: they stand already. Null: too few lines, or they do not agree. */
export function leanOf(photo: Pixels, at?: Box): Lean | 'upright' | null {
  const small = scaled(photo, EDGE), { height, width } = small, kx = width / photo.width, ky = height / photo.height;
  const box = within(at ? { left: at.left * kx - MARGIN, top: at.top * ky - MARGIN, right: at.right * kx + MARGIN, bottom: at.bottom * ky + MARGIN } : { left: 0, top: 0, right: width, bottom: height }, small), wide = box.right - box.left, high = box.bottom - box.top;
  if (Math.min(wide, high) < LEAST_EDGE) return null;
  const gray = grayOf(small), part = new Float32Array(wide * high), x = box.left + (wide - width) / 2, y = box.top + (high - height) / 2;
  for (let row = 0; row < high; row += 1) part.set(gray.subarray((box.top + row) * width + box.left, (box.top + row) * width + box.right), row * wide);
  const found = agreed(linesIn(part, { width: wide, height: high }, false).map((one) => ({ ...one, at: one.at + x - one.slope * y })), wide, height);
  if (!found) return null;
  const { narrows, roll, those } = found, worst = (of: (one: Line) => number): number => Math.max(...those.map((one) => Math.abs(Math.atan(of(one))))) * 180 / Math.PI;
  const degrees = worst(({ slope }) => slope), after = worst((one) => (one.slope - roll - narrows * one.at) / (1 + roll * one.slope - narrows * roll * one.at));
  if (degrees < LEAST_LEAN) return 'upright';
  // Lines that all lean alike may be a slanted thing in a straight photo: then something level must be there, too.
  if (degrees - after < LEAST_GAIN || after > 0.5 || (Math.abs(narrows * width) < AGREE && linesIn(gray, small, true).length < 2)) return null;
  return { roll: roll * ky / kx, narrows: narrows * ky, lines: those.length, degrees };
}

/** The slope of a cubic (Catmull-Rom) through four pixels: soft edges stay as sharp as they were. */
function weigh(into: Float64Array, t: number): void {
  into[0] = ((-0.5 * t + 1) * t - 0.5) * t; into[1] = (1.5 * t - 2.5) * t * t + 1; into[2] = ((-1.5 * t + 2) * t + 0.5) * t; into[3] = (0.5 * t - 0.5) * t * t;
}

/** The photo with those lines plumb: the largest part of its own shape without a blank corner, or with `isWhole` all of it, clear where nothing was. Null when too little would be left. */
export function upright(photo: Pixels, { narrows, roll }: Pick<Lean, 'narrows' | 'roll'>, isWhole = false): Pixels | null {
  const { data, height, width } = photo, turned = 1 + roll * roll, corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
  // From the new picture back to the photo, both counted from the middle: the inverse of x' = (x - roll y) / w, y' = (roll x + y) / w with w = 1 + narrows y.
  const isInside = (share: number): boolean => corners.every(([sx, sy]) => {
    const u = sx * width * share / 2, q = sy * height * share / 2 - roll * u, d = turned - narrows * q, y = q / d;
    return d > 0 && Math.abs(u * turned / d + roll * y) <= width / 2 - 0.5 && Math.abs(y) <= height / 2 - 0.5;
  });
  let low = 0, high = 1;
  for (let n = 0; n < 28; n += 1) { const middle = (low + high) / 2; if (isInside(middle)) low = middle; else high = middle; }
  if (low < LEAST_LEFT) return null;
  let wide = Math.floor(width * low), tall = Math.floor(height * low), left = -wide / 2, top = -tall / 2;
  if (isWhole) {
    const at = corners.map(([sx, sy]) => { const x = sx * width / 2, y = sy * height / 2, w = 1 + narrows * y; return { x: (x - roll * y) / w, y: (roll * x + y) / w }; }), xs = at.map(({ x }) => x), ys = at.map(({ y }) => y);
    left = Math.floor(Math.min(...xs)); top = Math.floor(Math.min(...ys)); wide = Math.ceil(Math.max(...xs)) - left; tall = Math.ceil(Math.max(...ys)) - top;
  }
  if (Math.max(wide, tall) > MOST_EDGE) return null;
  const out = blank(wide, tall), wx = new Float64Array(4), wy = new Float64Array(4);
  for (let row = 0, to = 0; row < tall; row += 1) for (let column = 0; column < wide; column += 1, to += 4) {
    const u = left + column + 0.5, q = top + row + 0.5 - roll * u, d = turned - narrows * q;
    if (d <= 0) continue;
    const y = q / d + height / 2, x = (u * turned + roll * q) / d + width / 2, cover = Math.min(1, Math.min(x, y, width - x, height - y) + 0.5);
    if (cover <= 0) continue;
    const x0 = Math.floor(x - 0.5), y0 = Math.floor(y - 0.5);
    weigh(wx, x - 0.5 - x0); weigh(wy, y - 0.5 - y0);
    let r = 0, g = 0, b = 0, a = 0;
    for (let j = 0; j < 4; j += 1) {
      const line = Math.min(height - 1, Math.max(0, y0 + j - 1)) * width;
      for (let i = 0; i < 4; i += 1) {
        const at = (line + Math.min(width - 1, Math.max(0, x0 + i - 1))) * 4, much = wy[j]! * wx[i]! * data[at + 3]!;
        r += data[at]! * much; g += data[at + 1]! * much; b += data[at + 2]! * much; a += much;
      }
    }
    if (a <= 0) continue;
    out.data[to] = r / a; out.data[to + 1] = g / a; out.data[to + 2] = b / a; out.data[to + 3] = a * cover;
  }
  return out;
}
