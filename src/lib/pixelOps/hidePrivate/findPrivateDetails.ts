/**
 * On-device private detail finders for Edit ▸ Hide Private Details….
 *
 * Everything runs locally in memory inside `hidePrivateDetails.worker.ts`:
 * 1. Number plates and lines of small writing (labels, parcel addresses, house numbers, names on screens) using
 *    two-scale adaptive contrast connected components (`labelComponents`), oriented-baseline grouping up to ~28 deg
 *    with thin-letter (`I`/`l`/`1`) and touching-letter (`TRA`) attachment, 2-character framed house numbers,
 *    gradient-tolerant local roughness checks, baseline-aware deduplication, and oriented plate-frame verification.
 * 2. The mask of a clicked thing, as large as the photo, packed small.
 */

import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import {
  attackCoveredTextAndPlates,
  buildOrientedCover,
  pointInStrip,
  scaleStrip,
  unionStrips,
  type AttackStrip,
} from './attackPrivateDetails';
import type { HidePrivateContours, HidePrivateMask, HidePrivateRect } from './hidePrivateTypes';

export interface DetectTextOptions {
  readonly skipAttack?: boolean;
  readonly maxAttackPasses?: number;
  readonly wantSmallPrintSeeds?: boolean;
  readonly onProgress?: (fraction: number) => void;
}

export interface DetectedTextOrPlate {
  readonly kind: 'plate' | 'text';
  readonly rect: HidePrivateRect;
  readonly score: number;
  /** Tight rotated-strip mask when tilted (> ~6 deg) so covers follow the text/plate instead of eating surrounding wedges. */
  readonly mask?: HidePrivateMask;
  /** Exact 4-corner polygon in document coordinates for crisp rotated outlines in the dialog. */
  readonly contours?: HidePrivateContours;
}

/** Max baseline slope (~29 deg, covering tilted documents/cards/plates up to 25 deg with perspective margin). */
const MAX_TILT_SLOPE = 0.56;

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
  smallPrintSeeds?: HidePrivateRect[],
): { readonly darkOnLight: ScaleGlyphSet; readonly lightOnDark: ScaleGlyphSet } {
  const n = width * height;
  const stride = width + 1;
  const darkMask = new Uint8Array(n);
  const lightMask = new Uint8Array(n);

  // Inline box mean/std without per-pixel object allocations for fast 24 MP preview scanning.
  for (let y = 0; y < height; y += 1) {
    const y0 = y > radius ? y - radius : 0;
    const y1 = y + radius + 1 < height ? y + radius + 1 : height;
    const row = y * width;
    const r0 = y0 * stride;
    const r1 = y1 * stride;
    const dy = y1 - y0;
    for (let x = 0; x < width; x += 1) {
      const x0 = x > radius ? x - radius : 0;
      const x1 = x + radius + 1 < width ? x + radius + 1 : width;
      const invCount = 1 / ((x1 - x0) * dy);
      const mean = (sum[r1 + x1]! - sum[r0 + x1]! - sum[r1 + x0]! + sum[r0 + x0]!) * invCount;
      const meanSq = (sumSq[r1 + x1]! - sumSq[r0 + x1]! - sumSq[r1 + x0]! + sumSq[r0 + x0]!) * invCount;
      const variance = meanSq - mean * mean;
      const std = variance > 0 ? Math.sqrt(variance) : 0;
      const v = luma[row + x]!;
      const thresh = std * 0.24 + 10;
      const cut = thresh > 19 ? thresh : 19;
      const diff = mean - v;
      if (diff >= cut) darkMask[row + x] = 1;
      else if (-diff >= cut) lightMask[row + x] = 1;
    }
  }

  const collect = (mask: Uint8Array, polarity: 0 | 1): ScaleGlyphSet => {
    const { components, labels } = labelComponents(mask, width, height, 8);
    const primary: GlyphCC[] = [];
    const auxiliary: GlyphCC[] = [];
    const tinySpecks: { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly bg: number }[] = [];
    const minAuxH = Math.max(4, Math.floor(minH * 0.65));
    const maxArea = Math.min(8192, Math.round(maxH * maxH * 6));

    for (const comp of components) {
      if (comp.touchesFrame) continue;
      const area = comp.pixels;
      const { x: minX, y: minY, width: w, height: h } = comp.box;
      if (smallPrintSeeds && area >= 2 && area <= 64 && h >= 2 && h <= 7 && w >= 1 && w <= 14) {
        const cx = minX + (w >> 1);
        const cy = minY + (h >> 1);
        const y0 = Math.max(0, cy - 6);
        const y1 = Math.min(height, cy + 7);
        const x0 = Math.max(0, cx - 6);
        const x1 = Math.min(width, cx + 7);
        const meanBg = (sum[y1 * stride + x1]! - sum[y0 * stride + x1]! - sum[y1 * stride + x0]! + sum[y0 * stride + x0]!) / Math.max(1, (x1 - x0) * (y1 - y0));
        tinySpecks.push({ x: minX, y: minY, w, h, bg: meanBg });
      }
      if (area < 4 || area > maxArea || h < minAuxH || h > maxH || w > h * 5.6) continue;

      const fill = area / Math.max(1, w * h);
      const isThinVertical = w >= 1 && w <= Math.max(4, Math.round(h * 0.38)) && h / Math.max(1, w) >= 2.0 && fill >= 0.42;
      const isPrimaryCandidate = h >= minH && w >= 2 && w <= h * 2.6 && area >= 7 && fill >= 0.12 && (fill <= 0.94 || isThinVertical);
      const isSmallAux = h >= minAuxH && h < minH && w >= 1 && w <= h * 2.2 && area >= 4 && fill >= 0.18 && fill <= 0.94;
      const isMergedCluster = h >= minH && w > h * 2.6 && w <= h * 5.6 && area >= 14 && fill >= 0.14 && fill <= 0.86;
      if (!isPrimaryCandidate && !isThinVertical && !isSmallAux && !isMergedCluster) continue;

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
      } else if (isSmallAux && strokeWidth >= 0.55 && strokeWidth <= Math.max(2.5, h * 0.55)) {
        auxiliary.push({ ...glyph, auxiliary: true });
      } else if (isMergedCluster && strokeWidth >= 0.65 && strokeWidth <= h * 0.48 && Math.abs(fgMean - bgMean) >= 28) {
        auxiliary.push({ ...glyph, auxiliary: true });
      }
    }
    if (smallPrintSeeds && tinySpecks.length >= 10) {
      // Coarse 32×32 density grid finds compact uniform-ground clusters of 2–7 px sub-threshold specks (e.g. 12–15 px
      // letters/labels shrunk below `minH = 6` at 3200 px on 24 MP photos) so only those tiny ROIs read native pixels.
      const cell = 32;
      const cols = Math.ceil(width / cell);
      const rows = Math.ceil(height / cell);
      const buckets = new Map<number, typeof tinySpecks>();
      for (const sp of tinySpecks) {
        const key = Math.floor(sp.y / cell) * cols + Math.floor(sp.x / cell);
        let arr = buckets.get(key);
        if (!arr) { arr = []; buckets.set(key, arr); }
        arr.push(sp);
      }
      const scored: { readonly rect: HidePrivateRect; readonly score: number }[] = [];
      for (const [key, list] of buckets) {
        if (list.length < 4) continue;
        const cr = Math.floor(key / cols);
        const cc = key % cols;
        const near: typeof tinySpecks = [];
        for (let dr = -1; dr <= 1; dr += 1) {
          const nr = cr + dr;
          if (nr < 0 || nr >= rows) continue;
          for (let dc = -1; dc <= 1; dc += 1) {
            const nc = cc + dc;
            if (nc < 0 || nc >= cols) continue;
            const b = buckets.get(nr * cols + nc);
            if (b) near.push(...b);
          }
        }
        if (near.length < 10 || near.length > 260) continue;
        let bgSum = 0;
        for (const s of near) bgSum += s.bg;
        const bgMean = bgSum / near.length;
        let bgVar = 0;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        let inliers = 0;
        for (const s of near) {
          if (Math.abs(s.bg - bgMean) <= 24) {
            inliers += 1;
            bgVar += (s.bg - bgMean) * (s.bg - bgMean);
            if (s.x < x0) x0 = s.x;
            if (s.y < y0) y0 = s.y;
            if (s.x + s.w > x1) x1 = s.x + s.w;
            if (s.y + s.h > y1) y1 = s.y + s.h;
          }
        }
        if (inliers < 10) continue;
        const bgStd = Math.sqrt(bgVar / inliers);
        const bw = x1 - x0;
        const bh = y1 - y0;
        if (bgStd > 18 || bw < 16 || bh < 6 || bw > 140 || bh > 120) continue;
        // Favor dense uniform paper/card/screen patches over scattered speckles.
        const density = inliers / Math.max(400, bw * bh);
        if (density < 0.0022) continue;
        scored.push({ rect: { x: x0, y: y0, w: bw, h: bh }, score: inliers * (22 - bgStd) });
      }
      scored.sort((a, b) => b.score - a.score);
      for (const s of scored) {
        const dup = smallPrintSeeds.some((e) => Math.abs((e.x + e.w * 0.5) - (s.rect.x + s.rect.w * 0.5)) < 80
          && Math.abs((e.y + e.h * 0.5) - (s.rect.y + s.rect.h * 0.5)) < 80);
        if (!dup) smallPrintSeeds.push(s.rect);
        if (smallPrintSeeds.length >= 3) break;
      }
    }
    return { primary, auxiliary };
  };

  return {
    darkOnLight: collect(darkMask, 0),
    lightOnDark: collect(lightMask, 1),
  };
}

type OrientedStrip = AttackStrip;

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
  readonly minAlong: number;
  readonly maxAlong: number;
  readonly above: number;
  readonly below: number;
  readonly strip: OrientedStrip;
}

interface OrientedPlaque {
  readonly rect: HidePrivateRect;
  readonly cx: number;
  readonly cy: number;
  readonly cosT: number;
  readonly sinT: number;
  readonly uMin: number;
  readonly uMax: number;
  readonly vMin: number;
  readonly vMax: number;
}

/** Verifies whether a compact text candidate (level or tilted) sits inside a contrasting rectangular plaque/plate frame on all 4 sides. */
function findContrastingPlaqueOriented(
  cx: number,
  cy: number,
  slope: number,
  uMinInit: number,
  uMaxInit: number,
  vMinInit: number,
  vMaxInit: number,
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
  allowBorderSide = false,
): OrientedPlaque | null {
  const cosT = 1 / Math.hypot(1, slope);
  const sinT = slope * cosT;
  const toImg = (u: number, v: number): readonly [number, number] => [
    Math.round(cx + u * cosT - v * sinT),
    Math.round(cy + u * sinT + v * cosT),
  ];
  const inBounds = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height;
  const isBg = isBgOverride ?? ((x: number, y: number): boolean => (
    polarity === 0 ? luma[y * width + x]! >= Math.max(105, bgMean - 42) : luma[y * width + x]! <= Math.min(135, bgMean + 42)
  ));

  const initW = Math.max(6, uMaxInit - uMinInit);
  const initH = Math.max(6, vMaxInit - vMinInit);
  const maxExpandU = Math.max(6, Math.round(initW * maxExpandXRatio));
  const maxExpandV = Math.max(4, Math.round(initH * maxExpandYRatio));
  let uMin = uMinInit;
  let uMax = uMaxInit;
  let vMin = vMinInit;
  let vMax = vMaxInit;

  const rowShare = (v: number, u0: number, u1: number): number => {
    let ok = 0;
    let total = 0;
    for (let u = u0; u <= u1; u += 2) {
      const [ix, iy] = toImg(u, v);
      if (!inBounds(ix, iy)) continue;
      total += 1;
      if (isBg(ix, iy)) ok += 1;
    }
    return total > 0 ? ok / total : 0;
  };
  const colShare = (u: number, v0: number, v1: number): number => {
    let ok = 0;
    let total = 0;
    for (let v = v0; v <= v1; v += 2) {
      const [ix, iy] = toImg(u, v);
      if (!inBounds(ix, iy)) continue;
      total += 1;
      if (isBg(ix, iy)) ok += 1;
    }
    return total > 0 ? ok / total : 0;
  };

  for (let s = 0; s < maxExpandV; s += 1) { if (rowShare(vMin - 1, uMin, uMax) >= 0.55) vMin -= 1; else break; }
  for (let s = 0; s < maxExpandV; s += 1) { if (rowShare(vMax + 1, uMin, uMax) >= 0.55) vMax += 1; else break; }
  for (let s = 0; s < maxExpandU; s += 1) { if (colShare(uMin - 1, vMin, vMax) >= 0.50) uMin -= 1; else break; }
  for (let s = 0; s < maxExpandU; s += 1) { if (colShare(uMax + 1, vMin, vMax) >= 0.50) uMax += 1; else break; }

  const pw = uMax - uMin + 1;
  const ph = vMax - vMin + 1;
  const aspect = pw / Math.max(1, ph);
  if (aspect < minAspect || aspect > maxAspect || pw < 18 || ph < 10 || pw > width * 0.45) return null;

  const ring = Math.max(3, Math.round(ph * 0.35));
  const sampleEdge = (vals: number[]): number => {
    if (vals.length === 0) return bgMean;
    vals.sort((a, b) => a - b);
    const idx = polarity === 0 ? Math.floor(vals.length * 0.72) : Math.floor(vals.length * 0.28);
    return vals[Math.min(vals.length - 1, idx)]!;
  };
  const tVals: number[] = [];
  const bVals: number[] = [];
  for (let u = uMin; u <= uMax; u += 2) {
    const [tx, ty] = toImg(u, vMin - ring);
    if (inBounds(tx, ty)) tVals.push(luma[ty * width + tx]!);
    const [bx, by] = toImg(u, vMax + ring);
    if (inBounds(bx, by)) bVals.push(luma[by * width + bx]!);
  }
  const lVals: number[] = [];
  const rVals: number[] = [];
  for (let v = vMin; v <= vMax; v += 2) {
    const [lx, ly] = toImg(uMin - ring, v);
    if (inBounds(lx, ly)) lVals.push(luma[ly * width + lx]!);
    const [rx, ry] = toImg(uMax + ring, v);
    if (inBounds(rx, ry)) rVals.push(luma[ry * width + rx]!);
  }
  const diff = (edgeVal: number) => (polarity === 0 ? bgMean - edgeVal : edgeVal - bgMean);
  const sideDrops = [
    diff(sampleEdge(tVals)) >= minDrop,
    diff(sampleEdge(bVals)) >= minDrop,
    diff(sampleEdge(lVals)) >= minDrop - 4,
    diff(sampleEdge(rVals)) >= minDrop - 4,
  ];
  const passedSides = sideDrops.filter(Boolean).length;
  if (passedSides < 4) {
    if (!allowBorderSide || polarity !== 0 || passedSides < 2) return null;
    // Allow 1-2 sides abutting a bright wall/lamp when a crisp dark plaque border runs along every un-dropped edge.
    const hasDarkStroke = (alongMin: number, alongMax: number, fixed: number, horiz: boolean, dir: number): boolean => {
      let dark = 0;
      let total = 0;
      for (let a = alongMin; a <= alongMax; a += 2) {
        let hit = false;
        for (let d = 0; d <= 6; d += 1) {
          const [ix, iy] = horiz ? toImg(a, fixed + dir * d) : toImg(fixed + dir * d, a);
          if (inBounds(ix, iy) && luma[iy * width + ix]! <= bgMean - 26) { hit = true; break; }
        }
        total += 1;
        if (hit) dark += 1;
      }
      return total > 0 && dark / total >= 0.48;
    };
    const strokeChecks = [
      () => hasDarkStroke(uMin, uMax, vMin, true, -1),
      () => hasDarkStroke(uMin, uMax, vMax, true, 1),
      () => hasDarkStroke(vMin, vMax, uMin, false, -1),
      () => hasDarkStroke(vMin, vMax, uMax, false, 1),
    ];
    for (let s = 0; s < 4; s += 1) {
      if (!sideDrops[s] && !strokeChecks[s]!()) return null;
    }
    if (passedSides === 2 && !strokeChecks.every((fn) => fn())) return null;
  }

  const corners = [
    toImg(uMin, vMin),
    toImg(uMax, vMin),
    toImg(uMax, vMax),
    toImg(uMin, vMax),
  ];
  const left = Math.max(0, Math.min(...corners.map((p) => p[0])));
  const top = Math.max(0, Math.min(...corners.map((p) => p[1])));
  const right = Math.min(width - 1, Math.max(...corners.map((p) => p[0])));
  const bot = Math.min(height - 1, Math.max(...corners.map((p) => p[1])));
  return {
    rect: { x: left, y: top, w: Math.max(1, right - left + 1), h: Math.max(1, bot - top + 1) },
    cx, cy, cosT, sinT, uMin, uMax, vMin, vMax,
  };
}

/** Lower-bound index in `sorted` (sorted by `cx`) where `cx >= targetX`. */
function lowerBoundCx(sorted: readonly GlyphCC[], targetX: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]!.cx < targetX) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Computes mean and linearly-detrended residual std (tolerates smooth shade/glare slopes, rejects curved/textured clutter). */
function stripStats(vals: readonly number[]): { readonly mean: number; readonly noise: number } {
  const n = vals.length;
  if (n === 0) return { mean: 128, noise: 50 };
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i += 1) {
    const v = vals[i]!;
    sum += v;
    sumSq += v * v;
  }
  const mean = sum / n;
  const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
  if (n < 6) return { mean, noise: std };
  const xMid = (n - 1) * 0.5;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = i - xMid;
    sxx += dx * dx;
    sxy += dx * (vals[i]! - mean);
  }
  const slope = sxx > 0 ? sxy / sxx : 0;
  let resSq = 0;
  for (let i = 0; i < n; i += 1) {
    const pred = mean + slope * (i - xMid);
    const err = vals[i]! - pred;
    resSq += err * err;
  }
  const detrended = Math.sqrt(resSq / n);
  return { mean, noise: Math.min(std, Math.max(detrended + 1.5, std * 0.62)) };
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
  const sorted = [...primary].sort((a, b) => a.cx - b.cx || a.cy - b.cy);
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

  // Directional closest-right-neighbor linking (supports up to ~29 deg tilt without welding stacked multi-line text).
  const bestRight = new Int32Array(n).fill(-1);
  const bestRightMetric = new Float32Array(n).fill(Infinity);

  for (let i = 0; i < n; i += 1) {
    const a = sorted[i]!;
    // Upper bound on cx separation for wide glyphs (w <= 2.6*h) separated by projected edge gap <= 1.85*maxH.
    const maxSearchDx = Math.max(a.w + a.h * 5.2, 160);
    for (let j = i + 1; j < n; j += 1) {
      const b = sorted[j]!;
      const dx = b.cx - a.cx;
      if (dx > maxSearchDx) break;
      const maxH = Math.max(a.h, b.h);
      const minH = Math.min(a.h, b.h);
      if (maxH / Math.max(1, minH) > 1.85) continue;
      if (dx < minH * 0.25) continue;
      const dy = b.cy - a.cy;
      const absDy = Math.abs(dy);
      // Allow tilted baselines up to ~29 deg; reject glyphs stacked vertically on another line.
      if (absDy > dx * MAX_TILT_SLOPE + maxH * 0.26) continue;
      const dist = Math.hypot(dx, dy);
      const cosP = dx / dist;
      const sinP = absDy / dist;
      const edgeGap = dist - (a.w * cosP + a.h * sinP + b.w * cosP + b.h * sinP) * 0.5;
      if (edgeGap < -minH * 0.35 || edgeGap > maxH * 1.85) continue;
      if (Math.abs(a.fgMean - b.fgMean) > 56 || Math.abs(a.bgMean - b.bgMean) > 52) continue;

      const metric = Math.max(0, edgeGap) + minH * 0.5;
      if (metric < bestRightMetric[i]!) {
        bestRightMetric[i] = metric;
        bestRight[i] = j;
      }
    }
  }

  // Compute bestLeftMetric only from actual bestRight edges so dense adjacent lines never poison another line's links.
  const bestLeftMetric = new Float32Array(n).fill(Infinity);
  for (let i = 0; i < n; i += 1) {
    const j = bestRight[i]!;
    if (j >= 0 && bestRightMetric[i]! < bestLeftMetric[j]!) {
      bestLeftMetric[j] = bestRightMetric[i]!;
    }
  }

  for (let i = 0; i < n; i += 1) {
    const j = bestRight[i]!;
    if (j < 0) continue;
    // Avoid Y-junctions across stacked lines: link i->j only if no competing bestRight edge into j is dramatically closer.
    if (bestLeftMetric[j]! * 1.38 >= bestRightMetric[i]!) {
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

  const attachPoolSorted = [...auxiliary, ...primary].sort((a, b) => a.cx - b.cx || a.cy - b.cy);
  const rawLines: CandidateLine[] = [];

  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.cx - b.cx);

    const subLines: GlyphCC[][] = [[list[0]!]];
    for (let i = 1; i < list.length; i += 1) {
      const prev = list[i - 1]!;
      const cur = list[i]!;
      const mh = Math.max(prev.h, cur.h);
      const minH = Math.min(prev.h, cur.h);
      const dx = Math.max(1, cur.cx - prev.cx);
      const absDy = Math.abs(cur.cy - prev.cy);
      const dist = Math.hypot(dx, absDy);
      const cosP = dx / dist;
      const sinP = absDy / dist;
      const edgeGap = dist - (prev.w * cosP + prev.h * sinP + cur.w * cosP + cur.h * sinP) * 0.5;
      if (edgeGap > mh * 1.95 || edgeGap < -minH * 0.45 || absDy > dx * 0.62 + mh * 0.34) {
        subLines.push([cur]);
      } else {
        subLines[subLines.length - 1]!.push(cur);
      }
    }

    for (const seedLine of subLines) {
      if (seedLine.length < 2) continue;
      const isTwoCharCandidate = seedLine.length === 2;

      if (isTwoCharCandidate) {
        // Strict validation for 2-character framed house numbers ("42", "7A"), level or tilted up to ~25 deg.
        const [g0, g1] = seedLine as [GlyphCC, GlyphCC];
        const meanH = (g0.h + g1.h) * 0.5;
        const dx = g1.cx - g0.cx;
        const dy = g1.cy - g0.cy;
        const dist = Math.hypot(dx, dy);
        if (meanH < 10 || dx < 4 || dist > meanH * 1.95 || Math.abs(dy) > dx * 0.56 + meanH * 0.22) continue;
        if (Math.max(g0.h, g1.h) / Math.max(1, Math.min(g0.h, g1.h)) > 1.35) continue;
        const meanFg = (g0.fgMean + g1.fgMean) * 0.5;
        const meanBg = (g0.bgMean + g1.bgMean) * 0.5;
        const contrast = Math.abs(meanFg - meanBg);
        if (contrast < 58) continue;
        const pairSlope = dx > 1 ? Math.max(-MAX_TILT_SLOPE, Math.min(MAX_TILT_SLOPE, dy / dx)) : 0;
        const cosT = 1 / Math.hypot(1, pairSlope);
        const sinT = pairSlope * cosT;
        const cx = (g0.cx + g1.cx) * 0.5;
        const cy = (g0.cy + g1.cy) * 0.5;
        const halfU = dist * 0.5 + (g0.w + g1.w) * 0.25;
        const halfV = meanH * 0.5;
        const plaque = findContrastingPlaqueOriented(
          cx, cy, pairSlope, -halfU, halfU, -halfV, halfV,
          g0.polarity, meanBg, luma, width, height, 0.90, 3.8, 26,
        );
        if (!plaque) continue;
        const padU = Math.max(3, Math.round(meanH * 0.25));
        const padV = Math.max(2, Math.round(meanH * 0.20));
        const minX = Math.min(g0.x, g1.x);
        const minY = Math.min(g0.y, g1.y);
        const maxX = Math.max(g0.x + g0.w, g1.x + g1.w);
        const maxY = Math.max(g0.y + g0.h, g1.y + g1.h);
        const rx = Math.max(0, Math.min(minX - padU, plaque.rect.x));
        const ry = Math.max(0, Math.min(minY - padV, plaque.rect.y));
        const rw = Math.min(width - rx, Math.max(maxX + padU, plaque.rect.x + plaque.rect.w) - rx);
        const rh = Math.min(height - ry, Math.max(maxY + padV, plaque.rect.y + plaque.rect.h) - ry);
        let minAlong = Infinity;
        let maxAlong = -Infinity;
        for (const g of seedLine) {
          const along = (g.cx - cx) * cosT + (g.cy - cy) * sinT;
          const halfAlong = (g.w * cosT + g.h * Math.abs(sinT)) * 0.5;
          if (along - halfAlong < minAlong) minAlong = along - halfAlong;
          if (along + halfAlong > maxAlong) maxAlong = along + halfAlong;
        }
        const strip: OrientedStrip = {
          cx,
          cy,
          slope: pairSlope,
          u0: Math.min(minAlong - padU, plaque.uMin),
          u1: Math.max(maxAlong + padU, plaque.uMax),
          v0: Math.min(-halfV - padV, plaque.vMin),
          v1: Math.max(halfV + padV, plaque.vMax),
        };
        rawLines.push({
          rect: { x: rx, y: ry, w: rw, h: rh },
          glyphs: seedLine,
          polarity: g0.polarity,
          score: (contrast / 100) + 0.65,
          bgMean: meanBg,
          slope: pairSlope,
          meanH,
          xMean: cx,
          yMean: cy,
          minAlong,
          maxAlong,
          above: halfV,
          below: halfV,
          strip,
        });
        continue;
      }

      // Compute seed statistics and fitted centerline `y = yMean + slope * (x - xMean)`.
      const fitStats = (glyphs: readonly GlyphCC[]) => {
        const k = glyphs.length;
        let hSum = 0, swSum = 0, wSum = 0, fillSum = 0, fgSum = 0, bgSum = 0, xMean = 0, yMean = 0;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const g of glyphs) {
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
        const meanH = hSum / k;
        const meanSw = swSum / k;
        const meanW = wSum / k;
        const meanFill = fillSum / k;
        const meanFg = fgSum / k;
        const meanBg = bgSum / k;
        xMean /= k;
        yMean /= k;

        let sxx = 0, sxy = 0, hVar = 0, swVar = 0, wVar = 0, bgVar = 0, fgVar = 0;
        for (const g of glyphs) {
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
        const cosT = 1 / Math.hypot(1, slope);
        const sinT = slope * cosT;
        let perpSq = 0;
        let minAlong = Infinity;
        let maxAlong = -Infinity;
        let above = 0;
        let below = 0;
        for (const g of glyphs) {
          const dx = g.cx - xMean;
          const dy = g.cy - yMean;
          const along = dx * cosT + dy * sinT;
          const perp = -dx * sinT + dy * cosT;
          perpSq += perp * perp;
          const halfAlong = (g.w * cosT + g.h * Math.abs(sinT)) * 0.5;
          const halfPerp = (g.h * cosT + g.w * Math.abs(sinT)) * 0.5;
          if (along - halfAlong < minAlong) minAlong = along - halfAlong;
          if (along + halfAlong > maxAlong) maxAlong = along + halfAlong;
          if (-perp + halfPerp > above) above = -perp + halfPerp;
          if (perp + halfPerp > below) below = perp + halfPerp;
        }
        const perpRms = Math.sqrt(perpSq / k);
        return {
          k, minX, minY, maxX, maxY, meanH, meanSw, meanW, meanFill, meanFg, meanBg,
          xMean, yMean, slope, cosT, sinT, perpRms, minAlong, maxAlong, above, below,
          hCv: Math.sqrt(hVar / k) / Math.max(1, meanH),
          swCv: Math.sqrt(swVar / k) / Math.max(0.5, meanSw),
          wCv: Math.sqrt(wVar / k) / Math.max(1, meanW),
          bgStd: Math.sqrt(bgVar / k),
          fgStd: Math.sqrt(fgVar / k),
        };
      };

      const seedStats = fitStats(seedLine);
      if (Math.abs(seedStats.slope) > MAX_TILT_SLOPE) continue;
      if (seedStats.perpRms > seedStats.meanH * 0.25) continue;
      if (seedStats.hCv > 0.40 || seedStats.swCv > 0.54 || seedStats.bgStd > 28 || seedStats.fgStd > 32) continue;
      if (Math.abs(seedStats.meanFg - seedStats.meanBg) < 34) continue;

      // Greedily extend along the fitted oriented baseline `(cosT, sinT)` using binary-search x-windowing so
      // thin letters (`I`/`l`/`1`), touching clusters (`TRA`), and word-separated letters on tilted lines join cleanly.
      const attached = new Set<GlyphCC>(seedLine);
      let extMinAlong = seedStats.minAlong;
      let extMaxAlong = seedStats.maxAlong;
      let extMinX = seedStats.minX;
      let extMaxX = seedStats.maxX;
      let curXMean = seedStats.xMean;
      let curYMean = seedStats.yMean;
      let curCos = seedStats.cosT;
      let curSin = seedStats.sinT;
      const baseH = seedStats.meanH;
      const baseFg = seedStats.meanFg;
      const baseBg = seedStats.meanBg;
      const maxAlongGap = baseH * 2.15;

      let grew = true;
      let iters = 0;
      while (grew && iters < 24) {
        grew = false;
        iters += 1;
        const searchPadX = maxAlongGap + baseH * 1.2;
        const startIdx = lowerBoundCx(attachPoolSorted, extMinX - searchPadX);
        const endX = extMaxX + searchPadX;
        for (let idx = startIdx; idx < attachPoolSorted.length; idx += 1) {
          const cand = attachPoolSorted[idx]!;
          if (cand.cx > endX) break;
          if (attached.has(cand)) continue;
          const minAttachH = baseH <= 11 ? Math.max(4, baseH * 0.45) : baseH * 0.52;
          // On a tilted baseline, a touching 2-3 letter cluster rises by `w * |sinT|` in axis-aligned height `cand.h`.
          const candEffH = cand.w > baseH * 1.4 && Math.abs(curSin) > 0.12
            ? Math.max(minAttachH, cand.h - cand.w * Math.abs(curSin) * 0.72)
            : cand.h;
          if (cand.h < minAttachH || candEffH > baseH * 1.65) continue;
          const dx = cand.cx - curXMean;
          const dy = cand.cy - curYMean;
          const along = dx * curCos + dy * curSin;
          const perp = -dx * curSin + dy * curCos;
          if (Math.abs(perp) > baseH * (baseH <= 11 ? 0.56 : 0.44)) continue;
          const halfAlong = (cand.w * curCos + cand.h * Math.abs(curSin)) * 0.5;
          const leftGap = extMinAlong - (along + halfAlong);
          const rightGap = (along - halfAlong) - extMaxAlong;
          const insideAlong = along + halfAlong >= extMinAlong - baseH * 0.25 && along - halfAlong <= extMaxAlong + baseH * 0.25;
          const touchesLeft = leftGap >= -baseH * 0.35 && leftGap <= maxAlongGap;
          const touchesRight = rightGap >= -baseH * 0.35 && rightGap <= maxAlongGap;
          if (!touchesLeft && !touchesRight && !insideAlong) continue;
          // Allow slight glare gradients along the end of a screen/card line when directly adjacent and same height.
          const tightAdjacent = (leftGap >= -baseH * 0.35 && leftGap <= baseH * 1.15)
            || (rightGap >= -baseH * 0.35 && rightGap <= baseH * 1.15);
          const toneLimitFg = tightAdjacent && cand.h >= baseH * 0.65 && cand.h <= baseH * 1.45 ? 74 : 58;
          const toneLimitBg = tightAdjacent && cand.h >= baseH * 0.65 && cand.h <= baseH * 1.45 ? 74 : 54;
          if (Math.abs(cand.fgMean - baseFg) > toneLimitFg || Math.abs(cand.bgMean - baseBg) > toneLimitBg) continue;
          attached.add(cand);
          if (along - halfAlong < extMinAlong) extMinAlong = along - halfAlong;
          if (along + halfAlong > extMaxAlong) extMaxAlong = along + halfAlong;
          if (cand.x < extMinX) extMinX = cand.x;
          if (cand.x + cand.w > extMaxX) extMaxX = cand.x + cand.w;
          grew = true;
        }
        if (grew && attached.size >= 4) {
          // Gently refit baseline as the line extends so long tilted lines stay locked on axis.
          const refit = fitStats([...attached]);
          if (Math.abs(refit.slope) <= MAX_TILT_SLOPE && refit.perpRms <= refit.meanH * 0.28) {
            curXMean = refit.xMean;
            curYMean = refit.yMean;
            curCos = refit.cosT;
            curSin = refit.sinT;
            extMinAlong = refit.minAlong;
            extMaxAlong = refit.maxAlong;
          }
        }
      }

      const extendedGlyphs = [...attached].sort((a, b) => a.cx - b.cx);
      const st = fitStats(extendedGlyphs);
      if (Math.abs(st.slope) > MAX_TILT_SLOPE) continue;
      const alongLen = st.maxAlong - st.minAlong;
      const perpSpan = st.above + st.below;
      if (alongLen < 20 || st.meanH < 6 || alongLen / Math.max(1, st.meanH) < 1.45) continue;
      if (perpSpan > st.meanH * 2.25) continue;
      if (st.perpRms > st.meanH * 0.26) continue;
      if (st.hCv > 0.42 || st.swCv > 0.56 || st.bgStd > 28 || st.fgStd > 32) continue;

      // Reject strictly periodic architectural grids / blinds / knit-mesh dots.
      const primaryCount = extendedGlyphs.filter((g) => !g.auxiliary).length;
      if (primaryCount >= 6 && st.wCv < 0.08 && st.meanFill > 0.72) continue;
      if (primaryCount <= 5 && st.wCv < 0.14 && st.hCv < 0.14 && st.meanFill > 0.62) continue;

      // Sample quiet ground perpendicularly above and below the oriented baseline, plus a wider horizon band.
      const clear = Math.max(1.5, st.meanH * 0.16);
      const farClear = clear + Math.max(4, st.meanH * 0.65);
      const topVals: number[] = [];
      const botVals: number[] = [];
      let topFarSum = 0;
      let botFarSum = 0;
      let farN = 0;
      let satSum = 0;
      let satN = 0;
      for (let u = st.minAlong; u <= st.maxAlong; u += 2) {
        const bx = st.xMean + u * st.cosT;
        const by = st.yMean + u * st.sinT;
        for (const [sign, distV, target] of [[-1, st.above + clear, topVals], [1, st.below + clear, botVals]] as const) {
          const sx = Math.max(0, Math.min(width - 1, Math.round(bx - sign * distV * st.sinT)));
          const sy = Math.max(0, Math.min(height - 1, Math.round(by + sign * distV * st.cosT)));
          const idx = sy * width + sx;
          target.push(luma[idx]!);
          const r = rgba[idx * 4]!;
          const g = rgba[idx * 4 + 1]!;
          const b = rgba[idx * 4 + 2]!;
          satSum += Math.max(r, g, b) - Math.min(r, g, b);
          satN += 1;
        }
        const tfx = Math.max(0, Math.min(width - 1, Math.round(bx + (st.above + farClear) * st.sinT)));
        const tfy = Math.max(0, Math.min(height - 1, Math.round(by - (st.above + farClear) * st.cosT)));
        const bfx = Math.max(0, Math.min(width - 1, Math.round(bx - (st.below + farClear) * st.sinT)));
        const bfy = Math.max(0, Math.min(height - 1, Math.round(by + (st.below + farClear) * st.cosT)));
        topFarSum += luma[tfy * width + tfx]!;
        botFarSum += luma[bfy * width + bfx]!;
        farN += 1;
      }
      const topS = stripStats(topVals);
      const botS = stripStats(botVals);
      const topFarMean = farN > 0 ? topFarSum / farN : topS.mean;
      const botFarMean = farN > 0 ? botFarSum / farN : botS.mean;
      const contrast = Math.abs(st.meanFg - st.meanBg);

      // 3-4 char high-contrast lines (e.g. tilted house numbers "74B", "19A") whose tight plaque border adds noise
      // at `clear` are validated directly via 4-sided contrasting plaque framing before general unframed guards.
      let confirmedPlaque: OrientedPlaque | null = null;
      const tryShortPlaque = (): OrientedPlaque | null => {
        if (st.k > 4 || contrast < 56 || st.meanH < 10 || st.hCv > 0.32 || st.perpRms > st.meanH * 0.22) return null;
        return findContrastingPlaqueOriented(
          st.xMean, st.yMean, st.slope, st.minAlong, st.maxAlong, -st.above, st.below,
          seedLine[0]!.polarity, st.meanBg, luma, width, height, 0.90, 4.5, 24, 0.65, 0.85, undefined, true,
        );
      };

      // Reject horizon / tree-line / object silhouettes where one side is bright sky and the other is dark land/water.
      if (Math.abs(topS.mean - botS.mean) > 62) continue;
      if (Math.min(Math.abs(topS.mean - st.meanBg), Math.abs(botS.mean - st.meanBg)) > 48) {
        confirmedPlaque = tryShortPlaque();
        if (!confirmedPlaque) continue;
      }
      const sameGroundBothSides = st.k >= 5
        && Math.abs(topS.mean - st.meanBg) <= 36
        && Math.abs(botS.mean - st.meanBg) <= 36
        && Math.min(topS.noise, botS.noise) <= 12
        && Math.max(topS.noise, botS.noise) <= 38;
      const bStd = sameGroundBothSides
        ? Math.min((topS.noise + botS.noise) * 0.5, Math.min(topS.noise, botS.noise) * 1.30 + 2)
        : (topS.noise + botS.noise) * 0.5;

      const snr = contrast / Math.max(8, bStd);
      const failedUnframed = contrast < 42
        || (st.k <= 4 && (contrast < 60 || bStd > 20 || snr < 3.0 || st.meanH < 8))
        || (st.k === 5 && (contrast < 50 || bStd > 22 || snr < 2.6))
        || (Math.abs(st.slope) > 0.28 && (bStd > 24 || snr < 2.8 || (st.k <= 5 && (contrast < 68 || bStd > 16 || snr < 3.4))))
        || (bStd > 28 && contrast < 90)
        || bStd > 44
        || snr < 2.2;
      if (failedUnframed) {
        confirmedPlaque ??= tryShortPlaque();
        if (!confirmedPlaque) continue;
      }

      const meanSat = satN > 0 ? satSum / satN : 0;
      const cleanSnrBonus = st.k >= 6 && bStd <= 12 && st.perpRms <= st.meanH * 0.16 && snr > 3.5
        ? Math.min(0.30, (snr - 3.5) * 0.08)
        : 0;
      const score = confirmedPlaque
        ? Math.max((contrast / 100) + 0.72, (contrast / 100) + Math.min(1.5, Math.log2(Math.max(2, st.k)) * 0.36) - (bStd / 60))
        : (contrast / 100) + Math.min(1.5, Math.log2(Math.max(2, st.k)) * 0.36) - (bStd / 60) - (st.perpRms / Math.max(1, st.meanH)) + (meanSat < 45 ? 0.15 : 0) + cleanSnrBonus;
      if (score < 1.12 || (!confirmedPlaque && score < 1.25 && (st.k <= 5 || bStd > 20))) continue;
      // Reject low-contrast dense tiny tick rows along dark woven seams/zippers while keeping real paper/screen text.
      if (!confirmedPlaque && st.k >= 8 && st.meanH <= 12 && st.meanW <= 6.5 && contrast < 70
        && (seedLine[0]!.polarity === 0 ? st.meanBg < 105 : st.meanFg < 145)) continue;
      // Reject cluttered mountain-peak / skyline / shoreline silhouettes where bright sky sits above and dark rock/water sits below.
      if (!confirmedPlaque && (score < 1.55 || st.k <= 5) && topS.noise + botS.noise > 18 && Math.abs(topFarMean - botFarMean) > 58) continue;

      const padU = Math.max(4, Math.round(st.meanH * 0.36));
      const padV = Math.max(3, Math.round(st.meanH * 0.34));
      const rx = Math.max(0, confirmedPlaque ? Math.min(st.minX - padU, confirmedPlaque.rect.x) : st.minX - padU);
      const ry = Math.max(0, confirmedPlaque ? Math.min(st.minY - padV, confirmedPlaque.rect.y) : st.minY - padV);
      const rw = Math.min(width - rx, (confirmedPlaque ? Math.max(st.maxX + padU, confirmedPlaque.rect.x + confirmedPlaque.rect.w) : st.maxX + padU) - rx);
      const rh = Math.min(height - ry, (confirmedPlaque ? Math.max(st.maxY + padV, confirmedPlaque.rect.y + confirmedPlaque.rect.h) : st.maxY + padV) - ry);
      const strip: OrientedStrip = {
        cx: st.xMean,
        cy: st.yMean,
        slope: st.slope,
        u0: confirmedPlaque ? Math.min(st.minAlong - padU, confirmedPlaque.uMin) : st.minAlong - padU,
        u1: confirmedPlaque ? Math.max(st.maxAlong + padU, confirmedPlaque.uMax) : st.maxAlong + padU,
        v0: confirmedPlaque ? Math.min(-(st.above + padV), confirmedPlaque.vMin) : -(st.above + padV),
        v1: confirmedPlaque ? Math.max(st.below + padV, confirmedPlaque.vMax) : st.below + padV,
      };

      rawLines.push({
        rect: { x: rx, y: ry, w: rw, h: rh },
        glyphs: extendedGlyphs,
        polarity: seedLine[0]!.polarity,
        score,
        bgMean: st.meanBg,
        slope: st.slope,
        meanH: st.meanH,
        xMean: st.xMean,
        yMean: st.yMean,
        minAlong: st.minAlong,
        maxAlong: st.maxAlong,
        above: st.above,
        below: st.below,
        strip,
      });
    }
  }

  // Merge collinear fragments of the same (possibly tilted) line split across a wide word space.
  rawLines.sort((a, b) => a.xMean - b.xMean);
  const merged: CandidateLine[] = [];
  for (const line of rawLines) {
    const mateIdx = merged.findIndex((prev) => {
      if (prev.polarity !== line.polarity) return false;
      const hRatio = Math.max(prev.meanH, line.meanH) / Math.max(1, Math.min(prev.meanH, line.meanH));
      if (hRatio > 1.45 || Math.abs(prev.slope - line.slope) > 0.16) return false;
      const wTotal = prev.glyphs.length + line.glyphs.length;
      const avgSlope = (prev.slope * prev.glyphs.length + line.slope * line.glyphs.length) / wTotal;
      const cosT = 1 / Math.hypot(1, avgSlope);
      const sinT = avgSlope * cosT;
      const dx = line.xMean - prev.xMean;
      const dy = line.yMean - prev.yMean;
      const perp = Math.abs(-dx * sinT + dy * cosT);
      const maxH = Math.max(prev.meanH, line.meanH);
      if (perp > maxH * 0.55) return false;
      const alongShift = dx * cosT + dy * sinT;
      const lineStartInPrev = alongShift + line.minAlong;
      const gap = lineStartInPrev - prev.maxAlong;
      const tightCollinear = prev.glyphs.length >= 3 && line.glyphs.length >= 3
        && hRatio <= 1.35 && Math.abs(prev.slope - line.slope) <= 0.10 && perp <= maxH * 0.38;
      const maxMergeGap = tightCollinear ? maxH * 4.5 : maxH * 2.5;
      return gap >= -maxH * 0.8 && gap <= maxMergeGap;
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
    const wPrev = prev.glyphs.length;
    const wLine = line.glyphs.length;
    const wTotal = wPrev + wLine;
    const xMean = (prev.xMean * wPrev + line.xMean * wLine) / wTotal;
    const yMean = (prev.yMean * wPrev + line.yMean * wLine) / wTotal;
    let sxx = 0;
    let sxy = 0;
    for (const g of glyphs) {
      const gdx = g.cx - xMean;
      const gdy = g.cy - yMean;
      sxx += gdx * gdx;
      sxy += gdx * gdy;
    }
    const weightedSlope = (prev.slope * wPrev + line.slope * wLine) / wTotal;
    const refitSlope = sxx > 1 ? sxy / sxx : weightedSlope;
    const mergedSlope = Math.abs(refitSlope) <= MAX_TILT_SLOPE ? refitSlope : weightedSlope;
    const cosT = 1 / Math.hypot(1, mergedSlope);
    const sinT = mergedSlope * cosT;
    let minAlong = Infinity;
    let maxAlong = -Infinity;
    let above = 0;
    let below = 0;
    for (const g of glyphs) {
      const gdx = g.cx - xMean;
      const gdy = g.cy - yMean;
      const a = gdx * cosT + gdy * sinT;
      const p = -gdx * sinT + gdy * cosT;
      const hw = (g.w * cosT + g.h * Math.abs(sinT)) * 0.5;
      const hh = (g.h * cosT + g.w * Math.abs(sinT)) * 0.5;
      if (a - hw < minAlong) minAlong = a - hw;
      if (a + hw > maxAlong) maxAlong = a + hw;
      if (-p + hh > above) above = -p + hh;
      if (p + hh > below) below = p + hh;
    }
    const meanH = (prev.meanH * wPrev + line.meanH * wLine) / wTotal;
    const padU = Math.max(4, Math.round(meanH * 0.36));
    const padV = Math.max(3, Math.round(meanH * 0.34));
    merged[mateIdx] = {
      rect: { x: nx0, y: ny0, w: nx1 - nx0, h: ny1 - ny0 },
      glyphs,
      polarity: prev.polarity,
      score: Math.max(prev.score, line.score) + 0.15,
      bgMean: (prev.bgMean * wPrev + line.bgMean * wLine) / wTotal,
      slope: mergedSlope,
      meanH,
      xMean,
      yMean,
      minAlong,
      maxAlong,
      above,
      below,
      strip: { cx: xMean, cy: yMean, slope: mergedSlope, u0: minAlong - padU, u1: maxAlong + padU, v0: -(above + padV), v1: below + padV },
    };
  }
  return merged;
}

/** The bright field with the blue country band left of it (along its tilt), plus a margin. */
function wholeOrientedPlate(
  plaque: OrientedPlaque,
  rgba: Uint8Array,
  width: number,
  height: number,
  slope: number,
): { readonly rect: HidePrivateRect; readonly strip: OrientedStrip } {
  const { cx, cy, cosT, sinT, uMax, vMin, vMax } = plaque;
  const ph = vMax - vMin + 1;
  const pw = uMax - plaque.uMin + 1;
  const v0 = vMin + ph * 0.15;
  const v1 = vMax - ph * 0.15;
  const furthest = plaque.uMin - Math.max(4, Math.round(pw * 0.20));
  let uLeft = plaque.uMin;
  for (; uLeft > furthest; uLeft -= 1) {
    let blue = 0;
    let seen = 0;
    for (let v = v0; v <= v1; v += 2) {
      const ix = Math.round(cx + (uLeft - 1) * cosT - v * sinT);
      const iy = Math.round(cy + (uLeft - 1) * sinT + v * cosT);
      if (ix < 0 || ix >= width || iy < 0 || iy >= height) continue;
      seen += 1;
      const at = (iy * width + ix) * 4;
      const r = rgba[at]!, g = rgba[at + 1]!, b = rgba[at + 2]!;
      if (b >= 70 && b - r >= 22 && b - g >= 10) blue += 1;
    }
    if (seen === 0 || blue < seen * 0.45) break;
  }
  const margin = Math.max(2, Math.round(ph * 0.12));
  const strip: OrientedStrip = { cx, cy, slope, u0: uLeft - margin, u1: uMax + margin, v0: vMin - margin, v1: vMax + margin };
  const corners = [
    [cx + strip.u0 * cosT - strip.v0 * sinT, cy + strip.u0 * sinT + strip.v0 * cosT],
    [cx + strip.u1 * cosT - strip.v0 * sinT, cy + strip.u1 * sinT + strip.v0 * cosT],
    [cx + strip.u1 * cosT - strip.v1 * sinT, cy + strip.u1 * sinT + strip.v1 * cosT],
    [cx + strip.u0 * cosT - strip.v1 * sinT, cy + strip.u0 * sinT + strip.v1 * cosT],
  ] as const;
  const x = Math.max(0, Math.floor(Math.min(...corners.map((p) => p[0]))));
  const y = Math.max(0, Math.floor(Math.min(...corners.map((p) => p[1]))));
  const x1 = Math.min(width, Math.ceil(Math.max(...corners.map((p) => p[0]))));
  const y1 = Math.min(height, Math.ceil(Math.max(...corners.map((p) => p[1]))));
  return { rect: { x, y, w: Math.max(1, x1 - x), h: Math.max(1, y1 - y) }, strip };
}

/**
 * Checks whether a dark-on-light text line (level or tilted) sits inside a bright rectangular vehicle number plate
 * bounded by a darker car bumper/frame. If so, expands the rect to cover the plate and any blue EU band cleanly.
 */
function checkPlateAroundLine(
  line: CandidateLine,
  luma: Uint8Array,
  rgba: Uint8Array,
  width: number,
  height: number,
): { readonly rect: HidePrivateRect; readonly strip: OrientedStrip } | null {
  if (line.polarity !== 0 || line.glyphs.length < 5 || line.glyphs.length > 11) return null;
  if (line.bgMean < 105) return null;
  const alongLen = line.maxAlong - line.minAlong;
  const aspect = alongLen / Math.max(1, line.meanH);
  if (aspect < 2.2 || aspect > 7.5) return null;

  const plateThresh = Math.max(95, line.bgMean - 42);
  const isPlateBg = (x: number, y: number): boolean => {
    const idx = y * width + x;
    if (luma[idx]! < plateThresh) return false;
    const r = rgba[idx * 4]!;
    const g = rgba[idx * 4 + 1]!;
    const b = rgba[idx * 4 + 2]!;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    return maxC - minC < 52 || (r >= 135 && g >= 115 && r - b >= 35 && Math.abs(r - g) < 55);
  };

  const plaque = findContrastingPlaqueOriented(
    line.xMean,
    line.yMean,
    line.slope,
    line.minAlong,
    line.maxAlong,
    -line.meanH * 0.55,
    line.meanH * 0.55,
    0,
    line.bgMean,
    luma,
    width,
    height,
    2.6,
    6.2,
    24,
    0.35,
    0.65,
    isPlateBg,
  );
  return plaque && (plaque.uMax - plaque.uMin) >= 28 ? wholeOrientedPlate(plaque, rgba, width, height, line.slope) : null;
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
  smallOnly = false,
): DetectedInternal[] {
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
  const plates: DetectedInternal[] = [];

  for (const comp of components) {
    if (comp.touchesFrame) continue;
    const { x: minX, y: minY, width: pw, height: ph } = comp.box;
    const maxX = minX + pw - 1;
    const maxY = minY + ph - 1;
    const aspect = pw / Math.max(1, ph);
    const maxPw = smallOnly ? 128 : width * 0.32;
    const maxPh = smallOnly ? 24 : height * 0.14;
    if (pw < 28 || ph < 10 || pw > maxPw || ph > maxPh) continue;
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

    const plaque: OrientedPlaque = {
      rect: { x: minX, y: minY, w: pw, h: ph },
      cx: minX + pw * 0.5,
      cy: minY + ph * 0.5,
      cosT: 1,
      sinT: 0,
      uMin: -pw * 0.5,
      uMax: pw * 0.5,
      vMin: -ph * 0.5,
      vMax: ph * 0.5,
    };
    const { rect, strip } = wholeOrientedPlate(plaque, rgba, width, height, 0);
    plates.push({
      kind: 'plate',
      rect,
      score: 1.2 + Math.min(0.6, crossings / 20),
      slope: 0,
      xMean: rect.x + rect.w * 0.5,
      yMean: rect.y + rect.h * 0.5,
      meanH: rect.h,
      strip,
    });
  }
  return plates;
}

interface DetectedInternal extends DetectedTextOrPlate {
  readonly slope: number;
  readonly xMean: number;
  readonly yMean: number;
  readonly meanH: number;
  readonly strip: OrientedStrip;
}

/** Compact clusters of 3-4 high-contrast same-height glyphs on uniform ground (e.g. tilted house plaques `74B`, `19A`). */
function collectPlaqueSuspects(primary: readonly GlyphCC[]): HidePrivateRect[] {
  const hi = primary.filter((g) => g.h >= 16 && g.h <= 80 && Math.abs(g.fgMean - g.bgMean) >= 90 && g.w <= g.h * 1.7);
  if (hi.length < 3) return [];
  const used = new Uint8Array(hi.length);
  const out: HidePrivateRect[] = [];
  for (let i = 0; i < hi.length; i += 1) {
    if (used[i]) continue;
    const cluster = [hi[i]!];
    used[i] = 1;
    let head = 0;
    while (head < cluster.length && cluster.length <= 5) {
      const a = cluster[head++]!;
      for (let j = 0; j < hi.length; j += 1) {
        if (used[j]) continue;
        const b = hi[j]!;
        const mh = Math.max(a.h, b.h);
        if (mh / Math.max(1, Math.min(a.h, b.h)) > 1.42) continue;
        if (Math.abs(a.bgMean - b.bgMean) > 26 || Math.abs(a.fgMean - b.fgMean) > 42) continue;
        if (Math.hypot(a.cx - b.cx, a.cy - b.cy) <= mh * 2.1) {
          used[j] = 1;
          cluster.push(b);
        }
      }
    }
    if (cluster.length >= 3 && cluster.length <= 5) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const g of cluster) {
        if (g.x < x0) x0 = g.x;
        if (g.y < y0) y0 = g.y;
        if (g.x + g.w > x1) x1 = g.x + g.w;
        if (g.y + g.h > y1) y1 = g.y + g.h;
      }
      out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  }
  out.sort((a, b) => b.w * b.h - a.w * a.h);
  return out.slice(0, 3);
}

/** A photo longer than this is read twice: at half its size (both scales), and at full size (fine scale for small print). */
const ONE_LOOK_EDGE = 1660;

/** Plates and lines of writing in a photo made `ww × wh`, in pixels of that size. */
function detectAtSize(
  workRgba: Uint8Array,
  ww: number,
  wh: number,
  fineOnly: boolean,
  plaqueSuspects?: HidePrivateRect[],
  smallPrintSeeds?: HidePrivateRect[],
): DetectedInternal[] {
  const luma = new Uint8Array(ww * wh);
  for (let i = 0; i < ww * wh; i += 1) {
    const off = i * 4;
    luma[i] = Math.round(0.299 * workRgba[off]! + 0.587 * workRgba[off + 1]! + 0.114 * workRgba[off + 2]!);
  }
  const { sum, sumSq } = buildIntegralImages(luma, ww, wh);

  const scales: readonly [radius: number, minH: number, maxH: number][] = fineOnly
    ? [[7, 6, Math.max(34, Math.round(wh * 0.045))]]
    : [
      [7, 6, Math.max(28, Math.round(wh * 0.06))],
      [15, 12, Math.max(60, Math.round(wh * 0.13))],
    ];

  const allLines: CandidateLine[] = [];
  for (const [radius, minH, maxH] of scales) {
    const { darkOnLight, lightOnDark } = extractGlyphsForScale(
      luma, sum, sumSq, ww, wh, radius, minH, maxH,
      fineOnly && radius === 7 ? smallPrintSeeds : undefined,
    );
    allLines.push(...groupGlyphsIntoLines(darkOnLight, luma, workRgba, ww, wh));
    allLines.push(...groupGlyphsIntoLines(lightOnDark, luma, workRgba, ww, wh));
    if (plaqueSuspects && !fineOnly && radius === 15) {
      plaqueSuspects.push(...collectPlaqueSuspects(darkOnLight.primary), ...collectPlaqueSuspects(lightOnDark.primary));
    }
  }

  const rawDetections: DetectedInternal[] = [];
  for (const line of allLines) {
    const plateHit = checkPlateAroundLine(line, luma, workRgba, ww, wh);
    if (plateHit) {
      rawDetections.push({
        kind: 'plate', rect: plateHit.rect, score: line.score + 0.8,
        slope: line.slope, xMean: line.xMean, yMean: line.yMean, meanH: line.meanH, strip: plateHit.strip,
      });
    } else {
      rawDetections.push({
        kind: 'text', rect: line.rect, score: line.score,
        slope: line.slope, xMean: line.xMean, yMean: line.yMean, meanH: line.meanH, strip: line.strip,
      });
    }
  }
  rawDetections.push(...detectDirectNumberPlates(luma, workRgba, ww, wh, fineOnly));
  return rawDetections;
}

/**
 * Detects number plates and lines of small writing on an RGBA working image, mapping bounding boxes back to
 * `(docWidth, docHeight)`, and optionally returning coarse small-print suspect seeds for 24 MP native-res ROI checks.
 */
export function detectTextAndPlatesWithSeeds(
  rgba: Uint8Array,
  width: number,
  height: number,
  docWidth = width,
  docHeight = height,
  faceRects: readonly HidePrivateRect[] = [],
  options: DetectTextOptions = {},
): { readonly items: readonly DetectedTextOrPlate[]; readonly smallPrintSeeds: readonly HidePrivateRect[] } {
  if (width < 24 || height < 24 || rgba.length < width * height * 4) return { items: [], smallPrintSeeds: [] };

  const longest = Math.max(width, height);
  const looks: readonly { readonly edge: number; readonly fineOnly: boolean }[] = longest > ONE_LOOK_EDGE
    ? [{ edge: longest / 2, fineOnly: false }, { edge: longest, fineOnly: true }]
    : [{ edge: longest, fineOnly: false }];

  const plaqueSeedsPrev: HidePrivateRect[] = [];
  const smallPrintSeedsDoc: HidePrivateRect[] = [];
  const found: DetectedInternal[] = [];
  for (let li = 0; li < looks.length; li += 1) {
    const { edge, fineOnly } = looks[li]!;
    const { width: ww, height: wh, data } = downsamplePixelBuffer({ width, height, data: rgba }, edge);
    const toDocX = docWidth / ww;
    const toDocY = docHeight / wh;
    const localSuspects: HidePrivateRect[] = [];
    const localSmallSeeds: HidePrivateRect[] | undefined = options.wantSmallPrintSeeds && fineOnly ? [] : undefined;
    const items = detectAtSize(data, ww, wh, fineOnly, localSuspects, localSmallSeeds);
    const toPrevSX = width / ww;
    const toPrevSY = height / wh;
    for (const s of localSuspects) {
      plaqueSeedsPrev.push({ x: s.x * toPrevSX, y: s.y * toPrevSY, w: s.w * toPrevSX, h: s.h * toPrevSY });
    }
    if (localSmallSeeds) {
      for (const s of localSmallSeeds) {
        smallPrintSeedsDoc.push({ x: s.x * toDocX, y: s.y * toDocY, w: s.w * toDocX, h: s.h * toDocY });
      }
    }
    for (const item of items) {
      found.push({
        ...item,
        rect: { x: item.rect.x * toDocX, y: item.rect.y * toDocY, w: item.rect.w * toDocX, h: item.rect.h * toDocY },
        xMean: item.xMean * toDocX,
        yMean: item.yMean * toDocY,
        meanH: item.meanH * toDocY,
        slope: item.slope * (toDocY / Math.max(1e-6, toDocX)),
        strip: scaleStrip(item.strip, toDocX, toDocY),
      });
    }
    options.onProgress?.(((li + 1) / looks.length) * (options.skipAttack ? 0.95 : 0.6));
  }
  found.sort((a, b) => Number(b.kind === 'plate') - Number(a.kind === 'plate') || b.score - a.score);

  const mergeInto = (items: readonly DetectedInternal[], target: DetectedInternal[]): void => {
    for (const det of items) {
      const docRect: HidePrivateRect = det.rect;
      const cx = docRect.x + docRect.w * 0.5;
      const cy = docRect.y + docRect.h * 0.5;
      const insideFace = faceRects.some((face) => (
        cx >= face.x && cx <= face.x + face.w && cy >= face.y && cy <= face.y + face.h
      ));
      if (insideFace) continue;

      const detArea = docRect.w * docRect.h;
      let mergedOrDup = false;
      for (let idx = 0; idx < target.length; idx += 1) {
        const existing = target[idx]!;
        const inter = rectIntersectionArea(docRect, existing.rect);
        if (inter <= 0) continue;
        const minArea = Math.min(detArea, existing.rect.w * existing.rect.h);
        const iou = rectIou(docRect, existing.rect);
        const centerInsideStrip = pointInStrip(det.xMean, det.yMean, existing.strip);
        const containedInExisting = centerInsideStrip && inter / Math.max(1, detArea) >= 0.85;

        if (existing.kind === 'plate' && centerInsideStrip && (iou >= 0.30 || inter / Math.max(1, minArea) >= 0.55)) {
          mergedOrDup = true;
          break;
        }

        if (det.kind === 'text' && existing.kind === 'text') {
          const avgSlope = (det.slope + existing.slope) * 0.5;
          const cosT = 1 / Math.hypot(1, avgSlope);
          const sinT = avgSlope * cosT;
          const dx = det.xMean - existing.xMean;
          const dy = det.yMean - existing.yMean;
          const perpDist = Math.abs(-dx * sinT + dy * cosT);
          const maxH = Math.max(det.meanH, existing.meanH);
          const hRatio = maxH / Math.max(1, Math.min(det.meanH, existing.meanH));
          const sameBaseline = Math.abs(det.slope - existing.slope) <= 0.18
            && perpDist <= maxH * 0.68
            && hRatio <= 1.55;

          if (sameBaseline && (iou >= 0.22 || inter / Math.max(1, minArea) >= 0.45)) {
            const nx0 = Math.min(existing.rect.x, docRect.x);
            const ny0 = Math.min(existing.rect.y, docRect.y);
            const nx1 = Math.max(existing.rect.x + existing.rect.w, docRect.x + docRect.w);
            const ny1 = Math.max(existing.rect.y + existing.rect.h, docRect.y + docRect.h);
            target[idx] = {
              ...existing,
              rect: { x: nx0, y: ny0, w: nx1 - nx0, h: ny1 - ny0 },
              score: Math.max(existing.score, det.score),
              strip: unionStrips(existing.strip, det.strip),
            };
            mergedOrDup = true;
            break;
          }
          if (containedInExisting && perpDist <= maxH * 0.95) {
            mergedOrDup = true;
            break;
          }
          continue;
        }

        if (centerInsideStrip && (iou >= 0.30 || containedInExisting)) {
          mergedOrDup = true;
          break;
        }
      }
      if (!mergedOrDup) target.push(det);
    }
  };

  const kept: DetectedInternal[] = [];
  mergeInto(found, kept);

  // Attack the own covered result (2x zoom, +-15 deg, raised contrast, up to 4 passes) around found writing/plates.
  if (!options.skipAttack) {
    const toPrevX = width / Math.max(1, docWidth);
    const toPrevY = height / Math.max(1, docHeight);
    const scaleDet = (d: DetectedInternal, sx: number, sy: number): DetectedInternal => ({
      ...d,
      rect: { x: d.rect.x * sx, y: d.rect.y * sy, w: d.rect.w * sx, h: d.rect.h * sy },
      xMean: d.xMean * sx,
      yMean: d.yMean * sy,
      meanH: d.meanH * sy,
      slope: d.slope * (sy / Math.max(1e-6, sx)),
      strip: scaleStrip(d.strip, sx, sy),
    });
    const detectCropMultiScale = (cRgba: Uint8Array, cw: number, ch: number, zoomed: boolean): DetectedInternal[] => {
      const out = detectAtSize(cRgba, cw, ch, false);
      if (!zoomed && Math.max(cw, ch) >= 340) {
        const half = downsamplePixelBuffer({ width: cw, height: ch, data: cRgba }, Math.max(cw, ch) / 2);
        const sx = cw / half.width;
        const sy = ch / half.height;
        for (const item of detectAtSize(half.data, half.width, half.height, false)) {
          out.push(scaleDet(item, sx, sy));
        }
      }
      return out;
    };
    const faceRectsPrev = faceRects.map((f) => ({ x: f.x * toPrevX, y: f.y * toPrevY, w: f.w * toPrevX, h: f.h * toPrevY }));
    plaqueSeedsPrev.sort((a, b) => b.w * b.h - a.w * a.h);
    const attackedPrev = attackCoveredTextAndPlates({
      rgba,
      width,
      height,
      initial: kept.map((d) => scaleDet(d, toPrevX, toPrevY)),
      extraRoiSeeds: options.maxAttackPasses !== undefined && kept.length === 0 ? [] : plaqueSeedsPrev,
      faceRectsPrev,
      ...(options.maxAttackPasses !== undefined ? { maxPasses: options.maxAttackPasses } : {}),
      detectCrop: detectCropMultiScale,
    });
    if (attackedPrev.length > 0) {
      const toDocX = docWidth / Math.max(1, width);
      const toDocY = docHeight / Math.max(1, height);
      const attackedDoc = attackedPrev.map((d) => scaleDet(d, toDocX, toDocY));
      attackedDoc.sort((a, b) => Number(b.kind === 'plate') - Number(a.kind === 'plate') || b.score - a.score);
      mergeInto(attackedDoc, kept);
    }
  }
  options.onProgress?.(1);

  return {
    items: kept.map(({ kind, rect, score, strip }): DetectedTextOrPlate => {
      if (Math.abs(strip.slope) > 0.10) {
        const oriented = buildOrientedCover(strip, docWidth, docHeight);
        return { kind, rect: oriented.rect, score, mask: oriented.mask, contours: oriented.contours };
      }
      return { kind, rect, score };
    }),
    smallPrintSeeds: smallPrintSeedsDoc,
  };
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
  options?: DetectTextOptions,
): readonly DetectedTextOrPlate[] {
  return detectTextAndPlatesWithSeeds(rgba, width, height, docWidth, docHeight, faceRects, options).items;
}
