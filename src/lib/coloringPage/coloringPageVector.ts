import type {
  VectorAnchor,
  VectorContent,
  VectorShape,
  VectorStroke,
  VectorSubpath,
} from '@/model/VectorContent';

import { oklabDistSq, type OklabImage } from './coloringPageColor';
import { computeOklabGradient, type SegmentedPage } from './coloringPageRegions';
import { ColoringPageCancelledError, type ColoringPageKind, type FieldNumberPlacement } from './coloringPageTypes';

interface Pt {
  readonly x: number;
  readonly y: number;
}

interface FittedCubic {
  readonly p0: Pt;
  readonly c1: Pt | null;
  readonly c2: Pt | null;
  readonly p3: Pt;
}

interface BoundaryChain {
  readonly id: number;
  readonly closed: boolean;
  readonly leftRegion: number;
  readonly rightRegion: number;
  readonly isFrameEdge: boolean;
  readonly isThingBorder: boolean;
  readonly meanGrad: number;
  readonly colorJumpSq: number;
  readonly points: Pt[];
  segments: FittedCubic[];
}

export interface TracedColoringVectors {
  readonly outerLines: VectorContent;
  readonly innerLines: VectorContent;
  readonly numberLines: VectorContent;
  readonly outerStrokeWidth: number;
  readonly innerStrokeWidth: number;
}

/** Extracts the planar crack graph of `regionMap` so every boundary is traced ONCE (zero double lines, 100% closed). */
function extractBoundaryChains(
  page: SegmentedPage,
  smoothed: OklabImage,
  grad: Float32Array,
  signal?: AbortSignal,
): BoundaryChain[] {
  const { width, height, regionMap, thingMap, regions } = page;
  const strideV = width + 1;
  const numVerts = strideV * (height + 1);
  const regAt = (x: number, y: number): number =>
    x < 0 || x >= width || y < 0 || y >= height ? -2 : regionMap[y * width + x]!;

  // Count cracks between distinct region ids (skip cracks where both sides are outside active photo).
  let numCracks = 0;
  for (let y = 0; y <= height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const a = regAt(x, y - 1);
      const b = regAt(x, y);
      if (a !== b && (a >= 0 || b >= 0)) numCracks += 1;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x <= width; x += 1) {
      const a = regAt(x, y);
      const b = regAt(x - 1, y);
      if (a !== b && (a >= 0 || b >= 0)) numCracks += 1;
    }
  }

  const edgeU = new Int32Array(numCracks);
  const edgeV = new Int32Array(numCracks);
  const edgeLeft = new Int32Array(numCracks);
  const edgeRight = new Int32Array(numCracks);
  const edgeGrad = new Float32Array(numCracks);
  const edgeFrame = new Uint8Array(numCracks);
  const deg = new Uint8Array(numVerts);

  let eIdx = 0;
  // Horizontal cracks: (x, y) -> (x+1, y); left = above (x, y-1), right = below (x, y).
  for (let y = 0; y <= height; y += 1) {
    const rowV = y * strideV;
    for (let x = 0; x < width; x += 1) {
      const l = regAt(x, y - 1);
      const r = regAt(x, y);
      if (l !== r && (l >= 0 || r >= 0)) {
        const u = rowV + x;
        const v = rowV + x + 1;
        edgeU[eIdx] = u;
        edgeV[eIdx] = v;
        edgeLeft[eIdx] = l;
        edgeRight[eIdx] = r;
        edgeFrame[eIdx] = y === 0 || y === height ? 1 : 0;
        const g1 = y > 0 ? grad[(y - 1) * width + x]! : 0;
        const g2 = y < height ? grad[y * width + x]! : 0;
        edgeGrad[eIdx] = Math.max(g1, g2);
        deg[u] = deg[u]! + 1;
        deg[v] = deg[v]! + 1;
        eIdx += 1;
      }
    }
  }
  // Vertical cracks: (x, y) -> (x, y+1); left = right pixel (x, y), right = left pixel (x-1, y).
  for (let y = 0; y < height; y += 1) {
    const rowV = y * strideV;
    for (let x = 0; x <= width; x += 1) {
      const l = regAt(x, y);
      const r = regAt(x - 1, y);
      if (l !== r && (l >= 0 || r >= 0)) {
        const u = rowV + x;
        const v = rowV + strideV + x;
        edgeU[eIdx] = u;
        edgeV[eIdx] = v;
        edgeLeft[eIdx] = l;
        edgeRight[eIdx] = r;
        edgeFrame[eIdx] = x === 0 || x === width ? 1 : 0;
        const g1 = x < width ? grad[y * width + x]! : 0;
        const g2 = x > 0 ? grad[y * width + x - 1]! : 0;
        edgeGrad[eIdx] = Math.max(g1, g2);
        deg[u] = deg[u]! + 1;
        deg[v] = deg[v]! + 1;
        eIdx += 1;
      }
    }
  }

  if (signal?.aborted) throw new ColoringPageCancelledError();

  // CSR adjacency of outgoing half-edges at each grid vertex.
  const offset = new Int32Array(numVerts + 1);
  for (let v = 0; v < numVerts; v += 1) offset[v + 1] = offset[v]! + deg[v]!;
  const cursor = new Int32Array(offset);
  const adjOut = new Int32Array(numCracks * 2);
  for (let e = 0; e < numCracks; e += 1) {
    const u = edgeU[e]!;
    const v = edgeV[e]!;
    adjOut[cursor[u]!] = e * 2;
    cursor[u] = cursor[u]! + 1;
    adjOut[cursor[v]!] = e * 2 + 1;
    cursor[v] = cursor[v]! + 1;
  }

  const halfFrom = (h: number) => ((h & 1) === 0 ? edgeU[h >> 1]! : edgeV[h >> 1]!);
  const halfTo = (h: number) => ((h & 1) === 0 ? edgeV[h >> 1]! : edgeU[h >> 1]!);
  const halfLeft = (h: number) => ((h & 1) === 0 ? edgeLeft[h >> 1]! : edgeRight[h >> 1]!);
  const halfRight = (h: number) => ((h & 1) === 0 ? edgeRight[h >> 1]! : edgeLeft[h >> 1]!);

  // Pair degree-2 vertices into chains; vertices of degree >= 3 (and frame corners) are pinned junctions.
  const nextHalf = new Int32Array(numCracks * 2).fill(-1);
  const isJunction = new Uint8Array(numVerts);
  for (let v = 0; v < numVerts; v += 1) {
    const d = deg[v]!;
    if (d === 0) continue;
    const vx = v % strideV;
    const vy = (v - vx) / strideV;
    const isCorner = (vx === 0 || vx === width) && (vy === 0 || vy === height);
    if (d === 2 && !isCorner) {
      const s = offset[v]!;
      const h0 = adjOut[s]!;
      const h1 = adjOut[s + 1]!;
      // Keep frame edges separated from interior edges at T-like transitions.
      if (edgeFrame[h0 >> 1] === edgeFrame[h1 >> 1]) {
        nextHalf[h0 ^ 1] = h1;
        nextHalf[h1 ^ 1] = h0;
        continue;
      }
    }
    isJunction[v] = 1;
  }

  const visitedEdge = new Uint8Array(numCracks);
  const chainOfEdge = new Int32Array(numCracks).fill(-1);
  const chainForward = new Int8Array(numCracks);
  const chains: BoundaryChain[] = [];

  const registerChain = (rawHalfEdges: number[], closed: boolean) => {
    let halfEdges = rawHalfEdges;
    let l = halfLeft(halfEdges[0]!);
    let r = halfRight(halfEdges[0]!);
    if (l > r) {
      halfEdges = halfEdges.slice().reverse().map((h) => h ^ 1);
      const tmp = l;
      l = r;
      r = tmp;
    }
    const id = chains.length;
    let gradSum = 0;
    let isFrameEdge = true;
    const points: Pt[] = [];
    for (let i = 0; i < halfEdges.length; i += 1) {
      const h = halfEdges[i]!;
      const e = h >> 1;
      chainOfEdge[e] = id;
      chainForward[e] = (h & 1) === 0 ? 1 : -1;
      gradSum += edgeGrad[e]!;
      if (!edgeFrame[e]) isFrameEdge = false;
      const u = halfFrom(h);
      const ux = u % strideV;
      const uy = (u - ux) / strideV;
      points.push({ x: ux, y: uy });
    }
    if (!closed) {
      const endV = halfTo(halfEdges[halfEdges.length - 1]!);
      const ex = endV % strideV;
      const ey = (endV - ex) / strideV;
      points.push({ x: ex, y: ey });
    }

    const regL = l >= 0 ? regions[l] : null;
    const regR = r >= 0 ? regions[r] : null;
    const thingL = regL ? regL.thingId : 0;
    const thingR = regR ? regR.thingId : 0;
    // Subject-only outline against paper (-1) or boundary between distinct found things.
    const isThingBorder = !isFrameEdge && (
      (l === -1 && r >= 0)
      || (r === -1 && l >= 0)
      || thingL !== thingR
    );

    let colorJumpSq = 0;
    if (regL && regR) {
      colorJumpSq = oklabDistSq(
        regL.sumL / regL.pixels,
        regL.sumA / regL.pixels,
        regL.sumB / regL.pixels,
        regR.sumL / regR.pixels,
        regR.sumA / regR.pixels,
        regR.sumB / regR.pixels,
      );
    } else if (regL || regR) {
      colorJumpSq = 0.4;
    }

    chains.push({
      id,
      closed,
      leftRegion: l,
      rightRegion: r,
      isFrameEdge,
      isThingBorder,
      meanGrad: gradSum / Math.max(1, halfEdges.length),
      colorJumpSq,
      points,
      segments: [],
    });
  };

  // 1. Open chains between pinned junctions.
  for (let v = 0; v < numVerts; v += 1) {
    if (!isJunction[v]) continue;
    const s = offset[v]!;
    const e = offset[v + 1]!;
    for (let k = s; k < e; k += 1) {
      const h0 = adjOut[k]!;
      if (visitedEdge[h0 >> 1]) continue;
      const list: number[] = [];
      let cur = h0;
      while (cur >= 0) {
        visitedEdge[cur >> 1] = 1;
        list.push(cur);
        const dest = halfTo(cur);
        if (isJunction[dest]) break;
        cur = nextHalf[cur]!;
      }
      registerChain(list, false);
    }
  }

  // 2. Closed loops without junctions.
  for (let e = 0; e < numCracks; e += 1) {
    if (visitedEdge[e]) continue;
    const h0 = e * 2;
    const list: number[] = [];
    let cur = h0;
    do {
      visitedEdge[cur >> 1] = 1;
      list.push(cur);
      cur = nextHalf[cur]!;
    } while (cur >= 0 && cur !== h0);
    registerChain(list, true);
  }

  void smoothed;
  void thingMap;
  return chains;
}

/**
 * Shrinkage-free Taubin smoothing (λ > 0 then μ < 0) on a boundary polyline.
 * Endpoints of open chains (junctions) stay strictly pinned so closed regions never gap.
 */
function taubinSmoothPolyline(pts: readonly Pt[], closed: boolean, passes: number): Pt[] {
  const n = pts.length;
  if (n < 3) return pts.map((p) => ({ x: p.x, y: p.y }));
  let cur = pts.map((p) => ({ x: p.x, y: p.y }));
  let next = cur.map((p) => ({ x: p.x, y: p.y }));

  const step = (factor: number) => {
    for (let i = 0; i < n; i += 1) {
      if (!closed && (i === 0 || i === n - 1)) {
        next[i] = cur[i]!;
        continue;
      }
      const prev = cur[(i - 1 + n) % n]!;
      const self = cur[i]!;
      const after = cur[(i + 1) % n]!;
      const mx = (prev.x + after.x) * 0.5;
      const my = (prev.y + after.y) * 0.5;
      next[i] = {
        x: self.x + (mx - self.x) * factor,
        y: self.y + (my - self.y) * factor,
      };
    }
    const tmp = cur;
    cur = next;
    next = tmp;
  };

  for (let p = 0; p < passes; p += 1) {
    step(0.5);
    step(-0.46);
  }
  return cur;
}

/** Detects genuine corners along a smoothed chain using multi-scale turning angles. */
function findChainCorners(pts: readonly Pt[], closed: boolean, cornerAngleRad = 0.85): number[] {
  const n = pts.length;
  if (n < 5) return closed ? [] : [0, n - 1];
  const get = (idx: number): Pt =>
    closed ? pts[((idx % n) + n) % n]! : pts[Math.max(0, Math.min(n - 1, idx))]!;

  const scores = new Float32Array(n);
  const start = closed ? 0 : 2;
  const end = closed ? n : n - 2;
  const kLarge = Math.min(5, Math.max(2, Math.floor(n / 6)));
  const kSmall = Math.max(1, kLarge >> 1);

  const turn = (i: number, k: number): number => {
    const p = get(i);
    const a = get(i - k);
    const b = get(i + k);
    const v1x = p.x - a.x;
    const v1y = p.y - a.y;
    const v2x = b.x - p.x;
    const v2y = b.y - p.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 1e-4 || l2 < 1e-4) return 0;
    const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
    return Math.acos(dot);
  };

  for (let i = start; i < end; i += 1) {
    const aL = turn(i, kLarge);
    if (aL < cornerAngleRad) continue;
    const aS = turn(i, kSmall);
    if (aS >= cornerAngleRad * 0.65 && aS >= aL * 0.58) {
      scores[i] = (aL + aS) * 0.5;
    }
  }

  const corners: number[] = [];
  if (!closed) corners.push(0);
  const rad = 3;
  for (let i = start; i < end; i += 1) {
    const s = scores[i]!;
    if (s <= 0) continue;
    let peak = true;
    for (let k = -rad; k <= rad; k += 1) {
      if (k === 0) continue;
      const j = closed ? ((i + k) % n + n) % n : i + k;
      if (j < 0 || j >= n) continue;
      if (scores[j]! > s || (scores[j]! === s && j < i)) { peak = false; break; }
    }
    if (peak) corners.push(i);
  }
  if (!closed) corners.push(n - 1);
  return corners;
}

function evalCubic(p0: Pt, c1: Pt, c2: Pt, p3: Pt, t: number): Pt {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * c1.x + 3 * mt * t2 * c2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * c1.y + 3 * mt * t2 * c2.y + t2 * t * p3.y,
  };
}

function unitTangent(from: Pt, to: Pt): Pt {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  return len > 1e-6 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
}

/**
 * Schneider-style least-squares cubic Bezier fit to an ordered polyline span `[first..last]`
 * given endpoint unit tangents `tHat1` (outgoing from `first`) and `tHat2` (incoming into `last`, pointing backward).
 */
function fitCubicSpan(
  pts: readonly Pt[],
  first: number,
  last: number,
  tHat1: Pt,
  tHat2: Pt,
  tol: number,
  depth: number,
): FittedCubic[] {
  const p0 = pts[first]!;
  const p3 = pts[last]!;
  const count = last - first + 1;
  if (count <= 2) {
    return [{ p0, c1: null, c2: null, p3 }];
  }

  // Check if a pure straight line already satisfies tolerance.
  const chordDx = p3.x - p0.x;
  const chordDy = p3.y - p0.y;
  const chordLen = Math.hypot(chordDx, chordDy);
  if (chordLen > 1e-5) {
    let maxLineErr = 0;
    for (let i = first + 1; i < last; i += 1) {
      const p = pts[i]!;
      const d = Math.abs((p.x - p0.x) * chordDy - (p.y - p0.y) * chordDx) / chordLen;
      if (d > maxLineErr) maxLineErr = d;
    }
    if (maxLineErr <= tol * 0.72) {
      return [{ p0, c1: null, c2: null, p3 }];
    }
  }

  // Chord-length parameterization.
  const u = new Float64Array(count);
  u[0] = 0;
  for (let i = 1; i < count; i += 1) {
    const a = pts[first + i - 1]!;
    const b = pts[first + i]!;
    u[i] = u[i - 1]! + Math.hypot(b.x - a.x, b.y - a.y);
  }
  const totalLen = u[count - 1]!;
  if (totalLen < 1e-5) return [{ p0, c1: null, c2: null, p3 }];
  for (let i = 1; i < count; i += 1) u[i] = u[i]! / totalLen;

  // Solve 2x2 normal equations for alpha1, alpha2.
  let c00 = 0;
  let c01 = 0;
  let c11 = 0;
  let x0 = 0;
  let x1 = 0;
  for (let i = 0; i < count; i += 1) {
    const t = u[i]!;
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
    const p = pts[first + i]!;
    const rx = p.x - (p0.x * (b0 + b1) + p3.x * (b2 + b3));
    const ry = p.y - (p0.y * (b0 + b1) + p3.y * (b2 + b3));
    x0 += a1x * rx + a1y * ry;
    x1 += a2x * rx + a2y * ry;
  }

  const det = c00 * c11 - c01 * c01;
  let alpha1 = 0;
  let alpha2 = 0;
  if (Math.abs(det) > 1e-8) {
    alpha1 = (c11 * x0 - c01 * x1) / det;
    alpha2 = (c00 * x1 - c01 * x0) / det;
  }
  const segLen = Math.max(chordLen, totalLen * 0.5);
  const fallback = segLen / 3;
  // Clamp handles so curves never loop or overshoot wildly.
  if (alpha1 < 1e-4 || alpha2 < 1e-4 || alpha1 > segLen * 1.1 || alpha2 > segLen * 1.1) {
    alpha1 = fallback;
    alpha2 = fallback;
  }

  const c1: Pt = { x: p0.x + tHat1.x * alpha1, y: p0.y + tHat1.y * alpha1 };
  const c2: Pt = { x: p3.x + tHat2.x * alpha2, y: p3.y + tHat2.y * alpha2 };

  // Measure worst error and split point.
  let maxErr = 0;
  let splitIdx = first + Math.floor(count / 2);
  for (let i = 1; i < count - 1; i += 1) {
    const q = evalCubic(p0, c1, c2, p3, u[i]!);
    const p = pts[first + i]!;
    const err = Math.hypot(p.x - q.x, p.y - q.y);
    if (err > maxErr) {
      maxErr = err;
      splitIdx = first + i;
    }
  }

  if (maxErr <= tol || depth >= 7 || count <= 4) {
    return [{ p0, c1, c2, p3 }];
  }

  // Split cleanly at worst point with smooth shared tangent.
  const clampedSplit = Math.max(first + 1, Math.min(last - 1, splitIdx));
  const tCenter = unitTangent(pts[clampedSplit - 1]!, pts[clampedSplit + 1]!);
  const tLeftEnd: Pt = { x: -tCenter.x, y: -tCenter.y };
  return [
    ...fitCubicSpan(pts, first, clampedSplit, tHat1, tLeftEnd, tol, depth + 1),
    ...fitCubicSpan(pts, clampedSplit, last, tCenter, tHat2, tol, depth + 1),
  ];
}

function fitChainToCubics(pts: readonly Pt[], closed: boolean, tol: number): FittedCubic[] {
  const n = pts.length;
  if (n < 2) return [];
  if (n === 2) return [{ p0: pts[0]!, c1: null, c2: null, p3: pts[1]! }];

  const corners = findChainCorners(pts, closed);
  const fitOpenSpan = (span: readonly Pt[]): FittedCubic[] => {
    const m = span.length;
    if (m <= 2) return [{ p0: span[0]!, c1: null, c2: null, p3: span[m - 1]! }];
    const k = Math.min(3, m - 1);
    const t1 = unitTangent(span[0]!, span[k]!);
    const t2 = unitTangent(span[m - 1]!, span[m - 1 - k]!);
    return fitCubicSpan(span, 0, m - 1, t1, t2, tol, 0);
  };

  if (!closed) {
    const out: FittedCubic[] = [];
    for (let c = 0; c + 1 < corners.length; c += 1) {
      const a = corners[c]!;
      const b = corners[c + 1]!;
      if (b <= a) continue;
      out.push(...fitOpenSpan(pts.slice(a, b + 1)));
    }
    return out;
  }

  // Closed loop: split at detected corners, or at two opposite extrema if smooth (circle/oval/blob).
  let splitPts = corners;
  if (splitPts.length === 0) {
    let minI = 0;
    let maxI = 0;
    for (let i = 1; i < n; i += 1) {
      if (pts[i]!.x < pts[minI]!.x) minI = i;
      if (pts[i]!.x > pts[maxI]!.x) maxI = i;
    }
    splitPts = minI === maxI ? [0, Math.floor(n / 2)] : [Math.min(minI, maxI), Math.max(minI, maxI)];
  } else if (splitPts.length === 1) {
    const first = splitPts[0]!;
    const opp = (first + Math.floor(n / 2)) % n;
    splitPts = [Math.min(first, opp), Math.max(first, opp)];
  }

  const out: FittedCubic[] = [];
  for (let s = 0; s < splitPts.length; s += 1) {
    const start = splitPts[s]!;
    const end = splitPts[(s + 1) % splitPts.length]!;
    const span: Pt[] = [];
    let i = start;
    while (true) {
      span.push(pts[i]!);
      if (i === end) break;
      i = (i + 1) % n;
      if (span.length > n + 1) break;
    }
    if (span.length >= 2) out.push(...fitOpenSpan(span));
  }
  return out;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100 || 0;
}

function segmentsToSubpath(segs: readonly FittedCubic[], closed: boolean): VectorSubpath | null {
  if (segs.length === 0) return null;
  const anchors: VectorAnchor[] = [];
  if (closed) {
    for (let i = 0; i < segs.length; i += 1) {
      const prev = segs[(i - 1 + segs.length) % segs.length]!;
      const cur = segs[i]!;
      const anchor: VectorAnchor = {
        x: round2(cur.p0.x),
        y: round2(cur.p0.y),
        ...(prev.c2 ? { hIn: { x: round2(prev.c2.x), y: round2(prev.c2.y) } } : {}),
        ...(cur.c1 ? { hOut: { x: round2(cur.c1.x), y: round2(cur.c1.y) } } : {}),
      };
      anchors.push(anchor);
    }
    return anchors.length >= 2 ? { closed: true, anchors } : null;
  }

  for (let i = 0; i < segs.length; i += 1) {
    const cur = segs[i]!;
    const prev = i > 0 ? segs[i - 1]! : null;
    anchors.push({
      x: round2(cur.p0.x),
      y: round2(cur.p0.y),
      ...(prev?.c2 ? { hIn: { x: round2(prev.c2.x), y: round2(prev.c2.y) } } : {}),
      ...(cur.c1 ? { hOut: { x: round2(cur.c1.x), y: round2(cur.c1.y) } } : {}),
    });
  }
  const last = segs[segs.length - 1]!;
  anchors.push({
    x: round2(last.p3.x),
    y: round2(last.p3.y),
    ...(last.c2 ? { hIn: { x: round2(last.c2.x), y: round2(last.c2.y) } } : {}),
  });
  return anchors.length >= 2 ? { closed: false, anchors } : null;
}

/**
 * Extracts crisp 1-pixel-thinned facial expression lines (eyes, eyebrows, nose tip, smile)
 * strictly inside verified portrait faces (`protectMask`, gated on `portraitEvidence === true`)
 * and clear of closed jawline/hairline borders (`boundDist >= minBound`, zero double lines!).
 */
function extractFacialExpressionLines(
  original: OklabImage,
  page: SegmentedPage,
  protectMask: Uint8Array | null,
  boundDist: Uint8Array,
  outerStrokeWidth: number,
  detail: number,
  tol: number,
): VectorSubpath[] {
  if (!protectMask) return [];
  const { width, height } = original;
  const { regionMap } = page;
  const n = width * height;
  const t = Math.max(0, Math.min(1, detail / 100));
  const faceMinBound = Math.max(10, Math.min(16, Math.round(outerStrokeWidth * 3.1)));

  const mask = new Uint8Array(n);
  const strengthMap = new Float32Array(n);
  const valleyThresh = 0.062 - t * 0.012;
  const srcL = original.L;

  const boxBlur = (input: Float32Array, r: number): Float32Array => {
    const tmp = new Float32Array(n);
    const out = new Float32Array(n);
    const span = r * 2 + 1;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      let acc = 0;
      for (let k = -r; k <= r; k += 1) acc += input[row + Math.max(0, Math.min(width - 1, k))]!;
      for (let x = 0; x < width; x += 1) {
        tmp[row + x] = acc / span;
        const xOut = Math.max(0, x - r);
        const xIn = Math.min(width - 1, x + r + 1);
        acc += input[row + xIn]! - input[row + xOut]!;
      }
    }
    for (let x = 0; x < width; x += 1) {
      let acc = 0;
      for (let k = -r; k <= r; k += 1) acc += tmp[Math.max(0, Math.min(height - 1, k)) * width + x]!;
      for (let y = 0; y < height; y += 1) {
        out[y * width + x] = acc / span;
        const yOut = Math.max(0, y - r);
        const yIn = Math.min(height - 1, y + r + 1);
        acc += tmp[yIn * width + x]! - tmp[yOut * width + x]!;
      }
    }
    return out;
  };

  const smallL = boxBlur(srcL, 1);
  const largeL = boxBlur(srcL, 5);
  for (let y = 3; y < height - 3; y += 1) {
    const row = y * width;
    for (let x = 3; x < width - 3; x += 1) {
      const i = row + x;
      if (!protectMask[i] || regionMap[i]! < 0 || boundDist[i]! < faceMinBound) continue;
      const valley = largeL[i]! - smallL[i]!;
      if (valley >= valleyThresh && smallL[i]! < 0.72) {
        mask[i] = 1;
        strengthMap[i] = valley / valleyThresh;
      }
    }
  }

  // Zhang-Suen topological thinning to exact 1-pixel skeletons (guarantees ZERO double lines!).
  const toRemove = new Uint8Array(n);
  for (let pass = 0; pass < 14; pass += 1) {
    let changed = false;
    for (let sub = 0; sub < 2; sub += 1) {
      toRemove.fill(0);
      for (let y = 1; y < height - 1; y += 1) {
        const row = y * width;
        for (let x = 1; x < width - 1; x += 1) {
          const i = row + x;
          if (!mask[i]) continue;
          const p2 = mask[i - width]!;
          const p3 = mask[i - width + 1]!;
          const p4 = mask[i + 1]!;
          const p5 = mask[i + width + 1]!;
          const p6 = mask[i + width]!;
          const p7 = mask[i + width - 1]!;
          const p8 = mask[i - 1]!;
          const p9 = mask[i - width - 1]!;
          const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (b < 2 || b > 6) continue;
          const a =
            (p2 === 0 && p3 === 1 ? 1 : 0)
            + (p3 === 0 && p4 === 1 ? 1 : 0)
            + (p4 === 0 && p5 === 1 ? 1 : 0)
            + (p5 === 0 && p6 === 1 ? 1 : 0)
            + (p6 === 0 && p7 === 1 ? 1 : 0)
            + (p7 === 0 && p8 === 1 ? 1 : 0)
            + (p8 === 0 && p9 === 1 ? 1 : 0)
            + (p9 === 0 && p2 === 1 ? 1 : 0);
          if (a !== 1) continue;
          if (sub === 0) {
            if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue;
          } else {
            if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue;
          }
          toRemove[i] = 1;
        }
      }
      for (let i = 0; i < n; i += 1) {
        if (toRemove[i]) { mask[i] = 0; changed = true; }
      }
    }
    if (!changed) break;
  }

  // Trace 1-pixel skeleton into clean polylines, pruning short specks/spurs.
  const visited = new Uint8Array(n);
  const dirs: readonly (readonly [number, number])[] = [
    [1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1],
  ];
  const neighborCount = (x: number, y: number): number => {
    let c = 0;
    for (const [dx, dy] of dirs) {
      if (mask[(y + dy) * width + (x + dx)]) c += 1;
    }
    return c;
  };

  const rawPaths: Array<{ pts: Pt[]; peak: number; inFace: boolean }> = [];
  const traceFrom = (sx: number, sy: number) => {
    const startIdx = sy * width + sx;
    if (visited[startIdx]) return;
    const pts: Pt[] = [{ x: sx + 0.5, y: sy + 0.5 }];
    visited[startIdx] = 1;
    let peak = strengthMap[startIdx]!;
    let faceHits = protectMask?.[startIdx] ? 1 : 0;

    let cx = sx;
    let cy = sy;
    while (true) {
      let nextX = -1;
      let nextY = -1;
      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        const ni = ny * width + nx;
        if (mask[ni] && !visited[ni]) {
          nextX = nx;
          nextY = ny;
          break;
        }
      }
      if (nextX < 0) break;
      const ni = nextY * width + nextX;
      visited[ni] = 1;
      pts.push({ x: nextX + 0.5, y: nextY + 0.5 });
      if (strengthMap[ni]! > peak) peak = strengthMap[ni]!;
      if (protectMask?.[ni]) faceHits += 1;
      cx = nextX;
      cy = nextY;
      if (neighborCount(cx, cy) >= 3 && pts.length >= 4) break;
    }
    rawPaths.push({ pts, peak, inFace: faceHits > pts.length * 0.5 });
  };

  for (let y = 2; y < height - 2; y += 1) {
    for (let x = 2; x < width - 2; x += 1) {
      if (mask[y * width + x] && !visited[y * width + x] && neighborCount(x, y) === 1) {
        traceFrom(x, y);
      }
    }
  }
  for (let y = 2; y < height - 2; y += 1) {
    for (let x = 2; x < width - 2; x += 1) {
      if (mask[y * width + x] && !visited[y * width + x]) {
        traceFrom(x, y);
      }
    }
  }

  const minDim = Math.min(width, height);
  const minPts = Math.max(7, Math.round(minDim * 0.016));
  const minArcLen = Math.max(9, minDim * 0.018);
  const out: VectorSubpath[] = [];
  for (const { pts, peak } of rawPaths) {
    if (pts.length < minPts || peak < 1.18) continue;
    let arcLen = 0;
    for (let i = 1; i < pts.length; i += 1) {
      arcLen += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
    }
    if (arcLen < minArcLen) continue;

    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    const closed = pts.length >= 8 && Math.hypot(last.x - first.x, last.y - first.y) <= 3.0;
    const sm = taubinSmoothPolyline(pts, closed, 2);
    const cubics = fitChainToCubics(sm, closed, tol * 0.85);
    const sub = segmentsToSubpath(cubics, closed);
    if (sub) out.push(sub);
  }

  return out;
}

/** Computes a BFS boundary-distance field (clamped at 24 px) for all region borders. */
function computeBoundaryDistanceField(regionMap: Int32Array, width: number, height: number): Uint8Array {
  const n = width * height;
  const boundDist = new Uint8Array(n).fill(255);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const r = regionMap[i]!;
      if (
        r < 0
        || x === 0 || y === 0 || x === width - 1 || y === height - 1
        || regionMap[i - 1] !== r || regionMap[i + 1] !== r
        || regionMap[i - width] !== r || regionMap[i + width] !== r
      ) {
        boundDist[i] = 0;
        queue[tail++] = i;
      }
    }
  }
  while (head < tail) {
    const p = queue[head++]!;
    const d = boundDist[p]!;
    if (d >= 24) continue;
    const x = p % width;
    const y = (p - x) / width;
    const nd = d + 1;
    if (x > 0 && boundDist[p - 1]! > nd) { boundDist[p - 1] = nd; queue[tail++] = p - 1; }
    if (x + 1 < width && boundDist[p + 1]! > nd) { boundDist[p + 1] = nd; queue[tail++] = p + 1; }
    if (y > 0 && boundDist[p - width]! > nd) { boundDist[p - width] = nd; queue[tail++] = p - width; }
    if (y + 1 < height && boundDist[p + width]! > nd) { boundDist[p + width] = nd; queue[tail++] = p + width; }
  }
  return boundDist;
}

/**
 * Clean geometric sans-serif stroke paths for digits 0-9 in normalized coordinates
 * (x in [0..0.64], y in [0..1.0], top-left origin) so Paint-by-Numbers digits on canvas layers
 * are 100% vector, infinitely sharp, movable, and erasable.
 */
const DIGIT_STROKES: Readonly<Record<string, readonly (readonly (readonly [number, number])[])[]>> = {
  '0': [[[0.32, 0.04], [0.54, 0.14], [0.58, 0.50], [0.54, 0.86], [0.32, 0.96], [0.10, 0.86], [0.06, 0.50], [0.10, 0.14], [0.32, 0.04]]],
  '1': [[[0.16, 0.22], [0.34, 0.06], [0.34, 0.96]], [[0.16, 0.96], [0.52, 0.96]]],
  '2': [[[0.08, 0.24], [0.16, 0.08], [0.34, 0.05], [0.52, 0.12], [0.56, 0.28], [0.46, 0.48], [0.08, 0.95], [0.58, 0.95]]],
  '3': [[[0.10, 0.18], [0.22, 0.06], [0.44, 0.06], [0.55, 0.20], [0.52, 0.38], [0.32, 0.47], [0.54, 0.56], [0.57, 0.78], [0.44, 0.94], [0.20, 0.95], [0.08, 0.82]]],
  '4': [[[0.46, 0.96], [0.46, 0.06], [0.06, 0.66], [0.60, 0.66]]],
  '5': [[[0.54, 0.06], [0.14, 0.06], [0.10, 0.46], [0.30, 0.38], [0.50, 0.44], [0.57, 0.66], [0.48, 0.88], [0.28, 0.96], [0.10, 0.86]]],
  '6': [[[0.52, 0.14], [0.36, 0.05], [0.16, 0.14], [0.08, 0.46], [0.10, 0.82], [0.28, 0.96], [0.48, 0.90], [0.57, 0.70], [0.48, 0.50], [0.28, 0.46], [0.10, 0.58]]],
  '7': [[[0.08, 0.06], [0.58, 0.06], [0.24, 0.96]]],
  '8': [
    [[0.32, 0.46], [0.14, 0.38], [0.10, 0.22], [0.20, 0.07], [0.32, 0.05], [0.44, 0.07], [0.54, 0.22], [0.50, 0.38], [0.32, 0.46]],
    [[0.32, 0.46], [0.12, 0.56], [0.07, 0.76], [0.18, 0.93], [0.32, 0.96], [0.46, 0.93], [0.57, 0.76], [0.52, 0.56], [0.32, 0.46]],
  ],
  '9': [[[0.54, 0.44], [0.36, 0.54], [0.16, 0.48], [0.08, 0.28], [0.16, 0.10], [0.34, 0.05], [0.52, 0.14], [0.57, 0.48], [0.48, 0.84], [0.30, 0.96], [0.12, 0.88]]],
};

/**
 * Builds clean vector stroke shapes for all Paint-by-Numbers field numbers.
 * Each individual number (including multi-digit numbers like `14`) is its own `VectorShape`
 * so a person can move or delete any single number cleanly with Direct Select.
 */
export function buildVectorNumberShapes(numbers: readonly FieldNumberPlacement[]): VectorContent {
  if (numbers.length === 0) return { shapes: [] };

  const glyphW = 0.64;
  const gap = 0.16;
  const shapes: VectorShape[] = [];

  for (let i = 0; i < numbers.length; i += 1) {
    const item = numbers[i]!;
    const text = item.colorNumber.toString();
    const h = item.fontSize;
    const totalW = (text.length * glyphW + (text.length - 1) * gap) * h;
    const startX = item.x - totalW * 0.5;
    const startY = item.y - h * 0.5;
    const strokeW = Math.max(0.85, Math.round(h * 0.125 * 4) / 4);
    const subpaths: VectorSubpath[] = [];

    for (let d = 0; d < text.length; d += 1) {
      const ch = text[d]!;
      const strokes = DIGIT_STROKES[ch];
      if (!strokes) continue;
      const ox = startX + d * (glyphW + gap) * h;
      for (const poly of strokes) {
        const anchors: VectorAnchor[] = poly.map(([nx, ny]) => ({
          x: round2(ox + nx * h),
          y: round2(startY + ny * h),
        }));
        subpaths.push({ closed: false, anchors });
      }
    }

    if (subpaths.length > 0) {
      shapes.push({
        id: `pbn-num-${item.colorNumber.toString()}-${(i + 1).toString()}`,
        path: { subpaths },
        fill: { color: '#000000', alpha: 0, enabled: false },
        stroke: {
          color: '#222224',
          alpha: 1,
          width: strokeW,
          enabled: true,
          cap: 'round',
          join: 'round',
        },
      });
    }
  }
  return { shapes };
}

/** True when a real boundary chain hugs the detected subject's outer silhouette. */
function chainFollowsSubjectSilhouette(
  points: readonly Pt[],
  subjectHint: Uint8Array | null,
  width: number,
  height: number,
): boolean {
  if (!subjectHint || points.length < 10) return false;
  let hits = 0;
  const step = Math.max(1, Math.floor(points.length / 28));
  let samples = 0;
  for (let i = 0; i < points.length; i += step) {
    const px = Math.max(2, Math.min(width - 3, Math.round(points[i]!.x)));
    const py = Math.max(2, Math.min(height - 3, Math.round(points[i]!.y)));
    samples += 1;
    let hasFg = false;
    let hasBg = false;
    for (let dy = -2; dy <= 2; dy += 2) {
      const row = (py + dy) * width;
      for (let dx = -2; dx <= 2; dx += 2) {
        if (subjectHint[row + px + dx]! >= 128) hasFg = true;
        else hasBg = true;
      }
    }
    if (hasFg && hasBg) hits += 1;
  }
  return samples > 0 && hits / samples >= 0.45;
}

/**
 * Generator stepper tracing the segmented page into clean, closed, hand-drawn vector curves:
 * - Strong outer contours (`outerLines`, one `VectorShape` per contour for individual move/delete)
 * - Thinner interior lines + sparse chosen strokes (`innerLines`, one `VectorShape` per stroke)
 * - Vector numbers (`numberLines`, one `VectorShape` per field number)
 */
export function* traceColoringPageVectorsSteps(input: Readonly<{
  page: SegmentedPage;
  original: OklabImage;
  smoothed: OklabImage;
  protectMask: Uint8Array | null;
  subjectHint?: Uint8Array | null;
  kind: ColoringPageKind;
  detail: number;
  subjectOnly: boolean;
  signal?: AbortSignal;
}>): Generator<number, TracedColoringVectors, void> {
  const { page, original, smoothed, protectMask, subjectHint = null, kind, detail, subjectOnly, signal } = input;
  const { width, height } = page;
  const t = Math.max(0, Math.min(1, detail / 100));
  const longSide = Math.max(width, height);

  const outerStrokeWidth = round2(
    kind === 'coloring'
      ? Math.max(1.2, longSide * (0.0056 - t * 0.0020))
      : Math.max(1.0, longSide * (0.0032 - t * 0.0010)),
  );
  const innerStrokeWidth = round2(
    kind === 'coloring'
      ? Math.max(0.75, outerStrokeWidth * 0.52)
      : Math.max(0.65, outerStrokeWidth * 0.68),
  );

  const grad = computeOklabGradient(smoothed);
  const chains = extractBoundaryChains(page, smoothed, grad, signal);
  if (signal?.aborted) throw new ColoringPageCancelledError();
  yield 0.35;

  const fitTol = kind === 'paint-by-numbers' ? (1.7 - t * 0.5) : (1.5 - t * 0.55);
  const smoothPasses = kind === 'paint-by-numbers' ? (t < 0.35 ? 6 : 5) : (t < 0.35 ? 4 : 3);

  for (const chain of chains) {
    if (chain.isFrameEdge) {
      const first = chain.points[0]!;
      const last = chain.points[chain.points.length - 1]!;
      chain.segments = [{ p0: first, c1: null, c2: null, p3: last }];
    } else {
      const smoothedPts = taubinSmoothPolyline(chain.points, chain.closed, smoothPasses);
      chain.segments = fitChainToCubics(smoothedPts, chain.closed, fitTol);
    }
  }
  if (signal?.aborted) throw new ColoringPageCancelledError();
  yield 0.65;

  const interiorGrads = chains
    .filter((c) => !c.isFrameEdge && !c.isThingBorder)
    .map((c) => c.meanGrad * 0.65 + Math.sqrt(c.colorJumpSq) * 0.35)
    .sort((a, b) => a - b);
  const strongThreshold = interiorGrads.length > 4
    ? Math.max(0.095, interiorGrads[Math.floor(interiorGrads.length * 0.70)]!)
    : 0.11;

  const outerSubpaths: VectorSubpath[] = [];
  const innerSubpaths: VectorSubpath[] = [];

  for (const chain of chains) {
    if (chain.isFrameEdge) continue;
    const sub = segmentsToSubpath(chain.segments, chain.closed);
    if (!sub) continue;

    const salience = chain.meanGrad * 0.65 + Math.sqrt(chain.colorJumpSq) * 0.35;
    const hugsSubject = !chain.isThingBorder
      && salience >= 0.06
      && chainFollowsSubjectSilhouette(chain.points, subjectHint, width, height);
    const isOuter = chain.isThingBorder || hugsSubject || (salience >= strongThreshold && chain.points.length >= 14);
    if (isOuter) outerSubpaths.push(sub);
    else innerSubpaths.push(sub);
  }

  // Whole-photo pages get a clean outer frame rectangle so every edge-touching region stays closed for crayons.
  if (!subjectOnly) {
    const pad = round2(outerStrokeWidth * 0.5);
    outerSubpaths.push({
      closed: true,
      anchors: [
        { x: pad, y: pad },
        { x: round2(width - pad), y: pad },
        { x: round2(width - pad), y: round2(height - pad) },
        { x: pad, y: round2(height - pad) },
      ],
    });
  }

  // Add crisp 1-px facial expression strokes strictly inside verified portraits (zero floating dashes elsewhere).
  if (kind === 'coloring' && protectMask) {
    const boundDist = computeBoundaryDistanceField(page.regionMap, width, height);
    const facialStrokes = extractFacialExpressionLines(original, page, protectMask, boundDist, outerStrokeWidth, detail, fitTol);
    for (const stroke of facialStrokes) innerSubpaths.push(stroke);
  }
  if (signal?.aborted) throw new ColoringPageCancelledError();
  yield 0.85;

  const makeInkStroke = (w: number): VectorStroke => ({
    color: '#000000',
    alpha: 1,
    width: w,
    enabled: true,
    cap: 'round',
    join: 'round',
  });

  // Emit each contour/stroke as its own VectorShape so Direct Select can move or delete individual lines.
  const outerLines: VectorContent = {
    shapes: outerSubpaths.map((sub, i) => ({
      id: `coloring-outline-${(i + 1).toString()}`,
      path: { subpaths: [sub] },
      fill: { color: '#000000', alpha: 0, enabled: false },
      stroke: makeInkStroke(outerStrokeWidth),
    })),
  };

  const innerLines: VectorContent = {
    shapes: innerSubpaths.map((sub, i) => ({
      id: `coloring-inner-${(i + 1).toString()}`,
      path: { subpaths: [sub] },
      fill: { color: '#000000', alpha: 0, enabled: false },
      stroke: makeInkStroke(innerStrokeWidth),
    })),
  };

  const numberLines = kind === 'paint-by-numbers' ? buildVectorNumberShapes(page.numbers) : { shapes: [] };

  return {
    outerLines,
    innerLines,
    numberLines,
    outerStrokeWidth,
    innerStrokeWidth,
  };
}
