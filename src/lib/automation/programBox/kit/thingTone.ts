/** The tone that a thing has by itself: of its largest color in all its light and shade, so that a print, a sole or a strap on it does not count. */
type Lab = readonly [number, number, number];

/** So many pixels tell it, and so many of them, in shares, may be lighter than the lit side: those are gleams. */
const SAMPLES = 24_000, LIT = 0.98;
/** The steps of light and of color in which they are counted. Two heaps are one color when at least so much of the smaller one, by its height, lies on the way between them: shading goes on little by little, print stops short. */
const LIGHTS = 0.04, COLORS = 0.02, BRIDGED = 0.2;
/** A color for its light, from which on it is a color and no gray; so far apart, as a share of it, it is still the same one in other light, as on the sides of a box; and so far apart in light two grays of one box may be. */
const TINTED = 0.08, SAME_TINT = 0.35, SAME_GRAY = 0.05, SAME_LIGHT = 0.25, /** The side of a cream box that the lamp does not reach has the blue of the window. */ BLUER = 0.12;

export interface ThingTone { readonly mean: Lab; /** How light its lit side is. */ readonly lit: number; /** Whether a color of the thing belongs to that tone. */ readonly isIn: (lab: Lab) => boolean }

interface Heap { count: number; readonly sum: [number, number, number]; readonly peak: number }
const meanOf = ({ count, sum }: Heap): Lab => [sum[0] / count, sum[1] / count, sum[2] / count];
function isSame(one: Heap, other: Heap): boolean {
  const [l, a, b] = meanOf(one), [m, c, d] = meanOf(other), tint = Math.hypot(a, b) / Math.max(l, LIGHTS), tint2 = Math.hypot(c, d) / Math.max(m, LIGHTS), off = Math.hypot(a / Math.max(l, LIGHTS) - c / Math.max(m, LIGHTS), b / Math.max(l, LIGHTS) - d / Math.max(m, LIGHTS));
  if (tint < TINTED && tint2 < TINTED) {
    const blue = l < m ? d / m - b / l : b / l - d / m, red = Math.abs(a / Math.max(l, LIGHTS) - c / Math.max(m, LIGHTS));
    return Math.abs(l - m) < SAME_LIGHT && (off < SAME_GRAY || (Math.abs(l - m) > LIGHTS * 2 && blue > 0 && blue < BLUER && red < SAME_GRAY / 2));
  }
  return tint >= TINTED && tint2 >= TINTED && off < Math.max(tint, tint2) * SAME_TINT;
}

export function thingTone(data: Uint8ClampedArray, labOf: (r: number, g: number, b: number) => Lab): ThingTone {
  const labs: Lab[] = [], stride = Math.max(1, Math.floor(data.length / 4 / SAMPLES)) * 4;
  // A thing so small or so soft that few of its pixels are whole is told by all of them.
  for (const [by, least] of [[stride, 200], [4, 1]] as const) { if (labs.length) break; for (let at = 0; at < data.length; at += by) if (data[at + 3]! >= least) labs.push(labOf(data[at]!, data[at + 1]!, data[at + 2]!)); }
  if (!labs.length) return { mean: [0, 0, 0], lit: 0, isIn: () => true };

  const cellOf = ([l, a, b]: Lab): readonly [number, number, number] => [Math.floor(l / LIGHTS), Math.floor(a / COLORS) + 50, Math.floor(b / COLORS) + 50], keyOf = (l: number, a: number, b: number): number => l * 10_000 + a * 100 + b;
  const cells = new Map<number, { count: number; at: readonly [number, number, number]; sum: [number, number, number] }>();
  for (const lab of labs) { const at = cellOf(lab), key = keyOf(...at), cell = cells.get(key); if (cell) { cell.count += 1; for (let c = 0; c < 3; c += 1) cell.sum[c]! += lab[c]!; } else cells.set(key, { count: 1, at, sum: [...lab] }); }
  // From the fullest cell down, each joins the heap beside it; where two heaps meet they are one if the way between them is well filled.
  const heaps: Heap[] = [], goesTo: number[] = [], heapOf = new Map<number, number>(), rootOf = (id: number): number => { let now = id; while (goesTo[now] !== now) now = goesTo[now]!; return now; };
  const join = (id: number, into: number): void => { const from = heaps[id]!, to = heaps[into]!; goesTo[id] = into; to.count += from.count; for (let c = 0; c < 3; c += 1) to.sum[c]! += from.sum[c]!; };
  for (const [key, { at: [l, a, b], count, sum }] of [...cells].sort(([, one], [, other]) => other.count - one.count)) {
    const beside = new Set<number>();
    for (let i = -1; i <= 1; i += 1) for (let j = -1; j <= 1; j += 1) for (let k = -1; k <= 1; k += 1) { const heap = heapOf.get(keyOf(l + i, a + j, b + k)); if (heap !== undefined) beside.add(rootOf(heap)); }
    const [first, ...others] = [...beside].sort((one, other) => heaps[other]!.peak - heaps[one]!.peak);
    if (first === undefined) { heapOf.set(key, heaps.length); goesTo.push(heaps.length); heaps.push({ count, sum: [...sum], peak: count }); continue; }
    heapOf.set(key, first); heaps[first]!.count += count; for (let c = 0; c < 3; c += 1) heaps[first]!.sum[c]! += sum[c]!;
    for (const other of others) if (count >= heaps[other]!.peak * BRIDGED) join(other, first);
  }
  // Sides of a box have no shade between them, and are one color all the same.
  const roots = heaps.flatMap((heap, id) => (goesTo[id] === id ? [{ heap, id }] : [])).sort((one, other) => other.heap.count - one.heap.count).map(({ id }) => id);
  roots.forEach((id, n) => { const into = roots.slice(0, n).find((one) => goesTo[one] === one && isSame(heaps[one]!, heaps[id]!)); if (into !== undefined) join(id, into); });
  const main = roots.filter((id) => goesTo[id] === id).reduce((best, id) => (heaps[id]!.count > heaps[best]!.count ? id : best)), isIn = (lab: Lab): boolean => { const heap = heapOf.get(keyOf(...cellOf(lab))); return heap !== undefined && rootOf(heap) === main; };
  const lights = labs.filter(isIn).map(([l]) => l).sort((one, other) => one - other);
  return { mean: meanOf(heaps[main]!), lit: lights[Math.min(lights.length - 1, Math.floor(lights.length * LIT))]!, isIn };
}
