import type {
  VectorAnchor,
  VectorContent,
  VectorShape,
  VectorSubpath,
} from '@/model/VectorContent';

import type { LinearRgbColor, QuantizedRegions, WorkingImage } from './traceColor';
import {
  TraceCancelledError,
  type TraceCancelSignal,
  type TraceOptions,
  type TracedColorLayer,
} from './traceTypes';

// ─────────────────────────────────────────────────────────────────────────────
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Planar Boundary Graph and Sub-Pixel Extraction — Dual-lattice cracks, saddle resolution, and soft-edge placement.
//   2. Curve, Corner, Line and Circle Fitting         — Exact circles/ellipses, scale-invariant corners, and Schneider cubics.
//   3. Hairline-Free Layer Assembly                   — Enclosed-island absorption, shared-edge tucking, and subpath stitching.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Planar Boundary Graph and Sub-Pixel Extraction ────────────────────────

/** Cubic Bezier quarter-circle handle ratio (matches `VECTOR_ELLIPSE_KAPPA` without importing model runtime in workers). */
const CIRCLE_KAPPA = 0.5522847498307936;

interface Pt {
  x: number;
  y: number;
}

/** One fitted curve or line segment (`c1 === null && c2 === null` is a true straight line). */
interface FittedSegment {
  readonly p0: Pt;
  readonly c1: Pt | null;
  readonly c2: Pt | null;
  readonly p3: Pt;
}

/** A maximal unbranched chain of unit cracks separating two exact labels (`leftLabel` and `rightLabel`). */
interface BoundaryChain {
  readonly id: number;
  readonly closed: boolean;
  readonly startVert: number;
  readonly endVert: number;
  readonly leftLabel: number;
  readonly rightLabel: number;
  /** Directed half-edges (`2*e` or `2*e+1`) along this chain. */
  readonly halfEdges: readonly number[];
  /** Fitted geometric segments in working pixel coordinates. */
  segments: FittedSegment[];
}

interface CrackGraph {
  readonly width: number;
  readonly height: number;
  readonly strideV: number;
  readonly numCracks: number;
  readonly edgeU: Int32Array;
  readonly edgeV: Int32Array;
  readonly edgeLeft: Int32Array;
  readonly edgeRight: Int32Array;
  readonly isJunction: Uint8Array;
  /** Per-vertex 2-color saddle resolution: 0 = none, 1 = TL<->BR connected, 2 = TR<->BL connected. */
  readonly saddleConnect: Uint8Array;
  readonly chains: BoundaryChain[];
  readonly chainOfEdge: Int32Array;
  readonly chainForwardOfEdge: Int8Array;
}

/** Builds the planar dual-lattice boundary graph and decomposes it into shared edge chains. */
function buildBoundaryGraph(
  labels: Int32Array,
  img: WorkingImage,
  regions: QuantizedRegions,
  signal?: TraceCancelSignal,
): CrackGraph {
  const { width, height } = img;
  const strideV = width + 1;
  const numVerts = strideV * (height + 1);
  const labelAt = (x: number, y: number): number =>
    x < 0 || x >= width || y < 0 || y >= height ? -1 : labels[y * width + x]!;

  // Pass 1: count total boundary cracks.
  let numCracks = 0;
  for (let y = 0; y <= height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (labelAt(x, y - 1) !== labelAt(x, y)) numCracks += 1;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x <= width; x += 1) {
      if (labelAt(x, y) !== labelAt(x - 1, y)) numCracks += 1;
    }
  }

  const edgeU = new Int32Array(numCracks);
  const edgeV = new Int32Array(numCracks);
  const edgeLeft = new Int32Array(numCracks);
  const edgeRight = new Int32Array(numCracks);
  const deg = new Uint8Array(numVerts);

  let eIdx = 0;
  // Horizontal cracks: (x, y) -> (x+1, y); left = above (x, y-1), right = below (x, y).
  for (let y = 0; y <= height; y += 1) {
    const rowV = y * strideV;
    for (let x = 0; x < width; x += 1) {
      const l = labelAt(x, y - 1);
      const r = labelAt(x, y);
      if (l !== r) {
        const u = rowV + x;
        const v = rowV + x + 1;
        edgeU[eIdx] = u;
        edgeV[eIdx] = v;
        edgeLeft[eIdx] = l;
        edgeRight[eIdx] = r;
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
      const l = labelAt(x, y);
      const r = labelAt(x - 1, y);
      if (l !== r) {
        const u = rowV + x;
        const v = rowV + strideV + x;
        edgeU[eIdx] = u;
        edgeV[eIdx] = v;
        edgeLeft[eIdx] = l;
        edgeRight[eIdx] = r;
        deg[u] = deg[u]! + 1;
        deg[v] = deg[v]! + 1;
        eIdx += 1;
      }
    }
  }

  if (signal?.aborted) throw new TraceCancelledError();

  // Build compact CSR adjacency of outgoing half-edges per vertex.
  const offset = new Int32Array(numVerts + 1);
  for (let v = 0; v < numVerts; v += 1) {
    offset[v + 1] = offset[v]! + deg[v]!;
  }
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

  const halfFrom = (h: number): number => ((h & 1) === 0 ? edgeU[h >> 1]! : edgeV[h >> 1]!);
  const halfTo = (h: number): number => ((h & 1) === 0 ? edgeV[h >> 1]! : edgeU[h >> 1]!);
  const halfLeft = (h: number): number => ((h & 1) === 0 ? edgeLeft[h >> 1]! : edgeRight[h >> 1]!);
  const halfRight = (h: number): number => ((h & 1) === 0 ? edgeRight[h >> 1]! : edgeLeft[h >> 1]!);

  // Pair incoming half-edges to outgoing half-edges at degree-2 vertices and resolved 2-color saddles.
  const nextHalf = new Int32Array(numCracks * 2);
  nextHalf.fill(-1);
  const isJunction = new Uint8Array(numVerts);
  const saddleConnect = new Uint8Array(numVerts);

  for (let v = 0; v < numVerts; v += 1) {
    const d = deg[v]!;
    if (d === 0) continue;
    const start = offset[v]!;
    if (d === 2) {
      const h0 = adjOut[start]!;
      const h1 = adjOut[start + 1]!;
      // Entering via twin(h0) leaves via h1, and entering via twin(h1) leaves via h0.
      nextHalf[h0 ^ 1] = h1;
      nextHalf[h1 ^ 1] = h0;
      continue;
    }
    if (d === 4) {
      const vx = v % strideV;
      const vy = (v - vx) / strideV;
      const tl = labelAt(vx - 1, vy - 1);
      const tr = labelAt(vx, vy - 1);
      const bl = labelAt(vx - 1, vy);
      const br = labelAt(vx, vy);
      if (tl === br && tr === bl && tl !== tr) {
        // 2-color checkerboard saddle: keep thin foreground / higher-rank strokes connected.
        const connectTlBr = shouldConnectDiagonal(tl, tr, vx, vy, img, regions);
        // Find the 4 outgoing half-edges by cardinal direction: E(+1,0), S(0,+1), W(-1,0), N(0,-1).
        let hE = -1;
        let hS = -1;
        let hW = -1;
        let hN = -1;
        for (let k = 0; k < 4; k += 1) {
          const h = adjOut[start + k]!;
          const to = halfTo(h);
          if (to === v + 1) hE = h;
          else if (to === v + strideV) hS = h;
          else if (to === v - 1) hW = h;
          else if (to === v - strideV) hN = h;
        }
        if (hE >= 0 && hS >= 0 && hW >= 0 && hN >= 0) {
          if (connectTlBr) {
            saddleConnect[v] = 1;
            // Pair N-in -> E-out (and E-in -> N-out), S-in -> W-out (and W-in -> S-out).
            nextHalf[hN ^ 1] = hE;
            nextHalf[hE ^ 1] = hN;
            nextHalf[hS ^ 1] = hW;
            nextHalf[hW ^ 1] = hS;
          } else {
            saddleConnect[v] = 2;
            // Pair E-in -> S-out (and S-in -> E-out), W-in -> N-out (and N-in -> W-out).
            nextHalf[hE ^ 1] = hS;
            nextHalf[hS ^ 1] = hE;
            nextHalf[hW ^ 1] = hN;
            nextHalf[hN ^ 1] = hW;
          }
          continue;
        }
      }
    }
    isJunction[v] = 1;
  }

  // Decompose into maximal unbranched chains (open between junctions, or closed loops).
  const visitedEdge = new Uint8Array(numCracks);
  const chainOfEdge = new Int32Array(numCracks);
  chainOfEdge.fill(-1);
  const chainForwardOfEdge = new Int8Array(numCracks);
  const chains: BoundaryChain[] = [];

  const registerChain = (rawHalfEdges: number[], closed: boolean) => {
    let halfEdges = rawHalfEdges;
    let l = halfLeft(halfEdges[0]!);
    let r = halfRight(halfEdges[0]!);
    // Canonical orientation: keep smaller label on the left, larger label on the right.
    if (l > r) {
      halfEdges = halfEdges.slice().reverse().map((h) => h ^ 1);
      const tmp = l;
      l = r;
      r = tmp;
    }
    const id = chains.length;
    const startVert = halfFrom(halfEdges[0]!);
    const endVert = halfTo(halfEdges[halfEdges.length - 1]!);
    for (const h of halfEdges) {
      const e = h >> 1;
      chainOfEdge[e] = id;
      chainForwardOfEdge[e] = (h & 1) === 0 ? 1 : -1;
    }
    chains.push({
      id,
      closed,
      startVert,
      endVert,
      leftLabel: l,
      rightLabel: r,
      halfEdges,
      segments: [],
    });
  };

  // First: open chains starting at junction vertices.
  for (let v = 0; v < numVerts; v += 1) {
    if (!isJunction[v]) continue;
    const start = offset[v]!;
    const end = offset[v + 1]!;
    for (let k = start; k < end; k += 1) {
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

  // Second: closed loops with no junction vertices.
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

  return {
    width,
    height,
    strideV,
    numCracks,
    edgeU,
    edgeV,
    edgeLeft,
    edgeRight,
    isJunction,
    saddleConnect,
    chains,
    chainOfEdge,
    chainForwardOfEdge,
  };
}

function shouldConnectDiagonal(
  a: number,
  b: number,
  vx: number,
  vy: number,
  img: WorkingImage,
  regions: QuantizedRegions,
): boolean {
  // Always keep foreground strokes connected across background saddles so thin diagonal lines stay whole.
  if (a >= 0 && b < 0) return true;
  if (b >= 0 && a < 0) return false;
  // Between two foreground colors, check soft average of the 4 surrounding pixels if inside image.
  if (vx > 0 && vx < img.width && vy > 0 && vy < img.height && regions.paletteLinear[a] && regions.paletteLinear[b]) {
    const pA = regions.paletteLinear[a]!;
    const pB = regions.paletteLinear[b]!;
    const i0 = (vy - 1) * img.width + (vx - 1);
    const i1 = (vy - 1) * img.width + vx;
    const i2 = vy * img.width + (vx - 1);
    const i3 = vy * img.width + vx;
    const mr = (img.linR[i0]! + img.linR[i1]! + img.linR[i2]! + img.linR[i3]!) * 0.25;
    const mg = (img.linG[i0]! + img.linG[i1]! + img.linG[i2]! + img.linG[i3]!) * 0.25;
    const mb = (img.linB[i0]! + img.linB[i1]! + img.linB[i2]! + img.linB[i3]!) * 0.25;
    const dA = (mr - pA.r) ** 2 + (mg - pA.g) ** 2 + (mb - pA.b) ** 2;
    const dB = (mr - pB.r) ** 2 + (mg - pB.g) ** 2 + (mb - pB.b) ** 2;
    return dA <= dB;
  }
  return a > b;
}

/**
 * Computes the soft membership fraction `f ∈ [0..1]` of pixel `idx` between `labelL` (0) and `labelR` (1),
 * using the original (un-quantized) linear RGB, transparency alpha, or local paper ink field.
 */
function softMembership(
  idx: number,
  labelL: number,
  labelR: number,
  img: WorkingImage,
  regions: QuantizedRegions,
): number {
  if (regions.inkDensity && (labelL === regions.inkPaperLabel || labelR === regions.inkPaperLabel)) {
    const raw = regions.inkDensity[idx]!;
    const t = regions.inkThreshold;
    const halfSpan = Math.max(0.08, Math.min(t, 1 - t));
    const inkFrac = Math.min(1, Math.max(0, 0.5 + (raw - t) / (2 * halfSpan)));
    // On an ink-vs-paper boundary, the ink label has the higher density.
    return labelR === regions.inkPaperLabel ? 1 - inkFrac : inkFrac;
  }

  // Transparent background edge: use alpha directly when transparency is soft.
  if (labelL === -1 && (!regions.omittedBgLinear || img.alpha[idx]! < 0.95)) {
    return img.alpha[idx]!;
  }
  if (labelR === -1 && (!regions.omittedBgLinear || img.alpha[idx]! < 0.95)) {
    return 1 - img.alpha[idx]!;
  }

  const colL: LinearRgbColor | null = labelL === -1 ? regions.omittedBgLinear : (regions.paletteLinear[labelL] ?? null);
  const colR: LinearRgbColor | null = labelR === -1 ? regions.omittedBgLinear : (regions.paletteLinear[labelR] ?? null);
  if (!colL || !colR) return 0.5;

  const dx = colR.r - colL.r;
  const dy = colR.g - colL.g;
  const dz = colR.b - colL.b;
  const lenSq = dx * dx + dy * dy + dz * dz;
  if (lenSq < 1e-6) return 0.5;

  const u = ((img.linR[idx]! - colL.r) * dx + (img.linG[idx]! - colL.g) * dy + (img.linB[idx]! - colL.b) * dz) / lenSq;
  return u <= 0 ? 0 : u >= 1 ? 1 : u;
}

/**
 * Extracts sub-pixel boundary coordinates for each crack along a chain using the exact soft-edge
 * integral shift `δ = (1 - fR) - fL` (with 1-px thin-neck guard so thin lines never shrink).
 */
function extractSubpixelChainPoints(
  chain: BoundaryChain,
  graph: CrackGraph,
  labels: Int32Array,
  img: WorkingImage,
  regions: QuantizedRegions,
): Pt[] {
  const { width, height, strideV, edgeU, edgeV } = graph;
  const { leftLabel, rightLabel, halfEdges } = chain;
  const labelAt = (x: number, y: number): number =>
    x < 0 || x >= width || y < 0 || y >= height ? -1 : labels[y * width + x]!;

  const pts: Pt[] = [];
  if (!chain.closed) {
    const sx = chain.startVert % strideV;
    const sy = (chain.startVert - sx) / strideV;
    pts.push({ x: sx, y: sy });
  }

  for (const h of halfEdges) {
    const e = h >> 1;
    const u = (h & 1) === 0 ? edgeU[e]! : edgeV[e]!;
    const v = (h & 1) === 0 ? edgeV[e]! : edgeU[e]!;
    const ux = u % strideV;
    const uy = (u - ux) / strideV;
    const vx = v % strideV;
    const vy = (v - vx) / strideV;
    const mx = (ux + vx) * 0.5;
    const my = (uy + vy) * 0.5;

    // Pin cracks sitting directly on the outer canvas border.
    if ((ux === 0 && vx === 0) || (ux === width && vx === width) || (uy === 0 && vy === 0) || (uy === height && vy === height)) {
      pts.push({ x: mx, y: my });
      continue;
    }

    // Unit normal pointing from leftLabel to rightLabel (90° clockwise from u -> v in y-down).
    const dx = vx - ux;
    const dy = vy - uy;
    const nx = -dy;
    const ny = dx;

    // Coordinates of the pixel on the left side (`pL`) and the pixel on the right side (`pR`).
    const lx = Math.floor(mx - nx * 0.5);
    const ly = Math.floor(my - ny * 0.5);
    const rx = Math.floor(mx + nx * 0.5);
    const ry = Math.floor(my + ny * 0.5);

    if (lx < 0 || lx >= width || ly < 0 || ly >= height || rx < 0 || rx >= width || ry < 0 || ry >= height) {
      pts.push({ x: mx, y: my });
      continue;
    }

    let fL = softMembership(ly * width + lx, leftLabel, rightLabel, img, regions);
    let fR = softMembership(ry * width + rx, leftLabel, rightLabel, img, regions);

    // 1-pixel thin-neck guard: if pR is a 1-px thin stroke sandwiched by leftLabel on the far side,
    // avoid double-counting pR's background fraction across both of its sides.
    const farRx = rx + nx;
    const farRy = ry + ny;
    if (labelAt(farRx, farRy) === leftLabel) {
      const farF = farRx >= 0 && farRx < width && farRy >= 0 && farRy < height
        ? softMembership(farRy * width + farRx, leftLabel, rightLabel, img, regions)
        : 0;
      if (farF <= 0.05 && fL <= 0.05) {
        // Stroke sits wholly inside pR: split (1 - fR) equally between its two edges.
        fR = 1 - (1 - fR) * 0.5;
      } else if (farF > 0.05 && fL <= 0.05) {
        // Stroke spills across the far edge into farR, so this edge is inside pR.
        // Keep full (1 - fR) here only if farR didn't absorb it; balance softly.
        fR = Math.min(1, fR + farF * 0.5);
      }
    }
    const farLx = lx - nx;
    const farLy = ly - ny;
    if (labelAt(farLx, farLy) === rightLabel) {
      const farF = farLx >= 0 && farLx < width && farLy >= 0 && farLy < height
        ? softMembership(farLy * width + farLx, leftLabel, rightLabel, img, regions)
        : 1;
      if (farF >= 0.95 && fR >= 0.95) {
        fL *= 0.5;
      } else if (farF < 0.95 && fR >= 0.95) {
        fL = Math.max(0, fL - (1 - farF) * 0.5);
      }
    }

    const delta = Math.max(-0.46, Math.min(0.46, 1 - fL - fR));
    pts.push({ x: mx + nx * delta, y: my + ny * delta });
  }

  if (!chain.closed) {
    const ex = chain.endVert % strideV;
    const ey = (chain.endVert - ex) / strideV;
    pts.push({ x: ex, y: ey });
  }
  return pts;
}

// ── 2. Curve, Corner, Line and Circle Fitting ────────────────────────────────

function signedPolygonArea(pts: readonly Pt[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

/**
 * Tests whether a closed sub-pixel loop is a real circle or axis-aligned/rotated ellipse,
 * returning exact 4-anchor cubic Bezier segments with matching winding when within tolerance.
 */
function tryFitCircleOrEllipse(
  pts: readonly Pt[],
  tol: number,
  width: number,
  height: number,
): FittedSegment[] | null {
  const n = pts.length;
  if (n < 12) return null;

  // Don't convert canvas-clipped arcs into circles.
  for (let i = 0; i < n; i += 1) {
    const p = pts[i]!;
    if (p.x <= 0.05 || p.x >= width - 0.05 || p.y <= 0.05 || p.y >= height - 0.05) return null;
  }

  // Kasa algebraic circle fit: minimize sum((x - cx)^2 + (y - cy)^2 - r^2)^2.
  let mx = 0;
  let my = 0;
  for (const p of pts) { mx += p.x; my += p.y; }
  mx /= n;
  my /= n;

  let suu = 0;
  let suv = 0;
  let svv = 0;
  let suuu = 0;
  let svvv = 0;
  let suvv = 0;
  let svuu = 0;
  for (const p of pts) {
    const u = p.x - mx;
    const v = p.y - my;
    const u2 = u * u;
    const v2 = v * v;
    suu += u2;
    suv += u * v;
    svv += v2;
    suuu += u2 * u;
    svvv += v2 * v;
    suvv += u * v2;
    svuu += v * u2;
  }

  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-6) return null;
  const rhs1 = 0.5 * (suuu + suvv);
  const rhs2 = 0.5 * (svvv + svuu);
  const uc = (rhs1 * svv - rhs2 * suv) / det;
  const vc = (suu * rhs2 - suv * rhs1) / det;
  const cx = mx + uc;
  const cy = my + vc;
  const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / n);

  const area = signedPolygonArea(pts);
  const clockwise = area >= 0;

  if (r >= 2.2) {
    let maxErr = 0;
    let sumErrSq = 0;
    let windingSum = 0;
    let prevAngle = Math.atan2(pts[0]!.y - cy, pts[0]!.x - cx);
    for (let i = 0; i < n; i += 1) {
      const p = pts[i]!;
      const err = Math.abs(Math.hypot(p.x - cx, p.y - cy) - r);
      if (err > maxErr) maxErr = err;
      sumErrSq += err * err;
      const angle = Math.atan2(p.y - cy, p.x - cx);
      let dAng = angle - prevAngle;
      while (dAng > Math.PI) dAng -= 2 * Math.PI;
      while (dAng < -Math.PI) dAng += 2 * Math.PI;
      windingSum += dAng;
      prevAngle = angle;
    }
    const rms = Math.sqrt(sumErrSq / n);
    const circleMaxTol = Math.max(0.55, Math.min(1.6, tol * 0.95 + r * 0.015));
    const circleRmsTol = Math.max(0.28, Math.min(0.65, tol * 0.45 + r * 0.006));
    if (
      maxErr <= circleMaxTol
      && rms <= circleRmsTol
      && Math.abs(Math.abs(windingSum) - 2 * Math.PI) < 0.6
    ) {
      return buildEllipseSegments(cx, cy, r, r, 1, 0, clockwise);
    }
  }

  // Fallback: test oriented ellipse using perimeter-weighted moments.
  let perimeter = 0;
  let ex = 0;
  let ey = 0;
  for (let i = 0; i < n; i += 1) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    perimeter += seg;
    ex += (a.x + b.x) * 0.5 * seg;
    ey += (a.y + b.y) * 0.5 * seg;
  }
  if (perimeter < 16) return null;
  ex /= perimeter;
  ey /= perimeter;

  // Principal axes via covariance.
  let cxx = 0;
  let cxy = 0;
  let cyy = 0;
  for (let i = 0; i < n; i += 1) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    const dx = (a.x + b.x) * 0.5 - ex;
    const dy = (a.y + b.y) * 0.5 - ey;
    cxx += dx * dx * seg;
    cxy += dx * dy * seg;
    cyy += dy * dy * seg;
  }
  cxx /= perimeter;
  cxy /= perimeter;
  cyy /= perimeter;

  const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  let ux = Math.cos(theta);
  let uy = Math.sin(theta);
  // Snap nearly axis-aligned ellipses strictly to 0° so SVG coordinates stay super clean.
  if (Math.abs(uy) < 0.035) { ux = 1; uy = 0; }
  else if (Math.abs(ux) < 0.035) { ux = 0; uy = 1; }

  // Project onto principal axes to estimate exact rx, ry.
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const p of pts) {
    const pu = (p.x - ex) * ux + (p.y - ey) * uy;
    const pv = -(p.x - ex) * uy + (p.y - ey) * ux;
    if (pu < minU) minU = pu;
    if (pu > maxU) maxU = pu;
    if (pv < minV) minV = pv;
    if (pv > maxV) maxV = pv;
  }
  const rx = (maxU - minU) * 0.5;
  const ry = (maxV - minV) * 0.5;
  if (rx < 3 || ry < 3 || Math.max(rx, ry) / Math.min(rx, ry) > 6) return null;
  const ecx = ex + ((minU + maxU) * 0.5) * ux - ((minV + maxV) * 0.5) * uy;
  const ecy = ey + ((minU + maxU) * 0.5) * uy + ((minV + maxV) * 0.5) * ux;

  // Verify radial distance error from the fitted ellipse.
  let maxE = 0;
  let sumE2 = 0;
  for (const p of pts) {
    const pu = (p.x - ecx) * ux + (p.y - ecy) * uy;
    const pv = -(p.x - ecx) * uy + (p.y - ecy) * ux;
    const ang = Math.atan2(pv / ry, pu / rx);
    const qx = rx * Math.cos(ang);
    const qy = ry * Math.sin(ang);
    const err = Math.hypot(pu - qx, pv - qy);
    if (err > maxE) maxE = err;
    sumE2 += err * err;
  }
  const rmsE = Math.sqrt(sumE2 / n);
  const maxR = Math.max(rx, ry);
  const ellipseMaxTol = Math.max(0.55, Math.min(1.5, tol * 0.9 + maxR * 0.014));
  const ellipseRmsTol = Math.max(0.28, Math.min(0.6, tol * 0.42 + maxR * 0.006));
  if (maxE <= ellipseMaxTol && rmsE <= ellipseRmsTol) {
    return buildEllipseSegments(ecx, ecy, rx, ry, ux, uy, clockwise);
  }
  return null;
}

function buildEllipseSegments(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  ux: number,
  uy: number,
  clockwise: boolean,
): FittedSegment[] {
  const vx = -uy;
  const vy = ux;
  const kx = rx * CIRCLE_KAPPA;
  const ky = ry * CIRCLE_KAPPA;
  const pt = (lu: number, lv: number): Pt => ({
    x: cx + lu * ux + lv * vx,
    y: cy + lu * uy + lv * vy,
  });

  // 4 quarter arcs clockwise in screen space (y down): right -> bottom -> left -> top.
  const segs: FittedSegment[] = [
    { p0: pt(rx, 0), c1: pt(rx, ky), c2: pt(kx, ry), p3: pt(0, ry) },
    { p0: pt(0, ry), c1: pt(-kx, ry), c2: pt(-rx, ky), p3: pt(-rx, 0) },
    { p0: pt(-rx, 0), c1: pt(-rx, -ky), c2: pt(-kx, -ry), p3: pt(0, -ry) },
    { p0: pt(0, -ry), c1: pt(kx, -ry), c2: pt(rx, -ky), p3: pt(rx, 0) },
  ];
  return clockwise ? segs : reverseSegments(segs);
}

/**
 * Detects genuine sharp corners along a sub-pixel polyline using scale-invariant turning angles
 * (a true corner has a large turn at BOTH small and medium chord distances, whereas a smooth circle
 * arc shrinks proportionally at half chord).
 */
function detectCorners(
  pts: readonly Pt[],
  closed: boolean,
  cornerAngleRad: number,
): number[] {
  const n = pts.length;
  if (n < 4) return closed ? [] : [0, n - 1];

  const getPt = (idx: number): Pt => {
    if (closed) return pts[((idx % n) + n) % n]!;
    return pts[Math.max(0, Math.min(n - 1, idx))]!;
  };

  // Precompute cumulative arc lengths along the polyline for exact geometric chord steps.
  const stepDist = (index: number, targetDist: number, dir: 1 | -1): Pt => {
    let acc = 0;
    let cur = index;
    const limit = Math.min(n - 1, Math.ceil(targetDist * 2.5) + 2);
    for (let s = 0; s < limit; s += 1) {
      const next = cur + dir;
      if (!closed && (next < 0 || next >= n)) return getPt(cur);
      const a = getPt(cur);
      const b = getPt(next);
      const seg = Math.hypot(b.x - a.x, b.y - a.y);
      if (acc + seg >= targetDist && seg > 1e-6) {
        const t = (targetDist - acc) / seg;
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      }
      acc += seg;
      cur = next;
    }
    return getPt(cur);
  };

  const turnAngle = (i: number, chordDist: number): number => {
    const p = pts[i]!;
    const prev = stepDist(i, chordDist, -1);
    const next = stepDist(i, chordDist, 1);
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

  const scores = new Float32Array(n);
  const startI = closed ? 0 : 1;
  const endI = closed ? n : n - 1;
  const dLarge = Math.min(4.2, Math.max(2.2, n * 0.14));
  const dSmall = Math.max(1.3, dLarge * 0.5);

  for (let i = startI; i < endI; i += 1) {
    const aLarge = turnAngle(i, dLarge);
    if (aLarge < cornerAngleRad) continue;
    const aSmall = turnAngle(i, dSmall);
    // True corners stay sharp at half scale; smooth circular arcs drop by ~50%.
    if (aSmall >= cornerAngleRad * 0.72 && aSmall >= aLarge * 0.62) {
      scores[i] = aLarge * 0.5 + aSmall * 0.5;
    }
  }

  // Non-maximum suppression within ±3 vertices so each corner picks one crisp vertex.
  const corners: number[] = [];
  if (!closed) corners.push(0);
  const radius = 3;
  for (let i = startI; i < endI; i += 1) {
    const s = scores[i]!;
    if (s <= 0) continue;
    let isPeak = true;
    for (let k = -radius; k <= radius; k += 1) {
      if (k === 0) continue;
      const j = closed ? ((i + k) % n + n) % n : i + k;
      if (j < 0 || j >= n) continue;
      if (scores[j]! > s || (scores[j]! === s && j < i)) {
        isPeak = false;
        break;
      }
    }
    if (isPeak) corners.push(i);
  }
  if (!closed) corners.push(n - 1);
  return corners;
}

/** Least-squares orthogonal line fit through a set of points; returns point on line + unit direction. */
function fitOrthogonalLine(pts: readonly Pt[]): { readonly origin: Pt; readonly dir: Pt; readonly maxDist: number } {
  const n = pts.length;
  let mx = 0;
  let my = 0;
  for (const p of pts) { mx += p.x; my += p.y; }
  mx /= n;
  my /= n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of pts) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let dx = Math.cos(angle);
  let dy = Math.sin(angle);
  // Orient direction along pts[0] -> pts[n-1].
  const chordX = pts[n - 1]!.x - pts[0]!.x;
  const chordY = pts[n - 1]!.y - pts[0]!.y;
  if (dx * chordX + dy * chordY < 0) {
    dx = -dx;
    dy = -dy;
  }
  // Snap near-horizontal/vertical lines within 0.65° when error stays tiny.
  if (Math.abs(dy) < 0.011) { dx = dx >= 0 ? 1 : -1; dy = 0; }
  else if (Math.abs(dx) < 0.011) { dx = 0; dy = dy >= 0 ? 1 : -1; }

  let maxDist = 0;
  for (const p of pts) {
    const d = Math.abs((p.x - mx) * dy - (p.y - my) * dx);
    if (d > maxDist) maxDist = d;
  }
  return { origin: { x: mx, y: my }, dir: { x: dx, y: dy }, maxDist };
}

function maxChordDistance(pts: readonly Pt[]): number {
  const a = pts[0]!;
  const b = pts[pts.length - 1]!;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  let maxD = 0;
  if (len < 1e-6) {
    for (let i = 1; i < pts.length - 1; i += 1) {
      const d = Math.hypot(pts[i]!.x - a.x, pts[i]!.y - a.y);
      if (d > maxD) maxD = d;
    }
    return maxD;
  }
  for (let i = 1; i < pts.length - 1; i += 1) {
    const d = Math.abs((pts[i]!.x - a.x) * dy - (pts[i]!.y - a.y) * dx) / len;
    if (d > maxD) maxD = d;
  }
  return maxD;
}

/** Smooths interior vertices of an open span without moving endpoints. */
function smoothSpan(pts: readonly Pt[], passes: number, closed: boolean): Pt[] {
  if (passes <= 0 || pts.length < 3) return pts.map((p) => ({ x: p.x, y: p.y }));
  let cur = pts.map((p) => ({ x: p.x, y: p.y }));
  const n = cur.length;
  for (let iter = 0; iter < passes; iter += 1) {
    const next = cur.map((p) => ({ x: p.x, y: p.y }));
    const from = closed ? 0 : 1;
    const to = closed ? n : n - 1;
    for (let i = from; i < to; i += 1) {
      const prev = cur[(i - 1 + n) % n]!;
      const self = cur[i]!;
      const nxt = cur[(i + 1) % n]!;
      next[i] = {
        x: prev.x * 0.25 + self.x * 0.5 + nxt.x * 0.25,
        y: prev.y * 0.25 + self.y * 0.5 + nxt.y * 0.25,
      };
    }
    cur = next;
  }
  return cur;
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

function evalCubicDeriv(p0: Pt, c1: Pt, c2: Pt, p3: Pt, t: number): Pt {
  const mt = 1 - t;
  return {
    x: 3 * mt * mt * (c1.x - p0.x) + 6 * mt * t * (c2.x - c1.x) + 3 * t * t * (p3.x - c2.x),
    y: 3 * mt * mt * (c1.y - p0.y) + 6 * mt * t * (c2.y - c1.y) + 3 * t * t * (p3.y - c2.y),
  };
}

function evalCubicSecondDeriv(p0: Pt, c1: Pt, c2: Pt, p3: Pt, t: number): Pt {
  const mt = 1 - t;
  return {
    x: 6 * mt * (c2.x - 2 * c1.x + p0.x) + 6 * t * (p3.x - 2 * c2.x + c1.x),
    y: 6 * mt * (c2.y - 2 * c1.y + p0.y) + 6 * t * (p3.y - 2 * c2.y + c1.y),
  };
}

function normalizeVec(x: number, y: number): Pt {
  const len = Math.hypot(x, y);
  return len > 1e-8 ? { x: x / len, y: y / len } : { x: 1, y: 0 };
}

function estimateEndTangent(pts: readonly Pt[], atStart: boolean): Pt {
  const n = pts.length;
  const p0 = atStart ? pts[0]! : pts[n - 1]!;
  // Look ~3 px into the span for a noise-resistant tangent estimate.
  let accX = 0;
  let accY = 0;
  let weight = 0;
  const maxStep = Math.min(n - 1, 6);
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
    if (d >= 3.0) break;
  }
  if (weight <= 0) {
    const q = atStart ? pts[1]! : pts[n - 2]!;
    return normalizeVec(q.x - p0.x, q.y - p0.y);
  }
  return normalizeVec(accX, accY);
}

/**
 * Philip Schneider's recursive cubic Bezier curve fitter with Newton-Raphson reparameterization
 * and straight-chord collapse so curves use as few anchors as possible.
 */
function fitCubicBezierSpan(
  pts: readonly Pt[],
  tHat1: Pt,
  tHat2: Pt,
  errorTol: number,
  depth = 0,
): FittedSegment[] {
  const n = pts.length;
  const p0 = pts[0]!;
  const p3 = pts[n - 1]!;

  if (n <= 2) {
    return [{ p0, c1: null, c2: null, p3 }];
  }

  // Always check if a clean straight line suffices within tolerance.
  if (maxChordDistance(pts) <= errorTol * 0.85) {
    return [{ p0, c1: null, c2: null, p3 }];
  }

  // Chord-length parameterization.
  const u = new Float64Array(n);
  let totalLen = 0;
  for (let i = 1; i < n; i += 1) {
    totalLen += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
    u[i] = totalLen;
  }
  if (totalLen < 1e-6) return [{ p0, c1: null, c2: null, p3 }];
  for (let i = 1; i < n; i += 1) u[i] = u[i]! / totalLen;

  const generateBezier = (params: Float64Array): { c1: Pt; c2: Pt } => {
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
    const detC0X = c00 * x1 - c01 * x0;
    const detXC1 = x0 * c11 - x1 * c01;
    let alphaL = Math.abs(detC0C1) > 1e-9 ? detXC1 / detC0C1 : 0;
    let alphaR = Math.abs(detC0C1) > 1e-9 ? detC0X / detC0C1 : 0;

    const segLength = Math.hypot(p3.x - p0.x, p3.y - p0.y);
    const eps = 1e-6 * segLength;
    const maxAlpha = Math.max(segLength * 1.4, totalLen * 0.9);
    if (alphaL < eps || alphaR < eps || alphaL > maxAlpha || alphaR > maxAlpha) {
      const dist = segLength / 3;
      alphaL = dist;
      alphaR = dist;
    }

    return {
      c1: { x: p0.x + tHat1.x * alphaL, y: p0.y + tHat1.y * alphaL },
      c2: { x: p3.x + tHat2.x * alphaR, y: p3.y + tHat2.y * alphaR },
    };
  };

  const maxErrorInfo = (c1: Pt, c2: Pt, params: Float64Array) => {
    let maxDistSq = 0;
    let split = Math.floor(n / 2);
    for (let i = 1; i < n - 1; i += 1) {
      const q = evalCubic(p0, c1, c2, p3, params[i]!);
      const dSq = (q.x - pts[i]!.x) ** 2 + (q.y - pts[i]!.y) ** 2;
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        split = i;
      }
    }
    return { maxErr: Math.sqrt(maxDistSq), split };
  };

  let { c1, c2 } = generateBezier(u);
  let { maxErr, split } = maxErrorInfo(c1, c2, u);
  const iterTol = errorTol * 4;

  // Newton-Raphson reparameterization when close to tolerance.
  if (maxErr > errorTol && maxErr < iterTol) {
    for (let iter = 0; iter < 3; iter += 1) {
      for (let i = 1; i < n - 1; i += 1) {
        const t = u[i]!;
        const q = evalCubic(p0, c1, c2, p3, t);
        const q1 = evalCubicDeriv(p0, c1, c2, p3, t);
        const q2 = evalCubicSecondDeriv(p0, c1, c2, p3, t);
        const dx = q.x - pts[i]!.x;
        const dy = q.y - pts[i]!.y;
        const num = dx * q1.x + dy * q1.y;
        const den = q1.x * q1.x + q1.y * q1.y + dx * q2.x + dy * q2.y;
        if (Math.abs(den) > 1e-9) {
          u[i] = Math.max(0, Math.min(1, t - num / den));
        }
      }
      ({ c1, c2 } = generateBezier(u));
      ({ maxErr, split } = maxErrorInfo(c1, c2, u));
      if (maxErr <= errorTol) break;
    }
  }

  if (maxErr <= errorTol || depth >= 10 || n <= 3) {
    // Collapse nearly straight cubics into exact straight line segments (`L` in SVG).
    const chord = Math.hypot(p3.x - p0.x, p3.y - p0.y);
    if (chord > 1e-6) {
      const dx = p3.x - p0.x;
      const dy = p3.y - p0.y;
      const d1 = Math.abs((c1.x - p0.x) * dy - (c1.y - p0.y) * dx) / chord;
      const d2 = Math.abs((c2.x - p0.x) * dy - (c2.y - p0.y) * dx) / chord;
      if (Math.max(d1, d2) <= Math.min(0.18, errorTol * 0.35)) {
        return [{ p0, c1: null, c2: null, p3 }];
      }
    }
    return [{ p0, c1, c2, p3 }];
  }

  // Split at the worst-error point with a shared G1-smooth tangent across the split.
  const splitIdx = Math.max(1, Math.min(n - 2, split));
  const prevP = pts[splitIdx - 1]!;
  const nextP = pts[splitIdx + 1]!;
  const tCenter = normalizeVec(prevP.x - nextP.x, prevP.y - nextP.y);
  const leftSegs = fitCubicBezierSpan(pts.slice(0, splitIdx + 1), tHat1, tCenter, errorTol, depth + 1);
  const rightSegs = fitCubicBezierSpan(pts.slice(splitIdx), { x: -tCenter.x, y: -tCenter.y }, tHat2, errorTol, depth + 1);
  return [...leftSegs, ...rightSegs];
}

/** Intersects two lines `(a, dirA)` and `(b, dirB)`; returns null if nearly parallel. */
function intersectLines(a: Pt, dirA: Pt, b: Pt, dirB: Pt): Pt | null {
  const cross = dirA.x * dirB.y - dirA.y * dirB.x;
  if (Math.abs(cross) < 0.25) return null;
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const t = (rx * dirB.y - ry * dirB.x) / cross;
  return { x: a.x + t * dirA.x, y: a.y + t * dirA.y };
}

/**
 * Finds start/end breakpoints of long straight sides on a corner-less closed loop (such as a
 * rounded rectangle or pill) so straight edges emit crisp lines instead of wavy curves.
 */
function detectStraightRunEndpoints(pts: readonly Pt[], lineTol: number): number[] {
  const n = pts.length;
  if (n < 16) return [];
  const minRun = 7;
  const isStraightVert = new Uint8Array(n);
  const halfWin = 3;
  for (let i = 0; i < n; i += 1) {
    const win: Pt[] = [];
    for (let k = -halfWin; k <= halfWin; k += 1) {
      win.push(pts[((i + k) % n + n) % n]!);
    }
    if (maxChordDistance(win) <= Math.min(0.28, lineTol * 0.55)) {
      isStraightVert[i] = 1;
    }
  }
  // Find a non-straight start point so runs don't split across index 0.
  let offset = -1;
  for (let i = 0; i < n; i += 1) {
    if (!isStraightVert[i]) {
      offset = i;
      break;
    }
  }
  if (offset < 0) return [];

  const breaks: number[] = [];
  let runStart = -1;
  let runLen = 0;
  for (let step = 0; step <= n; step += 1) {
    const idx = (offset + step) % n;
    if (step < n && isStraightVert[idx]) {
      if (runStart < 0) runStart = idx;
      runLen += 1;
    } else if (runStart >= 0) {
      if (runLen >= minRun) {
        const runEnd = (offset + step - 1 + n) % n;
        breaks.push(runStart, runEnd);
      }
      runStart = -1;
      runLen = 0;
    }
  }
  // Deduplicate and sort ascending along loop order.
  const unique = [...new Set(breaks)].sort((a, b) => a - b);
  return unique;
}

/** Fits a closed loop split at straight/curve tangent breakpoints without introducing corner kinks. */
function fitClosedLoopWithBreakpoints(
  pts: readonly Pt[],
  breaks: readonly number[],
  lineTol: number,
  baseTol: number,
  smoothPasses: number,
): FittedSegment[] {
  const n = pts.length;
  const m = breaks.length;
  const out: FittedSegment[] = [];
  for (let k = 0; k < m; k += 1) {
    const a = breaks[k]!;
    const b = breaks[(k + 1) % m]!;
    const span: Pt[] = [];
    let idx = a;
    while (true) {
      span.push(pts[idx]!);
      if (idx === b && span.length > 1) break;
      idx = (idx + 1) % n;
      if (span.length > n + 1) break;
    }
    if (span.length <= 2) {
      out.push({ p0: span[0]!, c1: null, c2: null, p3: span[span.length - 1]! });
      continue;
    }
    if (maxChordDistance(span) <= lineTol) {
      out.push({ p0: span[0]!, c1: null, c2: null, p3: span[span.length - 1]! });
      continue;
    }
    const smoothed = smoothSpan(span, smoothPasses, false);
    const t1 = estimateEndTangent(smoothed, true);
    const t2 = estimateEndTangent(smoothed, false);
    out.push(...fitCubicBezierSpan(smoothed, t1, t2, baseTol));
  }
  return out;
}

/**
 * Fits a single boundary chain into minimal exact circles/ellipses, straight lines, sharp corners,
 * and smooth cubic Beziers.
 */
function fitBoundaryChain(
  chain: BoundaryChain,
  graph: CrackGraph,
  labels: Int32Array,
  img: WorkingImage,
  regions: QuantizedRegions,
  options: TraceOptions,
): FittedSegment[] {
  const rawPts = extractSubpixelChainPoints(chain, graph, labels, img, regions);
  if (rawPts.length < 2) return [];

  // Map user Detail (0..100) and Smoothness (0..100) to geometric tolerances in working pixels.
  const detailNorm = options.detail / 100;
  const smoothNorm = options.smoothness / 100;
  const printScale = options.preset === 'print'
    ? Math.max(1, Math.pow((graph.width * graph.height) / 300_000, 0.28))
    : 1;
  const baseTol = options.preset === 'logo'
    ? 0.45 + (1 - detailNorm) * 0.7 + smoothNorm * 0.45
    : options.preset === 'line-art'
      ? 0.40 + (1 - detailNorm) * 0.65 + smoothNorm * 0.40
      : (0.75 + (1 - detailNorm) * 1.25 + smoothNorm * 0.95) * printScale;
  const lineTol = baseTol * 0.75;
  const cornerAngleDeg = (options.preset === 'logo' ? 42 : options.preset === 'line-art' ? 48 : 54)
    + (smoothNorm - 0.35) * 28;
  const cornerAngleRad = (Math.max(30, Math.min(80, cornerAngleDeg)) * Math.PI) / 180;
  const smoothPasses = smoothNorm >= 0.65 ? 2 : smoothNorm >= 0.2 ? 1 : 0;

  // 1. Closed loops: recognize real circles and ellipses first!
  if (chain.closed) {
    const circleOrEllipse = tryFitCircleOrEllipse(rawPts, baseTol, graph.width, graph.height);
    if (circleOrEllipse) return circleOrEllipse;
  }

  // 2. Detect sharp corners along the raw sub-pixel chain.
  const corners = detectCorners(rawPts, chain.closed, cornerAngleRad);

  // 3. Closed loop with NO sharp corners (rounded rectangle, pill, stadium, or smooth organic loop):
  // first preserve any long straight runs so rounded rectangles get real straight sides & clean arcs!
  if (chain.closed && corners.length === 0) {
    const straightBreaks = detectStraightRunEndpoints(rawPts, lineTol);
    if (straightBreaks.length >= 2) {
      return fitClosedLoopWithBreakpoints(rawPts, straightBreaks, lineTol, baseTol, smoothPasses);
    }
    const smoothed = smoothSpan(rawPts, Math.max(1, smoothPasses), true);
    const n = smoothed.length;
    const half = Math.floor(n / 2);
    const spanA = [...smoothed.slice(0, half + 1)];
    const spanB = [...smoothed.slice(half), smoothed[0]!];
    const t0 = normalizeVec(smoothed[1]!.x - smoothed[n - 1]!.x, smoothed[1]!.y - smoothed[n - 1]!.y);
    const tHalf = normalizeVec(smoothed[(half + 1) % n]!.x - smoothed[half - 1]!.x, smoothed[(half + 1) % n]!.y - smoothed[half - 1]!.y);
    return [
      ...fitCubicBezierSpan(spanA, t0, { x: -tHalf.x, y: -tHalf.y }, baseTol),
      ...fitCubicBezierSpan(spanB, tHalf, { x: -t0.x, y: -t0.y }, baseTol),
    ];
  }

  // Build ordered corner-to-corner spans.
  const spans: Pt[][] = [];
  const isCornerJoin: boolean[] = [];
  if (chain.closed) {
    const m = corners.length;
    for (let k = 0; k < m; k += 1) {
      const a = corners[k]!;
      const b = corners[(k + 1) % m]!;
      const span: Pt[] = [];
      let idx = a;
      const n = rawPts.length;
      while (true) {
        span.push(rawPts[idx]!);
        if (idx === b && span.length > 1) break;
        idx = (idx + 1) % n;
        if (span.length > n + 1) break;
      }
      spans.push(span);
      isCornerJoin.push(true);
    }
  } else {
    for (let k = 0; k < corners.length - 1; k += 1) {
      spans.push(rawPts.slice(corners[k]!, corners[k + 1]! + 1));
      isCornerJoin.push(k > 0);
    }
  }

  // Fit each span as either an exact orthogonal straight line or minimal cubic Bezier(s).
  interface FittedSpan {
    readonly isStraight: boolean;
    readonly lineFit?: { readonly origin: Pt; readonly dir: Pt };
    segments: FittedSegment[];
  }

  const fittedSpans: FittedSpan[] = spans.map((span) => {
    if (span.length <= 2) {
      return {
        isStraight: true,
        lineFit: { origin: span[0]!, dir: normalizeVec(span[span.length - 1]!.x - span[0]!.x, span[span.length - 1]!.y - span[0]!.y) },
        segments: [{ p0: span[0]!, c1: null, c2: null, p3: span[span.length - 1]! }],
      };
    }
    // Check orthogonal straight-line fit (trimming 1 chamfer point on each end when span is long enough).
    const core = span.length >= 6 ? span.slice(1, -1) : span;
    const line = fitOrthogonalLine(core);
    const fullErr = maxChordDistance(span);
    if (line.maxDist <= lineTol && fullErr <= lineTol * 1.45) {
      return {
        isStraight: true,
        lineFit: { origin: line.origin, dir: line.dir },
        segments: [{ p0: { ...span[0]! }, c1: null, c2: null, p3: { ...span[span.length - 1]! } }],
      };
    }

    const smoothed = smoothSpan(span, smoothPasses, false);
    const t1 = estimateEndTangent(smoothed, true);
    const t2 = estimateEndTangent(smoothed, false);
    return {
      isStraight: false,
      segments: fitCubicBezierSpan(smoothed, t1, t2, baseTol),
    };
  });

  // Un-chamfer sharp corners: intersect incoming and outgoing tangents/lines at each corner!
  const spanCount = fittedSpans.length;
  const joinCount = chain.closed ? spanCount : spanCount - 1;
  for (let k = 0; k < joinCount; k += 1) {
    const prevSpan = fittedSpans[k]!;
    const nextSpan = fittedSpans[(k + 1) % spanCount]!;
    const prevSeg = prevSpan.segments[prevSpan.segments.length - 1]!;
    const nextSeg = nextSpan.segments[0]!;
    const cornerPt = prevSeg.p3;

    // Never move corners pinned strictly on the canvas border.
    if (
      cornerPt.x <= 0.05 || cornerPt.x >= graph.width - 0.05
      || cornerPt.y <= 0.05 || cornerPt.y >= graph.height - 0.05
    ) {
      continue;
    }

    const prevOrigin = prevSpan.isStraight && prevSpan.lineFit ? prevSpan.lineFit.origin : prevSeg.p3;
    const prevDir = prevSpan.isStraight && prevSpan.lineFit
      ? prevSpan.lineFit.dir
      : normalizeVec(
        prevSeg.p3.x - (prevSeg.c2 ?? prevSeg.p0).x,
        prevSeg.p3.y - (prevSeg.c2 ?? prevSeg.p0).y,
      );

    const nextOrigin = nextSpan.isStraight && nextSpan.lineFit ? nextSpan.lineFit.origin : nextSeg.p0;
    const nextDir = nextSpan.isStraight && nextSpan.lineFit
      ? nextSpan.lineFit.dir
      : normalizeVec(
        (nextSeg.c1 ?? nextSeg.p3).x - nextSeg.p0.x,
        (nextSeg.c1 ?? nextSeg.p3).y - nextSeg.p0.y,
      );

    const hit = intersectLines(prevOrigin, prevDir, nextOrigin, nextDir);
    if (!hit) continue;
    const dist = Math.hypot(hit.x - cornerPt.x, hit.y - cornerPt.y);
    if (dist <= 0.95 && hit.x >= 0 && hit.x <= graph.width && hit.y >= 0 && hit.y <= graph.height) {
      const dx = hit.x - cornerPt.x;
      const dy = hit.y - cornerPt.y;
      prevSpan.segments[prevSpan.segments.length - 1] = {
        p0: prevSeg.p0,
        c1: prevSeg.c1,
        c2: prevSeg.c2 ? { x: prevSeg.c2.x + dx * 0.5, y: prevSeg.c2.y + dy * 0.5 } : null,
        p3: hit,
      };
      nextSpan.segments[0] = {
        p0: hit,
        c1: nextSeg.c1 ? { x: nextSeg.c1.x + dx * 0.5, y: nextSeg.c1.y + dy * 0.5 } : null,
        c2: nextSeg.c2,
        p3: nextSeg.p3,
      };
    }
  }

  return fittedSpans.flatMap((s) => s.segments);
}

// ── 3. Hairline-Free Layer Assembly ──────────────────────────────────────────

function reverseSegments(segs: readonly FittedSegment[]): FittedSegment[] {
  const out: FittedSegment[] = [];
  for (let i = segs.length - 1; i >= 0; i -= 1) {
    const s = segs[i]!;
    out.push({
      p0: { x: s.p3.x, y: s.p3.y },
      c1: s.c2 ? { x: s.c2.x, y: s.c2.y } : null,
      c2: s.c1 ? { x: s.c1.x, y: s.c1.y } : null,
      p3: { x: s.p0.x, y: s.p0.y },
    });
  }
  return out;
}

/** Measures how thick `targetLabel` is along the direction `(nx, ny)` starting from `(x, y)` (up to 4 px). */
function localThickness(
  labels: Int32Array,
  width: number,
  height: number,
  x: number,
  y: number,
  nx: number,
  ny: number,
  targetLabel: number,
): number {
  let depth = 0;
  for (let step = 0.5; step <= 3.5; step += 1.0) {
    const px = Math.floor(x + nx * step);
    const py = Math.floor(y + ny * step);
    if (px < 0 || px >= width || py < 0 || py >= height) break;
    if (labels[py * width + px] !== targetLabel) break;
    depth += 1;
  }
  return depth;
}

/**
 * Tucks a lower layer's copy of a shared edge slightly underneath the higher layer (`otherLabel > c`),
 * preventing anti-aliasing hairlines while never poking past background junctions or thin stripes.
 */
function tuckSharedSegments(
  segs: readonly FittedSegment[],
  closed: boolean,
  startShift: Pt,
  endShift: Pt,
  labels: Int32Array,
  width: number,
  height: number,
  otherLabel: number,
): FittedSegment[] {
  if (segs.length === 0) return [];
  const baseTuck = 0.58;

  // Compute safe outward normal (left of directed segment, pointing from lower layer on right into higher layer on left).
  const outwardNormal = (a: Pt, b: Pt): Pt => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return { x: 0, y: 0 };
    // In y-down screen coords, layer `c` is on the RIGHT of `(dx, dy)`, so `otherLabel` is on the LEFT = `(dy, -dx)`.
    return { x: dy / len, y: -dx / len };
  };

  // Single straight line between two background-pinned endpoints: insert a subtle tucked interior
  // step so the seam between side-by-side neighbors has zero hairline without poking into background.
  if (
    !closed
    && segs.length === 1
    && segs[0]!.c1 === null
    && segs[0]!.c2 === null
    && startShift.x === 0 && startShift.y === 0
    && endShift.x === 0 && endShift.y === 0
  ) {
    const s = segs[0]!;
    const len = Math.hypot(s.p3.x - s.p0.x, s.p3.y - s.p0.y);
    if (len < 2.5) return [s];
    const n = outwardNormal(s.p0, s.p3);
    const midX = (s.p0.x + s.p3.x) * 0.5;
    const midY = (s.p0.y + s.p3.y) * 0.5;
    const thick = localThickness(labels, width, height, midX, midY, n.x, n.y, otherLabel);
    const d = Math.min(baseTuck, thick * 0.32);
    if (d < 0.08) return [s];
    const inset = Math.min(0.65, len * 0.25);
    const tx = (s.p3.x - s.p0.x) / len;
    const ty = (s.p3.y - s.p0.y) / len;
    const pA = { x: s.p0.x + tx * inset + n.x * d, y: s.p0.y + ty * inset + n.y * d };
    const pB = { x: s.p3.x - tx * inset + n.x * d, y: s.p3.y - ty * inset + n.y * d };
    return [
      { p0: s.p0, c1: null, c2: null, p3: pA },
      { p0: pA, c1: null, c2: null, p3: pB },
      { p0: pB, c1: null, c2: null, p3: s.p3 },
    ];
  }

  // General case: compute per-vertex offset vector along bisector outward normal, respecting pinned endpoints.
  const vertexCount = closed ? segs.length : segs.length + 1;
  const shifts: Pt[] = new Array(vertexCount);
  for (let i = 0; i < vertexCount; i += 1) {
    if (!closed && i === 0) {
      shifts[i] = startShift;
      continue;
    }
    if (!closed && i === vertexCount - 1) {
      shifts[i] = endShift;
      continue;
    }
    const prevSeg = segs[(i - 1 + segs.length) % segs.length]!;
    const nextSeg = segs[i % segs.length]!;
    const pt = nextSeg.p0;
    const n1 = outwardNormal(prevSeg.c2 ?? prevSeg.p0, prevSeg.p3);
    const n2 = outwardNormal(nextSeg.p0, nextSeg.c1 ?? nextSeg.p3);
    const nx = n1.x + n2.x;
    const ny = n1.y + n2.y;
    const nl = Math.hypot(nx, ny);
    const dir = nl > 1e-5 ? { x: nx / nl, y: ny / nl } : n2;
    const thick = localThickness(labels, width, height, pt.x, pt.y, dir.x, dir.y, otherLabel);
    const d = Math.min(baseTuck, thick * 0.32);
    shifts[i] = { x: dir.x * d, y: dir.y * d };
  }

  return segs.map((s, i) => {
    const s0 = shifts[i]!;
    const s1 = shifts[(i + 1) % vertexCount]!;
    // For curved segments whose both ends are pinned at 0, gently nudge handles into the higher layer.
    const n = outwardNormal(s.p0, s.p3);
    const midX = (s.p0.x + s.p3.x) * 0.5;
    const midY = (s.p0.y + s.p3.y) * 0.5;
    const midShift = (s.c1 || s.c2) && s0.x === 0 && s0.y === 0 && s1.x === 0 && s1.y === 0
      ? Math.min(baseTuck, localThickness(labels, width, height, midX, midY, n.x, n.y, otherLabel) * 0.32)
      : 0;
    const c1 = s.c1
      ? { x: s.c1.x + s0.x + n.x * midShift, y: s.c1.y + s0.y + n.y * midShift }
      : null;
    const c2 = s.c2
      ? { x: s.c2.x + s1.x + n.x * midShift, y: s.c2.y + s1.y + n.y * midShift }
      : null;
    return {
      p0: { x: s.p0.x + s0.x, y: s.p0.y + s0.y },
      c1,
      c2,
      p3: { x: s.p3.x + s1.x, y: s.p3.y + s1.y },
    };
  });
}

/** Converts a closed cycle of fitted segments into a compact `VectorSubpath` in output document coordinates. */
function segmentsToSubpath(
  segs: readonly FittedSegment[],
  scaleX: number,
  scaleY: number,
): VectorSubpath | null {
  if (segs.length === 0) return null;
  const tidy = (v: number): number => Math.round(v * 100) / 100 || 0;
  const mapPt = (p: Pt): Pt => ({ x: tidy(p.x * scaleX), y: tidy(p.y * scaleY) });

  const anchors: VectorAnchor[] = [];
  for (let i = 0; i < segs.length; i += 1) {
    const prev = segs[(i - 1 + segs.length) % segs.length]!;
    const cur = segs[i]!;
    const pos = mapPt(cur.p0);
    const anchor: VectorAnchor = { x: pos.x, y: pos.y };
    if (prev.c2) anchor.hIn = mapPt(prev.c2);
    if (cur.c1) anchor.hOut = mapPt(cur.c1);
    anchors.push(anchor);
  }

  // Merge consecutive duplicate anchors created at zero-length joins.
  const clean: VectorAnchor[] = [];
  for (const a of anchors) {
    const prev = clean[clean.length - 1];
    if (prev && Math.hypot(a.x - prev.x, a.y - prev.y) < 1e-3) {
      if (a.hOut) prev.hOut = a.hOut;
    } else {
      clean.push(a);
    }
  }
  if (clean.length > 2) {
    const first = clean[0]!;
    const last = clean[clean.length - 1]!;
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-3) {
      if (last.hIn) first.hIn = last.hIn;
      clean.pop();
    }
  }
  if (clean.length < 2) return null;
  if (clean.length === 2 && !clean[0]!.hOut && !clean[1]!.hIn && !clean[1]!.hOut && !clean[0]!.hIn) {
    return null;
  }
  return { closed: true, anchors: clean };
}

/**
 * Computes the effective fill mask for layer `c`, absorbing any connected components of strictly
 * higher layers (`> c`) that are completely surrounded by `c` so contained shapes sit over a
 * solid base with zero hairline seams and fewer paths. Uses the same diagonal saddle connectivity
 * as `buildBoundaryGraph` so every boundary chain has a uniform absorption state from start to end.
 */
function buildEffectiveMask(
  labels: Int32Array,
  width: number,
  height: number,
  layerIndex: number,
  keepBorderTight: boolean,
  saddleConnect: Uint8Array,
  strideV: number,
): Uint8Array {
  const n = width * height;
  const outside = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  // Seed outside BFS from all pixels strictly below this layer (including background -1)
  // and from canvas-border non-`c` pixels when background is omitted.
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const isBorderY = y === 0 || y === height - 1;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const lbl = labels[idx]!;
      if (lbl === layerIndex) continue;
      if (lbl < layerIndex || (keepBorderTight && (isBorderY || x === 0 || x === width - 1))) {
        outside[idx] = 1;
        queue[tail] = idx;
        tail += 1;
      }
    }
  }

  const visit = (nIdx: number) => {
    if (!outside[nIdx] && labels[nIdx] !== layerIndex) {
      outside[nIdx] = 1;
      queue[tail] = nIdx;
      tail += 1;
    }
  };

  while (head < tail) {
    const idx = queue[head]!;
    head += 1;
    const x = idx % width;
    const y = (idx - x) / width;

    if (x > 0) visit(idx - 1);
    if (x + 1 < width) visit(idx + 1);
    if (y > 0) visit(idx - width);
    if (y + 1 < height) visit(idx + width);

    // Follow 2-color saddle diagonals that `buildBoundaryGraph` connected across a shared vertex.
    const curLabel = labels[idx]!;
    if (x > 0 && y > 0 && saddleConnect[y * strideV + x] === 1 && labels[idx - width - 1] === curLabel) {
      visit(idx - width - 1);
    }
    if (x + 1 < width && y + 1 < height && saddleConnect[(y + 1) * strideV + (x + 1)] === 1 && labels[idx + width + 1] === curLabel) {
      visit(idx + width + 1);
    }
    if (x + 1 < width && y > 0 && saddleConnect[y * strideV + (x + 1)] === 2 && labels[idx - width + 1] === curLabel) {
      visit(idx - width + 1);
    }
    if (x > 0 && y + 1 < height && saddleConnect[(y + 1) * strideV + x] === 2 && labels[idx + width - 1] === curLabel) {
      visit(idx + width - 1);
    }
  }

  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    mask[i] = outside[i] ? 0 : 1;
  }
  return mask;
}

/**
 * Computes a consistent per-junction tuck offset for layer `c` so two chains of `c` meeting at an
 * interior junction (surrounded only by `c` and higher layers `> c`) shift together without tearing.
 */
function junctionShiftForLayer(
  v: number,
  layerIndex: number,
  strideV: number,
  width: number,
  height: number,
  labels: Int32Array,
): Pt {
  const vx = v % strideV;
  const vy = (v - vx) / strideV;
  // Never shift junctions on the canvas border.
  if (vx === 0 || vx === width || vy === 0 || vy === height) return { x: 0, y: 0 };

  const tl = labels[(vy - 1) * width + (vx - 1)]!;
  const tr = labels[(vy - 1) * width + vx]!;
  const bl = labels[vy * width + (vx - 1)]!;
  const br = labels[vy * width + vx]!;
  const corners = [
    { lbl: tl, dx: -1, dy: -1 },
    { lbl: tr, dx: 1, dy: -1 },
    { lbl: bl, dx: -1, dy: 1 },
    { lbl: br, dx: 1, dy: 1 },
  ];

  // If ANY neighboring pixel is background (-1) or a lower layer (< layerIndex), keep junction exact!
  let sx = 0;
  let sy = 0;
  let higherCount = 0;
  for (const item of corners) {
    if (item.lbl < layerIndex) return { x: 0, y: 0 };
    if (item.lbl > layerIndex) {
      sx += item.dx;
      sy += item.dy;
      higherCount += 1;
    }
  }
  if (higherCount === 0) return { x: 0, y: 0 };
  const len = Math.hypot(sx, sy);
  if (len < 1e-5) return { x: 0, y: 0 };
  const d = 0.42;
  return { x: (sx / len) * d, y: (sy / len) * d };
}

/**
 * Extracts clean, shared-edge, hairline-free vector layers (ordered biggest at bottom) from a
 * quantized working image.
 */
export function buildTracedVectorLayers(
  img: WorkingImage,
  regions: QuantizedRegions,
  options: TraceOptions,
  targetWidth: number,
  targetHeight: number,
  signal?: TraceCancelSignal,
  onProgress?: (fraction: number) => void,
): TracedColorLayer[] {
  const { width, height } = img;
  const { labels, paletteHex, pixelAreas } = regions;
  const numColors = paletteHex.length;
  if (numColors === 0) return [];

  const scaleX = targetWidth / width;
  const scaleY = targetHeight / height;

  // 1. Build the global planar boundary graph and fit every shared edge chain ONCE!
  const graph = buildBoundaryGraph(labels, img, regions, signal);
  const totalChains = graph.chains.length;
  for (let i = 0; i < totalChains; i += 1) {
    if ((i & 63) === 0) {
      if (signal?.aborted) throw new TraceCancelledError();
      onProgress?.(0.35 + (i / Math.max(1, totalChains)) * 0.45);
    }
    const chain = graph.chains[i]!;
    chain.segments = fitBoundaryChain(chain, graph, labels, img, regions, options);
  }

  // Check if any background (-1) pixel exists at all.
  let hasEmptyPixels = false;
  for (let i = 0; i < labels.length; i += 1) {
    if (labels[i]! < 0) {
      hasEmptyPixels = true;
      break;
    }
  }

  // 2. Assemble each color layer from bottom (index 0, biggest) to top.
  const tracedLayers: TracedColorLayer[] = [];

  for (let c = 0; c < numColors; c += 1) {
    if (signal?.aborted) throw new TraceCancelledError();
    onProgress?.(0.80 + (c / Math.max(1, numColors)) * 0.18);

    const hex = paletteHex[c]!;
    let subpaths: VectorSubpath[] = [];

    // Fast exact path: bottom-most layer with no omitted/transparent background covers the whole canvas cleanly!
    if (c === 0 && !hasEmptyPixels) {
      const rectSegs: FittedSegment[] = [
        { p0: { x: 0, y: 0 }, c1: null, c2: null, p3: { x: width, y: 0 } },
        { p0: { x: width, y: 0 }, c1: null, c2: null, p3: { x: width, y: height } },
        { p0: { x: width, y: height }, c1: null, c2: null, p3: { x: 0, y: height } },
        { p0: { x: 0, y: height }, c1: null, c2: null, p3: { x: 0, y: 0 } },
      ];
      const sp = segmentsToSubpath(rectSegs, scaleX, scaleY);
      if (sp) subpaths = [sp];
    } else {
      // Always keep canvas-border non-`c` pixels outside `mask` so absorbed higher-layer islands
      // are strictly interior to `c` and every boundary crack of `mask` is owned by `c` itself.
      const mask = buildEffectiveMask(labels, width, height, c, true, graph.saddleConnect, graph.strideV);
      const maskAt = (x: number, y: number): number =>
        x < 0 || x >= width || y < 0 || y >= height ? 0 : mask[y * width + x]!;

      // Collect directed chains that lie on the boundary of `mask` (keeping `mask === 1` on the RIGHT).
      interface DirectedChainUse {
        readonly chain: BoundaryChain;
        readonly forward: boolean;
        readonly startVert: number;
        readonly endVert: number;
        readonly otherLabel: number;
        readonly entryDir: Pt;
        readonly exitDir: Pt;
      }

      const openUses: DirectedChainUse[] = [];

      for (const chain of graph.chains) {
        if (chain.segments.length === 0) continue;
        if (chain.leftLabel !== c && chain.rightLabel !== c) continue;

        // Inspect both sides of the chain's first crack to confirm it bounds `mask`.
        const h0 = chain.halfEdges[0]!;
        const e0 = h0 >> 1;
        const u0 = (h0 & 1) === 0 ? graph.edgeU[e0]! : graph.edgeV[e0]!;
        const v0 = (h0 & 1) === 0 ? graph.edgeV[e0]! : graph.edgeU[e0]!;
        const ux = u0 % graph.strideV;
        const uy = (u0 - ux) / graph.strideV;
        const vx = v0 % graph.strideV;
        const vy = (v0 - vx) / graph.strideV;
        const mx = (ux + vx) * 0.5;
        const my = (uy + vy) * 0.5;
        const nx = -(vy - uy);
        const ny = vx - ux;
        const leftMask = maskAt(Math.floor(mx - nx * 0.5), Math.floor(my - ny * 0.5));
        const rightMask = maskAt(Math.floor(mx + nx * 0.5), Math.floor(my + ny * 0.5));
        if (leftMask === rightMask) continue;

        // Forward keeps `rightMask` on the RIGHT; backward keeps `leftMask` on the RIGHT.
        const forward = rightMask === 1;
        const otherLabel = forward ? chain.leftLabel : chain.rightLabel;

        if (chain.closed) {
          let segs = forward ? chain.segments : reverseSegments(chain.segments);
          if (otherLabel > c) {
            segs = tuckSharedSegments(segs, true, { x: 0, y: 0 }, { x: 0, y: 0 }, labels, width, height, otherLabel);
          }
          const sp = segmentsToSubpath(segs, scaleX, scaleY);
          if (sp) subpaths.push(sp);
          continue;
        }

        const startVert = forward ? chain.startVert : chain.endVert;
        const endVert = forward ? chain.endVert : chain.startVert;
        const firstH = forward ? chain.halfEdges[0]! : (chain.halfEdges[chain.halfEdges.length - 1]! ^ 1);
        const lastH = forward ? chain.halfEdges[chain.halfEdges.length - 1]! : (chain.halfEdges[0]! ^ 1);
        const dirOf = (hh: number): Pt => {
          const ee = hh >> 1;
          const uu = (hh & 1) === 0 ? graph.edgeU[ee]! : graph.edgeV[ee]!;
          const vv = (hh & 1) === 0 ? graph.edgeV[ee]! : graph.edgeU[ee]!;
          const x1 = uu % graph.strideV;
          const y1 = (uu - x1) / graph.strideV;
          const x2 = vv % graph.strideV;
          const y2 = (vv - x2) / graph.strideV;
          return { x: x2 - x1, y: y2 - y1 };
        };

        openUses.push({
          chain,
          forward,
          startVert,
          endVert,
          otherLabel,
          entryDir: dirOf(firstH),
          exitDir: dirOf(lastH),
        });
      }

      // Stitch open chains of `mask` into closed loops at their junction vertices.
      const outMap = new Map<number, number[]>();
      for (let i = 0; i < openUses.length; i += 1) {
        const sv = openUses[i]!.startVert;
        const list = outMap.get(sv);
        if (list) list.push(i);
        else outMap.set(sv, [i]);
      }

      const used = new Uint8Array(openUses.length);
      for (let i = 0; i < openUses.length; i += 1) {
        if (used[i]) continue;
        const cycleUses: DirectedChainUse[] = [];
        let curIdx = i;
        while (curIdx >= 0 && !used[curIdx]) {
          used[curIdx] = 1;
          const curUse = openUses[curIdx]!;
          cycleUses.push(curUse);
          const candidates = outMap.get(curUse.endVert);
          if (!candidates || candidates.length === 0) break;
          let nextIdx = -1;
          if (candidates.length === 1) {
            const c0 = candidates[0]!;
            if (!used[c0]) nextIdx = c0;
          } else {
            // Multiple outgoing chains at a 4-way pinch: pick the sharpest right turn (keeps `mask` on right).
            const inDir = curUse.exitDir;
            let bestTurn = -Infinity;
            for (const candIdx of candidates) {
              if (used[candIdx]) continue;
              const outDir = openUses[candIdx]!.entryDir;
              // Right-hand turn rank in y-down: cross(inDir, outDir) > 0 is right turn.
              const cross = inDir.x * outDir.y - inDir.y * outDir.x;
              const dot = inDir.x * outDir.x + inDir.y * outDir.y;
              const score = cross > 0 ? 2 - dot : cross < 0 ? -2 + dot : dot > 0 ? 0 : -4;
              if (score > bestTurn) {
                bestTurn = score;
                nextIdx = candIdx;
              }
            }
          }
          curIdx = nextIdx;
        }

        if (cycleUses.length === 0) continue;
        const allSegs: FittedSegment[] = [];
        for (const use of cycleUses) {
          let segs = use.forward ? use.chain.segments : reverseSegments(use.chain.segments);
          const sShift = junctionShiftForLayer(use.startVert, c, graph.strideV, width, height, labels);
          const eShift = junctionShiftForLayer(use.endVert, c, graph.strideV, width, height, labels);
          if (use.otherLabel > c) {
            segs = tuckSharedSegments(segs, false, sShift, eShift, labels, width, height, use.otherLabel);
          } else if (sShift.x !== 0 || sShift.y !== 0 || eShift.x !== 0 || eShift.y !== 0) {
            // Keep continuity at an interior junction that shifted for an adjacent higher-layer edge.
            const adjusted = segs.map((s) => ({ ...s }));
            const first = adjusted[0]!;
            adjusted[0] = {
              p0: { x: first.p0.x + sShift.x, y: first.p0.y + sShift.y },
              c1: first.c1 ? { x: first.c1.x + sShift.x, y: first.c1.y + sShift.y } : null,
              c2: first.c2,
              p3: first.p3,
            };
            const last = adjusted[adjusted.length - 1]!;
            adjusted[adjusted.length - 1] = {
              p0: last.p0,
              c1: last.c1,
              c2: last.c2 ? { x: last.c2.x + eShift.x, y: last.c2.y + eShift.y } : null,
              p3: { x: last.p3.x + eShift.x, y: last.p3.y + eShift.y },
            };
            segs = adjusted;
          }
          allSegs.push(...segs);
        }
        const sp = segmentsToSubpath(allSegs, scaleX, scaleY);
        if (sp) subpaths.push(sp);
      }
    }

    if (subpaths.length === 0) continue;
    const anchorCount = subpaths.reduce((sum, sp) => sum + sp.anchors.length, 0);
    const shape: VectorShape = {
      id: `trace-shape-${c.toString()}`,
      path: { subpaths },
      fill: { color: hex, alpha: 1, enabled: true },
      stroke: { color: '#000000', alpha: 1, width: 0, enabled: false },
    };
    const content: VectorContent = { shapes: [shape] };
    tracedLayers.push({
      color: hex,
      pixelArea: pixelAreas[c]!,
      anchorCount,
      content,
    });
  }

  onProgress?.(1);
  return tracedLayers;
}
