/**
 * Hold-still shape smoothing for Brush, Eraser and mask brush: holding the pointer still for 500 ms at the end
 * of a stroke turns it into the smooth line, arc or circle that was meant (via `curveThrough`), and moving before
 * release turns and stretches it live.
 */
import { curveThrough } from '@/lib/hand/shape';
import { evenPoints, type HandPoint } from '@/lib/hand/snapPath';
import type { BrushSample } from '@/tools/paint/brush';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

export const STEADY_HOLD_MS = 500;
export const STEADY_HOLD_SLOP_SCREEN_PX = 5;

export interface SteadyRawPoint extends LocalPoint {
  readonly pressure: number;
}

export type SteadyFittedShape =
  | {
    readonly kind: 'line';
    readonly anchor: LocalPoint;
    readonly handle: LocalPoint;
    readonly pressure: number;
  }
  | {
    readonly kind: 'circle';
    readonly center: LocalPoint;
    readonly radius: number;
    readonly anchor: LocalPoint;
    readonly handle: LocalPoint;
    readonly pressure: number;
  }
  | {
    readonly kind: 'arc';
    readonly anchor: LocalPoint;
    readonly handle: LocalPoint;
    /** Signed bulge perpendicular to chord divided by chord length. */
    readonly sagittaRatio: number;
    readonly pressure: number;
  }
  | {
    readonly kind: 'curve';
    readonly anchor: LocalPoint;
    readonly handle: LocalPoint;
    /** Simplified control points in normalized chord coordinates `(u along, v perp)`. */
    readonly localAnchors: readonly { readonly u: number; readonly v: number }[];
    readonly pressure: number;
  };

function pathLength(points: readonly HandPoint[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i += 1) {
    sum += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  }
  return sum;
}

/** Algebraic Kåsa least-squares circle fit; returns null for collinear points. */
function fitCircleLeastSquares(points: readonly HandPoint[]): { cx: number; cy: number; r: number } | null {
  const n = points.length;
  if (n < 3) return null;
  let mx = 0;
  let my = 0;
  for (const p of points) { mx += p.x; my += p.y; }
  mx /= n;
  my /= n;

  let suu = 0, suv = 0, svv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const p of points) {
    const u = p.x - mx;
    const v = p.y - my;
    const uu = u * u;
    const vv = v * v;
    suu += uu;
    suv += u * v;
    svv += vv;
    suuu += uu * u;
    svvv += vv * v;
    suvv += u * vv;
    svuu += v * uu;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-6) return null;
  const b1 = 0.5 * (suuu + suvv);
  const b2 = 0.5 * (svvv + svuu);
  const uc = (b1 * svv - b2 * suv) / det;
  const vc = (suu * b2 - suv * b1) / det;
  const r = Math.sqrt(Math.max(0, uc * uc + vc * vc + (suu + svv) / n));
  if (!Number.isFinite(r) || r < 1e-3) return null;
  return { cx: mx + uc, cy: my + vc, r };
}

/** Exact circle passing through three non-collinear points. */
function circleThroughThree(a: HandPoint, b: HandPoint, c: HandPoint): { cx: number; cy: number; r: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-6) return null;
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const cx = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const cy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  const r = Math.hypot(a.x - cx, a.y - cy);
  return Number.isFinite(r) && r > 0 ? { cx, cy, r } : null;
}

function circleErrors(points: readonly HandPoint[], cx: number, cy: number, r: number): { rms: number; max: number; sweep: number; monotonic: boolean } {
  let sumSq = 0;
  let maxErr = 0;
  let sweep = 0;
  let posSteps = 0;
  let negSteps = 0;
  let prevAngle = Math.atan2(points[0]!.y - cy, points[0]!.x - cx);
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i]!;
    const err = Math.abs(Math.hypot(p.x - cx, p.y - cy) - r);
    sumSq += err * err;
    if (err > maxErr) maxErr = err;
    if (i > 0) {
      const ang = Math.atan2(p.y - cy, p.x - cx);
      let delta = ang - prevAngle;
      while (delta > Math.PI) delta -= 2 * Math.PI;
      while (delta < -Math.PI) delta += 2 * Math.PI;
      sweep += delta;
      if (delta > 0.03) posSteps += 1;
      else if (delta < -0.03) negSteps += 1;
      prevAngle = ang;
    }
  }
  const major = Math.max(posSteps, negSteps);
  const minor = Math.min(posSteps, negSteps);
  return {
    rms: Math.sqrt(sumSq / Math.max(1, points.length)),
    max: maxErr,
    sweep,
    monotonic: major > 0 && minor <= Math.max(2, major * 0.2),
  };
}

/** Ramer-Douglas-Peucker simplification for smooth curve fallback. */
function simplifyRdp(points: readonly HandPoint[], epsilon: number): HandPoint[] {
  if (points.length <= 2) return [...points];
  const a = points[0]!;
  const b = points[points.length - 1]!;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  let bestDist = -1;
  let bestIdx = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i]!;
    const d = Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
    if (d > bestDist) { bestDist = d; bestIdx = i; }
  }
  if (bestDist <= epsilon) return [a, b];
  const left = simplifyRdp(points.slice(0, bestIdx + 1), epsilon);
  const right = simplifyRdp(points.slice(bestIdx), epsilon);
  return [...left.slice(0, -1), ...right];
}

/**
 * Classifies a hand-drawn stroke into a line, circle, circular arc, or smooth curve.
 * Returns null if the stroke is too short to smooth.
 */
export function fitSteadyShape(raw: readonly SteadyRawPoint[], zoom: number): SteadyFittedShape | null {
  if (raw.length < 4) return null;
  const scale = Math.max(0.25, 1 / Math.max(0.05, zoom));
  const length = pathLength(raw);
  if (length < Math.max(10, 14 * scale)) return null;

  const pressure = raw.reduce((sum, p) => sum + p.pressure, 0) / raw.length;
  const start = raw[0]!;
  const end = raw[raw.length - 1]!;
  const sampled = evenPoints(raw, Math.max(2, length / 48), false);
  if (sampled.length < 4) return null;

  const chord = Math.hypot(end.x - start.x, end.y - start.y);

  // 1. Straight line check
  if (chord >= Math.max(8, 10 * scale) && chord / length >= 0.86) {
    const ux = (end.x - start.x) / chord;
    const uy = (end.y - start.y) / chord;
    let maxDev = 0;
    let prevProj = 0;
    let backtrack = 0;
    for (const p of sampled) {
      const rx = p.x - start.x;
      const ry = p.y - start.y;
      const dev = Math.abs(-ry * ux + rx * uy);
      if (dev > maxDev) maxDev = dev;
      const proj = rx * ux + ry * uy;
      if (proj < prevProj - 4 * scale) backtrack += 1;
      prevProj = proj;
    }
    if (backtrack <= 1 && maxDev <= Math.max(7 * scale, 0.065 * chord)) {
      return { kind: 'line', anchor: { x: start.x, y: start.y }, handle: { x: end.x, y: end.y }, pressure };
    }
  }

  // 2. Closed circle check
  const fittedCircle = fitCircleLeastSquares(sampled);
  if (fittedCircle && fittedCircle.r >= Math.max(5, 8 * scale)) {
    const err = circleErrors(sampled, fittedCircle.cx, fittedCircle.cy, fittedCircle.r);
    const closeGap = chord;
    const looksClosed = closeGap <= Math.max(28 * scale, 0.58 * fittedCircle.r) || Math.abs(err.sweep) >= 1.55 * Math.PI;
    if (looksClosed && err.monotonic && err.rms / fittedCircle.r <= 0.22 && err.max / fittedCircle.r <= 0.36) {
      return {
        kind: 'circle',
        center: { x: fittedCircle.cx, y: fittedCircle.cy },
        radius: fittedCircle.r,
        anchor: { x: fittedCircle.cx, y: fittedCircle.cy },
        handle: { x: end.x, y: end.y },
        pressure,
      };
    }
  }

  // 3. Circular arc check
  if (chord >= Math.max(8, 10 * scale)) {
    const midPt = sampled[Math.floor(sampled.length / 2)]!;
    const threePt = circleThroughThree(start, midPt, end);
    const candidates = [fittedCircle, threePt].filter((c): c is NonNullable<typeof c> => c !== null && c.r >= chord * 0.45 && c.r <= chord * 12);
    let bestArc: { cx: number; cy: number; r: number; rms: number; max: number; sweep: number } | null = null;
    for (const c of candidates) {
      const err = circleErrors(sampled, c.cx, c.cy, c.r);
      if (!err.monotonic || Math.abs(err.sweep) < 0.14 || Math.abs(err.sweep) > 1.85 * Math.PI) continue;
      if (!bestArc || err.rms < bestArc.rms) {
        bestArc = { ...c, rms: err.rms, max: err.max, sweep: err.sweep };
      }
    }
    if (bestArc && bestArc.rms <= Math.max(7 * scale, 0.095 * chord) && bestArc.max <= Math.max(15 * scale, 0.19 * chord)) {
      const ux = (end.x - start.x) / chord;
      const uy = (end.y - start.y) / chord;
      const nx = -uy;
      const ny = ux;
      // Measure signed perpendicular sagitta of the arc midpoint from chord midpoint.
      const midX = (start.x + end.x) * 0.5;
      const midY = (start.y + end.y) * 0.5;
      let peakSigned = 0;
      for (const p of sampled) {
        const s = (p.x - midX) * nx + (p.y - midY) * ny;
        if (Math.abs(s) > Math.abs(peakSigned)) peakSigned = s;
      }
      const sagittaRatio = Math.max(-0.85, Math.min(0.85, peakSigned / chord));
      if (Math.abs(sagittaRatio) >= 0.03) {
        return { kind: 'arc', anchor: { x: start.x, y: start.y }, handle: { x: end.x, y: end.y }, sagittaRatio, pressure };
      }
      return { kind: 'line', anchor: { x: start.x, y: start.y }, handle: { x: end.x, y: end.y }, pressure };
    }
  }

  // 4. General smooth curve fallback (e.g. an S-curve) via RDP anchors + `curveThrough`
  const eps = Math.max(4 * scale, length * 0.03);
  let anchors = simplifyRdp(sampled, eps);
  if (anchors.length > 8) anchors = simplifyRdp(sampled, eps * 2);
  if (anchors.length < 3) {
    return { kind: 'line', anchor: { x: start.x, y: start.y }, handle: { x: end.x, y: end.y }, pressure };
  }
  const span = Math.max(1, chord);
  const ux = chord > 1 ? (end.x - start.x) / chord : 1;
  const uy = chord > 1 ? (end.y - start.y) / chord : 0;
  const localAnchors = anchors.map((p) => {
    const rx = p.x - start.x;
    const ry = p.y - start.y;
    return { u: (rx * ux + ry * uy) / span, v: (-rx * uy + ry * ux) / span };
  });
  return { kind: 'curve', anchor: { x: start.x, y: start.y }, handle: { x: end.x, y: end.y }, localAnchors, pressure };
}

function snapLineAngle(anchor: LocalPoint, handle: LocalPoint): LocalPoint {
  const dx = handle.x - anchor.x;
  const dy = handle.y - anchor.y;
  const r = Math.hypot(dx, dy);
  if (r < 1e-3) return handle;
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: anchor.x + Math.cos(angle) * r, y: anchor.y + Math.sin(angle) * r };
}

/** Evaluates a fitted shape for a live `handle` position so it can be turned and stretched smoothly before release. */
export function evaluateSteadyShape(
  shape: SteadyFittedShape,
  rawHandle: LocalPoint,
  shiftKey = false,
): { readonly samples: BrushSample[]; readonly handle: LocalPoint; readonly closed: boolean } {
  const handle = shape.kind === 'line' && shiftKey ? snapLineAngle(shape.anchor, rawHandle) : rawHandle;
  const pressure = shape.pressure;

  if (shape.kind === 'line') {
    const dist = Math.hypot(handle.x - shape.anchor.x, handle.y - shape.anchor.y);
    const steps = Math.max(2, Math.ceil(dist / 3));
    const samples: BrushSample[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      samples.push({
        x: shape.anchor.x + (handle.x - shape.anchor.x) * t,
        y: shape.anchor.y + (handle.y - shape.anchor.y) * t,
        pressure,
      });
    }
    return { samples, handle, closed: false };
  }

  if (shape.kind === 'circle') {
    const radius = Math.max(2, Math.hypot(handle.x - shape.center.x, handle.y - shape.center.y));
    const startAngle = Math.atan2(handle.y - shape.center.y, handle.x - shape.center.x);
    const ctrlCount = 24;
    const ctrl: { x: number; y: number; press: number }[] = [];
    for (let i = 0; i < ctrlCount; i += 1) {
      const a = startAngle + (i / ctrlCount) * Math.PI * 2;
      ctrl.push({ x: shape.center.x + Math.cos(a) * radius, y: shape.center.y + Math.sin(a) * radius, press: pressure });
    }
    const smooth = curveThrough(ctrl, true, 2.5);
    const samples: BrushSample[] = smooth.map((p) => ({ x: p.x, y: p.y, pressure: p.press }));
    if (samples.length > 0) samples.push({ ...samples[0]! });
    return { samples, handle, closed: true };
  }

  if (shape.kind === 'arc') {
    const dx = handle.x - shape.anchor.x;
    const dy = handle.y - shape.anchor.y;
    const chord = Math.hypot(dx, dy);
    if (chord < 2) {
      return { samples: [{ x: shape.anchor.x, y: shape.anchor.y, pressure }], handle, closed: false };
    }
    const ux = dx / chord;
    const uy = dy / chord;
    const nx = -uy;
    const ny = ux;
    const sagitta = shape.sagittaRatio * chord;
    const apex = {
      x: (shape.anchor.x + handle.x) * 0.5 + nx * sagitta,
      y: (shape.anchor.y + handle.y) * 0.5 + ny * sagitta,
    };
    const circle = circleThroughThree(shape.anchor, apex, handle);
    if (!circle) {
      return evaluateSteadyShape({ kind: 'line', anchor: shape.anchor, handle, pressure }, handle, false);
    }
    const a0 = Math.atan2(shape.anchor.y - circle.cy, shape.anchor.x - circle.cx);
    const am = Math.atan2(apex.y - circle.cy, apex.x - circle.cx);
    const a1 = Math.atan2(handle.y - circle.cy, handle.x - circle.cx);
    const normDelta = (from: number, to: number) => {
      let d = to - from;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      return d;
    };
    // Pick the arc direction from a0 to a1 that passes through am.
    const dMid = normDelta(a0, am);
    let sweep = normDelta(a0, a1);
    if ((dMid > 0 && sweep < 0) || (dMid < 0 && sweep > 0)) {
      sweep += dMid > 0 ? Math.PI * 2 : -Math.PI * 2;
    }
    const ctrlCount = Math.max(8, Math.min(28, Math.ceil(Math.abs(sweep) * circle.r / 12)));
    const ctrl: { x: number; y: number; press: number }[] = [];
    for (let i = 0; i <= ctrlCount; i += 1) {
      const a = a0 + (sweep * i) / ctrlCount;
      ctrl.push({ x: circle.cx + Math.cos(a) * circle.r, y: circle.cy + Math.sin(a) * circle.r, press: pressure });
    }
    const smooth = curveThrough(ctrl, false, 2.5);
    return { samples: smooth.map((p) => ({ x: p.x, y: p.y, pressure: p.press })), handle, closed: false };
  }

  // General smooth curve transformed into the live `anchor -> handle` frame.
  const dx = handle.x - shape.anchor.x;
  const dy = handle.y - shape.anchor.y;
  const chord = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / chord;
  const uy = dy / chord;
  const ctrl = shape.localAnchors.map(({ u, v }) => ({
    x: shape.anchor.x + (u * ux - v * uy) * chord,
    y: shape.anchor.y + (u * uy + v * ux) * chord,
    press: pressure,
  }));
  const smooth = curveThrough(ctrl, false, 2.5);
  return { samples: smooth.map((p) => ({ x: p.x, y: p.y, pressure: p.press })), handle, closed: false };
}
