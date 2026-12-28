/**
 * CMA-ES (Hansen, "The CMA Evolution Strategy: A Tutorial", 2016): a cloud of settings that moves to where the score is better and
 * takes the shape of the hill it climbs. Every place is a number from 0 to 1 per knob; outside, the nearest place inside is tried.
 */
export type Place = readonly number[];
/** A repeatable stream of numbers from 0 to 1 (mulberry32). */
export function chance(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state = (state + 0x6d2b79f5) >>> 0; let t = Math.imul(state ^ (state >>> 15), state | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const normal = (next: () => number) => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());

/** Eigenvalues and eigenvectors (columns of `vectors`) of a symmetric matrix, by Jacobi's turns. */
function eigen(matrix: readonly Float64Array[]): { values: number[]; vectors: Float64Array[] } {
  const n = matrix.length, a = matrix.map(row => row.slice()), vectors = a.map((_, i) => Float64Array.from({ length: n }, (__, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 30; sweep += 1) {
    let off = 0;
    for (let p = 0; p < n; p += 1) for (let q = p + 1; q < n; q += 1) {
      const apq = a[p]![q]!;
      off += apq * apq;
      if (Math.abs(apq) < 1e-15) continue;
      const theta = (a[q]![q]! - a[p]![p]!) / (2 * apq), t = (theta < 0 ? -1 : 1) / (Math.abs(theta) + Math.hypot(theta, 1)), c = 1 / Math.hypot(t, 1), s = t * c;
      for (let k = 0; k < n; k += 1) { const x = a[k]![p]!, y = a[k]![q]!; a[k]![p] = c * x - s * y; a[k]![q] = s * x + c * y; }
      for (let k = 0; k < n; k += 1) { const x = a[p]![k]!, y = a[q]![k]!; a[p]![k] = c * x - s * y; a[q]![k] = s * x + c * y; }
      for (const row of vectors) { const x = row[p]!, y = row[q]!; row[p] = c * x - s * y; row[q] = s * x + c * y; }
    }
    if (off < 1e-20) break;
  }
  return { values: a.map((row, i) => Math.max(1e-20, row[i]!)), vectors };
}

/** Looks for the place with the highest score, one generation after the other, until `goesOn` says no. */
export async function climb(start: Place, step: number, seed: number, scoresOf: (places: readonly Place[]) => Promise<readonly number[]>, goesOn: () => boolean): Promise<void> {
  const n = start.length, next = chance(seed), many = Math.max(12, 4 + Math.floor(3 * Math.log(n))), half = many >> 1;
  const raw = Array.from({ length: half }, (_, i) => Math.log((many + 1) / 2) - Math.log(i + 1)), total = raw.reduce((a, b) => a + b, 0), weights = raw.map(w => w / total);
  const heard = 1 / weights.reduce((sum, w) => sum + w * w, 0);
  const cSigma = (heard + 2) / (n + heard + 5), damp = 1 + 2 * Math.max(0, Math.sqrt((heard - 1) / (n + 1)) - 1) + cSigma, cPath = (4 + heard / n) / (n + 4 + 2 * heard / n);
  const c1 = 2 / ((n + 1.3) ** 2 + heard), cMu = Math.min(1 - c1, 2 * (heard - 2 + 1 / heard) / ((n + 2) ** 2 + heard)), usual = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));
  let mean = [...start], sigma = step, spread = start.map((_, i) => Float64Array.from({ length: n }, (__, j) => (i === j ? 1 : 0)));
  const pathSigma = new Float64Array(n), path = new Float64Array(n);
  for (let generation = 1; goesOn() && sigma > 1e-3; generation += 1) {
    const { values, vectors } = eigen(spread), roots = values.map(Math.sqrt);
    const cloud = Array.from({ length: many }, () => {
      const z = roots.map(() => normal(next)), y = mean.map((_, i) => z.reduce((sum, value, k) => sum + vectors[i]![k]! * roots[k]! * value, 0));
      const wanted = mean.map((m, i) => m + sigma * y[i]!), place = wanted.map(v => Math.max(0, Math.min(1, v)));
      // Far outside counts a little worse than the edge itself, so that the cloud comes back.
      return { y, place, outside: wanted.reduce((sum, v, i) => sum + (v - place[i]!) ** 2, 0) / n };
    });
    const scores = await scoresOf(cloud.map(({ place }) => place));
    const best = cloud.map((one, i) => ({ ...one, score: scores[i]! - 0.1 * one.outside })).sort((a, b) => b.score - a.score).slice(0, half);
    const move = mean.map((_, i) => best.reduce((sum, one, k) => sum + weights[k]! * one.y[i]!, 0));
    mean = mean.map((m, i) => m + sigma * move[i]!);
    const flat = roots.map((root, k) => move.reduce((sum, v, i) => sum + vectors[i]![k]! * v, 0) / root);
    for (let i = 0; i < n; i += 1) pathSigma[i] = (1 - cSigma) * pathSigma[i]! + Math.sqrt(cSigma * (2 - cSigma) * heard) * flat.reduce((sum, v, k) => sum + vectors[i]![k]! * v, 0);
    const length = Math.hypot(...pathSigma), calm = length / Math.sqrt(1 - (1 - cSigma) ** (2 * generation)) < (1.4 + 2 / (n + 1)) * usual ? 1 : 0;
    for (let i = 0; i < n; i += 1) path[i] = (1 - cPath) * path[i]! + calm * Math.sqrt(cPath * (2 - cPath) * heard) * move[i]!;
    spread = spread.map((row, i) => row.map((v, j) => (1 - c1 - cMu) * v + c1 * (path[i]! * path[j]! + (1 - calm) * cPath * (2 - cPath) * v) + cMu * best.reduce((sum, one, k) => sum + weights[k]! * one.y[i]! * one.y[j]!, 0)));
    sigma *= Math.exp(Math.min(1, (cSigma / damp) * (length / usual - 1)));
  }
}
