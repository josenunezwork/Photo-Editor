import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

const SCREEN = 0.0002;
const BOUNDARY_SCALE = 0.06;
const INTERIOR_SCALE = 0.045;
const MAX_OFFSET = 0.18;
const MAX_ITERATIONS = 256;
const MAX_SOLVE_PIXELS = 2_000_000;

export interface CohortToneInput {
  readonly source: Raster;
  readonly draft: Raster;
  readonly permission: Uint8Array;
  readonly protectedPixels?: Uint8Array;
}

function linearDistance(a: Uint8Array, i: number, b: Uint8Array, j: number) {
  return Math.max(
    Math.abs(SRGB8_TO_LINEAR[a[i]!]! - SRGB8_TO_LINEAR[b[j]!]!),
    Math.abs(SRGB8_TO_LINEAR[a[i + 1]!]! - SRGB8_TO_LINEAR[b[j + 1]!]!),
    Math.abs(SRGB8_TO_LINEAR[a[i + 2]!]! - SRGB8_TO_LINEAR[b[j + 2]!]!),
  );
}

function byteDistance(a: Uint8Array, i: number, b: Uint8Array, j: number) {
  return Math.abs(a[i]! - b[j]!) + Math.abs(a[i + 1]! - b[j + 1]!) + Math.abs(a[i + 2]! - b[j + 2]!);
}

function neighbour(pixel: number, x: number, direction: number, width: number, size: number) {
  switch (direction) {
    case 0: return x > 0 ? pixel - 1 : -1;
    case 1: return x + 1 < width ? pixel + 1 : -1;
    case 2: return pixel >= width ? pixel - width : -1;
    default: return pixel + width < size ? pixel + width : -1;
  }
}

function boundaryStep(pairs: readonly number[], source: Uint8Array, draft: Uint8Array) {
  const histogram = new Uint32Array(766);
  let sum = 0;
  for (let i = 0; i < pairs.length; i += 2) {
    const step = byteDistance(draft, pairs[i]!, source, pairs[i + 1]!);
    histogram[step]!++;
    sum += step;
  }
  const count = pairs.length / 2;
  if (!count) return { count, mean: 0, p90: 0 };
  const rank = (count - 1) * 0.9;
  let cumulative = 0;
  let low = -1, high = 0;
  for (let step = 0; step < histogram.length; step++) {
    cumulative += histogram[step]!;
    if (low < 0 && cumulative > Math.floor(rank)) low = step;
    if (cumulative > Math.ceil(rank)) {
      high = step;
      break;
    }
  }
  return { count, mean: sum / (3 * count), p90: (low + (high - low) * (rank % 1)) / 3 };
}

interface ToneSystem {
  readonly diagonal: Float64Array;
  readonly left: Int32Array;
  readonly up: Int32Array;
  readonly leftWeight: Float64Array;
  readonly upWeight: Float64Array;
}

function dot(a: Float64Array, b: Float64Array) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}

function toneSolver({ diagonal, left, up, leftWeight, upWeight }: ToneSystem) {
  const size = diagonal.length;
  const inverseFactor = new Float64Array(size + 1);
  const lowerLeft = new Float64Array(size + 1), lowerUp = new Float64Array(size + 1);
  const right = new Int32Array(size).fill(size), down = new Int32Array(size).fill(size);
  // The four-neighbour grid has no triangles, so IC(0) needs only its two earlier neighbours.
  for (let i = 0; i < size; i++) {
    const l = left[i]!, u = up[i]!;
    if (l !== size) right[l] = i;
    if (u !== size) down[u] = i;
    lowerLeft[i] = leftWeight[i]! * inverseFactor[l]!;
    lowerUp[i] = upWeight[i]! * inverseFactor[u]!;
    inverseFactor[i] = 1 / Math.sqrt(diagonal[i]! - lowerLeft[i]! ** 2 - lowerUp[i]! ** 2);
  }
  // Missing neighbours point to a zero slot so each solve can gather instead of scattering into adjacent rows.
  const direction = new Float64Array(size + 1), product = new Float64Array(size), work = new Float64Array(size + 1);
  const precondition = (residual: Float64Array) => {
    for (let i = 0; i < size; i++) {
      work[i] = (residual[i]! + lowerLeft[i]! * work[left[i]!]! + lowerUp[i]! * work[up[i]!]!) * inverseFactor[i]!;
    }
    for (let i = size - 1; i >= 0; i--) {
      const r = right[i]!, d = down[i]!;
      work[i] = (work[i]! + lowerLeft[r]! * work[r]! + lowerUp[d]! * work[d]!) * inverseFactor[i]!;
    }
  };
  return (residual: Float64Array) => {
    const solution = new Float64Array(size);
    const initialNorm = dot(residual, residual);
    const tolerance = Math.max(1e-22, initialNorm * 1e-8);
    if (initialNorm <= tolerance) return { solution, iterations: 0 };
    precondition(residual);
    direction.set(work);
    let energy = dot(residual, work);
    for (let iterations = 1; iterations <= MAX_ITERATIONS; iterations++) {
      let denominator = 0;
      for (let i = 0; i < size; i++) {
        const r = right[i]!, d = down[i]!;
        const value = diagonal[i]! * direction[i]!
          - leftWeight[i]! * direction[left[i]!]! - upWeight[i]! * direction[up[i]!]!
          - leftWeight[r]! * direction[r]! - upWeight[d]! * direction[d]!;
        product[i] = value;
        denominator += value * direction[i]!;
      }
      const step = energy / denominator;
      if (!Number.isFinite(step)) break;
      let norm = 0;
      for (let i = 0; i < size; i++) {
        solution[i]! += step * direction[i]!;
        residual[i]! -= step * product[i]!;
        norm += residual[i]! ** 2;
      }
      if (norm <= tolerance) return { solution, iterations };
      precondition(residual);
      const nextEnergy = dot(residual, work);
      const scale = nextEnergy / energy;
      for (let i = 0; i < size; i++) direction[i] = work[i]! + scale * direction[i]!;
      energy = nextEnergy;
    }
    return null;
  };
}

/** Add a smooth linear-light offset to a local fill while retaining its texture and alpha. */
export function harmoniseCatalogueTone({ source, draft, permission, protectedPixels }: CohortToneInput,
  mode: 'edge-stopped' | 'unweighted' = 'edge-stopped',
) {
  const { width, height } = source;
  const size = width * height;
  if (draft.width !== width || draft.height !== height || source.data.length !== 4 * size
    || draft.data.length !== source.data.length || permission.length !== size
    || (protectedPixels && protectedPixels.length !== size)) throw new Error('Tone harmonisation requires matching raster grids.');

  const src = source.data, fill = draft.data;
  const writable = (p: number) => permission[p] === 255 && !protectedPixels?.[p]
    && src[4 * p + 3] === 255 && fill[4 * p + 3] === 255;
  const smooth: number[] = [];
  const boundaryPixels: number[] = [], boundaryWeights: number[] = [];
  let pixels = 0, activeBoundary = 0, stoppedBoundary = 0, protectedBoundary = 0;
  let changedFill = false;
  const stopped = mode === 'edge-stopped';
  for (let p = 0; p < size; p++) {
    if (!writable(p)) continue;
    pixels++;
    changedFill ||= byteDistance(src, 4 * p, fill, 4 * p) > 0;
    const x = p % width;
    for (let dir = 0; dir < 4; dir++) {
      const q = neighbour(p, x, dir, width, size);
      if (q < 0 || writable(q)) continue;
      if (permission[q] || protectedPixels?.[q] || src[4 * q + 3] !== 255) {
        protectedBoundary++;
        continue;
      }
      const a = 4 * p, b = 4 * q;
      let linearGradient = 0, byteGradient = 0;
      for (let exterior = 0; exterior < 4; exterior++) {
        const r = neighbour(q, q % width, exterior, width, size);
        if (r < 0 || permission[r] || src[4 * r + 3] !== 255) continue;
        linearGradient = Math.max(linearGradient, linearDistance(src, b, src, 4 * r));
        byteGradient = Math.max(byteGradient, byteDistance(src, b, src, 4 * r));
      }
      const jump = linearDistance(fill, a, src, b);
      if (byteGradient < 18 && src[b]! + src[b + 1]! + src[b + 2]! < 744
        && byteDistance(fill, a, src, b) < 105) smooth.push(a, b);
      if (stopped && (linearGradient > 0.035 || jump > 0.14)) {
        stoppedBoundary++;
        continue;
      }
      boundaryPixels.push(p, q);
      boundaryWeights.push(stopped ? Math.exp(-((jump / BOUNDARY_SCALE) ** 2)) : 1);
      activeBoundary++;
    }
  }

  const before = boundaryStep(smooth, src, fill);
  const counts = { pixels, activeBoundary, stoppedBoundary, protectedBoundary, before };
  const skip = (status: 'unchanged-fill' | 'no-boundary' | 'already-smooth' | 'size-limit' | 'unconverged' | 'no-improvement',
    iterations = 0) =>
    ({ raster: draft, metrics: { ...counts, status, iterations, changed: 0, after: before } });
  if (!changedFill) return skip('unchanged-fill');
  if (!activeBoundary || !before.count) return skip('no-boundary');
  if (before.p90 < 2) return skip('already-smooth');
  // Keep the local solver's memory proportional to the admitted text footprint.
  if (pixels > MAX_SOLVE_PIXELS) return skip('size-limit');

  const index = new Int32Array(size);
  const positions = new Uint32Array(pixels);
  for (let p = 0, i = 0; p < size; p++) {
    if (!writable(p)) continue;
    positions[i] = p;
    index[p] = ++i;
  }
  const diagonal = new Float64Array(pixels).fill(SCREEN);
  const left = new Int32Array(pixels).fill(pixels), up = new Int32Array(pixels).fill(pixels);
  const leftWeight = new Float64Array(pixels + 1), upWeight = new Float64Array(pixels + 1);
  for (let i = 0; i < pixels; i++) {
    const p = positions[i]!;
    const l = p % width ? index[p - 1]! - 1 : -1;
    const u = p >= width ? index[p - width]! - 1 : -1;
    if (l >= 0) {
      left[i] = l;
      const w = stopped ? interiorWeight(fill, p, p - 1) : 1;
      leftWeight[i] = w;
      diagonal[i]! += w;
      diagonal[l]! += w;
    }
    if (u >= 0) {
      up[i] = u;
      const w = stopped ? interiorWeight(fill, p, p - width) : 1;
      upWeight[i] = w;
      diagonal[i]! += w;
      diagonal[u]! += w;
    }
  }
  const rhs = [new Float64Array(pixels), new Float64Array(pixels), new Float64Array(pixels)];
  for (let k = 0; k < activeBoundary; k++) {
    const p = boundaryPixels[2 * k]!, q = boundaryPixels[2 * k + 1]!;
    const i = index[p]! - 1, w = boundaryWeights[k]!;
    diagonal[i]! += w;
    for (let c = 0; c < 3; c++) rhs[c]![i]! += w * (SRGB8_TO_LINEAR[src[4 * q + c]!]! - SRGB8_TO_LINEAR[fill[4 * p + c]!]!);
  }

  const solve = toneSolver({ diagonal, left, up, leftWeight, upWeight });
  const data = new Uint8Array(fill);
  let iterations = 0;
  for (let c = 0; c < 3; c++) {
    const solved = solve(rhs[c]!);
    if (!solved) return skip('unconverged', MAX_ITERATIONS);
    iterations = Math.max(iterations, solved.iterations);
    for (let i = 0; i < pixels; i++) {
      const ch = 4 * positions[i]! + c;
      data[ch] = encodeLinear(SRGB8_TO_LINEAR[fill[ch]!]! + Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, solved.solution[i]!)));
    }
  }
  const after = boundaryStep(smooth, src, data);
  if (after.mean >= before.mean) return skip('no-improvement', iterations);
  let changed = 0;
  for (const p of positions) if (byteDistance(fill, 4 * p, data, 4 * p)) changed++;
  return { raster: { width, height, data }, metrics: { ...counts, status: 'applied' as const, iterations, changed, after } };
}

function interiorWeight(fill: Uint8Array, p: number, q: number) {
  return Math.max(0.001, Math.exp(-((linearDistance(fill, 4 * p, fill, 4 * q) / INTERIOR_SCALE) ** 2)));
}
