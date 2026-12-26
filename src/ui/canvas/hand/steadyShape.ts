/** Hold-still shape smoothing for Brush, Eraser and mask brush: 500 ms hold turns a stroke into a smooth line, arc or circle (`curveThrough`). */
import { curveThrough } from '@/lib/hand/shape';
import { evenPoints, type HandPoint } from '@/lib/hand/snapPath';
import type { BrushSample } from '@/tools/paint/brush';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

export const STEADY_HOLD_MS = 500;
export const STEADY_HOLD_SLOP_SCREEN_PX = 5;
export interface SteadyRawPoint extends LocalPoint { readonly pressure: number }
export type SteadyFittedShape =
  | { readonly kind: 'line'; readonly anchor: LocalPoint; readonly handle: LocalPoint; readonly pressure: number }
  | { readonly kind: 'circle'; readonly center: LocalPoint; readonly radius: number; readonly anchor: LocalPoint; readonly handle: LocalPoint; readonly pressure: number }
  | { readonly kind: 'arc'; readonly anchor: LocalPoint; readonly handle: LocalPoint; readonly sagittaRatio: number; readonly pressure: number };

const normAngle = (d: number) => { let v = d; while (v > Math.PI) v -= 2 * Math.PI; while (v < -Math.PI) v += 2 * Math.PI; return v; };

function fitCircle(pts: readonly HandPoint[]) {
  const n = pts.length;
  if (n < 3) return null;
  let mx = 0, my = 0, suu = 0, suv = 0, svv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const p of pts) { mx += p.x; my += p.y; }
  mx /= n; my /= n;
  for (const p of pts) { const u = p.x - mx, v = p.y - my, uu = u * u, vv = v * v; suu += uu; suv += u * v; svv += vv; suuu += uu * u; svvv += vv * v; suvv += u * vv; svuu += v * uu; }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-6) return null;
  const b1 = 0.5 * (suuu + suvv), b2 = 0.5 * (svvv + svuu), uc = (b1 * svv - b2 * suv) / det, vc = (suu * b2 - suv * b1) / det;
  const r = Math.sqrt(Math.max(0, uc * uc + vc * vc + (suu + svv) / n));
  return Number.isFinite(r) && r >= 1e-3 ? { cx: mx + uc, cy: my + vc, r } : null;
}
function circleThroughThree(a: HandPoint, b: HandPoint, c: HandPoint) {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-6) return null;
  const a2 = a.x * a.x + a.y * a.y, b2 = b.x * b.x + b.y * b.y, c2 = c.x * c.x + c.y * c.y;
  const cx = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d, cy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  const r = Math.hypot(a.x - cx, a.y - cy);
  return Number.isFinite(r) && r > 0 ? { cx, cy, r } : null;
}
function circleStats(pts: readonly HandPoint[], cx: number, cy: number, r: number) {
  let sumSq = 0, max = 0, sweep = 0, pos = 0, neg = 0, prev = Math.atan2(pts[0]!.y - cy, pts[0]!.x - cx);
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i]!, err = Math.abs(Math.hypot(p.x - cx, p.y - cy) - r);
    sumSq += err * err; if (err > max) max = err;
    if (i > 0) { const da = normAngle(Math.atan2(p.y - cy, p.x - cx) - prev); sweep += da; if (da > 0.03) pos += 1; else if (da < -0.03) neg += 1; prev += da; }
  }
  const major = Math.max(pos, neg);
  return { rms: Math.sqrt(sumSq / pts.length), max, sweep, monotonic: major > 0 && Math.min(pos, neg) <= Math.max(2, major * 0.2) };
}

export function fitSteadyShape(raw: readonly SteadyRawPoint[], zoom: number): SteadyFittedShape | null {
  if (raw.length < 4) return null;
  const scale = Math.max(0.25, 1 / Math.max(0.05, zoom));
  let length = 0;
  for (let i = 1; i < raw.length; i += 1) length += Math.hypot(raw[i]!.x - raw[i - 1]!.x, raw[i]!.y - raw[i - 1]!.y);
  if (length < Math.max(10, 14 * scale)) return null;
  const pressure = raw.reduce((s, p) => s + p.pressure, 0) / raw.length, start = raw[0]!, end = raw[raw.length - 1]!;
  const sampled = evenPoints(raw, Math.max(2, length / 48), false);
  if (sampled.length < 4) return null;
  const chord = Math.hypot(end.x - start.x, end.y - start.y);

  if (chord >= Math.max(8, 10 * scale) && chord / length >= 0.86) {
    const ux = (end.x - start.x) / chord, uy = (end.y - start.y) / chord;
    let maxDev = 0, prevProj = 0, back = 0;
    for (const p of sampled) { const rx = p.x - start.x, ry = p.y - start.y, proj = rx * ux + ry * uy; maxDev = Math.max(maxDev, Math.abs(-ry * ux + rx * uy)); if (proj < prevProj - 4 * scale) back += 1; prevProj = proj; }
    if (back <= 1 && maxDev <= Math.max(7 * scale, 0.065 * chord)) return { kind: 'line', anchor: { x: start.x, y: start.y }, handle: { x: end.x, y: end.y }, pressure };
  }
  const circle = fitCircle(sampled);
  if (circle && circle.r >= Math.max(5, 8 * scale)) {
    const st = circleStats(sampled, circle.cx, circle.cy, circle.r);
    if ((chord <= Math.max(28 * scale, 0.58 * circle.r) || Math.abs(st.sweep) >= 1.55 * Math.PI) && st.monotonic && st.rms / circle.r <= 0.22 && st.max / circle.r <= 0.36) {
      return { kind: 'circle', center: { x: circle.cx, y: circle.cy }, radius: circle.r, anchor: { x: circle.cx, y: circle.cy }, handle: { x: end.x, y: end.y }, pressure };
    }
  }
  if (chord >= Math.max(8, 10 * scale)) {
    const cands = [circle, circleThroughThree(start, sampled[sampled.length >> 1]!, end)].filter((c): c is NonNullable<typeof c> => c !== null && c.r >= chord * 0.45 && c.r <= chord * 12);
    let best: { rms: number; max: number } | null = null;
    for (const c of cands) { const st = circleStats(sampled, c.cx, c.cy, c.r); if (st.monotonic && Math.abs(st.sweep) >= 0.14 && Math.abs(st.sweep) <= 1.85 * Math.PI && (!best || st.rms < best.rms)) best = st; }
    if (best && best.rms <= Math.max(7 * scale, 0.095 * chord) && best.max <= Math.max(15 * scale, 0.19 * chord)) {
      const nx = -(end.y - start.y) / chord, ny = (end.x - start.x) / chord, mx = (start.x + end.x) * 0.5, my = (start.y + end.y) * 0.5;
      let peak = 0;
      for (const p of sampled) { const s = (p.x - mx) * nx + (p.y - my) * ny; if (Math.abs(s) > Math.abs(peak)) peak = s; }
      const sagittaRatio = Math.max(-0.85, Math.min(0.85, peak / chord));
      if (Math.abs(sagittaRatio) >= 0.03) return { kind: 'arc', anchor: { x: start.x, y: start.y }, handle: { x: end.x, y: end.y }, sagittaRatio, pressure };
    }
  }
  return chord >= Math.max(8, 10 * scale) && chord / length >= 0.72
    ? { kind: 'line', anchor: { x: start.x, y: start.y }, handle: { x: end.x, y: end.y }, pressure }
    : null;
}

export function evaluateSteadyShape(shape: SteadyFittedShape, rawHandle: LocalPoint, shiftKey = false): { readonly samples: BrushSample[]; readonly handle: LocalPoint; readonly closed: boolean } {
  let handle = rawHandle;
  if (shape.kind === 'line' && shiftKey) {
    const r = Math.hypot(rawHandle.x - shape.anchor.x, rawHandle.y - shape.anchor.y);
    if (r >= 1e-3) { const a = Math.round(Math.atan2(rawHandle.y - shape.anchor.y, rawHandle.x - shape.anchor.x) / (Math.PI / 4)) * (Math.PI / 4); handle = { x: shape.anchor.x + Math.cos(a) * r, y: shape.anchor.y + Math.sin(a) * r }; }
  }
  const { pressure } = shape;
  if (shape.kind === 'line') {
    const steps = Math.max(2, Math.ceil(Math.hypot(handle.x - shape.anchor.x, handle.y - shape.anchor.y) / 3));
    return { samples: Array.from({ length: steps + 1 }, (_, i) => ({ x: shape.anchor.x + (handle.x - shape.anchor.x) * (i / steps), y: shape.anchor.y + (handle.y - shape.anchor.y) * (i / steps), pressure })), handle, closed: false };
  }
  if (shape.kind === 'circle') {
    const r = Math.max(2, Math.hypot(handle.x - shape.center.x, handle.y - shape.center.y)), a0 = Math.atan2(handle.y - shape.center.y, handle.x - shape.center.x);
    const ctrl = Array.from({ length: 24 }, (_, i) => ({ x: shape.center.x + Math.cos(a0 + (i / 24) * Math.PI * 2) * r, y: shape.center.y + Math.sin(a0 + (i / 24) * Math.PI * 2) * r, press: pressure }));
    const samples: BrushSample[] = curveThrough(ctrl, true, 2.5).map((p) => ({ x: p.x, y: p.y, pressure: p.press }));
    if (samples.length) samples.push({ ...samples[0]! });
    return { samples, handle, closed: true };
  }
  const dx = handle.x - shape.anchor.x, dy = handle.y - shape.anchor.y, chord = Math.hypot(dx, dy);
  if (chord < 2) return { samples: [{ x: shape.anchor.x, y: shape.anchor.y, pressure }], handle, closed: false };
  const apex = { x: (shape.anchor.x + handle.x) * 0.5 - (dy / chord) * shape.sagittaRatio * chord, y: (shape.anchor.y + handle.y) * 0.5 + (dx / chord) * shape.sagittaRatio * chord };
  const circle = circleThroughThree(shape.anchor, apex, handle);
  if (!circle) return evaluateSteadyShape({ kind: 'line', anchor: shape.anchor, handle, pressure }, handle);
  const a0 = Math.atan2(shape.anchor.y - circle.cy, shape.anchor.x - circle.cx), dMid = normAngle(Math.atan2(apex.y - circle.cy, apex.x - circle.cx) - a0);
  let sweep = normAngle(Math.atan2(handle.y - circle.cy, handle.x - circle.cx) - a0);
  if ((dMid > 0 && sweep < 0) || (dMid < 0 && sweep > 0)) sweep += dMid > 0 ? Math.PI * 2 : -Math.PI * 2;
  const count = Math.max(8, Math.min(28, Math.ceil((Math.abs(sweep) * circle.r) / 12)));
  const ctrl = Array.from({ length: count + 1 }, (_, i) => ({ x: circle.cx + Math.cos(a0 + (sweep * i) / count) * circle.r, y: circle.cy + Math.sin(a0 + (sweep * i) / count) * circle.r, press: pressure }));
  return { samples: curveThrough(ctrl, false, 2.5).map((p) => ({ x: p.x, y: p.y, pressure: p.press })), handle, closed: false };
}
