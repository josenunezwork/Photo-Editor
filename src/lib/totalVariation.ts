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
 */

export interface TVImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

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
 * Apply ROF total-variation denoising. Returns a new image; the input is not
 * mutated and alpha is preserved.
 */
export function totalVariationDenoise(img: TVImage, options: TVOptions = {}): TVImage {
  const { width, height, data } = img;
  const out: TVImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  let lambda = options.lambda ?? 14;
  if (!(lambda > 0)) lambda = 14;
  const iterations = Math.max(1, Math.floor(options.iterations ?? 40));
  const n = width * height;

  for (let c = 0; c < 3; c += 1) {
    const f = new Float32Array(n);
    for (let p = 0; p < n; p += 1) f[p] = data[p * 4 + c];
    const u = denoiseChannel(f, width, height, lambda, iterations);
    for (let p = 0; p < n; p += 1) {
      let v = Math.round(u[p]);
      if (v < 0) v = 0;
      else if (v > 255) v = 255;
      out.data[p * 4 + c] = v;
    }
    // alpha preserved.
  }

  return out;
}
