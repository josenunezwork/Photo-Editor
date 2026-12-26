import type {
  VectorAnchor,
  VectorContent,
  VectorShape,
  VectorStroke,
  VectorSubpath,
} from '@/model/VectorContent';

import { oklabDistSq, type OklabImage, type PaletteColorLab } from './coloringPageColor';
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
  readonly colorFills: VectorContent;
  readonly outerStrokeWidth: number;
  readonly innerStrokeWidth: number;
}

/** Extracts the planar crack graph of `regionMap` so every boundary is traced ONCE (zero double lines, 100% closed). */
function extractBoundaryChains(
  page: SegmentedPage,
  smoothed: OklabImage,
  grad: Float32Array,
  signal?: AbortSignal,
): { readonly chains: BoundaryChain[]; readonly regionLoops: Map<number, Array<Array<{ chainId: number; reverse: boolean }>>> } {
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

  // Reconstruct directed closed boundary loops per region for exact gap-free Paint-by-Numbers fills.
  // For each region `rid`, collect every directed half-edge having `halfLeft(h) === rid`.
  const regionLoops = new Map<number, Array<Array<{ chainId: number; reverse: boolean }>>>();
  const dirAngle = (h: number): number => {
    const u = halfFrom(h);
    const v = halfTo(h);
    const ux = u % strideV;
    const uy = (u - ux) / strideV;
    const vx = v % strideV;
    const vy = (v - vx) / strideV;
    // Cardinal direction index: E=0, S=1, W=2, N=3
    if (vx > ux) return 0;
    if (vy > uy) return 1;
    if (vx < ux) return 2;
    return 3;
  };

  const regionHalfVisited = new Uint8Array(numCracks * 2);
  // Pre-group outgoing half-edges by `(vertex, leftRegion)` for fast planar face walking.
  const outByVert = (v: number, rid: number, incomingDir: number): number => {
    const s = offset[v]!;
    const e = offset[v + 1]!;
    // Turn sharpest left relative to incoming direction so nested holes stay cleanly separated.
    let bestH = -1;
    let bestTurn = 99;
    const backDir = (incomingDir + 2) & 3;
    for (let k = s; k < e; k += 1) {
      const h = adjOut[k]!;
      if (regionHalfVisited[h] || halfLeft(h) !== rid) continue;
      const d = dirAngle(h);
      const turn = (d - backDir + 4) & 3;
      // Order of preference from backDir (clockwise sweep from left): 1 (sharp left), 2 (straight), 3 (right).
      const rank = turn === 0 ? 4 : turn;
      if (rank < bestTurn) {
        bestTurn = rank;
        bestH = h;
      }
    }
    return bestH;
  };

  for (let h0 = 0; h0 < numCracks * 2; h0 += 1) {
    if (regionHalfVisited[h0]) continue;
    const rid = halfLeft(h0);
    if (rid < 0) continue;

    const loopChains: Array<{ chainId: number; reverse: boolean }> = [];
    let curH = h0;
    let guard = 0;
    while (curH >= 0 && !regionHalfVisited[curH] && guard < numCracks * 2 + 4) {
      guard += 1;
      const e = curH >> 1;
      const cid = chainOfEdge[e]!;
      const ch = chains[cid]!;
      const forward = ((curH & 1) === 0 ? 1 : -1) === chainForward[e]!;
      loopChains.push({ chainId: cid, reverse: !forward });

      // Mark every half-edge of this chain traversal and jump to its end vertex.
      const stepCount = ch.points.length - (ch.closed ? 0 : 1);
      let lastH = curH;
      for (let s = 0; s < stepCount; s += 1) {
        regionHalfVisited[curH] = 1;
        lastH = curH;
        const dest = halfTo(curH);
        if (ch.closed) {
          curH = nextHalf[curH]!;
        } else if (isJunction[dest]) {
          break;
        } else {
          curH = nextHalf[curH]!;
        }
      }
      if (ch.closed) break;
      const endV = halfTo(lastH);
      curH = outByVert(endV, rid, dirAngle(lastH));
    }
    if (loopChains.length > 0) {
      let loops = regionLoops.get(rid);
      if (!loops) { loops = []; regionLoops.set(rid, loops); }
      loops.push(loopChains);
    }
  }

  void smoothed;
  void thingMap;
  return { chains, regionLoops };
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

function reverseSegments(segs: readonly FittedCubic[]): FittedCubic[] {
  const out: FittedCubic[] = [];
  for (let i = segs.length - 1; i >= 0; i -= 1) {
    const s = segs[i]!;
    out.push({ p0: s.p3, c1: s.c2, c2: s.c1, p3: s.p0 });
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
 * ONLY inside verified portrait faces (`protectMask`, gated on `portraitEvidence === true`)
 * and strictly far from region outlines (`boundDist >= minBound`) so they NEVER create
 * double lines along jawlines/collars/sleeves or disjoint dashes outside faces.
 */
function extractFacialFeatureLines(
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
  // Strict clearance from jawline/hairline outline prevents double lines while allowing eyes, nose & smile to draw cleanly.
  const minBound = Math.max(10, Math.min(16, Math.round(outerStrokeWidth * 3.1)));

  const srcL = original.L;

  // Fast box-blur helper for Difference-of-Gaussians dark valley detector.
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

  // Dark crease response strictly inside verified face skin, far from jawline/hairline borders.
  const mask = new Uint8Array(n);
  const valleyMap = new Float32Array(n);
  const valleyThresh = 0.052 - t * 0.012;
  for (let y = 3; y < height - 3; y += 1) {
    const row = y * width;
    for (let x = 3; x < width - 3; x += 1) {
      const i = row + x;
      if (!protectMask[i] || regionMap[i]! < 0 || boundDist[i]! < minBound) continue;
      const valley = largeL[i]! - smallL[i]!;
      valleyMap[i] = valley;
      if (valley >= valleyThresh && smallL[i]! < 0.72) {
        mask[i] = 1;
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

  const rawPaths: Array<{ pts: Pt[]; peakValley: number }> = [];
  const traceFrom = (sx: number, sy: number) => {
    const startIdx = sy * width + sx;
    if (visited[startIdx]) return;
    const pts: Pt[] = [{ x: sx + 0.5, y: sy + 0.5 }];
    visited[startIdx] = 1;
    let peakValley = valleyMap[startIdx]!;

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
      if (valleyMap[ni]! > peakValley) peakValley = valleyMap[ni]!;
      cx = nextX;
      cy = nextY;
      if (neighborCount(cx, cy) >= 3 && pts.length >= 4) break;
    }
    rawPaths.push({ pts, peakValley });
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
  const minPts = Math.max(6, Math.round(minDim * 0.012));
  const minArcLen = Math.max(7, minDim * 0.014);
  const out: VectorSubpath[] = [];
  for (const { pts, peakValley } of rawPaths) {
    if (pts.length < minPts || peakValley < valleyThresh * 1.18) continue;
    let arcLen = 0;
    for (let i = 1; i < pts.length; i += 1) {
      arcLen += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
    }
    if (arcLen < minArcLen) continue;

    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    const closed = pts.length >= 8 && Math.hypot(last.x - first.x, last.y - first.y) <= 2.8;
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
 * Extracts a tiny, carefully curated set of flowing illustrator strokes inside strongly textured areas
 * (hair, grass, knit) for medium/grown-up Coloring Pages — strictly far inside large regions (`boundDist >= 14`)
 * so beaches, walls, shirts, and outlines stay completely clean and free of double lines. Omitted for Small children.
 */
function extractChosenTextureStrokes(
  original: OklabImage,
  smoothed: OklabImage,
  page: SegmentedPage,
  protectMask: Uint8Array | null,
  boundDist: Uint8Array,
  detail: number,
  tol: number,
): VectorSubpath[] {
  if (detail < 42) return [];
  const { width, height, L } = original;
  const { regionMap, regions, thingMap } = page;
  const n = width * height;

  const gxx = new Float32Array(n);
  const gxy = new Float32Array(n);
  const gyy = new Float32Array(n);
  const texMag = new Float32Array(n);
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = row + x;
      const gx = (L[i + 1]! - L[i - 1]!) * 0.5;
      const gy = (L[i + width]! - L[i - width]!) * 0.5;
      gxx[i] = gx * gx;
      gxy[i] = gx * gy;
      gyy[i] = gy * gy;
      texMag[i] = Math.abs(L[i]! - smoothed.L[i]!);
    }
  }

  const tensorAt = (cx: number, cy: number): { readonly tx: number; readonly ty: number; readonly coherence: number; readonly energy: number } => {
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    let sTex = 0;
    let cnt = 0;
    const r = 4;
    const x0 = Math.max(1, cx - r);
    const x1 = Math.min(width - 2, cx + r);
    const y0 = Math.max(1, cy - r);
    const y1 = Math.min(height - 2, cy + r);
    for (let y = y0; y <= y1; y += 1) {
      const row = y * width;
      for (let x = x0; x <= x1; x += 1) {
        const i = row + x;
        sxx += gxx[i]!;
        sxy += gxy[i]!;
        syy += gyy[i]!;
        sTex += texMag[i]!;
        cnt += 1;
      }
    }
    const trace = sxx + syy;
    const diff = sxx - syy;
    const disc = Math.sqrt(diff * diff + 4 * sxy * sxy);
    const coherence = trace > 1e-5 ? disc / trace : 0;
    const gradAngle = 0.5 * Math.atan2(2 * sxy, diff);
    const tangAngle = gradAngle + Math.PI * 0.5;
    return {
      tx: Math.cos(tangAngle),
      ty: Math.sin(tangAngle),
      coherence,
      energy: sTex / Math.max(1, cnt),
    };
  };

  const t = (detail - 42) / 58;
  const maxStrokes = Math.round(2 + t * 3); // 2..5 sparse chosen strokes total
  const spacing = Math.max(34, Math.round(Math.min(width, height) * (0.10 - t * 0.025)));
  const minRegionArea = Math.round(n * 0.032);
  const candidates: Array<{ x: number; y: number; score: number; rid: number }> = [];

  for (let y = 20; y < height - 20; y += 14) {
    for (let x = 20; x < width - 20; x += 14) {
      const i = y * width + x;
      if (protectMask?.[i]) continue;
      const rid = regionMap[i]!;
      if (rid < 0 || boundDist[i]! < 20) continue;
      const reg = regions[rid]!;
      if (reg.pixels < minRegionArea) continue;
      const st = tensorAt(x, y);
      // Only fire inside genuinely dense directional texture (curly hair, foliage, grass) — never walls/sleeves.
      const minEnergy = thingMap[i]! > 0 ? 0.095 : 0.115;
      if (st.coherence < 0.62 || st.energy < minEnergy) continue;
      candidates.push({ x, y, score: st.coherence * st.energy, rid });
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  const occupied = new Uint8Array(n);
  const strokesPerRegion = new Map<number, number>();
  const out: VectorSubpath[] = [];
  const stepSize = 2.5;
  const maxSteps = Math.round(14 + t * 14);

  for (const cand of candidates) {
    if (out.length >= maxStrokes) break;
    const perReg = strokesPerRegion.get(cand.rid) ?? 0;
    if (perReg >= 3) continue;
    const cIdx = cand.y * width + cand.x;
    if (occupied[cIdx]) continue;

    const traceDir = (sign: 1 | -1): Pt[] => {
      const pts: Pt[] = [];
      let px = cand.x;
      let py = cand.y;
      let prevTx = 0;
      let prevTy = 0;
      for (let s = 0; s < maxSteps; s += 1) {
        const ix = Math.round(px);
        const iy = Math.round(py);
        if (ix < 4 || iy < 4 || ix >= width - 4 || iy >= height - 4) break;
        const idx = iy * width + ix;
        if (protectMask?.[idx] || regionMap[idx] !== cand.rid || boundDist[idx]! < 14 || occupied[idx]) break;
        const st = tensorAt(ix, iy);
        if (st.coherence < 0.34 || st.energy < 0.03) break;
        let tx = st.tx * sign;
        let ty = st.ty * sign;
        if (s > 0 && tx * prevTx + ty * prevTy < 0) {
          tx = -tx;
          ty = -ty;
        }
        if (s > 0 && tx * prevTx + ty * prevTy < 0.72) break;
        prevTx = tx;
        prevTy = ty;
        px += tx * stepSize;
        py += ty * stepSize;
        pts.push({ x: px, y: py });
      }
      return pts;
    };

    const back = traceDir(-1).reverse();
    const fwd = traceDir(1);
    const full: Pt[] = [...back, { x: cand.x, y: cand.y }, ...fwd];
    if (full.length < 9) continue;

    let length = 0;
    for (let i = 1; i < full.length; i += 1) {
      length += Math.hypot(full[i]!.x - full[i - 1]!.x, full[i]!.y - full[i - 1]!.y);
    }
    if (length < Math.max(36, Math.min(width, height) * 0.072)) continue;

    const smoothedPts = taubinSmoothPolyline(full, false, 2);
    const cubics = fitChainToCubics(smoothedPts, false, tol * 1.15);
    const sub = segmentsToSubpath(cubics, false);
    if (!sub) continue;

    out.push(sub);
    strokesPerRegion.set(cand.rid, perReg + 1);

    const markR = Math.round(spacing * 0.6);
    for (const p of full) {
      const cx = Math.round(p.x);
      const cy = Math.round(p.y);
      const y0 = Math.max(0, cy - markR);
      const y1 = Math.min(height - 1, cy + markR);
      const x0 = Math.max(0, cx - markR);
      const x1 = Math.min(width - 1, cx + markR);
      for (let yy = y0; yy <= y1; yy += 1) {
        const row = yy * width;
        for (let xx = x0; xx <= x1; xx += 1) {
          if ((xx - cx) * (xx - cx) + (yy - cy) * (yy - cy) <= markR * markR) {
            occupied[row + xx] = 1;
          }
        }
      }
    }
  }

  return out;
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

/**
 * Generator stepper tracing the segmented page into clean, closed, hand-drawn vector curves:
 * - Strong outer contours (`outerLines`, one `VectorShape` per contour for individual move/delete)
 * - Thinner interior lines + sparse chosen strokes (`innerLines`, one `VectorShape` per stroke)
 * - Vector numbers (`numberLines`, one `VectorShape` per field number)
 * - Exact shared-edge filled color regions (`colorFills`, Paint by Numbers only)
 */
export function* traceColoringPageVectorsSteps(input: Readonly<{
  page: SegmentedPage;
  original: OklabImage;
  smoothed: OklabImage;
  palette: readonly PaletteColorLab[];
  protectMask: Uint8Array | null;
  kind: ColoringPageKind;
  detail: number;
  subjectOnly: boolean;
  signal?: AbortSignal;
}>): Generator<number, TracedColoringVectors, void> {
  const { page, original, smoothed, palette, protectMask, kind, detail, subjectOnly, signal } = input;
  const { width, height, regions } = page;
  const t = Math.max(0, Math.min(1, detail / 100));
  const longSide = Math.max(width, height);

  const outerStrokeWidth = round2(
    kind === 'coloring'
      ? Math.max(1.2, longSide * (0.0056 - t * 0.0020))
      : Math.max(1.0, longSide * (0.0032 - t * 0.0010)),
  );
  const innerStrokeWidth = round2(
    kind === 'coloring'
      ? Math.max(0.75, outerStrokeWidth * 0.54)
      : Math.max(0.65, outerStrokeWidth * 0.68),
  );

  const grad = computeOklabGradient(smoothed);
  const { chains, regionLoops } = extractBoundaryChains(page, smoothed, grad, signal);
  if (signal?.aborted) throw new ColoringPageCancelledError();
  yield 0.35;

  const fitTol = 1.5 - t * 0.55;
  const smoothPasses = t < 0.35 ? 4 : 3;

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
    ? Math.max(0.095, interiorGrads[Math.floor(interiorGrads.length * 0.72)]!)
    : 0.11;

  const outerSubpaths: VectorSubpath[] = [];
  const innerSubpaths: VectorSubpath[] = [];

  for (const chain of chains) {
    if (chain.isFrameEdge) continue;
    const sub = segmentsToSubpath(chain.segments, chain.closed);
    if (!sub) continue;

    const salience = chain.meanGrad * 0.65 + Math.sqrt(chain.colorJumpSq) * 0.35;
    const isOuter = chain.isThingBorder || (salience >= strongThreshold && chain.points.length >= 14);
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

  // Add crisp facial expression strokes strictly inside verified portraits (wide boundary clearance)
  // plus sparse flowing strokes only in genuinely textured hair/grass/knit regions.
  if (kind === 'coloring') {
    const boundDist = computeBoundaryDistanceField(page.regionMap, width, height);
    const facialStrokes = extractFacialFeatureLines(original, page, protectMask, boundDist, outerStrokeWidth, detail, fitTol);
    for (const stroke of facialStrokes) innerSubpaths.push(stroke);
    const chosenStrokes = extractChosenTextureStrokes(original, smoothed, page, protectMask, boundDist, detail, fitTol);
    for (const stroke of chosenStrokes) innerSubpaths.push(stroke);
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

  const colorFills: VectorContent = { shapes: [] };
  if (kind === 'paint-by-numbers') {
    const subpathsByColor = new Map<number, VectorSubpath[]>();
    for (const reg of regions) {
      const loops = regionLoops.get(reg.id);
      if (!loops || loops.length === 0) continue;
      let bucket = subpathsByColor.get(reg.colorIndex);
      if (!bucket) { bucket = []; subpathsByColor.set(reg.colorIndex, bucket); }
      for (const loop of loops) {
        const segs: FittedCubic[] = [];
        for (const step of loop) {
          const ch = chains[step.chainId]!;
          const part = step.reverse ? reverseSegments(ch.segments) : ch.segments;
          for (const s of part) segs.push(s);
        }
        const sub = segmentsToSubpath(segs, true);
        if (sub) bucket.push(sub);
      }
    }
    const fillShapes: VectorShape[] = [];
    for (let c = 0; c < palette.length; c += 1) {
      const subs = subpathsByColor.get(c);
      if (!subs || subs.length === 0) continue;
      fillShapes.push({
        id: `pbn-fill-${(c + 1).toString()}`,
        path: { subpaths: subs },
        fill: { color: palette[c]!.hex, alpha: 1, enabled: true },
        stroke: { color: palette[c]!.hex, alpha: 0, width: 0, enabled: false },
      });
    }
    colorFills.shapes.push(...fillShapes);
  }

  return {
    outerLines,
    innerLines,
    numberLines,
    colorFills,
    outerStrokeWidth,
    innerStrokeWidth,
  };
}

export function traceColoringPageVectors(input: Readonly<{
  page: SegmentedPage;
  original: OklabImage;
  smoothed: OklabImage;
  palette: readonly PaletteColorLab[];
  protectMask: Uint8Array | null;
  kind: ColoringPageKind;
  detail: number;
  subjectOnly: boolean;
  signal?: AbortSignal;
}>): TracedColoringVectors {
  const gen = traceColoringPageVectorsSteps(input);
  while (true) {
    const step = gen.next();
    if (step.done) return step.value;
  }
}
