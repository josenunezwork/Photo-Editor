import { sampleResolvedMatteBuffer } from '@/lib/automation/generalImage/criticCoverageKernel';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodedLuma, photoGradientTolerance } from '@/lib/automation/generalImage/photoPhysicsProfile';

const PATCH_RADIUS = 2;
const PATCH_AREA = (2 * PATCH_RADIUS + 1) ** 2;
/** Rows a patch centre keeps from the frame edge: the descriptor's vertical gradient reads one row past the patch. */
const PATCH_ROW_MARGIN = PATCH_RADIUS + 1;
const NEAR_COLLAR_PAD_PX = 48;
const WIDE_PANEL_MIN_PAD_PX = 88;
const WIDE_PANEL_MAX_PAD_PX = 180;
const EDGE_FLOOR_MIN = 14;
const PERIODIC_STRIP_PAD_PX = 12;
const PERIODIC_MIN_CORRELATION = 0.72;
const PERIODIC_MIN_STD = 8;
const COHERENT_PLAQUE_EDGE_MIN = 12;
const COHERENT_PLAQUE_MIN_PAIRS = 32;
const COHERENT_PLAQUE_MIN_COHERENCE = 0.55;

export interface RemovalSurroundModel {
  readonly bank: readonly Float32Array[];
  readonly ringMeanRgb: readonly [number, number, number];
  readonly bandLapMed: number;
  readonly bandGradMed: number;
  readonly wideStructuredFraction: number;
}

export interface RemovalBoundaryContinuity {
  readonly edgeTangErr: number;
  readonly edgeTangZeroErr: number;
  readonly edgeTangCount: number;
  readonly bleedSafeSeam: number;
}

export interface RemovalPeriodicPhase {
  readonly mismatch: number;
  readonly supported: boolean;
}

export interface RemovalInteriorTextureStats {
  readonly patchManifoldMean: number;
  readonly patchManifoldP90: number;
  readonly colorManifoldMean: number;
  readonly textureCollapse: number;
  readonly fineExplosion: number;
}

export interface CoherentPlaqueRetention {
  readonly retainedContour: number;
  readonly anomalyRetainedFraction: number;
}

function quantSorted(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * fraction)));
  return sorted[idx]!;
}

/** Extracts a 7-D 5×5 patch descriptor: mean RGB, mean |gx|, mean |gy|, luma std, mean |Laplacian|. */
function extractPatchDescriptor(data: Uint8Array, width: number, cx: number, cy: number): Float32Array {
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let sl = 0;
  let sl2 = 0;
  let sgx = 0;
  let sgy = 0;
  let slap = 0;
  for (let dy = -PATCH_RADIUS; dy <= PATCH_RADIUS; dy += 1) {
    const rowBase = (cy + dy) * width;
    for (let dx = -PATCH_RADIUS; dx <= PATCH_RADIUS; dx += 1) {
      const o = (rowBase + cx + dx) * 4;
      const r = data[o]!;
      const g = data[o + 1]!;
      const b = data[o + 2]!;
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sr += r;
      sg += g;
      sb += b;
      sl += l;
      sl2 += l * l;
      const lL = encodedLuma(data, o - 4);
      const lR = encodedLuma(data, o + 4);
      const lU = encodedLuma(data, o - width * 4);
      const lD = encodedLuma(data, o + width * 4);
      sgx += Math.abs(lR - lL) * 0.5;
      sgy += Math.abs(lD - lU) * 0.5;
      slap += Math.abs(4 * l - lL - lR - lU - lD);
    }
  }
  const inv = 1 / PATCH_AREA;
  const meanL = sl * inv;
  const std = Math.sqrt(Math.max(0, sl2 * inv - meanL * meanL));
  return new Float32Array([sr * inv, sg * inv, sb * inv, sgx * inv, sgy * inv, std, slap * inv]);
}

function nearestSurroundPatchDistance(
  feat: Float32Array,
  bank: readonly Float32Array[],
): Readonly<{ readonly full: number; readonly color: number }> {
  let bestFull = Infinity;
  let bestColor = Infinity;
  const r0 = feat[0]!;
  const g0 = feat[1]!;
  const b0 = feat[2]!;
  const gx0 = feat[3]!;
  const gy0 = feat[4]!;
  const st0 = feat[5]!;
  const lp0 = feat[6]!;
  for (let i = 0; i < bank.length; i += 1) {
    const q = bank[i]!;
    const dr = r0 - q[0]!;
    const dg = g0 - q[1]!;
    const db = b0 - q[2]!;
    const c2 = (dr * dr + dg * dg + db * db) / 3;
    if (c2 < bestColor) bestColor = c2;
    const dgx = (gx0 - q[3]!) * 1.3;
    const dgy = (gy0 - q[4]!) * 1.3;
    const dst = (st0 - q[5]!) * 1.0;
    const dlp = (lp0 - q[6]!) * 0.8;
    const d2 = c2 + dgx * dgx + dgy * dgy + dst * dst + dlp * dlp;
    if (d2 < bestFull) bestFull = d2;
  }
  return { full: Math.sqrt(bestFull), color: Math.sqrt(bestColor) };
}

/**
 * Builds a stratified clean-surround patch bank from both a dense near collar and a wider panel
 * window so occluded structures (grilles, vents, louvers, seams, hardware) present elsewhere on
 * the surface are represented instead of being drowned out by flat background paint.
 */
export function buildRemovalSurroundModel(before: Raster, matte: ResolvedMatte): RemovalSurroundModel {
  const { width, height, data } = before;
  const { roi, alpha, band } = matte;
  const inAlpha = (x: number, y: number): boolean =>
    sampleResolvedMatteBuffer(alpha, roi, x, y, width, height) >= 128;
  const touchesAlpha = (x: number, y: number): boolean => {
    for (let dy = -3; dy <= 3; dy += 3) {
      for (let dx = -3; dx <= 3; dx += 3) {
        if (inAlpha(x + dx, y + dy)) return true;
      }
    }
    return false;
  };

  const bandLaps: number[] = [];
  const bandGrads: number[] = [];
  let bR = 0;
  let bG = 0;
  let bB = 0;
  let bN = 0;
  const rx0 = Math.max(2, roi.x);
  const ry0 = Math.max(2, roi.y);
  const rx1 = Math.min(width - 2, roi.x + roi.width);
  const ry1 = Math.min(height - 2, roi.y + roi.height);
  for (let y = ry0; y < ry1; y += 1) {
    for (let x = rx0; x < rx1; x += 1) {
      const idx = (y - roi.y) * roi.width + (x - roi.x);
      if (band[idx]! < 128 || alpha[idx]! > 0) continue;
      const o = (y * width + x) * 4;
      if (data[o + 3] !== 255) continue;
      bR += data[o]!;
      bG += data[o + 1]!;
      bB += data[o + 2]!;
      bN += 1;
      const c = encodedLuma(data, o);
      const l = encodedLuma(data, o - 4);
      const r = encodedLuma(data, o + 4);
      const u = encodedLuma(data, o - width * 4);
      const dn = encodedLuma(data, o + width * 4);
      bandLaps.push(Math.abs(4 * c - l - r - u - dn));
      bandGrads.push(Math.hypot((r - l) * 0.5, (dn - u) * 0.5));
    }
  }
  bandLaps.sort((a, b) => a - b);
  bandGrads.sort((a, b) => a - b);
  const ringMeanRgb: readonly [number, number, number] = bN > 0
    ? [bR / bN, bG / bN, bB / bN]
    : [128, 128, 128];
  const bandLapMed = quantSorted(bandLaps, 0.5);
  const bandGradMed = quantSorted(bandGrads, 0.5);

  const bank: Float32Array[] = [];
  const collectWindow = (
    pad: number,
    minStride: number,
    targetScan: number,
    uniformCap: number,
    salientCap: number,
  ): number => {
    const x0 = Math.max(PATCH_RADIUS, roi.x - pad);
    const y0 = Math.max(PATCH_ROW_MARGIN, roi.y - pad);
    const x1 = Math.min(width - PATCH_RADIUS, roi.x + roi.width + pad);
    const y1 = Math.min(height - PATCH_ROW_MARGIN, roi.y + roi.height + pad);
    if (x1 <= x0 || y1 <= y0) return 0;
    const stride = Math.max(minStride, Math.floor(Math.sqrt(Math.max(1, (x1 - x0) * (y1 - y0)) / targetScan)));
    const entries: { readonly f: Float32Array; readonly sal: number }[] = [];
    let structuredCount = 0;
    for (let y = y0; y < y1; y += stride) {
      for (let x = x0; x < x1; x += stride) {
        if (touchesAlpha(x, y)) continue;
        const o = (y * width + x) * 4;
        if (data[o + 3] !== 255) continue;
        const f = extractPatchDescriptor(data, width, x, y);
        if (f[3]! + f[4]! >= 18 || f[5]! >= 16) structuredCount += 1;
        const dev = (
          Math.abs(f[0]! - ringMeanRgb[0])
          + Math.abs(f[1]! - ringMeanRgb[1])
          + Math.abs(f[2]! - ringMeanRgb[2])
        ) / 3;
        entries.push({ f, sal: f[5]! * 1.6 + (f[3]! + f[4]!) * 1.2 + dev * 0.7 });
      }
    }
    const uStep = Math.max(1, Math.floor(entries.length / uniformCap));
    for (let i = 0, added = 0; i < entries.length && added < uniformCap; i += uStep, added += 1) {
      bank.push(entries[i]!.f);
    }
    entries.sort((a, b) => b.sal - a.sal);
    const pool = Math.min(entries.length, salientCap * 3);
    const sStep = Math.max(1, Math.floor(pool / salientCap));
    for (let i = 0, added = 0; i < entries.length && added < salientCap; i += sStep, added += 1) {
      bank.push(entries[i]!.f);
    }
    return entries.length > 0 ? structuredCount / entries.length : 0;
  };

  collectWindow(NEAR_COLLAR_PAD_PX, 2, 1800, 300, 260);
  const widePad = Math.min(WIDE_PANEL_MAX_PAD_PX, Math.max(WIDE_PANEL_MIN_PAD_PX, Math.max(roi.width, roi.height) * 2));
  const wideStructuredFraction = collectWindow(widePad, 3, 1800, 180, 200);

  return Object.freeze({
    bank,
    ringMeanRgb,
    bandLapMed,
    bandGradMed,
    wideStructuredFraction,
  });
}

/**
 * Evaluates interior patch fit against the stratified clean-surround bank alongside robust
 * median-based multi-scale texture collapse (blur/flat-smear detection) and noise explosion.
 */
export function measureRemovalInteriorTexture(
  draft: Raster,
  matte: ResolvedMatte,
  model: RemovalSurroundModel,
): RemovalInteriorTextureStats {
  const { width, height, data } = draft;
  const { roi, alpha } = matte;
  const inAlpha = (x: number, y: number): boolean =>
    sampleResolvedMatteBuffer(alpha, roi, x, y, width, height) >= 128;

  const stride = Math.max(2, Math.floor(Math.sqrt(Math.max(1, roi.width * roi.height) / 400)));
  const dists: number[] = [];
  const colorDists: number[] = [];
  const inLaps: number[] = [];
  const inGrads: number[] = [];
  const y0 = Math.max(PATCH_ROW_MARGIN, roi.y);
  const y1 = Math.min(height - PATCH_ROW_MARGIN, roi.y + roi.height);
  const x0 = Math.max(PATCH_RADIUS, roi.x);
  const x1 = Math.min(width - PATCH_RADIUS, roi.x + roi.width);

  for (let y = y0; y < y1; y += stride) {
    for (let x = x0; x < x1; x += stride) {
      if (
        !inAlpha(x, y)
        || !inAlpha(x - 1, y)
        || !inAlpha(x + 1, y)
        || !inAlpha(x, y - 1)
        || !inAlpha(x, y + 1)
      ) {
        continue;
      }
      const o = (y * width + x) * 4;
      if (data[o + 3] !== 255) continue;
      if (model.bank.length > 0) {
        const feat = extractPatchDescriptor(data, width, x, y);
        const nd = nearestSurroundPatchDistance(feat, model.bank);
        dists.push(nd.full);
        colorDists.push(nd.color);
      }
      const c = encodedLuma(data, o);
      const l = encodedLuma(data, o - 4);
      const r = encodedLuma(data, o + 4);
      const u = encodedLuma(data, o - width * 4);
      const dn = encodedLuma(data, o + width * 4);
      inLaps.push(Math.abs(4 * c - l - r - u - dn));
      inGrads.push(Math.hypot((r - l) * 0.5, (dn - u) * 0.5));
    }
  }

  dists.sort((a, b) => a - b);
  colorDists.sort((a, b) => a - b);
  inLaps.sort((a, b) => a - b);
  inGrads.sort((a, b) => a - b);

  const patchManifoldMean = dists.length > 0 ? dists.reduce((s, v) => s + v, 0) / dists.length : 0;
  const patchManifoldP90 = quantSorted(dists, 0.9);
  const colorManifoldMean = colorDists.length > 0 ? colorDists.reduce((s, v) => s + v, 0) / colorDists.length : 0;
  const inLapMed = inLaps.length > 0 ? quantSorted(inLaps, 0.5) : model.bandLapMed;
  const inGradMed = inGrads.length > 0 ? quantSorted(inGrads, 0.5) : model.bandGradMed;

  // Deadzone avoids penalizing ordinary panel-to-bezel variation while catching genuine blur or flat smears.
  const fineCollapse = model.bandLapMed >= 3.0
    ? Math.max(0, Math.log((model.bandLapMed + 1.5) / (inLapMed + 1.5)) - 0.85)
    : 0;
  const midCollapse = model.bandGradMed >= 3.0
    ? Math.max(0, Math.log((model.bandGradMed + 2.0) / (inGradMed + 2.0)) - 0.85)
    : 0;
  const flatSmearPenalty = model.bandLapMed >= 1.5 && inLapMed < 0.30 && inGradMed < 0.50 ? 0.85 : 0;
  const textureCollapse = fineCollapse * 0.6 + midCollapse * 0.4 + flatSmearPenalty;
  const fineExplosion = Math.max(0, Math.log((inLapMed + 2.5) / (model.bandLapMed + 2.5)) - 1.1);

  return Object.freeze({
    patchManifoldMean,
    patchManifoldP90,
    colorManifoldMean,
    textureCollapse,
    fineExplosion,
  });
}

/**
 * Exterior-edge-anchored tangential boundary continuity + bleed-safe normal step across the matte rim.
 * Always reads exterior pixels from `before` so local and generated drafts share an identical exterior,
 * skips exterior anchors contaminated by unmasked shadow/mark bleed, and tolerates ±2 px diagonal edge
 * slope in the score while tracking exact 0-offset alignment for shift/flip regression checks.
 */
export function measureRemovalBoundaryContinuity(
  before: Raster,
  draft: Raster,
  matte: ResolvedMatte,
  localNoiseSigma: number,
): RemovalBoundaryContinuity {
  const { width, height, data: bData } = before;
  const dData = draft.data;
  const { roi, alpha } = matte;
  const inAlpha = (x: number, y: number): boolean =>
    sampleResolvedMatteBuffer(alpha, roi, x, y, width, height) >= 128;

  const edgeFloor = Math.max(EDGE_FLOOR_MIN, localNoiseSigma * 3.2);
  const tangNoiseFloor = localNoiseSigma * 2.2;
  let tangSum = 0;
  let tangZeroSum = 0;
  let tangWeight = 0;
  let tangN = 0;
  let seamSum = 0;
  let seamN = 0;

  const evalFace = (xA: number, yA: number, dx: number, dy: number): void => {
    const xB = xA + dx;
    const yB = yA + dy;
    const xC = xB + dx;
    const yC = yB + dy;
    if (xC < 0 || xC >= width || yC < 0 || yC >= height || inAlpha(xC, yC)) return;
    const oA = (yA * width + xA) * 4;
    const oB = (yB * width + xB) * 4;
    const oC = (yC * width + xC) * 4;
    if (bData[oA + 3] !== 255 || bData[oB + 3] !== 255 || bData[oC + 3] !== 255) return;

    // Detect unmasked drop-shadow or mark bleed extending beyond the mask by comparing the 1-px rim
    // pixel against clean outer anchors along the outward normal.
    let isBleed = false;
    let bestJumpFar = Infinity;
    for (const dist of [8, 16, 28, 44]) {
      const fx = xA + dx * dist;
      const fy = yA + dy * dist;
      if (fx < 0 || fx >= width || fy < 0 || fy >= height || inAlpha(fx, fy)) continue;
      const oF = (fy * width + fx) * 4;
      if (bData[oF + 3] !== 255) continue;
      let dot = 0;
      let eB = 0;
      let eA = 0;
      for (let c = 0; c < 3; c += 1) {
        const db = bData[oB + c]! - bData[oF + c]!;
        const da = bData[oA + c]! - bData[oF + c]!;
        dot += db * da;
        eB += db * db;
        eA += da * da;
      }
      if (Math.sqrt(eB / 3) > 5 && Math.sqrt(eA / 3) > 9 && dot > 0.55 * Math.sqrt(eB * eA)) {
        isBleed = true;
        const jf = (
          Math.abs(dData[oA]! - bData[oF]!)
          + Math.abs(dData[oA + 1]! - bData[oF + 1]!)
          + Math.abs(dData[oA + 2]! - bData[oF + 2]!)
        ) / 3;
        if (jf < bestJumpFar) bestJumpFar = jf;
      }
    }

    if (!isBleed) {
      const tx = -dy;
      const ty = dx;
      const ox = xB + dx;
      const oy = yB + dy;
      const x1o = ox + tx * 2;
      const y1o = oy + ty * 2;
      const x2o = ox - tx * 2;
      const y2o = oy - ty * 2;
      if (
        x1o >= 0 && x1o < width && y1o >= 0 && y1o < height
        && x2o >= 0 && x2o < width && y2o >= 0 && y2o < height
        && !inAlpha(x1o, y1o) && !inAlpha(x2o, y2o)
      ) {
        const o1o = (y1o * width + x1o) * 4;
        const o2o = (y2o * width + x2o) * 4;
        const dOut0 = bData[o1o]! - bData[o2o]!;
        const dOut1 = bData[o1o + 1]! - bData[o2o + 1]!;
        const dOut2 = bData[o1o + 2]! - bData[o2o + 2]!;
        const outMag = (Math.abs(dOut0) + Math.abs(dOut1) + Math.abs(dOut2)) / 3;
        if (outMag >= edgeFloor) {
          let bestDiff = Infinity;
          let zeroDiff = Infinity;
          for (let shift = -2; shift <= 2; shift += 1) {
            const ix = xA + tx * shift;
            const iy = yA + ty * shift;
            const x1i = ix + tx * 2;
            const y1i = iy + ty * 2;
            const x2i = ix - tx * 2;
            const y2i = iy - ty * 2;
            if (
              x1i < 0 || x1i >= width || y1i < 0 || y1i >= height
              || x2i < 0 || x2i >= width || y2i < 0 || y2i >= height
              || !inAlpha(x1i, y1i) || !inAlpha(x2i, y2i)
            ) {
              continue;
            }
            const o1i = (y1i * width + x1i) * 4;
            const o2i = (y2i * width + x2i) * 4;
            const diff = (
              Math.abs((dData[o1i]! - dData[o2i]!) - dOut0)
              + Math.abs((dData[o1i + 1]! - dData[o2i + 1]!) - dOut1)
              + Math.abs((dData[o1i + 2]! - dData[o2i + 2]!) - dOut2)
            ) / 3;
            if (diff < bestDiff) bestDiff = diff;
            if (shift === 0) zeroDiff = diff;
          }
          if (bestDiff < Infinity) {
            const w = Math.min(3, outMag / edgeFloor);
            tangSum += w * Math.max(0, bestDiff - tangNoiseFloor);
            tangZeroSum += w * Math.max(0, (zeroDiff < Infinity ? zeroDiff : bestDiff) - tangNoiseFloor);
            tangWeight += w;
            tangN += 1;
          }
        }
      }
    }

    const predR = Math.max(0, Math.min(255, 2 * bData[oB]! - bData[oC]!));
    const predG = Math.max(0, Math.min(255, 2 * bData[oB + 1]! - bData[oC + 1]!));
    const predB = Math.max(0, Math.min(255, 2 * bData[oB + 2]! - bData[oC + 2]!));
    let jump = (
      Math.abs(dData[oA]! - predR)
      + Math.abs(dData[oA + 1]! - predG)
      + Math.abs(dData[oA + 2]! - predB)
    ) / 3;
    if (isBleed && bestJumpFar < jump) jump = bestJumpFar;
    const outerGrad = Math.abs(encodedLuma(bData, oB) - encodedLuma(bData, oC));
    seamSum += Math.max(0, jump - photoGradientTolerance(localNoiseSigma, outerGrad));
    seamN += 1;
  };

  const y0 = Math.max(0, roi.y);
  const y1 = Math.min(height, roi.y + roi.height);
  const x0 = Math.max(0, roi.x);
  const x1 = Math.min(width, roi.x + roi.width);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (!inAlpha(x, y)) continue;
      if (x > 0 && !inAlpha(x - 1, y)) evalFace(x, y, -1, 0);
      if (x + 1 < width && !inAlpha(x + 1, y)) evalFace(x, y, 1, 0);
      if (y > 0 && !inAlpha(x, y - 1)) evalFace(x, y, 0, -1);
      if (y + 1 < height && !inAlpha(x, y + 1)) evalFace(x, y, 0, 1);
    }
  }

  return Object.freeze({
    edgeTangErr: tangWeight > 0 ? tangSum / tangWeight : 0,
    edgeTangZeroErr: tangWeight > 0 ? tangZeroSum / tangWeight : 0,
    edgeTangCount: tangN,
    bleedSafeSeam: seamN > 0 ? seamSum / seamN : 0,
  });
}

/**
 * Measures normalized periodic phase continuity across the matte whenever opposing clean
 * exterior strips share a strong repeating or linear profile (ribs, louvers, grilles, seams).
 */
export function measureRemovalPeriodicPhase(
  before: Raster,
  draft: Raster,
  matte: ResolvedMatte,
): RemovalPeriodicPhase {
  const { width, height, data: bData } = before;
  const dData = draft.data;
  const { roi, alpha } = matte;
  const inAlpha = (x: number, y: number): boolean =>
    sampleResolvedMatteBuffer(alpha, roi, x, y, width, height) >= 128;

  let minX = roi.width;
  let minY = roi.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < roi.height; y += 1) {
    for (let x = 0; x < roi.width; x += 1) {
      if (alpha[y * roi.width + x]! >= 128) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX) return Object.freeze({ mismatch: 0, supported: false });

  const gx0 = roi.x + minX;
  const gx1 = roi.x + maxX + 1;
  const gy0 = roi.y + minY;
  const gy1 = roi.y + maxY + 1;

  const colStrip = (data: Uint8Array, y0: number, y1: number, inside: boolean): number[] | null => {
    if (y1 - y0 < 3 || gx1 - gx0 < 16) return null;
    const out: number[] = [];
    for (let x = gx0; x < gx1; x += 1) {
      let s = 0;
      let n = 0;
      for (let y = y0; y < y1; y += 1) {
        if (inAlpha(x, y) !== inside) continue;
        s += encodedLuma(data, (y * width + x) * 4);
        n += 1;
      }
      if (n === 0) return null;
      out.push(s / n);
    }
    return out;
  };

  const rowStrip = (data: Uint8Array, x0: number, x1: number, inside: boolean): number[] | null => {
    if (x1 - x0 < 3 || gy1 - gy0 < 16) return null;
    const out: number[] = [];
    for (let y = gy0; y < gy1; y += 1) {
      let s = 0;
      let n = 0;
      for (let x = x0; x < x1; x += 1) {
        if (inAlpha(x, y) !== inside) continue;
        s += encodedLuma(data, (y * width + x) * 4);
        n += 1;
      }
      if (n === 0) return null;
      out.push(s / n);
    }
    return out;
  };

  const stripCorr = (a: readonly number[], b: readonly number[]) => {
    const n = Math.min(a.length, b.length);
    let ma = 0;
    let mb = 0;
    for (let i = 0; i < n; i += 1) {
      ma += a[i]!;
      mb += b[i]!;
    }
    ma /= n;
    mb /= n;
    let dot = 0;
    let ea = 0;
    let eb = 0;
    for (let i = 0; i < n; i += 1) {
      const da = a[i]! - ma;
      const db = b[i]! - mb;
      dot += da * db;
      ea += da * da;
      eb += db * db;
    }
    const stdA = Math.sqrt(ea / Math.max(1, n));
    const stdB = Math.sqrt(eb / Math.max(1, n));
    const corr = stdA > 1e-4 && stdB > 1e-4 ? dot / Math.sqrt(ea * eb) : 0;
    return { corr, stdA, stdB };
  };

  let sumMismatch = 0;
  let weight = 0;
  const top = colStrip(bData, Math.max(0, gy0 - PERIODIC_STRIP_PAD_PX - 2), Math.max(0, gy0 - 2), false);
  const bot = colStrip(bData, Math.min(height, gy1 + 2), Math.min(height, gy1 + PERIODIC_STRIP_PAD_PX + 2), false);
  if (top && bot) {
    const st = stripCorr(top, bot);
    if (st.corr >= PERIODIC_MIN_CORRELATION && st.stdA >= PERIODIC_MIN_STD && st.stdB >= PERIODIC_MIN_STD) {
      const mid = colStrip(dData, gy0, gy1, true);
      if (mid) {
        const ref = top.map((v, i) => 0.5 * (v + bot[i]!));
        const sm = stripCorr(ref, mid);
        sumMismatch += st.corr * Math.max(0, 1 - Math.max(0, sm.corr));
        weight += st.corr;
      }
    }
  }

  const left = rowStrip(bData, Math.max(0, gx0 - PERIODIC_STRIP_PAD_PX - 2), Math.max(0, gx0 - 2), false);
  const right = rowStrip(bData, Math.min(width, gx1 + 2), Math.min(width, gx1 + PERIODIC_STRIP_PAD_PX + 2), false);
  if (left && right) {
    const st = stripCorr(left, right);
    if (st.corr >= PERIODIC_MIN_CORRELATION && st.stdA >= PERIODIC_MIN_STD && st.stdB >= PERIODIC_MIN_STD) {
      const mid = rowStrip(dData, gx0, gx1, true);
      if (mid) {
        const ref = left.map((v, i) => 0.5 * (v + right[i]!));
        const sm = stripCorr(ref, mid);
        sumMismatch += st.corr * Math.max(0, 1 - Math.max(0, sm.corr));
        weight += st.corr;
      }
    }
  }

  return weight > 0
    ? Object.freeze({ mismatch: sumMismatch / weight, supported: true })
    : Object.freeze({ mismatch: 0, supported: false });
}

/**
 * Detects an untouched or minimally-altered opaque plaque/badge whose coherent inward perimeter
 * step and core-vs-surround colour anomaly remain intact in `after` (catches near-no-op plaque
 * edits without false-firing on crossing scene edges whose perimeter steps cancel).
 */
export function measureCoherentPlaqueRetention(
  roiBefore: Raster,
  roiAfter: Raster,
  roiCore: Uint8Array,
  ringMeanRgb: readonly [number, number, number],
): CoherentPlaqueRetention | null {
  const { width, height, data: bData } = roiBefore;
  const aData = roiAfter.data;
  if (roiAfter.width !== width || roiAfter.height !== height || roiCore.length !== width * height) {
    return null;
  }

  let energy = 0;
  let agreement = 0;
  let pairs = 0;
  let signedR = 0;
  let signedG = 0;
  let signedB = 0;
  let totalContrast = 0;

  const testPair = (i: number, j: number): void => {
    if (Boolean(roiCore[i]) === Boolean(roiCore[j])) return;
    const p = i * 4;
    const q = j * 4;
    const dr = bData[p]! - bData[q]!;
    const dg = bData[p + 1]! - bData[q + 1]!;
    const db = bData[p + 2]! - bData[q + 2]!;
    if (Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)) < COHERENT_PLAQUE_EDGE_MIN) return;
    const ar = aData[p]! - aData[q]!;
    const ag = aData[p + 1]! - aData[q + 1]!;
    const ab = aData[p + 2]! - aData[q + 2]!;
    const strength = dr * dr + dg * dg + db * db;
    energy += strength;
    agreement += dr * ar + dg * ag + db * ab;
    const inward = roiCore[i] ? 1 : -1;
    signedR += inward * dr;
    signedG += inward * dg;
    signedB += inward * db;
    totalContrast += Math.sqrt(strength);
    pairs += 1;
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      if (x + 1 < width) testPair(idx, idx + 1);
      if (y + 1 < height) testPair(idx, idx + width);
    }
  }
  if (pairs < COHERENT_PLAQUE_MIN_PAIRS || energy <= 0 || totalContrast <= 0) return null;
  const coherence = Math.hypot(signedR, signedG, signedB) / totalContrast;
  if (coherence < COHERENT_PLAQUE_MIN_COHERENCE) return null;

  let bAnom = 0;
  let aAnom = 0;
  let coreN = 0;
  for (let i = 0; i < roiCore.length; i += 1) {
    if (roiCore[i]! < 128) continue;
    const o = i * 4;
    if (bData[o + 3] !== 255 || aData[o + 3] !== 255) continue;
    bAnom += (
      Math.abs(bData[o]! - ringMeanRgb[0])
      + Math.abs(bData[o + 1]! - ringMeanRgb[1])
      + Math.abs(bData[o + 2]! - ringMeanRgb[2])
    ) / 3;
    aAnom += (
      Math.abs(aData[o]! - ringMeanRgb[0])
      + Math.abs(aData[o + 1]! - ringMeanRgb[1])
      + Math.abs(aData[o + 2]! - ringMeanRgb[2])
    ) / 3;
    coreN += 1;
  }
  const anomalyRetainedFraction = coreN > 0 && bAnom > coreN * 14 ? aAnom / bAnom : 0;

  return Object.freeze({
    retainedContour: Math.max(0, agreement / energy),
    anomalyRetainedFraction,
  });
}

export function normalizeRemovalMatteForFlux(matte: ResolvedMatte): ResolvedMatte {
  if (!matte.admitsEdgeWrites) return matte;
  const { admitsEdgeWrites: _omit, ...rest } = matte;
  return rest;
}

/** Signals one local removal draft is judged on against another draft of the same zone. Lower is better. */
export interface RemovalDraftSignalVector {
  /** Weighted fraction of the original target's contrast against the surround that the draft keeps (0 = gone, 1 = untouched). */
  readonly residue: number;
  /** Bleed-safe normal step across the zone rim. */
  readonly seam: number;
  /** Tangential contour continuation error at strong exterior edges (0 when fewer than 8 edges reach the rim). */
  readonly contour: number;
  /** Periodic phase mismatch across the zone (0 when the surround is not periodic). */
  readonly phase: number;
  /** Mean distance of interior patches to the nearest clean-surround patch. */
  readonly texture: number;
  /** Interior smear / flatness against the surround's fine and mid detail. */
  readonly smear: number;
  /** Interior noise far above the surround's. */
  readonly explosion: number;
  /** Mean per-channel change outside the zone, inside the region of interest. */
  readonly outside: number;
  readonly penalty: number;
}

const RESIDUE_MIN_ANOMALY = 20;
const RESIDUE_DECISIVE = 0.25;
const RESIDUE_DECISIVE_GAP = 0.15;
const OUTSIDE_DECISIVE_GAP = 2;
const PENALTY_DECISIVE_ABS = 0.05;
const PENALTY_DECISIVE_REL = 0.12;
const SIGNAL_WORSE_REL = 0.25;
/** Absolute slack per signal before a challenger counts as worse on it (photo noise and rounding). */
const SIGNAL_WORSE_ABS = Object.freeze({
  residue: 0.1, seam: 4, contour: 4, phase: 0.1, texture: 2, smear: 0.15, explosion: 0.15, outside: 1,
} satisfies Record<Exclude<keyof RemovalDraftSignalVector, 'penalty'>, number>);

/**
 * Fraction of the target's contrast that survives in `draft`. A pixel counts when `before` differs from the
 * clean collar mean by at least max(20, 2.5 collar sigma); its weight is that difference.
 */
export function measureRemovalResidue(before: Raster, draft: Raster, matte: ResolvedMatte): number {
  const { width, data: bData } = before;
  const dData = draft.data;
  const { roi, alpha, band } = matte;
  let n = 0;
  const sum = [0, 0, 0];
  const sq = [0, 0, 0];
  for (let y = 0; y < roi.height; y += 1) {
    for (let x = 0; x < roi.width; x += 1) {
      const idx = y * roi.width + x;
      if (band[idx]! < 128 || alpha[idx]! > 0) continue;
      const o = ((roi.y + y) * width + roi.x + x) * 4;
      if (bData[o + 3] !== 255) continue;
      for (let c = 0; c < 3; c += 1) {
        sum[c] += bData[o + c]!;
        sq[c] += bData[o + c]! ** 2;
      }
      n += 1;
    }
  }
  if (n === 0) return 0;
  const mean = sum.map(v => v / n);
  const sigma = Math.sqrt(sq.reduce((acc, v, c) => acc + Math.max(0, v / n - mean[c]! ** 2), 0) / 3);
  const floor = Math.max(RESIDUE_MIN_ANOMALY, 2.5 * sigma);
  let kept = 0;
  let weight = 0;
  for (let y = 0; y < roi.height; y += 1) {
    for (let x = 0; x < roi.width; x += 1) {
      if (alpha[y * roi.width + x]! < 128) continue;
      const o = ((roi.y + y) * width + roi.x + x) * 4;
      if (bData[o + 3] !== 255) continue;
      let anomaly = 0;
      let change = 0;
      for (let c = 0; c < 3; c += 1) {
        anomaly += (bData[o + c]! - mean[c]!) ** 2;
        change += (dData[o + c]! - bData[o + c]!) ** 2;
      }
      anomaly = Math.sqrt(anomaly / 3);
      if (anomaly < floor) continue;
      kept += anomaly * Math.max(0, 1 - Math.sqrt(change / 3) / anomaly);
      weight += anomaly;
    }
  }
  return weight > 0 ? kept / weight : 0;
}

function measureOutsideChange(before: Raster, draft: Raster, matte: ResolvedMatte): number {
  const { width, data: bData } = before;
  const dData = draft.data;
  const { roi, alpha } = matte;
  let sum = 0;
  let n = 0;
  for (let y = 0; y < roi.height; y += 1) {
    for (let x = 0; x < roi.width; x += 1) {
      if (alpha[y * roi.width + x] !== 0) continue;
      const o = ((roi.y + y) * width + roi.x + x) * 4;
      sum += (Math.abs(dData[o]! - bData[o]!) + Math.abs(dData[o + 1]! - bData[o + 1]!) + Math.abs(dData[o + 2]! - bData[o + 2]!)) / 3;
      n += 1;
    }
  }
  return n > 0 ? sum / n : 0;
}

/** Measures every removal draft signal at $0. `model` comes from `buildRemovalSurroundModel(before, matte)`. */
export function measureRemovalDraftSignals(
  before: Raster,
  draft: Raster,
  matte: ResolvedMatte,
  model: RemovalSurroundModel,
  localNoiseSigma: number,
): RemovalDraftSignalVector {
  const interior = measureRemovalInteriorTexture(draft, matte, model);
  const boundary = measureRemovalBoundaryContinuity(before, draft, matte, localNoiseSigma);
  const phase = measureRemovalPeriodicPhase(before, draft, matte);
  const residue = measureRemovalResidue(before, draft, matte);
  const outside = measureOutsideChange(before, draft, matte);
  const contour = boundary.edgeTangCount >= 8 ? boundary.edgeTangErr : 0;
  const phaseMismatch = phase.supported ? phase.mismatch : 0;
  // Weights follow the generated-vs-local removal bundle in generatedDraftSelection.ts, plus residue and outside change.
  const penalty = Math.min(2, interior.patchManifoldMean / 7) * 0.36
    + Math.min(2, contour / 20) * 0.16
    + Math.min(2, boundary.bleedSafeSeam / 16) * 0.08
    + Math.min(1.5, phaseMismatch / 0.45) * 0.16
    + Math.min(2, interior.textureCollapse / 0.4) * 0.28
    + Math.min(2, interior.fineExplosion / 0.9) * 0.08
    + Math.min(2, residue / 0.15) * 0.14
    + Math.min(2, outside / 4) * 0.1;
  return Object.freeze({
    residue, seam: boundary.bleedSafeSeam, contour, phase: phaseMismatch,
    texture: interior.patchManifoldMean, smear: interior.textureCollapse, explosion: interior.fineExplosion,
    outside, penalty,
  });
}

export type RemovalDraftDecision = 'residue' | 'outside' | 'collapse' | 'penalty' | 'clean' | 'tie';

/**
 * Smear at which a draft has flattened a textured surround: 2.5 times the penalty's smear scale. `textureCollapse`
 * is measured against the surround's own detail, so a flat fill on a flat surround stays near 0.
 */
const SMEAR_COLLAPSED = 1;
/** Penalty under which a draft reads as clean on every signal (residue, seam, texture, smear, outside). */
const CLEAN_PENALTY = 0.3;
const CLEAN_RESIDUE = 0.1;

/**
 * Deterministic order of two removal drafts. Rules, first match wins:
 * 1. residue, outside: a challenger that keeps at least 25% of the target's contrast where the incumbent keeps at most half
 *    as much and 15 points less, or that changes pixels outside the zone by 2 levels more (mean), loses;
 * 2. collapse: a draft that flattened a textured surround (smear at least 1) loses to one with at most half its
 *    smear, a closer patch match to the surround, a lower penalty, and less than 25% of the target's contrast left;
 * 3. penalty: the draft whose weighted penalty is lower by max(0.05, 12% of the larger) wins, provided it is not
 *    worse than the other on any single signal by more than max(that signal's slack, 25% of the larger value);
 * 4. clean: both drafts score under 0.3 penalty and 0.1 residue, so either can be kept; `incumbent` stays;
 * 5. residue, outside in the challenger's favour: `incumbent` stays, and the rule is named so no ranker is asked;
 * 6. tie: otherwise neither draft is decisively better (mixed or close signals); callers may ask a ranker or keep
 *    `incumbent`, and `challengerWins` is false.
 *
 * Residue and outside change may keep a challenger out but never bring one in. Residue is measured against the
 * surround's average colour, so a flat fill of that colour scores 0 by construction while a correctly rebuilt seam,
 * shadow or edge under a dark mark counts as mark left behind; outside change charges a draft for the rim it mends.
 * On 499 saved drafts scored against the clean photo, swaps by residue were 9 better and 38 worse, by outside 5 and 13
 * (docs/adr/draft-mb-er-engine-pick.md). Both still weigh in through the penalty.
 */
export function compareRemovalDrafts(
  incumbent: RemovalDraftSignalVector,
  challenger: RemovalDraftSignalVector,
): Readonly<{ challengerWins: boolean; decidedBy: RemovalDraftDecision }> {
  const residueLoser = (a: RemovalDraftSignalVector, b: RemovalDraftSignalVector) =>
    a.residue >= RESIDUE_DECISIVE && b.residue <= a.residue / 2 && a.residue - b.residue >= RESIDUE_DECISIVE_GAP;
  const outsideLoser = (a: RemovalDraftSignalVector, b: RemovalDraftSignalVector) => a.outside - b.outside >= OUTSIDE_DECISIVE_GAP;
  if (residueLoser(challenger, incumbent)) return { challengerWins: false, decidedBy: 'residue' };
  if (outsideLoser(challenger, incumbent)) return { challengerWins: false, decidedBy: 'outside' };
  const collapseLoser = (a: RemovalDraftSignalVector, b: RemovalDraftSignalVector) =>
    a.smear >= SMEAR_COLLAPSED && b.smear <= a.smear / 2 && b.texture < a.texture && b.residue < RESIDUE_DECISIVE
    && b.penalty < a.penalty;
  if (collapseLoser(incumbent, challenger)) return { challengerWins: true, decidedBy: 'collapse' };
  if (collapseLoser(challenger, incumbent)) return { challengerWins: false, decidedBy: 'collapse' };
  const margin = Math.max(PENALTY_DECISIVE_ABS, PENALTY_DECISIVE_REL * Math.max(incumbent.penalty, challenger.penalty));
  const worseSomewhere = (a: RemovalDraftSignalVector, b: RemovalDraftSignalVector) =>
    (Object.keys(SIGNAL_WORSE_ABS) as (keyof typeof SIGNAL_WORSE_ABS)[]).some(key =>
      a[key] - b[key] > Math.max(SIGNAL_WORSE_ABS[key], SIGNAL_WORSE_REL * Math.max(a[key], b[key])));
  if (incumbent.penalty - challenger.penalty >= margin && !worseSomewhere(challenger, incumbent)) {
    return { challengerWins: true, decidedBy: 'penalty' };
  }
  if (challenger.penalty - incumbent.penalty >= margin && !worseSomewhere(incumbent, challenger)) {
    return { challengerWins: false, decidedBy: 'penalty' };
  }
  const clean = (a: RemovalDraftSignalVector) => a.penalty < CLEAN_PENALTY && a.residue < CLEAN_RESIDUE;
  if (clean(incumbent) && clean(challenger)) return { challengerWins: false, decidedBy: 'clean' };
  if (residueLoser(incumbent, challenger)) return { challengerWins: false, decidedBy: 'residue' };
  if (outsideLoser(incumbent, challenger)) return { challengerWins: false, decidedBy: 'outside' };
  return { challengerWins: false, decidedBy: 'tie' };
}
