/** Straightens a flat four-cornered surface out of a photo by finding its real edges and removing perspective. */
import { blankPicture, checkedPicture, inRange, type Picture } from './pictures';
import type { Named } from './setting';

export type Corner = readonly [number, number];
export interface StraightSize { readonly width: number; readonly height: number }

export type Segment = readonly [Corner, Corner];

/** Samples RGB at the nearest in-bounds pixel. */
function sampleRgb(photo: Picture, x: number, y: number): readonly [number, number, number] {
  const cx = Math.min(photo.width - 1, Math.max(0, Math.round(x)));
  const cy = Math.min(photo.height - 1, Math.max(0, Math.round(y)));
  const at = (cy * photo.width + cx) * 4;
  return [photo.data[at]!, photo.data[at + 1]!, photo.data[at + 2]!];
}

/** Finds where the straight edge from `a` to `b` really runs by fitting a line through the strongest color steps within `reach`. */
export function findEdge(photo: Picture, a: Corner, b: Corner, reach: number): Segment | null {
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (long < 1) return null;
  const dx = (b[0] - a[0]) / long, dy = (b[1] - a[1]) / long, nx = -dy, ny = dx;
  const sideMean = (x: number, y: number, sign: number, from: number): readonly [number, number, number] => {
    let r = 0, g = 0, bl = 0;
    for (let k = 1; k <= 3; k += 1) {
      for (let m = -2; m <= 2; m += 1) {
        const [sr, sg, sb] = sampleRgb(photo, x + nx * (from + sign * k) + dx * m * 2, y + ny * (from + sign * k) + dy * m * 2);
        r += sr / 15; g += sg / 15; bl += sb / 15;
      }
    }
    return [r, g, bl];
  };
  const samples: (readonly [number, number])[] = [];
  for (let n = 0; n <= 60; n += 1) {
    const t = 0.06 + 0.88 * n / 60, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
    let best = 0, where = 0;
    for (let off = -reach; off <= reach; off += 1) {
      const one = sideMean(x, y, -1, off), other = sideMean(x, y, 1, off);
      const step = Math.max(Math.abs(one[0] - other[0]), Math.abs(one[1] - other[1]), Math.abs(one[2] - other[2])) * (1 - 0.35 * Math.abs(off) / reach);
      if (step > best) { best = step; where = off; }
    }
    if (best > 14) samples.push([t * long, where]);
  }
  let slope = 0, intercept = 0, most = 0;
  for (let i = 0; i < samples.length; i += 1) {
    for (let j = i + 8; j < samples.length; j += 1) {
      const k = (samples[j]![1] - samples[i]![1]) / (samples[j]![0] - samples[i]![0]);
      const m = samples[i]![1] - k * samples[i]![0];
      const near = samples.filter(([t, off]) => Math.abs(k * t + m - off) <= 1.5).length;
      if (near > most) { most = near; slope = k; intercept = m; }
    }
  }
  if (most < 20) return null;
  const point = (t: number): Corner => {
    const off = slope * t + intercept;
    return [a[0] + dx * t + nx * off, a[1] + dy * t + ny * off];
  };
  return [point(0), point(long)];
}

/** Intersection of two infinite lines defined by segments. */
export function meet([a, b]: Segment, [c, d]: Segment): Corner {
  const den = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]);
  const one = a[0] * b[1] - a[1] * b[0], other = c[0] * d[1] - c[1] * d[0];
  return [(one * (c[0] - d[0]) - (a[0] - b[0]) * other) / den, (one * (c[1] - d[1]) - (a[1] - b[1]) * other) / den];
}

/** Extracts a flat quad (top left, top right, bottom right, bottom left) as an upright rectangle without its ground. */
export function straight(photo: Named, corners: readonly Corner[], size: StraightSize): Named {
  const source = checkedPicture(photo), place = '`straight(photo, corners, { width, height })`: ';
  if (!Array.isArray(corners) || corners.length !== 4 || corners.some((one) => !Array.isArray(one) || one.length !== 2)) {
    throw new Error('straight(photo, corners, { width, height }) needs four corners: top left, top right, bottom right, bottom left of the thing itself.');
  }
  const checked: readonly Corner[] = corners.map(([x, y]) => [inRange(x, -30_000, 30_000, `${place}corner x`), inRange(y, -30_000, 30_000, `${place}corner y`)]);
  const width = inRange(size?.width, 1, 30_000, `${place}width`, 'It is in pixels.');
  const height = inRange(size?.height, 1, 30_000, `${place}height`, 'It is in pixels.');

  const reach = Math.max(6, Math.round(Math.max(source.width, source.height) * 0.018));
  const sides = checked.map((one, n): Segment => findEdge(source, one, checked[(n + 1) % 4]!, reach) ?? [one, checked[(n + 1) % 4]!]);
  const refined = checked.map((one, n): Corner => {
    const found = meet(sides[(n + 3) % 4]!, sides[n]!);
    return Number.isFinite(found[0]) && Number.isFinite(found[1]) && Math.hypot(found[0] - one[0], found[1] - one[1]) < reach * 2.5 ? found : one;
  });

  // Step slightly inward from the detected corners so none of the surrounding ground bleeds into the edges.
  const midX = refined.reduce((sum, [x]) => sum + x / 4, 0), midY = refined.reduce((sum, [, y]) => sum + y / 4, 0);
  const [a, b, c, d] = refined.map(([x, y]): Corner => {
    const far = Math.hypot(x - midX, y - midY);
    return far > 0 ? [x + (midX - x) * 2 / far, y + (midY - y) * 2 / far] : [x, y];
  }) as [Corner, Corner, Corner, Corner];

  const sx = a[0] - b[0] + c[0] - d[0], sy = a[1] - b[1] + c[1] - d[1];
  const x1 = b[0] - c[0], y1 = b[1] - c[1], x2 = d[0] - c[0], y2 = d[1] - c[1];
  const den = x1 * y2 - x2 * y1;
  const g = (sx * y2 - x2 * sy) / den, h = (x1 * sy - sx * y1) / den;
  if (!Number.isFinite(g) || !Number.isFinite(h)) {
    throw new Error('straight(photo, corners, { width, height }) needs four corners around an open area: top left, top right, bottom right, bottom left.');
  }

  const m0 = b[0] - a[0] + g * b[0], m1 = d[0] - a[0] + h * d[0], m2 = a[0];
  const m3 = b[1] - a[1] + g * b[1], m4 = d[1] - a[1] + h * d[1], m5 = a[1];
  const out = blankPicture(Math.round(width), Math.round(height), 0, 0);
  const many = Math.max(1, Math.min(3, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / width)));
  const maxX = Math.max(0, source.width - 1.001), maxY = Math.max(0, source.height - 1.001);

  for (let y = 0; y < out.height; y += 1) {
    for (let x = 0; x < out.width; x += 1) {
      let sumR = 0, sumG = 0, sumB = 0;
      for (let j = 0; j < many; j += 1) {
        for (let i = 0; i < many; i += 1) {
          const u = (x + (i + 0.5) / many) / out.width, v = (y + (j + 0.5) / many) / out.height;
          const w = g * u + h * v + 1;
          const px = Math.min(maxX, Math.max(0, (m0 * u + m1 * v + m2) / w - 0.5));
          const py = Math.min(maxY, Math.max(0, (m3 * u + m4 * v + m5) / w - 0.5));
          const x0 = Math.floor(px), y0 = Math.floor(py), x1p = Math.min(source.width - 1, x0 + 1), y1p = Math.min(source.height - 1, y0 + 1);
          const fx = px - x0, fy = py - y0;
          const tl = (y0 * source.width + x0) * 4, tr = (y0 * source.width + x1p) * 4;
          const bl = (y1p * source.width + x0) * 4, br = (y1p * source.width + x1p) * 4;
          sumR += (source.data[tl]! * (1 - fx) + source.data[tr]! * fx) * (1 - fy) + (source.data[bl]! * (1 - fx) + source.data[br]! * fx) * fy;
          sumG += (source.data[tl + 1]! * (1 - fx) + source.data[tr + 1]! * fx) * (1 - fy) + (source.data[bl + 1]! * (1 - fx) + source.data[br + 1]! * fx) * fy;
          sumB += (source.data[tl + 2]! * (1 - fx) + source.data[tr + 2]! * fx) * (1 - fy) + (source.data[bl + 2]! * (1 - fx) + source.data[br + 2]! * fx) * fy;
        }
      }
      const to = (y * out.width + x) * 4, samples = many * many;
      out.data[to] = sumR / samples;
      out.data[to + 1] = sumG / samples;
      out.data[to + 2] = sumB / samples;
      out.data[to + 3] = 255;
    }
  }
  return { ...out, ...(photo.name === undefined ? {} : { name: photo.name }) };
}
