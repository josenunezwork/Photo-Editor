/** Signs that go with a picture until it is saved. Most of all that a thing that was set down does not stand: it leans as it was held, or it hangs in front of a wall. For whoever wrote the program; nothing is refused. */
import { standingSays, standsAt } from './contact';
import type { Picture } from './pictures';
import type { PlacedLayer } from './whole';

/** Only a base that is one smooth line tells an angle: a bag, a boot or a pair of legs does not. Its slope is read over this much of its width, and may lie so far off an even bend. */
const OVER = 0.08, OFF = 0.045;
/** So much of it is smooth, and from so many degrees on it leans. Where a finger hid a piece less is smooth, and it must lean more. */
const LEANS = [[0.8, 4], [0.65, 6]] as const;
/** The lowest part of a thing, of its height, and how much of its width counts: the ends of a round base turn up. */
const LOW = 0.25, MIDDLE = 0.7;

/** How many degrees the base of a thing falls to the right where one sees that it leans, else 0. */
export function leanOf(thing: Picture): number { const { by, smooth } = baseOf(thing); return LEANS.some(([share, from]) => smooth >= share && Math.abs(by) >= from) ? by : 0; }
/** Its slope in the middle, and how much of it is one even line. */
export function baseOf({ data, height, width }: Picture): { readonly by: number; readonly smooth: number } {
  const low = new Int32Array(width).fill(-1);
  let first = height, last = -1;
  for (let x = 0; x < width; x += 1) {
    for (let y = height - 1; y >= 0; y -= 1) if (data[(y * width + x) * 4 + 3]! >= 128) { low[x] = y; break; }
    if (low[x]! < 0) continue;
    last = Math.max(last, low[x]!);
    for (let y = 0; y < first; y += 1) if (data[(y * width + x) * 4 + 3]! >= 128) { first = y; break; }
  }
  const isBase = (x: number): boolean => low[x]! >= 0 && low[x]! >= last - (last - first) * LOW;
  let left = 0, right = width - 1;
  while (left < right && !isBase(left)) left += 1;
  while (right > left && !isBase(right)) right -= 1;
  const middle = (left + right) / 2, half = (right - left) / 2, over = Math.max(3, Math.round(half * OVER));
  if (last < 0 || half < 24) return { by: 0, smooth: 0 };
  // The slope of a round base changes evenly from side to side: a line through it, and its value in the middle is the lean.
  const all: { readonly u: number; readonly slope: number }[] = [];
  let count = 0;
  for (let x = Math.ceil(middle - half * MIDDLE); x <= middle + half * MIDDLE; x += 1) { count += 1; if (isBase(x - over) && isBase(x + over)) all.push({ u: (x - middle) / half, slope: (low[x + over]! - low[x - over]!) / (2 * over) }); }
  const middleOf = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0, leftOnes = all.filter(({ u }) => u < 0), rightOnes = all.filter(({ u }) => u >= 0);
  const bend = middleOf(leftOnes.flatMap((one, n) => { const other = rightOnes[Math.min(rightOnes.length - 1, n)]; return other ? [(other.slope - one.slope) / (other.u - one.u)] : []; })), at = middleOf(all.map(({ slope, u }) => slope - bend * u));
  return { by: Math.atan(at) * 180 / Math.PI, smooth: all.filter(({ slope, u }) => Math.abs(slope - at - bend * u) <= OFF).length / count };
}

/** Whether another surface begins behind the thing, above its foot: then what lies below the foot is the front edge of what it stands on. */
function standsOnIt(ground: Picture, thing: Picture, foot: number): boolean {
  const from = Math.max(0, Math.round(thing.left + thing.width * 0.2)), to = Math.min(ground.width, Math.round(thing.left + thing.width * 0.8)), high = Math.max(3, Math.round(ground.height * 0.004)), top = Math.max(high, Math.round(thing.top));
  const rows = new Map<number, readonly number[]>(), row = (y: number): readonly number[] => { const known = rows.get(y); if (known) return known; const sum = [0, 0, 0]; for (let x = from; x < to; x += 1) for (let c = 0; c < 3; c += 1) sum[c]! += ground.data[(y * ground.width + x) * 4 + c]! / (to - from); rows.set(y, sum); return sum; };
  for (let y = Math.min(ground.height, foot) - high * 2; y > top; y -= high) if ([0, 1, 2].some((c) => Math.abs(row(y - high)[c]! - row(y + high)[c]!) > 16)) return true;
  return false;
}

/** What is to be said of a thing on its ground, in the pixels of both; null when nothing is. */
export function standingSign(name: string, thing: Picture, ground: Picture | null): string | null {
  const lean = leanOf(thing), by = Math.round(Math.abs(lean));
  if (lean) return `“${name}” leans: its base ${lean < 0 ? 'rises' : 'falls'} to the right by ${by.toString()} degrees, so it looks held or tipped and not standing. If it is to stand, cut it out, lay turn(it, ${(lean < 0 ? by : -by).toString()}) on a level ground, and do not \`keep\` it.`;
  const at = ground && standsAt(ground, { left: Math.round(thing.left), top: Math.round(thing.top), pixels: thing });
  return at && at.edge > at.foot + ground.height * 0.004 && !standsOnIt(ground, thing, at.foot) ? standingSays(name, at, ground.height) : null;
}

const stood = new WeakSet<Picture>(), stoodLayers = new WeakSet<object>(), signs = new WeakMap<Picture, readonly string[]>();
/** `stand` gave it: it is to stand where it lies. */
export function markStood<T extends Picture>(picture: T): T { stood.add(picture); return picture; }
export function rememberStood<T extends object>(layer: T, picture: Picture): T { if (stood.has(picture)) stoodLayers.add(layer); else stoodLayers.delete(layer); return layer; }
export const standingSignsOf = (picture: Picture): readonly string[] => signs.get(picture) ?? [];
/** Remembers with a picture what is wrong with it: whoever saves it is told. */
export function rememberSign<T extends Picture>(picture: T, sign: string): T { signs.set(picture, [...standingSignsOf(picture), sign]); return picture; }

/** Remembers with a finished picture what is to be said of the things that stand in it. Its ground is the topmost layer below a thing that covers nearly all. */
export function rememberSigns(picture: Picture, layers: readonly PlacedLayer[]): Picture {
  const { height, width } = picture, found = layers.flatMap((layer, n) => {
    if (!layer.shown || !stoodLayers.has(layer)) return [];
    const under = layers.slice(0, n).filter((one) => one.shown && !one.inside && one.width >= width * 0.9 && one.height >= height * 0.9).at(-1), ground = under?.picture() ?? null;
    return standingSign(layer.name, layer.picture(), ground && ground.left === 0 && ground.top === 0 ? ground : null) ?? [];
  });
  if (found.length) signs.set(picture, found);
  return picture;
}

/** So different from before, of 255, is new ground; and this much of the height below a foot is looked at. */
const NEW = 24, BELOW = 0.03;
/** Remembers with a drawing whether a thing that was kept in it leans, where the drawing put a new ground below it: it was held before. */
export function rememberKept(before: Picture, now: Picture, kept: readonly (Picture & { readonly name: string })[]): Picture {
  const found = kept.flatMap((thing) => {
    const left = Math.max(0, Math.round(thing.left - now.left + thing.width * 0.25)), right = Math.min(now.width, Math.round(thing.left - now.left + thing.width * 0.75)), top = Math.max(0, Math.round(thing.top - now.top + thing.height)), bottom = Math.min(now.height, top + Math.ceil(now.height * BELOW));
    let fresh = 0;
    for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) { const at = (y * now.width + x) * 4; if ([0, 1, 2].some((c) => Math.abs(now.data[at + c]! - before.data[at + c]!) > NEW)) fresh += 1; }
    return fresh * 2 > (bottom - top) * (right - left) ? standingSign(thing.name, thing, null) ?? [] : [];
  });
  if (found.length) signs.set(now, found);
  return now;
}
