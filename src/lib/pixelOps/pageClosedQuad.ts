import { isRenderableQuad, quadSignedArea, type QuadCorners } from '@/lib/homography';

import { REC709 } from './rgbaImage';

/**
 * Fallback page-quad finder for Clean Up a Page on busy, textured, or similar-colored grounds.
 *
 * Traces directed straight edge chains on unclosed smoothed `log(RGB)` so opposite-polarity shadow rims and inner
 * print borders never suppress the true paper boundary, merges collinear chains ranked by straight length, and scores
 * closed four-line quadrilaterals by inside-vs-outside contrast along all four full edges.
 */

export interface OrientedLine {
  readonly nx: number;
  readonly ny: number;
  readonly d: number;
}

export interface OppositeLinePair<T extends OrientedLine> {
  readonly a: T;
  readonly b: T;
  readonly nx: number;
  readonly ny: number;
}

export interface GradientField {
  readonly mag: Float32Array;
  readonly nx: Float32Array;
  readonly ny: Float32Array;
}

export interface ClosedQuadGradients extends GradientField {
  readonly nms: Float32Array;
}

export interface ClosedQuadMatch {
  readonly quad: QuadCorners;
  readonly score: number;
}

interface LineCluster {
  nx: number;
  ny: number;
  d: number;
  minT: number;
  maxT: number;
  span: number;
  /** Weighted moments `[sw, sx, sy, sxx, syy, sxy]` for O(1) collinear merging. */
  readonly m: [number, number, number, number, number, number];
}

const [RED, GREEN, BLUE] = REC709;
const COS_42 = 0.7431448;

/** Peak gradient magnitude within ±2 px along `(nx, ny)` whose normal aligns within `minCos`. */
export function peakAlignedGradient(
  grad: GradientField,
  w: number,
  h: number,
  x: number,
  y: number,
  nx: number,
  ny: number,
  minCos: number,
  directed: boolean,
): number {
  let peak = 0;
  for (let off = -2; off <= 2; off += 1) {
    const ix = Math.round(x + nx * off);
    const iy = Math.round(y + ny * off);
    if (ix < 1 || ix >= w - 1 || iy < 1 || iy >= h - 1) continue;
    const idx = iy * w + ix;
    const dot = grad.nx[idx]! * nx + grad.ny[idx]! * ny;
    if (grad.mag[idx]! > peak && (directed ? dot : Math.abs(dot)) >= minCos) peak = grad.mag[idx]!;
  }
  return peak;
}

/** Counts how many ends (`0..2`) of side `a -> b` continue past their corner with aligned gradient and positive step. */
export function countContinuingEnds(
  a: { readonly x: number; readonly y: number },
  b: { readonly x: number; readonly y: number },
  nx: number,
  ny: number,
  grad: GradientField,
  w: number,
  h: number,
  startDist: number,
  minExt: number,
  maxExtLimit: number,
  extShare: number,
  margin: number,
  minCos: number,
  directed: boolean,
  peakMin: number,
  hitFrac: number,
  stepAt: (x: number, y: number) => number,
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  const tx = dx / len;
  const ty = dy / len;
  const maxExt = Math.min(maxExtLimit, Math.max(minExt, len * extShare));
  let count = 0;
  for (const end of [0, 1] as const) {
    const origin = end === 0 ? a : b;
    const dirX = end === 0 ? -tx : tx;
    const dirY = end === 0 ? -ty : ty;
    let extSeen = 0;
    let extHits = 0;
    for (let stepIdx = 0; stepIdx < 5; stepIdx += 1) {
      const dist = startDist + ((maxExt - startDist) * stepIdx) / 4;
      const ex = origin.x + dirX * dist;
      const ey = origin.y + dirY * dist;
      if (ex < margin || ex >= w - margin || ey < margin || ey >= h - margin) continue;
      extSeen += 1;
      if (peakAlignedGradient(grad, w, h, ex, ey, nx, ny, minCos, directed) >= peakMin && stepAt(ex, ey) >= 0.05) {
        extHits += 1;
      }
    }
    if (extSeen >= 3 && extHits / extSeen >= hitFrac) count += 1;
  }
  return count;
}

/** Builds pairs of opposite candidate lines within 42 degrees and separated by at least `minSep` across the image center. */
export function buildOppositeLinePairs<T extends OrientedLine>(
  lines: readonly T[],
  w: number,
  h: number,
  minSep: number,
): OppositeLinePair<T>[] {
  const pairs: OppositeLinePair<T>[] = [];
  const hx = w * 0.5;
  const hy = h * 0.5;
  for (let i = 0; i < lines.length; i += 1) {
    const a = lines[i]!;
    for (let j = i + 1; j < lines.length; j += 1) {
      const b = lines[j]!;
      const dot = a.nx * b.nx + a.ny * b.ny;
      if (Math.abs(dot) < COS_42) continue;
      const s = dot >= 0 ? 1 : -1;
      if (Math.abs((a.nx * hx + a.ny * hy - a.d) - s * (b.nx * hx + b.ny * hy - b.d)) < minSep) continue;
      const mx = a.nx + s * b.nx;
      const my = a.ny + s * b.ny;
      const ml = Math.hypot(mx, my) || 1;
      pairs.push({ a, b, nx: mx / ml, ny: my / ml });
    }
  }
  return pairs;
}

/** Intersects two opposite-line pairs into a bounded, clockwise-ordered renderable quad, or null. */
export function quadFromPairs(
  p1: OppositeLinePair<OrientedLine>,
  p2: OppositeLinePair<OrientedLine>,
  w: number,
  h: number,
  overhang: number,
  intersect: (a: OrientedLine, b: OrientedLine) => { readonly x: number; readonly y: number } | null,
  order: (pts: QuadCorners) => QuadCorners,
): QuadCorners | null {
  const c0 = intersect(p1.a, p2.a);
  const c1 = intersect(p1.a, p2.b);
  const c2 = intersect(p1.b, p2.b);
  const c3 = intersect(p1.b, p2.a);
  if (!c0 || !c1 || !c2 || !c3) return null;
  const rawPts: QuadCorners = [c0, c1, c2, c3];
  const ox = w * overhang;
  const oy = h * overhang;
  if (rawPts.some((pt) => pt.x < -ox || pt.x > w + ox || pt.y < -oy || pt.y > h + oy)) return null;
  const quad = order(rawPts);
  return isRenderableQuad(quad) ? quad : null;
}

function fitDirected(m: readonly [number, number, number, number, number, number], rx: number, ry: number): OrientedLine | null {
  const sw = m[0];
  if (sw <= 1e-6) return null;
  const mx = m[1] / sw;
  const my = m[2] / sw;
  const th = 0.5 * Math.atan2(2 * (m[5] - sw * mx * my), (m[3] - sw * mx * mx) - (m[4] - sw * my * my)) + Math.PI * 0.5;
  let nx = Math.cos(th);
  let ny = Math.sin(th);
  if (nx * rx + ny * ry < 0) {
    nx = -nx;
    ny = -ny;
  }
  return { nx, ny, d: nx * mx + ny * my };
}

function extractDirectedStraightLines(grad: ClosedQuadGradients, w: number, h: number): LineCluster[] {
  const { mag, nms, nx: nxF, ny: nyF } = grad;
  const minDim = Math.min(w, h);
  const minChainSpan = Math.max(16, minDim * 0.055);
  const seeds: number[] = [];
  for (let y = 2; y < h - 2; y += 1) {
    for (let x = 2, i = y * w + 2; x < w - 2; x += 1, i += 1) {
      if (nms[i]! >= 0.04) seeds.push(i);
    }
  }
  seeds.sort((a, b) => nms[b]! - nms[a]!);

  const visited = new Uint8Array(w * h);
  const raw: LineCluster[] = [];
  const pts: number[] = [];
  const add = (m: [number, number, number, number, number, number], x: number, y: number, wt: number) => {
    m[0] += wt;
    m[1] += wt * x;
    m[2] += wt * y;
    m[3] += wt * x * x;
    m[4] += wt * y * y;
    m[5] += wt * x * y;
  };

  for (const seed of seeds) {
    if (visited[seed]) continue;
    const x0 = seed % w;
    const y0 = (seed - x0) / w;
    let nx = nxF[seed]!;
    let ny = nyF[seed]!;
    if (nx * nx + ny * ny < 0.25) continue;

    visited[seed] = 1;
    pts.length = 0;
    pts.push(x0, y0);
    const m: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
    add(m, x0, y0, Math.min(nms[seed]!, 0.25));

    for (const dir of [1, -1] as const) {
      let cx = x0, cy = y0, sinceFit = 0;
      for (let g = 0; g < Math.max(w, h); g += 1) {
        const tx = -ny * dir, ty = nx * dir;
        const mx = m[1] / m[0], my = m[2] / m[0];
        let bi = -1, bx = 0, by = 0, bm = -1;
        for (let step = 1; step <= 2; step += 1) {
          for (let lat = -1; lat <= 1; lat += 1) {
            const qx = Math.round(cx + tx * step + nx * lat);
            const qy = Math.round(cy + ty * step + ny * lat);
            if (qx < 2 || qx >= w - 2 || qy < 2 || qy >= h - 2) continue;
            const qi = qy * w + qx;
            const mv = nms[qi]!;
            // Directed polarity prevents a paper edge chain from jumping onto an opposite-polarity shadow or inner rim.
            if (visited[qi] || mv < 0.022 || nxF[qi]! * nx + nyF[qi]! * ny < 0.9397) continue;
            const perp = Math.abs(nx * (qx - mx) + ny * (qy - my));
            if (perp > 1.75) continue;
            const metric = mv / (step * (1 + 0.55 * perp));
            if (metric > bm) {
              bm = metric;
              bi = qi;
              bx = qx;
              by = qy;
            }
          }
          if (bi >= 0 && step === 1) break;
        }
        if (bi < 0) break;
        visited[bi] = 1;
        cx = bx;
        cy = by;
        pts.push(bx, by);
        add(m, bx, by, Math.min(mag[bi]!, 0.25));
        if (++sinceFit >= 8) {
          sinceFit = 0;
          const r = fitDirected(m, nx, ny);
          if (r) {
            nx = r.nx;
            ny = r.ny;
          }
        }
      }
    }

    const count = pts.length >> 1;
    if (count < 13) continue;
    const f = fitDirected(m, nx, ny);
    if (!f) continue;

    let inl = 0, minT = Infinity, maxT = -Infinity;
    for (let k = 0; k < pts.length; k += 2) {
      const px = pts[k]!, py = pts[k + 1]!;
      if (Math.abs(f.nx * px + f.ny * py - f.d) <= 1.5) inl += 1;
      const t = -f.ny * px + f.nx * py;
      if (t < minT) minT = t;
      if (t > maxT) maxT = t;
    }
    const span = maxT - minT;
    if (span >= minChainSpan && inl / count >= 0.84) raw.push({ ...f, minT, maxT, span, m });
  }

  raw.sort((a, b) => b.span - a.span);
  const clusters: LineCluster[] = [];
  const ptAt = (l: LineCluster, t: number) => [l.nx * l.d - l.ny * t, l.ny * l.d + l.nx * t] as const;
  const distTo = (l: LineCluster, p: readonly [number, number]) => Math.abs(l.nx * p[0] + l.ny * p[1] - l.d);
  const projT = (l: OrientedLine, x: number, y: number) => -l.ny * x + l.nx * y;

  for (const seg of raw) {
    const p0 = ptAt(seg, seg.minT), p1 = ptAt(seg, seg.maxT);
    let merged = false;
    for (const cl of clusters) {
      const c0 = ptAt(cl, cl.minT), c1 = ptAt(cl, cl.maxT);
      if (cl.nx * seg.nx + cl.ny * seg.ny < 0.9954 || distTo(cl, p0) > 2.4 || distTo(cl, p1) > 2.4
        || distTo(seg, c0) > 4.5 || distTo(seg, c1) > 4.5) continue;
      for (let k = 0; k < 6; k += 1) cl.m[k]! += seg.m[k]!;
      const r = fitDirected(cl.m, cl.nx, cl.ny);
      if (r) {
        cl.nx = r.nx;
        cl.ny = r.ny;
        cl.d = r.d;
      }
      // Re-project both old cluster bounds and merged segment onto the updated tangent so bounds and span never drift.
      const ct0 = projT(cl, c0[0], c0[1]), ct1 = projT(cl, c1[0], c1[1]);
      const cLo = Math.min(ct0, ct1), cHi = Math.max(ct0, ct1);
      const t0 = projT(cl, p0[0], p0[1]), t1 = projT(cl, p1[0], p1[1]);
      const a = Math.min(t0, t1), b = Math.max(t0, t1);
      cl.minT = Math.min(cLo, a);
      cl.maxT = Math.max(cHi, b);
      cl.span = Math.min(cl.maxT - cl.minT, cl.span + Math.max(0, b - a - Math.max(0, Math.min(b, cHi) - Math.max(a, cLo))));
      merged = true;
      break;
    }
    if (!merged) clusters.push(seg);
  }

  const minLineSpan = Math.max(26, minDim * 0.1);
  clusters.sort((a, b) => b.span - a.span);
  const selected: LineCluster[] = [];
  const buckets = new Int32Array(12);
  const hx = w * 0.5, hy = h * 0.5;
  const centerOff = (l: OrientedLine) => l.nx * hx + l.ny * hy - l.d;
  for (const cl of clusters) {
    if (selected.length >= 40 || cl.span < minLineSpan) break;
    const b = Math.min(11, Math.floor((((Math.atan2(cl.ny, cl.nx) + Math.PI * 2) % (Math.PI * 2)) * 6) / Math.PI));
    if (buckets[b]! >= 9) continue;
    const clOff = centerOff(cl);
    if (selected.some((ex) => ex.nx * cl.nx + ex.ny * cl.ny >= 0.9969 && Math.abs(centerOff(ex) - clOff) < 3.5)) continue;
    buckets[b]! += 1;
    selected.push(cl);
  }
  return selected;
}

/**
 * Searches for four real long straight lines closing into one convex quadrilateral, scored by inside-vs-outside
 * difference along all four full edges on the unclosed lightly smoothed `log(RGB)` channels.
 */
export function findClosedLineQuad(
  smoothLogR: Float32Array,
  smoothLogG: Float32Array,
  smoothLogB: Float32Array,
  smGrad: ClosedQuadGradients,
  w: number,
  h: number,
  sample: (field: Float32Array, w: number, h: number, x: number, y: number) => number,
  order: (pts: QuadCorners) => QuadCorners,
  intersect: (a: OrientedLine, b: OrientedLine) => { readonly x: number; readonly y: number } | null,
): ClosedQuadMatch | null {
  const lines = extractDirectedStraightLines(smGrad, w, h);
  if (lines.length < 4) return null;

  const rgb = (x: number, y: number): readonly [number, number, number] => [
    sample(smoothLogR, w, h, x, y),
    sample(smoothLogG, w, h, x, y),
    sample(smoothLogB, w, h, x, y),
  ];
  const rgbDist = (a: readonly [number, number, number], b: readonly [number, number, number]) =>
    Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  const pairs = buildOppositeLinePairs(lines, w, h, Math.min(w, h) * 0.12);
  if (pairs.length > 160) {
    const pairWeight = (p: OppositeLinePair<LineCluster>) =>
      (p.a.span + p.b.span) * (p.a.nx * p.b.nx + p.a.ny * p.b.ny < 0 ? 1.15 : 1);
    pairs.sort((a, b) => pairWeight(b) - pairWeight(a));
    pairs.length = 160;
  }
  let bestScore = 0;
  let bestQuad: QuadCorners | null = null;
  const imgArea = w * h;
  const minSideLen = Math.min(w, h) * 0.14;

  // Returns `[inC, outC, farC, lumaStep, colorStep, farStep, posDiff, anyContrast]` as a tuple to keep worker size small.
  const sampleEdgeContrast = (px: number, py: number, nx: number, ny: number) => {
    const inC = rgb(px + nx * 2.4, py + ny * 2.4);
    const outC = rgb(px - nx * 3.5, py - ny * 3.5);
    const farC = rgb(px - nx * 7.5, py - ny * 7.5);
    const dR = inC[0] - outC[0], dG = inC[1] - outC[1], dB = inC[2] - outC[2];
    const lumaStep = dR * RED + dG * GREEN + dB * BLUE;
    const colorStep = Math.hypot(dR, dG, dB);
    const chromaStep = Math.hypot((inC[0] - inC[1]) - (outC[0] - outC[1]), (inC[1] - inC[2]) - (outC[1] - outC[2]));
    const farStep = rgbDist(inC, farC);
    // Keep contact-shadow contrast (colorStep >= 0.11) for pages on similar-colored textured grounds;
    // printed table borders on flat paper are rejected below by the 2+ sides uniform matching-paper-outside check.
    const posDiff = (lumaStep >= 0.038 || (lumaStep >= -0.025 && chromaStep >= 0.052)) && (farStep >= 0.048 || colorStep >= 0.11);
    const anyContrast = colorStep >= 0.095 && farStep >= 0.08;
    return [inC, outC, farC, lumaStep, colorStep, farStep, posDiff, anyContrast] as const;
  };

  for (let i = 0; i < pairs.length; i += 1) {
    const p1 = pairs[i]!;
    for (let j = i + 1; j < pairs.length; j += 1) {
      const p2 = pairs[j]!;
      if (p1.a === p2.a || p1.a === p2.b || p1.b === p2.a || p1.b === p2.b) continue;
      if (Math.abs(p1.nx * p2.nx + p1.ny * p2.ny) > COS_42) continue;

      const quad = quadFromPairs(p1, p2, w, h, 0.02, intersect, order);
      if (!quad) continue;
      const area = Math.abs(quadSignedArea(quad));
      if (area < imgArea * 0.06 || area > imgArea * 0.94) continue;

      let geomOk = true;
      let sMin = Infinity;
      let sMax = 0;
      const cands = [p1.a, p1.b, p2.a, p2.b];
      const sideErr = (cl: LineCluster, a: { readonly x: number; readonly y: number }, b: { readonly x: number; readonly y: number }) =>
        Math.abs(cl.nx * a.x + cl.ny * a.y - cl.d) + Math.abs(cl.nx * b.x + cl.ny * b.y - cl.d);
      for (let s = 0; s < 4; s += 1) {
        const prev = quad[(s + 3) % 4]!, cur = quad[s]!, next = quad[(s + 1) % 4]!;
        const ux = prev.x - cur.x, uy = prev.y - cur.y, vx = next.x - cur.x, vy = next.y - cur.y;
        const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
        if (lu < minSideLen || lv < minSideLen || Math.abs((ux * vx + uy * vy) / (lu * lv)) > 0.766) {
          geomOk = false;
          break;
        }
        if (lv < sMin) sMin = lv;
        if (lv > sMax) sMax = lv;
        const bestCl = cands.reduce((best, cl) => (sideErr(cl, cur, next) < sideErr(best, cur, next) ? cl : best));
        const ta = -bestCl.ny * cur.x + bestCl.nx * cur.y;
        const tb = -bestCl.ny * next.x + bestCl.nx * next.y;
        const lo = Math.min(ta, tb), hi = Math.max(ta, tb);
        if (Math.max(0, Math.min(hi, bestCl.maxT) - Math.max(lo, bestCl.minT)) < (hi - lo) * 0.36) {
          geomOk = false;
          break;
        }
      }
      if (!geomOk || sMax / Math.max(1, sMin) > 4.5) continue;

      const qcx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
      const qcy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;
      const sideNormals: [number, number][] = [];

      // Cheap 8-sample coarse pass rejects non-pages before full 36-sample scoring.
      let coarseOk = true;
      for (let s = 0; s < 4; s += 1) {
        const a = quad[s]!, b = quad[(s + 1) % 4]!;
        const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
        let nx = -dy / len, ny = dx / len;
        if (nx * (qcx - (a.x + b.x) * 0.5) + ny * (qcy - (a.y + b.y) * 0.5) < 0) {
          nx = -nx;
          ny = -ny;
        }
        sideNormals.push([nx, ny]);

        let cSeen = 0, cEdge = 0, cSame = 0, cPos = 0, cAny = 0;
        for (let k = 0; k < 8; k += 1) {
          const t = 0.08 + (0.84 * k) / 7;
          const px = a.x + dx * t, py = a.y + dy * t;
          if (px < 4 || px >= w - 4 || py < 4 || py >= h - 4) continue;
          cSeen += 1;
          if (peakAlignedGradient(smGrad, w, h, px, py, nx, ny, 0.8988, false) >= 0.03) cEdge += 1;
          const [, , , , colorStep, farStep, posDiff, anyContrast] = sampleEdgeContrast(px, py, nx, ny);
          if (colorStep < 0.055 && farStep < 0.055) cSame += 1;
          if (posDiff) cPos += 1;
          if (anyContrast) cAny += 1;
        }
        if (cSeen < 4 || cEdge / cSeen < 0.48 || cSame / cSeen > 0.45
          || (cPos / cSeen < 0.36 && cAny / cSeen < 0.6)) {
          coarseOk = false;
          break;
        }
      }
      if (!coarseOk) continue;

      // Reject interior grid/plaid/checkerboard cells early as soon as 4 side ends continue past corners.
      let continuingEnds = 0;
      for (let s = 0; s < 4 && continuingEnds < 4; s += 1) {
        const a = quad[s]!, b = quad[(s + 1) % 4]!;
        const [nx, ny] = sideNormals[s]!;
        continuingEnds += countContinuingEnds(
          a, b, nx, ny, smGrad, w, h, 6, 16, 30, 0.25, 5, 0.8988, true, 0.048, 0.6,
          (ex, ey) => {
            const eIn = rgb(ex + nx * 3.5, ey + ny * 3.5);
            const eOut = rgb(ex - nx * 3.5, ey - ny * 3.5);
            return (eIn[0] - eOut[0]) * RED + (eIn[1] - eOut[1]) * GREEN + (eIn[2] - eOut[2]) * BLUE;
          },
        );
      }
      if (continuingEnds >= 4) continue;

      const sideScores: number[] = [];
      let sidesOk = true, sumInUniform = 0, sumMeanLuma = 0, positiveSides = 0, paperOutSides = 0;

      for (let s = 0; s < 4; s += 1) {
        const a = quad[s]!, b = quad[(s + 1) % 4]!;
        const dx = b.x - a.x, dy = b.y - a.y;
        const [nx, ny] = sideNormals[s]!;

        const nSamples = 36;
        let seen = 0, edgeHits = 0, curGap = 0, maxGap = 0, posDiffHits = 0, anyContrastHits = 0;
        let sameHits = 0, farPaperHits = 0, farSmooth = 0, wideSeen = 0, widePaperHits = 0, wideSmooth = 0;
        let sharpHits = 0, sharpChecked = 0, lumaSum = 0, colorSum = 0, startHits = 0, endHits = 0;
        let inSmooth = 0, outSmooth = 0, smoothTot = 0;
        let pIn: readonly [number, number, number] | null = null;
        let pOut: readonly [number, number, number] | null = null;
        let pFar: readonly [number, number, number] | null = null;
        let pWide: readonly [number, number, number] | null = null;

        for (let k = 0; k < nSamples; k += 1) {
          const t = 0.05 + (0.9 * k) / (nSamples - 1);
          const px = a.x + dx * t, py = a.y + dy * t;
          if (px < 4 || px >= w - 4 || py < 4 || py >= h - 4) continue;
          seen += 1;

          if (peakAlignedGradient(smGrad, w, h, px, py, nx, ny, 0.8988, false) >= 0.03) {
            edgeHits += 1;
            curGap = 0;
            if (k < 6) startHits += 1;
            if (k >= nSamples - 6) endHits += 1;
          } else if (++curGap > maxGap) {
            maxGap = curGap;
          }

          // Sample 2.4px inside (fits narrow ~5px white photo rims at 512px) vs 3.5px and 7.5px outside.
          const [inC, outC, farC, lumaStep, colorStep, farStep, posDiff, anyContrast] = sampleEdgeContrast(px, py, nx, ny);

          lumaSum += lumaStep;
          colorSum += Math.max(colorStep, farStep * 0.85);
          if (colorStep < 0.055 && farStep < 0.055) sameHits += 1;
          if (farStep < 0.055) farPaperHits += 1;
          if (posDiff) posDiffHits += 1;
          if (anyContrast) anyContrastHits += 1;

          // Check 14px outside for uniform matching paper so 2-12px printed table borders on flat paper are rejected
          // without breaking contact-shadow page edges on textured grounds or a single edge against a white wall.
          const wx = px - nx * 14, wy = py - ny * 14;
          if (wx >= 1 && wx < w - 1 && wy >= 1 && wy < h - 1) {
            wideSeen += 1;
            const wC = rgb(wx, wy);
            if (rgbDist(inC, wC) < 0.055) widePaperHits += 1;
            if (pWide && rgbDist(wC, pWide) < 0.075) wideSmooth += 1;
            pWide = wC;
          } else {
            pWide = null;
          }

          if (colorStep > 0.06) {
            sharpChecked += 1;
            if (rgbDist(rgb(px + nx * 1.5, py + ny * 1.5), rgb(px - nx * 1.5, py - ny * 1.5)) >= colorStep * 0.45) sharpHits += 1;
          }
          if (pIn && pOut && pFar) {
            smoothTot += 1;
            if (rgbDist(inC, pIn) < 0.075) inSmooth += 1;
            if (rgbDist(outC, pOut) < 0.075) outSmooth += 1;
            if (rgbDist(farC, pFar) < 0.075) farSmooth += 1;
          }
          pIn = inC;
          pOut = outC;
          pFar = farC;
        }

        if (seen < 12) {
          sidesOk = false;
          break;
        }
        const supportFrac = edgeHits / seen;
        const posDiffFrac = posDiffHits / seen;
        const anyContrastFrac = anyContrastHits / seen;
        const sameFrac = sameHits / seen;
        const farPaperFrac = farPaperHits / seen;
        const farUniformFrac = smoothTot > 0 ? farSmooth / smoothTot : 0;
        const widePaperFrac = wideSeen >= 8 ? widePaperHits / wideSeen : 0;
        const wideUniformFrac = wideSeen >= 8 ? wideSmooth / (wideSeen - 1) : 0;
        const sharpFrac = sharpChecked >= 6 ? sharpHits / sharpChecked : 0;
        const meanLuma = lumaSum / seen;
        const inUniformFrac = smoothTot > 0 ? inSmooth / smoothTot : 0;
        const outUniformFrac = smoothTot > 0 ? outSmooth / smoothTot : 0;

        // Allow 1 side against a smooth matching-white wall (e.g. a print leaning in front of a white wall), while
        // rejecting printed table/form boxes whose exterior matches the interior paper on 2+ sides.
        if ((farPaperFrac >= 0.55 && farUniformFrac >= 0.75)
          || (widePaperFrac >= 0.65 && wideUniformFrac >= 0.75)) {
          paperOutSides += 1;
        }
        if (supportFrac < 0.65 || maxGap / seen > 0.28 || sameFrac > 0.3
          || paperOutSides >= 2
          || sharpFrac < 0.48 || startHits < 1 || endHits < 1
          || (meanLuma < -0.03 && outUniformFrac > 0.65)
          || (posDiffFrac < 0.56 && !(anyContrastFrac >= 0.8 && meanLuma >= -0.03 && inUniformFrac >= 0.65))) {
          sidesOk = false;
          break;
        }
        if (meanLuma > 0.02) positiveSides += 1;
        sumInUniform += inUniformFrac;
        sumMeanLuma += meanLuma;

        sideScores.push(
          supportFrac
          * (0.4 + 0.6 * Math.max(posDiffFrac, anyContrastFrac * 0.82))
          * Math.min(1.25, 0.5 + (colorSum / seen) * 0.95)
          * (0.55 + 0.45 * sharpFrac)
          * Math.max(0.1, 1 - sameFrac),
        );
      }

      if (!sidesOk || positiveSides < 3 || sumMeanLuma < 0.1) continue;
      const minSide = Math.min(...sideScores);
      const meanInUniform = sumInUniform * 0.25;
      if (minSide < 0.34 || meanInUniform < 0.55) continue;
      const meanSide = (sideScores[0]! + sideScores[1]! + sideScores[2]! + sideScores[3]!) * 0.25;
      const score = (meanSide * 0.6 + minSide * 0.4)
        * (0.8 + 0.2 * Math.sqrt(Math.min(1, area / imgArea)))
        * Math.max(0.35, 1 - continuingEnds * 0.14)
        * (0.85 + 0.2 * meanInUniform);
      if (score >= 0.46 && score > bestScore) {
        bestScore = score;
        bestQuad = quad;
      }
    }
  }

  return bestQuad ? { quad: bestQuad, score: bestScore } : null;
}
