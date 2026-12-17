/**
 * Total Variation denoising (ROF model, Chambolle's projection algorithm).
 *
 * Rudin, Osher & Fatemi, "Nonlinear total variation based noise removal
 * algorithms" (Physica D 1992) — the landmark variational denoiser. It seeks the
 * image u minimising
 *
 *     λ · TV(u) + ½‖u − f‖²,   TV(u) = Σ |∇u|,
 *
 * whose L¹ gradient prior removes noise while permitting sharp discontinuities, so
 * edges survive and flat regions become piecewise-constant (a clean, faintly
 * "cartoon" look distinct from Gaussian/NLM/anisotropic smoothing). Solved with
 * Chambolle's dual projection (J. Math. Imaging Vis. 2004): iterate the dual field
 *
 *     pⁿ⁺¹ = (pⁿ + τ·∇(div pⁿ − f/λ)) / (1 + τ·|∇(div pⁿ − f/λ)|),
 *
 * then u = f − λ·div p. Forward-difference gradient with Neumann (no-flux) borders
 * and its matching divergence; τ = 1/8 guarantees convergence. Per-channel, alpha
 * preserved. Pure, deterministic, no GPU.
 *
 * Hidden RGB under alpha 0 is not part of the picture: before solving, each alpha-0 pixel
 * borrows the value of its nearest visible pixel (so no hidden colour enters the solver),
 * and afterwards alpha-0 pixels are restored to their original RGB.
 */

import { totalVariationWasm } from './filtersWasm';
import type { RgbaImage } from './rgbaImage';

export interface TVOptions {
  /** Smoothing strength λ: higher = flatter/more cartoon. Clamped > 0. Default 14. */
  lambda?: number;
  /** Chambolle iterations. Default 40. */
  iterations?: number;
}

const TAU = 0.125; // 1/8 — convergence bound for the 2-D gradient operator

function denoiseChannel(
  f: Float32Array,
  width: number,
  height: number,
  lambda: number,
  iterations: number,
): Float32Array {
  const n = width * height;
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const div = new Float32Array(n);
  const g = new Float32Array(n);
  const invLambda = 1 / lambda;

  const computeDiv = () => {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = y * width + x;
        // px[lastcol]/py[lastrow] stay 0 (their gradient term is 0), so this
        // uniform backward difference is the exact adjoint of the forward gradient.
        const dx = x > 0 ? px[p] - px[p - 1] : px[p];
        const dy = y > 0 ? py[p] - py[p - width] : py[p];
        div[p] = dx + dy;
      }
    }
  };

  for (let it = 0; it < iterations; it += 1) {
    computeDiv();
    for (let p = 0; p < n; p += 1) g[p] = div[p] - f[p] * invLambda;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = y * width + x;
        const gx = x < width - 1 ? g[p + 1] - g[p] : 0;
        const gy = y < height - 1 ? g[p + width] - g[p] : 0;
        const denom = 1 + TAU * Math.sqrt(gx * gx + gy * gy);
        px[p] = (px[p] + TAU * gx) / denom;
        py[p] = (py[p] + TAU * gy) / denom;
      }
    }
  }

  computeDiv();
  const out = new Float32Array(n);
  for (let p = 0; p < n; p += 1) out[p] = f[p] - lambda * div[p];
  return out;
}

/**
 * For each alpha-0 pixel, the index of the nearest visible pixel (4-neighbour flood, scan
 * order breaks ties), or null when nothing is hidden or nothing is visible.
 */
function nearestVisible(data: Uint8ClampedArray, n: number, width: number, height: number): Int32Array | null {
  const src = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let p = 0; p < n; p += 1) {
    if (data[p * 4 + 3] !== 0) {
      src[p] = p;
      queue[tail++] = p;
    }
  }
  if (tail === 0 || tail === n) return null;
  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    const y = (p - x) / width;
    const next = [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, y > 0 ? p - width : -1, y < height - 1 ? p + width : -1];
    for (const q of next) {
      if (q >= 0 && src[q] < 0) {
        src[q] = src[p];
        queue[tail++] = q;
      }
    }
  }
  return src;
}

/**
 * Apply ROF total-variation denoising. Returns a new image; the input is not
 * mutated and alpha is preserved.
 */
export function totalVariationDenoise(img: RgbaImage, options: TVOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  let lambda = options.lambda ?? 14;
  if (!(lambda > 0)) lambda = 14;
  const iterations = Math.max(1, Math.floor(options.iterations ?? 40));
  // WASM path (f32 SIMD, within 1/255 of this one, see diffusion.wasm.test.ts) when loaded; latched per session.
  const fast = totalVariationWasm(data, width, height, lambda, iterations);
  if (fast) return { width, height, data: fast };
  const n = width * height;
  const fill = nearestVisible(data, n, width, height); // null for an opaque (or empty) layer

  for (let c = 0; c < 3; c += 1) {
    const f = new Float32Array(n);
    for (let p = 0; p < n; p += 1) f[p] = data[(fill ? fill[p] : p) * 4 + c];
    const u = denoiseChannel(f, width, height, lambda, iterations);
    for (let p = 0; p < n; p += 1) {
      if (data[p * 4 + 3] === 0) continue; // alpha 0: RGB stays as found
      let v = Math.round(u[p]);
      if (v < 0) v = 0;
      else if (v > 255) v = 255;
      out.data[p * 4 + c] = v;
    }
    // alpha preserved.
  }

  return out;
}
