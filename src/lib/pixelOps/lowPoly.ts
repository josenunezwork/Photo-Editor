/**
 * Low-poly art via Delaunay triangulation.
 *
 * The trendy "low poly" look: scatter points over the image (a jittered grid
 * plus extra points along strong edges), build their **Delaunay triangulation**
 * with the Bowyer–Watson incremental algorithm, then flat-fill each triangle
 * with the colour at its centroid. Delaunay maximises the minimum angle, so the
 * facets are well-shaped and the result reads as faceted geometric art.
 *
 * Everything is pure and deterministic (a seeded PRNG drives the jitter), so the
 * triangulation and the render are fully unit-testable without a GPU.
 */

import type { RgbaImage } from './rgbaImage';

/**
 * Long-edge working cap (px) for point generation and Delaunay triangulation.
 * Images at or below this size run unscaled (bit-identical); larger images build
 * the triangle mesh on a bounded grid and scale vertices back to full output
 * resolution before rasterising so edges stay razor-sharp at 24 MP+.
 */
export const LOW_POLY_WORKING_EDGE = 1600;

export interface LowPolyOptions {
  /** Grid cell size in px (smaller = more triangles). Default 48. */
  cellSize?: number;
  /** Jitter as a fraction of the cell size. Default 0.5. */
  jitter?: number;
  /** Extra edge-following points per ~cell (0 disables). Default 1. */
  edgePoints?: number;
  /** PRNG seed. Default 1. */
  seed?: number;
}

export interface Point {
  x: number;
  y: number;
}

export type Triangle = [number, number, number]; // indices into the points array

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** True if point p is strictly inside the circumcircle of triangle (a,b,c). */
function inCircumcircle(p: Point, a: Point, b: Point, c: Point): boolean {
  const ax = a.x - p.x;
  const ay = a.y - p.y;
  const bx = b.x - p.x;
  const by = b.y - p.y;
  const cx = c.x - p.x;
  const cy = c.y - p.y;
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  // Determinant; sign depends on triangle orientation, so compare against the
  // signed area to make the test orientation-independent.
  const det = ax * (by * c2 - b2 * cy) - ay * (bx * c2 - b2 * cx) + a2 * (bx * cy - by * cx);
  const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return area > 0 ? det > 0 : det < 0;
}

interface ActiveTriangle {
  a: number;
  b: number;
  c: number;
  cx: number;
  cy: number;
  r2: number;
  rightX: number;
  degenerate: boolean;
}

function makeActiveTriangle(pts: Point[], a: number, b: number, c: number): ActiveTriangle {
  const pa = pts[a];
  const pb = pts[b];
  const pc = pts[c];
  const ax = pa.x;
  const ay = pa.y;
  const bx = pb.x - ax;
  const by = pb.y - ay;
  const cx = pc.x - ax;
  const cy = pc.y - ay;
  const d = 2 * (bx * cy - by * cx);
  if (Math.abs(d) < 1e-12) {
    return { a, b, c, cx: 0, cy: 0, r2: 0, rightX: Infinity, degenerate: true };
  }
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  const ux = (cy * b2 - by * c2) / d;
  const uy = (bx * c2 - cx * b2) / d;
  const r2 = ux * ux + uy * uy;
  const r = Math.sqrt(r2);
  const centerX = ax + ux;
  const centerY = ay + uy;
  return {
    a,
    b,
    c,
    cx: centerX,
    cy: centerY,
    r2,
    // Small relative margin keeps cocircular boundary tests conservative before retiring.
    rightX: centerX + r * (1 + 1e-7) + 1e-9,
    degenerate: false,
  };
}

/**
 * Bowyer–Watson Delaunay triangulation of a point set, sweeping points in
 * ascending x order so triangles whose circumcircles lie strictly behind the
 * sweep line retire immediately instead of being re-tested against every later point.
 */
export function delaunay(points: Point[]): Triangle[] {
  const n = points.length;
  if (n < 3) return [];

  // Super-triangle large enough to contain every point.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i += 1) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const dx = maxX - minX || 1;
  const dy = maxY - minY || 1;
  const dmax = Math.max(dx, dy) * 20;
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  // Working point list includes the three super-triangle vertices at the end.
  const pts = points.slice();
  const s0 = pts.push({ x: midX - dmax, y: midY - dmax }) - 1;
  const s1 = pts.push({ x: midX, y: midY + dmax }) - 1;
  const s2 = pts.push({ x: midX + dmax, y: midY - dmax }) - 1;

  const order = Array.from({ length: n }, (_, i) => i);
  order.sort((i, j) => pts[i].x - pts[j].x || pts[i].y - pts[j].y || i - j);

  const active: ActiveTriangle[] = [makeActiveTriangle(pts, s0, s1, s2)];
  const completed: Triangle[] = [];
  const edgeA: number[] = [];
  const edgeB: number[] = [];

  for (let step = 0; step < n; step += 1) {
    const ip = order[step];
    const p = pts[ip];
    const px = p.x;
    const py = p.y;
    edgeA.length = 0;
    edgeB.length = 0;

    let i = 0;
    while (i < active.length) {
      const t = active[i];
      if (!t.degenerate && t.rightX < px) {
        if (t.a < n && t.b < n && t.c < n) {
          completed.push([t.a, t.b, t.c]);
        }
        const last = active.pop()!;
        if (i < active.length) active[i] = last;
        continue;
      }

      let inside: boolean;
      if (t.degenerate) {
        inside = inCircumcircle(p, pts[t.a], pts[t.b], pts[t.c]);
      } else {
        const ddx = px - t.cx;
        const ddy = py - t.cy;
        const dist2 = ddx * ddx + ddy * ddy;
        const tol = t.r2 * 1e-9 + 1e-12;
        if (dist2 < t.r2 - tol) {
          inside = true;
        } else if (dist2 > t.r2 + tol) {
          inside = false;
        } else {
          inside = inCircumcircle(p, pts[t.a], pts[t.b], pts[t.c]);
        }
      }

      if (inside) {
        edgeA.push(t.a, t.b, t.c);
        edgeB.push(t.b, t.c, t.a);
        const last = active.pop()!;
        if (i < active.length) active[i] = last;
        continue;
      }
      i += 1;
    }

    // Boundary of the cavity = undirected edges appearing exactly once among removed triangles.
    const edgeCount = edgeA.length;
    for (let e = 0; e < edgeCount; e += 1) {
      const a = edgeA[e];
      if (a < 0) continue;
      const b = edgeB[e];
      let shared = false;
      for (let f = e + 1; f < edgeCount; f += 1) {
        const fa = edgeA[f];
        if (fa < 0) continue;
        const fb = edgeB[f];
        if ((a === fa && b === fb) || (a === fb && b === fa)) {
          edgeA[f] = -1;
          shared = true;
        }
      }
      if (!shared) {
        active.push(makeActiveTriangle(pts, a, b, ip));
      }
    }
  }

  for (let i = 0; i < active.length; i += 1) {
    const t = active[i];
    if (t.a < n && t.b < n && t.c < n) {
      completed.push([t.a, t.b, t.c]);
    }
  }

  return completed;
}

/**
 * Build the seed points: a jittered grid + image corners + edge-weighted points.
 * When `(workW, workH)` is smaller than `(img.width, img.height)`, points are placed on the
 * working grid while sampling source luminance at the corresponding full-res coordinates.
 */
function buildPoints(
  img: RgbaImage,
  workW: number,
  workH: number,
  cellSize: number,
  jitter: number,
  edgePoints: number,
  seed: number,
): Point[] {
  const { width, height, data } = img;
  const scaled = workW !== width || workH !== height;
  const rand = mulberry32(seed);
  const pts: Point[] = [];
  const clampX = (x: number) => Math.max(0, Math.min(workW - 1, x));
  const clampY = (y: number) => Math.max(0, Math.min(workH - 1, y));

  // Image corners + border anchors in pixel-edge space, so the hull covers the
  // whole frame: the fill tests pixel centres (x + 0.5), and the centre of the
  // last column/row only lies inside a hull that reaches `workW` / `workH`.
  pts.push({ x: 0, y: 0 }, { x: workW, y: 0 }, { x: 0, y: workH }, { x: workW, y: workH });
  for (let x = cellSize; x < workW; x += cellSize) {
    pts.push({ x, y: 0 }, { x, y: workH });
  }
  for (let y = cellSize; y < workH; y += cellSize) {
    pts.push({ x: 0, y }, { x: workW, y });
  }

  const luma = scaled
    ? (x: number, y: number): number => {
        const sx = Math.min(width - 1, Math.floor((clampX(x) * width) / workW));
        const sy = Math.min(height - 1, Math.floor((clampY(y) * height) / workH));
        const i = (sy * width + sx) * 4;
        return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      }
    : (x: number, y: number): number => {
        const i = (clampY(y) * width + clampX(x)) * 4;
        return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      };

  for (let gy = 0; gy < workH; gy += cellSize) {
    for (let gx = 0; gx < workW; gx += cellSize) {
      const jx = (rand() - 0.5) * 2 * jitter * cellSize;
      const jy = (rand() - 0.5) * 2 * jitter * cellSize;
      pts.push({ x: clampX(gx + cellSize / 2 + jx), y: clampY(gy + cellSize / 2 + jy) });

      // Place extra points where the local gradient is strongest in this cell.
      for (let e = 0; e < edgePoints; e += 1) {
        let bestX = gx;
        let bestY = gy;
        let bestG = -1;
        const tries = 6;
        for (let s = 0; s < tries; s += 1) {
          const sx = clampX(gx + Math.floor(rand() * cellSize));
          const sy = clampY(gy + Math.floor(rand() * cellSize));
          const g = Math.abs(luma(sx + 1, sy) - luma(sx - 1, sy)) + Math.abs(luma(sx, sy + 1) - luma(sx, sy - 1));
          if (g > bestG) {
            bestG = g;
            bestX = sx;
            bestY = sy;
          }
        }
        pts.push({ x: bestX, y: bestY });
      }
    }
  }

  return pts;
}

/**
 * Visit every pixel whose centre (x + 0.5, y + 0.5) lies inside triangle (a,b,c),
 * passing its RGBA byte offset.
 */
function forEachCoveredPixel(width: number, height: number, a: Point, b: Point, c: Point, visit: (idx: number) => void): void {
  const minX = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
  const maxX = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
  const minY = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
  const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  if (area === 0) return;
  const inv = 1 / area;
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      const w0 = ((b.x - px) * (c.y - py) - (b.y - py) * (c.x - px)) * inv;
      const w1 = ((c.x - px) * (a.y - py) - (c.y - py) * (a.x - px)) * inv;
      const w2 = 1 - w0 - w1;
      if (w0 >= -1e-6 && w1 >= -1e-6 && w2 >= -1e-6) visit((y * width + x) * 4);
    }
  }
}

/**
 * Facet colour: the pixel at the triangle's centroid. A fully transparent
 * centroid holds hidden RGB that must not show, so fall back to the mean of the
 * visible pixels the triangle covers, then to the first visible vertex pixel.
 * Returns null when the triangle has nothing visible to sample.
 */
function triangleColor(data: Uint8ClampedArray, width: number, height: number, a: Point, b: Point, c: Point): [number, number, number] | null {
  const clampX = (x: number) => Math.max(0, Math.min(width - 1, Math.round(x)));
  const clampY = (y: number) => Math.max(0, Math.min(height - 1, Math.round(y)));
  const i = (clampY((a.y + b.y + c.y) / 3) * width + clampX((a.x + b.x + c.x) / 3)) * 4;
  if (data[i + 3] > 0) return [data[i], data[i + 1], data[i + 2]];

  let sr = 0;
  let sg = 0;
  let sb = 0;
  let n = 0;
  forEachCoveredPixel(width, height, a, b, c, (idx) => {
    if (data[idx + 3] === 0) return;
    sr += data[idx];
    sg += data[idx + 1];
    sb += data[idx + 2];
    n += 1;
  });
  if (n > 0) return [Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)];

  for (const v of [a, b, c]) {
    const j = (clampY(v.y) * width + clampX(v.x)) * 4;
    if (data[j + 3] > 0) return [data[j], data[j + 1], data[j + 2]];
  }
  return null;
}

/**
 * Rasterise a filled triangle into `out` (RGB only; alpha untouched). Fully
 * transparent pixels keep their RGB, so a hidden colour never changes.
 */
function fillTriangle(out: RgbaImage, a: Point, b: Point, c: Point, r: number, g: number, bl: number): void {
  const { width, height, data } = out;
  forEachCoveredPixel(width, height, a, b, c, (idx) => {
    if (data[idx + 3] === 0) return;
    data[idx] = r;
    data[idx + 1] = g;
    data[idx + 2] = bl;
  });
}

/**
 * Render an image as low-poly faceted art. Returns a new image; the input is not
 * mutated. Alpha is preserved.
 */
export function lowPoly(img: RgbaImage, options: LowPolyOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 1 || height < 1) return out;

  const cellSize = Math.max(6, Math.floor(options.cellSize ?? 48));
  const jitter = Math.max(0, Math.min(0.9, options.jitter ?? 0.5));
  const edgePoints = Math.max(0, Math.floor(options.edgePoints ?? 1));
  const seed = options.seed ?? 1;

  const longEdge = Math.max(width, height);
  const scaled = longEdge > LOW_POLY_WORKING_EDGE;
  const workW = scaled ? Math.max(2, Math.round((width * LOW_POLY_WORKING_EDGE) / longEdge)) : width;
  const workH = scaled ? Math.max(2, Math.round((height * LOW_POLY_WORKING_EDGE) / longEdge)) : height;

  const workPoints = buildPoints(img, workW, workH, cellSize, jitter, edgePoints, seed);
  const tris = delaunay(workPoints);
  const points = scaled
    ? workPoints.map((p) => ({
        x: p.x === workW ? width : (p.x * width) / workW,
        y: p.y === workH ? height : (p.y * height) / workH,
      }))
    : workPoints;

  for (const t of tris) {
    const a = points[t[0]];
    const b = points[t[1]];
    const c = points[t[2]];
    const colour = triangleColor(data, width, height, a, b, c);
    if (colour) fillTriangle(out, a, b, c, colour[0], colour[1], colour[2]);
  }

  return out;
}
