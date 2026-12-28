import { REC709, type RgbaImage } from './rgbaImage';
import { maxFilterSeparable, minFilterSeparable } from './scalarFieldFilter';

const [RED, GREEN, BLUE] = REC709;

export interface IlluminationGrid {
  readonly width: number;
  readonly height: number;
  readonly r: Float32Array;
  readonly g: Float32Array;
  readonly b: Float32Array;
}

export interface DownsampledRgbGrid {
  readonly width: number;
  readonly height: number;
  readonly r: Float32Array;
  readonly g: Float32Array;
  readonly b: Float32Array;
}

/**
 * Block-averages `img` onto an RGB grid of at most `maxEdge` on its long side so dust specks or single ink dots on
 * 24 MP scans never flip a cell's reading.
 */
export function downsampleRgbBox(img: RgbaImage, maxEdge: number, minEdge = 4): DownsampledRgbGrid {
  const { width, height, data } = img;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const w = Math.max(minEdge, Math.round(width * scale));
  const h = Math.max(minEdge, Math.round(height * scale));
  const cells = w * h;

  const r = new Float32Array(cells);
  const g = new Float32Array(cells);
  const b = new Float32Array(cells);
  const cnt = new Float32Array(cells);

  const sx = Math.max(1, Math.floor(width / w / 4));
  const sy = Math.max(1, Math.floor(height / h / 4));
  for (let y = sy >> 1; y < height; y += sy) {
    const row = Math.min(h - 1, Math.floor((y * h) / height)) * w;
    const srcRow = y * width;
    for (let x = sx >> 1; x < width; x += sx) {
      const i = (srcRow + x) * 4;
      const c = row + Math.min(w - 1, Math.floor((x * w) / width));
      r[c]! += data[i]!;
      g[c]! += data[i + 1]!;
      b[c]! += data[i + 2]!;
      cnt[c]! += 1;
    }
  }
  for (let c = 0; c < cells; c += 1) {
    const n = cnt[c]!;
    if (n > 0) {
      const inv = 1 / n;
      r[c] = r[c]! * inv;
      g[c] = g[c]! * inv;
      b[c] = b[c]! * inv;
    } else {
      r[c] = 255;
      g[c] = 255;
      b[c] = 255;
    }
  }
  return { width: w, height: h, r, g, b };
}

function quantile(values: readonly number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = Float32Array.from(values);
  sorted.sort();
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q)))]!;
}

/** Relaxes a 3-channel harmonic field anchored on `isBorder` cells via SOR. */
function relaxHarmonicRgb(
  uR: Float32Array,
  uG: Float32Array,
  uB: Float32Array,
  isBorder: Uint8Array,
  w: number,
  h: number,
  iterations: number,
  omega: number,
): void {
  for (let iter = 0; iter < iterations; iter += 1) {
    for (let y = 1; y < h - 1; y += 1) {
      const row = y * w;
      for (let x = 1; x < w - 1; x += 1) {
        const i = row + x;
        if (isBorder[i]) continue;
        uR[i] = uR[i]! + omega * (0.25 * (uR[i - 1]! + uR[i + 1]! + uR[i - w]! + uR[i + w]!) - uR[i]!);
        uG[i] = uG[i]! + omega * (0.25 * (uG[i - 1]! + uG[i + 1]! + uG[i - w]! + uG[i + w]!) - uG[i]!);
        uB[i] = uB[i]! + omega * (0.25 * (uB[i - 1]! + uB[i + 1]! + uB[i - w]! + uB[i + w]!) - uB[i]!);
      }
    }
  }
}

/**
 * Detects a continuous-tone photograph (color, B&W, or clean-backdrop studio print) printed inside a white paper rim
 * (e.g. Polaroid, 4×6 print, or thin-rim print).
 *
 * Diffuses lighting exclusively from the outer paper rim across the interior and normalizes all interior readings
 * against that rim field — never against `estimatePageIllumination`, which fits to bright photo skies or studio sweeps.
 */
export function isBorderedPhotoPrint(img: RgbaImage, illum: IlluminationGrid): boolean {
  if (img.width < 24 || img.height < 24) return false;
  const { width: w, height: h, r, g, b } = downsampleRgbBox(img, 128, 16);
  const cells = w * h;

  // Sample the outer 2 cells (~1.5% at 128 px) so thin 2% rims are captured without skipping past them into the photo.
  const bx = 1;
  const by = 1;
  const rimLumas: number[] = [];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (x <= bx || x >= w - 1 - bx || y <= by || y >= h - 1 - by) {
        const i = y * w + x;
        rimLumas.push(r[i]! * RED + g[i]! * GREEN + b[i]! * BLUE);
      }
    }
  }
  const rimBright = quantile(rimLumas, 0.85);
  const rimDark = quantile(rimLumas, 0.15);
  // A white/cream paper rim stays bright; a dark full-bleed photo frame is already handled by `paperFraction`.
  if (rimBright < 110) return false;
  const hasEvenRim = rimDark >= rimBright * 0.72;

  const isBorder = new Uint8Array(cells);
  let meanR = 0;
  let meanG = 0;
  let meanB = 0;
  let borderCount = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (!(x <= bx || x >= w - 1 - bx || y <= by || y >= h - 1 - by)) continue;
      const i = y * w + x;
      const luma = r[i]! * RED + g[i]! * GREEN + b[i]! * BLUE;
      if (luma < rimBright * 0.42) continue;
      isBorder[i] = 1;
      meanR += r[i]!;
      meanG += g[i]!;
      meanB += b[i]!;
      borderCount += 1;
    }
  }
  if (borderCount < (w + h)) return false;
  meanR /= borderCount;
  meanG /= borderCount;
  meanB /= borderCount;
  const maxMean = Math.max(meanR, meanG, meanB, 1);
  const minMean = Math.min(meanR, meanG, meanB);
  // Reject vividly colored poster borders while still permitting warm yellow tungsten light on white paper.
  if ((maxMean - minMean) / maxMean > 0.36) return false;

  // Two-level harmonic diffusion from the rim only so smooth lighting gradients converge across the whole interior.
  const uR = r.slice();
  const uG = g.slice();
  const uB = b.slice();
  for (let i = 0; i < cells; i += 1) {
    if (!isBorder[i]) {
      uR[i] = meanR;
      uG[i] = meanG;
      uB[i] = meanB;
    }
  }
  if (w >= 32 && h >= 32) {
    const cw = Math.max(8, w >> 1);
    const ch = Math.max(8, h >> 1);
    const cCells = cw * ch;
    const cR = new Float32Array(cCells);
    const cG = new Float32Array(cCells);
    const cB = new Float32Array(cCells);
    const cCnt = new Float32Array(cCells);
    const cBorder = new Uint8Array(cCells);
    for (let y = 0; y < h; y += 1) {
      const cy = Math.min(ch - 1, (y * ch) / h | 0);
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        if (!isBorder[i]) continue;
        const ci = cy * cw + Math.min(cw - 1, (x * cw) / w | 0);
        cR[ci] = cR[ci]! + r[i]!;
        cG[ci] = cG[ci]! + g[i]!;
        cB[ci] = cB[ci]! + b[i]!;
        cCnt[ci] = cCnt[ci]! + 1;
        cBorder[ci] = 1;
      }
    }
    for (let ci = 0; ci < cCells; ci += 1) {
      if (cBorder[ci] && cCnt[ci]! > 0) {
        cR[ci] = cR[ci]! / cCnt[ci]!;
        cG[ci] = cG[ci]! / cCnt[ci]!;
        cB[ci] = cB[ci]! / cCnt[ci]!;
      } else {
        cR[ci] = meanR;
        cG[ci] = meanG;
        cB[ci] = meanB;
      }
    }
    relaxHarmonicRgb(cR, cG, cB, cBorder, cw, ch, 64, 1.65);
    for (let y = 0; y < h; y += 1) {
      const cy = Math.min(ch - 1, Math.max(0, ((y + 0.5) * ch) / h - 0.5));
      const y0c = Math.min(Math.max(0, ch - 2), Math.floor(cy));
      const y1c = ch > 1 ? y0c + 1 : y0c;
      const fy = ch > 1 ? cy - y0c : 0;
      const ify = 1 - fy;
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        if (isBorder[i]) continue;
        const cx = Math.min(cw - 1, Math.max(0, ((x + 0.5) * cw) / w - 0.5));
        const x0c = Math.min(Math.max(0, cw - 2), Math.floor(cx));
        const x1c = cw > 1 ? x0c + 1 : x0c;
        const fx = cw > 1 ? cx - x0c : 0;
        const ifx = 1 - fx;
        const i00 = y0c * cw + x0c;
        const i10 = y0c * cw + x1c;
        const i01 = y1c * cw + x0c;
        const i11 = y1c * cw + x1c;
        uR[i] = (cR[i00]! * ifx + cR[i10]! * fx) * ify + (cR[i01]! * ifx + cR[i11]! * fx) * fy;
        uG[i] = (cG[i00]! * ifx + cG[i10]! * fx) * ify + (cG[i01]! * ifx + cG[i11]! * fx) * fy;
        uB[i] = (cB[i00]! * ifx + cB[i10]! * fx) * ify + (cB[i01]! * ifx + cB[i11]! * fx) * fy;
      }
    }
    relaxHarmonicRgb(uR, uG, uB, isBorder, w, h, 36, 1.65);
  } else {
    relaxHarmonicRgb(uR, uG, uB, isBorder, w, h, 64, 1.65);
  }

  const paper = new Uint8Array(cells);
  const nyArr = new Float32Array(cells);
  for (let i = 0; i < cells; i += 1) {
    const nr = r[i]! / Math.max(24, uR[i]!);
    const ng = g[i]! / Math.max(24, uG[i]!);
    const nb = b[i]! / Math.max(24, uB[i]!);
    const ny = nr * RED + ng * GREEN + nb * BLUE;
    nyArr[i] = ny;
    const ch = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);
    // Keep bare rim white distinct from slightly off-white or pale-gray studio sweeps.
    if (ny >= 0.935 && ch < 0.048) paper[i] = 1;
  }

  const rowPaper = (y: number, a: number, bCol: number): number => {
    let p = 0;
    for (let x = a; x <= bCol; x += 1) p += paper[y * w + x]!;
    return p / (bCol - a + 1);
  };
  const colPaper = (x: number, a: number, bRow: number): number => {
    let p = 0;
    for (let y = a; y <= bRow; y += 1) p += paper[y * w + x]!;
    return p / (bRow - a + 1);
  };

  let y0 = 0;
  let y1 = h - 1;
  let x0 = 0;
  let x1 = w - 1;
  while (y0 < y1 && rowPaper(y0, x0, x1) >= 0.85) y0 += 1;
  while (y1 > y0 && rowPaper(y1, x0, x1) >= 0.85) y1 -= 1;
  while (x0 < x1 && colPaper(x0, y0, y1) >= 0.85) x0 += 1;
  while (x1 > x0 && colPaper(x1, y0, y1) >= 0.85) x1 -= 1;

  const iw = x1 - x0 + 1;
  const ih = y1 - y0 + 1;
  const peeledSides = (y0 > 0 ? 1 : 0) + (y1 < h - 1 ? 1 : 0) + (x0 > 0 ? 1 : 0) + (x1 < w - 1 ? 1 : 0);
  if (peeledSides < 3 || iw < w * 0.35 || ih < h * 0.35 || (iw * ih) / cells < 0.22) return false;

  let innerPaper = 0;
  let blankRows = 0;
  for (let y = y0; y <= y1; y += 1) {
    const rp = rowPaper(y, x0, x1);
    innerPaper += rp;
    if (rp >= 0.62) blankRows += 1;
  }
  innerPaper /= ih;
  const blankRowShare = blankRows / ih;

  const insetY0 = Math.min(y1, y0 + 1);
  const insetY1 = Math.max(y0, y1 - 1);
  const insetX0 = Math.min(x1, x0 + 1);
  const insetX1 = Math.max(x0, x1 - 1);
  let topFill = 0;
  let botFill = 0;
  let leftFill = 0;
  let rightFill = 0;
  for (let x = x0; x <= x1; x += 1) {
    topFill += 1 - paper[insetY0 * w + x]!;
    botFill += 1 - paper[insetY1 * w + x]!;
  }
  for (let y = y0; y <= y1; y += 1) {
    leftFill += 1 - paper[y * w + insetX0]!;
    rightFill += 1 - paper[y * w + insetX1]!;
  }
  topFill /= iw;
  botFill /= iw;
  leftFill /= ih;
  rightFill /= ih;
  const edgeFill = (topFill + botFill + leftFill + rightFill) * 0.25;
  const filledSides = (topFill >= 0.62 ? 1 : 0) + (botFill >= 0.62 ? 1 : 0)
    + (leftFill >= 0.62 ? 1 : 0) + (rightFill >= 0.62 ? 1 : 0);

  // Measure rim-normalized luminance spread (works equally for B&W, color, and studio prints), plus shadow-immune
  // smooth gradient texture on non-paper interior pixels and morphological closing to reject text/receipt pages.
  const nyI = new Float32Array(cells);
  const nrI = new Float32Array(cells);
  const ngI = new Float32Array(cells);
  const nbI = new Float32Array(cells);
  for (let y = 0; y < h; y += 1) {
    const fy = Math.min(illum.height - 1, Math.floor((y * illum.height) / h)) * illum.width;
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      const c = fy + Math.min(illum.width - 1, Math.floor((x * illum.width) / w));
      nrI[i] = r[i]! / Math.max(24, illum.r[c]!);
      ngI[i] = g[i]! / Math.max(24, illum.g[c]!);
      nbI[i] = b[i]! / Math.max(24, illum.b[c]!);
      nyI[i] = nrI[i]! * RED + ngI[i]! * GREEN + nbI[i]! * BLUE;
    }
  }
  const clYU = minFilterSeparable(maxFilterSeparable(nyArr, w, h, 2), w, h, 2);

  const lumaHist = new Uint16Array(32);
  let innerSamples = 0;
  let gradUCount = 0;
  let sharpICount = 0;
  let nonPaperISamples = 0;
  let nonPaperSmoothGradI = 0;
  let closedSolidU = 0;
  for (let y = y0 + 1; y < y1; y += 1) {
    for (let x = x0 + 1; x < x1; x += 1) {
      const i = y * w + x;
      const ny = Math.min(0.999, Math.max(0, nyArr[i]!));
      lumaHist[(ny * 32) | 0] = (lumaHist[(ny * 32) | 0] ?? 0) + 1;
      const gU = Math.abs(nyArr[i + 1]! - nyArr[i]!) + Math.abs(nyArr[i + w]! - nyArr[i]!);
      if (gU >= 0.012 && gU <= 0.25) gradUCount += 1;
      const gI = Math.abs(nyI[i + 1]! - nyI[i]!) + Math.abs(nyI[i + w]! - nyI[i]!);
      if (gI > 0.25) sharpICount += 1;
      if (clYU[i]! < 0.88) closedSolidU += 1;
      const chI = Math.max(nrI[i]!, ngI[i]!, nbI[i]!) - Math.min(nrI[i]!, ngI[i]!, nbI[i]!);
      const isPaperI = nyI[i]! >= 0.92 && chI < 0.055;
      if (!isPaperI) {
        nonPaperISamples += 1;
        if (gI >= 0.012 && gI <= 0.25) nonPaperSmoothGradI += 1;
      }
      innerSamples += 1;
    }
  }
  if (innerSamples < 64) return false;
  const minLumaBin = Math.max(3, Math.floor(innerSamples * 0.002));
  let populatedLumaBins = 0;
  for (let k = 0; k < 32; k += 1) {
    if (lumaHist[k]! >= minLumaBin) populatedLumaBins += 1;
  }
  const gradUShare = gradUCount / innerSamples;
  const sharpIShare = sharpICount / innerSamples;
  const closedSolidShare = closedSolidU / innerSamples;
  const nonPaperSmoothShare = nonPaperSmoothGradI / Math.max(1, nonPaperISamples);

  const solidFrame = innerPaper < 0.36 && blankRowShare < 0.32 && edgeFill >= 0.65 && filledSides >= 3;
  if (solidFrame) {
    return populatedLumaBins >= 12 && gradUShare >= 0.14 && nonPaperSmoothShare >= 0.42;
  }
  // High-key studio prints on a near-white sweep merge part of their backdrop into the white rim, leaving a solid
  // shaded subject (surviving morphological closing, unlike pale text/receipts) with continuous photographic tone.
  const studioFrame = hasEvenRim && innerPaper < 0.65 && blankRowShare < 0.52 && edgeFill >= 0.35;
  return studioFrame
    && populatedLumaBins >= 10
    && gradUShare >= 0.25
    && nonPaperSmoothShare >= 0.58
    && closedSolidShare >= 0.08
    && sharpIShare < 0.08;
}
