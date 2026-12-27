import type { CurvePt } from './paintByNumbersCurves';
import type { TrackedLine } from './paintByNumbersLines';

const LEAST = 0.10; const WOBBLE = 0.0045; const BOW = 0.0016; const BOW_PER_LEN = 0.0075; const CLEAR = 0.97;
const CORNER_GAP = 14; const MAX_GAP_IDX = 22;
const SHORT_LEAST = 0.038; const SHORT_WOBBLE = 0.0016; const SHORT_BOW = 0.0014; const TAPER = 6;

export interface KeepOutDisk { readonly x: number; readonly y: number; readonly r: number }
type Bounds = Readonly<{ width: number; height: number }>;
interface Stretch {
  readonly from: number; readonly to: number; readonly cx: number; readonly cy: number; readonly tx: number; readonly ty: number;
  start: CurvePt; end: CurvePt; joined?: boolean; prevJoined?: boolean;
}
export interface StraightenedLine { readonly points: CurvePt[]; readonly corners: number[] }
export interface FinalizedLine {
  readonly strong: boolean; readonly closed: boolean; readonly points: CurvePt[]; readonly corners: number[];
  readonly headShift?: CurvePt; readonly tailShift?: CurvePt;
}

export const ptKey = (p: CurvePt): string => `${p.x.toString()},${p.y.toString()}`;
const onLine = (p: CurvePt, cx: number, cy: number, tx: number, ty: number): CurvePt => { const u = (p.x - cx) * tx + (p.y - cy) * ty; return { x: cx + tx * u, y: cy + ty * u }; };
const onSeg = (p: CurvePt, a: CurvePt, b: CurvePt): CurvePt => { const dx = b.x - a.x; const dy = b.y - a.y; const l2 = dx * dx + dy * dy; if (l2 < 1e-8) return a; const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)); return { x: a.x + dx * t, y: a.y + dy * t }; };
const onBorder = (p: CurvePt, b?: Bounds): boolean => Boolean(b && (p.x <= 0.5 || p.x >= b.width - 0.5 || p.y <= 0.5 || p.y >= b.height - 0.5));
const inBounds = (p: CurvePt, b?: Bounds): boolean => !b || (p.x >= 0 && p.x <= b.width && p.y >= 0 && p.y <= b.height);
const clampPt = (p: CurvePt, b?: Bounds): CurvePt => (b ? { x: Math.max(0, Math.min(b.width, p.x)), y: Math.max(0, Math.min(b.height, p.y)) } : p);

function clipToBounds(p: CurvePt, cx: number, cy: number, b?: Bounds): CurvePt {
  if (!b || inBounds(p, b)) return p;
  let t = 1; const dx = p.x - cx; const dy = p.y - cy;
  if (p.x < 0 && dx < -1e-9) t = Math.min(t, -cx / dx);
  else if (p.x > b.width && dx > 1e-9) t = Math.min(t, (b.width - cx) / dx);
  if (p.y < 0 && dy < -1e-9) t = Math.min(t, -cy / dy);
  else if (p.y > b.height && dy > 1e-9) t = Math.min(t, (b.height - cy) / dy);
  return clampPt({ x: cx + dx * Math.max(0, t), y: cy + dy * Math.max(0, t) }, b);
}

function segClearOfNumbers(a: CurvePt, b: CurvePt, keepOut?: readonly KeepOutDisk[]): boolean {
  if (!keepOut?.length) return true;
  const dx = b.x - a.x; const dy = b.y - a.y; const l2 = dx * dx + dy * dy;
  for (const d of keepOut) {
    const t = l2 > 1e-8 ? Math.max(0, Math.min(1, ((d.x - a.x) * dx + (d.y - a.y) * dy) / l2)) : 0;
    const rx = a.x + dx * t - d.x; const ry = a.y + dy * t - d.y;
    if (rx * rx + ry * ry < d.r * d.r) return false;
  }
  return true;
}

function intersectStretches(a: Stretch, b: Stretch, minDet: number, bounds?: Bounds, keepOut?: readonly KeepOutDisk[]): CurvePt | null {
  const det = a.tx * b.ty - a.ty * b.tx;
  let corner: CurvePt | null = null;
  if (Math.abs(det) >= minDet) {
    const t = ((b.cx - a.cx) * b.ty - (b.cy - a.cy) * b.tx) / det;
    corner = { x: a.cx + t * a.tx, y: a.cy + t * a.ty };
  } else if (minDet <= 0.3 && a.tx * b.tx + a.ty * b.ty > 0.7 && Math.hypot(b.start.x - a.end.x, b.start.y - a.end.y) <= 4) {
    corner = { x: (a.end.x + b.start.x) * 0.5, y: (a.end.y + b.start.y) * 0.5 };
  }
  if (!corner || !inBounds(corner, bounds)) return null;
  if (Math.hypot(corner.x - a.end.x, corner.y - a.end.y) > 12 || Math.hypot(corner.x - b.start.x, corner.y - b.start.y) > 12) return null;
  return segClearOfNumbers(a.start, corner, keepOut) && segClearOfNumbers(corner, b.end, keepOut) ? corner : null;
}

function applyTaper(
  startIdx: number, dir: -1 | 1, dx: number, dy: number, closed: boolean, n: number,
  getBase: (idx: number) => CurvePt | null, canVisit: (idx: number) => boolean,
  onShifted: (idx: number, p: CurvePt) => void, bounds?: Bounds,
): void {
  if (Math.hypot(dx, dy) <= 0.1) return;
  for (let d = 1; d <= TAPER; d += 1) {
    const idx = closed ? ((startIdx + dir * d) % n + n) % n : startIdx + dir * d;
    if (idx < 0 || idx >= n || (!closed && (idx === 0 || idx === n - 1)) || !canVisit(idx)) break;
    const base = getBase(idx);
    if (!base || onBorder(base, bounds)) break;
    const w = (TAPER + 1 - d) / (TAPER + 1);
    onShifted(idx, clampPt({ x: base.x + dx * w, y: base.y + dy * w }, bounds));
  }
}

interface AnalyzedLine {
  readonly pts: readonly CurvePt[]; readonly work: CurvePt[]; readonly bestI: number;
  readonly stretches: Stretch[]; readonly stretchOf: Int32Array; readonly gapCorner: Array<CurvePt | null>;
}

function analyzeLine(
  points: readonly CurvePt[], closed: boolean, long: number,
  clear: (p: CurvePt) => number, bounds?: Bounds, moved?: Map<string, CurvePt>, keepOut?: readonly KeepOutDisk[],
): AnalyzedLine {
  const n = points.length;
  let pts = points; let bestI = 0;
  if (closed && n >= 12) {
    let minDot = 2; const k = Math.min(6, Math.floor(n / 4));
    for (let i = 0; i < n; i += 1) {
      const p = pts[i]!; const a = pts[(i - k + n) % n]!; const b = pts[(i + k) % n]!;
      const l1 = Math.hypot(p.x - a.x, p.y - a.y); const l2 = Math.hypot(b.x - p.x, b.y - p.y);
      const d = l1 > 1e-5 && l2 > 1e-5 ? ((p.x - a.x) * (b.x - p.x) + (p.y - a.y) * (b.y - p.y)) / (l1 * l2) : 1;
      if (d < minDot) { minDot = d; bestI = i; }
    }
    if (bestI > 0) pts = [...pts.slice(bestI), ...pts.slice(0, bestI)];
  }
  const work = pts.map((p) => ({ x: p.x, y: p.y }));
  const stretchOf = new Int32Array(n).fill(-1);
  const gapCorner: Array<CurvePt | null> = new Array<CurvePt | null>(n).fill(null);
  if (n < 12) return { pts, work, bestI, stretches: [], stretchOf, gapCorner };

  const sx = new Float64Array(n + 1); const sy = new Float64Array(n + 1);
  const sxx = new Float64Array(n + 1); const syy = new Float64Array(n + 1); const sxy = new Float64Array(n + 1);
  for (let i = 0; i < n; i += 1) {
    const { x, y } = pts[i]!;
    sx[i + 1] = sx[i]! + x; sy[i + 1] = sy[i]! + y;
    sxx[i + 1] = sxx[i]! + x * x; syy[i + 1] = syy[i]! + y * y; sxy[i + 1] = sxy[i]! + x * y;
  }

  const fitStretch = (from: number, to: number, minLenSq: number, maxOffSq: number, maxMost: number, maxEnd: number, bowRatio: number, bowPerLen: number): Stretch | null => {
    const dx = pts[to]!.x - pts[from]!.x; const dy = pts[to]!.y - pts[from]!.y; const lenSq = dx * dx + dy * dy;
    if (lenSq < minLenSq) return null;
    const m = to - from + 1;
    const cx = (sx[to + 1]! - sx[from]!) / m; const cy = (sy[to + 1]! - sy[from]!) / m;
    const a = (sxx[to + 1]! - sxx[from]!) / m - cx * cx; const b = (syy[to + 1]! - syy[from]!) / m - cy * cy; const c = (sxy[to + 1]! - sxy[from]!) / m - cx * cy;
    if ((a + b) * 0.5 - Math.hypot((a - b) * 0.5, c) > maxOffSq) return null;
    const turn = 0.5 * Math.atan2(2 * c, a - b); const flip = dx * Math.cos(turn) + dy * Math.sin(turn) < 0 ? -1 : 1;
    const tx = Math.cos(turn) * flip; const ty = Math.sin(turn) * flip;
    if (Math.abs(-(pts[from]!.x - cx) * ty + (pts[from]!.y - cy) * tx) > maxEnd || Math.abs(-(pts[to]!.x - cx) * ty + (pts[to]!.y - cy) * tx) > maxEnd) return null;
    const len = Math.sqrt(lenSq); const half = len * 0.5; let bow = 0; let sq = 0;
    for (let i = from; i <= to; i += 1) {
      const px = pts[i]!.x - cx; const py = pts[i]!.y - cy; const v = -px * ty + py * tx;
      if (Math.abs(v) > maxMost) return null;
      const s = ((px * tx + py * ty) / half) ** 2 - 1 / 3; bow += v * s; sq += s * s;
    }
    if (sq <= 1e-9 || Math.abs(bow / sq) > Math.min(Math.max(bowRatio * long, 0.004 * len), bowPerLen * len)) return null;
    const start = !closed && from === 0 ? pts[0]! : clipToBounds(onLine(pts[from]!, cx, cy, tx, ty), cx, cy, bounds);
    const end = !closed && to === n - 1 ? pts[n - 1]! : clipToBounds(onLine(pts[to]!, cx, cy, tx, ty), cx, cy, bounds);
    // Evaluate photo edge agreement along the actual drawn segment (start -> end).
    let was = 0; let now = 0;
    for (let i = from; i <= to; i += 2) { was += clear(pts[i]!); now += clear(onSeg(pts[i]!, start, end)); }
    return now >= was * CLEAR && segClearOfNumbers(start, end, keepOut) ? { from, to, cx, cy, tx, ty, start, end } : null;
  };

  const minLenSq = (LEAST * long) ** 2; const maxOffSq = (WOBBLE * long) ** 2;
  const maxMost = WOBBLE * 2.6 * long; const maxEnd = Math.min(2.2, WOBBLE * long * 0.65);
  const taken = new Uint8Array(n); const stretches: Stretch[] = []; const step = Math.max(1, Math.floor(n / 160));

  for (;;) {
    let best: Stretch | null = null; let bestLenSq = minLenSq - 1e-9; let bestR0 = 0; let bestR1 = n - 1;
    for (let r0 = 0; r0 < n; ) {
      while (r0 < n && taken[r0]) r0 += 1;
      if (r0 >= n) break;
      let r1 = r0; while (r1 + 1 < n && !taken[r1 + 1]) r1 += 1;
      for (let from = r0; from <= r1 - 9; from += step) {
        for (let to = r1; to > from + 8; to -= step) {
          const l2 = (pts[to]!.x - pts[from]!.x) ** 2 + (pts[to]!.y - pts[from]!.y) ** 2;
          if (l2 <= bestLenSq) continue;
          const cand = fitStretch(from, to, minLenSq, maxOffSq, maxMost, maxEnd, BOW, BOW_PER_LEN);
          if (cand) { best = cand; bestLenSq = l2; bestR0 = r0; bestR1 = r1; break; }
        }
      }
      r0 = r1 + 1;
    }
    if (!best) break;
    // Refine coarse-step boundaries to 1-vertex precision so long polylines still intersect corners cleanly.
    if (step > 1) {
      for (let f = Math.max(bestR0, best.from - step + 1); f < best.from; f += 1) {
        const c = fitStretch(f, best.to, minLenSq, maxOffSq, maxMost, maxEnd, BOW, BOW_PER_LEN); if (c) { best = c; break; }
      }
      for (let t = Math.min(bestR1, best.to + step - 1); t > best.to; t -= 1) {
        const c = fitStretch(best.from, t, minLenSq, maxOffSq, maxMost, maxEnd, BOW, BOW_PER_LEN); if (c) { best = c; break; }
      }
    }
    stretches.push(best);
    for (let i = best.from; i <= best.to; i += 1) taken[i] = 1;
  }

  // Pass 2: pick up shorter crisp straight sides (e.g. a picture frame side) meeting an accepted stretch at a sharp corner.
  if (stretches.length > 0) {
    const sMinSq = (SHORT_LEAST * long) ** 2; const sOffSq = (SHORT_WOBBLE * long) ** 2;
    const maxSpan = Math.ceil(LEAST * long * 1.4); const baseCount = stretches.length;
    const findShort = (s: Stretch, dir: 1 | -1) => {
      const base = dir > 0 ? s.to : s.from;
      if (dir > 0 ? base + 12 >= n : base - 12 < 0) return;
      let bestShort: Stretch | null = null; let bestSq = sMinSq - 1e-9;
      for (let g = 1; g <= MAX_GAP_IDX; g += 2) {
        const near = base + dir * g;
        if (near < 0 || near >= n || taken[near]) break;
        if (Math.hypot(pts[near]!.x - pts[base]!.x, pts[near]!.y - pts[base]!.y) > CORNER_GAP) break;
        let farLim = near; const lim = dir > 0 ? Math.min(n - 1, near + maxSpan) : Math.max(0, near - maxSpan);
        while (farLim !== lim && !taken[farLim + dir]) farLim += dir;
        for (let far = farLim; (far - near) * dir > 8; far -= dir * 2) {
          const from = dir > 0 ? near : far; const to = dir > 0 ? far : near;
          const l2 = (pts[to]!.x - pts[from]!.x) ** 2 + (pts[to]!.y - pts[from]!.y) ** 2;
          if (l2 <= bestSq) continue;
          const c = fitStretch(from, to, sMinSq, sOffSq, 2.2, 1.6, SHORT_BOW, 0.04);
          if (c && intersectStretches(dir > 0 ? s : c, dir > 0 ? c : s, 0.72, bounds, keepOut)) { bestShort = c; bestSq = l2; break; }
        }
      }
      if (bestShort) { stretches.push(bestShort); for (let i = bestShort.from; i <= bestShort.to; i += 1) taken[i] = 1; }
    };
    for (let idx = 0; idx < baseCount; idx += 1) { findShort(stretches[idx]!, 1); findShort(stretches[idx]!, -1); }
  }

  if (!stretches.length) return { pts, work, bestI, stretches, stretchOf, gapCorner };
  stretches.sort((u, v) => u.from - v.from);
  stretches.forEach((s, si) => { for (let i = s.from; i <= s.to; i += 1) stretchOf[i] = si; });

  for (let k = 0; k < (closed && stretches.length >= 2 ? stretches.length : stretches.length - 1); k += 1) {
    const a = stretches[k]!; const b = stretches[(k + 1) % stretches.length]!;
    const gapIdx = k + 1 < stretches.length ? b.from - a.to : n - a.to + b.from;
    if (gapIdx > MAX_GAP_IDX || Math.hypot(pts[b.from]!.x - pts[a.to]!.x, pts[b.from]!.y - pts[a.to]!.y) > CORNER_GAP) continue;
    const corner = intersectStretches(a, b, 0.25, bounds, keepOut);
    if (!corner) continue;
    a.end = corner; b.start = corner; a.joined = true; b.prevJoined = true;
    for (let j = 1; j < gapIdx; j += 1) { const gi = (a.to + j) % n; gapCorner[gi] = corner; moved?.set(ptKey(pts[gi]!), corner); }
  }

  for (const s of stretches) {
    const canVisit = (i: number) => !taken[i] && !gapCorner[i];
    const onShifted = (i: number, p: CurvePt) => { work[i] = p; moved?.set(ptKey(pts[i]!), p); };
    if (!s.prevJoined) applyTaper(s.from, -1, s.start.x - pts[s.from]!.x, s.start.y - pts[s.from]!.y, closed, n, (i) => pts[i]!, canVisit, onShifted, bounds);
    if (!s.joined) applyTaper(s.to, 1, s.end.x - pts[s.to]!.x, s.end.y - pts[s.to]!.y, closed, n, (i) => pts[i]!, canVisit, onShifted, bounds);
    if (moved) for (let i = s.from; i <= s.to; i += 1) {
      if (!closed && (i === 0 || i === n - 1)) continue;
      moved.set(ptKey(pts[i]!), i === s.from ? s.start : i === s.to ? s.end : onSeg(pts[i]!, s.start, s.end));
    }
  }
  return { pts, work, bestI, stretches, stretchOf, gapCorner };
}

interface EmittedPiece {
  readonly strong: boolean; readonly closed: boolean; readonly origPts: readonly CurvePt[];
  readonly points: CurvePt[]; readonly corners: number[];
  readonly headStretchOrig: readonly CurvePt[] | null; readonly tailStretchOrig: readonly CurvePt[] | null;
  readonly origOfOut: Array<CurvePt | null>;
}

function emitSlice(an: AnalyzedLine, closed: boolean, strong: boolean, rStart: number, stepCount: number): EmittedPiece {
  const { pts, work, stretches, stretchOf, gapCorner } = an;
  const n = pts.length; const out: CurvePt[] = []; const corners: number[] = []; const origOfOut: Array<CurvePt | null> = [];
  const totalSteps = closed ? stepCount : stepCount + 1;
  const origPts = Array.from({ length: totalSteps }, (_, s) => pts[(rStart + s) % n]!);
  const push = (p: CurvePt, c: boolean, orig: CurvePt | null) => {
    const prev = out.at(-1);
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < 1e-4) { if (c && corners.at(-1) !== out.length - 1) corners.push(out.length - 1); return; }
    out.push(p); origOfOut.push(orig); if (c) corners.push(out.length - 1);
  };
  let headStretchOrig: CurvePt[] | null = null; let tailStretchOrig: CurvePt[] | null = null;
  for (let step = 0; step < totalSteps; step += 1) {
    const idx = (rStart + step) % n; const si = stretchOf[idx]!;
    if (si >= 0) {
      const st = stretches[si]!;
      const mapAt = (i: number): CurvePt => (i === st.from ? st.start : i === st.to ? st.end : onSeg(pts[i]!, st.start, st.end));
      const runStart = step; const runOrig: CurvePt[] = [pts[idx]!];
      while (step + 1 < totalSteps && stretchOf[(rStart + step + 1) % n] === si) { step += 1; runOrig.push(pts[(rStart + step) % n]!); }
      const endIdx = (rStart + step) % n;
      push(mapAt(idx), true, null);
      if (endIdx !== idx) {
        push(mapAt(endIdx), true, null);
        if (runStart === 0) headStretchOrig = runOrig;
        if (step === totalSteps - 1) tailStretchOrig = runOrig;
      }
    } else if (gapCorner[idx]) {
      const corner = gapCorner[idx]!;
      while (step + 1 < totalSteps && gapCorner[(rStart + step + 1) % n] === corner) step += 1;
      push(corner, true, null);
    } else {
      push(work[idx]!, false, pts[idx]!);
    }
  }
  if (closed && out.length > 2 && Math.hypot(out.at(-1)!.x - out[0]!.x, out.at(-1)!.y - out[0]!.y) < 1e-4) {
    out.pop(); origOfOut.pop(); if (corners.at(-1) === out.length) corners.pop();
  }
  return { strong, closed, origPts, points: out, corners, headStretchOrig, tailStretchOrig, origOfOut };
}

/** Lays long wobbling stretches onto their straight lines, intersects adjacent stretches into sharp corners, and keeps curves intact. */
export function straightenLine(
  points: readonly CurvePt[], closed: boolean, long: number,
  clear: (p: CurvePt) => number = () => 1, bounds?: Bounds, moved?: Map<string, CurvePt>, keepOut?: readonly KeepOutDisk[],
): StraightenedLine {
  const an = analyzeLine(points, closed, long, clear, bounds, moved, keepOut);
  if (!an.stretches.length) return { points: [...points], corners: [] };
  const piece = emitSlice(an, closed, true, 0, closed ? an.pts.length : an.pts.length - 1);
  return { points: piece.points, corners: piece.corners };
}

/** Straightens tracked lines across stroke-weight changes, splits them back to original weights, and snaps chained T-junctions. */
export function straightenTrackedLines(
  lines: readonly TrackedLine[], long: number, clear: (p: CurvePt) => number, bounds: Bounds, keepOut?: readonly KeepOutDisk[],
): FinalizedLine[] {
  const moved = new Map<string, CurvePt>(); const pieces: EmittedPiece[] = [];
  for (const line of lines) {
    const an = analyzeLine(line.points, line.closed, long, clear, bounds, moved, keepOut);
    const n = an.pts.length;
    if (!an.stretches.length) {
      for (const orig of line.originals) pieces.push({
        strong: orig.strong, closed: orig.closed, origPts: orig.points, points: orig.points.map((p) => ({ x: p.x, y: p.y })),
        corners: [], headStretchOrig: null, tailStretchOrig: null, origOfOut: orig.points.map((p) => p),
      });
    } else if (line.spans.length === 1) {
      pieces.push(emitSlice(an, line.closed, line.spans[0]!.strong, 0, line.closed ? n : n - 1));
    } else {
      for (const sp of line.spans) if (sp.to - sp.from >= 1) {
        pieces.push(emitSlice(an, false, sp.strong, line.closed ? ((sp.from - an.bestI) % n + n) % n : sp.from, sp.to - sp.from));
      }
    }
  }

  // Multi-pass endpoint snapping: propagate T-junction shifts along chained segments and smoothly taper curves.
  const headShifts: Array<CurvePt | undefined> = new Array(pieces.length);
  const tailShifts: Array<CurvePt | undefined> = new Array(pieces.length);
  const cornerSets = pieces.map((p) => new Set(p.corners));
  for (let pass = 0; pass < 3; pass += 1) {
    let changed = false;
    pieces.forEach((item, pi) => {
      if (item.closed || item.points.length < 2) return;
      const cSet = cornerSets[pi]!; const untouched = item.corners.length === 0;
      for (const atTail of [false, true]) {
        const origEnd = atTail ? item.origPts.at(-1)! : item.origPts[0]!;
        const target = moved.get(ptKey(origEnd));
        if (!target) continue;
        const endIdx = atTail ? item.points.length - 1 : 0;
        const cur = (atTail ? tailShifts[pi] : headShifts[pi]) ?? item.points[endIdx]!;
        const dx = target.x - cur.x; const dy = target.y - cur.y;
        if (Math.hypot(dx, dy) < 0.05) continue;
        changed = true;
        const dir: -1 | 1 = atTail ? -1 : 1;
        if (untouched) {
          if (atTail) tailShifts[pi] = target; else headShifts[pi] = target;
          applyTaper(endIdx, dir, target.x - origEnd.x, target.y - origEnd.y, false, item.points.length, (i) => item.origOfOut[i] ?? null, () => true, (i, p) => { moved.set(ptKey(item.origOfOut[i]!), p); }, bounds);
          continue;
        }
        item.points[endIdx] = target;
        const stretchOrig = atTail ? item.tailStretchOrig : item.headStretchOrig;
        if (stretchOrig) {
          const other = item.points[atTail ? endIdx - 1 : 1]!;
          for (const p of stretchOrig) moved.set(ptKey(p), onSeg(p, atTail ? other : target, atTail ? target : other));
        } else {
          applyTaper(endIdx, dir, dx, dy, false, item.points.length, (i) => item.points[i]!, (i) => !cSet.has(i) && !(item.origOfOut[i] && onBorder(item.origOfOut[i]!, bounds)), (i, p) => { item.points[i] = p; if (item.origOfOut[i]) moved.set(ptKey(item.origOfOut[i]!), p); }, bounds);
        }
      }
    });
    if (!changed) break;
  }

  return pieces.map(({ strong, closed, points, corners }, i) => ({
    strong, closed, points, corners,
    ...(headShifts[i] ? { headShift: headShifts[i] } : {}),
    ...(tailShifts[i] ? { tailShift: tailShifts[i] } : {}),
  }));
}
