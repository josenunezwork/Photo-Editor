/**
 * Adversarial self-attack for Edit ▸ Hide Private Details….
 *
 * After covering what Pass 1 found, re-runs the detector on targeted ROIs of the COVERED picture:
 * enlarged 2×, rotated ±15°, with raised contrast. Anything found again was missed: cover it and look
 * again (up to 4 passes, stopping immediately when a pass finds nothing new).
 */

import type { HidePrivateContours, HidePrivateMask, HidePrivateRect } from './hidePrivateTypes';

export interface AttackStrip {
  readonly cx: number;
  readonly cy: number;
  readonly slope: number;
  readonly u0: number;
  readonly u1: number;
  readonly v0: number;
  readonly v1: number;
}

export interface AttackDetection {
  readonly kind: 'plate' | 'text';
  readonly rect: HidePrivateRect;
  readonly score: number;
  readonly slope: number;
  readonly xMean: number;
  readonly yMean: number;
  readonly meanH: number;
  readonly strip: AttackStrip;
}

const DEFAULT_MAX_ATTACK_PASSES = 4;
const ATTACK_ANGLES_DEG = [-15, 15] as const;
const ATTACK_CONTRAST = 1.35;
const MAX_WARP_EDGE = 960;
const MAX_ROIS = 3;

interface RoiBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  maxSeedH: number;
  readonly seedOnly: boolean;
}

export function stripCorners(s: AttackStrip): readonly { readonly x: number; readonly y: number }[] {
  const cosT = 1 / Math.hypot(1, s.slope);
  const sinT = s.slope * cosT;
  return [
    { x: s.cx + s.u0 * cosT - s.v0 * sinT, y: s.cy + s.u0 * sinT + s.v0 * cosT },
    { x: s.cx + s.u1 * cosT - s.v0 * sinT, y: s.cy + s.u1 * sinT + s.v0 * cosT },
    { x: s.cx + s.u1 * cosT - s.v1 * sinT, y: s.cy + s.u1 * sinT + s.v1 * cosT },
    { x: s.cx + s.u0 * cosT - s.v1 * sinT, y: s.cy + s.u0 * sinT + s.v1 * cosT },
  ];
}

export function projectPointsToStrip(pts: readonly { readonly x: number; readonly y: number }[], cx: number, cy: number, slope: number): AttackStrip {
  const cosT = 1 / Math.hypot(1, slope);
  const sinT = slope * cosT;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of pts) {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const u = dx * cosT + dy * sinT;
    const v = -dx * sinT + dy * cosT;
    if (u < u0) u0 = u;
    if (u > u1) u1 = u;
    if (v < v0) v0 = v;
    if (v > v1) v1 = v;
  }
  return { cx, cy, slope, u0, u1, v0, v1 };
}

export function pointInStrip(x: number, y: number, s: AttackStrip): boolean {
  const cosT = 1 / Math.hypot(1, s.slope);
  const sinT = s.slope * cosT;
  const dx = x - s.cx;
  const dy = y - s.cy;
  const u = dx * cosT + dy * sinT;
  const v = -dx * sinT + dy * cosT;
  return u >= s.u0 && u <= s.u1 && v >= s.v0 && v <= s.v1;
}

export const scaleStrip = (s: AttackStrip, sx: number, sy: number): AttackStrip => projectPointsToStrip(
  stripCorners(s).map((p) => ({ x: p.x * sx, y: p.y * sy })),
  s.cx * sx,
  s.cy * sy,
  s.slope * (sy / Math.max(1e-6, sx)),
);

export const unionStrips = (a: AttackStrip, b: AttackStrip): AttackStrip => projectPointsToStrip(
  [...stripCorners(a), ...stripCorners(b)],
  (a.cx + b.cx) * 0.5,
  (a.cy + b.cy) * 0.5,
  (a.slope + b.slope) * 0.5,
);

/** Rasterizes a compact rotated-strip mask + exact 4-corner SVG polygon when tilted > ~6 deg. */
export function buildOrientedCover(
  strip: AttackStrip,
  docWidth: number,
  docHeight: number,
): { readonly rect: HidePrivateRect; readonly mask: HidePrivateMask; readonly contours: HidePrivateContours } {
  const corners = stripCorners(strip).map((p) => ({ x: Math.max(0, Math.min(docWidth, p.x)), y: Math.max(0, Math.min(docHeight, p.y)) }));
  const x0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x))));
  const y0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.y))));
  const x1 = Math.min(docWidth, Math.ceil(Math.max(...corners.map((p) => p.x))));
  const y1 = Math.min(docHeight, Math.ceil(Math.max(...corners.map((p) => p.y))));
  const rect: HidePrivateRect = { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  const scale = Math.min(1, 128 / Math.max(rect.w, rect.h));
  const mw = Math.max(4, Math.round(rect.w * scale));
  const mh = Math.max(4, Math.round(rect.h * scale));
  const alpha = new Uint8Array(mw * mh);
  const cosT = 1 / Math.hypot(1, strip.slope);
  const sinT = strip.slope * cosT;
  const padU = Math.max(0.5, (rect.w / mw) * 0.5);
  const padV = Math.max(0.5, (rect.h / mh) * 0.5);
  const uMin = strip.u0 - padU, uMax = strip.u1 + padU, vMin = strip.v0 - padV, vMax = strip.v1 + padV;
  for (let my = 0; my < mh; my += 1) {
    const dy = rect.y + ((my + 0.5) / mh) * rect.h - strip.cy;
    const row = my * mw;
    for (let mx = 0; mx < mw; mx += 1) {
      const dx = rect.x + ((mx + 0.5) / mw) * rect.w - strip.cx;
      const u = dx * cosT + dy * sinT;
      const v = -dx * sinT + dy * cosT;
      if (u >= uMin && u <= uMax && v >= vMin && v <= vMax) alpha[row + mx] = 255;
    }
  }
  return { rect, mask: { width: mw, height: mh, alpha }, contours: [corners] };
}

function buildAttackRois(
  initial: readonly AttackDetection[],
  extraSeeds: readonly HidePrivateRect[],
  width: number,
  height: number,
): RoiBox[] {
  if (initial.length === 0 && extraSeeds.length === 0) return [];
  const boxes: RoiBox[] = [
    ...initial.map((d) => {
      const h = Math.max(10, d.meanH);
      const pad = Math.min(240, Math.max(48, Math.round(h * 6.5)));
      return {
        x0: Math.max(0, Math.floor(d.rect.x - pad)),
        y0: Math.max(0, Math.floor(d.rect.y - pad)),
        x1: Math.min(width, Math.ceil(d.rect.x + d.rect.w + pad)),
        y1: Math.min(height, Math.ceil(d.rect.y + d.rect.h + pad)),
        maxSeedH: h,
        seedOnly: false,
      };
    }),
    ...extraSeeds.slice(0, 2).map((r) => {
      const pad = Math.min(160, Math.max(40, Math.round(Math.max(r.w, r.h) * 0.8)));
      return {
        x0: Math.max(0, Math.floor(r.x - pad)),
        y0: Math.max(0, Math.floor(r.y - pad)),
        x1: Math.min(width, Math.ceil(r.x + r.w + pad)),
        y1: Math.min(height, Math.ceil(r.y + r.h + pad)),
        maxSeedH: Math.max(14, r.h * 0.65),
        seedOnly: true,
      };
    }),
  ];

  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < boxes.length; i += 1) {
      const a = boxes[i]!;
      for (let j = i + 1; j < boxes.length; j += 1) {
        const b = boxes[j]!;
        if (a.x0 - 24 <= b.x1 && a.x1 + 24 >= b.x0 && a.y0 - 24 <= b.y1 && a.y1 + 24 >= b.y0) {
          a.x0 = Math.min(a.x0, b.x0);
          a.y0 = Math.min(a.y0, b.y0);
          a.x1 = Math.max(a.x1, b.x1);
          a.y1 = Math.max(a.y1, b.y1);
          a.maxSeedH = Math.max(a.maxSeedH, b.maxSeedH);
          boxes.splice(j, 1);
          merged = true;
          break;
        }
      }
      if (merged) break;
    }
  }
  return boxes.slice(0, MAX_ROIS);
}

/**
 * Covers all already-found strips inside an ROI with each strip's local perimeter median color (flat cover matching
 * the surrounding card/paper/screen) so covered text is 100% gone without creating noisy block edges that blind
 * neighboring missed lines (e.g. `04/30` between two bank-card lines).
 */
function buildCoveredRoi(
  srcRgba: Uint8Array,
  srcW: number,
  roi: RoiBox,
  covered: readonly AttackDetection[],
): { readonly rgba: Uint8Array; readonly width: number; readonly height: number; readonly mask: Uint8Array } {
  const rw = roi.x1 - roi.x0;
  const rh = roi.y1 - roi.y0;
  const sub = new Uint8Array(rw * rh * 4);
  for (let y = 0; y < rh; y += 1) {
    const srcOff = ((roi.y0 + y) * srcW + roi.x0) * 4;
    sub.set(srcRgba.subarray(srcOff, srcOff + rw * 4), y * rw * 4);
  }

  const mask = new Uint8Array(rw * rh);
  for (let i = 0; i < covered.length; i += 1) {
    const det = covered[i]!;
    if (det.rect.x + det.rect.w <= roi.x0 || det.rect.x >= roi.x1 || det.rect.y + det.rect.h <= roi.y0 || det.rect.y >= roi.y1) {
      continue;
    }
    const localStrip: AttackStrip = { ...det.strip, cx: det.strip.cx - roi.x0, cy: det.strip.cy - roi.y0 };
    const cosT = 1 / Math.hypot(1, localStrip.slope);
    const sinT = localStrip.slope * cosT;
    const lx0 = Math.max(0, Math.floor(det.rect.x - roi.x0));
    const ly0 = Math.max(0, Math.floor(det.rect.y - roi.y0));
    const lx1 = Math.min(rw, Math.ceil(det.rect.x + det.rect.w - roi.x0));
    const ly1 = Math.min(rh, Math.ceil(det.rect.y + det.rect.h - roi.y0));

    const rVals: number[] = [];
    const gVals: number[] = [];
    const bVals: number[] = [];
    const ring = 3;
    for (let u = localStrip.u0; u <= localStrip.u1; u += 4) {
      for (const v of [localStrip.v0 - ring, localStrip.v1 + ring]) {
        const px = Math.round(localStrip.cx + u * cosT - v * sinT);
        const py = Math.round(localStrip.cy + u * sinT + v * cosT);
        if (px < 0 || py < 0 || px >= rw || py >= rh || mask[py * rw + px]) continue;
        const off = (py * rw + px) * 4;
        rVals.push(sub[off]!);
        gVals.push(sub[off + 1]!);
        bVals.push(sub[off + 2]!);
      }
    }
    const median = (vals: number[]) => (vals.length === 0 ? 128 : (vals.sort((a, b) => a - b), vals[vals.length >> 1]!));
    const fillR = median(rVals), fillG = median(gVals), fillB = median(bVals);

    for (let y = ly0; y < ly1; y += 1) {
      const dy = y + 0.5 - localStrip.cy;
      const row = y * rw;
      for (let x = lx0; x < lx1; x += 1) {
        const dx = x + 0.5 - localStrip.cx;
        const u = dx * cosT + dy * sinT;
        const v = -dx * sinT + dy * cosT;
        if (u >= localStrip.u0 && u <= localStrip.u1 && v >= localStrip.v0 && v <= localStrip.v1) {
          mask[row + x] = 1;
          const off = (row + x) * 4;
          sub[off] = fillR;
          sub[off + 1] = fillG;
          sub[off + 2] = fillB;
          sub[off + 3] = 255;
        }
      }
    }
  }

  return { rgba: sub, width: rw, height: rh, mask };
}

/** Enlarges by `zoom`, rotates by `angleDeg`, and raises contrast around ROI mean; out-of-bounds pixels fill with ROI mean. */
function warpAttackCrop(
  roiRgba: Uint8Array,
  rw: number,
  rh: number,
  angleDeg: number,
  zoom: number,
  contrast: number,
): {
  readonly rgba: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly cxIn: number;
  readonly cyIn: number;
  readonly cxOut: number;
  readonly cyOut: number;
  readonly cosA: number;
  readonly sinA: number;
  readonly zoom: number;
} {
  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const absC = Math.abs(cosA);
  const absS = Math.abs(sinA);
  const rawW = (rw * absC + rh * absS) * zoom;
  const rawH = (rw * absS + rh * absC) * zoom;
  const effZoom = zoom * Math.min(1, MAX_WARP_EDGE / Math.max(1, rawW, rawH));
  const outW = Math.max(32, Math.round((rw * absC + rh * absS) * effZoom));
  const outH = Math.max(32, Math.round((rw * absS + rh * absC) * effZoom));

  let sumR = 0, sumG = 0, sumB = 0, cnt = 0;
  const step = Math.max(1, Math.floor((rw * rh) / 4096));
  for (let i = 0; i < rw * rh; i += step) {
    sumR += roiRgba[i * 4]!;
    sumG += roiRgba[i * 4 + 1]!;
    sumB += roiRgba[i * 4 + 2]!;
    cnt += 1;
  }
  const mR = cnt > 0 ? sumR / cnt : 128;
  const mG = cnt > 0 ? sumG / cnt : 128;
  const mB = cnt > 0 ? sumB / cnt : 128;
  const fR = Math.round(mR), fG = Math.round(mG), fB = Math.round(mB);

  const out = new Uint8Array(outW * outH * 4);
  const cxIn = rw * 0.5, cyIn = rh * 0.5, cxOut = outW * 0.5, cyOut = outH * 0.5;
  const invZoom = 1 / effZoom;
  const boost = (v: number, m: number) => {
    const b = Math.round((v - m) * contrast + m);
    return b < 0 ? 0 : b > 255 ? 255 : b;
  };

  for (let y = 0; y < outH; y += 1) {
    const dy = (y + 0.5 - cyOut) * invZoom;
    const dstRow = y * outW * 4;
    for (let x = 0; x < outW; x += 1) {
      const dx = (x + 0.5 - cxOut) * invZoom;
      const sx = dx * cosA + dy * sinA + cxIn - 0.5;
      const sy = -dx * sinA + dy * cosA + cyIn - 0.5;
      const dst = dstRow + x * 4;
      if (sx < 0 || sy < 0 || sx >= rw - 1 || sy >= rh - 1) {
        out[dst] = fR;
        out[dst + 1] = fG;
        out[dst + 2] = fB;
        out[dst + 3] = 255;
        continue;
      }
      const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0;
      const fx1 = 1 - fx, fy1 = 1 - fy;
      const i00 = (y0 * rw + x0) * 4, i10 = i00 + 4, i01 = i00 + rw * 4, i11 = i01 + 4;
      const w00 = fx1 * fy1, w10 = fx * fy1, w01 = fx1 * fy, w11 = fx * fy;
      out[dst] = boost(roiRgba[i00]! * w00 + roiRgba[i10]! * w10 + roiRgba[i01]! * w01 + roiRgba[i11]! * w11, mR);
      out[dst + 1] = boost(roiRgba[i00 + 1]! * w00 + roiRgba[i10 + 1]! * w10 + roiRgba[i01 + 1]! * w01 + roiRgba[i11 + 1]! * w11, mG);
      out[dst + 2] = boost(roiRgba[i00 + 2]! * w00 + roiRgba[i10 + 2]! * w10 + roiRgba[i01 + 2]! * w01 + roiRgba[i11 + 2]! * w11, mB);
      out[dst + 3] = 255;
    }
  }
  return { rgba: out, width: outW, height: outH, cxIn, cyIn, cxOut, cyOut, cosA, sinA, zoom: effZoom };
}

/** Maps a detection from warped-crop coordinates back into full preview coordinates and validates bounds/novelty. */
function unmapAndFilterDetection(
  det: AttackDetection,
  warp: ReturnType<typeof warpAttackCrop>,
  roi: RoiBox,
  coveredMask: Uint8Array,
  rw: number,
  rh: number,
  previewW: number,
  previewH: number,
  faceRectsPrev: readonly HidePrivateRect[],
  allCovered: readonly AttackDetection[],
): AttackDetection | null {
  const invZ = 1 / warp.zoom;
  const toRoi = (px: number, py: number) => {
    const dx = (px - warp.cxOut) * invZ;
    const dy = (py - warp.cyOut) * invZ;
    return { x: dx * warp.cosA + dy * warp.sinA + warp.cxIn, y: -dx * warp.sinA + dy * warp.cosA + warp.cyIn };
  };

  const cornersRoi = stripCorners(det.strip).map((p) => toRoi(p.x, p.y));
  for (const p of cornersRoi) {
    if (p.x < 3 || p.y < 3 || p.x > rw - 4 || p.y > rh - 4) return null;
  }

  const centerRoi = toRoi(det.strip.cx, det.strip.cy);
  const axisCosW = 1 / Math.hypot(1, det.slope);
  const axisSinW = det.slope * axisCosW;
  const dirX = axisCosW * warp.cosA + axisSinW * warp.sinA;
  const dirY = -axisCosW * warp.sinA + axisSinW * warp.cosA;
  if (Math.abs(dirX) < 0.35) return null;
  const unmappedSlope = dirY / dirX;
  const cosU = 1 / Math.hypot(1, unmappedSlope);
  const sinU = unmappedSlope * cosU;

  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of cornersRoi) {
    const dx = p.x - centerRoi.x, dy = p.y - centerRoi.y;
    const u = dx * cosU + dy * sinU;
    const v = -dx * sinU + dy * cosU;
    if (u < u0) u0 = u;
    if (u > u1) u1 = u;
    if (v < v0) v0 = v;
    if (v > v1) v1 = v;
  }

  let totalSamples = 0, uncoveredSamples = 0;
  const stepU = Math.max(2, (u1 - u0) / 24);
  const stepV = Math.max(2, (v1 - v0) / 8);
  for (let v = v0 + stepV * 0.5; v < v1; v += stepV) {
    for (let u = u0 + stepU * 0.5; u < u1; u += stepU) {
      const rx = Math.round(centerRoi.x + u * cosU - v * sinU);
      const ry = Math.round(centerRoi.y + u * sinU + v * cosU);
      if (rx < 0 || ry < 0 || rx >= rw || ry >= rh) continue;
      totalSamples += 1;
      if (!coveredMask[ry * rw + rx]) uncoveredSamples += 1;
    }
  }
  if (totalSamples < 4 || uncoveredSamples < 2 || uncoveredSamples / totalSamples < 0.18) return null;

  const prevCx = roi.x0 + centerRoi.x;
  const prevCy = roi.y0 + centerRoi.y;
  if (faceRectsPrev.some((f) => prevCx >= f.x && prevCx <= f.x + f.w && prevCy >= f.y && prevCy <= f.y + f.h)) {
    return null;
  }

  const prevCorners = cornersRoi.map((p) => ({
    x: Math.max(0, Math.min(previewW, roi.x0 + p.x)),
    y: Math.max(0, Math.min(previewH, roi.y0 + p.y)),
  }));
  const x0 = Math.floor(Math.min(...prevCorners.map((p) => p.x)));
  const y0 = Math.floor(Math.min(...prevCorners.map((p) => p.y)));
  const x1 = Math.ceil(Math.max(...prevCorners.map((p) => p.x)));
  const y1 = Math.ceil(Math.max(...prevCorners.map((p) => p.y)));

  // Check whether this uncovered fragment is a collinear tail directly continuing an already-covered text line.
  const estMeanH = Math.max(4, (v1 - v0) * 0.65);
  let tailBoostScore = 0;
  if (det.kind === 'text') {
    for (const prev of allCovered) {
      if (prev.kind !== 'text') continue;
      if (Math.abs(unmappedSlope - prev.slope) > 0.22) continue;
      const maxH = Math.max(estMeanH, prev.meanH);
      if (maxH / Math.max(1, Math.min(estMeanH, prev.meanH)) > 1.75) continue;
      const pCos = 1 / Math.hypot(1, prev.slope);
      const pSin = prev.slope * pCos;
      const dx = prevCx - prev.strip.cx;
      const dy = prevCy - prev.strip.cy;
      const perp = Math.abs(-dx * pSin + dy * pCos);
      if (perp > maxH * 0.72) continue;
      const along = dx * pCos + dy * pSin;
      const halfU = (u1 - u0) * 0.5;
      const gap = Math.max(prev.strip.u0 - (along + halfU), (along - halfU) - prev.strip.u1);
      if (gap <= maxH * 2.8) {
        tailBoostScore = Math.max(tailBoostScore, prev.score - 0.15);
      }
    }
  }

  const baseAdj = det.score - 0.04;
  const minAccept = det.kind === 'plate' ? 1.0 : tailBoostScore > 0 ? 1.12 : 1.35;
  if (baseAdj < minAccept) return null;
  const adjScore = tailBoostScore > 0 ? Math.max(baseAdj, tailBoostScore) : baseAdj;

  return {
    kind: det.kind,
    rect: { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) },
    score: adjScore,
    slope: unmappedSlope,
    xMean: prevCx,
    yMean: prevCy,
    meanH: estMeanH,
    strip: { cx: prevCx, cy: prevCy, slope: unmappedSlope, u0, u1, v0, v1 },
  };
}

/**
 * Runs up to `maxPasses` (default 4) self-attack passes on the covered preview around active writing/plate/card ROIs:
 * enlarged up to 2×, rotated ±15°, with raised contrast. Stops immediately when a pass finds nothing new.
 */
export function attackCoveredTextAndPlates(params: {
  readonly rgba: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly initial: readonly AttackDetection[];
  readonly extraRoiSeeds: readonly HidePrivateRect[];
  readonly faceRectsPrev: readonly HidePrivateRect[];
  readonly maxPasses?: number;
  readonly detectCrop: (rgba: Uint8Array, w: number, h: number, zoomed: boolean) => readonly AttackDetection[];
}): AttackDetection[] {
  const { rgba, width, height, initial, extraRoiSeeds, faceRectsPrev, detectCrop } = params;
  const maxPasses = params.maxPasses ?? DEFAULT_MAX_ATTACK_PASSES;
  if (maxPasses <= 0) return [];
  const rois = buildAttackRois(initial, extraRoiSeeds, width, height);
  if (rois.length === 0) return [];

  const allCovered: AttackDetection[] = [...initial];
  const added: AttackDetection[] = [];
  let activeRois = rois.map((_, idx) => idx);

  for (let pass = 0; pass < maxPasses && activeRois.length > 0; pass += 1) {
    const nextActive: number[] = [];
    for (const roiIdx of activeRois) {
      const roi = rois[roiIdx]!;
      const { rgba: covRgba, width: rw, height: rh, mask: covMask } = buildCoveredRoi(rgba, width, roi, allCovered);
      if (rw < 32 || rh < 32) continue;

      let roiFoundNew = false;
      const roiZoom = roi.maxSeedH >= 20 ? 1 : roi.seedOnly ? 1.4 : 2;
      for (const deg of ATTACK_ANGLES_DEG) {
        const warp = warpAttackCrop(covRgba, rw, rh, deg, roiZoom, ATTACK_CONTRAST);
        const hits = detectCrop(warp.rgba, warp.width, warp.height, warp.zoom > 1.25);
        for (const hit of hits) {
          const mapped = unmapAndFilterDetection(hit, warp, roi, covMask, rw, rh, width, height, faceRectsPrev, allCovered);
          if (!mapped) continue;
          allCovered.push(mapped);
          added.push(mapped);
          roiFoundNew = true;
          const cosT = 1 / Math.hypot(1, mapped.strip.slope);
          const sinT = mapped.strip.slope * cosT;
          const lcx = mapped.strip.cx - roi.x0, lcy = mapped.strip.cy - roi.y0;
          const lx0 = Math.max(0, Math.floor(mapped.rect.x - roi.x0));
          const ly0 = Math.max(0, Math.floor(mapped.rect.y - roi.y0));
          const lx1 = Math.min(rw, Math.ceil(mapped.rect.x + mapped.rect.w - roi.x0));
          const ly1 = Math.min(rh, Math.ceil(mapped.rect.y + mapped.rect.h - roi.y0));
          for (let y = ly0; y < ly1; y += 1) {
            const dy = y + 0.5 - lcy;
            const row = y * rw;
            for (let x = lx0; x < lx1; x += 1) {
              const dx = x + 0.5 - lcx;
              const u = dx * cosT + dy * sinT;
              const v = -dx * sinT + dy * cosT;
              if (u >= mapped.strip.u0 && u <= mapped.strip.u1 && v >= mapped.strip.v0 && v <= mapped.strip.v1) {
                covMask[row + x] = 1;
              }
            }
          }
        }
      }
      if (roiFoundNew) nextActive.push(roiIdx);
    }
    if (nextActive.length === 0) break;
    activeRois = nextActive;
  }

  return added;
}
