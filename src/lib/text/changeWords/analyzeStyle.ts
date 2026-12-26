import type { Point } from '@/model/types';
import { INK_EDGE, measureGlyph, type InkShape } from './glyphShapes';
import { medianOf, percentileOf, PIXEL_SOFTNESS } from './strokeMask';
import type { PixelBox, Quad4, StrokeExtractionResult, WordStyleReading } from './types';

/** From these shares of ink on, one after the other, letters that touch with their soft edges fall apart. */
const LEVELS = [INK_EDGE, 0.5, 0.65, 0.8];

interface InkPart {
  readonly id: number;
  /** One of its pixels. */
  readonly at: number;
  readonly u0: number;
  readonly u1: number;
  readonly v0: number;
  readonly v1: number;
  readonly w: number;
  readonly h: number;
  readonly cu: number;
  readonly cv: number;
}

/** The separate pieces of ink, each with its box; `labels` says which piece a pixel belongs to. */
function inkParts(mask: Uint8Array, width: number, height: number): { readonly parts: InkPart[]; readonly labels: Int32Array } {
  const count = width * height;
  const labels = new Int32Array(count);
  const stack = new Int32Array(count);
  const parts: InkPart[] = [];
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
    if (area >= 3) parts.push({ id, at: start, u0, u1, v0, v1, w: u1 - u0 + 1, h: v1 - v0 + 1, cu: su / area, cv: sv / area });
  }
  return { parts, labels };
}

/** The pieces tall enough to be letters: dots, commas and specks fall away. */
function letterParts(parts: readonly InkPart[], tallest = Math.max(...parts.map((part) => part.h))): readonly InkPart[] {
  return parts.filter((part) => part.h >= Math.max(4, tallest * 0.42));
}

/** Reads a level line of ink: where its baseline and the tops of its letters lie, and the shape of every letter. */
function readLine(tone: Float32Array, width: number, height: number): {
  readonly baseline: number;
  readonly capHeight: number;
  readonly glyphs: readonly InkShape[];
} | null {
  const levels = LEVELS.map((level) => inkParts(Uint8Array.from(tone, (value) => (value >= level ? 1 : 0)), width, height));
  const { parts } = levels[0]!;
  if (parts.length === 0) return null;
  const letters = letterParts(parts);
  const tallest = Math.max(...letters.map((part) => part.h));

  // Letters that hang below the line (g, p, y) do not say where it is.
  const rough = medianOf(letters.map((part) => part.v1 + 1));
  const standing = letters.filter((part) => part.v1 + 1 <= rough + Math.max(2, tallest * 0.15));
  const baseline = medianOf(standing.map((part) => part.v1 + 1));
  const heights = letters.map((part) => Math.max(1, baseline - part.v0)).sort((a, b) => a - b);

  const partsOf = (part: InkPart, level: number): InkShape[] => {
    const next = levels[level + 1];
    if (!next) return [];
    const inside = letterParts(next.parts.filter(({ at }) => levels[level]!.labels[at] === part.id), tallest);
    return inside.length === 1 ? partsOf(inside[0]!, level + 1) : inside.map((piece) => shapeOf(piece, level + 1));
  };
  const shapeOf = (part: InkPart, level: number): InkShape => {
    const { labels } = levels[level]!;
    const glyph = measureGlyph((x, y) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return 0;
      const owner = labels[y * width + x]!;
      return owner === part.id || owner === 0 ? tone[y * width + x]! : 0;
    }, part.u0, part.v0, part.u1, part.v1);
    return { ...glyph, bottom: glyph.bottom - baseline, parts: partsOf(part, level) };
  };
  return { baseline, capHeight: Math.max(6, percentileOf(heights, 0.88)), glyphs: letters.map((part) => shapeOf(part, 0)) };
}

/**
 * How soft the edges in a map of ink are, as the sigma of a blur. A soft edge leaves partly covered pixels beside it: for a
 * blur, `cover * (1 - cover)` summed over them is sigma / sqrt(pi) for each pixel of edge, and the slope of the ink summed
 * over the same pixels is that edge's length.
 */
function edgeSoftness(tone: Float32Array, width: number, height: number): number {
  let partly = 0;
  let edge = 0;
  for (let y = 0; y < height - 1; y += 1) {
    for (let x = 0; x < width - 1; x += 1) {
      const i = y * width + x;
      const cover = Math.min(1, tone[i]!);
      partly += cover * (1 - cover);
      edge += Math.hypot(Math.min(1, tone[i + 1]!) - cover, Math.min(1, tone[i + width]!) - cover);
    }
  }
  return edge > 0 ? Math.sqrt(Math.PI) * partly / edge : 0;
}

/**
 * Estimates additional Gaussian softness (sigma in px) on the old strokes and
 * local film-grain statistics on quiet background pixels around the strokes.
 */
function measureLocalOptics(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  tone: Float32Array,
  fillMask: Uint8Array,
  inkRgb: readonly [number, number, number],
): { readonly blurSigmaPx: number; readonly grainIntensity: number; readonly grainSize: number; readonly grainMonochrome: boolean } {
  const count = width * height;
  const luma = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const p = i * 4;
    luma[i] = (0.2126 * rgba[p]! + 0.7152 * rgba[p + 1]! + 0.0722 * rgba[p + 2]!) / 255;
  }

  const blurSigmaPx = Math.min(5, Math.round(Math.sqrt(Math.max(0, edgeSoftness(tone, width, height) ** 2 - PIXEL_SOFTNESS ** 2)) * 20) / 20);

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

/** Reads the old words inside `quad`: angle, baseline, letters, color, softness and film grain. Null when there are none. */
export function analyzeWordStyle(
  rgba: Uint8Array | Uint8ClampedArray,
  cropRect: PixelBox,
  quad: Quad4,
  stroke: StrokeExtractionResult,
): WordStyleReading | null {
  if (!stroke.found) return null;
  const { w: width, h: height, x: ox, y: oy } = cropRect;
  const boxAngle = Math.atan2(quad[1].y - quad[0].y, quad[1].x - quad[0].x);

  // 1. Estimate baseline angle from connected components of the extracted strokes.
  const rawMajor = letterParts(inkParts(stroke.core, width, height).parts);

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

  // 2. Turn the strokes level, soft edges kept, to read the letters. Around a whole pixel, so that a level line keeps its own.
  const midX = Math.round(meanX);
  const midY = Math.round(meanY);
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!stroke.core[row + x]) continue;
      const u = (x - midX) * cos + (y - midY) * sin;
      const v = -(x - midX) * sin + (y - midY) * cos;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }
  const pad = 2;
  const u0 = Math.floor(minU) - pad;
  const v0 = Math.floor(minV) - pad;
  const levelW = Math.max(4, Math.ceil(maxU) - u0 + pad + 1);
  const levelH = Math.max(4, Math.ceil(maxV) - v0 + pad + 1);
  const level = new Float32Array(levelW * levelH);
  const toneAt = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : stroke.tone[y * width + x]!);
  for (let row = 0; row < levelH; row += 1) {
    const v = v0 + row;
    for (let column = 0; column < levelW; column += 1) {
      const u = u0 + column;
      const x = midX + u * cos - v * sin;
      const y = midY + u * sin + v * cos;
      const left = Math.floor(x), top = Math.floor(y);
      const fx = x - left, fy = y - top;
      level[row * levelW + column] = (toneAt(left, top) * (1 - fx) + toneAt(left + 1, top) * fx) * (1 - fy)
        + (toneAt(left, top + 1) * (1 - fx) + toneAt(left + 1, top + 1) * fx) * fy;
    }
  }

  const line = readLine(level, levelW, levelH);
  if (!line) return null;
  const optics = measureLocalOptics(rgba, width, height, stroke.tone, stroke.fillMask, stroke.inkRgb);

  // Convert the level line back to document coordinates.
  const toDoc = (u: number, v: number): Point => ({
    x: ox + midX + 0.5 + (u - 0.5) * cos - (v - 0.5) * sin,
    y: oy + midY + 0.5 + (u - 0.5) * sin + (v - 0.5) * cos,
  });
  const { capHeight } = line;
  const baselineV = v0 + line.baseline;
  const lineU0 = minU;
  const lineU1 = maxU + 1;

  // Tight baseline-aligned quad with generous room for ascenders, descenders, and slight padding.
  const qTop = Math.min(minV, baselineV - capHeight) - Math.max(4, capHeight * 0.18);
  const qBot = Math.max(maxV + 1, baselineV + capHeight * 0.28) + Math.max(3, capHeight * 0.1);
  const qLeft = lineU0 - Math.max(6, capHeight * 0.22);
  const qRight = lineU1 + Math.max(6, capHeight * 0.22);

  return {
    angleRad,
    baselineCenter: toDoc((lineU0 + lineU1) * 0.5, baselineV),
    capHeightPx: capHeight,
    baselineFraction: Math.max(0.35, Math.min(0.92, (baselineV - qTop) / Math.max(1, qBot - qTop))),
    inkHex: stroke.inkHex,
    groundHex: stroke.groundHex,
    inkReach: stroke.inkReach,
    inkThrough: stroke.inkThrough,
    glyphs: line.glyphs,
    glyphSoftnessPx: edgeSoftness(level, levelW, levelH),
    ...optics,
    tightQuad: [toDoc(qLeft, qTop), toDoc(qRight, qTop), toDoc(qRight, qBot), toDoc(qLeft, qBot)],
  };
}
