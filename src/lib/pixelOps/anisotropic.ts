/**
 * Anisotropic diffusion (Perona–Malik).
 *
 * Perona & Malik, "Scale-Space and Edge Detection Using Anisotropic Diffusion"
 * (IEEE PAMI 1990). Ordinary (isotropic) diffusion is just a Gaussian blur — it
 * smooths everything, including edges. Perona–Malik makes the diffusion
 * coefficient a function of the local gradient so diffusion *stops at edges*:
 *
 *     I_t = div( g(|∇I|) · ∇I ),   g(s) = exp(−(s/K)²)
 *
 * discretised on the 4-neighbourhood as an explicit Euler step:
 *
 *     I⁺(p) = I(p) + λ · Σ_{d∈{N,S,E,W}} g(∇_d I) · ∇_d I
 *
 * with λ ≤ ¼ for stability and K the gradient (contrast) threshold. Flat regions
 * diffuse freely (noise dissolves) while high-contrast boundaries are barely
 * touched — and the maximum principle keeps values in range. The conductance is
 * read from a precomputed LUT over the squared gradient so the inner loop does no
 * transcendental calls. Per-channel, clamp-to-edge (no-flux) borders, alpha
 * preserved. Pure, deterministic, no GPU.
 */

import { anisotropicDiffusionWasm } from './filtersWasm';
import type { RgbaImage } from './rgbaImage';

export interface AnisotropicOptions {
  /** Diffusion iterations. Clamped >= 1. Default 15. */
  iterations?: number;
  /** Gradient/contrast threshold K: higher = more smoothing across edges. Default 20. */
  kappa?: number;
  /** Step size λ (≤ 0.25 for 4-neighbour stability). Clamped to (0, 0.25]. Default 0.2. */
  lambda?: number;
}

/** Conductance LUT over squared gradient d² ∈ [0, 255²]: g = exp(−d²/K²). */
function conductanceLut(kappa: number): Float32Array {
  const maxD2 = 255 * 255;
  const lut = new Float32Array(maxD2 + 1);
  const invK2 = 1 / (kappa * kappa);
  for (let d2 = 0; d2 <= maxD2; d2 += 1) {
    lut[d2] = Math.exp(-d2 * invK2);
  }
  return lut;
}

function diffuseChannel(
  src: Float32Array,
  width: number,
  height: number,
  iterations: number,
  lambda: number,
  lut: Float32Array,
  visible: Uint8Array,
): Float32Array {
  const maxD2 = lut.length - 1;
  let cur = Float32Array.from(src);
  let nxt = new Float32Array(width * height);
  for (let it = 0; it < iterations; it += 1) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = y * width + x;
        const c = cur[p];
        if (!visible[p]) {
          nxt[p] = c;
          continue;
        }
        // Clamp-to-edge neighbours → out-of-bounds difference is 0 (no flux); so is an
        // alpha-0 neighbour, whose hidden colour must not diffuse into the picture.
        const dn = (y > 0 && visible[p - width] ? cur[p - width] : c) - c;
        const ds = (y < height - 1 && visible[p + width] ? cur[p + width] : c) - c;
        const de = (x < width - 1 && visible[p + 1] ? cur[p + 1] : c) - c;
        const dw = (x > 0 && visible[p - 1] ? cur[p - 1] : c) - c;

        let i;
        i = (dn * dn) | 0;
        const gn = lut[i > maxD2 ? maxD2 : i];
        i = (ds * ds) | 0;
        const gs = lut[i > maxD2 ? maxD2 : i];
        i = (de * de) | 0;
        const ge = lut[i > maxD2 ? maxD2 : i];
        i = (dw * dw) | 0;
        const gw = lut[i > maxD2 ? maxD2 : i];

        nxt[p] = c + lambda * (gn * dn + gs * ds + ge * de + gw * dw);
      }
    }
    const tmp = cur;
    cur = nxt;
    nxt = tmp;
  }
  return cur;
}

/**
 * Apply Perona–Malik anisotropic diffusion. Returns a new image; the input is not
 * mutated and alpha is preserved. Alpha-0 pixels neither diffuse nor receive (like
 * median/bilateral); fully-opaque layers are byte-identical.
 */
export function anisotropicDiffusion(img: RgbaImage, options: AnisotropicOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  const iterations = Math.max(1, Math.floor(options.iterations ?? 15));
  let kappa = options.kappa ?? 20;
  if (!Number.isFinite(kappa) || kappa < 1) kappa = 20; // guard NaN/0 (Math.max(1,NaN) is NaN)
  let lambda = options.lambda ?? 0.2;
  if (!(lambda > 0)) lambda = 0.2;
  if (lambda > 0.25) lambda = 0.25;

  const lut = conductanceLut(kappa);
  // WASM path (same f64 arithmetic and table, same bytes, see diffusion.wasm.test.ts) when loaded; latched per session.
  const fast = anisotropicDiffusionWasm(data, width, height, iterations, lut, lambda);
  if (fast) return { width, height, data: fast };
  const n = width * height;
  const visible = new Uint8Array(n);
  for (let p = 0; p < n; p += 1) visible[p] = data[p * 4 + 3] === 0 ? 0 : 1;

  for (let c = 0; c < 3; c += 1) {
    const channel = new Float32Array(n);
    for (let p = 0; p < n; p += 1) channel[p] = data[p * 4 + c];
    const diffused = diffuseChannel(channel, width, height, iterations, lambda, lut, visible);
    for (let p = 0; p < n; p += 1) {
      if (!visible[p]) continue; // alpha-0 pixels keep their hidden RGB
      let v = Math.round(diffused[p]);
      if (v < 0) v = 0;
      else if (v > 255) v = 255;
      out.data[p * 4 + c] = v;
    }
    // alpha preserved (copied from data in the out constructor).
  }

  return out;
}
