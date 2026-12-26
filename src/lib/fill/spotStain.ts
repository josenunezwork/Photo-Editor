/**
 * Translucent stain removal for round/oval clicks and selected blotches (coffee, tea, wine, water, oil).
 *
 * A translucent stain attenuates light multiplicatively in linear transmittance space:
 *   I_stained,c = I_clean,c · (1 − α(x, y) · a_c)
 * where `a_c >= 0` is the stain's unit absorption tint and `α(x, y) >= 0` varies smoothly relative to
 * pixel-scale grain/weave. Because `(1 − T_c)` is strictly rank-1 in `α` from `α = 0` to `α = 1`,
 * recovering `α` from the illumination-invariant channel ratios `r_c = T_c / mean(T)` eliminates both
 * curved-surface lighting bias and log-space rim halos. Opaque marks (lamps, paint, stickers,
 * transparent holes, or objects crossing the hole border) fail the checks and return `null`.
 */
import { FILL_HOLE, FILL_KNOWN, spanSurface, type TextureFillImage } from './textureFill';
import type { TextureFillNative } from './textureFillWasm';

const LOG = Float32Array.from({ length: 256 }, (_, v) => Math.log(Math.max(v, 8)));

const MIN_HOLE_PIXELS = 80;
const MAX_HOLE_PIXELS = 450_000;
const MIN_PEAK_ALPHA = 0.14;
const MAX_MEAN_ALPHA = 1.05;
const MIN_RANK1_FIT = 0.65;
const MIN_ROUGH_RATIO = 0.65;
const MAX_ROUGH_RATIO = 1.5;

function medianOf(values: Float32Array, count: number): number {
  if (count <= 0) return 0;
  return values.subarray(0, count).sort()[count >> 1]!;
}

/** Masked separable box blur that averages only over `mask` pixels so hole boundaries never pull toward zero. */
function maskedBoxBlur(src: Float32Array, mask: Uint8Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const tmpMask = new Uint8Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      if (!mask[row + x]) continue;
      let s = 0, n = 0;
      for (let dx = -r; dx <= r; dx += 1) {
        const u = x + dx;
        if (u >= 0 && u < w && mask[row + u]) { s += src[row + u]!; n += 1; }
      }
      if (n > 0) { tmp[row + x] = s / n; tmpMask[row + x] = 1; }
    }
  }
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = y * w + x;
      if (!mask[idx]) continue;
      let s = 0, n = 0;
      for (let dy = -r; dy <= r; dy += 1) {
        const v = y + dy;
        if (v >= 0 && v < h && tmpMask[v * w + x]) { s += tmp[v * w + x]!; n += 1; }
      }
      if (n > 0) out[idx] = s / n;
    }
  }
  return out;
}

/**
 * Removes a translucent multiplicative stain inside `FILL_HOLE`, returning the restored RGBA buffer.
 * Returns `null` whenever the hole holds transparent pixels, an opaque object, paint drop, blemish, or strong edge structure.
 */
export function removeSpotStain(
  image: TextureFillImage,
  roles: Uint8Array,
  native?: TextureFillNative | null,
): Uint8ClampedArray | null {
  const { width, height, data } = image;
  let x0 = width, y0 = height, x1 = -1, y1 = -1, holePixels = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (roles[row + x] !== FILL_HOLE) continue;
      // Transparent or semi-transparent hole pixels have no real stain underneath; let texture/smooth fill replace them.
      if (data[(row + x) * 4 + 3]! < 255) return null;
      holePixels += 1;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (holePixels < MIN_HOLE_PIXELS || holePixels > MAX_HOLE_PIXELS) return null;

  const pad = Math.min(24, Math.max(8, Math.round(Math.max(x1 - x0, y1 - y0) * 0.22)));
  const bx0 = Math.max(0, x0 - pad);
  const by0 = Math.max(0, y0 - pad);
  const bx1 = Math.min(width - 1, x1 + pad);
  const by1 = Math.min(height - 1, y1 + pad);
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;

  // Build smooth harmonic RGB surface across the hole from its known opaque surround.
  const shrink = bw * bh > 800_000 ? 4 : bw * bh > 260_000 ? 2 : 1;
  const sw = Math.ceil(bw / shrink);
  const sh = Math.ceil(bh / shrink);
  const bg = new Float64Array(sw * sh * 3);
  const bgCount = new Uint16Array(sw * sh);
  const free = new Uint8Array(sw * sh).fill(1);
  const meanBg = [0, 0, 0];
  let knownCells = 0;
  for (let y = by0; y <= by1; y += 1) {
    const sy = ((y - by0) / shrink) | 0;
    for (let x = bx0; x <= bx1; x += 1) {
      const p = y * width + x;
      const o = p * 4;
      if (roles[p] !== FILL_KNOWN || data[o + 3]! < 255) continue;
      const sx = ((x - bx0) / shrink) | 0;
      const cell = sy * sw + sx;
      bg[cell * 3] = bg[cell * 3]! + Math.max(8, data[o]!);
      bg[cell * 3 + 1] = bg[cell * 3 + 1]! + Math.max(8, data[o + 1]!);
      bg[cell * 3 + 2] = bg[cell * 3 + 2]! + Math.max(8, data[o + 2]!);
      bgCount[cell] = bgCount[cell]! + 1;
    }
  }

  for (let k = 0; k < sw * sh; k += 1) {
    if (bgCount[k]! === 0) continue;
    free[k] = 0;
    knownCells += 1;
    for (let c = 0; c < 3; c += 1) {
      const v = bg[k * 3 + c]! / bgCount[k]!;
      bg[k * 3 + c] = v;
      meanBg[c] = meanBg[c]! + v;
    }
  }
  if (knownCells < 24) return null;
  for (let c = 0; c < 3; c += 1) meanBg[c] = meanBg[c]! / knownCells;
  for (let k = 0; k < sw * sh; k += 1) {
    if (!free[k]) continue;
    for (let c = 0; c < 3; c += 1) bg[k * 3 + c] = meanBg[c]!;
  }
  spanSurface(bg, free, sw, sh, native);

  const sampleBg = (x: number, y: number, c: number): number => {
    const gx = Math.max(0, Math.min(sw - 1, (x - bx0 + 0.5) / shrink - 0.5));
    const gy = Math.max(0, Math.min(sh - 1, (y - by0 + 0.5) / shrink - 0.5));
    const ix = gx | 0, iy = gy | 0;
    const jx = Math.min(sw - 1, ix + 1), jy = Math.min(sh - 1, iy + 1);
    const fx = gx - ix, fy = gy - iy;
    const top = bg[(iy * sw + ix) * 3 + c]! * (1 - fx) + bg[(iy * sw + jx) * 3 + c]! * fx;
    const bot = bg[(jy * sw + ix) * 3 + c]! * (1 - fx) + bg[(jy * sw + jx) * 3 + c]! * fx;
    return Math.max(8, top * (1 - fy) + bot * fy);
  };

  // Compute linear transmittance T_c = I_c / B_c and opacity loss L_c = 1 - T_c inside the hole.
  const tR = new Float32Array(bw * bh);
  const tG = new Float32Array(bw * bh);
  const tB = new Float32Array(bw * bh);
  const isHole = new Uint8Array(bw * bh);
  let sumR = 0, sumG = 0, sumB = 0, absorbCount = 0, brightenCount = 0;
  for (let y = by0; y <= by1; y += 1) {
    for (let x = bx0; x <= bx1; x += 1) {
      const p = y * width + x;
      if (roles[p] !== FILL_HOLE) continue;
      const idx = (y - by0) * bw + (x - bx0);
      isHole[idx] = 1;
      const o = p * 4;
      const tr = data[o]! / sampleBg(x, y, 0);
      const tg = data[o + 1]! / sampleBg(x, y, 1);
      const tb = data[o + 2]! / sampleBg(x, y, 2);
      tR[idx] = tr; tG[idx] = tg; tB[idx] = tb;
      const lr = 1 - tr, lg = 1 - tg, lb = 1 - tb;
      const meanL = (lr + lg + lb) / 3;
      if (meanL > 0.05) {
        sumR += lr; sumG += lg; sumB += lb; absorbCount += 1;
      } else if (meanL < -0.15) {
        brightenCount += 1;
      }
    }
  }
  // A stain absorbs light; any substantial bright highlight (specular lamp dome, chalk, white sticker) rejects.
  if (absorbCount < holePixels * 0.14 || brightenCount > absorbCount * 0.25) return null;
  const aNorm = Math.hypot(sumR, sumG, sumB);
  if (aNorm < 1e-6) return null;
  const aR = sumR / aNorm, aG = sumG / aNorm, aB = sumB / aNorm;
  if (Math.min(aR, aG, aB) < -0.05) return null;

  // Solve per-pixel stain opacity `alpha` from transmittance loss. For chromatic stains, derive `alpha`
  // from illumination-invariant channel ratios `r_c = T_c / mean(T)` so curved lighting and rim shadows cancel cleanly.
  const aMean = (aR + aG + aB) / 3;
  const aChromaSq = (aR - aMean) ** 2 + (aG - aMean) ** 2 + (aB - aMean) ** 2;
  const useRatioAlpha = aChromaSq > 0.012;
  const maxA = Math.max(aR, aG, aB);
  const alphaCap = 0.88 / Math.max(0.1, maxA);
  const rawAlpha = new Float32Array(bw * bh);
  let coreCount = 0, fitSignal = 0, fitResid = 0, meanCore = 0, peakAlpha = 0;
  for (let i = 0; i < bw * bh; i += 1) {
    if (!isHole[i]) continue;
    const tr = tR[i]!, tg = tG[i]!, tb = tB[i]!;
    const lr = 1 - tr, lg = 1 - tg, lb = 1 - tb;
    const aAll = Math.max(0, lr * aR + lg * aG + lb * aB);
    let al = aAll;
    if (useRatioAlpha) {
      const tm = (tr + tg + tb) / 3;
      if (tm > 1e-3) {
        const rr = tr / tm, rg = tg / tm, rb = tb / tm;
        const ur = aR - rr * aMean, ug = aG - rg * aMean, ub = aB - rb * aMean;
        const den = ur * ur + ug * ug + ub * ub;
        if (den > 1e-5) {
          const aRatio = Math.max(0, (ur * (1 - rr) + ug * (1 - rg) + ub * (1 - rb)) / den);
          const headroom = aChromaSq > 0.03 ? 0.65 : 0.35;
          al = Math.min(aRatio, aAll + headroom);
        }
      }
    }
    al = Math.min(alphaCap, al);
    rawAlpha[i] = al;
    if (al > peakAlpha) peakAlpha = al;
    if (al > 0.08) {
      coreCount += 1;
      meanCore += al;
      fitSignal += lr * lr + lg * lg + lb * lb;
      const errR = lr - al * aR, errG = lg - al * aG, errB = lb - al * aB;
      fitResid += errR * errR + errG * errG + errB * errB;
    }
  }
  if (coreCount < Math.max(30, holePixels * 0.1) || peakAlpha < MIN_PEAK_ALPHA) return null;
  meanCore /= coreCount;
  if (meanCore > MAX_MEAN_ALPHA) return null;
  const rank1Explained = fitSignal > 0 ? 1 - fitResid / fitSignal : 0;
  if (rank1Explained < MIN_RANK1_FIT) return null;

  const alpha = maskedBoxBlur(rawAlpha, isHole, bw, bh, 2);

  // Verify multiplicative texture survival and reject opaque fixtures, dark objects, or edges exiting the hole.
  const aSafe = [Math.max(0, aR), Math.max(0, aG), Math.max(0, aB)] as const;
  const logLuma = (x: number, y: number, lift: boolean): number => {
    const o = (y * width + x) * 4;
    if (!lift) return (LOG[data[o]!]! + LOG[data[o + 1]!]! + LOG[data[o + 2]!]!) / 3;
    const al = alpha[(y - by0) * bw + (x - bx0)]!;
    const r = Math.min(255, data[o]! / Math.max(0.18, 1 - al * aSafe[0]));
    const g = Math.min(255, data[o + 1]! / Math.max(0.18, 1 - al * aSafe[1]));
    const b = Math.min(255, data[o + 2]! / Math.max(0.18, 1 - al * aSafe[2]));
    return (Math.log(Math.max(8, r)) + Math.log(Math.max(8, g)) + Math.log(Math.max(8, b))) / 3;
  };
  const insideRough = new Float32Array(coreCount + 16);
  const outsideRough = new Float32Array(bw * bh);
  const insideGrad = new Float32Array(holePixels + 16);
  const outsideGrad = new Float32Array(bw * bh);
  let inN = 0, outN = 0, inGradN = 0, outGradN = 0, borderAlphaSum = 0, borderHighN = 0, borderN = 0, coreDarkPixels = 0;
  let recoveredResid = 0;
  for (let y = Math.max(1, by0 + 1); y < Math.min(height - 1, by1); y += 1) {
    for (let x = Math.max(1, bx0 + 1); x < Math.min(width - 1, bx1); x += 1) {
      const p = y * width + x;
      const idx = (y - by0) * bw + (x - bx0);
      if (roles[p] === FILL_HOLE) {
        const al = alpha[idx]!;
        if (roles[p - 1] === FILL_KNOWN || roles[p + 1] === FILL_KNOWN || roles[p - width] === FILL_KNOWN || roles[p + width] === FILL_KNOWN) {
          borderAlphaSum += al; borderN += 1;
          if (al > meanCore * 0.55) borderHighN += 1;
        }
        const gx = logLuma(x + 1, y, false) - logLuma(x - 1, y, false);
        const gy = logLuma(x, y + 1, false) - logLuma(x, y - 1, false);
        if (inGradN < insideGrad.length) insideGrad[inGradN++] = Math.hypot(gx, gy);
        if (al > meanCore * 0.45 && inN < insideRough.length) {
          const o = p * 4;
          if (Math.min(data[o]!, data[o + 1]!, data[o + 2]!) < 22) coreDarkPixels += 1;
          const here = logLuma(x, y, true);
          const nbr = 0.25 * (logLuma(x - 1, y, true) + logLuma(x + 1, y, true) + logLuma(x, y - 1, true) + logLuma(x, y + 1, true));
          insideRough[inN++] = Math.abs(here - nbr);
          recoveredResid += Math.abs((1 - tR[idx]!) - al * aR) + Math.abs((1 - tG[idx]!) - al * aG) + Math.abs((1 - tB[idx]!) - al * aB);
        }
      } else if (roles[p] === FILL_KNOWN && outN < outsideRough.length) {
        const here = logLuma(x, y, false);
        const nbr = 0.25 * (logLuma(x - 1, y, false) + logLuma(x + 1, y, false) + logLuma(x, y - 1, false) + logLuma(x, y + 1, false));
        outsideRough[outN++] = Math.abs(here - nbr);
        const gx = logLuma(x + 1, y, false) - logLuma(x - 1, y, false);
        const gy = logLuma(x, y + 1, false) - logLuma(x, y - 1, false);
        if (outGradN < outsideGrad.length) outsideGrad[outGradN++] = Math.hypot(gx, gy);
      }
    }
  }
  if (inN < 20 || outN < 40 || coreDarkPixels > inN * 0.18) return null;
  if (inGradN > 20 && outGradN > 20) {
    const p95In = insideGrad.subarray(0, inGradN).sort()[Math.floor(inGradN * 0.95)]!;
    const p95Out = outsideGrad.subarray(0, outGradN).sort()[Math.floor(outGradN * 0.95)]!;
    if (p95In > p95Out * 1.9 + 0.08) return null;
  }
  if (recoveredResid / (inN * 3) > 0.30) return null;
  const medIn = medianOf(insideRough, inN);
  const medOut = medianOf(outsideRough, outN);
  const roughRatio = (medIn + 0.004) / (medOut + 0.004);
  if (roughRatio < MIN_ROUGH_RATIO || roughRatio > MAX_ROUGH_RATIO) return null;
  if (borderN > 0 && (borderAlphaSum / borderN > meanCore * 0.85 || borderHighN > borderN * 0.3)) return null;

  const out = new Uint8ClampedArray(data);
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const p = y * width + x;
      if (roles[p] !== FILL_HOLE) continue;
      const al = alpha[(y - by0) * bw + (x - bx0)]!;
      if (al <= 0.002) continue;
      const o = p * 4;
      for (let c = 0; c < 3; c += 1) {
        const trans = Math.max(0.18, 1 - al * aSafe[c]);
        out[o + c] = Math.round(data[o + c]! / trans);
      }
    }
  }
  return out;
}
