/**
 * Steady Lasso: moves a roughly drawn closed freehand outline onto clear photo edges nearby (up to ~12 screen px),
 * leaves low-contrast or ambiguous stretches as drawn, and works at view zoom first then once at full size on 24 MP.
 */
import type { Compositor } from '@/engine/Compositor';
import { applyFeatherRadius, rasterizePolygon, type PointShape, type Selection, type SelectionCombineMode } from '@/model/Selection';
import type { Document as EditorDocument } from '@/model/Document';
import { evenPoints, snapToEdge, snapToLine, type HandPhoto, type HandPoint } from '@/lib/hand/snapPath';
import { rectAround, type HandRect } from '@/lib/hand/shape';
import { useEditorStore } from '@/state/editorStore';
import { startSteadyLassoMorph } from './steadyOverlay';

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/** Default screen-pixel search reach for Steady Lasso. */
export const STEADY_LASSO_REACH_SCREEN_PX = 12;
const FULL_SIZE_SINGLE_READ_MAX_PIXELS = 1_600_000;
const CHUNK_STATIONS = 180;
const CHUNK_OVERLAP = 18;
const STATION_STEP = 2;

export interface SteadyLassoResult {
  readonly points: HandPoint[];
  readonly weights: Float32Array;
  readonly moved: number;
  readonly maxMove: number;
  readonly snappedFraction: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Perceptual OKLab-like triple (same space as `snapPath.ts`). */
function sampleEyeColor(photo: HandPhoto, x: number, y: number, out: Float32Array, at: number): void {
  const { width, height, data } = photo;
  const fx = clamp(x - 0.5, 0, width - 1.001);
  const fy = clamp(y - 0.5, 0, height - 1.001);
  const x0 = fx | 0;
  const y0 = fy | 0;
  const tx = fx - x0;
  const ty = fy - y0;
  const row = y0 * width;
  const a = (row + x0) * 4;
  const b = a + 4;
  const c = a + width * 4;
  const d = c + 4;
  const wa = (1 - tx) * (1 - ty);
  const wb = tx * (1 - ty);
  const wc = (1 - tx) * ty;
  const wd = tx * ty;
  const r = LINEAR[data[a]!]! * wa + LINEAR[data[b]!]! * wb + LINEAR[data[c]!]! * wc + LINEAR[data[d]!]! * wd;
  const g = LINEAR[data[a + 1]!]! * wa + LINEAR[data[b + 1]!]! * wb + LINEAR[data[c + 1]!]! * wc + LINEAR[data[d + 1]!]! * wd;
  const bl = LINEAR[data[a + 2]!]! * wa + LINEAR[data[b + 2]!]! * wb + LINEAR[data[c + 2]!]! * wc + LINEAR[data[d + 2]!]! * wd;
  const L = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * bl);
  const M = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * bl);
  const S = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * bl);
  out[at] = 0.2105 * L + 0.7936 * M - 0.0041 * S;
  out[at + 1] = 2 * (1.978 * L - 2.4286 * M + 0.4506 * S);
  out[at + 2] = 2 * (0.0259 * L + 0.7828 * M - 0.8087 * S);
}

function unitNormals(stations: readonly HandPoint[], closed: boolean, span: number): HandPoint[] {
  const n = stations.length;
  const pick = (i: number) => stations[closed ? ((i % n) + n) % n : clamp(i, 0, n - 1)]!;
  return stations.map((_, i) => {
    let dx = 0;
    let dy = 0;
    for (let k = 1; k <= span; k += 1) {
      const a = pick(i - k);
      const b = pick(i + k);
      dx += b.x - a.x;
      dy += b.y - a.y;
    }
    const len = Math.hypot(dx, dy) || 1;
    return { x: -dy / len, y: dx / len };
  });
}

function dist3(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  return Math.hypot(ax - bx, ay - by, az - bz);
}

/**
 * Snaps a closed freehand lasso onto nearby clear edges using `snapToEdge` (and `snapToLine` for thin drawn borders
 * where both sides share the same ground). Every station obeys a closest-edge barrier (never leaping past a crisp
 * nearby boundary onto a distant shadow or pattern), step SNR, polarity consistency, and outlier median filtering
 * so uncertain stretches stay as drawn and the outline never degrades onto a worse edge.
 */
export function snapClosedLasso(
  photo: HandPhoto,
  rough: readonly HandPoint[],
  options: { readonly reach?: number; readonly closed?: boolean; readonly stationStep?: number } = {},
): SteadyLassoResult | null {
  const closed = options.closed ?? true;
  const reach = clamp(Math.round(options.reach ?? STEADY_LASSO_REACH_SCREEN_PX), 2, 24);
  const step = Math.max(STATION_STEP, Math.round(options.stationStep ?? STATION_STEP));
  if (rough.length < 3) return null;

  const base = evenPoints(rough, step, closed);
  const n = base.length;
  if (n < 6) return null;

  const edgeResult = snapToEdge(photo, base, { closed, reach });
  const edgePts = edgeResult.points;
  const normals = unitNormals(base, closed, 6);

  // Sample perceptual color band across `base` so every station verifies step contrast, SNR, polarity, and barriers.
  // `sideSpan = 2` keeps closely spaced parallel edges (cast shadows, narrow rims, window mullions) distinct.
  const sideSpan = 2;
  const refSpan = 5;
  const half = reach + sideSpan + refSpan + 2;
  const k = half * 2 + 1;
  const rawBand = new Float32Array(n * k * 3);
  for (let i = 0; i < n; i += 1) {
    const p = base[i]!;
    const nm = normals[i]!;
    for (let o = 0; o < k; o += 1) {
      sampleEyeColor(photo, p.x + nm.x * (o - half), p.y + nm.y * (o - half), rawBand, (i * k + o) * 3);
    }
  }
  const band = new Float32Array(rawBand.length);
  for (let i = 0; i < n; i += 1) {
    const iPrev = closed ? (i - 1 + n) % n : Math.max(0, i - 1);
    const iNext = closed ? (i + 1) % n : Math.min(n - 1, i + 1);
    const baseRow = i * k * 3;
    const prevRow = iPrev * k * 3;
    const nextRow = iNext * k * 3;
    for (let c = 0; c < k * 3; c += 1) {
      band[baseRow + c] = rawBand[prevRow + c]! * 0.25 + rawBand[baseRow + c]! * 0.5 + rawBand[nextRow + c]! * 0.25;
    }
  }

  // Local interior and exterior references beyond reach, averaged along a neighborhood of stations.
  const near = new Float32Array(n * 3);
  const far = new Float32Array(n * 3);
  const stretch = 10;
  for (let i = 0; i < n; i += 1) {
    for (let c = 0; c < 3; c += 1) {
      let a = 0;
      let b = 0;
      let count = 0;
      for (let w = -stretch; w <= stretch; w += 2) {
        const j = closed ? ((i + w) % n + n) % n : clamp(i + w, 0, n - 1);
        for (let d = 0; d < refSpan; d += 1) {
          a += band[(j * k + d) * 3 + c]!;
          b += band[(j * k + k - 1 - d) * 3 + c]!;
          count += 1;
        }
      }
      near[i * 3 + c] = a / count;
      far[i * 3 + c] = b / count;
    }
  }

  const profileAt = (i: number, offset: number) => {
    const o = clamp(half + offset, sideSpan, k - 1 - sideSpan);
    let in0 = 0, in1 = 0, in2 = 0, out0 = 0, out1 = 0, out2 = 0;
    const weights = [0.62, 0.38];
    for (let d = 1; d <= sideSpan; d += 1) {
      const w = weights[d - 1]!;
      const ai = (i * k + o - d) * 3;
      const bi = (i * k + o + d) * 3;
      in0 += band[ai]! * w; in1 += band[ai + 1]! * w; in2 += band[ai + 2]! * w;
      out0 += band[bi]! * w; out1 += band[bi + 1]! * w; out2 += band[bi + 2]! * w;
    }
    let varIn = 0;
    let varOut = 0;
    for (let d = 1; d <= sideSpan; d += 1) {
      const ai = (i * k + o - d) * 3;
      const bi = (i * k + o + d) * 3;
      varIn += (band[ai]! - in0) ** 2 + (band[ai + 1]! - in1) ** 2 + (band[ai + 2]! - in2) ** 2;
      varOut += (band[bi]! - out0) ** 2 + (band[bi + 1]! - out1) ** 2 + (band[bi + 2]! - out2) ** 2;
    }
    const stdIn = Math.sqrt(varIn / sideSpan);
    const stdOut = Math.sqrt(varOut / sideSpan);
    const dx = in0 - out0;
    const dy = in1 - out1;
    const dz = in2 - out2;
    const jump = Math.hypot(dx, dy, dz);
    const snr = jump / (stdIn + stdOut + 0.02);
    const n0 = near[i * 3]!, n1 = near[i * 3 + 1]!, n2 = near[i * 3 + 2]!;
    const f0 = far[i * 3]!, f1 = far[i * 3 + 1]!, f2 = far[i * 3 + 2]!;
    const nx = n0 - f0, ny = n1 - f1, nz = n2 - f2;
    const sideGap = Math.hypot(nx, ny, nz);
    const polarity = jump > 1e-4 && sideGap > 0.03 ? (dx * nx + dy * ny + dz * nz) / (jump * sideGap) : 0;
    const dInNear = dist3(in0, in1, in2, n0, n1, n2);
    const dOutNear = dist3(out0, out1, out2, n0, n1, n2);
    const dInFar = dist3(in0, in1, in2, f0, f1, f2);
    const dOutFar = dist3(out0, out1, out2, f0, f1, f2);
    const sideMatch = (dOutNear - dInNear + dInFar - dOutFar) / (2 * Math.max(0.05, jump));
    return { jump, snr, polarity, sideGap, sideMatch, dInNear, dOutNear, dInFar, dOutFar };
  };

  // Detect orientation of `normals`: for a closed polygon in screen coords (y down),
  // `unitNormals` (-dy, dx) points INSIDE when clockwise (signedArea2 > 0) and OUTSIDE when CCW (signedArea2 < 0).
  let signedArea2 = 0;
  for (let i = 0; i < n; i += 1) {
    const a = base[i]!;
    const b = base[(i + 1) % n]!;
    signedArea2 += a.x * b.y - b.x * a.y;
  }
  const insideIsNear = signedArea2 < 0;

  const isSideConsistent = (p: ReturnType<typeof profileAt>, d: number): boolean => {
    // Only guard outward leaps past the immediate cursor neighborhood (> 4 px outward):
    // stops leaping onto cast shadows or napkins while letting a crisp rim right near the cursor catch cleanly.
    const movingFarOutward = insideIsNear ? d > 4 : d < -4;
    if (!movingFarOutward) return true;
    const dInnerToObj = insideIsNear ? p.dInNear : p.dOutFar;
    const dOuterToObj = insideIsNear ? p.dOutNear : p.dInFar;
    return dInnerToObj <= dOuterToObj + 0.035 && p.sideMatch >= -0.05;
  };

  const isClearBarrier = (mid: ReturnType<typeof profileAt>): boolean =>
    // Catches both subtle low-noise edges (e.g. white sole on pale studio ground) and textured boundaries.
    (mid.jump >= 0.034 && mid.snr >= 1.85) || (mid.jump >= 0.052 && mid.snr >= 1.32);

  /** True if walking from 0 to `target` crosses a distinct intervening band (e.g. a dark cast shadow between plate and table). */
  const crossesShadowOrBand = (i: number, target: number): boolean => {
    if (Math.abs(target) < 4) return false;
    const dir = target > 0 ? 1 : -1;
    const cStart = (i * k + half) * 3;
    const cEnd = (i * k + clamp(half + target + dir, 0, k - 1)) * 3;
    for (let step = 1; step < Math.abs(target) - 1; step += 1) {
      const d = step * dir;
      const cm = (i * k + half + d) * 3;
      const dStart = dist3(band[cm]!, band[cm + 1]!, band[cm + 2]!, band[cStart]!, band[cStart + 1]!, band[cStart + 2]!);
      const dEnd = dist3(band[cm]!, band[cm + 1]!, band[cm + 2]!, band[cEnd]!, band[cEnd + 1]!, band[cEnd + 2]!);
      if (dStart > 0.14 && dEnd > 0.14) return true;
    }
    return false;
  };

  const chosenOffsets = new Float32Array(n);
  const rawWeights = new Float32Array(n);
  let weakCount = 0;

  for (let i = 0; i < n; i += 1) {
    const srcIdx = edgePts.length === n ? i : Math.min(edgePts.length - 1, Math.round((i * edgePts.length) / n));
    const snappedPt = edgePts[srcIdx]!;
    const p = base[i]!;
    const nm = normals[i]!;
    let disp = clamp((snappedPt.x - p.x) * nm.x + (snappedPt.y - p.y) * nm.y, -reach, reach);
    let dSnap = Math.round(disp);
    let prof = profileAt(i, dSnap);

    // Closest-edge barrier: scan outward from 0 (where the user drew) so a nearby crisp edge
    // (white-sole-on-mint, ceramic-rim-on-shadow, window frame) ALWAYS stops a leap onto a louder distant edge.
    let pulledToCloser = false;
    const snapBad = !isSideConsistent(prof, dSnap) || crossesShadowOrBand(i, dSnap);
    if (Math.abs(dSnap) >= 2 || snapBad) {
      const stepDir = dSnap >= 0 ? 1 : -1;
      const maxCheck = snapBad ? reach : Math.abs(dSnap) - 1;
      for (let dist = 0; dist <= maxCheck; dist += 1) {
        const candidates = dist === 0
          ? [0]
          : (snapBad || dist <= 6)
            ? [dist * stepDir, -dist * stepDir]
            : [dist * stepDir];
        for (const d of candidates) {
          if (Math.abs(d) > reach) continue;
          const mid = profileAt(i, d);
          if (!isClearBarrier(mid)) continue;
          if (!isSideConsistent(mid, d)) continue;
          if (Math.abs(d) >= 4 && crossesShadowOrBand(i, d)) continue;
          const before = profileAt(i, d - 1).jump;
          const after = profileAt(i, d + 1).jump;
          if (mid.jump >= before && mid.jump >= after) {
            const flankMin = Math.min(profileAt(i, clamp(d - 2, -reach, reach)).jump, profileAt(i, clamp(d + 2, -reach, reach)).jump);
            if (mid.jump < 0.11 && mid.jump < flankMin * 1.12) continue;
            const bend = before - 2 * mid.jump + after;
            const sub = Math.abs(bend) > 1e-6 ? clamp(0.5 * (before - after) / bend, -0.5, 0.5) : 0;
            disp = d + sub;
            dSnap = d;
            prof = mid;
            pulledToCloser = true;
            break;
          }
        }
        if (pulledToCloser) break;
      }
      if (snapBad && !pulledToCloser) {
        disp = 0;
        dSnap = 0;
      }
    }

    // Peak sharpness: reject smooth curved-surface shading ramps where gradient stays flat over +-2 px.
    const flankMin = Math.min(profileAt(i, clamp(dSnap - 2, -reach, reach)).jump, profileAt(i, clamp(dSnap + 2, -reach, reach)).jump);
    const peakRatio = prof.jump / Math.max(0.015, flankMin);
    const wPeak = prof.jump >= 0.14 ? 1 : smoothstep(1.06, 1.38, peakRatio);

    const wJump = prof.snr >= 1.85 ? smoothstep(0.03, 0.065, prof.jump) : smoothstep(0.045, 0.095, prof.jump);
    const wSnr = smoothstep(1.05, 1.75, prof.snr);
    const wSide = isSideConsistent(prof, dSnap) && !crossesShadowOrBand(i, dSnap) ? 1 : 0;
    const wPol = pulledToCloser || prof.sideGap < 0.045 ? 1 : smoothstep(0.05, 0.35, prof.polarity);

    // When both sides beyond reach look similar (e.g. drawing across a uniform or folded region),
    // require a crisp, unmistakable step before pulling more than 2 px off the drawn path.
    const sameSurroundGuard = prof.sideGap >= 0.075 || Math.abs(disp) <= 2
      ? 1
      : smoothstep(0.105, 0.18, prof.jump) * smoothstep(1.55, 2.3, prof.snr);

    // Require strong clarity and matching polarity for longer leaps (> 2.5 px) so distant clutter or soft folds cannot pull the outline.
    const distFrac = Math.abs(disp) / reach;
    const longLeapGuard = Math.abs(disp) <= 2.5
      ? 1
      : smoothstep(0.085, 0.145, prof.jump) * smoothstep(1.4, 2.05, prof.snr) * (prof.sideGap < 0.05 ? 1 : smoothstep(0.18, 0.45, prof.polarity));
    const wReach = (1 - 0.35 * smoothstep(0.55, 1.0, distFrac)) * longLeapGuard * sameSurroundGuard;

    const weight = wJump * wSnr * wPol * wSide * wPeak * wReach;
    chosenOffsets[i] = disp;
    rawWeights[i] = weight;
    if (weight < 0.35) weakCount += 1;
  }

  // Thin-line fallback via `snapToLine`: handles printed borders or frames where both sides share the same color.
  if (weakCount >= n * 0.25) {
    const lineResult = snapToLine(photo, base, { closed, reach, widest: 7 });
    if (lineResult.sure >= 0.32 && lineResult.points.length === n) {
      for (let i = 0; i < n; i += 1) {
        if (rawWeights[i]! >= 0.35) continue;
        const w = lineResult.widths[i] ?? 8;
        if (w > 6) continue;
        const lp = lineResult.points[i]!;
        const p = base[i]!;
        const nm = normals[i]!;
        const disp = clamp((lp.x - p.x) * nm.x + (lp.y - p.y) * nm.y, -reach, reach);
        const o = clamp(half + Math.round(disp), 4, k - 5);
        const side = Math.max(2, Math.min(4, Math.ceil(w * 0.6) + 1));
        const ci = (i * k + o) * 3;
        const li = (i * k + o - side) * 3;
        const ri = (i * k + o + side) * 3;
        const dL = dist3(band[ci]!, band[ci + 1]!, band[ci + 2]!, band[li]!, band[li + 1]!, band[li + 2]!);
        const dR = dist3(band[ci]!, band[ci + 1]!, band[ci + 2]!, band[ri]!, band[ri + 1]!, band[ri + 2]!);
        const same = (band[ci]! - band[li]!) * (band[ci]! - band[ri]!)
          + (band[ci + 1]! - band[li + 1]!) * (band[ci + 1]! - band[ri + 1]!)
          + (band[ci + 2]! - band[li + 2]!) * (band[ci + 2]! - band[ri + 2]!);
        const both = same > 0 ? Math.min(dL, dR) : 0;
        const wLine = smoothstep(0.085, 0.16, both);
        if (wLine > rawWeights[i]!) {
          chosenOffsets[i] = disp;
          rawWeights[i] = wLine;
        }
      }
    }
  }

  // Smooth per-station weights along the loop so snapped stretches meet as-drawn stretches cleanly.
  let weights = rawWeights;
  for (let pass = 0; pass < 2; pass += 1) {
    const next = new Float32Array(n);
    const kernel = [0.15, 0.2, 0.3, 0.2, 0.15];
    for (let i = 0; i < n; i += 1) {
      let sum = 0;
      for (let t = -2; t <= 2; t += 1) {
        const j = closed ? ((i + t) % n + n) % n : clamp(i + t, 0, n - 1);
        sum += weights[j]! * kernel[t + 2]!;
      }
      next[i] = sum;
    }
    weights = next;
  }

  // Median-guard signed displacements over +-3 stations so an isolated clutter spike cannot tear away from neighbors.
  const effectiveOffsets = new Float32Array(n);
  for (let i = 0; i < n; i += 1) effectiveOffsets[i] = chosenOffsets[i]! * weights[i]!;
  const guardedOffsets = new Float32Array(n);
  const windowVals = new Float32Array(7);
  for (let i = 0; i < n; i += 1) {
    for (let t = -3; t <= 3; t += 1) {
      const j = closed ? ((i + t) % n + n) % n : clamp(i + t, 0, n - 1);
      windowVals[t + 3] = effectiveOffsets[j]!;
    }
    windowVals.sort();
    const med = windowVals[3]!;
    const raw = effectiveOffsets[i]!;
    guardedOffsets[i] = clamp(raw, med - 2.5, med + 2.5);
  }

  let totalMove = 0;
  let maxMove = 0;
  let snappedCount = 0;
  const points: HandPoint[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const d = guardedOffsets[i]!;
    const absD = Math.abs(d);
    totalMove += absD;
    if (absD > maxMove) maxMove = absD;
    if (weights[i]! >= 0.35) snappedCount += 1;
    points[i] = {
      x: clamp(base[i]!.x + normals[i]!.x * d, 0, photo.width),
      y: clamp(base[i]!.y + normals[i]!.y * d, 0, photo.height),
    };
  }

  const moved = totalMove / n;
  if (maxMove < 0.75 || moved < 0.2) return null;

  return { points, weights, moved, maxMove, snappedFraction: snappedCount / n };
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** Refines a stage-1 snapped closed loop once at full size, reading only bounded rects around the outline. */
async function refineClosedLassoFullSize(
  compositor: Compositor,
  document: EditorDocument,
  stage1Points: readonly HandPoint[],
  stage1Weights: Float32Array,
  fineReach: number,
  stationStep: number,
  isCurrent: () => boolean,
): Promise<HandPoint[] | null> {
  const margin = fineReach + 16;
  const fullRect = rectAround(stage1Points, margin, { width: document.width, height: document.height });
  if (!fullRect) return null;

  const mapWeight = (idx: number, total: number) => {
    if (stage1Weights.length === 0) return 1;
    const k = Math.min(stage1Weights.length - 1, Math.floor((idx * stage1Weights.length) / Math.max(1, total)));
    return stage1Weights[k]!;
  };

  if (fullRect.w * fullRect.h <= FULL_SIZE_SINGLE_READ_MAX_PIXELS) {
    const read = compositor.readCompositeRegionPixelsSrgb(document, fullRect);
    if (!read || !isCurrent()) return null;
    const localPts = stage1Points.map((p) => ({ x: p.x - fullRect.x, y: p.y - fullRect.y }));
    const refined = snapClosedLasso({ width: read.width, height: read.height, data: read.data }, localPts, {
      closed: true,
      reach: fineReach,
      stationStep,
    });
    if (!refined) return [...stage1Points];
    const base = evenPoints(localPts, stationStep, true);
    return refined.points.map((p, i) => {
      const keep = mapWeight(i, refined.points.length);
      const b = base[i] ?? p;
      return {
        x: clamp(fullRect.x + b.x + (p.x - b.x) * keep, 0, document.width),
        y: clamp(fullRect.y + b.y + (p.y - b.y) * keep, 0, document.height),
      };
    });
  }

  // Large 24 MP outline: refine chunk-by-chunk along the perimeter so we never read the interior pixels.
  const stations = evenPoints(stage1Points, Math.max(2, stationStep), true);
  const n = stations.length;
  const out: HandPoint[] = stations.map((p) => ({ ...p }));
  let lastYield = performance.now();

  for (let start = 0; start < n; start += CHUNK_STATIONS) {
    if (!isCurrent()) return null;
    const end = Math.min(n, start + CHUNK_STATIONS);
    const slice: HandPoint[] = [];
    for (let idx = start - CHUNK_OVERLAP; idx < end + CHUNK_OVERLAP; idx += 1) {
      slice.push(stations[((idx % n) + n) % n]!);
    }
    const chunkRect: HandRect | null = rectAround(slice, margin, { width: document.width, height: document.height });
    if (!chunkRect || chunkRect.w * chunkRect.h > FULL_SIZE_SINGLE_READ_MAX_PIXELS) continue;
    const read = compositor.readCompositeRegionPixelsSrgb(document, chunkRect);
    if (!read || !isCurrent()) return null;
    const localSlice = slice.map((p) => ({ x: p.x - chunkRect.x, y: p.y - chunkRect.y }));
    const refined = snapClosedLasso({ width: read.width, height: read.height, data: read.data }, localSlice, {
      closed: false,
      reach: fineReach,
      stationStep,
    });
    if (refined) {
      const total = refined.points.length;
      const sliceLen = slice.length;
      for (let k = start; k < end; k += 1) {
        const frac = (k - start + CHUNK_OVERLAP) / Math.max(1, sliceLen - 1);
        const rIdx = clamp(Math.round(frac * (total - 1)), 0, total - 1);
        const rp = refined.points[rIdx]!;
        const keep = mapWeight(k, n);
        const orig = stations[k]!;
        out[k] = {
          x: clamp(orig.x + (chunkRect.x + rp.x - orig.x) * keep, 0, document.width),
          y: clamp(orig.y + (chunkRect.y + rp.y - orig.y) * keep, 0, document.height),
        };
      }
    }
    if (performance.now() - lastYield > 12) {
      await yieldFrame();
      lastYield = performance.now();
    }
  }
  return out;
}

export interface SteadyLassoCommitParams {
  readonly compositor: Compositor;
  readonly documentBeforeCommit: EditorDocument;
  readonly documentAfterDrawn: EditorDocument;
  readonly drawnPoints: readonly PointShape[];
  readonly zoom: number;
  readonly featherRadius: number;
  readonly combineMode: SelectionCombineMode;
  readonly applySelection: (selection: Selection, mode: SelectionCombineMode, label: string) => void;
}

/**
 * Runs Steady Lasso edge snapping after the drawn outline has already committed as Step 1.
 * Commits the snapped outline as Step 2 ('Snap lasso to edge') so one Undo restores the drawn outline
 * and a second Undo removes the selection completely.
 */
export async function runSteadyLassoSnap(params: SteadyLassoCommitParams): Promise<boolean> {
  const { compositor, documentBeforeCommit, documentAfterDrawn, drawnPoints, zoom, featherRadius, combineMode, applySelection } = params;
  if (drawnPoints.length < 3 || compositor.isContextLost()) return false;

  const isCurrent = () => {
    const live = useEditorStore.getState();
    return live.document === documentAfterDrawn && !compositor.isContextLost();
  };

  // Let the drawn commit paint first so pointer-up never stalls on 24 MP.
  await yieldFrame();
  if (!isCurrent()) return false;

  const safeZoom = Math.max(0.05, zoom);
  // Exact 12 screen pixels mapped into document pixels at any zoom (zoomed in -> tighter, zoomed out -> wider).
  const reachPhoto = clamp(Math.round(STEADY_LASSO_REACH_SCREEN_PX / safeZoom), 3, 96);
  const scale = Math.max(1, 1 / safeZoom);
  const margin = reachPhoto + Math.ceil(18 * scale);
  const rect = rectAround(drawnPoints, margin, { width: documentBeforeCommit.width, height: documentBeforeCommit.height });
  if (!rect) return false;

  let finalPoints: HandPoint[] | null = null;

  if (scale > 1.35) {
    // Stage 1: match at the zoom the person sees (fast bounded GPU downsample readback).
    const maxPixels = Math.min(1_048_576, Math.max(16_384, Math.ceil((rect.w / scale) * (rect.h / scale))));
    const sampled = compositor.captureCompositeRectSample(
      documentBeforeCommit,
      { x: rect.x, y: rect.y, width: rect.w, height: rect.h },
      maxPixels,
    );
    if (!sampled || !isCurrent()) return false;
    const kx = rect.w / sampled.width;
    const ky = rect.h / sampled.height;
    const localDrawn = drawnPoints.map((p) => ({ x: (p.x - rect.x) / kx, y: (p.y - rect.y) / ky }));
    const stage1 = snapClosedLasso(
      { width: sampled.width, height: sampled.height, data: sampled.data },
      localDrawn,
      { closed: true, reach: STEADY_LASSO_REACH_SCREEN_PX },
    );
    if (!stage1 || !isCurrent()) return false;
    const stage1Doc = stage1.points.map((p) => ({
      x: clamp(rect.x + p.x * kx, 0, documentBeforeCommit.width),
      y: clamp(rect.y + p.y * ky, 0, documentBeforeCommit.height),
    }));

    // Stage 2: tighten once at full size strictly within +-scale+1 px around Stage 1 so fine detail locks cleanly.
    const fineReach = clamp(Math.ceil(Math.max(kx, ky)) + 1, 2, 6);
    const fineStep = Math.max(2, Math.round(Math.max(kx, ky) * 1.5));
    finalPoints = await refineClosedLassoFullSize(
      compositor,
      documentBeforeCommit,
      stage1Doc,
      stage1.weights,
      fineReach,
      fineStep,
      isCurrent,
    );
  } else {
    const refined = await refineClosedLassoFullSize(
      compositor,
      documentBeforeCommit,
      drawnPoints,
      new Float32Array(0),
      clamp(reachPhoto, 3, 16),
      STATION_STEP,
      isCurrent,
    );
    if (refined) {
      const base = evenPoints(drawnPoints, STATION_STEP, true);
      let maxDiff = 0;
      for (let i = 0; i < Math.min(base.length, refined.length); i += 1) {
        const d = Math.hypot(refined[i]!.x - base[i]!.x, refined[i]!.y - base[i]!.y);
        if (d > maxDiff) maxDiff = d;
      }
      finalPoints = maxDiff >= 0.75 ? refined : null;
    }
  }

  if (!finalPoints || finalPoints.length < 3 || !isCurrent()) return false;

  const snappedSelection = rasterizePolygon(finalPoints, {
    width: documentBeforeCommit.width,
    height: documentBeforeCommit.height,
    antialias: true,
  });
  if (!snappedSelection.bounds || !isCurrent()) return false;

  startSteadyLassoMorph(documentAfterDrawn.id, drawnPoints, finalPoints);
  if (combineMode === 'replace') {
    applySelection(applyFeatherRadius(snappedSelection, featherRadius, true), 'replace', 'Snap lasso to edge');
  } else {
    const prior = documentBeforeCommit.selection;
    const combined = prior
      ? combineSelectionFromPrior(prior, applyFeatherRadius(snappedSelection, featherRadius, true), combineMode)
      : applyFeatherRadius(snappedSelection, featherRadius, true);
    useEditorStore.getState().setSelectionDirect(combined, 'Snap lasso to edge');
  }
  return true;
}

function combineSelectionFromPrior(
  prior: Selection,
  snapped: Selection,
  mode: Exclude<SelectionCombineMode, 'replace'>,
): Selection | null {
  const n = prior.data.length;
  const out = new Float32Array(n);
  let minX = prior.width, minY = prior.height, maxX = -1, maxY = -1;
  for (let i = 0; i < n; i += 1) {
    const a = prior.data[i] ?? 0;
    const b = snapped.data[i] ?? 0;
    const v = mode === 'add' ? Math.max(a, b) : mode === 'subtract' ? Math.max(0, a - b) : Math.min(a, b);
    out[i] = v;
    if (v > 0) {
      const y = Math.floor(i / prior.width);
      const x = i - y * prior.width;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX) return null;
  return {
    ...snapped,
    data: out,
    bounds: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
  };
}
