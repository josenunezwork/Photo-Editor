/** Colors by a rule of the program's own, `(x, y) => color`: a ground that runs from one color into another, a thing dyed so. */
import { blankPicture, colorText, readColor, type Picture } from './pictures';

type Rgb = readonly [number, number, number];
export type ColorRule = (x: number, y: number) => string | readonly number[];

const isRgb = (value: unknown): value is Rgb => Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every((one) => Number.isFinite(one));
/** Between two colors: 0 is the first, 1 the second. */
export function mix(one: string | readonly number[], other: string | readonly number[], share: number): number[] {
  const from = typeof one === 'string' ? readColor(one) : one, to = typeof other === 'string' ? readColor(other) : other, by = Math.min(1, Math.max(0, share));
  return [0, 1, 2].map((c) => from[c]! + (to[c]! - from[c]!) * by);
}
/** Reads what a rule gives; the same words are read once. */
function reader(rule: ColorRule, called: string): (x: number, y: number) => Rgb {
  const known = new Map<string, Rgb>();
  return (x, y) => {
    const given: unknown = rule(x, y);
    if (isRgb(given)) return given;
    if (typeof given !== 'string') throw new Error(`${called}((x, y) => color): it gave ${String(given)} at ${x.toFixed(2)}, ${y.toFixed(2)}. It gives '#rrggbb' or [r, g, b], and x and y go from 0 to 1.`);
    const now = known.get(given) ?? readColor(given);
    known.set(given, now);
    return now;
  };
}
/** An even picture of the rule's colors. A little unevenness, less than one step, keeps a long run of them from showing as stripes. */
export function drawnBy(width: number, height: number, rule: ColorRule): Picture {
  const out = blankPicture(width, height), at = reader(rule, 'ground');
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 4) {
    const color = at((x + 0.5) / width, (y + 0.5) / height), odd = ((x * 7 + y * 13 + (x ^ y) * 5) % 16) / 16;
    for (let c = 0; c < 3; c += 1) out.data[p + c] = Math.floor(color[c]! + odd);
    out.data[p + 3] = 255;
  }
  return out;
}

const apart = (one: readonly number[], other: readonly number[]): number => Math.hypot(one[0]! - other[0]!, one[1]! - other[1]!, one[2]! - other[2]!);
/** Colors looked at across the thing, the most that are worked out, and how near one of them is near enough. */
const GRID = 32, MOST = 7, NEAR = 24;
/**
 * The thing in the colors of a rule, its light and folds as `recolor` keeps them for one color: it is colored in the few colors that stand
 * for all, and each pixel lies between the two nearest.
 */
export function coloredBy(photo: Picture, box: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }, rule: ColorRule, inColor: (color: string) => Picture): Picture {
  const at = reader(rule, 'color'), wide = Math.max(1, box.right - box.left), high = Math.max(1, box.bottom - box.top), all: Rgb[] = [];
  for (let y = 0; y < GRID; y += 1) for (let x = 0; x < GRID; x += 1) all.push(at((x + 0.5) / GRID, (y + 0.5) / GRID));
  const mean = [0, 1, 2].map((c) => all.reduce((sum, one) => sum + one[c]!, 0) / all.length), far = (from: (one: Rgb) => number): Rgb => all.reduce((most, one) => (from(one) > from(most) ? one : most));
  const some: Rgb[] = [far((one) => apart(one, mean))];
  while (some.length < MOST) { const next = far((one) => Math.min(...some.map((other) => apart(one, other)))); if (Math.min(...some.map((other) => apart(next, other))) < NEAR) break; some.push(next); }
  const made = some.map((color) => inColor(colorText(color))), data = new Uint8ClampedArray(made[0]!.data);
  if (some.length === 1) return made[0]!;
  for (let y = Math.max(0, box.top); y < Math.min(photo.height, box.bottom); y += 1) for (let x = Math.max(0, box.left); x < Math.min(photo.width, box.right); x += 1) {
    const p = (y * photo.width + x) * 4, color = at((x + 0.5 - box.left) / wide, (y + 0.5 - box.top) / high);
    let one = 0, other = 0, near = Infinity, next = Infinity;
    for (let n = 0; n < some.length; n += 1) { const off = apart(color, some[n]!); if (off < near) { other = one; next = near; one = n; near = off; } else if (off < next) { other = n; next = off; } }
    // Along the way from the one to the other, not by how far off both are: so it runs evenly.
    const a = some[one]!, b = some[other]!, long = apart(a, b) ** 2, share = long ? Math.min(1, Math.max(0, ((color[0] - a[0]) * (b[0] - a[0]) + (color[1] - a[1]) * (b[1] - a[1]) + (color[2] - a[2]) * (b[2] - a[2])) / long)) : 0;
    for (let c = 0; c < 4; c += 1) data[p + c] = made[one]!.data[p + c]! * (1 - share) + made[other]!.data[p + c]! * share;
  }
  return { ...made[0]!, data };
}
