import { traceAskAreaContourRings } from './askAreaContourPath';

const INSIDE = 0.5;
const MAX_SAMPLES_PER_SIDE = 256;
/** The silhouette is traced on a grid this many cells a side: fine enough to be smooth at 16 px, about two thousand cells. */
const GRID = 48;
/** Empty cells kept round the mark, so its outline and the round stroke drawn on it stay inside the box. */
const MARGIN_CELLS = 3;
/** Mask reads averaged into each grid cell, per axis: keeps the edge's place inside a cell, so curves do not step. */
const SUPERSAMPLE = 3;

const num = (value: number): string => String(Math.round(value * 100) / 100);

/**
 * A tiny silhouette of a marked area as one SVG path on a `box x box` square: the mark's bounds are fitted into the
 * box keeping their aspect and centred, and its outline is traced with the same contour code as the hairline on the
 * photo (`askAreaContourPath.ts`), so the chip is a smooth small copy of that outline, not pixel rows. Pieces too
 * small to read at this size are left out, and a hole is its own sub-path (fill it with the even-odd rule).
 *
 * The bounds scan strides so a 12 MP mask costs at most about 256 x 256 reads, then about 20,000 more for the grid; a
 * mark thinner than the stride or than half a grid cell can be missed and then, like an empty mask or one whose
 * length is not `width * height`, gives null (the caller shows the plain area glyph).
 */
export function askAreaChipShape(mask: Float32Array, width: number, height: number, box = 12): string | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || box <= 0) return null;
  if (mask.length !== width * height) return null;
  const stride = Math.max(1, Math.ceil(Math.max(width, height) / MAX_SAMPLES_PER_SIDE));
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y += stride) {
    const row = y * width;
    for (let x = 0; x < width; x += stride) {
      if ((mask[row + x] ?? 0) < INSIDE) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const boundsWidth = Math.min(width, x1 + stride) - x0;
  const boundsHeight = Math.min(height, y1 + stride) - y0;
  // Photo pixels per grid cell; the mark's longer side spans the grid less its margins.
  const step = Math.max(boundsWidth, boundsHeight) / (GRID - 2 * MARGIN_CELLS);
  const left = x0 + boundsWidth / 2 - (GRID / 2) * step;
  const top = y0 + boundsHeight / 2 - (GRID / 2) * step;
  const grid = new Float32Array(GRID * GRID);
  const share = 1 / (SUPERSAMPLE * SUPERSAMPLE);
  for (let gy = 0; gy < GRID; gy += 1) {
    for (let gx = 0; gx < GRID; gx += 1) {
      let sum = 0;
      for (let t = 0; t < SUPERSAMPLE; t += 1) {
        const y = Math.floor(top + (gy + (t + 0.5) / SUPERSAMPLE) * step);
        if (y < 0 || y >= height) continue;
        for (let s = 0; s < SUPERSAMPLE; s += 1) {
          const x = Math.floor(left + (gx + (s + 0.5) / SUPERSAMPLE) * step);
          if (x >= 0 && x < width && mask[y * width + x]! >= INSIDE) sum += 1;
        }
      }
      grid[gy * GRID + gx] = sum * share;
    }
  }
  const path = traceAskAreaContourRings(grid, GRID, GRID, box, box).map(ring => smoothClosedPath(ring.points)).join('');
  return path === '' ? null : path;
}

/** A closed ring as quadratic curves: each vertex is a control point and the curve passes through the edge midpoints. */
function smoothClosedPath(points: Float64Array): string {
  const count = points.length / 2;
  if (count < 3) return '';
  const mid = (i: number): string => {
    const j = (i + 1) % count;
    return `${num((points[i * 2]! + points[j * 2]!) / 2)} ${num((points[i * 2 + 1]! + points[j * 2 + 1]!) / 2)}`;
  };
  let d = `M${mid(count - 1)}`;
  for (let i = 0; i < count; i += 1) d += `Q${num(points[i * 2]!)} ${num(points[i * 2 + 1]!)} ${mid(i)}`;
  return `${d}Z`;
}
