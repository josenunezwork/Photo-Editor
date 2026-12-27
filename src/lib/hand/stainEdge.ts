import { middleOfList } from './patch';
import type { HandPoint } from './snapPath';

/** The photo as two hues and its light, in logarithms, calmed. The hues count more than the light: folds have light only. */
export interface HuePlanes { readonly width: number; readonly height: number; readonly planes: readonly [Float32Array, Float32Array, Float32Array] }

/**
 * The rim of a stain, from a place in it. One stain on one stuff shifts the color by the same step all the way around,
 * while the rim of a fold, a sleeve or a cup changes with whatever lies beside it. So the rim is the closed line around the
 * touch along which one color step stays most even, whatever folds run through the stain or past it.
 */
export interface StainEdge {
  readonly outline: readonly HandPoint[];
  /** How wide its rim is, in pixels. */
  readonly soft: number;
  /** How even the step is, against how much it varies: under 1 there is no rim to speak of. */
  readonly sure: number;
}

/** Directions looked into from the touch, and places on the way out in each. */
const TURNS = 64, OUT = 90;
/** Places on both sides of a rim that are compared, the first of them this far from it. */
const BESIDE = 5, GAP = 2;
/** How far the line may move from one direction to the next. */
const BEND = 4;
/** What each such move costs, against a step that is wrong altogether. */
const STIFF = 0.05;
/** The faintest rim that is one, and the least sure one, each as a step in the logarithm of the color. */
const FAINT = 0.14, SURE = 0.3, HOPELESS = 0.08;

export function findStainEdge(photo: HuePlanes, at: HandPoint, about: number): StainEdge | null {
  let best: StainEdge | null = null;
  for (const far of [0.9, 1.4].map((k) => k * about)) {
    let from = at;
    // Seen from its middle a rim lies straight across every look: once found from the seed, it is looked for again from there.
    for (let round = 0; round < 2; round += 1) {
      const one = rimWithin(photo, from, far);
      if (!one) break;
      if (!best || one.sure > best.sure) best = one;
      if (one.sure < 0.25) break;
      const n = one.outline.length;
      from = { x: one.outline.reduce((sum, p) => sum + p.x, 0) / n, y: one.outline.reduce((sum, p) => sum + p.y, 0) / n };
    }
  }
  return best && best.sure > SURE ? best : null;
}

function rimWithin(photo: HuePlanes, at: HandPoint, far: number): StainEdge | null {
  const cell = far / OUT, seen = new Uint8Array(TURNS * OUT), sums = [0, 1, 2].map(() => new Float32Array(TURNS * (OUT + 1)));
  // What lies in each direction, as running sums on the way out.
  for (let t = 0; t < TURNS; t += 1) for (let r = 0; r < OUT; r += 1) {
    const turn = t / TURNS * 2 * Math.PI, x = Math.floor(at.x + Math.cos(turn) * (r + 0.5) * cell), y = Math.floor(at.y + Math.sin(turn) * (r + 0.5) * cell), there = x >= 0 && y >= 0 && x < photo.width && y < photo.height, i = y * photo.width + x;
    if (there) seen[t * OUT + r] = 1;
    for (let c = 0; c < 3; c += 1) sums[c]![t * (OUT + 1) + r + 1] = sums[c]![t * (OUT + 1) + r]! + (there ? photo.planes[c]![i]! : 0);
  }
  /** The color outside minus the color inside a rim that crosses direction `t` at `r`, or null where the photo ends. */
  const steps = new Float32Array(TURNS * OUT * 3), known = new Uint8Array(TURNS * OUT);
  for (let t = 0; t < TURNS; t += 1) for (let r = GAP + 3; r + GAP + 3 <= OUT; r += 1) {
    const inner = Math.max(0, r - GAP - BESIDE), outer = Math.min(OUT, r + GAP + BESIDE), row = t * (OUT + 1);
    if (!seen[t * OUT + outer - 1] || !seen[t * OUT + inner]) continue;
    known[t * OUT + r] = 1;
    for (let c = 0; c < 3; c += 1) steps[(t * OUT + r) * 3 + c] = (sums[c]![row + outer]! - sums[c]![row + r + GAP]!) / (outer - r - GAP) - (sums[c]![row + r - GAP]! - sums[c]![row + inner]!) / (r - GAP - inner);
  }
  // Two starts mostly end in the same line: from where one has been, the other would only walk the same way again.
  const walked = new Set<string>();
  let best: { readonly line: readonly number[]; readonly sure: number } | null = null;
  for (const start of [0.25, 0.4, 0.6]) {
    let line: number[] = new Array<number>(TURNS).fill(Math.round(start * OUT));
    for (let round = 0; round < 5; round += 1) {
      const looked = look(line, steps, known);
      if (!looked) break;
      // A line that nothing holds together after two steps does not come together later.
      if (round > 1 && looked.sure < HOPELESS) break;
      if (round && (!best || looked.sure > best.sure)) best = { line, sure: looked.sure };
      const next = evenest(looked.middle, steps, known);
      if (next.every((r, t) => r === line[t]) || walked.has(next.join())) break;
      walked.add(next.join());
      line = next;
    }
  }
  if (!best) return null;
  return { outline: best.line.map((r, t) => { const turn = t / TURNS * 2 * Math.PI; return { x: at.x + Math.cos(turn) * r * cell, y: at.y + Math.sin(turn) * r * cell }; }), soft: 2 * cell, sure: best.sure };
}

/** The step that most of a line has in common, and how even it is along it. */
function look(line: readonly number[], steps: Float32Array, known: Uint8Array): { readonly middle: readonly number[]; readonly sure: number } | null {
  const list = line.map((r, t) => t * OUT + r).filter((k) => known[k]);
  if (list.length < TURNS * 0.4) return null;
  const middle = [0, 1, 2].map((c) => middleOfList(list.map((k) => steps[k * 3 + c]!))), size = Math.hypot(...middle), apart = list.map((k) => Math.sqrt((steps[k * 3]! - middle[0]!) ** 2 + (steps[k * 3 + 1]! - middle[1]!) ** 2 + (steps[k * 3 + 2]! - middle[2]!) ** 2));
  // A stain takes light away; what is lighter than its surroundings is none.
  if (size < FAINT || middle[2]! < 0) return { middle, sure: 0 };
  const clear = apart.filter((v) => v < 0.6 * size).length / list.length;
  return { middle, sure: clear * clear * size / (0.15 + apart.sort((a, b) => a - b)[Math.floor(apart.length * 0.7)]!) };
}

/** The closed line around the touch along which the photo comes closest to one step everywhere (Viterbi, once around and a half, so that it closes). */
function evenest(middle: readonly number[], steps: Float32Array, known: Uint8Array): number[] {
  const [ma, mb, mc] = middle as [number, number, number], size = Math.sqrt(ma * ma + mb * mb + mc * mc) || 1, rounds = Math.round(TURNS * 1.5), cost = new Float32Array(rounds * OUT).fill(1e6), from = new Int16Array(rounds * OUT), own = new Float32Array(TURNS * OUT);
  for (let k = 0; k < own.length; k += 1) { const a = steps[k * 3]! - ma, b = steps[k * 3 + 1]! - mb, c = steps[k * 3 + 2]! - mc; own[k] = known[k] ? Math.min(1.5, Math.sqrt(a * a + b * b + c * c) / size) : 0.9; }
  for (let n = 0; n < rounds; n += 1) for (let r = GAP + 3; r + GAP + 3 <= OUT; r += 1) {
    let least = n ? Infinity : 0, back = r;
    if (n) for (let q = Math.max(0, r - BEND), last = Math.min(OUT - 1, r + BEND), row = (n - 1) * OUT; q <= last; q += 1) { const v = cost[row + q]! + STIFF * (q - r) * (q - r); if (v < least) { least = v; back = q; } }
    cost[n * OUT + r] = least + own[(n % TURNS) * OUT + r]!;
    from[n * OUT + r] = back;
  }
  let r = 0;
  for (let q = 1; q < OUT; q += 1) if (cost[(rounds - 1) * OUT + q]! < cost[(rounds - 1) * OUT + r]!) r = q;
  const line = new Array<number>(TURNS).fill(r);
  // The first quarter was walked before the line knew where it would close, the last one again after it: the middle of the walk counts.
  for (let n = rounds - 1; n > 0; n -= 1) { if (n < rounds - TURNS / 4 && n >= rounds - TURNS / 4 - TURNS) line[n % TURNS] = r; r = from[n * OUT + r]!; }
  return line;
}
