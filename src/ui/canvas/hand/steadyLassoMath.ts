/**
 * Pure math for Steady Lasso: snaps a closed freehand outline onto nearby clear edges using
 * `snapToEdge` and `snapToLine` from `src/lib/hand/snapPath.ts`. Runs cleanly in both main thread and Web Worker.
 */
import { evenPoints, eyeColor, normalsOf, snapToEdge, snapToLine, type HandPhoto, type HandPoint } from '@/lib/hand/snapPath';

/** Default screen-pixel search reach for Steady Lasso. */
export const STEADY_LASSO_REACH_SCREEN_PX = 12;
export const STEADY_LASSO_STATION_STEP = 2;

export interface SteadyLassoResult {
  readonly points: HandPoint[];
  readonly weights: Float32Array;
  readonly moved: number;
  readonly maxMove: number;
  readonly snappedFraction: number;
}

export interface SnapClosedLassoOptions {
  readonly reach?: number;
  readonly closed?: boolean;
  readonly stationStep?: number;
  /**
   * Optional signed orientation override (`true` = `-normal` points inside, `false` = `+normal` points inside).
   * Needed for open perimeter chunks of a closed 24 MP loop so interior/exterior side checks stay consistent.
   */
  readonly insideIsNear?: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function dist3(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  return Math.hypot(ax - bx, ay - by, az - bz);
}

/**
 * Computes whether `-normal` (`near` side) is inside a closed polygon in y-down image coordinates.
 * `normalsOf` computes `(-dy, dx)`, which points inside for CW (`signedArea2 > 0`) and outside for CCW (`signedArea2 < 0`).
 */
export function polygonInsideIsNear(points: readonly HandPoint[]): boolean {
  let signedArea2 = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    signedArea2 += a.x * b.y - b.x * a.y;
  }
  return signedArea2 < 0;
}

/**
 * Snaps a freehand lasso onto nearby clear edges via `snapToEdge` (and `snapToLine` for thin drawn borders
 * where both sides share the same ground). Enforces symmetric interior/exterior side consistency, thin-feature
 * clearance, closest-edge barriers, homogenous-approach checks, and contour coherence so ambiguous rims,
 * cast shadows, parallel mouldings, and internal folds stay as drawn.
 */
export function snapClosedLasso(
  photo: HandPhoto,
  rough: readonly HandPoint[],
  options: SnapClosedLassoOptions = {},
): SteadyLassoResult | null {
  const closed = options.closed ?? true;
  const reach = clamp(Math.round(options.reach ?? STEADY_LASSO_REACH_SCREEN_PX), 2, 32);
  const step = Math.max(STEADY_LASSO_STATION_STEP, Math.round(options.stationStep ?? STEADY_LASSO_STATION_STEP));
  if (rough.length < 3) return null;

  const base = evenPoints(rough, step, closed);
  const n = base.length;
  if (n < 6) return null;

  const edgeResult = snapToEdge(photo, base, { closed, reach });
  const edgePts = edgeResult.points;
  const normals = normalsOf(base, closed, 6);

  // Measure local tangent continuity and cross-loop clearance so thin handles, straps, and hairpins
  // never snap across onto their opposite wall.
  const cornerGuard = new Float32Array(n);
  const maxReachAt = new Float32Array(n);
  const pickBase = (idx: number) => base[closed ? ((idx % n) + n) % n : clamp(idx, 0, n - 1)]!;
  const skipArc = Math.max(8, Math.ceil(16 / step));
  const clearanceStride = n > 240 ? 2 : 1;
  for (let i = 0; i < n; i += 1) {
    const prev = pickBase(i - 4);
    const cur = base[i]!;
    const next = pickBase(i + 4);
    const ax = cur.x - prev.x, ay = cur.y - prev.y;
    const bx = next.x - cur.x, by = next.y - cur.y;
    const al = Math.hypot(ax, ay) || 1;
    const bl = Math.hypot(bx, by) || 1;
    const cosTurn = (ax * bx + ay * by) / (al * bl);
    cornerGuard[i] = smoothstep(0.15, 0.78, cosTurn);

    let nearestSq = (reach * 3) ** 2;
    for (let j = 0; j < n; j += clearanceStride) {
      const arcDist = closed ? Math.min(Math.abs(i - j), n - Math.abs(i - j)) : Math.abs(i - j);
      if (arcDist <= skipArc) continue;
      const dx = base[j]!.x - cur.x;
      const dy = base[j]!.y - cur.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < nearestSq) nearestSq = d2;
    }
    const clearance = Math.sqrt(nearestSq);
    maxReachAt[i] = Math.min(reach, Math.max(2, clearance * 0.35));
  }

  // Sample perceptual color band across `base` so every station verifies step contrast, SNR, side match, and barriers.
  const sideSpan = 2;
  const refSpan = 5;
  const half = reach + sideSpan + refSpan + 2;
  const k = half * 2 + 1;
  const rawBand = new Float32Array(n * k * 3);
  for (let i = 0; i < n; i += 1) {
    const p = base[i]!;
    const nm = normals[i]!;
    for (let o = 0; o < k; o += 1) {
      eyeColor(photo, p.x + nm.x * (o - half), p.y + nm.y * (o - half), rawBand, (i * k + o) * 3);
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

  // Local references and noise floors on `-normal` (`near`) and `+normal` (`far`), kept within local clearance.
  const near = new Float32Array(n * 3);
  const far = new Float32Array(n * 3);
  const nearStd = new Float32Array(n);
  const farStd = new Float32Array(n);
  const stretch = 10;
  for (let i = 0; i < n; i += 1) {
    const refOffset = clamp(Math.round(maxReachAt[i]! + 2), 4, half - refSpan);
    for (let c = 0; c < 3; c += 1) {
      let a = 0;
      let b = 0;
      let count = 0;
      for (let w = -stretch; w <= stretch; w += 2) {
        const j = closed ? ((i + w) % n + n) % n : clamp(i + w, 0, n - 1);
        for (let d = 0; d < refSpan; d += 1) {
          a += band[(j * k + half - refOffset - d) * 3 + c]!;
          b += band[(j * k + half + refOffset + d) * 3 + c]!;
          count += 1;
        }
      }
      near[i * 3 + c] = a / count;
      far[i * 3 + c] = b / count;
    }
    let varA = 0;
    let varB = 0;
    let count = 0;
    const na0 = near[i * 3]!, na1 = near[i * 3 + 1]!, na2 = near[i * 3 + 2]!;
    const fb0 = far[i * 3]!, fb1 = far[i * 3 + 1]!, fb2 = far[i * 3 + 2]!;
    for (let w = -stretch; w <= stretch; w += 4) {
      const j = closed ? ((i + w) % n + n) % n : clamp(i + w, 0, n - 1);
      for (let d = 0; d < refSpan; d += 1) {
        const ai = (j * k + half - refOffset - d) * 3;
        const bi = (j * k + half + refOffset + d) * 3;
        varA += (band[ai]! - na0) ** 2 + (band[ai + 1]! - na1) ** 2 + (band[ai + 2]! - na2) ** 2;
        varB += (band[bi]! - fb0) ** 2 + (band[bi + 1]! - fb1) ** 2 + (band[bi + 2]! - fb2) ** 2;
        count += 1;
      }
    }
    nearStd[i] = Math.sqrt(varA / Math.max(1, count));
    farStd[i] = Math.sqrt(varB / Math.max(1, count));
  }

  const insideIsNear = options.insideIsNear ?? polygonInsideIsNear(base);
  const outDir = insideIsNear ? 1 : -1;

  /** 3-pixel local color average along the normal around offset `o` so knit/grain specks do not cause false breaks. */
  const meanAt = (i: number, offset: number): readonly [number, number, number] => {
    const o = clamp(half + offset, 1, k - 2);
    const a = (i * k + o - 1) * 3;
    const b = (i * k + o) * 3;
    const c = (i * k + o + 1) * 3;
    return [
      band[a]! * 0.25 + band[b]! * 0.5 + band[c]! * 0.25,
      band[a + 1]! * 0.25 + band[b + 1]! * 0.5 + band[c + 1]! * 0.25,
      band[a + 2]! * 0.25 + band[b + 2]! * 0.5 + band[c + 2]! * 0.25,
    ];
  };

  const profileAt = (i: number, offset: number) => {
    const o = clamp(half + offset, sideSpan, k - 1 - sideSpan);
    let neg0 = 0, neg1 = 0, neg2 = 0, pos0 = 0, pos1 = 0, pos2 = 0;
    const weights = [0.62, 0.38];
    for (let d = 1; d <= sideSpan; d += 1) {
      const w = weights[d - 1]!;
      const ai = (i * k + o - d) * 3;
      const bi = (i * k + o + d) * 3;
      neg0 += band[ai]! * w; neg1 += band[ai + 1]! * w; neg2 += band[ai + 2]! * w;
      pos0 += band[bi]! * w; pos1 += band[bi + 1]! * w; pos2 += band[bi + 2]! * w;
    }
    let varNeg = 0;
    let varPos = 0;
    for (let d = 1; d <= sideSpan; d += 1) {
      const ai = (i * k + o - d) * 3;
      const bi = (i * k + o + d) * 3;
      varNeg += (band[ai]! - neg0) ** 2 + (band[ai + 1]! - neg1) ** 2 + (band[ai + 2]! - neg2) ** 2;
      varPos += (band[bi]! - pos0) ** 2 + (band[bi + 1]! - pos1) ** 2 + (band[bi + 2]! - pos2) ** 2;
    }
    const stdNeg = Math.sqrt(varNeg / sideSpan);
    const stdPos = Math.sqrt(varPos / sideSpan);
    const dx = neg0 - pos0;
    const dy = neg1 - pos1;
    const dz = neg2 - pos2;
    const jump = Math.hypot(dx, dy, dz);
    const snr = jump / (stdNeg + stdPos + 0.02);

    const n0 = near[i * 3]!, n1 = near[i * 3 + 1]!, n2 = near[i * 3 + 2]!;
    const f0 = far[i * 3]!, f1 = far[i * 3 + 1]!, f2 = far[i * 3 + 2]!;
    const nx = n0 - f0, ny = n1 - f1, nz = n2 - f2;
    const sideGap = Math.hypot(nx, ny, nz);
    const polarity = jump > 1e-4 && sideGap > 0.03 ? (dx * nx + dy * ny + dz * nz) / (jump * sideGap) : 0;

    const in0 = insideIsNear ? neg0 : pos0;
    const in1 = insideIsNear ? neg1 : pos1;
    const in2 = insideIsNear ? neg2 : pos2;
    const out0 = insideIsNear ? pos0 : neg0;
    const out1 = insideIsNear ? pos1 : neg1;
    const out2 = insideIsNear ? pos2 : neg2;
    const refIn0 = insideIsNear ? n0 : f0;
    const refIn1 = insideIsNear ? n1 : f1;
    const refIn2 = insideIsNear ? n2 : f2;
    const refOut0 = insideIsNear ? f0 : n0;
    const refOut1 = insideIsNear ? f1 : n1;
    const refOut2 = insideIsNear ? f2 : n2;

    const dInToIn = dist3(in0, in1, in2, refIn0, refIn1, refIn2);
    const dInToOut = dist3(in0, in1, in2, refOut0, refOut1, refOut2);
    const dOutToOut = dist3(out0, out1, out2, refOut0, refOut1, refOut2);
    const dOutToIn = dist3(out0, out1, out2, refIn0, refIn1, refIn2);
    const sideMatch = (dOutToIn - dInToIn + dInToOut - dOutToOut) / (2 * Math.max(0.05, jump));
    const bgStd = insideIsNear ? farStd[i]! : nearStd[i]!;
    const fgStd = insideIsNear ? nearStd[i]! : farStd[i]!;
    return { jump, snr, polarity, sideGap, sideMatch, dInToIn, dInToOut, dOutToOut, dOutToIn, stdSum: stdNeg + stdPos, bgStd, fgStd };
  };

  /**
   * Symmetric side-consistency guard (both inward and outward moves), scaled by each side's own noise floor:
   * - Moving inward onto an inner rim/hollow/lining leaves rim color on `cOut`, failing the `bgStd` match against `refOut`.
   * - Moving outward onto a cast shadow/halo leaves background color on `cIn`, failing the `fgStd` match against `refIn`.
   */
  const outTol = (p: ReturnType<typeof profileAt>) => Math.min(0.095, p.bgStd * 2.4 + 0.032);
  const inTol = (p: ReturnType<typeof profileAt>) => Math.min(0.15, p.fgStd * 2.6 + 0.052);

  const isSideConsistent = (p: ReturnType<typeof profileAt>, d: number): boolean => {
    if (p.sideGap >= 0.045) {
      if (p.dOutToOut > p.dOutToIn + 0.015) return false;
      if (p.dInToIn > p.dInToOut + 0.015) return false;
      if (p.sideMatch < 0.04) return false;
    }
    if (d * outDir < -1 && p.dOutToOut > outTol(p)) return false;
    if (d * outDir > 1 && p.sideGap >= 0.06 && p.dInToIn > Math.max(inTol(p), p.dInToOut * 0.88)) return false;
    return true;
  };

  const isClearBarrier = (mid: ReturnType<typeof profileAt>): boolean =>
    (mid.jump >= 0.042 && mid.snr >= 1.85) || (mid.jump >= 0.062 && mid.snr >= 1.45);

  /**
   * Convex-approach check in perceptual OKLab: on any single real boundary (sharp or defocused), every
   * pixel along the walk from `0` (start color `a`) to `target + dir` (far color `b`) lies on the segment
   * `[a, b]` (a convex blend `(1 - t) a + t b`). A bright rim/bevel/highlight (negative projection along
   * `b - a`), a cast shadow (overshoot past `b`), or a third-hue band (large perpendicular excursion) leaves
   * the segment and blocks leaping across it.
   */
  const breaksHomogenousApproach = (i: number, target: number): boolean => {
    const absT = Math.abs(target);
    if (absT < 3) return false;
    const dir = target > 0 ? 1 : -1;
    const c0 = meanAt(i, 0);
    const cFar = meanAt(i, target + dir);
    const beforeIdx = (i * k + clamp(half + target - dir, 0, k - 1)) * 3;
    const cBefore: readonly [number, number, number] = [band[beforeIdx]!, band[beforeIdx + 1]!, band[beforeIdx + 2]!];
    const c0p = meanAt(i, 1);
    const c0m = meanAt(i, -1);
    // Use the quieter side (min, capped) so drawing directly on a real edge never inflates local texture tolerances.
    const localTex = Math.min(
      0.035,
      Math.min(
        dist3(c0[0], c0[1], c0[2], c0p[0], c0p[1], c0p[2]),
        dist3(c0[0], c0[1], c0[2], c0m[0], c0m[1], c0m[2]),
      ),
    );
    const beforeTol = Math.max(0.11, localTex * 2.2 + 0.065);
    const bandTol = Math.max(0.095, localTex * 1.8 + 0.055);
    if (dist3(cBefore[0], cBefore[1], cBefore[2], c0[0], c0[1], c0[2]) > beforeTol) return true;

    const ab0 = cFar[0] - c0[0], ab1 = cFar[1] - c0[1], ab2 = cFar[2] - c0[2];
    const abLen = Math.hypot(ab0, ab1, ab2);
    const u0 = abLen > 1e-4 ? ab0 / abLen : 0;
    const u1 = abLen > 1e-4 ? ab1 / abLen : 0;
    const u2 = abLen > 1e-4 ? ab2 / abLen : 0;
    const overshootTol = Math.max(0.032, localTex * 1.45 + 0.018);
    const perpTol = Math.max(0.048, localTex * 1.7 + 0.025);

    for (let s = 1; s < absT; s += 1) {
      const cm = meanAt(i, s * dir);
      const m0 = cm[0] - c0[0], m1 = cm[1] - c0[1], m2 = cm[2] - c0[2];
      const dStart = Math.hypot(m0, m1, m2);
      const dEnd = dist3(cm[0], cm[1], cm[2], cFar[0], cFar[1], cFar[2]);
      if (dStart > bandTol && dEnd > bandTol) return true;
      if (abLen > 0.045) {
        const along = m0 * u0 + m1 * u1 + m2 * u2;
        if (along < -overshootTol || along > abLen + overshootTol) return true;
        const p0 = m0 - along * u0, p1 = m1 - along * u1, p2 = m2 - along * u2;
        if (Math.hypot(p0, p1, p2) > perpTol) return true;
        // Already crossed most of the transition >= 3 px before `target` -> edge sits much closer to 0.
        if (absT - s >= 3 && along > abLen * 0.62 && dStart > Math.max(0.05, localTex * 1.6 + 0.025)) return true;
      }
    }
    return false;
  };

  const sharpPeakSub = (i: number, d: number, mid: ReturnType<typeof profileAt>): number | null => {
    const before = profileAt(i, d - 1).jump;
    const after = profileAt(i, d + 1).jump;
    if (mid.jump < before || mid.jump < after) return null;
    const flankMin = Math.min(profileAt(i, clamp(d - 2, -reach, reach)).jump, profileAt(i, clamp(d + 2, -reach, reach)).jump);
    if (mid.jump < 0.12 && mid.jump < flankMin * 1.14) return null;
    const bend = before - 2 * mid.jump + after;
    return Math.abs(bend) > 1e-6 ? clamp(0.5 * (before - after) / bend, -0.5, 0.5) : 0;
  };

  const chosenOffsets = new Float32Array(n);
  const rawWeights = new Float32Array(n);
  let weakCount = 0;

  for (let i = 0; i < n; i += 1) {
    const srcIdx = edgePts.length === n ? i : Math.min(edgePts.length - 1, Math.round((i * edgePts.length) / n));
    const snappedPt = edgePts[srcIdx]!;
    const p = base[i]!;
    const nm = normals[i]!;
    const localMax = maxReachAt[i]!;
    let disp = clamp((snappedPt.x - p.x) * nm.x + (snappedPt.y - p.y) * nm.y, -localMax, localMax);
    let dSnap = Math.round(disp);
    let prof = profileAt(i, dSnap);

    // Closest-edge barrier: NEVER leap across a nearer crisp edge peak (even a bright rim/sole whose inner color
    // differs from the deep interior) or across a distinct intervening band onto a louder distant seam.
    let pulledToCloser = false;
    const snapBad = !isSideConsistent(prof, dSnap) || breaksHomogenousApproach(i, dSnap);
    if (Math.abs(dSnap) >= 2) {
      const stepDir = dSnap > 0 ? 1 : -1;
      const maxCheck = Math.abs(dSnap) - 1;
      for (let dist = 0; dist <= maxCheck; dist += 1) {
        const candidates = dist === 0
          ? [0]
          : (Math.abs(dSnap) >= 4 && dist <= 2)
            ? [dist * stepDir, -dist * stepDir]
            : [dist * stepDir];
        let bestD: number | null = null;
        let bestSub = 0;
        let bestProf: ReturnType<typeof profileAt> | null = null;
        for (const d of candidates) {
          if (Math.abs(d) > localMax) continue;
          const mid = profileAt(i, d);
          if (!isClearBarrier(mid)) continue;
          if (breaksHomogenousApproach(i, d)) continue;
          // Outer side of a closer rim must still match background when moving inward; inner side must match interior when moving outward.
          if (d * outDir < 0 && mid.dOutToOut > outTol(mid)) continue;
          if (d * outDir > 1 && mid.sideGap >= 0.045 && mid.dInToIn > mid.dInToOut + 0.015) continue;
          const sub = sharpPeakSub(i, d, mid);
          if (sub === null) continue;
          if (!bestProf || mid.jump > bestProf.jump) {
            bestD = d;
            bestSub = sub;
            bestProf = mid;
          }
        }
        if (bestD !== null && bestProf) {
          disp = bestD + bestSub;
          dSnap = bestD;
          prof = bestProf;
          pulledToCloser = true;
          break;
        }
      }
      if (snapBad && !pulledToCloser) {
        let rescued = false;
        const rescueDir = -stepDir;
        for (let dist = 1; dist <= Math.min(Math.floor(localMax), 3); dist += 1) {
          const d = dist * rescueDir;
          const mid = profileAt(i, d);
          if (!isClearBarrier(mid) || breaksHomogenousApproach(i, d)) continue;
          if (d * outDir < 0 && mid.dOutToOut > outTol(mid)) continue;
          if (d * outDir > 1 && mid.sideGap >= 0.045 && mid.dInToIn > mid.dInToOut + 0.015) continue;
          const sub = sharpPeakSub(i, d, mid);
          if (sub === null) continue;
          disp = d + sub;
          dSnap = d;
          prof = mid;
          pulledToCloser = true;
          rescued = true;
          break;
        }
        if (!rescued) {
          disp = 0;
          dSnap = 0;
        }
      }
    } else if (snapBad) {
      disp = 0;
      dSnap = 0;
    }

    const flankMin = Math.min(profileAt(i, clamp(dSnap - 2, -reach, reach)).jump, profileAt(i, clamp(dSnap + 2, -reach, reach)).jump);
    const peakRatio = prof.jump / Math.max(0.015, flankMin);
    const wPeak = prof.jump >= 0.14 ? 1 : smoothstep(1.1, 1.42, peakRatio);

    const wJump = prof.snr >= 1.9 ? smoothstep(0.036, 0.075, prof.jump) : smoothstep(0.055, 0.11, prof.jump);
    const wSnr = smoothstep(1.2, 1.95, prof.snr);
    const wSide = (pulledToCloser || isSideConsistent(prof, dSnap)) && !breaksHomogenousApproach(i, dSnap) ? 1 : 0;
    const wPol = pulledToCloser || prof.sideGap < 0.045 ? 1 : smoothstep(0.18, 0.48, prof.polarity);

    // When both sides beyond reach look similar (white frame on white wall, overlapping foliage, blanket fold),
    // stay as drawn unless a crisp edge sits within 1.5 px (thin drawn borders are handled by `snapToLine` below).
    const sameSurroundGuard = prof.sideGap >= 0.068
      ? 1
      : Math.abs(disp) <= 1.5
        ? smoothstep(0.11, 0.18, prof.jump) * smoothstep(1.7, 2.4, prof.snr)
        : 0;

    const distFrac = Math.abs(disp) / Math.max(2, localMax);
    const longLeapGuard = Math.abs(disp) <= 2.0
      ? 1
      : smoothstep(0.09, 0.16, prof.jump) * smoothstep(1.55, 2.25, prof.snr) * (pulledToCloser || prof.sideGap < 0.05 ? 1 : smoothstep(0.25, 0.55, prof.polarity));
    const wReach = (1 - 0.3 * smoothstep(0.55, 1.0, distFrac)) * longLeapGuard * sameSurroundGuard;

    const weight = wJump * wSnr * wPol * wSide * wPeak * wReach * cornerGuard[i]!;
    chosenOffsets[i] = disp;
    rawWeights[i] = weight;
    if (weight < 0.35) weakCount += 1;
  }

  // Thin-line fallback via `snapToLine`: handles printed borders or frames where both sides share the same color.
  if (weakCount >= n * 0.25) {
    const lineResult = snapToLine(photo, base, { closed, reach, widest: 7 });
    if (lineResult.sure >= 0.38 && lineResult.points.length === n) {
      for (let i = 0; i < n; i += 1) {
        if (rawWeights[i]! >= 0.35) continue;
        const w = lineResult.widths[i] ?? 8;
        if (w > 6) continue;
        const lp = lineResult.points[i]!;
        const p = base[i]!;
        const nm = normals[i]!;
        const disp = clamp((lp.x - p.x) * nm.x + (lp.y - p.y) * nm.y, -maxReachAt[i]!, maxReachAt[i]!);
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
        const wLine = smoothstep(0.095, 0.17, both);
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
    guardedOffsets[i] = clamp(raw, med - 1.5, med + 1.5);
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

/**
 * Projects each point of `candidate` onto the nearest point on the `drawn` polyline within a local arc window
 * so perpendicular verification never suffers tangential index drift after resampling.
 */
function alignToDrawnPolyline(
  drawn: readonly HandPoint[],
  candidate: readonly HandPoint[],
  closed: boolean,
): HandPoint[] {
  const m = drawn.length;
  const n = candidate.length;
  if (m < 2 || n === 0) return candidate.map((p) => ({ ...p }));
  const segCount = closed ? m : m - 1;
  const searchHalf = Math.max(12, Math.ceil(m * 0.08));
  const out: HandPoint[] = new Array(n);
  let lastBest = 0;

  for (let i = 0; i < n; i += 1) {
    const p = candidate[i]!;
    const center = i === 0 ? Math.floor((i * m) / n) : lastBest;
    let bestSq = Infinity;
    let bestPt = drawn[0]!;
    let bestSeg = center;
    for (let d = -searchHalf; d <= searchHalf; d += 1) {
      const idx = closed ? ((center + d) % segCount + segCount) % segCount : clamp(center + d, 0, segCount - 1);
      const a = drawn[idx]!;
      const b = drawn[(idx + 1) % m]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 1e-9 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2, 0, 1) : 0;
      const qx = a.x + dx * t;
      const qy = a.y + dy * t;
      const sq = (p.x - qx) ** 2 + (p.y - qy) ** 2;
      if (sq < bestSq) {
        bestSq = sq;
        bestPt = { x: qx, y: qy };
        bestSeg = idx;
      }
    }
    lastBest = bestSeg;
    out[i] = bestPt;
  }
  return out;
}

/**
 * Full-resolution guard for two-stage (zoomed-out -> full-size) snapping:
 * Projects each candidate point back to the nearest point on the original `drawn` polyline and walks
 * that exact perpendicular segment at 1:1 photo resolution so thin rims, specular bevels, and dark cast
 * shadows that downsampling blurred out in Stage 1 still stop leaps past the true outer boundary.
 */
export function verifyStage1AtFullSize(
  photo: HandPhoto,
  drawnPolyline: readonly HandPoint[],
  candidate: readonly HandPoint[],
  closed: boolean,
): HandPoint[] {
  const n = candidate.length;
  if (n < 3 || drawnPolyline.length < 2) return [...candidate];
  const drawn = alignToDrawnPolyline(drawnPolyline, candidate, closed);

  const rawDisp = new Float32Array(n);
  const dirsX = new Float32Array(n);
  const dirsY = new Float32Array(n);
  const tmp = new Float32Array(3);

  for (let i = 0; i < n; i += 1) {
    const a = drawn[i]!;
    const b = candidate[i]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 2.2) {
      rawDisp[i] = len;
      dirsX[i] = len > 1e-6 ? dx / len : 0;
      dirsY[i] = len > 1e-6 ? dy / len : 0;
      continue;
    }
    const ux = dx / len;
    const uy = dy / len;
    dirsX[i] = ux;
    dirsY[i] = uy;

    const steps = Math.ceil(len);
    const pad = 4;
    const total = steps + pad * 2 + 1;
    const line = new Float32Array(total * 3);
    for (let s = 0; s < total; s += 1) {
      const t = s - pad;
      eyeColor(photo, a.x + ux * t, a.y + uy * t, tmp, 0);
      line[s * 3] = tmp[0]!;
      line[s * 3 + 1] = tmp[1]!;
      line[s * 3 + 2] = tmp[2]!;
    }

    const avgAt = (t: number): readonly [number, number, number] => {
      const idx = clamp(Math.round(t) + pad, 1, total - 2);
      const p0 = (idx - 1) * 3;
      const p1 = idx * 3;
      const p2 = (idx + 1) * 3;
      return [
        line[p0]! * 0.25 + line[p1]! * 0.5 + line[p2]! * 0.25,
        line[p0 + 1]! * 0.25 + line[p1 + 1]! * 0.5 + line[p2 + 1]! * 0.25,
        line[p0 + 2]! * 0.25 + line[p1 + 2]! * 0.5 + line[p2 + 2]! * 0.25,
      ];
    };

    const stepAt = (t: number) => {
      const idx = clamp(t + pad, 2, total - 3);
      const l1 = (idx - 1) * 3, l2 = (idx - 2) * 3;
      const r1 = (idx + 1) * 3, r2 = (idx + 2) * 3;
      const neg0 = line[l1]! * 0.62 + line[l2]! * 0.38;
      const neg1 = line[l1 + 1]! * 0.62 + line[l2 + 1]! * 0.38;
      const neg2 = line[l1 + 2]! * 0.62 + line[l2 + 2]! * 0.38;
      const pos0 = line[r1]! * 0.62 + line[r2]! * 0.38;
      const pos1 = line[r1 + 1]! * 0.62 + line[r2 + 1]! * 0.38;
      const pos2 = line[r1 + 2]! * 0.62 + line[r2 + 2]! * 0.38;
      const jump = dist3(neg0, neg1, neg2, pos0, pos1, pos2);
      const vNeg = Math.sqrt(
        ((line[l1]! - neg0) ** 2 + (line[l1 + 1]! - neg1) ** 2 + (line[l1 + 2]! - neg2) ** 2
          + (line[l2]! - neg0) ** 2 + (line[l2 + 1]! - neg1) ** 2 + (line[l2 + 2]! - neg2) ** 2) * 0.5,
      );
      const vPos = Math.sqrt(
        ((line[r1]! - pos0) ** 2 + (line[r1 + 1]! - pos1) ** 2 + (line[r1 + 2]! - pos2) ** 2
          + (line[r2]! - pos0) ** 2 + (line[r2 + 1]! - pos1) ** 2 + (line[r2 + 2]! - pos2) ** 2) * 0.5,
      );
      return { jump, snr: jump / (vNeg + vPos + 0.02) };
    };

    const c0 = avgAt(0);
    const cBack = avgAt(-3);
    const c0p = avgAt(1);
    const c0m = avgAt(-1);
    const tex0 = Math.min(
      0.035,
      Math.min(
        dist3(c0[0], c0[1], c0[2], c0p[0], c0p[1], c0p[2]),
        dist3(c0[0], c0[1], c0[2], c0m[0], c0m[1], c0m[2]),
      ),
    );
    const cBefore = avgAt(steps - 1);
    const cFar = avgAt(steps + 2);
    const beforeTol = Math.max(0.11, tex0 * 2.2 + 0.065);
    const bandTol = Math.max(0.095, tex0 * 1.8 + 0.055);
    const ab0 = cFar[0] - c0[0], ab1 = cFar[1] - c0[1], ab2 = cFar[2] - c0[2];
    const abLen = Math.hypot(ab0, ab1, ab2);
    const u0 = abLen > 1e-4 ? ab0 / abLen : 0;
    const u1 = abLen > 1e-4 ? ab1 / abLen : 0;
    const u2 = abLen > 1e-4 ? ab2 / abLen : 0;
    const overshootTol = Math.max(0.032, tex0 * 1.45 + 0.018);
    const perpTol = Math.max(0.048, tex0 * 1.7 + 0.025);

    let broken = false;
    let breakT = Math.max(1, steps - 1);
    // If `drawn` (`t = 0`) itself sits atop a bright rim/bevel or dark shadow between `t = -3` and `cFar`,
    // walking further toward `cFar` crosses the inner side of the rim away from the outer boundary.
    const bf0 = cFar[0] - cBack[0], bf1 = cFar[1] - cBack[1], bf2 = cFar[2] - cBack[2];
    const bfLen = Math.hypot(bf0, bf1, bf2);
    if (bfLen > 0.05) {
      const bu0 = bf0 / bfLen, bu1 = bf1 / bfLen, bu2 = bf2 / bfLen;
      const m0 = c0[0] - cBack[0], m1 = c0[1] - cBack[1], m2 = c0[2] - cBack[2];
      const alongBack = m0 * bu0 + m1 * bu1 + m2 * bu2;
      const p0 = m0 - alongBack * bu0, p1 = m1 - alongBack * bu1, p2 = m2 - alongBack * bu2;
      const backOverTol = Math.max(0.042, tex0 * 1.65 + 0.024);
      const backPerpTol = Math.max(0.058, tex0 * 1.85 + 0.03);
      if (alongBack < -backOverTol || alongBack > bfLen + backOverTol || Math.hypot(p0, p1, p2) > backPerpTol) {
        broken = true;
        breakT = 0;
      }
    }
    if (!broken) {
      for (let t = 1; t <= steps - 1; t += 1) {
        const cm = avgAt(t);
        const m0 = cm[0] - c0[0], m1 = cm[1] - c0[1], m2 = cm[2] - c0[2];
        const dStart = Math.hypot(m0, m1, m2);
        const dEnd = dist3(cm[0], cm[1], cm[2], cFar[0], cFar[1], cFar[2]);
        if (dStart > bandTol && dEnd > bandTol) {
          broken = true;
          breakT = t;
          break;
        }
        if (abLen > 0.045) {
          const along = m0 * u0 + m1 * u1 + m2 * u2;
          if (along < -overshootTol || along > abLen + overshootTol) {
            broken = true;
            breakT = t;
            break;
          }
          const p0 = m0 - along * u0, p1 = m1 - along * u1, p2 = m2 - along * u2;
          if (Math.hypot(p0, p1, p2) > perpTol) {
            broken = true;
            breakT = t;
            break;
          }
          if (steps - t >= 3 && along > abLen * 0.62 && dStart > Math.max(0.05, tex0 * 1.6 + 0.025)) {
            broken = true;
            breakT = t;
            break;
          }
        }
      }
    }
    if (!broken && dist3(cBefore[0], cBefore[1], cBefore[2], c0[0], c0[1], c0[2]) > beforeTol) {
      broken = true;
      breakT = Math.max(1, steps - 2);
    }

    // Scan strictly from 0 up to `breakT` (never past an intervening rim/band!) for an earlier sharp full-res peak.
    let clamped = len;
    let foundEarlier = false;
    const maxScan = Math.min(steps - 2, breakT);
    if (breakT > 0) {
      for (let t = 0; t <= maxScan; t += 1) {
        const cur = stepAt(t);
        const clear = broken
          ? (cur.jump >= 0.04 && cur.snr >= 1.4)
          : (cur.jump >= 0.055 && cur.snr >= 1.75);
        if (!clear) continue;
        const prev = stepAt(t - 1).jump;
        const next = stepAt(t + 1).jump;
        if (cur.jump >= prev && cur.jump >= next) {
          const flank = Math.min(stepAt(t - 2).jump, stepAt(t + 2).jump);
          if (cur.jump >= 0.11 || cur.jump >= flank * 1.12) {
            const bend = prev - 2 * cur.jump + next;
            const sub = Math.abs(bend) > 1e-6 ? clamp(0.5 * (prev - next) / bend, -0.5, 0.5) : 0;
            clamped = Math.max(0, t + sub);
            foundEarlier = true;
            break;
          }
        }
      }
    }

    rawDisp[i] = foundEarlier ? clamped : broken ? 0 : len;
  }

  // Smooth/median-guard full-res clamped distances so no single station forms a notch.
  const win = new Float32Array(5);
  const out: HandPoint[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    for (let t = -2; t <= 2; t += 1) {
      const j = closed ? ((i + t) % n + n) % n : clamp(i + t, 0, n - 1);
      win[t + 2] = rawDisp[j]!;
    }
    win.sort();
    const d = clamp(rawDisp[i]!, win[2]! - 1.5, win[2]! + 1.5);
    out[i] = {
      x: clamp(drawn[i]!.x + dirsX[i]! * d, 0, photo.width),
      y: clamp(drawn[i]!.y + dirsY[i]! * d, 0, photo.height),
    };
  }
  return out;
}
