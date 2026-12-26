import { fillSmooth } from '@/lib/fill/smoothFill';
import { FILL_HOLE, FILL_IGNORED, fillTexture } from '@/lib/fill/textureFill';
import type { TextureFillNative } from '@/lib/fill/textureFillWasm';
import { applyHomography, type Homography } from '@/lib/homography';
import { cleanSpeckPatch } from '@/lib/specks/cleanSpecks';
import type { SpeckFind } from '@/lib/specks/findSpecks';
import { planSpeckPatches } from '@/lib/specks/speckPatches';
import type { Point } from '@/model/types';
import { findFold } from '@/tools/paint/healShade';

import type { DetectedScratch, RestoreImage } from './restoreTypes';

/**
 * Finds long scratches and paper folds in an old print (and repairs both the thin crack and any soft fold shade
 * beside it). Uses a 12-orientation matched cross-profile ridge detector with normal-tolerant tangent sampling
 * (catching thin diagonal and curved emulsion scratches over bright sky while rejecting wide specular bars, cables,
 * and ribs), then re-centers every trace onto the true crack peak before running fold-shade evening and texture fill.
 */

const DETECT_MAX_EDGE = 1600;
/** 12 orientations (15° steps) so thin 1-px diagonal and gently curved scratches stay centered on their tangent. */
const ORIENTATIONS = Array.from({ length: 12 }, (_, k) => {
  const theta = (k * Math.PI) / 12;
  return { tx: Math.cos(theta), ty: Math.sin(theta), nx: -Math.sin(theta), ny: Math.cos(theta) };
});
/** Minimum scratch chord length as a share of the image's longer edge. */
const MIN_LENGTH_SHARE = 0.065;

function downscaleForScratches(image: RestoreImage): { readonly img: RestoreImage; readonly scale: number } {
  const longest = Math.max(image.width, image.height);
  if (longest <= DETECT_MAX_EDGE) return { img: image, scale: 1 };
  const scale = DETECT_MAX_EDGE / longest;
  const width = Math.max(64, Math.round(image.width * scale));
  const height = Math.max(64, Math.round(image.height * scale));
  const data = new Uint8Array(width * height * 4);
  const sx = image.width / width;
  const sy = image.height / height;
  const maxX = image.width - 1;
  const maxY = image.height - 1;
  for (let y = 0; y < height; y += 1) {
    const fy = Math.max(0, Math.min(maxY, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(maxY, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < width; x += 1) {
      const fx = Math.max(0, Math.min(maxX, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(maxX, x0 + 1);
      const wx = fx - x0;
      const w00 = (1 - wx) * (1 - wy);
      const w10 = wx * (1 - wy);
      const w01 = (1 - wx) * wy;
      const w11 = wx * wy;
      const i00 = (y0 * image.width + x0) * 4;
      const i10 = (y0 * image.width + x1) * 4;
      const i01 = (y1 * image.width + x0) * 4;
      const i11 = (y1 * image.width + x1) * 4;
      const to = (y * width + x) * 4;
      data[to] = Math.round(image.data[i00]! * w00 + image.data[i10]! * w10 + image.data[i01]! * w01 + image.data[i11]! * w11);
      data[to + 1] = Math.round(image.data[i00 + 1]! * w00 + image.data[i10 + 1]! * w10 + image.data[i01 + 1]! * w01 + image.data[i11 + 1]! * w11);
      data[to + 2] = Math.round(image.data[i00 + 2]! * w00 + image.data[i10 + 2]! * w10 + image.data[i01 + 2]! * w01 + image.data[i11 + 2]! * w11);
      data[to + 3] = Math.round(image.data[i00 + 3]! * w00 + image.data[i10 + 3]! * w10 + image.data[i01 + 3]! * w01 + image.data[i11 + 3]! * w11);
    }
  }
  return { img: { width, height, data }, scale };
}

/**
 * 12-orientation narrow-ridge detector:
 * measures brightness elevation against BOTH perpendicular flanks at d = 3 and d = 5 px (rejecting flat-topped wide
 * cables, lamp arms, bottle reflections, and fluted ribs where d = 3 stays bright), with ±1 px normal tolerance at
 * ±2.5 px along the tangent so thin curved sky scratches never slip off the grid.
 */
function ridgeMap(
  img: RestoreImage,
  luma: Float32Array,
): { readonly strength: Float32Array; readonly angle: Float32Array; readonly thickness: Float32Array } {
  const { width: w, height: h, data } = img;
  const total = w * h;
  const bestStrength = new Float32Array(total);
  const bestAngle = new Float32Array(total);
  const bestThick = new Float32Array(total);
  const pad = 8;

  const dirs = ORIENTATIONS.map(({ tx, ty, nx, ny }) => {
    const u1 = Math.round(ny) * w + Math.round(nx);
    const tA = Math.round(ty * 2.5) * w + Math.round(tx * 2.5);
    const tB = Math.round(-ty * 2.5) * w + Math.round(-tx * 2.5);
    return {
      angle: Math.atan2(ny, nx),
      tA0: tA,
      tAp: tA + u1,
      tAm: tA - u1,
      tB0: tB,
      tBp: tB + u1,
      tBm: tB - u1,
      l3: Math.round(ny * 3) * w + Math.round(nx * 3),
      r3: Math.round(-ny * 3) * w + Math.round(-nx * 3),
      l5: Math.round(ny * 5) * w + Math.round(nx * 5),
      r5: Math.round(-ny * 5) * w + Math.round(-nx * 5),
      l7: Math.round(ny * 7) * w + Math.round(nx * 7),
      r7: Math.round(-ny * 7) * w + Math.round(-nx * 7),
    };
  });

  for (let y = pad; y < h - pad; y += 1) {
    const row = y * w;
    for (let x = pad; x < w - pad; x += 1) {
      const idx = row + x;
      if (data[idx * 4 + 3]! < 250) continue;
      const cVal = luma[idx]!;
      // Exposed paper emulsion scratches & crease cracks are bright and low-chroma.
      if (cVal < 168) continue;
      const r = data[idx * 4]!;
      const g = data[idx * 4 + 1]!;
      const b = data[idx * 4 + 2]!;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (chroma > 46 && chroma > cVal * 0.24) continue;

      let maxScore = 0;
      let winAngle = 0;
      let winThick = 1.5;

      for (let d = 0; d < dirs.length; d += 1) {
        const dir = dirs[d]!;
        const cA = Math.max(luma[idx + dir.tA0]!, luma[idx + dir.tAp]!, luma[idx + dir.tAm]!);
        const cB = Math.max(luma[idx + dir.tB0]!, luma[idx + dir.tBp]!, luma[idx + dir.tBm]!);
        const lineVal = Math.min(cVal, (cA + cB) * 0.5);
        if (Math.abs(cA - cVal) > 42 || Math.abs(cB - cVal) > 42) continue;

        const fl3 = luma[idx + dir.l3]!;
        const fr3 = luma[idx + dir.r3]!;
        const fl5 = luma[idx + dir.l5]!;
        const fr5 = luma[idx + dir.r5]!;
        const fl7 = luma[idx + dir.l7]!;
        const fr7 = luma[idx + dir.r7]!;

        const d3L = lineVal - fl3;
        const d3R = lineVal - fr3;
        const m3 = Math.min(d3L, d3R);
        const d5L = lineVal - fl5;
        const d5R = lineVal - fr5;
        const m5 = Math.min(d5L, d5R);
        const m7 = Math.min(lineVal - fl7, lineVal - fr7);

        const localMin = cVal >= 218 ? 10 : cVal >= 195 ? 12.5 : 16;
        // Allow hysteresis follow pixels down to 7.0 on very bright ridges (cVal >= 215) so tapering sky scratches
        // trace cleanly without dragging faint noise tails into `filterFalseTraces`.
        const followMin = cVal >= 215 ? 7.0 : localMin;
        let ridgeContrast = 0;
        let thick = 1.5;
        let leftF = fl3;
        let rightF = fr3;
        if (m3 >= followMin && m5 >= followMin * 0.68) {
          ridgeContrast = m3;
          thick = 1.5;
        } else if (m3 >= localMin * 0.30 && m5 >= localMin * 1.05 && m7 >= localMin * 0.78) {
          // Slightly wider crease crack (~3-5 px, e.g. paper fold), still requires clear drop already by d=3 so wide cables/tubes fail.
          ridgeContrast = m5;
          thick = 2.05;
          leftF = fl5;
          rightF = fr5;
        } else {
          continue;
        }

        const flankDiff = Math.abs(leftF - rightF);
        const maxDiff = Math.max(d3L, d3R, d5L, d5R);
        // Allow asymmetric flanks for paper folds where one side casts a soft shadow.
        if (flankDiff > maxDiff * 1.10 + 28) continue;

        const flIdx = (idx + dir.l5) * 4;
        const frIdx = (idx + dir.r5) * 4;
        const sChromaL = Math.max(data[flIdx]!, data[flIdx + 1]!, data[flIdx + 2]!) - Math.min(data[flIdx]!, data[flIdx + 1]!, data[flIdx + 2]!);
        const sChromaR = Math.max(data[frIdx]!, data[frIdx + 1]!, data[frIdx + 2]!) - Math.min(data[frIdx]!, data[frIdx + 1]!, data[frIdx + 2]!);
        if (chroma > Math.max(sChromaL, sChromaR) + 14) continue;

        if (ridgeContrast > maxScore) {
          maxScore = ridgeContrast;
          winAngle = dir.angle;
          winThick = thick;
        }
      }

      if (maxScore > 0) {
        bestStrength[idx] = maxScore;
        bestAngle[idx] = winAngle;
        bestThick[idx] = winThick;
      }
    }
  }

  // Non-maximum suppression along normal (±1 and ±2 px) so traces lock onto the crack centerline.
  const nms = new Float32Array(total);
  for (let y = pad; y < h - pad; y += 1) {
    const row = y * w;
    for (let x = pad; x < w - pad; x += 1) {
      const idx = row + x;
      const v = bestStrength[idx]!;
      if (v <= 0) continue;
      const nx = Math.cos(bestAngle[idx]!);
      const ny = Math.sin(bestAngle[idx]!);
      const nx1 = Math.round(nx);
      const ny1 = Math.round(ny);
      const nx2 = Math.round(nx * 2);
      const ny2 = Math.round(ny * 2);
      const a1 = bestStrength[(y + ny1) * w + (x + nx1)]!;
      const b1 = bestStrength[(y - ny1) * w + (x - nx1)]!;
      const a2 = bestStrength[(y + ny2) * w + (x + nx2)]!;
      const b2 = bestStrength[(y - ny2) * w + (x - nx2)]!;
      if (v >= a1 && v >= b1 && v >= a2 * 0.96 && v >= b2 * 0.96) nms[idx] = v;
    }
  }
  return { strength: nms, angle: bestAngle, thickness: bestThick };
}

interface RawTrace {
  readonly points: Point[];
  readonly thickness: number;
  readonly bright: boolean;
  readonly meanScore: number;
  readonly angle: number;
  readonly length: number;
}

/** Resample a polyline to ~`stepPx` pixel spacing. */
function resamplePolyline(points: readonly Point[], stepPx: number): Point[] {
  if (points.length <= 1) return [...points];
  const out: Point[] = [points[0]!];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(dist / stepPx));
    for (let k = 1; k <= steps; k += 1) {
      const t = k / steps;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

/**
 * Snap every point of a traced polyline onto the true local brightness peak along its normal,
 * then gently smooth lateral offsets so wobble and scale-up never drift the fill mask off the crack.
 */
function recenterPointsOnPeak(
  luma: Float32Array,
  w: number,
  h: number,
  points: readonly Point[],
  searchRadius: number,
): Point[] {
  if (points.length < 3) return [...points];
  const shifts = new Float32Array(points.length);
  const normals: Point[] = [];
  const win = Math.max(2, Math.min(8, Math.floor(points.length / 8)));

  for (let i = 0; i < points.length; i += 1) {
    const pA = points[Math.max(0, i - win)]!;
    const pB = points[Math.min(points.length - 1, i + win)]!;
    const len = Math.hypot(pB.x - pA.x, pB.y - pA.y) || 1;
    const nx = -(pB.y - pA.y) / len;
    const ny = (pB.x - pA.x) / len;
    normals.push({ x: nx, y: ny });

    const cur = points[i]!;
    let bestShift = 0;
    let bestScore = -Infinity;
    for (let s = -searchRadius; s <= searchRadius; s += 0.5) {
      const sx = Math.round(cur.x + nx * s);
      const sy = Math.round(cur.y + ny * s);
      if (sx < 1 || sy < 1 || sx >= w - 1 || sy >= h - 1) continue;
      // Favor peak brightness with tiny quadratic tie-breaker toward 0 when flat.
      const v = luma[sy * w + sx]! - Math.abs(s) * 0.25;
      if (v > bestScore) {
        bestScore = v;
        bestShift = s;
      }
    }
    shifts[i] = bestShift;
  }

  // Median-filter shifts over a 5-point window so single-pixel crossings/specks never yank the centerline.
  const smooth = new Float32Array(points.length);
  const buf: number[] = [];
  for (let i = 0; i < points.length; i += 1) {
    buf.length = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(points.length - 1, i + 2); j += 1) buf.push(shifts[j]!);
    buf.sort((a, b) => a - b);
    smooth[i] = buf[buf.length >> 1]!;
  }

  return points.map((p, i) => ({
    x: Math.max(1, Math.min(w - 2, p.x + normals[i]!.x * smooth[i]!)),
    y: Math.max(1, Math.min(h - 2, p.y + normals[i]!.y * smooth[i]!)),
  }));
}

/** Trace smooth 1-D scratch/fold chains, bridging small intersections up to 10 px along the tangent. */
function traceRidges(
  strength: Float32Array,
  normalAngle: Float32Array,
  thickness: Float32Array,
  luma: Float32Array,
  w: number,
  h: number,
  bright: boolean,
): RawTrace[] {
  const visited = new Uint8Array(w * h);
  const seedThreshold = 13.0;
  const followThreshold = 7.0;
  const minLength = Math.max(64, Math.round(Math.max(w, h) * MIN_LENGTH_SHARE));

  const seeds: number[] = [];
  for (let i = 0; i < strength.length; i += 1) {
    if (strength[i]! >= seedThreshold) seeds.push(i);
  }
  seeds.sort((a, b) => strength[b]! - strength[a]!);

  const traces: RawTrace[] = [];

  const stepFrom = (startIdx: number, dirSign: 1 | -1): { readonly chain: number[]; readonly gaps: number } => {
    const chain: number[] = [];
    let gaps = 0;
    let cur = startIdx;
    let tx = -Math.sin(normalAngle[cur]!) * dirSign;
    let ty = Math.cos(normalAngle[cur]!) * dirSign;
    for (let iter = 0; iter < 2200; iter += 1) {
      const cx = cur % w;
      const cy = (cur - cx) / w;
      let bestNext = -1;
      let bestVal = 0;
      let bestDist = 0;
      for (let dist = 2; dist <= 10; dist += 1) {
        const lateral = dist <= 3 ? 2 : 3;
        for (let off = -lateral; off <= lateral; off += 1) {
          const nx = Math.round(cx + tx * dist - ty * off * 0.7);
          const ny = Math.round(cy + ty * dist + tx * off * 0.7);
          if (nx < 4 || ny < 4 || nx >= w - 4 || ny >= h - 4) continue;
          const next = ny * w + nx;
          if (visited[next]) continue;
          const s = strength[next]!;
          if (s < followThreshold) continue;
          const ntx = -Math.sin(normalAngle[next]!);
          const nty = Math.cos(normalAngle[next]!);
          const align = Math.abs(tx * ntx + ty * nty);
          if (align < 0.74) continue;
          const score = (s * align) / (1 + (dist - 2) * 0.42 + Math.abs(off) * 0.25);
          if (score > bestVal) { bestVal = score; bestNext = next; bestDist = dist; }
        }
        if (bestNext >= 0 && dist >= 2) break;
      }
      if (bestNext < 0) break;
      const bx = bestNext % w;
      const by = (bestNext - bx) / w;
      const ddx = bx - cx;
      const ddy = by - cy;
      const stepLen = Math.hypot(ddx, ddy);
      if (stepLen < 0.5) break;
      if (bestDist > 3) gaps += bestDist - 2;
      tx = tx * 0.72 + (ddx / stepLen) * 0.28;
      ty = ty * 0.72 + (ddy / stepLen) * 0.28;
      const norm = Math.hypot(tx, ty) || 1;
      tx /= norm; ty /= norm;
      for (let vy = Math.max(0, by - 1); vy <= Math.min(h - 1, by + 1); vy += 1) {
        for (let vx = Math.max(0, bx - 1); vx <= Math.min(w - 1, bx + 1); vx += 1) visited[vy * w + vx] = 1;
      }
      chain.push(bestNext);
      cur = bestNext;
    }
    return { chain, gaps };
  };

  for (const seed of seeds) {
    if (visited[seed]) continue;
    const sx = seed % w;
    const sy = (seed - sx) / w;
    for (let vy = Math.max(0, sy - 1); vy <= Math.min(h - 1, sy + 1); vy += 1) {
      for (let vx = Math.max(0, sx - 1); vx <= Math.min(w - 1, sx + 1); vx += 1) visited[vy * w + vx] = 1;
    }
    const backRes = stepFrom(seed, -1);
    const fwdRes = stepFrom(seed, 1);
    const full = [...backRes.chain.reverse(), seed, ...fwdRes.chain];
    const totalGaps = backRes.gaps + fwdRes.gaps;
    if (full.length < 14) continue;

    const rawPts: Point[] = [];
    let totalLen = 0;
    let sumThick = 0;
    let sumScore = 0;
    let stepX = full[0]! % w;
    let stepY = (full[0]! - stepX) / w;
    let lastPtX = stepX;
    let lastPtY = stepY;
    rawPts.push({ x: stepX + 0.5, y: stepY + 0.5 });
    for (let i = 1; i < full.length; i += 1) {
      const px = full[i]! % w;
      const py = (full[i]! - px) / w;
      totalLen += Math.hypot(px - stepX, py - stepY);
      stepX = px;
      stepY = py;
      sumThick += thickness[full[i]!]!;
      sumScore += strength[full[i]!]!;
      if (Math.hypot(px - lastPtX, py - lastPtY) >= 4 || i === full.length - 1) {
        rawPts.push({ x: px + 0.5, y: py + 0.5 });
        lastPtX = px;
        lastPtY = py;
      }
    }
    if (totalLen < minLength || rawPts.length < 5) continue;

    const pts = recenterPointsOnPeak(luma, w, h, rawPts, 3);
    const start = pts[0]!;
    const end = pts[pts.length - 1]!;
    const chord = Math.hypot(end.x - start.x, end.y - start.y);
    if (chord < minLength || chord < totalLen * 0.85) continue;

    let sharpTurns = 0;
    for (let i = 1; i < pts.length - 1; i += 1) {
      const ax = pts[i]!.x - pts[i - 1]!.x;
      const ay = pts[i]!.y - pts[i - 1]!.y;
      const bx = pts[i + 1]!.x - pts[i]!.x;
      const by = pts[i + 1]!.y - pts[i]!.y;
      const denom = Math.hypot(ax, ay) * Math.hypot(bx, by);
      if (denom > 1 && (ax * bx + ay * by) / denom < 0.80) sharpTurns += 1;
    }
    if (sharpTurns > Math.max(1, pts.length * 0.06)) continue;

    if (totalGaps > totalLen * 0.28) continue;

    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    traces.push({
      points: pts,
      thickness: Math.max(1.4, sumThick / full.length),
      bright,
      meanScore: sumScore / full.length,
      angle,
      length: totalLen,
    });
  }

  return traces;
}

/** Distance from point `p` to the infinite line passing through `a` and `b`. */
function pointToLineDistance(p: Point, a: Point, b: Point): number {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-4) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs((b.y - a.y) * p.x - (b.x - a.x) * p.y + b.x * a.y - b.y * a.x) / len;
}

/** Merge fragments that are truly collinear and end-to-end adjacent (never stitches parallel ribs side-by-side!). */
function mergeCollinearTraces(traces: readonly RawTrace[]): RawTrace[] {
  const used = new Uint8Array(traces.length);
  const out: RawTrace[] = [];
  for (let i = 0; i < traces.length; i += 1) {
    if (used[i]) continue;
    let cur = traces[i]!;
    used[i] = 1;
    let merged = true;
    while (merged) {
      merged = false;
      for (let j = 0; j < traces.length; j += 1) {
        if (used[j]) continue;
        const other = traces[j]!;
        if (other.bright !== cur.bright) continue;
        if (Math.abs(Math.sin(cur.angle - other.angle)) > 0.22) continue;

        const cStart = cur.points[0]!;
        const cEnd = cur.points[cur.points.length - 1]!;
        const oStart = other.points[0]!;
        const oEnd = other.points[other.points.length - 1]!;
        const cPrev = cur.points[Math.max(0, cur.points.length - 4)]!;
        const cNext = cur.points[Math.min(cur.points.length - 1, 3)]!;

        const pairs = [
          { gap: Math.hypot(cEnd.x - oStart.x, cEnd.y - oStart.y), perp: pointToLineDistance(oStart, cPrev, cEnd), pts: [...cur.points, ...other.points] },
          { gap: Math.hypot(cEnd.x - oEnd.x, cEnd.y - oEnd.y), perp: pointToLineDistance(oEnd, cPrev, cEnd), pts: [...cur.points, ...[...other.points].reverse()] },
          { gap: Math.hypot(cStart.x - oEnd.x, cStart.y - oEnd.y), perp: pointToLineDistance(oEnd, cNext, cStart), pts: [...other.points, ...cur.points] },
          { gap: Math.hypot(cStart.x - oStart.x, cStart.y - oStart.y), perp: pointToLineDistance(oStart, cNext, cStart), pts: [...[...other.points].reverse(), ...cur.points] },
        ];
        const best = pairs.reduce((a, b) => (b.gap < a.gap ? b : a));
        if (best.gap >= 44 || best.perp > 7) continue;

        const p0 = best.pts[0]!;
        const p1 = best.pts[best.pts.length - 1]!;
        const mergedChord = Math.hypot(p1.x - p0.x, p1.y - p0.y);
        const curChord = Math.hypot(cEnd.x - cStart.x, cEnd.y - cStart.y);
        const otherChord = Math.hypot(oEnd.x - oStart.x, oEnd.y - oStart.y);
        const mergedLen = cur.length + other.length + best.gap;
        if (mergedChord <= Math.max(curChord, otherChord) + 6) continue;
        if (mergedChord < mergedLen * 0.84) continue;

        cur = {
          points: best.pts,
          thickness: (cur.thickness + other.thickness) * 0.5,
          bright: cur.bright,
          meanScore: (cur.meanScore * cur.length + other.meanScore * other.length) / (cur.length + other.length),
          angle: Math.atan2(p1.y - p0.y, p1.x - p0.x),
          length: mergedLen,
        };
        used[j] = 1;
        merged = true;
      }
    }
    out.push(cur);
  }
  return out;
}

/** Reject architectural lines, parallel families (waves, blinds, ribs, spokes), border piping, and specular highlights. */
function filterFalseTraces(traces: readonly RawTrace[], luma: Float32Array, w: number, h: number): RawTrace[] {
  const longEdge = Math.max(w, h);
  return traces.filter((trace) => {
    const start = trace.points[0]!;
    const end = trace.points[trace.points.length - 1]!;
    const chord = Math.hypot(end.x - start.x, end.y - start.y);
    if (chord < longEdge * MIN_LENGTH_SHARE) return false;
    // Reject thick bars/cables/ribs that slip past narrow-ridge thresholds.
    if (trace.thickness > 2.25) return false;

    const sinA = Math.abs(Math.sin(trace.angle));
    const cosA = Math.abs(Math.cos(trace.angle));
    const axisAligned = Math.min(sinA, cosA) < 0.055; // within ~3.1° of horizontal or vertical
    if (axisAligned && chord < longEdge * 0.28) return false;

    // Reject lines in parallel/clustered families (waves on ocean, railing bars, wooden floor planks, vase flutes).
    let nearCompany = 0;
    const mid = trace.points[trace.points.length >> 1]!;
    for (const other of traces) {
      if (other === trace) continue;
      const om = other.points[other.points.length >> 1]!;
      const dist = Math.hypot(om.x - mid.x, om.y - mid.y);
      const sameAngle = Math.abs(Math.sin(trace.angle - other.angle)) < 0.18;
      if (sameAngle && dist < longEdge * 0.18) nearCompany += 1;
    }
    if (nearCompany >= 2) return false;

    // Reject border-hugging low-brightness seams/piping (e.g., cushion edge right on image rim).
    let edgePoints = 0;
    const edgeBandX = w * 0.025;
    const edgeBandY = h * 0.025;
    const spineLumas: number[] = [];
    for (const p of trace.points) {
      if (p.x < edgeBandX || p.x > w - edgeBandX || p.y < edgeBandY || p.y > h - edgeBandY) edgePoints += 1;
      const ix = Math.min(w - 1, Math.max(0, Math.round(p.x)));
      const iy = Math.min(h - 1, Math.max(0, Math.round(p.y)));
      spineLumas.push(luma[iy * w + ix]!);
    }
    spineLumas.sort((a, b) => a - b);
    const medLuma = spineLumas[spineLumas.length >> 1]!;
    const p90Luma = spineLumas[Math.floor(spineLumas.length * 0.9)]!;
    if (medLuma < 185 && p90Luma < 212) return false;
    if (edgePoints > trace.points.length * 0.55 && p90Luma < 222) return false;

    // Cross-profile verification along the traced spine:
    let calmCount = 0;
    let strongCount = 0;
    let narrowCount = 0;
    let totalSamples = 0;
    const farFlankDiffs: number[] = [];
    const peakContrasts: number[] = [];
    const flankNear = Math.max(4, Math.round(trace.thickness * 2.4 + 1));
    const flankFar = flankNear + 4;
    const flankRim = Math.max(17, flankFar + 8);
    for (let i = 1; i < trace.points.length - 1; i += 1) {
      const prev = trace.points[i - 1]!;
      const cur = trace.points[i]!;
      const next = trace.points[i + 1]!;
      const len = Math.hypot(next.x - prev.x, next.y - prev.y) || 1;
      const nx = -(next.y - prev.y) / len;
      const ny = (next.x - prev.x) / len;
      const cx = Math.round(cur.x);
      const cy = Math.round(cur.y);
      if (cx < flankFar + 2 || cy < flankFar + 2 || cx >= w - flankFar - 2 || cy >= h - flankFar - 2) continue;
      totalSamples += 1;

      let cVal = luma[cy * w + cx]!;
      for (const s of [-1, 1]) {
        const v = luma[Math.round(cy + ny * s) * w + Math.round(cx + nx * s)]!;
        if (v > cVal) cVal = v;
      }
      const l1 = luma[Math.round(cy + ny * flankNear) * w + Math.round(cx + nx * flankNear)]!;
      const l2 = luma[Math.round(cy + ny * flankFar) * w + Math.round(cx + nx * flankFar)]!;
      const r1 = luma[Math.round(cy - ny * flankNear) * w + Math.round(cx - nx * flankNear)]!;
      const r2 = luma[Math.round(cy - ny * flankFar) * w + Math.round(cx - nx * flankFar)]!;
      const minD = Math.min(cVal - l1, cVal - r1);
      peakContrasts.push(minD);
      if (cx >= flankRim + 1 && cy >= flankRim + 1 && cx < w - flankRim - 1 && cy < h - flankRim - 1) {
        const lf = luma[Math.round(cy + ny * flankRim) * w + Math.round(cx + nx * flankRim)]!;
        const rf = luma[Math.round(cy - ny * flankRim) * w + Math.round(cx - nx * flankRim)]!;
        farFlankDiffs.push(Math.abs(lf - rf));
      }
      const minThresh = cVal >= 220 ? 7.5 : 12.5;
      if (minD >= minThresh) strongCount += 1;
      // Scale calmness limit gently with ridge contrast so bright +70 scratches on textured pavement survive.
      const calmLimit = Math.max(14, minD * 0.30);
      if (Math.abs(l1 - l2) < calmLimit && Math.abs(r1 - r2) < calmLimit) calmCount += 1;
      const narrowLimit = Math.max(8, minD * 0.45);
      if (Math.abs(l1 - l2) < narrowLimit && Math.abs(r1 - r2) < narrowLimit) narrowCount += 1;
    }
    if (totalSamples < 5) return false;
    // Reject specular rims on object-to-background boundaries (e.g. mug lip separating dark coffee from bright wall):
    // a real scratch or paper fold returns to the same scene tone further out, whereas a step rim stays mismatched!
    if (farFlankDiffs.length >= 4 && peakContrasts.length >= 4) {
      farFlankDiffs.sort((a, b) => a - b);
      peakContrasts.sort((a, b) => a - b);
      const medFarDiff = farFlankDiffs[farFlankDiffs.length >> 1]!;
      const medPeak = Math.max(1, peakContrasts[peakContrasts.length >> 1]!);
      if (medFarDiff > Math.max(26, medPeak * 0.85)) return false;
    }
    const isLongFold = chord >= longEdge * 0.16 && trace.meanScore >= 22;
    const isCalmSkyScratch = medLuma >= 224 && calmCount >= totalSamples * 0.88;
    if (strongCount < totalSamples * (isLongFold || isCalmSkyScratch ? 0.52 : 0.65)) return false;
    if (calmCount < totalSamples * (isLongFold ? 0.46 : 0.66)) return false;
    if (narrowCount < totalSamples * (isLongFold ? 0.46 : 0.64)) return false;

    // Short streaks (< 14% of image) must be strong, crisp, off-axis (rules out vertical specular glass reflections);
    // very bright thin scratches over dead-calm sky (medLuma >= 224, calm >= 88%) may have gentler contrast.
    if (chord < longEdge * 0.14) {
      if (Math.min(sinA, cosA) < 0.10) return false;
      const minShortScore = isCalmSkyScratch ? 10.5 : 20;
      if (trace.meanScore < minShortScore || calmCount < totalSamples * 0.82) return false;
    }

    return true;
  });
}

/** Detect long scratches and paper folds on a working image. */
export function detectLongScratches(source: RestoreImage): DetectedScratch[] {
  const { img } = downscaleForScratches(source);
  const { width: w, height: h, data } = img;
  if (Math.min(w, h) < 80) return [];
  const luma = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    luma[i] = 0.2126 * data[i * 4]! + 0.7152 * data[i * 4 + 1]! + 0.0722 * data[i * 4 + 2]!;
  }

  const brightMap = ridgeMap(img, luma);
  const raw = mergeCollinearTraces(traceRidges(brightMap.strength, brightMap.angle, brightMap.thickness, luma, w, h, true));
  const kept = filterFalseTraces(raw, luma, w, h)
    .sort((a, b) => b.length * b.meanScore - a.length * a.meanScore)
    .slice(0, 24);

  const spotImage = { width: w, height: h, data: new Uint8Array(data) };
  const refScale = Math.max(w, h) / 1400;
  // Probe narrow, medium, and wide ring radii so soft fold shadows of varying width all hit `findFold`'s sweet spot.
  const foldRadii = [
    Math.max(18, Math.min(36, Math.round(24 * refScale))),
    Math.max(22, Math.min(42, Math.round(30 * refScale))),
    Math.max(15, Math.min(28, Math.round(18 * refScale))),
  ];

  return kept.map((trace) => {
    const densePts = resamplePolyline(trace.points, 1);
    let hasFoldShade = false;
    if (densePts.length >= 260) {
      for (const rad of foldRadii) {
        try {
          const fold = findFold(spotImage, densePts, rad);
          if (fold?.evened) {
            hasFoldShade = true;
            break;
          }
        } catch {
          // Ignore fold-shade refusal on edge geometry.
        }
      }
    }
    return {
      points: trace.points,
      thickness: trace.thickness,
      bright: trace.bright,
      hasFoldShade,
      workingWidth: w,
      workingHeight: h,
    };
  });
}

function lumaOfImage(data: Uint8Array, w: number, h: number): Float32Array {
  const luma = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    luma[i] = 0.2126 * data[i * 4]! + 0.7152 * data[i * 4 + 1]! + 0.0722 * data[i * 4 + 2]!;
  }
  return luma;
}

/** Measure true bright-crack half-width along the recentered polyline so `FILL_HOLE` clears both flanks cleanly. */
function measureCrackHalfWidth(
  luma: Float32Array,
  w: number,
  h: number,
  pts: readonly Point[],
  minRadius: number,
  maxRadius: number,
): number {
  const halfWidths: number[] = [];
  const step = Math.max(1, Math.floor(pts.length / 40));
  const farDist = Math.min(28, Math.ceil(maxRadius * 2.2) + 4);
  for (let i = 1; i < pts.length - 1; i += step) {
    const prev = pts[Math.max(0, i - 2)]!;
    const cur = pts[i]!;
    const next = pts[Math.min(pts.length - 1, i + 2)]!;
    const len = Math.hypot(next.x - prev.x, next.y - prev.y) || 1;
    const nx = -(next.y - prev.y) / len;
    const ny = (next.x - prev.x) / len;
    const cx = Math.round(cur.x);
    const cy = Math.round(cur.y);
    if (cx < farDist + 1 || cy < farDist + 1 || cx >= w - farDist - 1 || cy >= h - farDist - 1) continue;
    const peak = luma[cy * w + cx]!;
    const bgL = luma[Math.round(cy + ny * farDist) * w + Math.round(cx + nx * farDist)]!;
    const bgR = luma[Math.round(cy - ny * farDist) * w + Math.round(cx - nx * farDist)]!;
    if (peak - Math.max(bgL, bgR) < 10) continue;

    let maxSide = minRadius;
    for (const [sign, bg] of [[1, bgL], [-1, bgR]] as const) {
      const thresh = bg + (peak - bg) * 0.22;
      let d = 1;
      while (d < maxRadius) {
        const sx = Math.round(cur.x + nx * sign * d);
        const sy = Math.round(cur.y + ny * sign * d);
        if (luma[sy * w + sx]! <= thresh) break;
        d += 1;
      }
      if (d > maxSide) maxSide = d;
    }
    halfWidths.push(maxSide);
  }
  if (halfWidths.length < 4) return minRadius;
  halfWidths.sort((a, b) => a - b);
  const p85 = halfWidths[Math.floor(halfWidths.length * 0.85)]!;
  return Math.max(minRadius, Math.min(maxRadius, p85 + 2.0));
}

/**
 * Even out soft paper-fold shade in overlapping strips along `densePts`, downsampling strips on high-MP photos so
 * diagonal folds on 24 MP+ images never blow up bbox memory or drop out above a fixed pixel ceiling.
 */
function applyFoldShadeInStrips(
  working: Uint8Array,
  changed: Uint8Array,
  w: number,
  h: number,
  densePts: readonly Point[],
  scale: number,
): void {
  if (densePts.length < 220) return;
  // Run `findFold` near ~1400-1600 px equivalent scale (matching `healShade`'s BESIDE=56 / PIECE=60 constants!),
  // then apply the smooth multiplicative shade ratios bilinearly at full resolution so 24 MP diagonal folds work
  // seamlessly with zero drop-outs and zero grain loss!
  const targetDs = Math.max(1, scale * (1600 / 1400));
  const workFoldRadius = 26;
  const fullPad = Math.ceil((workFoldRadius + 64) * targetDs);

  // Split ultra-long folds into overlapping polyline chunks (~1400 working px each) only when needed so every chunk
  // sees the whole fold context while staying well under 1.6M pixels per strip.
  const chunkTargetPts = Math.round(1400 * targetDs);
  const overlapPts = Math.round(280 * targetDs);
  const chunks: { readonly start: number; readonly end: number; readonly coreStart: number; readonly coreEnd: number }[] = [];
  if (densePts.length <= chunkTargetPts * 1.25) {
    chunks.push({ start: 0, end: densePts.length - 1, coreStart: 0, coreEnd: densePts.length - 1 });
  } else {
    const stride = Math.max(300, chunkTargetPts - overlapPts);
    for (let s = 0; s < densePts.length - 1; s += stride) {
      const e = Math.min(densePts.length - 1, s + chunkTargetPts);
      const coreStart = s === 0 ? 0 : s + Math.floor(overlapPts * 0.5);
      const coreEnd = e === densePts.length - 1 ? e : e - Math.floor(overlapPts * 0.5);
      chunks.push({ start: s, end: e, coreStart, coreEnd });
      if (e === densePts.length - 1) break;
    }
  }

  // Accumulate multiplicative shade factors across chunks (smoothly weighted in overlap regions) before applying once.
  const multSumR = new Float32Array(w * h);
  const multSumG = new Float32Array(w * h);
  const multSumB = new Float32Array(w * h);
  const weightSum = new Float32Array(w * h);
  let minTouchX = w;
  let minTouchY = h;
  let maxTouchX = 0;
  let maxTouchY = 0;

  for (const chunk of chunks) {
    const segPts = densePts.slice(chunk.start, chunk.end + 1);
    let minX = w;
    let minY = h;
    let maxX = 0;
    let maxY = 0;
    for (const p of segPts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const rx0 = Math.max(0, Math.floor(minX - fullPad));
    const ry0 = Math.max(0, Math.floor(minY - fullPad));
    const rx1 = Math.min(w, Math.ceil(maxX + fullPad));
    const ry1 = Math.min(h, Math.ceil(maxY + fullPad));
    const rw = rx1 - rx0;
    const rh = ry1 - ry0;
    if (rw < 32 || rh < 32) continue;

    // Ensure the working strip stays compact (~<= 1.6M px) by picking an appropriate downsample factor `ds`.
    const areaDs = Math.sqrt((rw * rh) / 1_600_000);
    const ds = Math.max(targetDs, areaDs > 1 ? areaDs : 1);
    const sw = Math.max(32, Math.round(rw / ds));
    const sh = Math.max(32, Math.round(rh / ds));
    const sx = rw / sw;
    const sy = rh / sh;

    const sub = new Uint8Array(sw * sh * 4);
    for (let y = 0; y < sh; y += 1) {
      const fy = Math.min(h - 1, ry0 + Math.floor((y + 0.5) * sy));
      for (let x = 0; x < sw; x += 1) {
        const fx = Math.min(w - 1, rx0 + Math.floor((x + 0.5) * sx));
        const from = (fy * w + fx) * 4;
        const to = (y * sw + x) * 4;
        sub[to] = working[from]!;
        sub[to + 1] = working[from + 1]!;
        sub[to + 2] = working[from + 2]!;
        sub[to + 3] = working[from + 3]!;
      }
    }

    const localPts = resamplePolyline(
      segPts.map((p) => ({ x: (p.x - rx0) / sx, y: (p.y - ry0) / sy })),
      1,
    );
    const foldRadBase = Math.max(18, Math.min(34, Math.round(24 * (scale / ds) * (1600 / 1400))));
    let fold: ReturnType<typeof findFold> = null;
    for (const rad of [foldRadBase, Math.round(foldRadBase * 1.25), Math.round(foldRadBase * 0.80)]) {
      try {
        const candidate = findFold({ width: sw, height: sh, data: sub }, localPts, Math.max(16, Math.min(38, rad)));
        if (candidate?.evened) {
          fold = candidate;
          break;
        }
      } catch {
        // Try next radius.
      }
    }
    if (!fold?.evened) continue;

    const ev = fold.evened.data;
    const er = fold.evened.rect;
    // Build smooth multiplicative ratios from `evened / sub` inside `er` so fine grain survives at any resolution.
    const ratioR = new Float32Array(er.w * er.h);
    const ratioG = new Float32Array(er.w * er.h);
    const ratioB = new Float32Array(er.w * er.h);
    const active = new Uint8Array(er.w * er.h);
    for (let y = 0; y < er.h; y += 1) {
      for (let x = 0; x < er.w; x += 1) {
        const si = ((er.y + y) * sw + (er.x + x)) * 4;
        const ri = y * er.w + x;
        const sr = sub[si]!;
        const sg = sub[si + 1]!;
        const sb = sub[si + 2]!;
        const dr = ev[si]!;
        const dg = ev[si + 1]!;
        const db = ev[si + 2]!;
        if (dr !== sr || dg !== sg || db !== sb) active[ri] = 1;
        ratioR[ri] = sr >= 8 ? Math.max(0.65, Math.min(1.55, dr / sr)) : 1;
        ratioG[ri] = sg >= 8 ? Math.max(0.65, Math.min(1.55, dg / sg)) : 1;
        ratioB[ri] = sb >= 8 ? Math.max(0.65, Math.min(1.55, db / sb)) : 1;
      }
    }

    // Determine chunk overlap fade along chunk axis (1 inside core, fading smoothly to 0 in overlap margins).
    const cStartPt = densePts[chunk.start]!;
    const cEndPt = densePts[chunk.end]!;
    const cAxisX = cEndPt.x - cStartPt.x;
    const cAxisY = cEndPt.y - cStartPt.y;
    const cAxisLen2 = Math.max(1, cAxisX * cAxisX + cAxisY * cAxisY);
    const fadeInFrac = chunk.start === 0 ? 0 : (chunk.coreStart - chunk.start) / Math.max(1, chunk.end - chunk.start);
    const fadeOutFrac = chunk.end === densePts.length - 1 ? 1 : (chunk.coreEnd - chunk.start) / Math.max(1, chunk.end - chunk.start);

    const fx0 = Math.max(rx0, Math.floor(rx0 + er.x * sx));
    const fy0 = Math.max(ry0, Math.floor(ry0 + er.y * sy));
    const fx1 = Math.min(rx1, Math.ceil(rx0 + (er.x + er.w) * sx));
    const fy1 = Math.min(ry1, Math.ceil(ry0 + (er.y + er.h) * sy));

    for (let y = fy0; y < fy1; y += 1) {
      const ly = (y + 0.5 - ry0) / sy - er.y - 0.5;
      const iy0 = Math.max(0, Math.min(er.h - 1, Math.floor(ly)));
      const iy1 = Math.min(er.h - 1, iy0 + 1);
      const wy = Math.max(0, Math.min(1, ly - iy0));
      for (let x = fx0; x < fx1; x += 1) {
        const lx = (x + 0.5 - rx0) / sx - er.x - 0.5;
        const ix0 = Math.max(0, Math.min(er.w - 1, Math.floor(lx)));
        const ix1 = Math.min(er.w - 1, ix0 + 1);
        const wx = Math.max(0, Math.min(1, lx - ix0));

        const i00 = iy0 * er.w + ix0;
        const i10 = iy0 * er.w + ix1;
        const i01 = iy1 * er.w + ix0;
        const i11 = iy1 * er.w + ix1;
        if (!active[i00] && !active[i10] && !active[i01] && !active[i11]) continue;

        const w00 = (1 - wx) * (1 - wy);
        const w10 = wx * (1 - wy);
        const w01 = (1 - wx) * wy;
        const w11 = wx * wy;
        const rM = ratioR[i00]! * w00 + ratioR[i10]! * w10 + ratioR[i01]! * w01 + ratioR[i11]! * w11;
        const gM = ratioG[i00]! * w00 + ratioG[i10]! * w10 + ratioG[i01]! * w01 + ratioG[i11]! * w11;
        const bM = ratioB[i00]! * w00 + ratioB[i10]! * w10 + ratioB[i01]! * w01 + ratioB[i11]! * w11;
        if (Math.abs(rM - 1) < 0.004 && Math.abs(gM - 1) < 0.004 && Math.abs(bM - 1) < 0.004) continue;

        let cw = 1;
        if (chunks.length > 1) {
          const t = ((x - cStartPt.x) * cAxisX + (y - cStartPt.y) * cAxisY) / cAxisLen2;
          if (fadeInFrac > 0 && t < fadeInFrac * 2) cw = Math.min(cw, Math.max(0.05, t / (fadeInFrac * 2)));
          if (fadeOutFrac < 1 && t > fadeOutFrac - (1 - fadeOutFrac)) {
            cw = Math.min(cw, Math.max(0.05, (1 - t) / Math.max(0.01, (1 - fadeOutFrac) * 2)));
          }
        }
        const gi = y * w + x;
        multSumR[gi] = multSumR[gi]! + rM * cw;
        multSumG[gi] = multSumG[gi]! + gM * cw;
        multSumB[gi] = multSumB[gi]! + bM * cw;
        weightSum[gi] = weightSum[gi]! + cw;
        if (x < minTouchX) minTouchX = x;
        if (x > maxTouchX) maxTouchX = x;
        if (y < minTouchY) minTouchY = y;
        if (y > maxTouchY) maxTouchY = y;
      }
    }
  }

  if (maxTouchX < minTouchX || maxTouchY < minTouchY) return;
  for (let y = minTouchY; y <= maxTouchY; y += 1) {
    for (let x = minTouchX; x <= maxTouchX; x += 1) {
      const gi = y * w + x;
      const wt = weightSum[gi]!;
      if (wt <= 0) continue;
      const at = gi * 4;
      const nr = Math.max(0, Math.min(255, Math.round(working[at]! * (multSumR[gi]! / wt))));
      const ng = Math.max(0, Math.min(255, Math.round(working[at + 1]! * (multSumG[gi]! / wt))));
      const nb = Math.max(0, Math.min(255, Math.round(working[at + 2]! * (multSumB[gi]! / wt))));
      if (nr !== working[at] || ng !== working[at + 1] || nb !== working[at + 2]) {
        working[at] = nr;
        working[at + 1] = ng;
        working[at + 2] = nb;
        changed[gi] = 255;
      }
    }
  }
}

/** Project scratch points from print working coords into target coords (linearly or via homography when angled). */
function projectScratchPoints(
  scratch: DetectedScratch,
  targetW: number,
  targetH: number,
  printToTarget: Homography | null,
): { readonly points: Point[]; readonly scale: number } {
  if (!printToTarget) {
    const sx = targetW / scratch.workingWidth;
    const sy = targetH / scratch.workingHeight;
    return {
      points: scratch.points.map((p) => ({ x: p.x * sx, y: p.y * sy })),
      scale: (sx + sy) * 0.5,
    };
  }
  const projected: Point[] = [];
  for (const p of scratch.points) {
    const mapped = applyHomography(printToTarget, {
      x: p.x / scratch.workingWidth,
      y: p.y / scratch.workingHeight,
    });
    if (mapped) projected.push(mapped);
  }
  if (projected.length < 2) return { points: projected, scale: 1 };
  const mid = scratch.points[scratch.points.length >> 1]!;
  const u = mid.x / scratch.workingWidth;
  const v = mid.y / scratch.workingHeight;
  const du = 1 / scratch.workingWidth;
  const dv = 1 / scratch.workingHeight;
  const p0 = applyHomography(printToTarget, { x: u, y: v });
  const px = applyHomography(printToTarget, { x: u + du, y: v });
  const py = applyHomography(printToTarget, { x: u, y: v + dv });
  const scale = p0 && px && py
    ? (Math.hypot(px.x - p0.x, px.y - p0.y) + Math.hypot(py.x - p0.x, py.y - p0.y)) * 0.5
    : 1;
  return { points: projected, scale: Math.max(0.25, scale) };
}

/**
 * Repair all scratches and folds into a sparse RGBA layer of `(target.width, target.height)`:
 * alpha = 255 only on repaired pixels, alpha = 0 everywhere else, so the untouched photo stays intact underneath.
 */
export function buildScratchesRepairLayer(
  target: RestoreImage,
  longScratches: readonly DetectedScratch[],
  speckScratches: readonly SpeckFind[],
  speckWorkingWidth: number,
  speckWorkingHeight: number,
  native: TextureFillNative | null = null,
  onProgress?: (fraction: number) => void,
  printToTarget: Homography | null = null,
  targetToPrint: Homography | null = null,
): Uint8Array {
  const { width: w, height: h, data: src } = target;
  const working = new Uint8Array(src);
  const changed = new Uint8Array(w * h);
  const totalJobs = longScratches.length + (speckScratches.length > 0 ? 1 : 0);
  let doneJobs = 0;

  let luma = longScratches.length > 0 ? lumaOfImage(working, w, h) : null;

  for (const scratch of longScratches) {
    const { points: rawScaled, scale } = projectScratchPoints(scratch, w, h, printToTarget);
    if (rawScaled.length < 2) {
      doneJobs += 1;
      continue;
    }

    // Extend endpoints slightly by 5*scale px so tapering scratch tips disappear cleanly.
    const scaledPts = [...rawScaled];
    const p0 = scaledPts[0]!;
    const p1 = scaledPts[1]!;
    const l0 = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1;
    scaledPts[0] = {
      x: Math.max(1, Math.min(w - 2, p0.x - ((p1.x - p0.x) / l0) * 5 * scale)),
      y: Math.max(1, Math.min(h - 2, p0.y - ((p1.y - p0.y) / l0) * 5 * scale)),
    };
    const pn = scaledPts[scaledPts.length - 1]!;
    const pm = scaledPts[scaledPts.length - 2]!;
    const ln = Math.hypot(pn.x - pm.x, pn.y - pm.y) || 1;
    scaledPts[scaledPts.length - 1] = {
      x: Math.max(1, Math.min(w - 2, pn.x + ((pn.x - pm.x) / ln) * 5 * scale)),
      y: Math.max(1, Math.min(h - 2, pn.y + ((pn.y - pm.y) / ln) * 5 * scale)),
    };

    // Re-center the polyline directly on the true bright crack peak in target pixels.
    const recenterSearch = Math.max(4, Math.min(14, Math.ceil(4.5 * scale)));
    let centeredPts = recenterPointsOnPeak(luma!, w, h, resamplePolyline(scaledPts, Math.max(2, Math.round(3 * scale))), recenterSearch);

    // 1. Even out any soft paper-fold shade beside the crease FIRST (works at any resolution via strips!).
    if (scratch.hasFoldShade) {
      const denseForFold = resamplePolyline(centeredPts, 1);
      applyFoldShadeInStrips(working, changed, w, h, denseForFold, scale);
      // Refresh luma and re-center once more on the shade-evened pixels so the white crack sits dead center!
      luma = lumaOfImage(working, w, h);
      centeredPts = recenterPointsOnPeak(luma, w, h, centeredPts, Math.max(3, Math.ceil(3 * scale)));
    }

    // 2. Measure true crack width along the centered spine so `FILL_HOLE` clears both flanks and never copies crack pixels!
    const minCrackRadius = Math.max(2.6, Math.ceil(scratch.thickness * scale * 1.5) + 1.6);
    const maxCrackRadius = Math.max(minCrackRadius + 2, Math.ceil(minCrackRadius * 2.1));
    const crackRadius = measureCrackHalfWidth(luma!, w, h, centeredPts, minCrackRadius, maxCrackRadius);

    // 3. Inpaint the crack in segments, marking the rest of the scratch inside each patch as FILL_IGNORED so adjacent
    // unhealed crack pixels are never copied back into the hole.
    let segStart = 0;
    const segTargetLen = Math.max(180, Math.round(180 * scale));
    while (segStart < centeredPts.length - 1) {
      let segLen = 0;
      let segEnd = segStart + 1;
      while (segEnd < centeredPts.length - 1 && segLen < segTargetLen) {
        segLen += Math.hypot(centeredPts[segEnd]!.x - centeredPts[segEnd - 1]!.x, centeredPts[segEnd]!.y - centeredPts[segEnd - 1]!.y);
        segEnd += 1;
      }
      let sx0 = w;
      let sy0 = h;
      let sx1 = 0;
      let sy1 = 0;
      for (let i = segStart; i <= segEnd; i += 1) {
        const p = centeredPts[i]!;
        if (p.x < sx0) sx0 = p.x;
        if (p.x > sx1) sx1 = p.x;
        if (p.y < sy0) sy0 = p.y;
        if (p.y > sy1) sy1 = p.y;
      }
      const margin = Math.max(32, Math.ceil(crackRadius * 5.5));
      const px0 = Math.max(0, Math.floor(sx0 - margin));
      const py0 = Math.max(0, Math.floor(sy0 - margin));
      const px1 = Math.min(w, Math.ceil(sx1 + margin));
      const py1 = Math.min(h, Math.ceil(sy1 + margin));
      const pw = px1 - px0;
      const ph = py1 - py0;
      if (pw >= 8 && ph >= 8 && pw * ph <= 1_600_000) {
        const patch = new Uint8ClampedArray(pw * ph * 4);
        for (let y = 0; y < ph; y += 1) {
          const from = ((py0 + y) * w + px0) * 4;
          patch.set(working.subarray(from, from + pw * 4), y * pw * 4);
        }
        const state = new Uint8Array(pw * ph);
        let holeCount = 0;
        const r2 = (crackRadius + 0.8) * (crackRadius + 0.8);
        const ignoreR2 = (crackRadius + 2.2) * (crackRadius + 2.2);

        const paintSegment = (i: number, radiusSq: number, mark: number) => {
          const a = centeredPts[i]!;
          const b = centeredPts[i + 1]!;
          const rad = Math.sqrt(radiusSq);
          const bx0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - rad - 1) - px0);
          const bx1 = Math.min(pw - 1, Math.ceil(Math.max(a.x, b.x) + rad + 1) - px0);
          const by0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - rad - 1) - py0);
          const by1 = Math.min(ph - 1, Math.ceil(Math.max(a.y, b.y) + rad + 1) - py0);
          if (bx0 > bx1 || by0 > by1) return;
          const abx = b.x - a.x;
          const aby = b.y - a.y;
          const ab2 = Math.max(1e-6, abx * abx + aby * aby);
          for (let y = by0; y <= by1; y += 1) {
            const wy = py0 + y + 0.5;
            for (let x = bx0; x <= bx1; x += 1) {
              const wx = px0 + x + 0.5;
              const t = Math.max(0, Math.min(1, ((wx - a.x) * abx + (wy - a.y) * aby) / ab2));
              const dx = wx - (a.x + abx * t);
              const dy = wy - (a.y + aby * t);
              if (dx * dx + dy * dy <= radiusSq) {
                const idx = y * pw + x;
                if (mark === FILL_HOLE) {
                  if (patch[idx * 4 + 3]! === 255) {
                    if (state[idx] !== FILL_HOLE) { state[idx] = FILL_HOLE; holeCount += 1; }
                  } else {
                    state[idx] = FILL_IGNORED;
                  }
                } else if (state[idx] === 0) {
                  state[idx] = FILL_IGNORED;
                }
              }
            }
          }
        };

        // Mark adjacent unhealed continuation segments as FILL_IGNORED before rasterizing the hole.
        for (let i = segEnd; i < Math.min(centeredPts.length - 1, segEnd + 30); i += 1) {
          paintSegment(i, ignoreR2, FILL_IGNORED);
        }
        for (let i = segStart; i < segEnd; i += 1) {
          paintSegment(i, r2, FILL_HOLE);
        }

        if (holeCount > 0) {
          const filled = fillTexture({ width: pw, height: ph, data: patch }, state, { seed: 1, native })
            ?? fillSmooth({ width: pw, height: ph, data: patch }, state, { seed: 1, native });
          if (filled) {
            for (let y = 0; y < ph; y += 1) {
              for (let x = 0; x < pw; x += 1) {
                const idx = y * pw + x;
                if (state[idx] !== FILL_HOLE) continue;
                const dIdx = ((py0 + y) * w + (px0 + x)) * 4;
                working[dIdx] = filled[idx * 4]!;
                working[dIdx + 1] = filled[idx * 4 + 1]!;
                working[dIdx + 2] = filled[idx * 4 + 2]!;
                changed[(py0 + y) * w + (px0 + x)] = 255;
              }
            }
          }
        }
      }
      segStart = segEnd;
    }
    doneJobs += 1;
    onProgress?.(doneJobs / Math.max(1, totalJobs));
  }

  if (speckScratches.length > 0) {
    const scaledMasks = scaleSpeckMasks(speckScratches, speckWorkingWidth, speckWorkingHeight, w, h, printToTarget, targetToPrint);
    const plans = planSpeckPatches(scaledMasks, w, h);
    for (const plan of plans) {
      const { x, y, w: sw, h: sh } = plan.surround;
      const surround = new Uint8Array(sw * sh * 4);
      for (let row = 0; row < sh; row += 1) {
        const from = ((y + row) * w + x) * 4;
        surround.set(working.subarray(from, from + sw * 4), row * sw * 4);
      }
      const cleaned = cleanSpeckPatch(plan, surround, scaledMasks, native);
      if (!cleaned) continue;
      for (let row = 0; row < plan.rect.h; row += 1) {
        for (let col = 0; col < plan.rect.w; col += 1) {
          if (!plan.mask[row * plan.rect.w + col]) continue;
          const sIdx = (row * plan.rect.w + col) * 4;
          const dIdx = ((plan.rect.y + row) * w + (plan.rect.x + col)) * 4;
          working[dIdx] = cleaned[sIdx]!;
          working[dIdx + 1] = cleaned[sIdx + 1]!;
          working[dIdx + 2] = cleaned[sIdx + 2]!;
          changed[(plan.rect.y + row) * w + (plan.rect.x + col)] = 255;
        }
      }
    }
    doneJobs += 1;
    onProgress?.(1);
  }

  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    if (!changed[i]) continue;
    const at = i * 4;
    out[at] = working[at]!;
    out[at + 1] = working[at + 1]!;
    out[at + 2] = working[at + 2]!;
    out[at + 3] = 255;
  }
  return out;
}

/**
 * Scale or projectively map speck/scratch masks from print working resolution to target resolution.
 * When `printToTarget` & `targetToPrint` are provided (angled print), every speck mask maps accurately into the
 * active `angleStrength` frame (including unrectified `angleStrength = 0`!).
 */
export function scaleSpeckMasks(
  finds: readonly SpeckFind[],
  fromW: number,
  fromH: number,
  toW: number,
  toH: number,
  printToTarget: Homography | null = null,
  targetToPrint: Homography | null = null,
): readonly { readonly left: number; readonly top: number; readonly width: number; readonly height: number; readonly mask: Uint8Array }[] {
  if (!printToTarget || !targetToPrint) {
    if (fromW === toW && fromH === toH) return finds;
    const sx = toW / fromW;
    const sy = toH / fromH;
    return finds.map((find) => {
      const left = Math.max(0, Math.floor(find.left * sx));
      const top = Math.max(0, Math.floor(find.top * sy));
      const right = Math.min(toW, Math.ceil((find.left + find.width) * sx));
      const bottom = Math.min(toH, Math.ceil((find.top + find.height) * sy));
      const width = Math.max(1, right - left);
      const height = Math.max(1, bottom - top);
      const mask = new Uint8Array(width * height);
      for (let y = 0; y < height; y += 1) {
        const fy = Math.min(find.height - 1, Math.max(0, Math.floor((top + y + 0.5) / sy - find.top)));
        for (let x = 0; x < width; x += 1) {
          const fx = Math.min(find.width - 1, Math.max(0, Math.floor((left + x + 0.5) / sx - find.left)));
          mask[y * width + x] = find.mask[fy * find.width + fx]!;
        }
      }
      return { left, top, width, height, mask };
    });
  }

  const out: { readonly left: number; readonly top: number; readonly width: number; readonly height: number; readonly mask: Uint8Array }[] = [];
  for (const find of finds) {
    const u0 = find.left / fromW;
    const v0 = find.top / fromH;
    const u1 = (find.left + find.width) / fromW;
    const v1 = (find.top + find.height) / fromH;
    const corners = [
      applyHomography(printToTarget, { x: u0, y: v0 }),
      applyHomography(printToTarget, { x: u1, y: v0 }),
      applyHomography(printToTarget, { x: u1, y: v1 }),
      applyHomography(printToTarget, { x: u0, y: v1 }),
    ].filter((pt): pt is Point => pt !== null);
    if (corners.length === 0) continue;
    let minX = toW;
    let minY = toH;
    let maxX = 0;
    let maxY = 0;
    for (const c of corners) {
      if (c.x < minX) minX = c.x;
      if (c.x > maxX) maxX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.y > maxY) maxY = c.y;
    }
    const left = Math.max(0, Math.floor(minX) - 1);
    const top = Math.max(0, Math.floor(minY) - 1);
    const right = Math.min(toW, Math.ceil(maxX) + 1);
    const bottom = Math.min(toH, Math.ceil(maxY) + 1);
    const width = right - left;
    const height = bottom - top;
    if (width <= 0 || height <= 0) continue;

    const mask = new Uint8Array(width * height);
    let any = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const uv = applyHomography(targetToPrint, { x: left + x + 0.5, y: top + y + 0.5 });
        if (!uv) continue;
        const fx = Math.floor(uv.x * fromW - find.left);
        const fy = Math.floor(uv.y * fromH - find.top);
        if (fx < 0 || fy < 0 || fx >= find.width || fy >= find.height) continue;
        const v = find.mask[fy * find.width + fx]!;
        if (v) {
          mask[y * width + x] = v;
          any = 1;
        }
      }
    }
    if (any) out.push({ left, top, width, height, mask });
  }
  return out;
}
