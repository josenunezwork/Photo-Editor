/**
 * XDoG — eXtended Difference-of-Gaussians stylization.
 *
 * Winnemöller, Kyprianidis & Olsen, "XDoG: An eXtended difference-of-Gaussians
 * compendium including advanced image stylization" (Computers & Graphics 2012),
 * building on Winnemöller et al.'s "Real-Time Video Abstraction" (SIGGRAPH 2006).
 *
 * The difference of two Gaussians of the luminance approximates the Laplacian and
 * fires on edges/fine detail while ignoring smooth gradients. The "extended" form
 * scales the wider blur by τ and then runs the response through a soft `tanh`
 * threshold, producing the look of hand-drawn ink / charcoal line art rather than
 * a hard binary edge map (which is what a single Sobel pass — the existing Sketch
 * and Edge Detect ops — gives):
 *
 *     S(x) = (1 + p)·(G_σ ⋆ L)(x) − p·(G_{kσ} ⋆ L)(x)        // sharpened DoG
 *     T(x) = 1                          if S(x) ≥ ε
 *            1 + tanh(φ·(S(x) − ε))      otherwise            // soft ink ramp
 *
 * where L is the luminance in [0,1]. The output is grayscale ink (R=G=B=T·255),
 * alpha preserved. Pure, deterministic, no GPU.
 */

export interface XDoGImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface XDoGOptions {
  /** Base Gaussian sigma in px (fine scale). Clamped >= 0.3. Default 1.2. */
  sigma?: number;
  /** Sigma ratio for the wider blur (kσ). Clamped > 1. Default 1.6. */
  k?: number;
  /** Edge sharpening p: higher = bolder, more contrasty lines. Default 18. */
  sharpen?: number;
  /** Soft-threshold cut ε in [0,1] (luminance level the ink switches at). Default 0.5. */
  epsilon?: number;
  /** tanh ramp slope φ: higher = harder ink edges. Default 12. */
  phi?: number;
}

const REC709 = [0.2126, 0.7152, 0.0722] as const;

/**
 * Build a normalized 1-D Gaussian kernel with radius ceil(3σ).
 */
function gaussianKernel(sigma: number): Float64Array {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float64Array(radius * 2 + 1);
  const inv2s2 = 1 / (2 * sigma * sigma);
  let sum = 0;
  for (let i = -radius; i <= radius; i += 1) {
    const w = Math.exp(-(i * i) * inv2s2);
    kernel[i + radius] = w;
    sum += w;
  }
  for (let i = 0; i < kernel.length; i += 1) kernel[i] /= sum;
  return kernel;
}

/**
 * Separable Gaussian blur of a single-channel field with clamp-to-edge borders.
 */
function blurSeparable(src: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const kernel = gaussianKernel(sigma);
  const radius = (kernel.length - 1) / 2;
  const tmp = new Float32Array(width * height);
  const out = new Float32Array(width * height);

  // Horizontal pass.
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let acc = 0;
      for (let t = -radius; t <= radius; t += 1) {
        let sx = x + t;
        if (sx < 0) sx = 0;
        else if (sx >= width) sx = width - 1;
        acc += src[row + sx] * kernel[t + radius];
      }
      tmp[row + x] = acc;
    }
  }

  // Vertical pass.
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let acc = 0;
      for (let t = -radius; t <= radius; t += 1) {
        let sy = y + t;
        if (sy < 0) sy = 0;
        else if (sy >= height) sy = height - 1;
        acc += tmp[sy * width + x] * kernel[t + radius];
      }
      out[y * width + x] = acc;
    }
  }

  return out;
}

/**
 * Apply XDoG stylization. Returns a new grayscale ink image; the input is not
 * mutated and alpha is preserved.
 */
export function xdog(img: XDoGImage, options: XDoGOptions = {}): XDoGImage {
  const { width, height, data } = img;
  const out: XDoGImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  const sigma = Math.max(0.3, options.sigma ?? 1.2);
  const k = Math.max(1.0001, options.k ?? 1.6);
  const p = options.sharpen ?? 18;
  const epsilon = options.epsilon ?? 0.5;
  const phi = options.phi ?? 12;

  // Luminance field in [0,1] from the sRGB bytes (perceptual luma, matching the
  // rest of the stylization ops which operate directly on sRGB bytes).
  const lum = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const j = i * 4;
    lum[i] = (data[j] * REC709[0] + data[j + 1] * REC709[1] + data[j + 2] * REC709[2]) / 255;
  }

  const g1 = blurSeparable(lum, width, height, sigma);
  const g2 = blurSeparable(lum, width, height, sigma * k);

  for (let i = 0; i < width * height; i += 1) {
    // Sharpened difference of Gaussians.
    const s = (1 + p) * g1[i] - p * g2[i];
    let t: number;
    if (s >= epsilon) {
      t = 1;
    } else {
      t = 1 + Math.tanh(phi * (s - epsilon));
    }
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const v = Math.round(t * 255);
    const j = i * 4;
    out.data[j] = v;
    out.data[j + 1] = v;
    out.data[j + 2] = v;
    // alpha preserved.
  }

  return out;
}
