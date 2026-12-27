/**
 * On-device private detail finders for Edit ▸ Hide Private Details….
 *
 * Everything runs locally in memory inside `hidePrivateDetails.worker.ts`:
 * 1. Number plates and lines of small writing (labels, parcel addresses, house numbers, names on screens) using
 *    two-scale adaptive contrast connected components (`labelComponents`), collinear tilted-line grouping with
 *    thin-letter (`I`/`l`/`1`) and touching-letter (`TRA`) attachment, 2-character framed house numbers, and
 *    plate-frame verification.
 * 2. The mask of a clicked thing, as large as the photo, packed small.
 */

import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import type { HidePrivateContours, HidePrivateMask, HidePrivateRect } from './hidePrivateTypes';
import { extractMaskContours } from './redactPixels';

export interface DetectedTextOrPlate {
  readonly kind: 'plate' | 'text';
  readonly rect: HidePrivateRect;
  readonly score: number;
}

function rectIntersectionArea(a: HidePrivateRect, b: HidePrivateRect): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  return x1 > x0 && y1 > y0 ? (x1 - x0) * (y1 - y0) : 0;
}

function rectIou(a: HidePrivateRect, b: HidePrivateRect): number {
  const inter = rectIntersectionArea(a, b);
  if (inter <= 0) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

// ---------------------------------------------------------------------------
// Classical on-device detector for number plates & lines of small writing
// ---------------------------------------------------------------------------

interface GlyphCC {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly cx: number;
  readonly cy: number;
  readonly area: number;
  readonly strokeWidth: number;
  readonly fgMean: number;
  readonly bgMean: number;
  readonly polarity: 0 | 1; // 0 = dark-on-light, 1 = light-on-dark
  /** True for thin vertical glyphs (`I`, `l`, `1`) or touching multi-letter clusters (`TRA`) attached to formed lines. */
  readonly auxiliary?: boolean;
}

function buildIntegralImages(luma: Uint8Array, width: number, height: number): { readonly sum: Float64Array; readonly sumSq: Float64Array } {
  const stride = width + 1;
  const sum = new Float64Array(stride * (height + 1));
  const sumSq = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let rowS = 0;
    let rowSq = 0;
    const srcRow = y * width;
    const curRow = (y + 1) * stride;
    const prevRow = y * stride;
    for (let x = 0; x < width; x += 1) {
      const v = luma[srcRow + x]!;
      rowS += v;
      rowSq += v * v;
      sum[curRow + x + 1] = sum[prevRow + x + 1]! + rowS;
      sumSq[curRow + x + 1] = sumSq[prevRow + x + 1]! + rowSq;
    }
  }
  return { sum, sumSq };
}

function boxMeanStd(
  sum: Float64Array,
  sumSq: Float64Array,
  stride: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): { readonly mean: number; readonly std: number } {
  const count = Math.max(1, (x1 - x0) * (y1 - y0));
  const s = sum[y1 * stride + x1]! - sum[y0 * stride + x1]! - sum[y1 * stride + x0]! + sum[y0 * stride + x0]!;
  const sq = sumSq[y1 * stride + x1]! - sumSq[y0 * stride + x1]! - sumSq[y1 * stride + x0]! + sumSq[y0 * stride + x0]!;
  const mean = s / count;
  const variance = Math.max(0, sq / count - mean * mean);
  return { mean, std: Math.sqrt(variance) };
}

interface ScaleGlyphSet {
  readonly primary: GlyphCC[];
  readonly auxiliary: GlyphCC[];
}

function extractGlyphsForScale(
  luma: Uint8Array,
  sum: Float64Array,
  sumSq: Float64Array,
  width: number,
  height: number,
  radius: number,
  minH: number,
  maxH: number,
): { readonly darkOnLight: ScaleGlyphSet; readonly lightOnDark: ScaleGlyphSet } {
  const n = width * height;
  const stride = width + 1;
  const darkMask = new Uint8Array(n);
  const lightMask = new Uint8Array(n);

  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const { mean, std } = boxMeanStd(sum, sumSq, stride, x0, y0, x1, y1);
      const v = luma[row + x]!;
      const thresh = Math.max(19, std * 0.24 + 10);
      if (mean - v >= thresh) darkMask[row + x] = 1;
      else if (v - mean >= thresh) lightMask[row + x] = 1;
    }
  }

  const collect = (mask: Uint8Array, polarity: 0 | 1): ScaleGlyphSet => {
    const { components, labels } = labelComponents(mask, width, height, 8);
    const primary: GlyphCC[] = [];
    const auxiliary: GlyphCC[] = [];
    const minAuxH = Math.max(5, Math.floor(minH * 0.72));
    const maxArea = Math.min(4096, Math.round(maxH * maxH * 6));

    for (const comp of components) {
      if (comp.touchesFrame) continue;
      const area = comp.pixels;
      const { x: minX, y: minY, width: w, height: h } = comp.box;
      if (area < 4 || area > maxArea || h < minAuxH || h > maxH || w > h * 5.6) continue;

      const fill = area / Math.max(1, w * h);
      const isThinVertical = w >= 1 && w <= Math.max(4, Math.round(h * 0.36)) && h / Math.max(1, w) >= 2.1 && fill >= 0.45;
      const isPrimaryCandidate = h >= minH && w >= 2 && w <= h * 2.6 && area >= 7 && fill >= 0.12 && (fill <= 0.94 || isThinVertical);
      const isMergedCluster = h >= minH && w > h * 2.6 && w <= h * 5.6 && area >= 14 && fill >= 0.14 && fill <= 0.86;
      if (!isPrimaryCandidate && !isThinVertical && !isMergedCluster) continue;

      let fgSum = 0;
      let bgSum = 0;
      let bgCount = 0;
      let perimeter = 0;
      const maxX = minX + w - 1;
      const maxY = minY + h - 1;
      for (let cy = minY; cy <= maxY; cy += 1) {
        const row = cy * width;
        for (let cx = minX; cx <= maxX; cx += 1) {
          const idx = row + cx;
          if (labels[idx] !== comp.id) continue;
          fgSum += luma[idx]!;
          const left = idx - 1;
          const right = idx + 1;
          const up = idx - width;
          const down = idx + width;
          if (!mask[left]) { perimeter += 1; bgSum += luma[left]!; bgCount += 1; }
          if (!mask[right]) { perimeter += 1; bgSum += luma[right]!; bgCount += 1; }
          if (!mask[up]) { perimeter += 1; bgSum += luma[up]!; bgCount += 1; }
          if (!mask[down]) { perimeter += 1; bgSum += luma[down]!; bgCount += 1; }
        }
      }

      const fgMean = fgSum / area;
      const bgMean = bgCount > 0 ? bgSum / bgCount : fgMean;
      if (Math.abs(fgMean - bgMean) < 24) continue;
      const strokeWidth = (2 * area) / Math.max(1, perimeter);

      const glyph: GlyphCC = {
        x: minX,
        y: minY,
        w,
        h,
        cx: minX + w * 0.5,
        cy: minY + h * 0.5,
        area,
        strokeWidth,
        fgMean,
        bgMean,
        polarity,
      };

      if (isPrimaryCandidate && strokeWidth >= 0.65 && strokeWidth <= h * 0.48) {
        // Keep solid narrow bars (`I`/`l`/`1`) out of standalone line seeds if very narrow (`w <= 2`),
        // letting them attach reliably to real lines without turning pinstripes into false text.
        if (w <= 2 && fill > 0.90) {
          auxiliary.push({ ...glyph, auxiliary: true });
        } else {
          primary.push(glyph);
        }
      } else if (isThinVertical && strokeWidth >= 0.55 && strokeWidth <= Math.max(2.5, h * 0.42)) {
        auxiliary.push({ ...glyph, auxiliary: true });
      } else if (isMergedCluster && strokeWidth >= 0.65 && strokeWidth <= h * 0.48 && Math.abs(fgMean - bgMean) >= 28) {
        auxiliary.push({ ...glyph, auxiliary: true });
      }
    }
    return { primary, auxiliary };
  };

  return {
    darkOnLight: collect(darkMask, 0),
    lightOnDark: collect(lightMask, 1),
  };
}

interface CandidateLine {
  readonly rect: HidePrivateRect;
  readonly glyphs: readonly GlyphCC[];
  readonly polarity: 0 | 1;
  readonly score: number;
  readonly bgMean: number;
  readonly slope: number;
  readonly meanH: number;
  readonly xMean: number;
  readonly yMean: number;
}

/** Verifies whether a compact text candidate sits inside a contrasting rectangular plaque/plate frame on all 4 sides. */
function findContrastingPlaqueAroundRect(
  rect: HidePrivateRect,
  polarity: 0 | 1,
  bgMean: number,
  luma: Uint8Array,
  width: number,
  height: number,
  minAspect: number,
  maxAspect: number,
  minDrop: number,
  maxExpandXRatio = 0.65,
  maxExpandYRatio = 0.85,
  isBgOverride?: (x: number, y: number) => boolean,
): HidePrivateRect | null {
  const isBg = isBgOverride ?? ((x: number, y: number): boolean => (
    polarity === 0 ? luma[y * width + x]! >= Math.max(115, bgMean - 40) : luma[y * width + x]! <= Math.min(130, bgMean + 40)
  ));
  const maxExpandY = Math.max(4, Math.round(rect.h * maxExpandYRatio));
  const maxExpandX = Math.max(6, Math.round(rect.w * maxExpandXRatio));
  let top = Math.max(0, Math.floor(rect.y));
  let bot = Math.min(height - 1, Math.ceil(rect.y + rect.h) - 1);
  let left = Math.max(0, Math.floor(rect.x));
  let right = Math.min(width - 1, Math.ceil(rect.x + rect.w) - 1);

  const rowShare = (y: number, x0: number, x1: number): number => {
    let ok = 0;
    let total = 0;
    for (let x = x0; x <= x1; x += 2) { total += 1; if (isBg(x, y)) ok += 1; }
    return total > 0 ? ok / total : 0;
  };
  const colShare = (x: number, y0: number, y1: number): number => {
    let ok = 0;
    let total = 0;
    for (let y = y0; y <= y1; y += 2) { total += 1; if (isBg(x, y)) ok += 1; }
    return total > 0 ? ok / total : 0;
  };

  for (let s = 0; s < maxExpandY && top > 0; s += 1) { if (rowShare(top - 1, left, right) >= 0.55) top -= 1; else break; }
  for (let s = 0; s < maxExpandY && bot < height - 1; s += 1) { if (rowShare(bot + 1, left, right) >= 0.55) bot += 1; else break; }
  for (let s = 0; s < maxExpandX && left > 0; s += 1) { if (colShare(left - 1, top, bot) >= 0.50) left -= 1; else break; }
  for (let s = 0; s < maxExpandX && right < width - 1; s += 1) { if (colShare(right + 1, top, bot) >= 0.50) right += 1; else break; }

  const pw = right - left + 1;
  const ph = bot - top + 1;
  const aspect = pw / Math.max(1, ph);
  if (aspect < minAspect || aspect > maxAspect || pw < 18 || ph < 10 || pw > width * 0.40) return null;

  const ring = Math.max(3, Math.round(ph * 0.35));
  const topY = Math.max(0, top - ring);
  const botY = Math.min(height - 1, bot + ring);
  const leftX = Math.max(0, left - ring);
  const rightX = Math.min(width - 1, right + ring);
  const sampleEdge = (vals: number[]): number => {
    if (vals.length === 0) return bgMean;
    vals.sort((a, b) => a - b);
    const idx = polarity === 0 ? Math.floor(vals.length * 0.72) : Math.floor(vals.length * 0.28);
    return vals[Math.min(vals.length - 1, idx)]!;
  };
  const tVals: number[] = [];
  const bVals: number[] = [];
  for (let x = left; x <= right; x += 2) { tVals.push(luma[topY * width + x]!); bVals.push(luma[botY * width + x]!); }
  const lVals: number[] = [];
  const rVals: number[] = [];
  for (let y = top; y <= bot; y += 2) { lVals.push(luma[y * width + leftX]!); rVals.push(luma[y * width + rightX]!); }
  const diff = (edgeVal: number) => (polarity === 0 ? bgMean - edgeVal : edgeVal - bgMean);
  if (diff(sampleEdge(tVals)) < minDrop || diff(sampleEdge(bVals)) < minDrop
    || diff(sampleEdge(lVals)) < minDrop - 4 || diff(sampleEdge(rVals)) < minDrop - 4) {
    return null;
  }
  return { x: left, y: top, w: pw, h: ph };
}

function groupGlyphsIntoLines(
  glyphSet: ScaleGlyphSet,
  luma: Uint8Array,
  rgba: Uint8Array,
  width: number,
  height: number,
): CandidateLine[] {
  const { primary, auxiliary } = glyphSet;
  if (primary.length < 2) return [];
  const sorted = [...primary].sort((a, b) => a.x - b.x || a.y - b.y);
  const n = sorted.length;
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i += 1) parent[i] = i;
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r]!;
    let c = i;
    while (parent[c] !== r) { const p = parent[c]!; parent[c] = r; c = p; }
    return r;
  };
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let i = 0; i < n; i += 1) {
    const a = sorted[i]!;
    for (let j = i + 1; j < n; j += 1) {
      const b = sorted[j]!;
      const maxH = Math.max(a.h, b.h);
      const minH = Math.min(a.h, b.h);
      const gap = b.x - (a.x + a.w);
      if (gap > Math.max(a.h * 2.4, 96)) break;
      if (gap < -minH * 0.35 || gap > maxH * 1.85) continue;
      if (maxH / Math.max(1, minH) > 1.85) continue;
      const dy = Math.abs(a.cy - b.cy);
      const dx = Math.max(1, b.cx - a.cx);
      // Allow horizontal lines and slightly tilted plates/labels (up to ~16 deg).
      if (dy > Math.min(maxH * 0.52, dx * 0.32 + maxH * 0.25)) continue;
      if (Math.abs(a.fgMean - b.fgMean) > 52 || Math.abs(a.bgMean - b.bgMean) > 48) continue;
      unite(i, j);
    }
  }

  const groups = new Map<number, GlyphCC[]>();
  for (let i = 0; i < n; i += 1) {
    const r = find(i);
    const list = groups.get(r);
    if (list) list.push(sorted[i]!);
    else groups.set(r, [sorted[i]!]);
  }

  const attachPool: readonly GlyphCC[] = [...auxiliary, ...primary];
  const rawLines: CandidateLine[] = [];

  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.cx - b.cx);

    const subLines: GlyphCC[][] = [[list[0]!]];
    for (let i = 1; i < list.length; i += 1) {
      const prev = list[i - 1]!;
      const cur = list[i]!;
      const mh = Math.max(prev.h, cur.h);
      const gap = cur.x - (prev.x + prev.w);
      if (gap > mh * 2.15 || Math.abs(cur.cy - prev.cy) > mh * 0.65) {
        subLines.push([cur]);
      } else {
        subLines[subLines.length - 1]!.push(cur);
      }
    }

    for (const seedLine of subLines) {
      if (seedLine.length < 2) continue;
      const isTwoCharCandidate = seedLine.length === 2;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let hSum = 0;
      let swSum = 0;
      let wSum = 0;
      let fillSum = 0;
      let fgSum = 0;
      let bgSum = 0;
      let xMean = 0;
      let yMean = 0;
      for (const g of seedLine) {
        if (g.x < minX) minX = g.x;
        if (g.y < minY) minY = g.y;
        if (g.x + g.w > maxX) maxX = g.x + g.w;
        if (g.y + g.h > maxY) maxY = g.y + g.h;
        hSum += g.h;
        swSum += g.strokeWidth;
        wSum += g.w;
        fillSum += g.area / Math.max(1, g.w * g.h);
        fgSum += g.fgMean;
        bgSum += g.bgMean;
        xMean += g.cx;
        yMean += g.cy;
      }
      const k = seedLine.length;
      const meanH = hSum / k;
      const meanSw = swSum / k;
      const meanW = wSum / k;
      const meanFill = fillSum / k;
      const meanFg = fgSum / k;
      const meanBg = bgSum / k;
      xMean /= k;
      yMean /= k;

      const lineW = maxX - minX;
      const lineH = maxY - minY;
      if (isTwoCharCandidate) {
        // Strict validation for 2-character framed house numbers ("42", "7A"): must be clear, tall enough,
        // horizontally close, and surrounded on all 4 sides by a contrasting plaque/plate frame.
        const [g0, g1] = seedLine as [GlyphCC, GlyphCC];
        const gap = g1.x - (g0.x + g0.w);
        if (meanH < 10 || lineW < 12 || gap < -2 || gap > meanH * 0.85 || Math.abs(g1.cy - g0.cy) > meanH * 0.25) continue;
        if (Math.max(g0.h, g1.h) / Math.max(1, Math.min(g0.h, g1.h)) > 1.35) continue;
        const contrast = Math.abs(meanFg - meanBg);
        if (contrast < 62) continue;
        const plaque = findContrastingPlaqueAroundRect(
          { x: minX, y: minY, w: lineW, h: lineH },
          g0.polarity,
          meanBg,
          luma,
          width,
          height,
          0.95,
          3.8,
          28,
        );
        if (!plaque) continue;
        // Also absorb any adjacent thin glyph ("1" or "A" or "7") inside the same plaque.
        const padX = Math.max(3, Math.round(meanH * 0.25));
        const padY = Math.max(2, Math.round(meanH * 0.20));
        const rx = Math.max(0, Math.min(minX - padX, plaque.x));
        const ry = Math.max(0, Math.min(minY - padY, plaque.y));
        const rw = Math.min(width - rx, Math.max(maxX + padX, plaque.x + plaque.w) - rx);
        const rh = Math.min(height - ry, Math.max(maxY + padY, plaque.y + plaque.h) - ry);
        rawLines.push({
          rect: { x: rx, y: ry, w: rw, h: rh },
          glyphs: seedLine,
          polarity: g0.polarity,
          score: (contrast / 100) + 0.65,
          bgMean: meanBg,
          slope: 0,
          meanH,
          xMean,
          yMean,
        });
        continue;
      }

      if (lineW < 24 || lineH < 7 || lineW / Math.max(1, lineH) < 1.55) continue;

      // Fit centerline `y = m*x + c` and check height, stroke, and background consistency.
      let sxx = 0;
      let sxy = 0;
      let hVar = 0;
      let swVar = 0;
      let wVar = 0;
      let bgVar = 0;
      let fgVar = 0;
      for (const g of seedLine) {
        const dx = g.cx - xMean;
        const dy = g.cy - yMean;
        sxx += dx * dx;
        sxy += dx * dy;
        hVar += (g.h - meanH) * (g.h - meanH);
        swVar += (g.strokeWidth - meanSw) * (g.strokeWidth - meanSw);
        wVar += (g.w - meanW) * (g.w - meanW);
        bgVar += (g.bgMean - meanBg) * (g.bgMean - meanBg);
        fgVar += (g.fgMean - meanFg) * (g.fgMean - meanFg);
      }
      const slope = sxx > 1 ? sxy / sxx : 0;
      if (Math.abs(slope) > 0.30) continue;
      if (lineH - Math.abs(slope) * lineW > meanH * 2.15) continue;

      let residSq = 0;
      for (const g of seedLine) {
        const predY = yMean + slope * (g.cx - xMean);
        const err = g.cy - predY;
        residSq += err * err;
      }
      const residRms = Math.sqrt(residSq / k);
      if (residRms > meanH * 0.24) continue;

      const hCv = Math.sqrt(hVar / k) / Math.max(1, meanH);
      const swCv = Math.sqrt(swVar / k) / Math.max(0.5, meanSw);
      const wCv = Math.sqrt(wVar / k) / Math.max(1, meanW);
      const bgStd = Math.sqrt(bgVar / k);
      const fgStd = Math.sqrt(fgVar / k);
      if (hCv > 0.38 || swCv > 0.52 || bgStd > 24 || fgStd > 28) continue;

      // Reject strictly periodic architectural grids / blinds / knit-mesh dots.
      if (k >= 6 && wCv < 0.08 && meanFill > 0.72) continue;
      if (k <= 5 && wCv < 0.14 && hCv < 0.14 && meanFill > 0.62) continue;

      // How quiet the ground is just above and below the letters, along the line as it lies (kills asphalt, carpet, and foliage).
      let above = 0;
      let below = 0;
      for (const g of seedLine) {
        const middle = yMean + slope * (g.cx - xMean);
        above = Math.max(above, middle - g.y);
        below = Math.max(below, g.y + g.h - middle);
      }
      const clear = Math.max(2, meanH * 0.25);
      const sx0 = Math.max(0, Math.floor(minX));
      const sx1 = Math.min(width - 1, Math.ceil(maxX));
      let borderSum = 0;
      let borderSq = 0;
      let borderN = 0;
      let satSum = 0;
      for (let sx = sx0; sx <= sx1; sx += 2) {
        const middle = yMean + slope * (sx - xMean);
        for (const sy of [Math.max(0, Math.floor(middle - above - clear)), Math.min(height - 1, Math.ceil(middle + below + clear))]) {
          const idx = sy * width + sx;
          const v = luma[idx]!;
          borderSum += v;
          borderSq += v * v;
          borderN += 1;
          const r = rgba[idx * 4]!;
          const g = rgba[idx * 4 + 1]!;
          const b = rgba[idx * 4 + 2]!;
          satSum += Math.max(r, g, b) - Math.min(r, g, b);
        }
      }
      const bMean = borderN > 0 ? borderSum / borderN : meanBg;
      const bStd = borderN > 0 ? Math.sqrt(Math.max(0, borderSq / borderN - bMean * bMean)) : 50;
      const contrast = Math.abs(meanFg - meanBg);
      const snr = contrast / Math.max(8, bStd);
      if (contrast < 44) continue;
      if (k <= 4 && (contrast < 58 || bStd > 24 || snr < 2.8 || meanH < 8)) continue;
      if (bStd > 30 && contrast < 90) continue;
      if (bStd > 46 || snr < 2.15) continue;

      const meanSat = borderN > 0 ? satSum / borderN : 0;
      const score = (contrast / 100) + Math.min(1.5, Math.log2(Math.max(2, k)) * 0.36) - (bStd / 60) - (residRms / Math.max(1, meanH)) + (meanSat < 45 ? 0.15 : 0);
      // Reject noisy low-score short glints on textured surfaces (e.g. wet-road reflections).
      if (score < 0.72 || (score < 1.15 && (k <= 5 || bStd > 22))) continue;

      // Extend along the fitted centerline `y = yMean + slope * (x - xMean)` to pull in thin vertical letters
      // (`I`, `l`, `1`) and merged touching-letter prefixes/suffixes (`TRA`) that sit cleanly on this line.
      const attached = new Set<GlyphCC>(seedLine);
      let extMinX = minX;
      let extMaxX = maxX;
      let extMinY = minY;
      let extMaxY = maxY;
      let grew = true;
      while (grew) {
        grew = false;
        for (const cand of attachPool) {
          if (attached.has(cand)) continue;
          if (cand.h < meanH * 0.55 || cand.h > meanH * 1.65) continue;
          if (Math.abs(cand.fgMean - meanFg) > 58 || Math.abs(cand.bgMean - meanBg) > 54) continue;
          const leftGap = extMinX - (cand.x + cand.w);
          const rightGap = cand.x - extMaxX;
          const maxGap = meanH * 1.85;
          const touchesLeft = leftGap >= -meanH * 0.35 && leftGap <= maxGap;
          const touchesRight = rightGap >= -meanH * 0.35 && rightGap <= maxGap;
          const insideX = cand.x >= extMinX - meanH * 0.25 && cand.x + cand.w <= extMaxX + meanH * 0.25;
          if (!touchesLeft && !touchesRight && !insideX) continue;
          const predY = yMean + slope * (cand.cx - xMean);
          if (Math.abs(cand.cy - predY) > meanH * 0.52) continue;
          attached.add(cand);
          if (cand.x < extMinX) extMinX = cand.x;
          if (cand.x + cand.w > extMaxX) extMaxX = cand.x + cand.w;
          if (cand.y < extMinY) extMinY = cand.y;
          if (cand.y + cand.h > extMaxY) extMaxY = cand.y + cand.h;
          grew = true;
        }
      }

      const extendedGlyphs = [...attached].sort((a, b) => a.cx - b.cx);
      const padX = Math.max(4, Math.round(meanH * 0.34));
      const padY = Math.max(3, Math.round(meanH * 0.32));
      const rx = Math.max(0, extMinX - padX);
      const ry = Math.max(0, extMinY - padY);
      const rw = Math.min(width - rx, (extMaxX - extMinX) + padX * 2);
      const rh = Math.min(height - ry, (extMaxY - extMinY) + padY * 2);

      rawLines.push({
        rect: { x: rx, y: ry, w: rw, h: rh },
        glyphs: extendedGlyphs,
        polarity: seedLine[0]!.polarity,
        score,
        bgMean: meanBg,
        slope,
        meanH,
        xMean,
        yMean,
      });
    }
  }

  // Merge collinear fragments of the same tilted line split across a wide word space.
  rawLines.sort((a, b) => a.rect.x - b.rect.x);
  const merged: CandidateLine[] = [];
  for (const line of rawLines) {
    const mateIdx = merged.findIndex((prev) => {
      if (prev.polarity !== line.polarity) return false;
      const hRatio = Math.max(prev.meanH, line.meanH) / Math.max(1, Math.min(prev.meanH, line.meanH));
      if (hRatio > 1.45 || Math.abs(prev.slope - line.slope) > 0.14) return false;
      const gap = line.rect.x - (prev.rect.x + prev.rect.w);
      if (gap < -prev.meanH * 0.5 || gap > Math.max(prev.meanH, line.meanH) * 2.2) return false;
      const predY = prev.yMean + prev.slope * (line.xMean - prev.xMean);
      return Math.abs(line.yMean - predY) <= Math.max(prev.meanH, line.meanH) * 0.55;
    });
    if (mateIdx < 0) {
      merged.push(line);
      continue;
    }
    const prev = merged[mateIdx]!;
    const nx0 = Math.min(prev.rect.x, line.rect.x);
    const ny0 = Math.min(prev.rect.y, line.rect.y);
    const nx1 = Math.max(prev.rect.x + prev.rect.w, line.rect.x + line.rect.w);
    const ny1 = Math.max(prev.rect.y + prev.rect.h, line.rect.y + line.rect.h);
    const glyphs = [...prev.glyphs, ...line.glyphs];
    merged[mateIdx] = {
      rect: { x: nx0, y: ny0, w: nx1 - nx0, h: ny1 - ny0 },
      glyphs,
      polarity: prev.polarity,
      score: Math.max(prev.score, line.score) + 0.15,
      bgMean: (prev.bgMean + line.bgMean) * 0.5,
      slope: (prev.slope + line.slope) * 0.5,
      meanH: (prev.meanH + line.meanH) * 0.5,
      xMean: (prev.xMean + line.xMean) * 0.5,
      yMean: (prev.yMean + line.yMean) * 0.5,
    };
  }
  return merged;
}

/** The bright field with the blue country band left of it, and a margin: a plate at a slight tilt looks out of its box. */
function wholePlate(plate: HidePrivateRect, rgba: Uint8Array, width: number, height: number): HidePrivateRect {
  const top = Math.max(0, Math.floor(plate.y + plate.h * 0.15)), bottom = Math.min(height - 1, Math.ceil(plate.y + plate.h * 0.85));
  const furthest = Math.max(0, plate.x - Math.max(4, Math.round(plate.w * 0.18)));
  let left = plate.x;
  for (; left > furthest; left -= 1) {
    let blue = 0, seen = 0;
    for (let y = top; y <= bottom; y += 2, seen += 1) {
      const at = (y * width + left - 1) * 4, r = rgba[at]!, g = rgba[at + 1]!, b = rgba[at + 2]!;
      if (b >= 90 && b - r >= 24 && b - g >= 10) blue += 1;
    }
    if (blue < seen * 0.45) break;
  }
  const margin = Math.max(2, Math.round(plate.h * 0.1));
  const x = Math.max(0, left - margin), y = Math.max(0, plate.y - margin);
  return { x, y, w: Math.min(width, plate.x + plate.w + margin) - x, h: Math.min(height, plate.y + plate.h + margin) - y };
}

/**
 * Checks whether a dark-on-light text line sits inside a bright rectangular vehicle number plate bounded by a
 * darker car bumper/frame. If so, expands the rect to cover the plate cleanly.
 */
function checkPlateAroundLine(
  line: CandidateLine,
  luma: Uint8Array,
  rgba: Uint8Array,
  width: number,
  height: number,
): HidePrivateRect | null {
  if (line.polarity !== 0 || line.glyphs.length < 5 || line.glyphs.length > 11) return null;
  if (line.bgMean < 125) return null;
  const aspect = line.rect.w / Math.max(1, line.rect.h);
  if (aspect < 2.2 || aspect > 6.8) return null;

  const plateThresh = Math.max(115, line.bgMean - 42);
  const isPlateBg = (x: number, y: number): boolean => {
    const idx = y * width + x;
    if (luma[idx]! < plateThresh) return false;
    const r = rgba[idx * 4]!;
    const g = rgba[idx * 4 + 1]!;
    const b = rgba[idx * 4 + 2]!;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    return maxC - minC < 52 || (r >= 150 && g >= 130 && r - b >= 40 && Math.abs(r - g) < 55);
  };

  const plaque = findContrastingPlaqueAroundRect(
    line.rect,
    0,
    line.bgMean,
    luma,
    width,
    height,
    2.85,
    5.8,
    28,
    0.35,
    0.65,
    isPlateBg,
  );
  return plaque && plaque.w >= 28 ? wholePlate(plaque, rgba, width, height) : null;
}

/**
 * Direct bright-rectangle scan for smaller/distant car number plates whose individual letters are too small or
 * slightly blurred for connected-component glyph extraction. Uses shared `labelComponents`.
 */
function detectDirectNumberPlates(
  luma: Uint8Array,
  rgba: Uint8Array,
  width: number,
  height: number,
): DetectedTextOrPlate[] {
  const n = width * height;
  const bright = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const lum = luma[i]!;
    if (lum < 140) continue;
    const r = rgba[i * 4]!;
    const g = rgba[i * 4 + 1]!;
    const b = rgba[i * 4 + 2]!;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    if (maxC - minC < 50 || (r >= 155 && g >= 135 && r - b >= 45 && Math.abs(r - g) < 55)) {
      bright[i] = 1;
    }
  }

  // Dilate horizontally by 3px so dark characters inside a plate don't split the plate rectangle.
  const closed = new Uint8Array(n);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (bright[row + x]) { closed[row + x] = 1; continue; }
      const leftOn = (x >= 1 && bright[row + x - 1]) || (x >= 2 && bright[row + x - 2]) || (x >= 3 && bright[row + x - 3]);
      const rightOn = (x + 1 < width && bright[row + x + 1]) || (x + 2 < width && bright[row + x + 2]) || (x + 3 < width && bright[row + x + 3]);
      if (leftOn && rightOn) closed[row + x] = 1;
    }
  }

  const { components } = labelComponents(closed, width, height, 4);
  const plates: DetectedTextOrPlate[] = [];

  for (const comp of components) {
    if (comp.touchesFrame) continue;
    const { x: minX, y: minY, width: pw, height: ph } = comp.box;
    const maxX = minX + pw - 1;
    const maxY = minY + ph - 1;
    const aspect = pw / Math.max(1, ph);
    if (pw < 28 || ph < 10 || pw > width * 0.32 || ph > height * 0.14) continue;
    if (aspect < 2.85 || aspect > 5.6) continue;
    if (comp.pixels / (pw * ph) < 0.65) continue;

    const midY0 = Math.floor(minY + ph * 0.25);
    const midY1 = Math.max(midY0 + 1, Math.ceil(minY + ph * 0.75));
    let bgSum = 0;
    let bgCount = 0;
    let darkCount = 0;
    let totalMid = 0;
    for (let my = midY0; my < midY1; my += 1) {
      const mRow = my * width;
      for (let mx = minX + 2; mx < maxX - 1; mx += 1) {
        totalMid += 1;
        const v = luma[mRow + mx]!;
        if (bright[mRow + mx]) { bgSum += v; bgCount += 1; }
        else if (v < 120) darkCount += 1;
      }
    }
    if (bgCount < totalMid * 0.25 || darkCount < totalMid * 0.08 || darkCount > totalMid * 0.65) continue;
    const plateBg = bgSum / Math.max(1, bgCount);

    const centerY = Math.floor((minY + maxY) * 0.5);
    const thresh = plateBg - 36;
    let crossings = 0;
    let prevDark = luma[centerY * width + minX + 1]! < thresh;
    for (let mx = minX + 2; mx < maxX - 1; mx += 1) {
      const isDark = luma[centerY * width + mx]! < thresh;
      if (isDark !== prevDark) { crossings += 1; prevDark = isDark; }
    }
    if (crossings < 6 || crossings > 32) continue;

    const pad = Math.max(3, Math.round(ph * 0.35));
    const ry0 = Math.max(0, minY - pad);
    const ry1 = Math.min(height - 1, maxY + pad);
    const rx0 = Math.max(0, minX - pad);
    const rx1 = Math.min(width - 1, maxX + pad);
    const p75 = (vals: number[]) => {
      if (vals.length === 0) return plateBg;
      vals.sort((a, b) => a - b);
      return vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.72))]!;
    };
    const tVals: number[] = [];
    const bVals: number[] = [];
    for (let mx = minX; mx <= maxX; mx += 2) { tVals.push(luma[ry0 * width + mx]!); bVals.push(luma[ry1 * width + mx]!); }
    const lVals: number[] = [];
    const rVals: number[] = [];
    for (let my = minY; my <= maxY; my += 2) { lVals.push(luma[my * width + rx0]!); rVals.push(luma[my * width + rx1]!); }
    if (plateBg - p75(tVals) < 28 || plateBg - p75(bVals) < 28 || plateBg - p75(lVals) < 24 || plateBg - p75(rVals) < 24) continue;

    plates.push({
      kind: 'plate',
      rect: wholePlate({ x: minX, y: minY, w: pw, h: ph }, rgba, width, height),
      score: 1.2 + Math.min(0.6, crossings / 20),
    });
  }
  return plates;
}

/** A photo longer than this is read twice: at half its size, and as it is for the small print. */
const ONE_LOOK_EDGE = 1660;

/** Plates and lines of writing in a photo made `ww × wh`, in pixels of that size. */
function detectAtSize(workRgba: Uint8Array, ww: number, wh: number): DetectedTextOrPlate[] {
  const luma = new Uint8Array(ww * wh);
  for (let i = 0; i < ww * wh; i += 1) {
    const off = i * 4;
    luma[i] = Math.round(0.299 * workRgba[off]! + 0.587 * workRgba[off + 1]! + 0.114 * workRgba[off + 2]!);
  }
  const { sum, sumSq } = buildIntegralImages(luma, ww, wh);

  const scales: readonly [radius: number, minH: number, maxH: number][] = [
    [7, 6, Math.max(28, Math.round(wh * 0.055))],
    [15, 12, Math.max(56, Math.round(wh * 0.12))],
  ];

  const allLines: CandidateLine[] = [];
  for (const [radius, minH, maxH] of scales) {
    const { darkOnLight, lightOnDark } = extractGlyphsForScale(luma, sum, sumSq, ww, wh, radius, minH, maxH);
    allLines.push(...groupGlyphsIntoLines(darkOnLight, luma, workRgba, ww, wh));
    allLines.push(...groupGlyphsIntoLines(lightOnDark, luma, workRgba, ww, wh));
  }

  const rawDetections: DetectedTextOrPlate[] = [];
  for (const line of allLines) {
    const plateRect = checkPlateAroundLine(line, luma, workRgba, ww, wh);
    if (plateRect) {
      rawDetections.push({ kind: 'plate', rect: plateRect, score: line.score + 0.8 });
    } else {
      rawDetections.push({ kind: 'text', rect: line.rect, score: line.score });
    }
  }
  rawDetections.push(...detectDirectNumberPlates(luma, workRgba, ww, wh));
  return rawDetections;
}

/**
 * Detects number plates and lines of small writing on an RGBA working image, mapping bounding boxes back to
 * `(docWidth, docHeight)`. Excludes false lines that fall inside already-detected faces.
 */
export function detectTextAndPlates(
  rgba: Uint8Array,
  width: number,
  height: number,
  docWidth = width,
  docHeight = height,
  faceRects: readonly HidePrivateRect[] = [],
): readonly DetectedTextOrPlate[] {
  if (width < 24 || height < 24 || rgba.length < width * height * 4) return [];

  const longest = Math.max(width, height);
  const found = (longest > ONE_LOOK_EDGE ? [longest / 2, longest] : [longest]).flatMap((edge) => {
    const { width: ww, height: wh, data } = downsamplePixelBuffer({ width, height, data: rgba }, edge);
    const toDocX = docWidth / ww;
    const toDocY = docHeight / wh;
    return detectAtSize(data, ww, wh).map(({ rect, ...item }) => ({
      ...item, rect: { x: rect.x * toDocX, y: rect.y * toDocY, w: rect.w * toDocX, h: rect.h * toDocY },
    }));
  });
  found.sort((a, b) => Number(b.kind === 'plate') - Number(a.kind === 'plate') || b.score - a.score);

  const kept: DetectedTextOrPlate[] = [];
  for (const det of found) {
    const docRect: HidePrivateRect = det.rect;
    const cx = docRect.x + docRect.w * 0.5;
    const cy = docRect.y + docRect.h * 0.5;
    const insideFace = faceRects.some((face) => (
      cx >= face.x && cx <= face.x + face.w && cy >= face.y && cy <= face.y + face.h
    ));
    if (insideFace) continue;

    const detArea = docRect.w * docRect.h;
    let mergedOrDup = false;
    for (let idx = 0; idx < kept.length; idx += 1) {
      const existing = kept[idx]!;
      const inter = rectIntersectionArea(docRect, existing.rect);
      if (inter <= 0) continue;
      const minArea = Math.min(detArea, existing.rect.w * existing.rect.h);
      const overlaps = rectIou(docRect, existing.rect) >= 0.30 || inter / Math.max(1, minArea) >= 0.55;
      if (!overlaps) continue;
      // When two same-line text scales overlap (e.g. a coarse-scale ascender subset inside a fine-scale full line),
      // merge them horizontally so a partial subset can never suppress the uncovered half of a full line.
      if (det.kind === 'text' && existing.kind === 'text') {
        const eCy = existing.rect.y + existing.rect.h * 0.5;
        const hRatio = Math.max(docRect.h, existing.rect.h) / Math.max(1, Math.min(docRect.h, existing.rect.h));
        if (Math.abs(cy - eCy) <= Math.max(docRect.h, existing.rect.h) * 0.42 && hRatio <= 1.45) {
          const nx0 = Math.min(existing.rect.x, docRect.x);
          const ny0 = Math.min(existing.rect.y, docRect.y);
          const nx1 = Math.max(existing.rect.x + existing.rect.w, docRect.x + docRect.w);
          const ny1 = Math.max(existing.rect.y + existing.rect.h, docRect.y + docRect.h);
          kept[idx] = {
            kind: 'text',
            rect: { x: nx0, y: ny0, w: nx1 - nx0, h: ny1 - ny0 },
            score: Math.max(existing.score, det.score),
          };
        }
      }
      mergedOrDup = true;
      break;
    }
    if (!mergedOrDup) kept.push({ kind: det.kind, rect: docRect, score: det.score });
  }

  return kept;
}

/**
 * Compacts a document-sized `askObjectSelector` mask (`Float32Array`, up to 96 MB on 24 MP) into a small local mask
 * and SVG boundary contours inside the worker so the main UI thread never scans millions of floats.
 */
export function compactPromptMask(
  fullMask: Float32Array,
  docWidth: number,
  docHeight: number,
  docX: number,
  docY: number,
): { readonly rect: HidePrivateRect; readonly mask: HidePrivateMask; readonly contours: HidePrivateContours } | null {
  if (fullMask.length !== docWidth * docHeight || docWidth < 1 || docHeight < 1) return null;
  // Reject masks touching 3+ frame edges (backdrop/wall clicks), matching `promptMaskTouchesBackground` without
  // pulling the SAM2 model-manifest chunk into this lightweight worker.
  let top = false;
  let bottom = false;
  let left = false;
  let right = false;
  for (let x = 0; x < docWidth; x += 1) {
    top ||= fullMask[x]! >= 0.5;
    bottom ||= fullMask[(docHeight - 1) * docWidth + x]! >= 0.5;
  }
  for (let y = 0; y < docHeight; y += 1) {
    left ||= fullMask[y * docWidth]! >= 0.5;
    right ||= fullMask[y * docWidth + docWidth - 1]! >= 0.5;
  }
  if (Number(top) + Number(bottom) + Number(left) + Number(right) >= 3) return null;
  const scale = Math.min(1, 512 / Math.max(docWidth, docHeight));
  const sw = Math.max(2, Math.round(docWidth * scale));
  const sh = Math.max(2, Math.round(docHeight * scale));
  const solid = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y += 1) {
    const sy = Math.min(docHeight - 1, Math.floor(((y + 0.5) * docHeight) / sh));
    const sRow = sy * docWidth;
    const dRow = y * sw;
    for (let x = 0; x < sw; x += 1) {
      const sx = Math.min(docWidth - 1, Math.floor(((x + 0.5) * docWidth) / sw));
      if (fullMask[sRow + sx]! >= 0.45) solid[dRow + x] = 1;
    }
  }
  const cx = Math.max(0, Math.min(sw - 1, Math.floor((docX / Math.max(1, docWidth)) * sw)));
  const cy = Math.max(0, Math.min(sh - 1, Math.floor((docY / Math.max(1, docHeight)) * sh)));
  const { components, labels } = labelComponents(solid, sw, sh);
  let targetId = labels[cy * sw + cx]!;
  if (!targetId) {
    outer: for (let dy = -3; dy <= 3; dy += 1) {
      for (let dx = -3; dx <= 3; dx += 1) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx >= 0 && nx < sw && ny >= 0 && ny < sh && labels[ny * sw + nx]!) {
          targetId = labels[ny * sw + nx]!;
          break outer;
        }
      }
    }
  }
  if (!targetId) return null;
  const comp = components.find((item) => item.id === targetId);
  if (!comp || comp.pixels < 4 || comp.pixels > sw * sh * 0.65) return null;

  const { x: bx, y: by, width: bw, height: bh } = comp.box;
  const alpha = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y += 1) {
    for (let x = 0; x < bw; x += 1) {
      if (labels[(by + y) * sw + (bx + x)] === targetId) alpha[y * bw + x] = 255;
    }
  }
  const rect: HidePrivateRect = {
    x: (bx / sw) * docWidth,
    y: (by / sh) * docHeight,
    w: Math.max(4, (bw / sw) * docWidth),
    h: Math.max(4, (bh / sh) * docHeight),
  };
  const contours = extractMaskContours(alpha, bw, bh, rect);
  return { rect, mask: { width: bw, height: bh, alpha }, contours };
}
