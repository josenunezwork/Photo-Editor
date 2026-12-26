/**
 * An Ask mark's outline as vector rings: marching squares at the half-weight level, simplified and smoothed, in
 * document units. The overlay strokes them with a non-scaling hairline, so the edge stays thin at every zoom where
 * the raster outline (capped canvas, CSS-scaled) turns into a soft band.
 */

/** One closed ring of a mark's outline. `d` starts at the vertex nearest the `from` point when one is given. */
export interface AskAreaContourPath {
  readonly d: string;
  /** The ring's perimeter in document units. */
  readonly length: number;
}

/** A ring's points (x, y pairs, document units) and its perimeter. */
export interface AskAreaContourRing {
  readonly points: Float64Array;
  readonly length: number;
}

export interface AskAreaContourOptions {
  /** The document the mask covers; defaults to the mask's own size (a display wash is smaller than its photo). */
  readonly docWidth?: number;
  readonly docHeight?: number;
  /** Each ring's path starts at its vertex nearest this document point (where a Point click landed). */
  readonly from?: { readonly x: number; readonly y: number } | null;
}

export const ASK_AREA_CONTOUR_MAX_EDGE = 768;
/** Rings enclosing less than this many grid cells are speckle, not outline. */
const MIN_RING_AREA_CELLS = 12;
const SIMPLIFY_CELLS = 0.6;
/** Sub-samples per grid cell on each axis when the mask is larger than the grid. */
const MAX_SUPERSAMPLE = 3;

interface CachedRings {
  readonly width: number;
  readonly height: number;
  readonly maxEdge: number;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly rings: readonly AskAreaContourRing[];
}

const ringCache = new WeakMap<Float32Array, CachedRings>();

/** The rings already traced for this mask at this size, or null when they still need tracing. */
export function cachedAskAreaContourRings(
  weights: Float32Array,
  width: number,
  height: number,
  maxEdge = ASK_AREA_CONTOUR_MAX_EDGE,
  docWidth = width,
  docHeight = height,
): readonly AskAreaContourRing[] | null {
  const cached = ringCache.get(weights);
  return cached && cached.width === width && cached.height === height && cached.maxEdge === maxEdge
    && cached.docWidth === docWidth && cached.docHeight === docHeight ? cached.rings : null;
}

/** Traces (once per mask and size) the closed rings of `weights` at the 0.5 level, in document units. */
export function askAreaContourRings(
  weights: Float32Array,
  width: number,
  height: number,
  maxEdge = ASK_AREA_CONTOUR_MAX_EDGE,
  docWidth = width,
  docHeight = height,
): readonly AskAreaContourRing[] {
  const cached = cachedAskAreaContourRings(weights, width, height, maxEdge, docWidth, docHeight);
  if (cached) return cached;
  const rings = traceRings(weights, width, height, maxEdge, docWidth, docHeight);
  ringCache.set(weights, { width, height, maxEdge, docWidth, docHeight, rings });
  return rings;
}

/**
 * The same trace with no cache, for a caller that builds its own small grid and keeps the answer itself (the composer
 * chip's silhouette): it must not take the place of the photo outline's cached rings for the same mask.
 */
export function traceAskAreaContourRings(weights: Float32Array, width: number, height: number, docWidth = width, docHeight = height): AskAreaContourRing[] {
  return traceRings(weights, width, height, Math.max(width, height), docWidth, docHeight);
}

/** The mask's outline as SVG path data per closed ring, in document units (viewBox `0 0 docWidth docHeight`). */
export function askAreaContourPaths(
  weights: Float32Array,
  width: number,
  height: number,
  maxEdge = ASK_AREA_CONTOUR_MAX_EDGE,
  options: AskAreaContourOptions = {},
): AskAreaContourPath[] {
  const rings = askAreaContourRings(weights, width, height, maxEdge, options.docWidth ?? width, options.docHeight ?? height);
  return rings.map((ring) => ({ d: askAreaRingPathData(ring, options.from ?? null), length: ring.length }));
}

/** A ring as closed path data, starting at its vertex nearest `from` so a trace-on begins where the person clicked. */
export function askAreaRingPathData(ring: AskAreaContourRing, from: { readonly x: number; readonly y: number } | null): string {
  const { points } = ring;
  const count = points.length / 2;
  if (count === 0) return '';
  let start = 0;
  if (from) {
    let best = Infinity;
    for (let i = 0; i < count; i += 1) {
      const dist = (points[i * 2]! - from.x) ** 2 + (points[i * 2 + 1]! - from.y) ** 2;
      if (dist < best) { best = dist; start = i; }
    }
  }
  const parts: string[] = [];
  for (let k = 0; k < count; k += 1) {
    const i = (start + k) % count;
    parts.push(`${k === 0 ? 'M' : 'L'}${round2(points[i * 2]!)} ${round2(points[i * 2 + 1]!)}`);
  }
  parts.push('Z');
  return parts.join('');
}

function round2(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * The grid the contour is traced on: the mask itself when it fits `maxEdge`, otherwise a box average of up to 3x3
 * nearest samples per cell. A plain nearest sample of a hard mask would put every crossing at a cell's midpoint, a
 * staircase of up to half a cell (several screen pixels at 400 %); averaged cells keep the edge's sub-cell position.
 */
function contourGrid(weights: Float32Array, width: number, height: number, maxEdge: number) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const gw = Math.max(1, Math.round(width * scale));
  const gh = Math.max(1, Math.round(height * scale));
  if (gw === width && gh === height) return { grid: weights, gw, gh };
  const grid = new Float32Array(gw * gh);
  const kx = Math.min(MAX_SUPERSAMPLE, Math.max(1, Math.ceil(width / gw)));
  const ky = Math.min(MAX_SUPERSAMPLE, Math.max(1, Math.ceil(height / gh)));
  const columns = new Int32Array(gw * kx);
  for (let x = 0; x < gw; x += 1) {
    for (let s = 0; s < kx; s += 1) columns[x * kx + s] = Math.min(width - 1, Math.floor(((x + (s + 0.5) / kx) * width) / gw));
  }
  const inv = 1 / (kx * ky);
  for (let y = 0; y < gh; y += 1) {
    for (let t = 0; t < ky; t += 1) {
      const srcRow = Math.min(height - 1, Math.floor(((y + (t + 0.5) / ky) * height) / gh)) * width;
      const dstRow = y * gw;
      for (let x = 0; x < gw; x += 1) {
        let sum = 0;
        for (let s = 0; s < kx; s += 1) sum += weights[srcRow + columns[x * kx + s]!]!;
        grid[dstRow + x] += sum * inv;
      }
    }
  }
  return { grid, gw, gh };
}

function traceRings(weights: Float32Array, width: number, height: number, maxEdge: number, docWidth: number, docHeight: number): AskAreaContourRing[] {
  if (width <= 0 || height <= 0 || weights.length !== width * height) return [];
  const { grid, gw, gh } = contourGrid(weights, width, height, maxEdge);
  // Only cells next to an inside sample can hold a crossing.
  let minX = gw;
  let minY = gh;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < gh; y += 1) {
    const row = y * gw;
    for (let x = 0; x < gw; x += 1) {
      if (grid[row + x]! > 0.5) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return [];
  // Samples outside the grid read as 0, so every ring closes, including one that touches the photo's edge.
  const value = (x: number, y: number) => (x < 0 || y < 0 || x >= gw || y >= gh ? 0 : grid[y * gw + x]!);
  const stride = gw + 2;
  // Edge keys on the padded grid: horizontal (x,y)-(x+1,y) is even, vertical (x,y)-(x,y+1) is odd.
  const hKey = (x: number, y: number) => ((y + 1) * stride + (x + 1)) * 2;
  const vKey = (x: number, y: number) => ((y + 1) * stride + (x + 1)) * 2 + 1;
  const next = new Map<number, number>();
  const point = new Map<number, readonly [number, number]>();
  const crossing = (key: number, x: number, y: number, horizontal: boolean) => {
    if (point.has(key)) return;
    const a = value(x, y);
    const b = horizontal ? value(x + 1, y) : value(x, y + 1);
    const t = (0.5 - a) / (b - a);
    point.set(key, horizontal ? [x + t, y] : [x, y + t]);
  };
  const keys = [0, 0, 0, 0];
  const inside = [false, false, false, false];
  for (let y = minY - 1; y <= maxY; y += 1) {
    for (let x = minX - 1; x <= maxX; x += 1) {
      // Corners clockwise on screen (y down): top-left, top-right, bottom-right, bottom-left; edge k runs corner k -> k+1.
      const v0 = value(x, y);
      const v1 = value(x + 1, y);
      const v2 = value(x + 1, y + 1);
      const v3 = value(x, y + 1);
      inside[0] = v0 > 0.5; inside[1] = v1 > 0.5; inside[2] = v2 > 0.5; inside[3] = v3 > 0.5;
      if (inside[0] === inside[1] && inside[1] === inside[2] && inside[2] === inside[3]) continue;
      keys[0] = hKey(x, y); keys[1] = vKey(x + 1, y); keys[2] = hKey(x, y + 1); keys[3] = vKey(x, y);
      if (inside[0] !== inside[1]) crossing(keys[0], x, y, true);
      if (inside[1] !== inside[2]) crossing(keys[1], x + 1, y, false);
      if (inside[2] !== inside[3]) crossing(keys[2], x, y + 1, true);
      if (inside[3] !== inside[0]) crossing(keys[3], x, y, false);
      // Each segment runs from an edge leaving the inside (clockwise) to an edge entering it, so the neighbouring
      // cell, which walks the shared edge the other way, starts its segment where this one ends. A saddle joins its
      // two inside corners when the cell's centre is inside, and keeps them apart otherwise.
      const joined = (v0 + v1 + v2 + v3) / 4 > 0.5;
      for (let k = 0; k < 4; k += 1) {
        if (!(inside[k] && !inside[(k + 1) % 4])) continue;
        let j = k;
        for (let step = 1; step <= 3; step += 1) {
          const e = joined ? (k + step) % 4 : (k - step + 4) % 4;
          if (!inside[e] && inside[(e + 1) % 4]) { j = e; break; }
        }
        next.set(keys[k]!, keys[j]!);
      }
    }
  }
  const sx = docWidth / gw;
  const sy = docHeight / gh;
  const rings: AskAreaContourRing[] = [];
  const visited = new Set<number>();
  for (const start of next.keys()) {
    if (visited.has(start)) continue;
    const raw: number[] = [];
    let key: number | undefined = start;
    while (key !== undefined && !visited.has(key)) {
      visited.add(key);
      const p = point.get(key)!;
      raw.push(p[0], p[1]);
      key = next.get(key);
    }
    if (key !== start || Math.abs(ringArea(raw)) < MIN_RING_AREA_CELLS) continue;
    const smooth = chaikinClosed(simplifyClosed(raw, SIMPLIFY_CELLS));
    // Grid sample (i, j) sits at the centre of cell i of the document's grid.
    const points = new Float64Array(smooth.length);
    for (let i = 0; i < smooth.length; i += 2) {
      points[i] = (smooth[i]! + 0.5) * sx;
      points[i + 1] = (smooth[i + 1]! + 0.5) * sy;
    }
    rings.push({ points, length: perimeter(points) });
  }
  return rings;
}

function ringArea(points: readonly number[]): number {
  let area = 0;
  const n = points.length / 2;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    area += points[i * 2]! * points[j * 2 + 1]! - points[j * 2]! * points[i * 2 + 1]!;
  }
  return area / 2;
}

function perimeter(points: Float64Array): number {
  const n = points.length / 2;
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    total += Math.hypot(points[j * 2]! - points[i * 2]!, points[j * 2 + 1]! - points[i * 2 + 1]!);
  }
  return total;
}

/** Douglas-Peucker on a closed ring: split at the first point and the point farthest from it, simplify each half. */
function simplifyClosed(points: readonly number[], tolerance: number): number[] {
  const n = points.length / 2;
  if (n < 4) return points.slice();
  let far = 0;
  let farDist = -1;
  for (let i = 1; i < n; i += 1) {
    const d = (points[i * 2]! - points[0]!) ** 2 + (points[i * 2 + 1]! - points[1]!) ** 2;
    if (d > farDist) { farDist = d; far = i; }
  }
  const keep = new Uint8Array(n + 1);
  keep[0] = 1; keep[far] = 1; keep[n] = 1;
  const px = (i: number) => points[(i % n) * 2]!;
  const py = (i: number) => points[(i % n) * 2 + 1]!;
  const stack: Array<[number, number]> = [[0, far], [far, n]];
  const tol2 = tolerance * tolerance;
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    const ax = px(a); const ay = py(a);
    const dx = px(b) - ax; const dy = py(b) - ay;
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let worstAt = a;
    for (let i = a + 1; i < b; i += 1) {
      const ex = px(i) - ax; const ey = py(i) - ay;
      const d2 = len2 > 0 ? (ex * dy - ey * dx) ** 2 / len2 : ex * ex + ey * ey;
      if (d2 > worst) { worst = d2; worstAt = i; }
    }
    if (worst > tol2) {
      keep[worstAt] = 1;
      stack.push([a, worstAt], [worstAt, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) if (keep[i]) out.push(points[i * 2]!, points[i * 2 + 1]!);
  return out;
}

/** Cosine of the turn from which a corner is a corner (45 degrees), not a step of a curve. */
const CORNER_COS = Math.SQRT1_2;
/** The most a real corner loses along each edge, in grid cells: a quarter of a photo-wide edge would be a quarter of the photo. */
const CORNER_CUT_CELLS = 1;

/** One Chaikin corner-cutting pass on a closed ring: a curve's edges keep their quarter and three-quarter points, a real corner stays. */
function chaikinClosed(points: readonly number[]): number[] {
  const n = points.length / 2;
  if (n < 3) return points.slice();
  const cuts = (at: number, length: number) => {
    const before = (at + n - 1) % n, after = (at + 1) % n;
    const ax = points[at * 2]! - points[before * 2]!; const ay = points[at * 2 + 1]! - points[before * 2 + 1]!;
    const bx = points[after * 2]! - points[at * 2]!; const by = points[after * 2 + 1]! - points[at * 2 + 1]!;
    const corner = ax * bx + ay * by < CORNER_COS * Math.hypot(ax, ay) * Math.hypot(bx, by);
    return corner ? Math.min(0.25, CORNER_CUT_CELLS / length) : 0.25;
  };
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const ax = points[i * 2]!; const ay = points[i * 2 + 1]!;
    const dx = points[j * 2]! - ax; const dy = points[j * 2 + 1]! - ay;
    const length = Math.hypot(dx, dy) || 1;
    const start = cuts(i, length); const end = 1 - cuts(j, length);
    out.push(ax + start * dx, ay + start * dy, ax + end * dx, ay + end * dy);
  }
  return out;
}
