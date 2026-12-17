/**
 * A deterministic in-process stand-in for native LaMa (`--lama stub` in synthEngineEval.ts). It never sees the truth:
 * each tile's `mask > 0` pixels are filled by harmonic (Laplace) interpolation from the unmasked pixels whose alpha is
 * at least 240. That keeps the surround's shading and smooths its grain, which is the LaMa behaviour the guided patch
 * (compete.ts competeGuidedPatch) exists to correct. A stub score never stands for real LaMa.
 */
import type { LamaNativeWorkerRunner } from '../generalImageWorker/service';

/** inpaint_region's ValueError when the crop has no visible context (lama_region.py; layerSourceExecutor.ts maps it). */
export const SYNTH_LAMA_NO_CONTEXT = 'LaMa requires visible context outside the region';
/** Fewer visible context pixels than this and the stub refuses, as the Docker helper does. */
export const SYNTH_LAMA_MIN_CONTEXT = 32;
/** Fixed Jacobi sweeps after the onion-peel start; the same count on every tile keeps the output deterministic. */
export const SYNTH_LAMA_JACOBI_ITERATIONS = 256;
const CONTEXT_ALPHA = 240;

/** Fills the masked RGB of one window; every other byte is copied unchanged. Null when the context is too small. */
export function synthLamaFill(rgba: Uint8Array, mask: Uint8Array, width: number, height: number): Uint8Array | null {
  const n = width * height;
  const hole = new Uint8Array(n);
  const known = new Uint8Array(n);
  let context = 0;
  for (let i = 0; i < n; i += 1) {
    if (mask[i]! > 0) hole[i] = 1;
    else if (rgba[i * 4 + 3]! >= CONTEXT_ALPHA) { known[i] = 1; context += 1; }
  }
  if (context < SYNTH_LAMA_MIN_CONTEXT) return null;
  const value = [new Float64Array(n), new Float64Array(n), new Float64Array(n)] as const;
  const mean = [0, 0, 0];
  for (let i = 0; i < n; i += 1) {
    for (let c = 0; c < 3; c += 1) {
      value[c][i] = rgba[i * 4 + c]!;
      if (known[i]) mean[c]! += rgba[i * 4 + c]!;
    }
  }
  const neighbours = (i: number): number[] => {
    const x = i % width, y = (i - x) / width, out: number[] = [];
    if (x > 0) out.push(i - 1);
    if (x < width - 1) out.push(i + 1);
    if (y > 0) out.push(i - width);
    if (y < height - 1) out.push(i + width);
    return out;
  };
  // Onion peel: each ring of hole pixels starts at the mean of its already-filled 4-neighbours, outside in.
  const filled = known.slice();
  let ring = [] as number[];
  do {
    ring = [];
    for (let i = 0; i < n; i += 1) if (hole[i] && !filled[i] && neighbours(i).some(j => filled[j])) ring.push(i);
    for (const i of ring) {
      const from = neighbours(i).filter(j => filled[j]);
      for (let c = 0; c < 3; c += 1) value[c][i] = from.reduce((sum, j) => sum + value[c][j]!, 0) / from.length;
    }
    for (const i of ring) filled[i] = 1;
  } while (ring.length);
  // A hole pixel no context reaches starts at the context mean.
  for (let i = 0; i < n; i += 1) if (hole[i] && !filled[i]) for (let c = 0; c < 3; c += 1) value[c][i] = mean[c]! / context;
  // Jacobi: a hole pixel becomes the mean of its context and hole 4-neighbours; other pixels are a no-flux border.
  const holes = Array.from({ length: n }, (_, i) => i).filter(i => hole[i]);
  const links = holes.map(i => neighbours(i).filter(j => hole[j] || known[j]));
  const next = [new Float64Array(n), new Float64Array(n), new Float64Array(n)] as const;
  for (let step = 0; step < SYNTH_LAMA_JACOBI_ITERATIONS; step += 1) {
    for (let k = 0; k < holes.length; k += 1) {
      const i = holes[k]!, from = links[k]!;
      for (let c = 0; c < 3; c += 1) next[c][i] = from.length ? from.reduce((sum, j) => sum + value[c][j]!, 0) / from.length : value[c][i]!;
    }
    for (const i of holes) for (let c = 0; c < 3; c += 1) value[c][i] = next[c][i]!;
  }
  const out = rgba.slice();
  for (const i of holes) for (let c = 0; c < 3; c += 1) out[i * 4 + c] = Math.max(0, Math.min(255, Math.round(value[c][i]!)));
  return out;
}

/** The stub as the service's native LaMa runner: `warmup` and `close` do nothing. */
export function createSynthStubLama(): LamaNativeWorkerRunner {
  return {
    async inpaintTile(rgba, mask, width, height, signal) {
      signal.throwIfAborted();
      const out = synthLamaFill(rgba, mask, width, height);
      return out ? { kind: 'pixels', rgba: out, elapsedMs: 0 } : { kind: 'refused', reason: SYNTH_LAMA_NO_CONTEXT };
    },
    warmup: async () => {},
    close: async () => {},
  };
}
