import type { Point } from '@/model/types';
import {
  chessboardDepth,
  medianOf,
  percentileOf,
} from './strokeMask';
import type { PixelBox, Quad4, StrokeExtractionResult, WordStyleReading } from './types';

export interface MaskTypographyFeatures {
  readonly capHeightPx: number;
  readonly strokeWidthPx: number;
  readonly weightRatio: number;
  readonly fontWeight: number;
  readonly serifScore: number;
  readonly widthRatio: number;
  readonly fontStretch: number;
  readonly monoScore: number;
  readonly italicScore: number;
  readonly scriptScore: number;
  readonly isAllCaps: boolean;
  readonly baselineY: number;
  readonly capTopY: number;
  readonly glyphCount: number;
}

interface RotatedComp {
  readonly id: number;
  readonly u0: number;
  readonly u1: number;
  readonly v0: number;
  readonly v1: number;
  readonly w: number;
  readonly h: number;
  readonly area: number;
  readonly cu: number;
  readonly cv: number;
}

function extractBinaryComps(mask: Uint8Array, width: number, height: number): RotatedComp[] {
  const count = width * height;
  const labels = new Int32Array(count);
  const stack = new Int32Array(count);
  const comps: RotatedComp[] = [];
  let nextId = 1;
  for (let start = 0; start < count; start += 1) {
    if (!mask[start] || labels[start] !== 0) continue;
    const id = nextId++;
    let top = 0;
    labels[start] = id;
    stack[top++] = start;
    let u0 = width, v0 = height, u1 = -1, v1 = -1;
    let su = 0, sv = 0, area = 0;
    while (top > 0) {
      const idx = stack[--top]!;
      const u = idx % width;
      const v = (idx - u) / width;
      area += 1;
      su += u;
      sv += v;
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
      for (let dv = -1; dv <= 1; dv += 1) {
        const nv = v + dv;
        if (nv < 0 || nv >= height) continue;
        for (let du = -1; du <= 1; du += 1) {
          if (du === 0 && dv === 0) continue;
          const nu = u + du;
          if (nu < 0 || nu >= width) continue;
          const next = nv * width + nu;
          if (mask[next] && labels[next] === 0) {
            labels[next] = id;
            stack[top++] = next;
          }
        }
      }
    }
    if (area >= 3) {
      comps.push({
        id,
        u0,
        u1,
        v0,
        v1,
        w: u1 - u0 + 1,
        h: v1 - v0 + 1,
        area,
        cu: su / area,
        cv: sv / area,
      });
    }
  }
  return comps;
}

/**
 * Shared typographic feature extractor used on BOTH the photo's rotated stroke mask AND
 * the rendered probe canvases of every candidate font in `fontMatch.ts`, ensuring apples-to-apples scoring.
 */
export function measureMaskTypographyFeatures(
  mask: Uint8Array,
  width: number,
  height: number,
): MaskTypographyFeatures {
  const fallback: MaskTypographyFeatures = {
    capHeightPx: Math.max(12, height * 0.65),
    strokeWidthPx: 2,
    weightRatio: 0.12,
    fontWeight: 400,
    serifScore: 0,
    widthRatio: 0.62,
    fontStretch: 100,
    monoScore: 0,
    italicScore: 0,
    scriptScore: 0,
    isAllCaps: false,
    baselineY: height * 0.8,
    capTopY: height * 0.15,
    glyphCount: 0,
  };
  const comps = extractBinaryComps(mask, width, height);
  if (comps.length === 0) return fallback;

  const maxH = Math.max(...comps.map((c) => c.h));
  const major = comps.filter((c) => c.h >= Math.max(4, maxH * 0.42));
  const glyphs = major.length > 0 ? major : comps;

  // Baseline: median of glyph bottoms after discarding deep descenders (g, j, p, q, y).
  const rawBottoms = glyphs.map((c) => c.v1 + 1);
  const roughBaseline = medianOf([...rawBottoms]);
  const nonDescenders = glyphs.filter((c) => c.v1 + 1 <= roughBaseline + Math.max(2, maxH * 0.15));
  const baselineY = medianOf((nonDescenders.length ? nonDescenders : glyphs).map((c) => c.v1 + 1));

  // Cap height: upper envelope of letter heights above baseline.
  const heightsAboveBase = glyphs
    .map((c) => Math.max(1, baselineY - c.v0))
    .sort((a, b) => a - b);
  const capHeightPx = Math.max(6, percentileOf(heightsAboveBase, 0.88));
  const capTopY = Math.max(0, baselineY - capHeightPx);

  // Capitals vs mixed case: all-caps lines have uniform top envelope and no descenders.
  const descenderCount = glyphs.filter((c) => c.v1 + 1 > baselineY + Math.max(2, capHeightPx * 0.14)).length;
  const p20H = percentileOf(heightsAboveBase, 0.2);
  const p85H = percentileOf(heightsAboveBase, 0.85);
  const topUniformity = p85H > 0 ? p20H / p85H : 1;
  const isAllCaps = descenderCount === 0 && glyphs.length >= 2 && topUniformity >= 0.86;

  // Stroke width via isotropic area / boundary-transition formula + distance transform cross-check.
  let area = 0;
  let transH = 0;
  let transV = 0;
  for (let v = 0; v < height; v += 1) {
    const row = v * width;
    for (let u = 0; u < width; u += 1) {
      const cur = mask[row + u]! ? 1 : 0;
      area += cur;
      const right = u + 1 < width && mask[row + u + 1]! ? 1 : 0;
      const down = v + 1 < height && mask[row + width + u]! ? 1 : 0;
      if (cur !== right) transH += 1;
      if (cur !== down) transV += 1;
    }
  }
  const perimeter = Math.max(1, (transH + transV) * 0.82);
  const areaStroke = (2 * area) / perimeter;
  const depth = chessboardDepth(mask, width, height);
  const depthSamples: number[] = [];
  const depthStride = Math.max(1, Math.floor(area / 8000));
  let depthSeen = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i] && (depthSeen++ % depthStride) === 0) depthSamples.push(depth[i]!);
  }
  depthSamples.sort((a, b) => a - b);
  const depthStroke = Math.max(1, percentileOf(depthSamples, 0.88) * 2 - 0.5);
  const strokeWidthPx = Math.max(1, Math.min(capHeightPx * 0.45, areaStroke * 0.65 + depthStroke * 0.35));
  const weightRatio = strokeWidthPx / Math.max(6, capHeightPx);

  const fontWeight = weightRatio < 0.085
    ? 300
    : weightRatio < 0.132
      ? 400
      : weightRatio < 0.165
        ? 500
        : weightRatio < 0.195
          ? 600
          : weightRatio < 0.245
            ? 700
            : weightRatio < 0.295
              ? 800
              : 900;

  // Serif detection: (1) foot flaring at baseline and cap-line, (2) vertical-vs-horizontal stroke contrast.
  const rowDensity = (vStart: number, vEnd: number): number => {
    const r0 = Math.max(0, Math.floor(vStart));
    const r1 = Math.min(height - 1, Math.ceil(vEnd));
    if (r1 < r0) return 0;
    let sum = 0;
    for (let v = r0; v <= r1; v += 1) {
      const row = v * width;
      for (let u = 0; u < width; u += 1) if (mask[row + u]) sum += 1;
    }
    return sum / (r1 - r0 + 1);
  };
  const baseBand = rowDensity(baselineY - Math.max(1, capHeightPx * 0.1), baselineY - 0.5);
  const lowerStemBand = rowDensity(baselineY - capHeightPx * 0.36, baselineY - capHeightPx * 0.18);
  const topBand = rowDensity(capTopY, capTopY + Math.max(1, capHeightPx * 0.1));
  const upperStemBand = rowDensity(capTopY + capHeightPx * 0.18, capTopY + capHeightPx * 0.36);
  const bottomFlare = lowerStemBand > 0 ? baseBand / lowerStemBand : 1;
  const topFlare = upperStemBand > 0 ? topBand / upperStemBand : 1;

  // Vertical stem thickness vs horizontal bar thickness.
  const hRuns: number[] = [];
  const vRuns: number[] = [];
  const maxRun = Math.max(4, Math.round(capHeightPx * 0.42));
  const vMin = Math.max(0, Math.floor(capTopY));
  const vMax = Math.min(height - 1, Math.ceil(baselineY));
  const hRowStride = Math.max(1, Math.floor((vMax - vMin + 1) / 80));
  const vColStride = Math.max(1, Math.floor(width / 320));
  for (let v = vMin; v <= vMax; v += hRowStride) {
    let run = 0;
    const row = v * width;
    for (let u = 0; u <= width; u += 1) {
      if (u < width && mask[row + u]) run += 1;
      else {
        if (run >= 1 && run <= maxRun) hRuns.push(run);
        run = 0;
      }
    }
  }
  for (let u = 0; u < width; u += vColStride) {
    let run = 0;
    for (let v = vMin; v <= vMax + 1; v += 1) {
      if (v <= vMax && mask[v * width + u]) run += 1;
      else {
        if (run >= 1 && run <= maxRun) vRuns.push(run);
        run = 0;
      }
    }
  }
  const stemWidth = hRuns.length ? medianOf(hRuns) : strokeWidthPx;
  const barHeight = vRuns.length ? medianOf(vRuns) : strokeWidthPx;
  const strokeContrast = barHeight > 0 ? stemWidth / barHeight : 1;

  // Per-stem foot-serif detector: compare stem width at 24% above baseline to its horizontal foot at the baseline.
  const baseRow = Math.max(2, Math.min(height - 1, Math.round(baselineY) - 1));
  const stemRow = Math.max(0, baseRow - Math.max(3, Math.round(capHeightPx * 0.24)));
  const isBaseSet = (u: number) => (
    Boolean(mask[baseRow * width + u])
    || (baseRow > 0 && Boolean(mask[(baseRow - 1) * width + u]))
    || (baseRow + 1 < height && Boolean(mask[(baseRow + 1) * width + u]))
  );
  let stemRuns = 0;
  let flaredStems = 0;
  let uCursor = 0;
  while (uCursor < width) {
    if (!mask[stemRow * width + uCursor]) { uCursor += 1; continue; }
    const s0 = uCursor;
    while (uCursor < width && mask[stemRow * width + uCursor]) uCursor += 1;
    const s1 = uCursor - 1;
    const sw = s1 - s0 + 1;
    if (sw < 1 || sw > capHeightPx * 0.34) continue;
    let hitsBase = false;
    for (let u = s0; u <= s1; u += 1) {
      if (isBaseSet(u)) { hitsBase = true; break; }
    }
    if (!hitsBase) continue;
    stemRuns += 1;
    let b0 = s0;
    while (b0 > 0 && isBaseSet(b0 - 1)) b0 -= 1;
    let b1 = s1;
    while (b1 < width - 1 && isBaseSet(b1 + 1)) b1 += 1;
    const leftWing = s0 - b0;
    const rightWing = b1 - s1;
    // Serif stems flare outward at the foot on both sides (unlike clean sans stems whose foot width equals stem width).
    if ((leftWing >= 1 && rightWing >= 1 && leftWing + rightWing >= 2)
      || (leftWing >= 2 && rightWing === 0 && b1 - b0 + 1 <= sw * 2.5)) {
      flaredStems += 1;
    }
  }
  const stemFlareShare = stemRuns >= 3 ? flaredStems / stemRuns : 0;

  // Combine band flare, per-stem foot flare, and stroke-width contrast into [0, 1] serif score.
  const flareSignal = Math.max(0, Math.min(1, ((bottomFlare - 1.06) * 1.7 + Math.max(0, topFlare - 1.05) * 0.8)));
  const stemSignal = Math.max(0, Math.min(1, (stemFlareShare - 0.14) * 1.9));
  const contrastSignal = Math.max(0, Math.min(1, (strokeContrast - 1.15) * 1.35));
  const serifScore = Math.max(0, Math.min(1, Math.max(stemSignal * 0.72 + contrastSignal * 0.28, flareSignal * 0.45 + contrastSignal * 0.35 + stemSignal * 0.2)));

  // Character width ratio (wide vs narrow): exclude ultra-thin 'i'/'l'/'1' stems when wider letters exist.
  const nonThin = glyphs.filter((c) => c.w >= capHeightPx * 0.24);
  const widthPool = nonThin.length >= 2 ? nonThin : glyphs;
  const widths = widthPool.map((c) => c.w / Math.max(6, capHeightPx)).sort((a, b) => a - b);
  const widthRatio = widths.length ? percentileOf(widths, 0.55) : 0.62;
  const fontStretch = Math.max(75, Math.min(115, Math.round((widthRatio / 0.62) * 100)));

  // Monospace score: true fixed-pitch fonts put EVERY glyph on an exact constant-step lattice (cv < 0.065)
  // and do NOT have bold serif contrast (proportional all-caps words like POSTCARD can have small pitch CV).
  const sortedByU = [...glyphs].sort((a, b) => a.cu - b.cu);
  const pitches: number[] = [];
  for (let i = 1; i < sortedByU.length; i += 1) {
    const pitch = sortedByU[i]!.cu - sortedByU[i - 1]!.cu;
    if (pitch >= capHeightPx * 0.35 && pitch <= capHeightPx * 1.25) pitches.push(pitch);
  }
  let monoScore = 0;
  if (pitches.length >= 4 && !(serifScore >= 0.45 && weightRatio >= 0.14)) {
    const meanP = pitches.reduce((s, v) => s + v, 0) / pitches.length;
    const sdP = Math.sqrt(pitches.reduce((s, v) => s + (v - meanP) ** 2, 0) / pitches.length);
    const cv = meanP > 0 ? sdP / meanP : 1;
    const baseU = sortedByU[0]!.cu;
    let latticeErrSum = 0;
    for (const g of sortedByU) {
      const steps = (g.cu - baseU) / Math.max(1, meanP);
      latticeErrSum += Math.abs(steps - Math.round(steps));
    }
    const meanLatticeErr = latticeErrSum / sortedByU.length;
    if (cv < 0.095 && meanLatticeErr < 0.13 && strokeContrast < 1.32) {
      const pitchScore = Math.max(0, Math.min(1, (0.095 - cv) / 0.06));
      const latticeScore = Math.max(0, Math.min(1, (0.13 - meanLatticeErr) / 0.08));
      monoScore = pitchScore * 0.5 + latticeScore * 0.5;
    }
  }

  // Italic / slant detection via longer-baseline vertical-shift autocorrelation of the foreground mask.
  const stepV = Math.max(4, Math.min(18, Math.round(capHeightPx * 0.42)));
  const maxShift = Math.max(2, Math.ceil(stepV * 0.45));
  const slantStride = Math.max(1, Math.floor(capHeightPx / 56));
  let bestShift = 0;
  let bestOverlap = -1;
  for (let shift = -maxShift; shift <= maxShift; shift += 1) {
    let overlap = 0;
    for (let v = vMin; v + stepV <= vMax; v += slantStride) {
      const rowA = v * width;
      const rowB = (v + stepV) * width;
      for (let u = Math.max(0, shift); u < Math.min(width, width + shift); u += slantStride) {
        if (mask[rowA + u] && mask[rowB + u - shift]) overlap += 1;
      }
    }
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestShift = shift;
    }
  }
  // Forward lean (top shifted right relative to bottom) => positive bestShift.
  const slantDeg = (Math.atan2(bestShift, stepV) * 180) / Math.PI;
  const italicScore = slantDeg >= 6.5 ? Math.min(1, (slantDeg - 5.5) / 8) : 0;

  // Script / handwriting signal: irregular baseline + irregular letter heights + thin organic strokes.
  let scriptScore = 0;
  if (nonDescenders.length >= 3) {
    const baseErrs = nonDescenders.map((c) => Math.abs(c.v1 + 1 - baselineY) / Math.max(6, capHeightPx));
    const baseJitter = medianOf(baseErrs);
    if (baseJitter > 0.045) {
      scriptScore = Math.max(0, Math.min(1, (baseJitter - 0.035) * 9 + (italicScore > 0.2 ? 0.2 : 0)));
    }
  }

  return {
    capHeightPx,
    strokeWidthPx,
    weightRatio,
    fontWeight,
    serifScore,
    widthRatio,
    fontStretch,
    monoScore,
    italicScore,
    scriptScore,
    isAllCaps,
    baselineY,
    capTopY,
    glyphCount: glyphs.length,
  };
}

/**
 * Estimates additional Gaussian softness (sigma in px) on the old strokes and
 * local film-grain statistics on quiet background pixels around the strokes.
 */
function measureLocalOptics(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  core: Uint8Array,
  fillMask: Uint8Array,
  inkRgb: readonly [number, number, number],
): { readonly blurSigmaPx: number; readonly grainIntensity: number; readonly grainSize: number; readonly grainMonochrome: boolean } {
  const count = width * height;
  const luma = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const p = i * 4;
    luma[i] = (0.2126 * rgba[p]! + 0.7152 * rgba[p + 1]! + 0.0722 * rgba[p + 2]!) / 255;
  }

  // 1. Edge softness from perpendicular intensity transitions at stroke borders.
  const sigmas: number[] = [];
  const boundary: number[] = [];
  for (let y = 3; y < height - 3; y += 1) {
    const row = y * width;
    for (let x = 3; x < width - 3; x += 1) {
      const i = row + x;
      if (!core[i]) continue;
      if (!core[i - 1] || !core[i + 1] || !core[i - width] || !core[i + width]) boundary.push(i);
    }
  }
  const bStep = Math.max(1, Math.floor(boundary.length / 260));
  for (let b = 0; b < boundary.length; b += bStep) {
    const i = boundary[b]!;
    const x = i % width;
    const y = (i - x) / width;
    const gx = luma[i + 1]! - luma[i - 1]!;
    const gy = luma[i + width]! - luma[i - width]!;
    const mag = Math.hypot(gx, gy);
    if (mag < 0.05) continue;
    const nx = gx / mag;
    const ny = gy / mag;
    // Sample 1D profile along normal from -4..+4 px.
    let minL = 1, maxL = 0, peakSlope = 0;
    let prev = luma[i]!;
    for (let s = -4; s <= 4; s += 1) {
      const sx = Math.round(x + nx * s);
      const sy = Math.round(y + ny * s);
      if (sx < 0 || sx >= width || sy < 0 || sy >= height) break;
      const val = luma[sy * width + sx]!;
      if (val < minL) minL = val;
      if (val > maxL) maxL = val;
      if (s > -4) {
        const slope = Math.abs(val - prev);
        if (slope > peakSlope) peakSlope = slope;
      }
      prev = val;
    }
    const delta = maxL - minL;
    if (delta >= 0.14 && peakSlope > 0.01) {
      // For a Gaussian-blurred step edge: max|dI/dn| = delta / (sigma * sqrt(2*pi)).
      const rawSigma = delta / (Math.SQRT2 * Math.sqrt(Math.PI) * peakSlope);
      if (Number.isFinite(rawSigma) && rawSigma >= 0.2 && rawSigma <= 8) sigmas.push(rawSigma);
    }
  }
  let blurSigmaPx = 0;
  if (sigmas.length >= 6) {
    sigmas.sort((a, b) => a - b);
    const measured = percentileOf(sigmas, 0.35);
    // Subtract native Canvas2D antialiased edge softness (~0.45 px).
    const extra = Math.sqrt(Math.max(0, measured * measured - 0.45 * 0.45));
    blurSigmaPx = extra >= 0.42 ? Math.min(5, Math.round(extra * 20) / 20) : 0;
  }

  // 2. Local film grain on smooth background pixels (outside the stroke fill mask).
  const lapLuma: number[] = [];
  const lapChroma: number[] = [];
  const gradBuf: number[] = [];
  const bgIndices: number[] = [];
  const bgScanStride = Math.max(1, Math.floor(Math.sqrt(count / 16000)));
  for (let y = 2; y < height - 2; y += bgScanStride) {
    const row = y * width;
    for (let x = 2; x < width - 2; x += bgScanStride) {
      const i = row + x;
      if (fillMask[i] || rgba[i * 4 + 3]! < 240) continue;
      // Exclude immediate border of mask to avoid stroke bleed.
      if (fillMask[i - 1] || fillMask[i + 1] || fillMask[i - width] || fillMask[i + width]) continue;
      const g = Math.abs(luma[i + 1]! - luma[i - 1]!) + Math.abs(luma[i + width]! - luma[i - width]!);
      gradBuf.push(g);
      bgIndices.push(i);
    }
  }
  let grainIntensity = 0;
  let grainSize = 1;
  let grainMonochrome = true;
  if (bgIndices.length >= 40) {
    const sortedGrad = [...gradBuf].sort((a, b) => a - b);
    // Keep the calmest 50% of background pixels so wood seams and fabric weave don't read as film grain.
    const quietLimit = percentileOf(sortedGrad, 0.5);
    const sampleStep = Math.max(1, Math.floor(bgIndices.length / 2500));
    for (let k = 0; k < bgIndices.length; k += sampleStep) {
      if (gradBuf[k]! > quietLimit + 1e-4) continue;
      const i = bgIndices[k]!;
      const lap = (
        luma[i - width - 1]! - 2 * luma[i - width]! + luma[i - width + 1]!
        - 2 * luma[i - 1]! + 4 * luma[i]! - 2 * luma[i + 1]!
        + luma[i + width - 1]! - 2 * luma[i + width]! + luma[i + width + 1]!
      );
      lapLuma.push(Math.abs(lap));
      const rgAt = (idx: number) => (rgba[idx * 4]! - rgba[idx * 4 + 1]!) / 255;
      const lapRg = (
        rgAt(i - width - 1) - 2 * rgAt(i - width) + rgAt(i - width + 1)
        - 2 * rgAt(i - 1) + 4 * rgAt(i) - 2 * rgAt(i + 1)
        + rgAt(i + width - 1) - 2 * rgAt(i + width) + rgAt(i + width + 1)
      );
      lapChroma.push(Math.abs(lapRg));
    }
    if (lapLuma.length >= 20) {
      // Immerkaer L2 kernel norm is 6.0; MAD * 1.4826 estimates Gaussian noise sigma.
      const sigmaLuma = (medianOf(lapLuma) * 1.4826) / 6;
      const sigmaChroma = (medianOf(lapChroma) * 1.4826) / (6 * Math.SQRT2);
      if (sigmaLuma >= 0.0058) {
        const inkLuma = (0.2126 * inkRgb[0] + 0.7152 * inkRgb[1] + 0.0722 * inkRgb[2]) / 255;
        // Match filmGrainFragmentShader's exact luma attenuation & uniform-noise std (1 / sqrt(12)).
        const lumaFactor = Math.max(0.45, 1 - Math.abs(inkLuma * 2 - 1) * 0.5);
        grainIntensity = Math.min(0.65, Math.round(((sigmaLuma * Math.sqrt(12)) / lumaFactor) * 100) / 100);
        grainMonochrome = sigmaChroma < sigmaLuma * 0.72;

        // Estimate grain coarseness by comparing 2x-strided Laplacian to 1x Laplacian.
        const lap2: number[] = [];
        for (let k = 0; k < bgIndices.length; k += sampleStep * 2) {
          if (gradBuf[k]! > quietLimit + 1e-4) continue;
          const i = bgIndices[k]!;
          const x = i % width;
          const y = (i - x) / width;
          if (x < 3 || x >= width - 3 || y < 3 || y >= height - 3) continue;
          const l2 = (
            luma[(y - 2) * width + x - 2]! - 2 * luma[(y - 2) * width + x]! + luma[(y - 2) * width + x + 2]!
            - 2 * luma[y * width + x - 2]! + 4 * luma[i]! - 2 * luma[y * width + x + 2]!
            + luma[(y + 2) * width + x - 2]! - 2 * luma[(y + 2) * width + x]! + luma[(y + 2) * width + x + 2]!
          );
          lap2.push(Math.abs(l2));
        }
        if (lap2.length >= 12) {
          const sigma2 = (medianOf(lap2) * 1.4826) / 6;
          const ratio = sigma2 / Math.max(1e-4, sigmaLuma);
          grainSize = ratio > 0.85 ? 1.8 : ratio > 0.68 ? 1.4 : 1.0;
        }
      }
    }
  }

  return { blurSigmaPx, grainIntensity, grainSize, grainMonochrome };
}

/**
 * Estimates baseline angle, letter size, medial stroke color, weight, serifs, width, caps,
 * blur softness and film grain from the extracted strokes inside `quad`.
 */
export function analyzeWordStyle(
  rgba: Uint8Array | Uint8ClampedArray,
  cropRect: PixelBox,
  quad: Quad4,
  stroke: StrokeExtractionResult,
): WordStyleReading {
  const { w: width, h: height, x: ox, y: oy } = cropRect;
  const topDx = quad[1].x - quad[0].x;
  const topDy = quad[1].y - quad[0].y;
  const boxAngle = Math.atan2(topDy, topDx);
  const boxW = Math.max(12, Math.hypot(topDx, topDy));
  const boxH = Math.max(12, Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y));
  const boxCenter: Point = {
    x: (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25,
    y: (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25,
  };

  if (!stroke.found || stroke.corePixels < 6) {
    return {
      found: false,
      angleRad: boxAngle,
      baselineCenter: { x: boxCenter.x - Math.sin(boxAngle) * boxH * 0.25, y: boxCenter.y + Math.cos(boxAngle) * boxH * 0.25 },
      baselineSpanPx: boxW * 0.85,
      capHeightPx: Math.max(14, boxH * 0.62),
      baselineFraction: 0.78,
      inkHex: stroke.inkHex,
      inkRgb: stroke.inkRgb,
      strokeWidthPx: Math.max(2, boxH * 0.08),
      weightRatio: 0.12,
      fontWeight: 400,
      serifScore: 0,
      hasSerifs: false,
      widthRatio: 0.62,
      fontStretch: 100,
      monoScore: 0,
      isMonospace: false,
      italicScore: 0,
      isItalic: false,
      scriptScore: 0,
      isAllCaps: false,
      blurSigmaPx: 0,
      grainIntensity: 0,
      grainSize: 1,
      grainMonochrome: true,
      tightQuad: quad,
      glyphCount: 0,
    };
  }

  // 1. Estimate baseline angle from connected components of the extracted strokes.
  const rawComps = extractBinaryComps(stroke.core, width, height);
  const rawMaxH = rawComps.length ? Math.max(...rawComps.map((c) => c.h)) : boxH * 0.6;
  const rawMajor = rawComps.filter((c) => c.h >= Math.max(4, rawMaxH * 0.42));

  let angleRad = boxAngle;
  // First refine via PCA of foreground pixels if the line is elongated (width >= 1.7 * height).
  let sumX = 0, sumY = 0, nCore = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (stroke.core[row + x]) { sumX += x; sumY += y; nCore += 1; }
    }
  }
  const meanX = sumX / Math.max(1, nCore);
  const meanY = sumY / Math.max(1, nCore);
  let sxx = 0, syy = 0, sxy = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!stroke.core[row + x]) continue;
      const dx = x - meanX;
      const dy = y - meanY;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }
  }
  const trace = sxx + syy;
  const det = sxx * syy - sxy * sxy;
  const disc = Math.sqrt(Math.max(0, trace * trace * 0.25 - det));
  const lam1 = trace * 0.5 + disc;
  const lam2 = Math.max(1e-6, trace * 0.5 - disc);
  if (Math.sqrt(lam1 / lam2) >= 1.9) {
    let pcaAngle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    // Keep angle aligned within +/-45 deg of horizontal (or boxAngle).
    while (pcaAngle - boxAngle > Math.PI / 2) pcaAngle -= Math.PI;
    while (pcaAngle - boxAngle < -Math.PI / 2) pcaAngle += Math.PI;
    if (Math.abs(pcaAngle) <= (46 * Math.PI) / 180) angleRad = pcaAngle;
  }

  // Refine baseline angle using Theil-Sen median slope of component bottom-centers in the initial frame.
  const refineBaselineAngle = (initialAngle: number): number => {
    if (rawMajor.length < 3) return initialAngle;
    const cos = Math.cos(initialAngle);
    const sin = Math.sin(initialAngle);
    // Project each component's pixels to find its exact bottom point along `initialAngle`.
    const pts: Array<{ u: number; vBot: number; h: number }> = [];
    for (const c of rawMajor) {
      // Sample component bounding box corners/center for fast, accurate bottom estimate.
      let cMinV = Infinity, cMaxV = -Infinity;
      const uCenter = (c.cu - meanX) * cos + (c.cv - meanY) * sin;
      for (let y = c.v0; y <= c.v1; y += 1) {
        const row = y * width;
        for (let x = c.u0; x <= c.u1; x += 1) {
          if (!stroke.core[row + x]) continue;
          const v = -(x - meanX) * sin + (y - meanY) * cos;
          if (v < cMinV) cMinV = v;
          if (v > cMaxV) cMaxV = v;
        }
      }
      if (Number.isFinite(cMaxV)) pts.push({ u: uCenter, vBot: cMaxV, h: cMaxV - cMinV });
    }
    if (pts.length < 3) return initialAngle;
    pts.sort((a, b) => a.u - b.u);
    const medianH = medianOf(pts.map((p) => p.h));
    const slopes: number[] = [];
    for (let i = 0; i < pts.length; i += 1) {
      for (let j = i + 1; j < pts.length; j += 1) {
        const du = pts[j]!.u - pts[i]!.u;
        if (du < Math.max(8, medianH * 0.6)) continue;
        const dv = pts[j]!.vBot - pts[i]!.vBot;
        if (Math.abs(dv) > Math.max(6, medianH * 0.35) + du * 0.25) continue;
        slopes.push(dv / du);
      }
    }
    if (slopes.length < 2) return initialAngle;
    const deltaAngle = Math.atan(medianOf(slopes));
    return Math.abs(deltaAngle) <= (18 * Math.PI) / 180 ? initialAngle + deltaAngle : initialAngle;
  };
  angleRad = refineBaselineAngle(angleRad);
  // Snap tiny sub-0.6 deg jitter on horizontal text cleanly to 0 deg.
  if (Math.abs(angleRad) < (0.6 * Math.PI) / 180) angleRad = 0;

  // 2. Rasterize `stroke.core` into a tight baseline-aligned binary grid (u, v) for exact typography metrics.
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!stroke.core[row + x]) continue;
      const u = (x - meanX) * cos + (y - meanY) * sin;
      const v = -(x - meanX) * sin + (y - meanY) * cos;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }
  const pad = 2;
  const u0 = Math.floor(minU) - pad;
  const v0 = Math.floor(minV) - pad;
  const rotW = Math.max(4, Math.ceil(maxU) - u0 + pad + 1);
  const rotH = Math.max(4, Math.ceil(maxV) - v0 + pad + 1);
  const rotMask = new Uint8Array(rotW * rotH);
  for (let rv = 0; rv < rotH; rv += 1) {
    const v = v0 + rv;
    for (let ru = 0; ru < rotW; ru += 1) {
      const u = u0 + ru;
      const sx = Math.round(meanX + u * cos - v * sin);
      const sy = Math.round(meanY + u * sin + v * cos);
      if (sx >= 0 && sx < width && sy >= 0 && sy < height && stroke.core[sy * width + sx]) {
        rotMask[rv * rotW + ru] = 1;
      }
    }
  }

  const typo = measureMaskTypographyFeatures(rotMask, rotW, rotH);
  const optics = measureLocalOptics(rgba, width, height, stroke.core, stroke.fillMask, stroke.inkRgb);

  // Convert rotated baseline & tight bounding box back to document coordinates.
  const toDoc = (u: number, v: number): Point => ({
    x: ox + meanX + u * cos - v * sin,
    y: oy + meanY + u * sin + v * cos,
  });
  const baselineV = v0 + typo.baselineY;
  const capTopV = v0 + typo.capTopY;
  const lineU0 = minU;
  const lineU1 = maxU + 1;
  const baselineSpanPx = Math.max(8, lineU1 - lineU0);
  const baselineCenter = toDoc((lineU0 + lineU1) * 0.5, baselineV);

  // Tight baseline-aligned quad with generous room for ascenders, descenders, and slight padding.
  const qTop = Math.min(minV, capTopV) - Math.max(4, typo.capHeightPx * 0.18);
  const qBot = Math.max(maxV + 1, baselineV + typo.capHeightPx * 0.28) + Math.max(3, typo.capHeightPx * 0.1);
  const qLeft = lineU0 - Math.max(6, typo.capHeightPx * 0.22);
  const qRight = lineU1 + Math.max(6, typo.capHeightPx * 0.22);
  const tightQuad: Quad4 = [
    toDoc(qLeft, qTop),
    toDoc(qRight, qTop),
    toDoc(qRight, qBot),
    toDoc(qLeft, qBot),
  ];
  const baselineFraction = Math.max(0.35, Math.min(0.92, (baselineV - qTop) / Math.max(1, qBot - qTop)));

  return {
    found: true,
    angleRad,
    baselineCenter,
    baselineSpanPx,
    capHeightPx: typo.capHeightPx,
    baselineFraction,
    inkHex: stroke.inkHex,
    inkRgb: stroke.inkRgb,
    strokeWidthPx: typo.strokeWidthPx,
    weightRatio: typo.weightRatio,
    fontWeight: typo.fontWeight,
    serifScore: typo.serifScore,
    hasSerifs: typo.serifScore >= 0.42,
    widthRatio: typo.widthRatio,
    fontStretch: typo.fontStretch,
    monoScore: typo.monoScore,
    isMonospace: typo.monoScore >= 0.58,
    italicScore: typo.italicScore,
    isItalic: typo.italicScore >= 0.24,
    scriptScore: typo.scriptScore,
    isAllCaps: typo.isAllCaps,
    blurSigmaPx: optics.blurSigmaPx,
    grainIntensity: optics.grainIntensity,
    grainSize: optics.grainSize,
    grainMonochrome: optics.grainMonochrome,
    tightQuad,
    glyphCount: typo.glyphCount,
  };
}
