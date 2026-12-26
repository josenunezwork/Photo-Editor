/**
 * Multi-scale directional ridge field on a downsampled perceptual copy of the photo.
 * Uses fast O(1) separable box-smoothed Hessian curvature (for orientation & scale)
 * paired with a strict two-sided perceptual color check (unlike on both sides in the
 * same way, as in `snapToLine`) so step edges, horizons and shadows produce zero response.
 */
import type { CableImage } from './types';

export interface WorkImage {
  readonly w: number;
  readonly h: number;
  readonly shrink: number;
  /** Luminance [0..255] and opponent chroma channels A (R-G), B (Y-B). */
  readonly l: Float32Array;
  readonly a: Float32Array;
  readonly b: Float32Array;
  /** 1 when opaque, 0 when transparent. */
  readonly opaque: Uint8Array;
}

export interface RidgeField {
  readonly work: WorkImage;
  /** Non-maximum-suppressed ridge strength per working pixel (0 when not a ridge crest). */
  readonly nms: Float32Array;
  /** Unsuppressed ridge strength (used for same-orientation clutter checks). */
  readonly raw: Float32Array;
  /** Unit normal direction across the line at each pixel. */
  readonly nx: Float32Array;
  readonly ny: Float32Array;
  /** Estimated half-width in working pixels. */
  readonly halfWidth: Float32Array;
  /** Polarity: +1 dark ridge, -1 light ridge, 2 chroma-dominant ridge. */
  readonly sign: Int8Array;
}

/** Target long edge for the working pyramid: 24 MP (6000x4000) runs at 1200x800 (shrink=5) in ~350-550ms. */
const TARGET_WORK_EDGE = 1200;

/** Downsamples RGBA photo into perceptual L, A, B planes using exact box averaging so 1.5px wires are never skipped. */
export function buildWorkImage(image: CableImage): WorkImage {
  const { width, height, data } = image;
  const maxDim = Math.max(width, height);
  const shrink = maxDim > TARGET_WORK_EDGE ? Math.ceil(maxDim / TARGET_WORK_EDGE) : 1;
  const w = Math.floor(width / shrink);
  const h = Math.floor(height / shrink);
  const n = w * h;
  const l = new Float32Array(n);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  const opaque = new Uint8Array(n);

  if (shrink === 1) {
    for (let p = 0, q = 0; p < n; p += 1, q += 4) {
      if (data[q + 3]! < 245) continue;
      const r = data[q]!, g = data[q + 1]!, bl = data[q + 2]!;
      opaque[p] = 1;
      l[p] = 0.299 * r + 0.587 * g + 0.114 * bl;
      a[p] = (r - g) * 0.7;
      b[p] = (0.5 * (r + g) - bl) * 0.6;
    }
    return { w, h, shrink, l, a, b, opaque };
  }

  const inv = 1 / (shrink * shrink);
  const rowStride = width * 4;
  for (let y = 0; y < h; y += 1) {
    const yBase = y * shrink;
    const dstRow = y * w;
    for (let x = 0; x < w; x += 1) {
      const xBase = x * shrink * 4;
      let sr = 0, sg = 0, sb = 0, sa = 0;
      for (let dy = 0; dy < shrink; dy += 1) {
        let q = (yBase + dy) * rowStride + xBase;
        for (let dx = 0; dx < shrink; dx += 1, q += 4) {
          sr += data[q]!;
          sg += data[q + 1]!;
          sb += data[q + 2]!;
          sa += data[q + 3]!;
        }
      }
      const p = dstRow + x;
      if (sa * inv < 245) continue;
      const r = sr * inv, g = sg * inv, bl = sb * inv;
      opaque[p] = 1;
      l[p] = 0.299 * r + 0.587 * g + 0.114 * bl;
      a[p] = (r - g) * 0.7;
      b[p] = (0.5 * (r + g) - bl) * 0.6;
    }
  }
  return { w, h, shrink, l, a, b, opaque };
}

/** O(1)-per-pixel separable horizontal then vertical box blur of radius `rad`. */
function boxBlurPass(src: Float32Array, tmp: Float32Array, dst: Float32Array, w: number, h: number, rad: number): void {
  const inv = 1 / (rad * 2 + 1);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let sum = src[row]! * (rad + 1);
    for (let x = 1; x <= rad; x += 1) sum += src[row + (x < w ? x : w - 1)]!;
    for (let x = 0; x < w; x += 1) {
      tmp[row + x] = sum * inv;
      const addIdx = x + rad + 1 < w ? x + rad + 1 : w - 1;
      const subIdx = x - rad > 0 ? x - rad : 0;
      sum += src[row + addIdx]! - src[row + subIdx]!;
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = tmp[x]! * (rad + 1);
    for (let y = 1; y <= rad; y += 1) sum += tmp[(y < h ? y : h - 1) * w + x]!;
    for (let y = 0; y < h; y += 1) {
      dst[y * w + x] = sum * inv;
      const addY = y + rad + 1 < h ? y + rad + 1 : h - 1;
      const subY = y - rad > 0 ? y - rad : 0;
      sum += tmp[addY * w + x]! - tmp[subY * w + x]!;
    }
  }
}

/** 3-tap binomial smooth [0.25, 0.5, 0.25] for the finest scale so 1.5-2px lines keep sharp crests. */
function binomialSmooth(src: Float32Array, tmp: Float32Array, dst: Float32Array, w: number, h: number): void {
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    tmp[row] = 0.75 * src[row]! + 0.25 * src[row + (w > 1 ? 1 : 0)]!;
    for (let x = 1; x < w - 1; x += 1) tmp[row + x] = 0.25 * src[row + x - 1]! + 0.5 * src[row + x]! + 0.25 * src[row + x + 1]!;
    if (w > 1) tmp[row + w - 1] = 0.25 * src[row + w - 2]! + 0.75 * src[row + w - 1]!;
  }
  for (let x = 0; x < w; x += 1) {
    dst[x] = 0.75 * tmp[x]! + 0.25 * tmp[(h > 1 ? 1 : 0) * w + x]!;
    for (let y = 1; y < h - 1; y += 1) dst[y * w + x] = 0.25 * tmp[(y - 1) * w + x]! + 0.5 * tmp[y * w + x]! + 0.25 * tmp[(y + 1) * w + x]!;
    if (h > 1) dst[(h - 1) * w + x] = 0.25 * tmp[(h - 2) * w + x]! + 0.75 * tmp[(h - 1) * w + x]!;
  }
}

function smoothPlane(src: Float32Array, tmp: Float32Array, dst: Float32Array, w: number, h: number, sigma: number): void {
  if (sigma < 1.0) {
    binomialSmooth(src, tmp, dst, w, h);
    return;
  }
  const rad = Math.max(1, Math.round(sigma * 0.9));
  boxBlurPass(src, tmp, dst, w, h, rad);
  if (sigma >= 1.5) boxBlurPass(dst, tmp, dst, w, h, Math.max(1, Math.round(sigma * 0.75)));
}

/** Bilinear sample of a working plane at clamped fractional coordinates. */
function sampleBilinear(plane: Float32Array, w: number, h: number, fx: number, fy: number): number {
  const x = fx < 0 ? 0 : fx > w - 1.001 ? w - 1.001 : fx;
  const y = fy < 0 ? 0 : fy > h - 1.001 ? h - 1.001 : fy;
  const x0 = x | 0, y0 = y | 0, tx = x - x0, ty = y - y0;
  const p = y0 * w + x0;
  const top = plane[p]! + (plane[p + 1]! - plane[p]!) * tx;
  const bot = plane[p + w]! + (plane[p + w + 1]! - plane[p + w]!) * tx;
  return top + (bot - top) * ty;
}

/**
 * Computes the multi-scale ridge field covering original cable widths 1.5..24 px.
 * At each scale, the Hessian detects elongated ridges; only candidate crest pixels are checked
 * for symmetric two-sided color contrast against left/right surroundings.
 */
export function computeRidgeField(work: WorkImage): RidgeField {
  const { w, h, shrink, l, a, b, opaque } = work;
  const n = w * h;
  const raw = new Float32Array(n);
  const nxArr = new Float32Array(n);
  const nyArr = new Float32Array(n);
  const halfWidth = new Float32Array(n);
  const signArr = new Int8Array(n);

  // Geometric scale ladder in working pixels covering full-res cable half-widths 0.75px..12.5px.
  const maxSigma = Math.max(2.0, 12.5 / shrink);
  const sigmas: number[] = [];
  for (let s = 0.75; s <= maxSigma * 1.15; s = Math.max(s + 0.55, s * 1.65)) {
    sigmas.push(s);
    if (s >= maxSigma) break;
  }

  const tmp = new Float32Array(n);
  const sl = new Float32Array(n);
  const sa = new Float32Array(n);
  const sb = new Float32Array(n);

  // Thin 1.5-2px wires at high shrink are attenuated by ~width/shrink in the box average.
  const minHessian = shrink >= 4 ? 5.5 : shrink >= 3 ? 6.5 : 8.5;
  const minContrast = shrink >= 4 ? 4.8 : shrink >= 3 ? 5.8 : 7.5;

  for (const sigma of sigmas) {
    smoothPlane(l, tmp, sl, w, h, sigma);
    smoothPlane(a, tmp, sa, w, h, sigma);
    smoothPlane(b, tmp, sb, w, h, sigma);

    const step = Math.max(1, Math.round(sigma * 0.95));
    const sideDist = Math.max(2.0, sigma * 2.0 + 1.0);
    const farDist = sideDist + Math.max(2.0, sigma * 1.1);
    const farDist2 = farDist + Math.max(2.6, sigma * 2.2);
    const margin = Math.ceil(farDist) + 1;
    const stepRow = step * w;
    const useSmooth = sigma >= 2.0;
    const pL = useSmooth ? sl : l, pA = useSmooth ? sa : a, pB = useSmooth ? sb : b;

    for (let y = margin; y < h - margin; y += 1) {
      const row = y * w;
      for (let x = margin; x < w - margin; x += 1) {
        const p = row + x;
        if (!opaque[p]) continue;

        const l0 = sl[p]!;
        let dxx = sl[p + step]! - 2 * l0 + sl[p - step]!;
        let dyy = sl[p + stepRow]! - 2 * l0 + sl[p - stepRow]!;
        let dxy = 0.25 * (sl[p + stepRow + step]! - sl[p + stepRow - step]! - sl[p - stepRow + step]! + sl[p - stepRow - step]!);
        let tr = dxx + dyy;
        let diff = dxx - dyy;
        let disc = Math.sqrt(diff * diff + 4 * dxy * dxy);
        let lam1 = Math.abs(tr + disc) >= Math.abs(tr - disc) ? 0.5 * (tr + disc) : 0.5 * (tr - disc);
        let lam2 = tr - lam1;
        let bestMag = Math.abs(lam1);
        let chSign = lam1 > 0 ? 1 : -1;

        // Only evaluate chroma Hessians when luminance curvature is modest (catches equiluminant colored cables at low cost).
        if (bestMag < minHessian * 2.2) {
          const a0 = sa[p]!;
          const adxx = sa[p + step]! - 2 * a0 + sa[p - step]!;
          const adyy = sa[p + stepRow]! - 2 * a0 + sa[p - stepRow]!;
          const adxy = 0.25 * (sa[p + stepRow + step]! - sa[p + stepRow - step]! - sa[p - stepRow + step]! + sa[p - stepRow - step]!);
          const atr = adxx + adyy, adiff = adxx - adyy;
          const adisc = Math.sqrt(adiff * adiff + 4 * adxy * adxy);
          const alam1 = Math.abs(atr + adisc) >= Math.abs(atr - adisc) ? 0.5 * (atr + adisc) : 0.5 * (atr - adisc);
          if (Math.abs(alam1) * 1.15 > bestMag) {
            dxx = adxx; dyy = adyy; dxy = adxy; tr = atr; diff = adiff; disc = adisc;
            lam1 = alam1; lam2 = atr - alam1; bestMag = Math.abs(alam1) * 1.15; chSign = 2;
          }

          const b0 = sb[p]!;
          const bdxx = sb[p + step]! - 2 * b0 + sb[p - step]!;
          const bdyy = sb[p + stepRow]! - 2 * b0 + sb[p - stepRow]!;
          const bdxy = 0.25 * (sb[p + stepRow + step]! - sb[p + stepRow - step]! - sb[p - stepRow + step]! + sb[p - stepRow - step]!);
          const btr = bdxx + bdyy, bdiff = bdxx - bdyy;
          const bdisc = Math.sqrt(bdiff * bdiff + 4 * bdxy * bdxy);
          const blam1 = Math.abs(btr + bdisc) >= Math.abs(btr - bdisc) ? 0.5 * (btr + bdisc) : 0.5 * (btr - bdisc);
          if (Math.abs(blam1) * 1.15 > bestMag) {
            dxx = bdxx; dyy = bdyy; dxy = bdxy; tr = btr; diff = bdiff; disc = bdisc;
            lam1 = blam1; lam2 = btr - blam1; bestMag = Math.abs(blam1) * 1.15; chSign = 2;
          }
        }

        if (bestMag < minHessian || Math.abs(lam2) > 0.46 * Math.abs(lam1)) continue;

        let nx: number, ny: number;
        if (Math.abs(dxy) > 1e-6) {
          const vx = lam1 - dyy;
          const invLen = 1 / (Math.sqrt(vx * vx + dxy * dxy) || 1);
          nx = vx * invLen; ny = dxy * invLen;
        } else if (Math.abs(dxx) >= Math.abs(dyy)) {
          nx = 1; ny = 0;
        } else {
          nx = 0; ny = 1;
        }

        // Strict two-sided perceptual check (unlike on both sides in the same direction).
        const c0L = pL[p]!, c0A = pA[p]!, c0B = pB[p]!;
        const lx = x - nx * sideDist, ly = y - ny * sideDist;
        const rx = x + nx * sideDist, ry = y + ny * sideDist;
        const clL = sampleBilinear(pL, w, h, lx, ly), clA = sampleBilinear(pA, w, h, lx, ly), clB = sampleBilinear(pB, w, h, lx, ly);
        const crL = sampleBilinear(pL, w, h, rx, ry), crA = sampleBilinear(pA, w, h, rx, ry), crB = sampleBilinear(pB, w, h, rx, ry);

        const vlL = c0L - clL, vlA = c0A - clA, vlB = c0B - clB;
        const vrL = c0L - crL, vrA = c0A - crA, vrB = c0B - crB;
        const dot = vlL * vrL + vlA * vrA + vlB * vrB;
        if (dot <= 0) continue;

        const mL = Math.sqrt(vlL * vlL + vlA * vlA + vlB * vlB);
        const mR = Math.sqrt(vrL * vrL + vrA * vrA + vrB * vrB);
        const cosAlign = dot / Math.max(1e-6, mL * mR);
        if (cosAlign < 0.35) continue;

        let resp = (mL < mR ? mL : mR) * cosAlign;
        if (resp < minContrast) continue;

        // Far surround check eliminates step-edge lobes and harsh bevels immediately.
        // If `farDist` lands on a closely-spaced parallel wire, also probe `farDist2` past it:
        // a step edge stays dark/bright at both distances, while a thin neighbor wire clears at `farDist2`.
        let flL = sampleBilinear(sl, w, h, x - nx * farDist, y - ny * farDist);
        let flA = sampleBilinear(sa, w, h, x - nx * farDist, y - ny * farDist);
        let flB = sampleBilinear(sb, w, h, x - nx * farDist, y - ny * farDist);
        let frL = sampleBilinear(sl, w, h, x + nx * farDist, y + ny * farDist);
        let frA = sampleBilinear(sa, w, h, x + nx * farDist, y + ny * farDist);
        let frB = sampleBilinear(sb, w, h, x + nx * farDist, y + ny * farDist);
        let fvlL = c0L - flL, fvlA = c0A - flA, fvlB = c0B - flB;
        let fvrL = c0L - frL, fvrA = c0A - frA, fvrB = c0B - frB;
        let fmL = Math.sqrt(fvlL * fvlL + fvlA * fvlA + fvlB * fvlB);
        let fmR = Math.sqrt(fvrL * fvrL + fvrA * fvrA + fvrB * fvrB);
        if (sigma <= 1.8 && (fvlL * fvrL + fvlA * fvrA + fvlB * fvrB <= 0 || (fmL < fmR ? fmL : fmR) < minContrast * 0.65)) {
          const fl2L = sampleBilinear(sl, w, h, x - nx * farDist2, y - ny * farDist2);
          const fl2A = sampleBilinear(sa, w, h, x - nx * farDist2, y - ny * farDist2);
          const fl2B = sampleBilinear(sb, w, h, x - nx * farDist2, y - ny * farDist2);
          const fr2L = sampleBilinear(sl, w, h, x + nx * farDist2, y + ny * farDist2);
          const fr2A = sampleBilinear(sa, w, h, x + nx * farDist2, y + ny * farDist2);
          const fr2B = sampleBilinear(sb, w, h, x + nx * farDist2, y + ny * farDist2);
          const nvlL = c0L - fl2L, nvlA = c0A - fl2A, nvlB = c0B - fl2B;
          const nvrL = c0L - fr2L, nvrA = c0A - fr2A, nvrB = c0B - fr2B;
          if (nvlL * vlL + nvlA * vlA + nvlB * vlB > 0 && Math.hypot(nvlL, nvlA, nvlB) > fmL) {
            flL = fl2L; flA = fl2A; flB = fl2B; fvlL = nvlL; fvlA = nvlA; fvlB = nvlB; fmL = Math.hypot(nvlL, nvlA, nvlB);
          }
          if (nvrL * vrL + nvrA * vrA + nvrB * vrB > 0 && Math.hypot(nvrL, nvrA, nvrB) > fmR) {
            frL = fr2L; frA = fr2A; frB = fr2B; fvrL = nvrL; fvrA = nvrA; fvrB = nvrB; fmR = Math.hypot(nvrL, nvrA, nvrB);
          }
        }
        if (fvlL * fvrL + fvlA * fvrA + fvlB * fvrB <= 0) continue;
        if ((fmL < fmR ? fmL : fmR) < minContrast * 0.65) continue;

        const dl = flL - frL, da = flA - frA, db = flB - frB;
        const bgDiff = Math.sqrt(dl * dl + da * da + db * db);
        const symWeight = bgDiff <= resp * 0.7 ? 1 : Math.max(0.15, 1 - (bgDiff - resp * 0.7) / (resp * 1.4));
        resp *= symWeight;
        if (resp < minContrast) continue;

        const prev = raw[p]!;
        if (prev === 0 || resp > prev * 1.05) {
          raw[p] = resp;
          nxArr[p] = nx;
          nyArr[p] = ny;
          halfWidth[p] = Math.max(0.5, sigma * 1.1);
          const lumAvg = 0.5 * (vlL + vrL);
          signArr[p] = Math.abs(lumAvg) >= resp * 0.45 ? (lumAvg < 0 ? 1 : -1) : (chSign === 2 ? 2 : (lumAvg < 0 ? 1 : -1));
        }
      }
    }
  }

  // Non-maximum suppression along each pixel's normal to obtain 1-pixel ridge crests.
  const nms = new Float32Array(n);
  for (let y = 2; y < h - 2; y += 1) {
    const row = y * w;
    for (let x = 2; x < w - 2; x += 1) {
      const p = row + x;
      const v = raw[p]!;
      if (v <= 0) continue;
      const nx = nxArr[p]!, ny = nyArr[p]!;
      const stepN = Math.max(1, Math.min(2, halfWidth[p]! * 0.6));
      const aVal = sampleBilinear(raw, w, h, x + nx * stepN, y + ny * stepN);
      const bVal = sampleBilinear(raw, w, h, x - nx * stepN, y - ny * stepN);
      if (v >= aVal * 0.99 && v >= bVal * 0.99) nms[p] = v;
    }
  }

  return { work, nms, raw, nx: nxArr, ny: nyArr, halfWidth, sign: signArr };
}
