/**
 * Finds long thin cables, power lines, cords and hanging strings on a photo,
 * while rejecting window frames, tile joints, horizons, table edges, contact shadows,
 * branches, letters, hair, fur, wood grain, seams and object parts (like a lamp's pole).
 *
 * Pipeline:
 * 1. Multi-scale perceptual ridge field on a downsampled copy (`ridgeField.ts`).
 * 2. Directional hysteresis ridge tracing into smooth unbranched polylines.
 * 3. Fast bounding-box-pruned gap bridging across crossing occlusions (poles, branches, peaks).
 * 4. Fast full-resolution following and exact FWHM width measurement.
 * 5. Principled non-cable rejection:
 *    - Wide-band surface equality & ambient-occlusion shoulder check (kills contact shadows,
 *      bevels, creases, midsole grooves, object rims, table/rug/window edges, horizons)
 *    - Relative contrast & symmetric sharp edge profile (kills faint cracks, seams, creases)
 *    - Orientation-matched parallel clutter & prominence (kills wood grain, hair, fur, ribs,
 *      while sparing cables crossing perpendicular wood grain or siding)
 *    - Endpoint object-attachment & hinged-elbow check (kills lamp poles, handles, mullions)
 *    - Whole-scene "one of many alike" & radiating-cluster check (kills planks, railings, spokes, grids)
 */
import { calmLine, evenPoints, snapToLine } from '@/lib/hand/snapPath';
import { buildWorkImage, computeRidgeField, type RidgeField, type WorkImage } from './ridgeField';
import type { CableFind, CableImage, CablePoint, CableSearch } from './types';

export const MAX_CABLES = 64;
const MIN_WIDTH_PX = 1.4;
const MAX_WIDTH_PX = 24.5;
const MIN_LENGTH_FRAC = 0.05;
const MIN_ASPECT_RATIO = 8;

const ramp = (x: number, lo: number, hi: number): number => (x <= lo ? 0 : x >= hi ? 1 : (x - lo) / (hi - lo));
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

interface RawSegment {
  points: CablePoint[];
  /** Working-coordinate arc-length intervals `[from, to]` synthesized by `bridgeSegments` across occluders. */
  gaps: [number, number][];
  sign: number;
  halfWidth: number;
  meanResp: number;
  meanL: number;
  meanA: number;
  meanB: number;
}

function polylineLength(pts: readonly CablePoint[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i += 1) {
    len += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
  }
  return len;
}

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = Float32Array.from(values).sort();
  return sorted[sorted.length >> 1]!;
}

/** Traces smooth unbranched ridge polylines from NMS crests in working coordinates. */
function traceSegments(field: RidgeField): RawSegment[] {
  const { work, nms, nx: nxArr, ny: nyArr, halfWidth, sign: signArr } = field;
  const { w, h, shrink, l, a, b } = work;
  const seedThresh = shrink >= 4 ? 9.5 : shrink >= 3 ? 11.5 : 15.0;
  const followThresh = shrink >= 4 ? 5.2 : shrink >= 3 ? 6.5 : 8.5;

  const seeds: number[] = [];
  for (let p = 0; p < nms.length; p += 1) {
    if (nms[p]! >= seedThresh) seeds.push(p);
  }
  seeds.sort((p1, p2) => nms[p2]! - nms[p1]!);

  const visited = new Uint8Array(w * h);
  const markVisited = (cx: number, cy: number, rad: number) => {
    const r = Math.max(1, Math.min(6, Math.round(rad)));
    const x0 = Math.max(0, Math.round(cx) - r), x1 = Math.min(w - 1, Math.round(cx) + r);
    const y0 = Math.max(0, Math.round(cy) - r), y1 = Math.min(h - 1, Math.round(cy) + r);
    for (let y = y0; y <= y1; y += 1) {
      const row = y * w;
      for (let x = x0; x <= x1; x += 1) visited[row + x] = 1;
    }
  };

  const segments: RawSegment[] = [];
  const minWorkLen = Math.max(10, Math.round(Math.max(w, h) * 0.016));

  for (const seed of seeds) {
    if (visited[seed]) continue;
    const sx = seed % w, sy = (seed - sx) / w;
    const baseSign = signArr[seed]!;
    const initNx = nxArr[seed]!, initNy = nyArr[seed]!;
    const initTx = -initNy, initTy = initNx;

    const walk = (startTx: number, startTy: number): CablePoint[] => {
      const pts: CablePoint[] = [];
      let cx = sx, cy = sy;
      let tx = startTx, ty = startTy;
      let curHw = halfWidth[seed]!;
      let gapSteps = 0;

      for (let iter = 0; iter < 3500; iter += 1) {
        const stepDist = Math.max(1.5, Math.min(3.0, curHw * 0.9 + 1.0));
        const predX = cx + tx * stepDist;
        const predY = cy + ty * stepDist;
        const px = Math.round(predX), py = Math.round(predY);
        if (px < 2 || py < 2 || px >= w - 2 || py >= h - 2) break;

        const sr = Math.max(2, Math.min(4, Math.ceil(curHw * 0.8 + 1)));
        let bestScore = 0;
        let bestP = -1;
        let bestTdx = tx, bestTdy = ty;

        for (let dy = -sr; dy <= sr; dy += 1) {
          const yy = py + dy;
          if (yy < 2 || yy >= h - 2) continue;
          const row = yy * w;
          for (let dx = -sr; dx <= sr; dx += 1) {
            const xx = px + dx;
            if (xx < 2 || xx >= w - 2) continue;
            const q = row + xx;
            if (visited[q]) continue;
            const v = nms[q]!;
            if (v < followThresh) continue;
            const mx = xx - cx, my = yy - cy;
            const fwd = mx * tx + my * ty;
            if (fwd < 0.8) continue;
            const lat = Math.abs(mx * -ty + my * tx);
            if (lat > Math.max(2.0, curHw * 0.9 + 1.0)) continue;
            const qSign = signArr[q]!;
            if (baseSign !== 2 && qSign !== 2 && qSign !== baseSign) continue;
            const qHw = halfWidth[q]!;
            if (qHw > curHw * 2.1 + 1.2 || curHw > qHw * 2.1 + 1.2) continue;
            let qtx = -nyArr[q]!, qty = nxArr[q]!;
            let align = qtx * tx + qty * ty;
            if (align < 0) { qtx = -qtx; qty = -qty; align = -align; }
            if (align < 0.80) continue;

            const score = v * align / (1 + 0.35 * lat + 0.1 * Math.abs(fwd - stepDist));
            if (score > bestScore) {
              bestScore = score;
              bestP = q;
              bestTdx = qtx;
              bestTdy = qty;
            }
          }
        }

        if (bestP >= 0) {
          const bx = bestP % w, by = (bestP - bx) / w;
          const moveLen = Math.hypot(bx - cx, by - cy) || 1;
          const stepTx = (bx - cx) / moveLen, stepTy = (by - cy) / moveLen;
          const ntx = tx * 0.45 + bestTdx * 0.35 + stepTx * 0.20;
          const nty = ty * 0.45 + bestTdy * 0.35 + stepTy * 0.20;
          const tLen = Math.hypot(ntx, nty) || 1;
          tx = ntx / tLen; ty = nty / tLen;
          curHw = curHw * 0.75 + halfWidth[bestP]! * 0.25;
          cx = bx; cy = by;
          gapSteps = 0;
          pts.push({ x: cx, y: cy });
          markVisited(cx, cy, Math.max(1.5, curHw * 1.15));
        } else {
          gapSteps += 1;
          if (gapSteps > 2) break;
          cx = predX; cy = predY;
        }
      }
      return pts;
    };

    markVisited(sx, sy, Math.max(1.5, halfWidth[seed]! * 1.15));
    const fwd = walk(initTx, initTy);
    const bwd = walk(-initTx, -initTy);
    const full = [...bwd.reverse(), { x: sx, y: sy }, ...fwd];
    if (full.length < 4 || polylineLength(full) < minWorkLen) continue;

    const hws: number[] = [];
    let sumResp = 0, sumL = 0, sumA = 0, sumB = 0;
    for (const pt of full) {
      const ix = Math.max(0, Math.min(w - 1, Math.round(pt.x)));
      const iy = Math.max(0, Math.min(h - 1, Math.round(pt.y)));
      const p = iy * w + ix;
      hws.push(halfWidth[p]!);
      sumResp += field.raw[p]!;
      sumL += l[p]!; sumA += a[p]!; sumB += b[p]!;
    }
    segments.push({
      points: full,
      gaps: [],
      sign: baseSign,
      halfWidth: medianOf(hws),
      meanResp: sumResp / full.length,
      meanL: sumL / full.length,
      meanA: sumA / full.length,
      meanB: sumB / full.length,
    });
  }

  return segments;
}

interface EndInfo { readonly pt: CablePoint; readonly dx: number; readonly dy: number }

/** Outgoing unit tangent at start (0) or end (1) of a polyline, averaged over a short span. */
function endTangent(pts: readonly CablePoint[], atEnd: 0 | 1): EndInfo {
  const n = pts.length;
  const span = Math.min(n - 1, Math.max(2, Math.round(n * 0.14)), 12);
  if (atEnd === 0) {
    const a = pts[0]!, b = pts[span]!;
    const len = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    return { pt: a, dx: (a.x - b.x) / len, dy: (a.y - b.y) / len };
  }
  const a = pts[n - 1]!, b = pts[n - 1 - span]!;
  const len = Math.hypot(a.x - b.x, a.y - b.y) || 1;
  return { pt: a, dx: (a.x - b.x) / len, dy: (a.y - b.y) / len };
}

/**
 * Joins collinear or smoothly sagging segments across crossing occlusions (poles, branches, peaks, people).
 * Capped to the strongest segments with precomputed endpoint geometry so even busy 24 MP images finish in <10 ms.
 */
function bridgeSegments(rawSegments: RawSegment[], work: WorkImage): RawSegment[] {
  const { w, h, l, a, b } = work;
  const maxGap = Math.max(32, Math.min(260, Math.round(Math.min(w, h) * 0.24)));

  // Keep only the top 180 most salient segments so bridging stays O(1) fast on textured scenes.
  const ranked = rawSegments
    .map((seg) => ({ seg, len: polylineLength(seg.points) }))
    .sort((x, y) => y.len * y.seg.meanResp - x.len * x.seg.meanResp)
    .slice(0, 180);

  const active: (RawSegment | null)[] = ranked.map((r) => ({
    ...r.seg,
    points: [...r.seg.points],
    gaps: r.seg.gaps.map(([a, b]): [number, number] => [a, b]),
  }));
  const lengths = ranked.map((r) => r.len);
  const ends: ([EndInfo, EndInfo] | null)[] = active.map((s) => [endTangent(s!.points, 0), endTangent(s!.points, 1)]);

  const maxGapSq = maxGap * maxGap;

  for (let round = 0; round < 64; round += 1) {
    let bestCost = Infinity;
    let bestPair: { i: number; j: number; endI: 0 | 1; endJ: 0 | 1 } | null = null;

    for (let i = 0; i < active.length; i += 1) {
      const si = active[i];
      const ei = ends[i];
      if (!si || !ei) continue;
      for (let j = i + 1; j < active.length; j += 1) {
        const sj = active[j];
        const ej = ends[j];
        if (!sj || !ej) continue;
        if (si.sign !== 2 && sj.sign !== 2 && si.sign !== sj.sign) continue;
        const wRatio = Math.max(si.halfWidth, sj.halfWidth) / Math.max(0.4, Math.min(si.halfWidth, sj.halfWidth));
        if (wRatio > 1.8) continue;
        const dl = si.meanL - sj.meanL, da = si.meanA - sj.meanA, db = si.meanB - sj.meanB;
        const colDiffSq = dl * dl + da * da + db * db;
        if (colDiffSq > 3600) continue;

        const maxLenGap = (lengths[i]! + lengths[j]!) * 1.1;
        for (const endI of [0, 1] as const) {
          const ti = ei[endI];
          for (const endJ of [0, 1] as const) {
            const tj = ej[endJ];
            const gx = tj.pt.x - ti.pt.x, gy = tj.pt.y - ti.pt.y;
            if (Math.abs(gx) > maxGap || Math.abs(gy) > maxGap) continue;
            const gapSq = gx * gx + gy * gy;
            if (gapSq < 4 || gapSq > maxGapSq) continue;
            const gap = Math.sqrt(gapSq);
            if (gap > maxLenGap) continue;

            const invG = 1 / gap;
            const ux = gx * invG, uy = gy * invG;
            const alignI = ti.dx * ux + ti.dy * uy;
            const alignJ = -(tj.dx * ux + tj.dy * uy);
            const minAlign = gap > 90 ? 0.93 : 0.89;
            if (alignI < minAlign || alignJ < minAlign) continue;
            const dirAgree = ti.dx * -tj.dx + ti.dy * -tj.dy;
            if (dirAgree < 0.84) continue;

            if (gap > 16) {
              const steps = Math.max(6, Math.round(gap / 4));
              let maxVarSq = 0;
              let prevL = 0, prevA = 0, prevB = 0;
              for (let k = 0; k <= steps; k += 1) {
                const fx = Math.max(0, Math.min(w - 1, Math.round(ti.pt.x + gx * (k / steps))));
                const fy = Math.max(0, Math.min(h - 1, Math.round(ti.pt.y + gy * (k / steps))));
                const p = fy * w + fx;
                if (k > 0) {
                  const vl = l[p]! - prevL, va = a[p]! - prevA, vb = b[p]! - prevB;
                  const dSq = vl * vl + va * va + vb * vb;
                  if (dSq > maxVarSq) maxVarSq = dSq;
                }
                prevL = l[p]!; prevA = a[p]!; prevB = b[p]!;
              }
              if (maxVarSq < 64) continue;
            }

            const cost = gap * (2.2 - alignI - alignJ) + 0.08 * gap + 0.18 * Math.sqrt(colDiffSq);
            if (cost < bestCost) {
              bestCost = cost;
              bestPair = { i, j, endI, endJ };
            }
          }
        }
      }
    }

    if (!bestPair) break;
    const { i, j, endI, endJ } = bestPair;
    const si = active[i]!, sj = active[j]!;
    const ptsI = endI === 1 ? si.points : [...si.points].reverse();
    const ptsJ = endJ === 0 ? sj.points : [...sj.points].reverse();

    const p0 = ptsI[ptsI.length - 1]!, p1 = ptsJ[0]!;
    const t0 = endTangent(ptsI, 1);
    const t1 = endTangent(ptsJ, 0);
    const gap = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const bridgeSteps = Math.max(2, Math.round(gap / 2.5));
    const bridge: CablePoint[] = [];
    const m0x = t0.dx * gap, m0y = t0.dy * gap;
    const m1x = -t1.dx * gap, m1y = -t1.dy * gap;
    for (let k = 1; k < bridgeSteps; k += 1) {
      const t = k / bridgeSteps, t2 = t * t, t3 = t2 * t;
      bridge.push({
        x: (2 * t3 - 3 * t2 + 1) * p0.x + (t3 - 2 * t2 + t) * m0x + (-2 * t3 + 3 * t2) * p1.x + (t3 - t2) * m1x,
        y: (2 * t3 - 3 * t2 + 1) * p0.y + (t3 - 2 * t2 + t) * m0y + (-2 * t3 + 3 * t2) * p1.y + (t3 - t2) * m1y,
      });
    }

    const lenI = lengths[i]!;
    const lenJ = lengths[j]!;
    const bridgeSpan = polylineLength([p0, ...bridge, p1]);
    const gapsI: [number, number][] = endI === 1
      ? si.gaps.map(([a, b]) => [a, b])
      : [...si.gaps].reverse().map(([a, b]) => [Math.max(0, lenI - b), Math.max(0, lenI - a)]);
    const gapsJ: [number, number][] = (endJ === 0
      ? sj.gaps.map(([a, b]): [number, number] => [a, b])
      : [...sj.gaps].reverse().map(([a, b]): [number, number] => [Math.max(0, lenJ - b), Math.max(0, lenJ - a)]))
      .map(([a, b]): [number, number] => [a + lenI + bridgeSpan, b + lenI + bridgeSpan]);
    const mergedGaps: [number, number][] = [...gapsI, [lenI, lenI + bridgeSpan], ...gapsJ];

    const totalLen = lenI + lenJ + bridgeSpan;
    const wi = lenI / Math.max(1, lenI + lenJ);
    const mergedPoints = [...ptsI, ...bridge, ...ptsJ];
    active[i] = {
      points: mergedPoints,
      gaps: mergedGaps,
      sign: si.sign === 2 ? sj.sign : si.sign,
      halfWidth: si.halfWidth * wi + sj.halfWidth * (1 - wi),
      meanResp: si.meanResp * wi + sj.meanResp * (1 - wi),
      meanL: si.meanL * wi + sj.meanL * (1 - wi),
      meanA: si.meanA * wi + sj.meanA * (1 - wi),
      meanB: si.meanB * wi + sj.meanB * (1 - wi),
    };
    lengths[i] = totalLen;
    ends[i] = [endTangent(mergedPoints, 0), endTangent(mergedPoints, 1)];
    active[j] = null;
    ends[j] = null;
  }

  return active.filter((s): s is RawSegment => s !== null);
}

/** Fast sRGB -> perceptual (L, A, B) sample at full-resolution coordinates. */
function fullPixelLab(image: CableImage, fx: number, fy: number): [number, number, number, boolean] {
  const { width, height, data } = image;
  const x = Math.round(fx), y = Math.round(fy);
  if (x < 0 || y < 0 || x >= width || y >= height) return [0, 0, 0, false];
  const q = (y * width + x) * 4;
  if (data[q + 3]! < 245) return [0, 0, 0, false];
  const r = data[q]!, g = data[q + 1]!, bl = data[q + 2]!;
  return [0.299 * r + 0.587 * g + 0.114 * bl, (r - g) * 0.7, (0.5 * (r + g) - bl) * 0.6, true];
}

/**
 * Measures two-sided perceptual ridge contrast at `(cx, cy)` perpendicular to `(nx, ny)` at full resolution.
 * Returns `{ contrast, l, a, b }` (with `contrast = 0` when the pixel is not unlike both sides in the same way).
 */
function probeFullCablePoint(
  image: CableImage,
  cx: number,
  cy: number,
  nx: number,
  ny: number,
  sideOffset: number,
): { readonly contrast: number; readonly l: number; readonly a: number; readonly b: number; readonly ok: boolean } {
  const [cL, cA, cB, ok] = fullPixelLab(image, cx, cy);
  if (!ok) return { contrast: 0, l: 0, a: 0, b: 0, ok: false };
  const lLs: number[] = [], lAs: number[] = [], lBs: number[] = [];
  const rLs: number[] = [], rAs: number[] = [], rBs: number[] = [];
  for (let k = 0; k < 3; k += 1) {
    const d = sideOffset + k * Math.max(2, sideOffset * 0.35);
    const lp = fullPixelLab(image, cx - nx * d, cy - ny * d);
    if (lp[3]) { lLs.push(lp[0]); lAs.push(lp[1]); lBs.push(lp[2]); }
    const rp = fullPixelLab(image, cx + nx * d, cy + ny * d);
    if (rp[3]) { rLs.push(rp[0]); rAs.push(rp[1]); rBs.push(rp[2]); }
  }
  if (lLs.length === 0 || rLs.length === 0) return { contrast: 0, l: cL, a: cA, b: cB, ok: true };
  const blL = medianOf(lLs), blA = medianOf(lAs), blB = medianOf(lBs);
  const brL = medianOf(rLs), brA = medianOf(rAs), brB = medianOf(rBs);
  const vlL = cL - blL, vlA = cA - blA, vlB = cB - blB;
  const vrL = cL - brL, vrA = cA - brA, vrB = cB - brB;
  const dot = vlL * vrL + vlA * vrA + vlB * vrB;
  if (dot <= 0) return { contrast: 0, l: cL, a: cA, b: cB, ok: true };
  const mL = Math.hypot(vlL, vlA, vlB), mR = Math.hypot(vrL, vrA, vrB);
  return { contrast: Math.min(mL, mR) * (dot / Math.max(1e-6, mL * mR)), l: cL, a: cA, b: cB, ok: true };
}

/**
 * Walks outward from each endpoint pixel-by-pixel only while verified cable contrast and color continue.
 * Recovers real cables crossing the ridge-field border margin without ever fabricating points over empty sky.
 */
function extendEndsAlongCable(
  image: CableImage,
  pts: readonly CablePoint[],
  estWidth: number,
  shrink: number,
): { readonly points: CablePoint[]; readonly prependedLen: number } {
  const { width: W, height: H } = image;
  const maxReach = Math.max(24, Math.ceil(shrink * 14), Math.round(estWidth * 3.0));
  const sideOffset = Math.max(3.5, estWidth * 0.65 + 3.0);
  const out = [...pts];
  let prependedLen = 0;

  const tryExtend = (atEnd: 0 | 1) => {
    const { pt, dx, dy } = endTangent(out, atEnd);
    const nx = -dy, ny = dx;

    // Sample verified reference color and contrast just inside this endpoint.
    const refLs: number[] = [], refAs: number[] = [], refBs: number[] = [], refCs: number[] = [];
    const span = Math.min(out.length - 1, 8);
    for (let k = 1; k <= span; k += 1) {
      const rp = atEnd === 0 ? out[k]! : out[out.length - 1 - k]!;
      const probe = probeFullCablePoint(image, rp.x, rp.y, nx, ny, sideOffset);
      if (probe.ok && probe.contrast >= 10) {
        refLs.push(probe.l); refAs.push(probe.a); refBs.push(probe.b); refCs.push(probe.contrast);
      }
    }
    if (refCs.length < 2) return;
    const refL = medianOf(refLs), refA = medianOf(refAs), refB = medianOf(refBs);
    const refContrast = medianOf(refCs);
    const maxColDiff = Math.max(28, refContrast * 0.68);
    const minStepContrast = Math.max(8, refContrast * 0.28);

    const step = 2;
    const latLimit = Math.min(3, Math.max(1, Math.round(estWidth * 0.35)));
    let curX = pt.x, curY = pt.y;
    let misses = 0;
    const added: CablePoint[] = [];
    let lastGoodIdx = -1;

    for (let d = step; d <= maxReach; d += step) {
      const predX = curX + dx * step;
      const predY = curY + dy * step;
      if (predX < 0 || predY < 0 || predX > W - 1 || predY > H - 1) break;

      let bestOff = 0;
      let bestScore = -1;
      for (let off = -latLimit; off <= latLimit; off += 1) {
        const tx = predX + nx * off;
        const ty = predY + ny * off;
        if (tx < 0 || ty < 0 || tx > W - 1 || ty > H - 1) continue;
        const probe = probeFullCablePoint(image, tx, ty, nx, ny, sideOffset);
        if (!probe.ok || probe.contrast < minStepContrast) continue;
        const colDiff = Math.hypot(probe.l - refL, probe.a - refA, probe.b - refB);
        if (colDiff > maxColDiff) continue;
        const s = probe.contrast - colDiff * 0.35 - Math.abs(off) * 1.5;
        if (s > bestScore) { bestScore = s; bestOff = off; }
      }

      if (bestScore >= 0) {
        curX = predX + nx * bestOff;
        curY = predY + ny * bestOff;
        added.push({ x: curX, y: curY });
        lastGoodIdx = added.length - 1;
        misses = 0;
      } else {
        curX = predX;
        curY = predY;
        added.push({ x: curX, y: curY });
        misses += 1;
        if (misses > 2) break;
      }
    }

    if (lastGoodIdx < 0) return;
    const verified = added.slice(0, lastGoodIdx + 1);

    // If the verified cable reached within a few pixels of the photo edge, snap the final antialiased border step.
    const last = verified[verified.length - 1]!;
    const distLeft = dx < -0.15 ? last.x / -dx : Infinity;
    const distRight = dx > 0.15 ? (W - 1 - last.x) / dx : Infinity;
    const distTop = dy < -0.15 ? last.y / -dy : Infinity;
    const distBot = dy > 0.15 ? (H - 1 - last.y) / dy : Infinity;
    const distEdge = Math.min(distLeft, distRight, distTop, distBot);
    if (distEdge > 0.5 && distEdge <= Math.max(4, Math.ceil(estWidth * 0.5))) {
      verified.push({
        x: Math.max(0, Math.min(W - 1, last.x + dx * distEdge)),
        y: Math.max(0, Math.min(H - 1, last.y + dy * distEdge)),
      });
    }

    if (atEnd === 0) {
      const rev = verified.reverse();
      prependedLen = polylineLength([...rev, out[0]!]);
      out.unshift(...rev);
    } else {
      out.push(...verified);
    }
  };

  tryExtend(0);
  tryExtend(1);
  return { points: out, prependedLen };
}

/** Samples a polyline and its unit normal at arc-length distance `dist` along `pts`. */
function samplePolylineAt(pts: readonly CablePoint[], cum: Float64Array, dist: number): { x: number; y: number; nx: number; ny: number } {
  const total = cum[cum.length - 1]!;
  const target = Math.max(0, Math.min(total, dist));
  let lo = 0, hi = cum.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid]! <= target) lo = mid; else hi = mid;
  }
  const a = pts[lo]!, b = pts[hi]!;
  const span = cum[hi]! - cum[lo]!;
  const t = span > 1e-6 ? (target - cum[lo]!) / span : 0;
  const x = a.x + (b.x - a.x) * t;
  const y = a.y + (b.y - a.y) * t;
  const ta = pts[Math.max(0, lo - 1)]!, tb = pts[Math.min(pts.length - 1, hi + 1)]!;
  const len = Math.hypot(tb.x - ta.x, tb.y - ta.y) || 1;
  return { x, y, nx: -(tb.y - ta.y) / len, ny: (tb.x - ta.x) / len };
}

/** Merges overlapping or adjacent arc-length gap intervals. */
function mergeGaps(raw: readonly (readonly [number, number])[], totalLen: number): [number, number][] {
  const valid = raw
    .map(([a, b]): [number, number] => [Math.max(0, Math.min(totalLen, a)), Math.max(0, Math.min(totalLen, b))])
    .filter(([a, b]) => b - a >= 4)
    .sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, b] of valid) {
    const prev = out[out.length - 1];
    if (prev && a <= prev[1] + 6) prev[1] = Math.max(prev[1], b);
    else out.push([a, b]);
  }
  return out;
}

/**
 * Refines bridged gap boundaries pixel-by-pixel against full-resolution cable contrast so every
 * cable pixel up to an occluder heals cleanly while the occluder itself stays 100% untouched.
 */
function refineOcclusionGaps(
  image: CableImage,
  pts: readonly CablePoint[],
  rawGaps: readonly (readonly [number, number])[],
  medWidth: number,
  medContrast: number,
  meanL: number,
  meanA: number,
  meanB: number,
): [number, number][] {
  const n = pts.length;
  if (n < 3) return [];
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i += 1) {
    cum[i] = cum[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
  }
  const total = cum[n - 1]!;
  if (total <= 0) return [];

  const sideOffset = Math.max(3.5, medWidth * 0.65 + 3.0);
  const maxColDiff = Math.max(28, medContrast * 0.68);
  const minContrast = Math.max(10, medContrast * 0.30);

  const isCableAt = (dist: number): boolean => {
    const s = samplePolylineAt(pts, cum, dist);
    for (let off = -2; off <= 2; off += 1) {
      const probe = probeFullCablePoint(image, s.x + s.nx * off, s.y + s.ny * off, s.nx, s.ny, sideOffset);
      if (!probe.ok) continue;
      if (probe.contrast >= minContrast && Math.hypot(probe.l - meanL, probe.a - meanA, probe.b - meanB) <= maxColDiff) {
        return true;
      }
    }
    return false;
  };

  const refined: [number, number][] = [];
  const searchMargin = Math.max(16, Math.round(medWidth * 1.4));

  for (const [g0, g1] of mergeGaps(rawGaps, total)) {
    const lo = Math.max(0, g0 - searchMargin);
    const hi = Math.min(total, g1 + searchMargin);
    const step = 2;
    const count = Math.max(2, Math.floor((hi - lo) / step) + 1);
    const present = new Uint8Array(count);
    for (let k = 0; k < count; k += 1) {
      present[k] = isCableAt(lo + k * step) ? 1 : 0;
    }

    // Find the first and last absent (occluded) sample inside the bridge window.
    let firstMiss = -1, lastMiss = -1;
    const midIdx = Math.floor(((0.5 * (g0 + g1)) - lo) / step);
    for (let k = Math.max(0, midIdx); k >= 0; k -= 1) {
      if (!present[k]) firstMiss = k;
      else if (firstMiss >= 0) break;
    }
    for (let k = Math.max(0, midIdx); k < count; k += 1) {
      if (!present[k]) lastMiss = k;
      else if (lastMiss >= 0) break;
    }
    if (firstMiss < 0 || lastMiss < 0) {
      // Fallback: search anywhere inside [g0, g1]
      for (let k = 0; k < count; k += 1) {
        const d = lo + k * step;
        if (d < g0 - 4 || d > g1 + 4) continue;
        if (!present[k]) {
          if (firstMiss < 0) firstMiss = k;
          lastMiss = k;
        }
      }
    }
    if (firstMiss >= 0 && lastMiss >= firstMiss) {
      refined.push([Math.max(0, lo + firstMiss * step - 1), Math.min(total, lo + lastMiss * step + 1)]);
    } else {
      // Even if a textured occluder happened to trigger local contrast, never heal across a synthesized bridge.
      refined.push([g0, g1]);
    }
  }

  return mergeGaps(refined, total);
}

interface EvaluatedCable {
  readonly find: CableFind;
  readonly angle: number;
  readonly midX: number;
  readonly midY: number;
  readonly straightness: number;
  readonly borderEnds: number;
  readonly medContrast: number;
  readonly polarity: -1 | 0 | 1;
  readonly meanColor: readonly [number, number, number];
}

/**
 * Full-resolution verification, width measurement, and non-cable rejection.
 */
function evaluateCandidate(
  image: CableImage,
  field: RidgeField,
  seg: RawSegment,
  index: number,
): EvaluatedCable | null {
  const { width: W, height: H } = image;
  const { shrink } = field.work;
  const maxDim = Math.max(W, H);
  const fullRough = seg.points.map((p) => ({ x: (p.x + 0.5) * shrink, y: (p.y + 0.5) * shrink }));
  const roughLen = polylineLength(fullRough);
  const minLen = Math.max(40, maxDim * MIN_LENGTH_FRAC);
  if (roughLen < minLen * 0.78) return null;

  const workLen = polylineLength(seg.points);
  const stationSpacing = Math.max(3, Math.ceil(roughLen / 220));
  const estFullWidth = Math.max(2, Math.min(24, seg.halfWidth * 2 * shrink));
  const refined = snapToLine(image, fullRough, {
    reach: Math.max(4, Math.min(18, Math.ceil(shrink * 2.2 + 2))),
    widest: Math.min(26, Math.max(6, Math.round(estFullWidth * 2.1))),
    station: stationSpacing,
  });

  const refinedLen = polylineLength(refined.points);
  const estRefinedW = Math.max(2, Math.min(24, medianOf(refined.widths) || estFullWidth));
  const { points: pts, prependedLen } = extendEndsAlongCable(image, refined.points, estRefinedW, shrink);
  const length = polylineLength(pts);
  if (length < minLen) return null;

  // Map working-coordinate bridged gaps to arc-length distances along `pts`.
  const scaleGap = workLen > 0 ? refinedLen / workLen : shrink;
  const rawGaps: [number, number][] = seg.gaps.map(([a, b]) => [
    a * scaleGap + prependedLen,
    b * scaleGap + prependedLen,
  ]);
  const totalRawGapLen = rawGaps.reduce((sum, [a, b]) => sum + Math.max(0, b - a), 0);
  // Real occluded cables bridge 1-3 poles or branches; railings stitched across many posts/people are not cables.
  if (rawGaps.length >= 5 || (rawGaps.length >= 4 && totalRawGapLen > length * 0.14) || totalRawGapLen > length * 0.32) {
    return null;
  }
  const inRawGap = (dist: number) => rawGaps.some(([a, b]) => dist >= a - 2 && dist <= b + 2);

  const evalStep = Math.max(4, Math.round(length / 84));
  const stations = evenPoints(pts, evalStep, false);
  const n = stations.length;
  if (n < 6) return null;

  const stationDist = new Float64Array(n);
  for (let i = 1; i < n; i += 1) {
    stationDist[i] = stationDist[i - 1]! + Math.hypot(stations[i]!.x - stations[i - 1]!.x, stations[i]!.y - stations[i - 1]!.y);
  }

  const normals: CablePoint[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = stations[Math.max(0, i - 2)]!, b = stations[Math.min(n - 1, i + 2)]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    normals.push({ x: -(b.y - a.y) / len, y: (b.x - a.x) / len });
  }

  const measuredWidths: number[] = [];
  const contrasts: number[] = [];
  const relContrasts: number[] = [];
  const symRatios: number[] = [];
  const wideSymRatios: number[] = [];
  const shoulderRatios: number[] = [];
  const edgeSymRatios: number[] = [];
  const dipoleRatios: number[] = [];
  const bgParallelRatios: number[] = [];
  const bgAnyParallelRatios: number[] = [];
  const parallelPeaksList: number[] = [];
  const sidePeaksMaxList: number[] = [];
  const lineLs: number[] = [], lineAs: number[] = [], lineBs: number[] = [];
  const bgMidLs: number[] = [];
  let cleanStations = 0;
  let strongStations = 0;
  let validStations = 0;
  let parallelClutterSum = 0;
  let anyParallelClutterSum = 0;

  const initW = estRefinedW;

  for (let i = 1; i < n - 1; i += 1) {
    if (inRawGap(stationDist[i]!)) continue;
    const st = stations[i]!, nm = normals[i]!;
    const [c0L, c0A, c0B, ok0] = fullPixelLab(image, st.x, st.y);
    if (!ok0) continue;
    validStations += 1;

    const half = Math.max(1.5, initW * 0.5);
    const farStart = half + Math.max(3, initW * 0.45);
    const farSpan = Math.max(8, initW * 1.4);
    const lLs: number[] = [], lAs: number[] = [], lBs: number[] = [];
    const rLs: number[] = [], rAs: number[] = [], rBs: number[] = [];
    for (let k = 0; k < 5; k += 1) {
      const d = farStart + (farSpan * k) / 4;
      const lp = fullPixelLab(image, st.x - nm.x * d, st.y - nm.y * d);
      if (lp[3]) { lLs.push(lp[0]); lAs.push(lp[1]); lBs.push(lp[2]); }
      const rp = fullPixelLab(image, st.x + nm.x * d, st.y + nm.y * d);
      if (rp[3]) { rLs.push(rp[0]); rAs.push(rp[1]); rBs.push(rp[2]); }
    }
    if (lLs.length < 2 || rLs.length < 2) continue;
    const blL = medianOf(lLs), blA = medianOf(lAs), blB = medianOf(lBs);
    const brL = medianOf(rLs), brA = medianOf(rAs), brB = medianOf(rBs);

    // Wide-band background comparison (5 samples so a thin parallel neighbor wire never skews the median).
    const wideBase = Math.max(22, Math.min(64, initW * 3.8 + 14));
    const wlLs: number[] = [], wlAs: number[] = [], wlBs: number[] = [];
    const wrLs: number[] = [], wrAs: number[] = [], wrBs: number[] = [];
    for (let k = 0; k < 5; k += 1) {
      const d = wideBase * (0.55 + 0.20 * k);
      const lp = fullPixelLab(image, st.x - nm.x * d, st.y - nm.y * d);
      if (lp[3]) { wlLs.push(lp[0]); wlAs.push(lp[1]); wlBs.push(lp[2]); }
      const rp = fullPixelLab(image, st.x + nm.x * d, st.y + nm.y * d);
      if (rp[3]) { wrLs.push(rp[0]); wrAs.push(rp[1]); wrBs.push(rp[2]); }
    }

    let bestC0L = c0L, bestC0A = c0A, bestC0B = c0B, bestContrast = -1, bestOff = 0;
    const peakSearch = Math.min(3, Math.max(1, Math.round(half * 0.5)));
    for (let off = -peakSearch; off <= peakSearch; off += 1) {
      const cp = fullPixelLab(image, st.x + nm.x * off, st.y + nm.y * off);
      if (!cp[3]) continue;
      const vlL = cp[0] - blL, vlA = cp[1] - blA, vlB = cp[2] - blB;
      const vrL = cp[0] - brL, vrA = cp[1] - brA, vrB = cp[2] - brB;
      const dot = vlL * vrL + vlA * vrA + vlB * vrB;
      if (dot <= 0) continue;
      const mL = Math.hypot(vlL, vlA, vlB), mR = Math.hypot(vrL, vrA, vrB);
      const val = Math.min(mL, mR) * (dot / Math.max(1e-6, mL * mR));
      if (val > bestContrast) {
        bestContrast = val; bestC0L = cp[0]; bestC0A = cp[1]; bestC0B = cp[2]; bestOff = off;
      }
    }

    if (bestContrast <= 0) {
      symRatios.push(2.0);
      wideSymRatios.push(2.0);
      dipoleRatios.push(1.0);
      continue;
    }

    const bgDiff = Math.hypot(blL - brL, blA - brA, blB - brB);
    const symRatio = bgDiff / Math.max(1, bestContrast);
    symRatios.push(symRatio);
    contrasts.push(bestContrast);

    const bgMidL = 0.5 * (blL + brL), bgMidA = 0.5 * (blA + brA), bgMidB = 0.5 * (blB + brB);
    relContrasts.push(bestContrast / Math.max(45, bgMidL));

    if (wlLs.length >= 2 && wrLs.length >= 2) {
      const wlL = medianOf(wlLs), wlA = medianOf(wlAs), wlB = medianOf(wlBs);
      const wrL = medianOf(wrLs), wrA = medianOf(wrAs), wrB = medianOf(wrBs);
      const wDiff = Math.hypot(wlL - wrL, wlA - wrA, wlB - wrB);
      const wvlL = bestC0L - wlL, wvlA = bestC0A - wlA, wvlB = bestC0B - wlB;
      const wvrL = bestC0L - wrL, wvrA = bestC0A - wrA, wvrB = bestC0B - wrB;
      const wDot = wvlL * wvrL + wvlA * wvrA + wvlB * wvrB;
      const wMin = wDot > 0 ? Math.min(Math.hypot(wvlL, wvlA, wvlB), Math.hypot(wvrL, wvrA, wvrB)) : 0;
      wideSymRatios.push(wMin < bestContrast * 0.25 ? 1.8 : wDiff / Math.max(1, bestContrast));

      // Ambient-occlusion shoulder check: crevices, contact shadows, earpad creases, bevels and sofa seams
      // slope softly inward over 10..40px so nearBg is ALREADY pulled strongly toward the line tone compared to wideBg.
      // Real cables sit as crisp top-hat steps on top of the surface (shoulder ≈ 0.00..0.04).
      const lumSign = bestC0L < bgMidL ? -1 : 1;
      const shL = Math.max(0, ((blL - wlL) * lumSign) / Math.max(1, bestContrast));
      const shR = Math.max(0, ((brL - wrL) * lumSign) / Math.max(1, bestContrast));
      shoulderRatios.push(0.5 * (shL + shR));
    }

    const dirL = bestC0L - bgMidL, dirA = bestC0A - bgMidA, dirB = bestC0B - bgMidB;
    const dirMag = Math.hypot(dirL, dirA, dirB) || 1;
    const uL = dirL / dirMag, uA = dirA / dirMag, uB = dirB / dirMag;

    let leftEdge = 0.5, rightEdge = 0.5;
    let maxGradL = 0, maxGradR = 0;
    const maxScan = Math.min(18, Math.ceil(initW * 1.4 + 4));

    let prevProj = dirMag;
    for (let d = 1; d <= maxScan; d += 1) {
      const lp = fullPixelLab(image, st.x + nm.x * (bestOff - d), st.y + nm.y * (bestOff - d));
      if (!lp[3]) break;
      const proj = (lp[0] - bgMidL) * uL + (lp[1] - bgMidA) * uA + (lp[2] - bgMidB) * uB;
      const grad = prevProj - proj;
      if (grad > maxGradL) maxGradL = grad;
      if (proj < dirMag * 0.42) {
        const frac = prevProj > proj ? (prevProj - dirMag * 0.42) / (prevProj - proj) : 0.5;
        leftEdge = (d - 1) + clamp01(frac);
        break;
      }
      prevProj = proj;
      leftEdge = d;
    }
    prevProj = dirMag;
    for (let d = 1; d <= maxScan; d += 1) {
      const rp = fullPixelLab(image, st.x + nm.x * (bestOff + d), st.y + nm.y * (bestOff + d));
      if (!rp[3]) break;
      const proj = (rp[0] - bgMidL) * uL + (rp[1] - bgMidA) * uA + (rp[2] - bgMidB) * uB;
      const grad = prevProj - proj;
      if (grad > maxGradR) maxGradR = grad;
      if (proj < dirMag * 0.42) {
        const frac = prevProj > proj ? (prevProj - dirMag * 0.42) / (prevProj - proj) : 0.5;
        rightEdge = (d - 1) + clamp01(frac);
        break;
      }
      prevProj = proj;
      rightEdge = d;
    }

    const wHere = leftEdge + rightEdge;
    measuredWidths.push(wHere);
    edgeSymRatios.push(Math.min(maxGradL, maxGradR) / Math.max(maxGradL, maxGradR, 1));

    let oppL = 0, oppR = 0;
    for (const side of [-1, 1] as const) {
      const edgeD = side < 0 ? leftEdge : rightEdge;
      const bL = side < 0 ? blL : brL, bA = side < 0 ? blA : brA, bB = side < 0 ? blB : brB;
      let sideMax = 0;
      for (let extra = 1; extra <= Math.max(3, Math.round(wHere * 0.55)); extra += 1) {
        const sp = fullPixelLab(image, st.x + nm.x * (bestOff + side * (edgeD + extra)), st.y + nm.y * (bestOff + side * (edgeD + extra)));
        if (!sp[3]) continue;
        const opp = -((sp[0] - bL) * uL + (sp[1] - bA) * uA + (sp[2] - bB) * uB);
        if (opp > sideMax) sideMax = opp;
      }
      if (side < 0) oppL = sideMax; else oppR = sideMax;
    }
    const dipScore = Math.max(Math.min(oppL, oppR) * 1.4, Math.max(oppL, oppR) * 0.72) / Math.max(1, dirMag);
    dipoleRatios.push(dipScore);

    // Orientation-matched parallel ridge analysis (ignores perpendicular wood grain / siding crossings).
    // Distinguishes a small bundle of 2-5 clean, narrow, same-polarity peer wires (sharp NMS crests
    // separated by clean sky/background) from diffuse parallel clutter (wood grain, bevels, fur)
    // and dense periodic textures (blinds, gratings, ribbed surfaces).
    const wx = st.x / shrink, wy = st.y / shrink;
    const clearBand = Math.max(2.0, (wHere * 0.5 + 3.0) / shrink);
    const nearOuter = clearBand + Math.max(8, Math.min(28, (wHere * 3.5 + 18) / shrink));
    const wideOuter = clearBand + Math.max(24, Math.min(84, (wHere * 8.0 + 56) / shrink));
    const maxPeerFwhm = Math.max(4.5, (wHere * 1.6 + 3.0) / shrink);
    let diffuseHits = 0, anyHits = 0, nearTotal = 0;
    let maxBgDiffuse = 0;
    let maxBgAny = 0;
    let totalPeaks = 0;
    let sidePeaksMax = 0;
    const stepD = 1.0;

    for (const side of [-1, 1] as const) {
      let sidePeaks = 0;
      // Collect the 1D parallel-ridge profile along this side so adjacent clean peer wires whose
      // faint skirts touch at high shrink are still split cleanly at their valley.
      const nSteps = Math.floor((wideOuter - clearBand) / stepD) + 1;
      const profRaw = new Float32Array(nSteps);
      const profSign = new Int8Array(nSteps);
      const profNear = new Uint8Array(nSteps);
      for (let k = 0; k < nSteps; k += 1) {
        const d = clearBand + k * stepD;
        const sx = Math.round(wx + nm.x * side * d);
        const sy = Math.round(wy + nm.y * side * d);
        if (sx < 1 || sy < 1 || sx >= field.work.w - 1 || sy >= field.work.h - 1) continue;
        const inNear = d <= nearOuter;
        if (inNear) { nearTotal += 1; profNear[k] = 1; }
        const p = sy * field.work.w + sx;
        const rVal = field.raw[p]!;
        if (rVal > 6 && Math.abs(field.nx[p]! * nm.x + field.ny[p]! * nm.y) > 0.78) {
          profRaw[k] = rVal;
          profSign[k] = field.sign[p]!;
          if (inNear && rVal > maxBgAny) maxBgAny = rVal;
        }
      }

      // Mark clean isolated peer peaks (local maxima with same polarity, strong contrast, narrow FWHM).
      const peerMask = new Uint8Array(nSteps);
      const minPeerVal = Math.max(15, bestContrast * 0.45);
      for (let k = 0; k < nSteps; k += 1) {
        const v = profRaw[k]!;
        if (v < minPeerVal) continue;
        const prevV = k > 0 ? profRaw[k - 1]! : 0;
        const nextV = k + 1 < nSteps ? profRaw[k + 1]! : 0;
        if (v < prevV || v < nextV || (v === prevV && k > 0)) continue;
        const pkSign = profSign[k]!;
        if (seg.sign !== 2 && pkSign !== 2 && pkSign !== seg.sign) continue;

        // Measure FWHM around this local maximum; stop at valleys or half-maximum.
        const halfV = v * 0.5;
        let lo = k;
        while (lo > 0 && profRaw[lo - 1]! >= halfV && profRaw[lo - 1]! <= profRaw[lo]! * 1.02) lo -= 1;
        let hi = k;
        while (hi + 1 < nSteps && profRaw[hi + 1]! >= halfV && profRaw[hi + 1]! <= profRaw[hi]! * 1.02) hi += 1;
        const fwhm = hi - lo + 1;
        if (fwhm > maxPeerFwhm) continue;

        totalPeaks += 1;
        sidePeaks += 1;
        // Claim this clean peer wire's lobe down to its valleys so its skirts don't count as diffuse clutter.
        let sLo = k;
        while (sLo > 0 && profRaw[sLo - 1]! > 0 && profRaw[sLo - 1]! <= profRaw[sLo]! * 1.05) sLo -= 1;
        let sHi = k;
        while (sHi + 1 < nSteps && profRaw[sHi + 1]! > 0 && profRaw[sHi + 1]! <= profRaw[sHi]! * 1.05) sHi += 1;
        for (let m = sLo; m <= sHi; m += 1) peerMask[m] = 1;
      }

      for (let k = 0; k < nSteps; k += 1) {
        if (!profNear[k]) continue;
        const rVal = profRaw[k]!;
        if (rVal <= 0) continue;
        if (rVal > Math.max(9, bestContrast * 0.28)) anyHits += 1;
        if (peerMask[k]) continue;
        if (rVal > maxBgDiffuse) maxBgDiffuse = rVal;
        if (rVal > Math.max(9, bestContrast * 0.28)) diffuseHits += 1;
      }
      if (sidePeaks > sidePeaksMax) sidePeaksMax = sidePeaks;
    }

    if (nearTotal > 0) {
      parallelClutterSum += diffuseHits / nearTotal;
      anyParallelClutterSum += anyHits / nearTotal;
    }
    parallelPeaksList.push(totalPeaks);
    sidePeaksMaxList.push(sidePeaksMax);
    bgParallelRatios.push(maxBgDiffuse / Math.max(1, bestContrast));
    bgAnyParallelRatios.push(maxBgAny / Math.max(1, bestContrast));

    if (bestContrast >= 14 && symRatio < 0.70 && dipScore < 0.62) {
      cleanStations += 1;
      lineLs.push(bestC0L); lineAs.push(bestC0A); lineBs.push(bestC0B);
      bgMidLs.push(bgMidL);
    }
    if (bestContrast >= 24 && symRatio < 0.52) strongStations += 1;
  }

  if (validStations < 5 || measuredWidths.length < 4) return null;
  const medWidth = medianOf(measuredWidths);
  if (medWidth < MIN_WIDTH_PX || medWidth > MAX_WIDTH_PX) return null;
  if (length < medWidth * MIN_ASPECT_RATIO) return null;

  const cleanFrac = cleanStations / validStations;
  const strongFrac = strongStations / validStations;
  if (cleanFrac < 0.42) return null;

  const medContrast = medianOf(contrasts);
  const medRelContrast = medianOf(relContrasts);
  const medSym = medianOf(symRatios);
  const medWideSym = wideSymRatios.length >= 2 ? medianOf(wideSymRatios) : medSym;
  const medShoulder = shoulderRatios.length >= 2 ? medianOf(shoulderRatios) : 0;
  const medEdgeSym = edgeSymRatios.length >= 4 ? medianOf(edgeSymRatios) : 0.6;
  const medDipole = medianOf(dipoleRatios);
  const medBgParallel = bgParallelRatios.length >= 4 ? medianOf(bgParallelRatios) : 0;
  const medBgAnyParallel = bgAnyParallelRatios.length >= 4 ? medianOf(bgAnyParallelRatios) : 0;
  const medParallelPeaks = parallelPeaksList.length >= 4 ? medianOf(parallelPeaksList) : 0;
  const medSidePeaksMax = sidePeaksMaxList.length >= 4 ? medianOf(sidePeaksMaxList) : 0;
  const parallelClutter = parallelClutterSum / validStations;
  const anyParallelClutter = anyParallelClutterSum / validStations;

  const widthMad = medianOf(measuredWidths.map((v) => Math.abs(v - medWidth))) / Math.max(1.5, medWidth);
  const meanL = medianOf(lineLs), meanA = medianOf(lineAs), meanB = medianOf(lineBs);
  let colorSpreadSum = 0;
  for (let i = 0; i < lineLs.length; i += 1) {
    colorSpreadSum += Math.hypot(lineLs[i]! - meanL, lineAs[i]! - meanA, lineBs[i]! - meanB);
  }
  const colorSpread = lineLs.length > 0 ? colorSpreadSum / lineLs.length : 40;

  // Smoothness & curvature density (permits long smooth S-curve charging cords, rejects short hair curls, letters, and mug/lamp base rims).
  let sharpKinks = 0;
  let totalTurn = 0;
  let signedTurn = 0;
  const turnStride = Math.max(2, Math.round(n / 18));
  for (let i = turnStride; i < n - turnStride; i += turnStride) {
    const a = stations[i - turnStride]!, b = stations[i]!, c = stations[i + turnStride]!;
    const v1x = b.x - a.x, v1y = b.y - a.y, v2x = c.x - b.x, v2y = c.y - b.y;
    const m1 = Math.hypot(v1x, v1y), m2 = Math.hypot(v2x, v2y);
    if (m1 < 2 || m2 < 2) continue;
    const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
    const ang = Math.acos(cos);
    const cross = v1x * v2y - v1y * v2x;
    totalTurn += ang;
    signedTurn += cross >= 0 ? ang : -ang;
    if (ang > 0.72) sharpKinks += 1;
  }
  // Curvature per quarter-photo of arc length: high for tight curls/letters, low for long draped S-curve cords.
  const turnDensity = totalTurn / Math.max(1, length / (maxDim * 0.25));
  if (sharpKinks >= 3 || turnDensity > 3.2) return null;

  const endDist = Math.hypot(pts[pts.length - 1]!.x - pts[0]!.x, pts[pts.length - 1]!.y - pts[0]!.y);
  const straightness = endDist / Math.max(1, length);
  if (straightness < 0.45) return null;

  const rawAng = Math.atan2(pts[pts.length - 1]!.y - pts[0]!.y, pts[pts.length - 1]!.x - pts[0]!.x);
  const angle = ((rawAng % Math.PI) + Math.PI) % Math.PI;
  const axisOff = Math.min(angle, Math.abs(angle - Math.PI / 2), Math.PI - angle);
  const isRigidAxisAligned = axisOff < 0.03 && straightness > 0.996;

  // Endpoint inspection: border exits vs same-object attachment / hinged elbows.
  // Because `extendEndsAlongCable` already walks verified cables to the edge, only true border exits count.
  const borderMargin = Math.max(8, medWidth * 0.65);
  let borderEnds = 0;
  let sameThingEnds = 0;
  let perpJunctions = 0;
  const borderSides: string[] = [];

  for (const atEnd of [0, 1] as const) {
    const { pt, dx, dy } = endTangent(pts, atEnd);
    const onH = pt.x <= borderMargin ? 'L' : pt.x >= W - 1 - borderMargin ? 'R' : '';
    const onV = pt.y <= borderMargin ? 'T' : pt.y >= H - 1 - borderMargin ? 'B' : '';
    const onBorder = onH !== '' || onV !== '';
    if (onBorder) {
      borderEnds += 1;
      borderSides.push(onH || onV);
      continue;
    }
    const pnx = -dy, pny = dx;
    let sameColorCount = 0, sampleCount = 0;
    const spreadW = Math.max(4, medWidth * 1.6);
    for (let ahead = Math.max(3, medWidth * 0.8); ahead <= Math.max(12, medWidth * 2.8); ahead += Math.max(2, medWidth * 0.5)) {
      for (let side = -2; side <= 2; side += 1) {
        const sp = fullPixelLab(image, pt.x + dx * ahead + pnx * (side * spreadW * 0.5), pt.y + dy * ahead + pny * (side * spreadW * 0.5));
        if (!sp[3]) continue;
        sampleCount += 1;
        const dLine = Math.hypot(sp[0] - meanL, sp[1] - meanA, sp[2] - meanB);
        if (dLine < Math.max(22, medContrast * 0.52)) sameColorCount += 1;
      }
    }
    let ringHits = 0, ringTotal = 0;
    const ringR = Math.max(8, medWidth * 2.0);
    for (let k = -5; k <= 5; k += 1) {
      const ang = (k / 5) * (Math.PI * 0.72);
      const rx = dx * Math.cos(ang) - dy * Math.sin(ang);
      const ry = dx * Math.sin(ang) + dy * Math.cos(ang);
      const sp = fullPixelLab(image, pt.x + rx * ringR, pt.y + ry * ringR);
      if (!sp[3]) continue;
      ringTotal += 1;
      const dLine = Math.hypot(sp[0] - meanL, sp[1] - meanA, sp[2] - meanB);
      if (dLine < Math.max(20, medContrast * 0.48)) ringHits += 1;
    }
    if ((sampleCount >= 6 && sameColorCount / sampleCount >= 0.40) || (ringTotal >= 6 && ringHits >= 3)) {
      sameThingEnds += 1;
    }

    const wx = Math.round((pt.x + dx * Math.max(3, medWidth)) / shrink);
    const wy = Math.round((pt.y + dy * Math.max(3, medWidth)) / shrink);
    let perpHits = 0;
    for (let s = -4; s <= 4; s += 1) {
      const sx = Math.round(wx + pnx * s), sy = Math.round(wy + pny * s);
      if (sx < 1 || sy < 1 || sx >= field.work.w - 1 || sy >= field.work.h - 1) continue;
      const q = sy * field.work.w + sx;
      if (field.raw[q]! > Math.max(10, medContrast * 0.35)) {
        const alignPerp = Math.abs(field.nx[q]! * dx + field.ny[q]! * dy);
        if (alignPerp > 0.78) perpHits += 1;
      }
    }
    if (perpHits >= 4) perpJunctions += 1;
  }

  // Short corner-clipping edges (countertops, table corners, cushion rims cutting a corner triangle)
  // must not inherit full-span wire privileges or bypass surface/shoulder checks.
  const isAdjacentCorner = borderSides.length === 2
    && ((borderSides[0] === 'L' || borderSides[0] === 'R') !== (borderSides[1] === 'L' || borderSides[1] === 'R'));
  const isShortCornerClip = isAdjacentCorner && length < maxDim * 0.30;
  const effBorderEnds = isShortCornerClip ? 1 : borderEnds;

  // Hard rejections grounded in image physics:
  const aspect = length / medWidth;
  if (medWideSym > 0.85 && effBorderEnds < 2) return null;
  if (medWideSym > 1.15) return null;
  // Wide ambient-occlusion shoulder: crevice, contact shadow, earpad crease, bevel (real cables have shoulder <= 0.05).
  if (medShoulder > 0.22 || (medShoulder > 0.16 && effBorderEnds < 2)) return null;
  // Short interior monotonic arc (mug/candle/plate/lamp base rims).
  const isTightInteriorArc = borderEnds === 0 && length < maxDim * 0.32 && Math.abs(signedTurn) > 0.48 && straightness < 0.985;
  if (isTightInteriorArc) return null;
  // Begins and ends in the same-colored object (lamp poles, handles, headphone bands, mullions, shoelaces).
  if (sameThingEnds === 2 && aspect < 42) return null;
  if (isRigidAxisAligned && borderEnds === 0 && (perpJunctions >= 1 || sameThingEnds >= 1 || length < maxDim * 0.40)) return null;
  // Rigid thick vertical/horizontal poles or posts ending bluntly inside the photo (not a sagging or thin hanging wire).
  if (isRigidAxisAligned && borderEnds <= 1 && medWidth >= 12 && aspect < 18) return null;
  if (medSym > 0.76 || medDipole > 0.65) return null;
  // Dense periodic textures/blinds/wood grain have high diffuse clutter, diffuse neighbor contrast,
  // or >=5 peer parallel peaks; small bundles of 2-5 thin border-exiting power lines over a uniform
  // background stay clear even when closely spaced.
  const isCleanPowerLineBundle = borderEnds >= 1 && medWidth <= 10 && medParallelPeaks <= 4 && medWideSym < 0.45;
  const effBgParallel = isCleanPowerLineBundle ? medBgParallel : medBgAnyParallel;
  const effParallelClutter = isCleanPowerLineBundle ? parallelClutter : anyParallelClutter;
  if (effParallelClutter > 0.34 || effBgParallel > 0.68 || medParallelPeaks >= 5) return null;
  if (!isCleanPowerLineBundle && medSidePeaksMax >= 2) return null;
  if (borderEnds === 0 && (medParallelPeaks >= 3 || medBgAnyParallel > 0.68)) return null;
  if (medEdgeSym < 0.34 && borderEnds === 0) return null;

  const sContrast = ramp(medContrast, 16, 52);
  const sRelContrast = ramp(medRelContrast, 0.24, 0.52);
  const sClean = ramp(cleanFrac, 0.42, 0.85);
  const sStrong = 0.5 + 0.5 * ramp(strongFrac, 0.25, 0.72);
  const sSym = 1 - ramp(medSym, 0.22, 0.70);
  const sWideSym = 1 - ramp(medWideSym, 0.28, 0.80);
  const sShoulder = 1 - ramp(medShoulder, 0.05, 0.18);
  const sEdgeSym = 0.45 + 0.55 * ramp(medEdgeSym, 0.30, 0.68);
  const sDipole = 1 - ramp(medDipole, 0.30, 0.65);
  const sWidth = 1 - ramp(widthMad, 0.22, 0.52);
  const sColor = 1 - ramp(colorSpread, 16, 48);
  const sClutter = (1 - ramp(effParallelClutter, 0.10, 0.34)) * (1 - 0.65 * ramp(effBgParallel, 0.28, 0.68));
  const sAspect = ramp(aspect, 12, 36);
  const sSmooth = 1 - ramp(sharpKinks, 0.5, 2.5) * 0.5 - ramp(turnDensity, 1.8, 3.2) * 0.30;

  let score =
    (0.15 * sContrast +
      0.15 * sRelContrast +
      0.16 * sClean +
      0.12 * sSym +
      0.15 * sWideSym +
      0.06 * sDipole +
      0.05 * sWidth +
      0.04 * sColor +
      0.12 * sAspect) *
    (0.35 + 0.65 * clamp01(sClutter)) *
    (0.40 + 0.60 * sShoulder) *
    (0.55 + 0.45 * sWideSym) *
    (0.75 + 0.25 * sStrong) *
    sEdgeSym *
    clamp01(sSmooth);

  // Border-exiting lines and very long spans score higher; short stubs and interior object strokes are penalized.
  if (effBorderEnds === 2) score = Math.min(1, score + 0.18);
  else if (effBorderEnds === 1 && length >= maxDim * 0.16) score = Math.min(1, score + 0.09);
  else if (effBorderEnds === 1) score -= 0.06;
  else if (length < maxDim * 0.16) score -= 0.28;
  else if (length < maxDim * 0.34) score -= 0.18;
  else if (aspect < 34) score -= 0.10;

  if (sameThingEnds === 2) score -= 0.36;
  else if (sameThingEnds === 1 && borderEnds === 0) score -= 0.24;
  else if (sameThingEnds === 1) score -= 0.08;

  if (perpJunctions >= 2) score -= 0.32;
  else if (perpJunctions === 1 && borderEnds === 0) score -= 0.20;

  if (isRigidAxisAligned && borderEnds === 0) score -= 0.20;
  else if (isRigidAxisAligned && borderEnds === 1 && medWidth >= 10 && aspect < 24) score -= 0.35;
  else if (isRigidAxisAligned && borderEnds === 1 && aspect < 38) score -= 0.10;

  score = clamp01(score);
  if (score < 0.18) return null;

  const outSpacing = Math.max(6, Math.min(24, length / 90));
  const outPts = calmLine(evenPoints(pts, outSpacing, false), false, 2);
  const outWidths = outPts.map(() => Math.round(medWidth * 10) / 10);
  const outLen = polylineLength(outPts);
  const gapScale = length > 0 ? outLen / length : 1;
  const scaledRawGaps: [number, number][] = rawGaps.map(([a, b]) => [a * gapScale, b * gapScale]);
  const gaps = scaledRawGaps.length > 0
    ? refineOcclusionGaps(image, outPts, scaledRawGaps, medWidth, medContrast, meanL, meanA, meanB)
    : [];
  const mid = outPts[outPts.length >> 1]!;
  const medBgL = bgMidLs.length > 0 ? medianOf(bgMidLs) : meanL;
  const lumDelta = meanL - medBgL;
  const polarity: -1 | 0 | 1 = Math.abs(lumDelta) >= medContrast * 0.35 ? (lumDelta < 0 ? -1 : 1) : 0;

  return {
    find: {
      id: `cable-${index}`,
      points: outPts,
      widths: outWidths,
      width: Math.round(medWidth * 10) / 10,
      length: Math.round(outLen),
      score,
      ...(gaps.length > 0 ? { gaps } : {}),
    },
    angle,
    midX: mid.x,
    midY: mid.y,
    straightness,
    borderEnds,
    medContrast,
    polarity,
    meanColor: [meanL, meanA, meanB],
  };
}

function distToPolyline(p: CablePoint, pts: readonly CablePoint[]): number {
  let best = Infinity;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1]!, b = pts[i]!;
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? clamp01(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2) : 0;
    const d = Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
    if (d < best) best = d;
  }
  return best;
}

/** Suppresses duplicate detections and cast-shadow echoes running alongside a stronger cable, without merging nearby parallel wires. */
function deduplicate(candidates: EvaluatedCable[]): EvaluatedCable[] {
  const sorted = [...candidates].sort((a, b) => b.find.score - a.find.score);
  const kept: EvaluatedCable[] = [];
  for (const cand of sorted) {
    let dup = false;
    for (const prev of kept) {
      const sameWireThresh = Math.max(5, (cand.find.width + prev.find.width) * 0.70);
      const isCastShadow = cand.polarity !== 0 && prev.polarity !== 0
        && cand.polarity !== prev.polarity
        && cand.medContrast < prev.medContrast * 0.78;
      const thresh = isCastShadow ? Math.max(12, (cand.find.width + prev.find.width) * 1.6) : sameWireThresh;
      let nearCount = 0;
      const sampleStep = Math.max(1, Math.floor(cand.find.points.length / 20));
      let total = 0;
      for (let i = 0; i < cand.find.points.length; i += sampleStep) {
        total += 1;
        if (distToPolyline(cand.find.points[i]!, prev.find.points) <= thresh) nearCount += 1;
      }
      if (total > 0 && nearCount / total >= 0.42) {
        dup = true;
        break;
      }
    }
    if (!dup) kept.push(cand);
  }
  return kept;
}

/**
 * Penalizes "one of many alike" architectural / texture families (wood grain, railings,
 * ribbed vases, blinds, floorboards, tile grids, bicycle spokes) while sparing 2-4 power lines.
 */
function penalizeAlikeGroups(candidates: EvaluatedCable[], maxDim: number): EvaluatedCable[] {
  if (candidates.length < 3) return candidates;
  const penalties = new Float32Array(candidates.length);

  for (let i = 0; i < candidates.length; i += 1) {
    const ci = candidates[i]!;
    let closeParallel = 0;
    let broadParallelInterior = 0;
    let perpAlike = 0;
    let localClusterInterior = 0;

    for (let j = 0; j < candidates.length; j += 1) {
      if (i === j) continue;
      const cj = candidates[j]!;
      const angDiff = Math.min(Math.abs(ci.angle - cj.angle), Math.PI - Math.abs(ci.angle - cj.angle));
      const colDiff = Math.hypot(
        ci.meanColor[0] - cj.meanColor[0],
        ci.meanColor[1] - cj.meanColor[1],
        ci.meanColor[2] - cj.meanColor[2],
      );
      const wRatio = Math.max(ci.find.width, cj.find.width) / Math.max(1, Math.min(ci.find.width, cj.find.width));
      const midDist = Math.hypot(cj.midX - ci.midX, cj.midY - ci.midY);

      if (angDiff < 0.20 && wRatio < 2.4 && colDiff < 65) {
        const nx = -Math.sin(ci.angle), ny = Math.cos(ci.angle);
        const perpDist = Math.abs((cj.midX - ci.midX) * nx + (cj.midY - ci.midY) * ny);
        if (perpDist < Math.max(36, ci.find.width * 9)) closeParallel += 1;
        if (ci.borderEnds === 0 && cj.borderEnds === 0 && perpDist < maxDim * 0.25) broadParallelInterior += 1;
      } else if (Math.abs(angDiff - Math.PI / 2) < 0.20 && wRatio < 2.5 && colDiff < 65) {
        const dMid = distToPolyline({ x: ci.midX, y: ci.midY }, cj.find.points);
        const dMidRev = distToPolyline({ x: cj.midX, y: cj.midY }, ci.find.points);
        if (Math.min(dMid, dMidRev) < Math.max(ci.find.length, cj.find.length) * 0.65) perpAlike += 1;
      }

      if (ci.borderEnds === 0 && cj.borderEnds === 0 && ci.find.length < maxDim * 0.28 && cj.find.length < maxDim * 0.28 && midDist < maxDim * 0.16) {
        localClusterInterior += 1;
      }
    }

    if (ci.borderEnds >= 1) {
      if (closeParallel >= 5) penalties[i] = Math.max(penalties[i]!, 0.55);
    } else {
      if (closeParallel >= 2) penalties[i] = Math.max(penalties[i]!, 0.42);
    }
    if (broadParallelInterior >= 3) penalties[i] = Math.max(penalties[i]!, 0.55);
    if (localClusterInterior >= 3) penalties[i] = Math.max(penalties[i]!, 0.50);
    if (perpAlike >= 2 && ci.straightness > 0.985) penalties[i] = Math.max(penalties[i]!, 0.48);
    else if (perpAlike >= 1 && ci.straightness > 0.992 && ci.borderEnds === 0) penalties[i] = Math.max(penalties[i]!, 0.30);
  }

  return candidates
    .map((c, idx) => {
      const p = penalties[idx]!;
      return p <= 0 ? c : { ...c, find: { ...c.find, score: clamp01(c.find.score - p) } };
    })
    .filter((c) => c.find.score >= 0.20);
}

/**
 * Finds cables, power lines, cords and strings in `image`.
 * Each returned find carries a `score` in [0, 1]; moving the UI certainty slider filters
 * `finds` by `leastCableScore(certainty)` without re-running detection.
 */
export function findCables(image: CableImage): CableSearch {
  if (image.width < 64 || image.height < 64) return { finds: [] };
  const work = buildWorkImage(image);
  const field = computeRidgeField(work);
  const traced = traceSegments(field);
  const bridged = bridgeSegments(traced, work);

  const minRoughWork = Math.max(work.w, work.h) * (MIN_LENGTH_FRAC * 0.72);
  const shortlist = bridged
    .filter((s) => polylineLength(s.points) >= minRoughWork)
    .sort((a, b) => polylineLength(b.points) * b.meanResp * b.meanResp - polylineLength(a.points) * a.meanResp * a.meanResp)
    .slice(0, 48);

  const evaluated: EvaluatedCable[] = [];
  for (let i = 0; i < shortlist.length; i += 1) {
    const res = evaluateCandidate(image, field, shortlist[i]!, i);
    if (res) evaluated.push(res);
  }

  const unique = deduplicate(evaluated);
  const filtered = penalizeAlikeGroups(unique, Math.max(image.width, image.height));
  const top = filtered
    .sort((a, b) => b.find.score - a.find.score)
    .slice(0, MAX_CABLES)
    .sort((a, b) => Math.floor(a.midY / Math.max(1, image.height / 8)) - Math.floor(b.midY / Math.max(1, image.height / 8)) || a.midX - b.midX)
    .map((c, idx) => ({ ...c.find, id: `cable-${idx + 1}` }));

  return { finds: top };
}
