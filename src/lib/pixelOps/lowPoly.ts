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

export interface LowPolyImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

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

function mulberry32(seed: number): () => number {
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

/**
 * Bowyer–Watson Delaunay triangulation of a point set. Returns triangles as
 * triples of indices into `points` (super-triangle vertices removed).
 */
export function delaunay(points: Point[]): Triangle[] {
  const n = points.length;
  if (n < 3) return [];

  // Super-triangle large enough to contain every point.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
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

  let triangles: Triangle[] = [[s0, s1, s2]];

  for (let ip = 0; ip < n; ip += 1) {
    const p = pts[ip];
    const bad: Triangle[] = [];
    for (const t of triangles) {
      if (inCircumcircle(p, pts[t[0]], pts[t[1]], pts[t[2]])) bad.push(t);
    }

    // Boundary of the cavity = edges that belong to exactly one bad triangle.
    const edgeCount = new Map<string, number>();
    const edgeKey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
    for (const t of bad) {
      const e = [
        [t[0], t[1]],
        [t[1], t[2]],
        [t[2], t[0]],
      ];
      for (const [a, b] of e) {
        const k = edgeKey(a, b);
        edgeCount.set(k, (edgeCount.get(k) ?? 0) + 1);
      }
    }

    const badSet = new Set(bad);
    triangles = triangles.filter((t) => !badSet.has(t));

    for (const t of bad) {
      const e: Array<[number, number]> = [
        [t[0], t[1]],
        [t[1], t[2]],
        [t[2], t[0]],
      ];
      for (const [a, b] of e) {
        if (edgeCount.get(edgeKey(a, b)) === 1) {
          triangles.push([a, b, ip]);
        }
      }
    }
  }

  // Drop any triangle touching a super-triangle vertex.
  return triangles.filter((t) => t[0] < n && t[1] < n && t[2] < n);
}

/** Build the seed points: a jittered grid + image corners + edge-weighted points. */
function buildPoints(img: LowPolyImage, cellSize: number, jitter: number, edgePoints: number, seed: number): Point[] {
  const { width, height, data } = img;
  const rand = mulberry32(seed);
  const pts: Point[] = [];
  const clampX = (x: number) => Math.max(0, Math.min(width - 1, x));
  const clampY = (y: number) => Math.max(0, Math.min(height - 1, y));

  // Image corners + border anchors so the hull covers the whole frame.
  pts.push({ x: 0, y: 0 }, { x: width - 1, y: 0 }, { x: 0, y: height - 1 }, { x: width - 1, y: height - 1 });
  for (let x = cellSize; x < width - 1; x += cellSize) {
    pts.push({ x, y: 0 }, { x, y: height - 1 });
  }
  for (let y = cellSize; y < height - 1; y += cellSize) {
    pts.push({ x: 0, y }, { x: width - 1, y });
  }

  const luma = (x: number, y: number): number => {
    const i = (clampY(y) * width + clampX(x)) * 4;
    return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  };

  for (let gy = 0; gy < height; gy += cellSize) {
    for (let gx = 0; gx < width; gx += cellSize) {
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

/** Average colour over a triangle, sampled at its centroid (fast + stable). */
function triangleColor(data: Uint8ClampedArray, width: number, height: number, a: Point, b: Point, c: Point): [number, number, number] {
  const cx = Math.max(0, Math.min(width - 1, Math.round((a.x + b.x + c.x) / 3)));
  const cy = Math.max(0, Math.min(height - 1, Math.round((a.y + b.y + c.y) / 3)));
  const i = (cy * width + cx) * 4;
  return [data[i], data[i + 1], data[i + 2]];
}

/** Rasterise a filled triangle into `out` (RGB only; alpha untouched). */
function fillTriangle(out: LowPolyImage, a: Point, b: Point, c: Point, r: number, g: number, bl: number): void {
  const { width, height, data } = out;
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
      if (w0 >= -1e-6 && w1 >= -1e-6 && w2 >= -1e-6) {
        const idx = (y * width + x) * 4;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = bl;
      }
    }
  }
}

/**
 * Render an image as low-poly faceted art. Returns a new image; the input is not
 * mutated. Alpha is preserved.
 */
export function lowPoly(img: LowPolyImage, options: LowPolyOptions = {}): LowPolyImage {
  const { width, height, data } = img;
  const out: LowPolyImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  const cellSize = Math.max(6, Math.floor(options.cellSize ?? 48));
  const jitter = Math.max(0, Math.min(0.9, options.jitter ?? 0.5));
  const edgePoints = Math.max(0, Math.floor(options.edgePoints ?? 1));
  const seed = options.seed ?? 1;

  const points = buildPoints(img, cellSize, jitter, edgePoints, seed);
  const tris = delaunay(points);

  for (const t of tris) {
    const a = points[t[0]];
    const b = points[t[1]];
    const c = points[t[2]];
    const [r, g, bl] = triangleColor(data, width, height, a, b, c);
    fillTriangle(out, a, b, c, r, g, bl);
  }

  return out;
}
