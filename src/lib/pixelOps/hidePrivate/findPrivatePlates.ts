/**
 * Framed plaque and vehicle number-plate detectors for Edit ▸ Hide Private Details….
 * Runs inside `hidePrivateFind.worker.ts` alongside text-line grouping.
 */

import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import type { AttackStrip } from './attackPrivateDetails';
import type { HidePrivateRect } from './hidePrivateTypes';

export interface PlateGlyphBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly cx: number;
  readonly cy: number;
  readonly fgMean: number;
  readonly bgMean: number;
}

export interface PlateLineSeed {
  readonly glyphs: readonly PlateGlyphBox[];
  readonly polarity: 0 | 1;
  readonly bgMean: number;
  readonly slope: number;
  readonly meanH: number;
  readonly xMean: number;
  readonly yMean: number;
  readonly minAlong: number;
  readonly maxAlong: number;
}

export interface OrientedPlaque {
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

export interface DirectPlateDetection {
  readonly kind: 'plate';
  readonly rect: HidePrivateRect;
  readonly score: number;
  readonly slope: number;
  readonly xMean: number;
  readonly yMean: number;
  readonly meanH: number;
  readonly strip: AttackStrip;
}

/** Verifies whether a compact text candidate (level or tilted) sits inside a contrasting rectangular plaque/plate frame on all 4 sides. */
export function findContrastingPlaqueOriented(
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

/** The bright field with the blue country band left of it (along its tilt), plus a margin. */
function wholeOrientedPlate(
  plaque: OrientedPlaque,
  rgba: Uint8Array,
  width: number,
  height: number,
  slope: number,
): { readonly rect: HidePrivateRect; readonly strip: AttackStrip } {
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
  const strip: AttackStrip = { cx, cy, slope, u0: uLeft - margin, u1: uMax + margin, v0: vMin - margin, v1: vMax + margin };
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
export function checkPlateAroundLine(
  line: PlateLineSeed,
  luma: Uint8Array,
  rgba: Uint8Array,
  width: number,
  height: number,
): { readonly rect: HidePrivateRect; readonly strip: AttackStrip } | null {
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
export function detectDirectNumberPlates(
  luma: Uint8Array,
  rgba: Uint8Array,
  width: number,
  height: number,
  smallOnly = false,
): DirectPlateDetection[] {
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
  const plates: DirectPlateDetection[] = [];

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

/** Compact clusters of 3-4 high-contrast same-height glyphs on uniform ground (e.g. tilted house plaques `74B`, `19A`). */
export function collectPlaqueSuspects(primary: readonly PlateGlyphBox[]): HidePrivateRect[] {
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
