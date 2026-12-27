import type { VectorAnchor, VectorSubpath } from '@/model/VectorContent';

export interface CurvePt {
  readonly x: number;
  readonly y: number;
}

interface FittedSeg {
  readonly p0: CurvePt;
  readonly c1: CurvePt | null;
  readonly c2: CurvePt | null;
  readonly p3: CurvePt;
}

export interface CurveFitOptions {
  /** Minimum bend radius in working pixels (requirement: >= 3 line widths). */
  readonly minBendPx: number;
  /** Maximum cubic Bezier fitting tolerance in working pixels. */
  readonly fitTolPx: number;
  /** Turning angle in radians above which a scale-invariant vertex stays a crisp corner. */
  readonly cornerAngleRad?: number;
  /** Optional photo bounds so points pinned on the outer frame never drift inward. */
  readonly bounds?: Readonly<{ width: number; height: number }>;
  /** Optional indices into rawPts that stay exact corners (e.g. ends of straight stretches). */
  readonly corners?: readonly number[];
}

const r2 = (v: number): number => Math.round(v * 100) / 100 || 0;

function dist(a: CurvePt, b: CurvePt): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function normalize(x: number, y: number): CurvePt {
  const len = Math.hypot(x, y);
  return len > 1e-8 ? { x: x / len, y: y / len } : { x: 1, y: 0 };
}

export function polylineLength(pts: readonly CurvePt[], closed: boolean): number {
  if (pts.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) total += dist(pts[i - 1]!, pts[i]!);
  if (closed) total += dist(pts[pts.length - 1]!, pts[0]!);
  return total;
}

/** Resamples a polyline to near-uniform arc-length spacing while preserving endpoints. */
export function resamplePolyline(pts: readonly CurvePt[], closed: boolean, stepPx: number): CurvePt[] {
  const n = pts.length;
  if (n < 2) return [...pts];
  const step = Math.max(0.75, stepPx);
  const total = polylineLength(pts, closed);
  if (total < step * 1.5) return [...pts];
  const count = Math.max(closed ? 6 : 2, Math.round(total / step));
  const actualStep = total / (closed ? count : count - 1);
  const out: CurvePt[] = [pts[0]!];
  const segCount = closed ? n : n - 1;
  let acc = 0;
  let nextTarget = actualStep;
  const maxOut = closed ? count : count - 1;
  for (let s = 0; s < segCount && out.length < maxOut; s += 1) {
    const a = pts[s]!;
    const b = pts[(s + 1) % n]!;
    const len = dist(a, b);
    if (len < 1e-6) continue;
    while (acc + len >= nextTarget && out.length < maxOut) {
      const t = (nextTarget - acc) / len;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      nextTarget += actualStep;
    }
    acc += len;
  }
  if (!closed) out.push(pts[n - 1]!);
  return out;
}

/**
 * Detects genuine corners along a polyline using scale-invariant turning angles:
 * a real corner turns sharply at both short (`dSmall`) and medium (`dLarge`) chord distances,
 * whereas a smooth circular arc shrinks proportionally at half chord.
 */
function detectCorners(
  pts: readonly CurvePt[],
  closed: boolean,
  cornerAngleRad: number,
  minBendPx: number,
): number[] {
  const n = pts.length;
  if (n < 5) return closed ? [] : [0, n - 1];

  const getPt = (idx: number): CurvePt =>
    closed ? pts[((idx % n) + n) % n]! : pts[Math.max(0, Math.min(n - 1, idx))]!;

  const stepArc = (index: number, targetDist: number, dir: 1 | -1): CurvePt => {
    let acc = 0;
    let cur = index;
    const limit = Math.min(n - 1, Math.ceil(targetDist * 2.5) + 3);
    for (let s = 0; s < limit; s += 1) {
      const next = cur + dir;
      if (!closed && (next < 0 || next >= n)) return getPt(cur);
      const a = getPt(cur);
      const b = getPt(next);
      const seg = dist(a, b);
      if (acc + seg >= targetDist && seg > 1e-6) {
        const t = (targetDist - acc) / seg;
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      }
      acc += seg;
      cur = next;
    }
    return getPt(cur);
  };

  const turnAngle = (i: number, chord: number): number => {
    const p = pts[i]!;
    const prev = stepArc(i, chord, -1);
    const next = stepArc(i, chord, 1);
    const v1x = p.x - prev.x;
    const v1y = p.y - prev.y;
    const v2x = next.x - p.x;
    const v2y = next.y - p.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 1e-5 || l2 < 1e-5) return 0;
    const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
    return Math.acos(dot);
  };

  const totalLen = polylineLength(pts, closed);
  const dLarge = Math.min(Math.max(minBendPx * 1.15, 6), Math.max(4, totalLen * 0.16));
  const dSmall = Math.max(2.5, dLarge * 0.52);
  const scores = new Float32Array(n);
  const startI = closed ? 0 : 1;
  const endI = closed ? n : n - 1;

  for (let i = startI; i < endI; i += 1) {
    const aLarge = turnAngle(i, dLarge);
    if (aLarge < cornerAngleRad) continue;
    const aSmall = turnAngle(i, dSmall);
    if (aSmall >= cornerAngleRad * 0.72 && aSmall >= aLarge * 0.65) {
      scores[i] = (aLarge + aSmall) * 0.5;
    }
  }

  const corners: number[] = [];
  if (!closed) corners.push(0);
  const nmsRadius = Math.max(2, Math.round(dSmall / Math.max(1, totalLen / Math.max(1, n))));
  for (let i = startI; i < endI; i += 1) {
    const s = scores[i]!;
    if (s <= 0) continue;
    let peak = true;
    for (let k = -nmsRadius; k <= nmsRadius; k += 1) {
      if (k === 0) continue;
      const j = closed ? ((i + k) % n + n) % n : i + k;
      if (j < 0 || j >= n) continue;
      if (scores[j]! > s || (scores[j]! === s && j < i)) {
        peak = false;
        break;
      }
    }
    if (peak) corners.push(i);
  }
  if (!closed) corners.push(n - 1);
  return corners;
}

/**
 * Gaussian arc-length smoothing between pinned vertices (endpoints / corners / frame-pinned points),
 * removing high-frequency steps and bends tighter than `minBendPx` without shrinking broad forms.
 */
function smoothSpanGaussian(
  pts: readonly CurvePt[],
  closed: boolean,
  sigmaPx: number,
  bounds?: Readonly<{ width: number; height: number }>,
): CurvePt[] {
  const n = pts.length;
  if (n < 3 || sigmaPx <= 0.35) return pts.map((p) => ({ x: p.x, y: p.y }));

  const avgStep = polylineLength(pts, closed) / Math.max(1, closed ? n : n - 1);
  const sigmaIdx = Math.max(0.6, sigmaPx / Math.max(0.5, avgStep));
  const rad = Math.min(Math.floor(n / 2), Math.max(1, Math.ceil(sigmaIdx * 2.2)));
  const inv2s2 = 1 / (2 * sigmaIdx * sigmaIdx);
  const weights = new Float64Array(rad * 2 + 1);
  for (let k = -rad; k <= rad; k += 1) weights[k + rad] = Math.exp(-(k * k) * inv2s2);

  const onBorder = (p: CurvePt): boolean =>
    Boolean(bounds && (p.x <= 0.5 || p.x >= bounds.width - 0.5 || p.y <= 0.5 || p.y >= bounds.height - 0.5));

  const pass = (src: readonly CurvePt[]): CurvePt[] => {
    const out: CurvePt[] = new Array(n);
    for (let i = 0; i < n; i += 1) {
      const p = src[i]!;
      if ((!closed && (i === 0 || i === n - 1)) || onBorder(p)) {
        out[i] = { x: p.x, y: p.y };
        continue;
      }
      let sx = 0;
      let sy = 0;
      let sw = 0;
      for (let k = -rad; k <= rad; k += 1) {
        let j = i + k;
        if (closed) j = ((j % n) + n) % n;
        else if (j < 0 || j >= n) continue;
        const w = weights[k + rad]!;
        const q = src[j]!;
        sx += q.x * w;
        sy += q.y * w;
        sw += w;
      }
      out[i] = sw > 0 ? { x: sx / sw, y: sy / sw } : { x: p.x, y: p.y };
    }
    return out;
  };

  // Taubin-style shrink-free step on closed loops so circles and small handles never contract.
  const first = pass(pts);
  if (!closed) return first;
  const second = pass(first);
  const mu = -0.35;
  return first.map((p, i) => {
    if (onBorder(p)) return p;
    const q = second[i]!;
    return { x: p.x + (q.x - p.x) * mu, y: p.y + (q.y - p.y) * mu };
  });
}

function maxChordDistance(pts: readonly CurvePt[]): number {
  const a = pts[0]!;
  const b = pts[pts.length - 1]!;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  let maxD = 0;
  if (len < 1e-6) {
    for (let i = 1; i < pts.length - 1; i += 1) maxD = Math.max(maxD, dist(a, pts[i]!));
    return maxD;
  }
  for (let i = 1; i < pts.length - 1; i += 1) {
    const d = Math.abs((pts[i]!.x - a.x) * dy - (pts[i]!.y - a.y) * dx) / len;
    if (d > maxD) maxD = d;
  }
  return maxD;
}

function evalCubic(p0: CurvePt, c1: CurvePt, c2: CurvePt, p3: CurvePt, t: number): CurvePt {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * c1.x + 3 * mt * t2 * c2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * c1.y + 3 * mt * t2 * c2.y + t2 * t * p3.y,
  };
}

function evalCubicDeriv(p0: CurvePt, c1: CurvePt, c2: CurvePt, p3: CurvePt, t: number): CurvePt {
  const mt = 1 - t;
  return {
    x: 3 * mt * mt * (c1.x - p0.x) + 6 * mt * t * (c2.x - c1.x) + 3 * t * t * (p3.x - c2.x),
    y: 3 * mt * mt * (c1.y - p0.y) + 6 * mt * t * (c2.y - c1.y) + 3 * t * t * (p3.y - c2.y),
  };
}

function evalCubicSecondDeriv(p0: CurvePt, c1: CurvePt, c2: CurvePt, p3: CurvePt, t: number): CurvePt {
  const mt = 1 - t;
  return {
    x: 6 * mt * (c2.x - 2 * c1.x + p0.x) + 6 * t * (p3.x - 2 * c2.x + c1.x),
    y: 6 * mt * (c2.y - 2 * c1.y + p0.y) + 6 * t * (p3.y - 2 * c2.y + c1.y),
  };
}

function estimateEndTangent(pts: readonly CurvePt[], atStart: boolean, lookPx: number): CurvePt {
  const n = pts.length;
  const p0 = atStart ? pts[0]! : pts[n - 1]!;
  let accX = 0;
  let accY = 0;
  let weight = 0;
  const maxStep = Math.min(n - 1, 8);
  for (let s = 1; s <= maxStep; s += 1) {
    const q = atStart ? pts[s]! : pts[n - 1 - s]!;
    const dx = q.x - p0.x;
    const dy = q.y - p0.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-6) continue;
    const w = 1 / s;
    accX += (dx / d) * w;
    accY += (dy / d) * w;
    weight += w;
    if (d >= lookPx) break;
  }
  if (weight <= 0) {
    const q = atStart ? pts[1]! : pts[n - 2]!;
    return normalize(q.x - p0.x, q.y - p0.y);
  }
  return normalize(accX, accY);
}

/**
 * Philip Schneider's recursive cubic Bezier fitter with Newton-Raphson reparameterization
 * and straight-line collapse so curves remain calm with minimal anchors.
 */
function fitCubicSpan(
  pts: readonly CurvePt[],
  tHat1: CurvePt,
  tHat2: CurvePt,
  errorTol: number,
  depth = 0,
): FittedSeg[] {
  const n = pts.length;
  const p0 = pts[0]!;
  const p3 = pts[n - 1]!;
  if (n <= 2) return [{ p0, c1: null, c2: null, p3 }];
  if (maxChordDistance(pts) <= errorTol * 0.85) return [{ p0, c1: null, c2: null, p3 }];

  const u = new Float64Array(n);
  let totalLen = 0;
  for (let i = 1; i < n; i += 1) {
    totalLen += dist(pts[i - 1]!, pts[i]!);
    u[i] = totalLen;
  }
  if (totalLen < 1e-6) return [{ p0, c1: null, c2: null, p3 }];
  for (let i = 1; i < n; i += 1) u[i] = u[i]! / totalLen;

  const generateBezier = (params: Float64Array): { c1: CurvePt; c2: CurvePt } => {
    let c00 = 0;
    let c01 = 0;
    let c11 = 0;
    let x0 = 0;
    let x1 = 0;
    for (let i = 0; i < n; i += 1) {
      const t = params[i]!;
      const mt = 1 - t;
      const b0 = mt * mt * mt;
      const b1 = 3 * mt * mt * t;
      const b2 = 3 * mt * t * t;
      const b3 = t * t * t;
      const a1x = tHat1.x * b1;
      const a1y = tHat1.y * b1;
      const a2x = tHat2.x * b2;
      const a2y = tHat2.y * b2;
      c00 += a1x * a1x + a1y * a1y;
      c01 += a1x * a2x + a1y * a2y;
      c11 += a2x * a2x + a2y * a2y;
      const tmpX = pts[i]!.x - (p0.x * (b0 + b1) + p3.x * (b2 + b3));
      const tmpY = pts[i]!.y - (p0.y * (b0 + b1) + p3.y * (b2 + b3));
      x0 += a1x * tmpX + a1y * tmpY;
      x1 += a2x * tmpX + a2y * tmpY;
    }
    const detC0C1 = c00 * c11 - c01 * c01;
    let alphaL = Math.abs(detC0C1) > 1e-9 ? (x0 * c11 - x1 * c01) / detC0C1 : 0;
    let alphaR = Math.abs(detC0C1) > 1e-9 ? (c00 * x1 - c01 * x0) / detC0C1 : 0;
    const chord = dist(p0, p3);
    const eps = 1e-6 * chord;
    const maxAlpha = Math.max(chord * 1.25, totalLen * 0.85);
    if (alphaL < eps || alphaR < eps || alphaL > maxAlpha || alphaR > maxAlpha) {
      const fallback = chord / 3;
      alphaL = fallback;
      alphaR = fallback;
    }
    return {
      c1: { x: p0.x + tHat1.x * alphaL, y: p0.y + tHat1.y * alphaL },
      c2: { x: p3.x + tHat2.x * alphaR, y: p3.y + tHat2.y * alphaR },
    };
  };

  const maxErrOf = (c1: CurvePt, c2: CurvePt, params: Float64Array) => {
    let maxSq = 0;
    let split = Math.floor(n / 2);
    for (let i = 1; i < n - 1; i += 1) {
      const q = evalCubic(p0, c1, c2, p3, params[i]!);
      const dSq = (q.x - pts[i]!.x) ** 2 + (q.y - pts[i]!.y) ** 2;
      if (dSq > maxSq) {
        maxSq = dSq;
        split = i;
      }
    }
    return { maxErr: Math.sqrt(maxSq), split };
  };

  let { c1, c2 } = generateBezier(u);
  let { maxErr, split } = maxErrOf(c1, c2, u);
  if (maxErr > errorTol && maxErr < errorTol * 4) {
    for (let it = 0; it < 3; it += 1) {
      for (let i = 1; i < n - 1; i += 1) {
        const t = u[i]!;
        const q = evalCubic(p0, c1, c2, p3, t);
        const q1 = evalCubicDeriv(p0, c1, c2, p3, t);
        const q2 = evalCubicSecondDeriv(p0, c1, c2, p3, t);
        const dx = q.x - pts[i]!.x;
        const dy = q.y - pts[i]!.y;
        const num = dx * q1.x + dy * q1.y;
        const den = q1.x * q1.x + q1.y * q1.y + dx * q2.x + dy * q2.y;
        if (Math.abs(den) > 1e-9) u[i] = Math.max(0, Math.min(1, t - num / den));
      }
      ({ c1, c2 } = generateBezier(u));
      ({ maxErr, split } = maxErrOf(c1, c2, u));
      if (maxErr <= errorTol) break;
    }
  }

  if (maxErr <= errorTol || depth >= 8 || n <= 3) {
    const chord = dist(p0, p3);
    if (chord > 1e-6) {
      const dx = p3.x - p0.x;
      const dy = p3.y - p0.y;
      const d1 = Math.abs((c1.x - p0.x) * dy - (c1.y - p0.y) * dx) / chord;
      const d2 = Math.abs((c2.x - p0.x) * dy - (c2.y - p0.y) * dx) / chord;
      if (Math.max(d1, d2) <= Math.min(0.25, errorTol * 0.35)) {
        return [{ p0, c1: null, c2: null, p3 }];
      }
    }
    return [{ p0, c1, c2, p3 }];
  }

  const splitIdx = Math.max(1, Math.min(n - 2, split));
  const prevP = pts[splitIdx - 1]!;
  const nextP = pts[splitIdx + 1]!;
  const tCenter = normalize(prevP.x - nextP.x, prevP.y - nextP.y);
  return [
    ...fitCubicSpan(pts.slice(0, splitIdx + 1), tHat1, tCenter, errorTol, depth + 1),
    ...fitCubicSpan(pts.slice(splitIdx), { x: -tCenter.x, y: -tCenter.y }, tHat2, errorTol, depth + 1),
  ];
}

function segmentsToSubpath(segs: readonly FittedSeg[], closed: boolean): VectorSubpath | null {
  if (segs.length === 0) return null;
  const anchors: VectorAnchor[] = [];
  if (closed) {
    for (let i = 0; i < segs.length; i += 1) {
      const prev = segs[(i - 1 + segs.length) % segs.length]!;
      const cur = segs[i]!;
      anchors.push({
        x: r2(cur.p0.x),
        y: r2(cur.p0.y),
        ...(prev.c2 ? { hIn: { x: r2(prev.c2.x), y: r2(prev.c2.y) } } : {}),
        ...(cur.c1 ? { hOut: { x: r2(cur.c1.x), y: r2(cur.c1.y) } } : {}),
      });
    }
  } else {
    const first = segs[0]!;
    anchors.push({
      x: r2(first.p0.x),
      y: r2(first.p0.y),
      ...(first.c1 ? { hOut: { x: r2(first.c1.x), y: r2(first.c1.y) } } : {}),
    });
    for (let i = 1; i < segs.length; i += 1) {
      const prev = segs[i - 1]!;
      const cur = segs[i]!;
      anchors.push({
        x: r2(cur.p0.x),
        y: r2(cur.p0.y),
        ...(prev.c2 ? { hIn: { x: r2(prev.c2.x), y: r2(prev.c2.y) } } : {}),
        ...(cur.c1 ? { hOut: { x: r2(cur.c1.x), y: r2(cur.c1.y) } } : {}),
      });
    }
    const last = segs[segs.length - 1]!;
    anchors.push({
      x: r2(last.p3.x),
      y: r2(last.p3.y),
      ...(last.c2 ? { hIn: { x: r2(last.c2.x), y: r2(last.c2.y) } } : {}),
    });
  }
  return anchors.length >= 2 ? { closed, anchors } : null;
}

/**
 * Fits a smooth, corner-preserving cubic Bezier subpath with no micro-bends smaller than `minBendPx`.
 * Endpoints of open chains stay exact so junctions in Paint by Numbers and T-snaps stay water-tight.
 */
export function fitCalmCurve(
  rawPts: readonly CurvePt[],
  closed: boolean,
  options: CurveFitOptions,
): VectorSubpath | null {
  if (rawPts.length < 2) return null;
  const minBend = Math.max(2, options.minBendPx);
  const fitTol = Math.max(0.6, options.fitTolPx);
  const cornerAngle = options.cornerAngleRad ?? (54 * Math.PI) / 180;

  // Resample to uniform spacing ~ minBend / 4 so corner scales and Gaussian smoothing are isotropic.
  const step = Math.max(1.0, Math.min(3.0, minBend * 0.28));
  const smoothSigma = minBend * 0.48;
  const tangentLook = Math.max(3, minBend * 0.7);
  const segs: FittedSeg[] = [];
  const spans: CurvePt[][] = [];

  const forced = options.corners?.length
    ? [...new Set(closed ? options.corners : [0, ...options.corners, rawPts.length - 1])]
      .filter((i) => i >= 0 && i < rawPts.length).sort((a, b) => a - b)
    : null;
  if (forced && forced.length > 0) {
    const m = rawPts.length;
    const count = closed ? forced.length : forced.length - 1;
    for (let k = 0; k < count; k += 1) {
      const a = forced[k]!; const b = forced[(k + 1) % forced.length]!;
      const part: CurvePt[] = !closed ? rawPts.slice(a, b + 1) : [];
      if (closed) { let idx = a; while (true) { part.push(rawPts[idx]!); if (idx === b && part.length > 1) break; idx = (idx + 1) % m; if (part.length > m + 1) break; } }
      if (part.length <= 2) { spans.push(part); continue; }
      const sub = resamplePolyline(part, false, step);
      const subCorners = detectCorners(sub, false, cornerAngle, minBend);
      for (let j = 0; j < subCorners.length - 1; j += 1) spans.push(sub.slice(subCorners[j]!, subCorners[j + 1]! + 1));
    }
  } else {
    const pts = resamplePolyline(rawPts, closed, step);
    if (pts.length < 2) return null;
    const corners = detectCorners(pts, closed, cornerAngle, minBend);
    if (closed && corners.length === 0) {
      const smooth = smoothSpanGaussian(pts, true, smoothSigma, options.bounds);
      const n = smooth.length;
      if (n < 4) return segmentsToSubpath([{ p0: smooth[0]!, c1: null, c2: null, p3: smooth[n - 1]! }], false);
      const half = Math.floor(n / 2);
      const spanA = smooth.slice(0, half + 1);
      const spanB = [...smooth.slice(half), smooth[0]!];
      const t0 = normalize(smooth[1]!.x - smooth[n - 1]!.x, smooth[1]!.y - smooth[n - 1]!.y);
      const tHalf = normalize(smooth[(half + 1) % n]!.x - smooth[half - 1]!.x, smooth[(half + 1) % n]!.y - smooth[half - 1]!.y);
      segs.push(
        ...fitCubicSpan(spanA, t0, { x: -tHalf.x, y: -tHalf.y }, fitTol),
        ...fitCubicSpan(spanB, tHalf, { x: -t0.x, y: -t0.y }, fitTol),
      );
      return segmentsToSubpath(segs, true);
    }
    if (closed) {
      const n = pts.length;
      for (let k = 0; k < corners.length; k += 1) {
        const a = corners[k]!; const b = corners[(k + 1) % corners.length]!;
        const span: CurvePt[] = []; let idx = a;
        while (true) { span.push(pts[idx]!); if (idx === b && span.length > 1) break; idx = (idx + 1) % n; if (span.length > n + 1) break; }
        spans.push(span);
      }
    } else {
      for (let k = 0; k < corners.length - 1; k += 1) spans.push(pts.slice(corners[k]!, corners[k + 1]! + 1));
    }
  }

  for (const span of spans) {
    if (span.length <= 2) {
      segs.push({ p0: span[0]!, c1: null, c2: null, p3: span[span.length - 1]! });
      continue;
    }
    const smooth = smoothSpanGaussian(span, false, smoothSigma, options.bounds);
    if (maxChordDistance(smooth) <= fitTol * 0.9) {
      segs.push({ p0: smooth[0]!, c1: null, c2: null, p3: smooth[smooth.length - 1]! });
      continue;
    }
    const t1 = estimateEndTangent(smooth, true, tangentLook);
    const t2 = estimateEndTangent(smooth, false, tangentLook);
    segs.push(...fitCubicSpan(smooth, t1, t2, fitTol));
  }

  return segmentsToSubpath(segs, closed);
}
