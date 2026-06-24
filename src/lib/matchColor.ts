/**
 * Match Color — statistical colour transfer (Reinhard, Ashikhmin, Gooch & Shirley,
 * "Color Transfer between Images", IEEE CG&A 2001).
 *
 * Re-grades a target image so its colour "feel" matches a reference image, by
 * matching the per-channel mean and standard deviation in the **lαβ** space — a
 * decorrelated, roughly perceptual colour space (Ruderman et al.) where the three
 * axes can be shifted/scaled independently without cross-channel artifacts.
 *
 * Pipeline: RGB → LMS (cone response) → log → lαβ → match (x−μ_src)·(σ_ref/σ_src)
 * + μ_ref per channel → back to RGB. Pure, deterministic, no GPU.
 */

export interface ColorImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

interface Stats {
  mean: [number, number, number];
  std: [number, number, number];
}

const EPS = 1e-4;

/** sRGB byte triple → lαβ. */
function rgbToLab3(r: number, g: number, b: number): [number, number, number] {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  // RGB → LMS (Reinhard's matrix).
  const L = 0.3811 * R + 0.5783 * G + 0.0402 * B;
  const M = 0.1967 * R + 0.7244 * G + 0.0782 * B;
  const S = 0.0241 * R + 0.1288 * G + 0.8444 * B;
  // log (guard against log(0)).
  const lL = Math.log10(L + EPS);
  const lM = Math.log10(M + EPS);
  const lS = Math.log10(S + EPS);
  // LMS(log) → lαβ.
  const l = (lL + lM + lS) / Math.sqrt(3);
  const a = (lL + lM - 2 * lS) / Math.sqrt(6);
  const bb = (lL - lM) / Math.sqrt(2);
  return [l, a, bb];
}

/** lαβ → sRGB byte triple. */
function lab3ToRgb(l: number, a: number, bb: number): [number, number, number] {
  // lαβ → LMS(log) (inverse matrix).
  const lL = l / Math.sqrt(3) + a / Math.sqrt(6) + bb / Math.sqrt(2);
  const lM = l / Math.sqrt(3) + a / Math.sqrt(6) - bb / Math.sqrt(2);
  const lS = l / Math.sqrt(3) - (2 * a) / Math.sqrt(6);
  // exp.
  const L = 10 ** lL - EPS;
  const M = 10 ** lM - EPS;
  const S = 10 ** lS - EPS;
  // LMS → RGB (inverse of Reinhard's matrix).
  const R = 4.4679 * L - 3.5873 * M + 0.1193 * S;
  const G = -1.2186 * L + 2.3809 * M - 0.1624 * S;
  const B = 0.0497 * L - 0.2439 * M + 1.2045 * S;
  const clamp = (v: number) => {
    const x = Math.round(v * 255);
    return x < 0 ? 0 : x > 255 ? 255 : x;
  };
  return [clamp(R), clamp(G), clamp(B)];
}

/**
 * Alpha-weighted mean and std of each lαβ channel. Transparent texels carry
 * arbitrary RGB (straight alpha), so weighting by alpha keeps invisible pixels
 * from polluting the statistics. Falls back to an unweighted pass if the image
 * is fully transparent.
 */
function labStats(data: Uint8ClampedArray, width: number, height: number): Stats {
  const n = width * height;
  const lab = new Float64Array(n * 3);
  const wts = new Float64Array(n);
  let wsum = 0;
  let sl = 0;
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < n; i += 1) {
    const [l, a, b] = rgbToLab3(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    lab[i * 3] = l;
    lab[i * 3 + 1] = a;
    lab[i * 3 + 2] = b;
    const w = data[i * 4 + 3] / 255;
    wts[i] = w;
    wsum += w;
    sl += l * w;
    sa += a * w;
    sb += b * w;
  }
  // Fully transparent → fall back to an equal-weight pass so stats stay defined.
  if (wsum <= EPS) {
    for (let i = 0; i < n; i += 1) wts[i] = 1;
    wsum = n;
    sl = 0;
    sa = 0;
    sb = 0;
    for (let i = 0; i < n; i += 1) {
      sl += lab[i * 3];
      sa += lab[i * 3 + 1];
      sb += lab[i * 3 + 2];
    }
  }
  const ml = sl / wsum;
  const ma = sa / wsum;
  const mb = sb / wsum;
  let vl = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < n; i += 1) {
    const w = wts[i];
    vl += w * (lab[i * 3] - ml) ** 2;
    va += w * (lab[i * 3 + 1] - ma) ** 2;
    vb += w * (lab[i * 3 + 2] - mb) ** 2;
  }
  return {
    mean: [ml, ma, mb],
    std: [Math.sqrt(vl / wsum), Math.sqrt(va / wsum), Math.sqrt(vb / wsum)],
  };
}

/**
 * Recolour `target` so its lαβ mean/std match `reference`. Returns a new image;
 * inputs are not mutated. Alpha is preserved from the target.
 */
export function matchColor(target: ColorImage, reference: ColorImage): ColorImage {
  const { width, height, data } = target;
  const out: ColorImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 1 || height < 1) return out;

  const src = labStats(data, width, height);
  const ref = labStats(reference.data, reference.width, reference.height);

  // Per-channel scale = σ_ref/σ_src (1 when the source channel is flat).
  const scale: [number, number, number] = [
    src.std[0] > EPS ? ref.std[0] / src.std[0] : 1,
    src.std[1] > EPS ? ref.std[1] / src.std[1] : 1,
    src.std[2] > EPS ? ref.std[2] / src.std[2] : 1,
  ];

  for (let i = 0; i < width * height; i += 1) {
    const [l, a, b] = rgbToLab3(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    const nl = (l - src.mean[0]) * scale[0] + ref.mean[0];
    const na = (a - src.mean[1]) * scale[1] + ref.mean[1];
    const nb = (b - src.mean[2]) * scale[2] + ref.mean[2];
    const [r, g, bl] = lab3ToRgb(nl, na, nb);
    out.data[i * 4] = r;
    out.data[i * 4 + 1] = g;
    out.data[i * 4 + 2] = bl;
    // alpha (out.data[i*4+3]) already copied from target.
  }

  return out;
}

/** Exposed for tests: mean luma (0..255) of an image, a quick colour-shift probe. */
export function meanRgb(img: ColorImage): [number, number, number] {
  const n = img.width * img.height;
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < n; i += 1) {
    r += img.data[i * 4];
    g += img.data[i * 4 + 1];
    b += img.data[i * 4 + 2];
  }
  return [r / n, g / n, b / n];
}
