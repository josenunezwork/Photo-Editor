import { REC709, type RgbaImage } from './rgbaImage';
import { maxFilterSeparable, minFilterSeparable } from './scalarFieldFilter';

const [RED, GREEN, BLUE] = REC709;

export interface RgbGrid {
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
export function downsampleRgbBox(img: RgbaImage, maxEdge: number, minEdge = 4): RgbGrid {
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
      r[c] = g[c] = b[c] = 255;
    }
  }
  return { width: w, height: h, r, g, b };
}

function relaxHarmonicRgb(
  uR: Float32Array, uG: Float32Array, uB: Float32Array,
  isBorder: Uint8Array, w: number, h: number, iterations: number,
): void {
  const omega = 1.65;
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

/** Diffuses rim lighting across the interior with a 2-level harmonic SOR so lighting gradients converge cleanly. */
function diffuseRimField(
  r: Float32Array, g: Float32Array, b: Float32Array,
  isBorder: Uint8Array, w: number, h: number, meanR: number, meanG: number, meanB: number,
): { uR: Float32Array; uG: Float32Array; uB: Float32Array } {
  const cells = w * h;
  const uR = r.slice();
  const uG = g.slice();
  const uB = b.slice();
  for (let i = 0; i < cells; i += 1) {
    if (!isBorder[i]) { uR[i] = meanR; uG[i] = meanG; uB[i] = meanB; }
  }
  if (w < 32 || h < 32) {
    relaxHarmonicRgb(uR, uG, uB, isBorder, w, h, 64);
    return { uR, uG, uB };
  }
  const cw = Math.max(8, w >> 1);
  const ch = Math.max(8, h >> 1);
  const cCells = cw * ch;
  const cR = new Float32Array(cCells);
  const cG = new Float32Array(cCells);
  const cB = new Float32Array(cCells);
  const cCnt = new Float32Array(cCells);
  const cBorder = new Uint8Array(cCells);
  for (let y = 0; y < h; y += 1) {
    const cy = Math.min(ch - 1, ((y * ch) / h) | 0) * cw;
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (!isBorder[i]) continue;
      const ci = cy + Math.min(cw - 1, ((x * cw) / w) | 0);
      cR[ci] = cR[ci]! + r[i]!; cG[ci] = cG[ci]! + g[i]!; cB[ci] = cB[ci]! + b[i]!;
      cCnt[ci] = cCnt[ci]! + 1; cBorder[ci] = 1;
    }
  }
  for (let ci = 0; ci < cCells; ci += 1) {
    if (cBorder[ci] && cCnt[ci]! > 0) {
      const inv = 1 / cCnt[ci]!;
      cR[ci] = cR[ci]! * inv; cG[ci] = cG[ci]! * inv; cB[ci] = cB[ci]! * inv;
    } else {
      cR[ci] = meanR; cG[ci] = meanG; cB[ci] = meanB;
    }
  }
  relaxHarmonicRgb(cR, cG, cB, cBorder, cw, ch, 64);
  for (let y = 0; y < h; y += 1) {
    const cy = Math.min(ch - 1, Math.max(0, ((y + 0.5) * ch) / h - 0.5));
    const y0c = Math.min(Math.max(0, ch - 2), Math.floor(cy));
    const fy = cy - y0c;
    const ify = 1 - fy;
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (isBorder[i]) continue;
      const cx = Math.min(cw - 1, Math.max(0, ((x + 0.5) * cw) / w - 0.5));
      const x0c = Math.min(Math.max(0, cw - 2), Math.floor(cx));
      const fx = cx - x0c;
      const ifx = 1 - fx;
      const i00 = y0c * cw + x0c, i01 = (y0c + 1) * cw + x0c;
      uR[i] = (cR[i00]! * ifx + cR[i00 + 1]! * fx) * ify + (cR[i01]! * ifx + cR[i01 + 1]! * fx) * fy;
      uG[i] = (cG[i00]! * ifx + cG[i00 + 1]! * fx) * ify + (cG[i01]! * ifx + cG[i01 + 1]! * fx) * fy;
      uB[i] = (cB[i00]! * ifx + cB[i00 + 1]! * fx) * ify + (cB[i01]! * ifx + cB[i01 + 1]! * fx) * fy;
    }
  }
  relaxHarmonicRgb(uR, uG, uB, isBorder, w, h, 36);
  return { uR, uG, uB };
}

/**
 * Detects a continuous-tone photograph (color, B&W, or clean-backdrop studio print) printed inside a white paper rim
 * (e.g. Polaroid, 4×6 print, or thin-rim print).
 *
 * Diffuses lighting exclusively from the outer paper rim across the interior and normalizes all interior readings
 * against that rim field — never against `estimatePageIllumination`, which fits to bright photo skies or studio sweeps.
 */
export function isBorderedPhotoPrint(img: RgbaImage, illum: RgbGrid): boolean {
  if (img.width < 24 || img.height < 24) return false;
  const { width: w, height: h, r, g, b } = downsampleRgbBox(img, 128, 16);
  const cells = w * h;

  // Sample the outer 2 cells (~1.5% at 128 px) so thin 2% rims are captured without skipping past them into the photo.
  const onRim = (x: number, y: number) => x <= 1 || x >= w - 2 || y <= 1 || y >= h - 2;
  const rimLumas: number[] = [];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (!onRim(x, y)) continue;
      const i = y * w + x;
      rimLumas.push(r[i]! * RED + g[i]! * GREEN + b[i]! * BLUE);
    }
  }
  const sortedRim = Float32Array.from(rimLumas).sort();
  const rimBright = sortedRim[Math.floor((sortedRim.length - 1) * 0.85)] ?? 0;
  const rimDark = sortedRim[Math.floor((sortedRim.length - 1) * 0.15)] ?? 0;
  // A white/cream paper rim stays bright; a dark full-bleed photo frame is already handled by `paperFraction`.
  if (rimBright < 110) return false;
  const hasEvenRim = rimDark >= rimBright * 0.72;

  const isBorder = new Uint8Array(cells);
  let meanR = 0, meanG = 0, meanB = 0, borderCount = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (!onRim(x, y)) continue;
      const i = y * w + x;
      if (r[i]! * RED + g[i]! * GREEN + b[i]! * BLUE < rimBright * 0.42) continue;
      isBorder[i] = 1;
      meanR += r[i]!; meanG += g[i]!; meanB += b[i]!; borderCount += 1;
    }
  }
  if (borderCount < w + h) return false;
  meanR /= borderCount; meanG /= borderCount; meanB /= borderCount;
  const maxMean = Math.max(meanR, meanG, meanB, 1);
  // Reject vividly colored poster borders while still permitting warm yellow tungsten light on white paper.
  if ((maxMean - Math.min(meanR, meanG, meanB)) / maxMean > 0.36) return false;

  const { uR, uG, uB } = diffuseRimField(r, g, b, isBorder, w, h, meanR, meanG, meanB);
  const paper = new Uint8Array(cells);
  const nyArr = new Float32Array(cells);
  for (let i = 0; i < cells; i += 1) {
    const nr = r[i]! / Math.max(24, uR[i]!), ng = g[i]! / Math.max(24, uG[i]!), nb = b[i]! / Math.max(24, uB[i]!);
    const ny = nr * RED + ng * GREEN + nb * BLUE;
    nyArr[i] = ny;
    // Keep bare rim white distinct from slightly off-white or pale-gray studio sweeps.
    if (ny >= 0.935 && Math.max(nr, ng, nb) - Math.min(nr, ng, nb) < 0.048) paper[i] = 1;
  }

  const rowPaper = (y: number, a: number, bCol: number) => {
    let p = 0; for (let x = a; x <= bCol; x += 1) p += paper[y * w + x]!; return p / (bCol - a + 1);
  };
  const colPaper = (x: number, a: number, bRow: number) => {
    let p = 0; for (let y = a; y <= bRow; y += 1) p += paper[y * w + x]!; return p / (bRow - a + 1);
  };

  let y0 = 0, y1 = h - 1, x0 = 0, x1 = w - 1;
  while (y0 < y1 && rowPaper(y0, x0, x1) >= 0.85) y0 += 1;
  while (y1 > y0 && rowPaper(y1, x0, x1) >= 0.85) y1 -= 1;
  while (x0 < x1 && colPaper(x0, y0, y1) >= 0.85) x0 += 1;
  while (x1 > x0 && colPaper(x1, y0, y1) >= 0.85) x1 -= 1;

  const iw = x1 - x0 + 1, ih = y1 - y0 + 1;
  const peeledSides = (y0 > 0 ? 1 : 0) + (y1 < h - 1 ? 1 : 0) + (x0 > 0 ? 1 : 0) + (x1 < w - 1 ? 1 : 0);
  if (peeledSides < 3 || iw < w * 0.35 || ih < h * 0.35 || (iw * ih) / cells < 0.22) return false;

  let innerPaper = 0, blankRows = 0;
  for (let y = y0; y <= y1; y += 1) {
    const rp = rowPaper(y, x0, x1);
    innerPaper += rp;
    if (rp >= 0.62) blankRows += 1;
  }
  innerPaper /= ih;
  const blankRowShare = blankRows / ih;

  const sideFills = [
    1 - rowPaper(Math.min(y1, y0 + 1), x0, x1),
    1 - rowPaper(Math.max(y0, y1 - 1), x0, x1),
    1 - colPaper(Math.min(x1, x0 + 1), y0, y1),
    1 - colPaper(Math.max(x0, x1 - 1), y0, y1),
  ];
  const edgeFill = (sideFills[0]! + sideFills[1]! + sideFills[2]! + sideFills[3]!) * 0.25;
  const filledSides = sideFills.filter((v) => v >= 0.62).length;

  // Measure rim-normalized luminance spread (works equally for B&W, color, and studio prints), plus shadow-immune
  // smooth gradient texture on non-paper interior pixels and morphological closing to reject text/receipt pages.
  const nyI = new Float32Array(cells);
  const paperI = new Uint8Array(cells);
  for (let y = 0; y < h; y += 1) {
    const fy = Math.min(illum.height - 1, Math.floor((y * illum.height) / h)) * illum.width;
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      const c = fy + Math.min(illum.width - 1, Math.floor((x * illum.width) / w));
      const nr = r[i]! / Math.max(24, illum.r[c]!), ng = g[i]! / Math.max(24, illum.g[c]!), nb = b[i]! / Math.max(24, illum.b[c]!);
      const ny = nr * RED + ng * GREEN + nb * BLUE;
      nyI[i] = ny;
      if (ny >= 0.92 && Math.max(nr, ng, nb) - Math.min(nr, ng, nb) < 0.055) paperI[i] = 1;
    }
  }
  const clYU = minFilterSeparable(maxFilterSeparable(nyArr, w, h, 2), w, h, 2);

  const lumaHist = new Uint16Array(32);
  let innerSamples = 0, gradUCount = 0, sharpICount = 0, nonPaperISamples = 0, nonPaperSmoothGradI = 0, closedSolidU = 0;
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
      if (!paperI[i]) {
        nonPaperISamples += 1;
        if (gI >= 0.012 && gI <= 0.25) nonPaperSmoothGradI += 1;
      }
      innerSamples += 1;
    }
  }
  if (innerSamples < 64) return false;
  const minLumaBin = Math.max(3, Math.floor(innerSamples * 0.002));
  let populatedLumaBins = 0;
  for (let k = 0; k < 32; k += 1) if (lumaHist[k]! >= minLumaBin) populatedLumaBins += 1;

  const gradUShare = gradUCount / innerSamples;
  const nonPaperSmoothShare = nonPaperSmoothGradI / Math.max(1, nonPaperISamples);
  if (innerPaper < 0.36 && blankRowShare < 0.32 && edgeFill >= 0.65 && filledSides >= 3) {
    return populatedLumaBins >= 12 && gradUShare >= 0.14 && nonPaperSmoothShare >= 0.42;
  }
  // High-key studio prints on a near-white sweep merge part of their backdrop into the white rim, leaving a solid
  // shaded subject (surviving morphological closing, unlike pale text/receipts) with continuous photographic tone.
  return hasEvenRim && innerPaper < 0.65 && blankRowShare < 0.52 && edgeFill >= 0.35
    && populatedLumaBins >= 10 && gradUShare >= 0.25 && nonPaperSmoothShare >= 0.58
    && closedSolidU / innerSamples >= 0.08 && sharpICount / innerSamples < 0.08;
}
