/**
 * Binary morphology for the marketplace checker: exact Euclidean disk dilation
 * and erosion and a bounded nearest-site map.
 *
 * The worker's collateral gate has the same disk semantics, but `src/lib` must
 * not import worker modules, so this file carries its own copy. The disk rule:
 * a pixel is within radius `r` of a set when its squared Euclidean distance to
 * the nearest set pixel is at most `r²`. Erosion counts the frame exterior as
 * outside (SciPy `binary_erosion` with border value 0). Masks are `Uint8Array`
 * with non-zero meaning "in the set".
 */

export { labelComponents, type LabelledMask, type MaskComponent } from '@/lib/pixelOps/connectedComponents';

/**
 * Squared Euclidean distance from every pixel to the nearest non-zero site
 * (Felzenszwalb–Huttenlocher lower envelope). No site gives `Infinity`.
 *
 * The column input is only 0 or "no site", so the column pass is two linear sweeps (down, then up) for the nearest
 * site in the column; only the row pass needs the envelope. A column with no site carries `INF` into the row pass,
 * where every such parabola stays off the envelope inside the row once any finite value exists, so the output is
 * the same as running the envelope on both passes (morphology.exact.test.ts proves it per element).
 */
export function squaredDistanceTransform(sites: Uint8Array, width: number, height: number): Float64Array {
  const INF = 1e20;
  const out = new Float64Array(width * height);
  const n = Math.max(width, height);
  const f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1), v = new Int32Array(n);
  const pass = (length: number): void => {
    let k = 0;
    v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < length; q += 1) {
      let s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      while (s <= z[k]!) {
        k -= 1;
        s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      }
      k += 1; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < length; q += 1) {
      while (z[k + 1]! < q) k += 1;
      d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
    }
  };
  // Column pass, row-major for cache order: `out` first holds the distance to the nearest site above (or at) each pixel.
  const last = new Int32Array(width).fill(-1);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (sites[row + x]) { last[x] = y; out[row + x] = 0; } else out[row + x] = last[x]! < 0 ? Infinity : y - last[x]!;
    }
  }
  last.fill(-1);
  for (let y = height - 1; y >= 0; y -= 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (sites[row + x]) last[x] = y;
      const below = last[x]! < 0 ? Infinity : last[x]! - y, nearest = Math.min(out[row + x]!, below);
      out[row + x] = nearest === Infinity ? INF : nearest * nearest;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) f[x] = out[y * width + x]!;
    pass(width);
    for (let x = 0; x < width; x += 1) out[y * width + x] = d[x]! >= INF / 2 ? Infinity : d[x]!;
  }
  return out;
}

/** What `squaredDistanceTransformInto` writes where the image holds no site (the Float64 transform gives `Infinity`). */
export const SQUARED_DISTANCE_NO_SITE = 2147483647;

/**
 * The same transform as `squaredDistanceTransform`, written into a caller-given Int32Array (4 B/px instead of 8).
 * Every finite value is an integer squared distance, so the values equal the Float64 result exactly; where the image has
 * no site the entry is `SQUARED_DISTANCE_NO_SITE` (the Float64 function's `Infinity`). The largest finite value is
 * (width-1)^2 + (height-1)^2; a frame where that reaches the sentinel throws instead of wrapping.
 */
export function squaredDistanceTransformInto(sites: Uint8Array, width: number, height: number, out: Int32Array): Int32Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 0 || height < 0) throw new RangeError('squaredDistanceTransformInto: size must be non-negative integers');
  if ((width - 1) * (width - 1) + (height - 1) * (height - 1) >= SQUARED_DISTANCE_NO_SITE) throw new RangeError('squaredDistanceTransformInto: frame too large for Int32 squared distances');
  if (out.length < width * height) throw new RangeError('squaredDistanceTransformInto: output is smaller than the frame');
  const NO_SITE = SQUARED_DISTANCE_NO_SITE, INF = 1e20;
  const n = Math.max(width, height);
  const f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1), v = new Int32Array(n);
  const pass = (length: number): void => {
    let k = 0;
    v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < length; q += 1) {
      let s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      while (s <= z[k]!) {
        k -= 1;
        s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      }
      k += 1; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < length; q += 1) {
      while (z[k + 1]! < q) k += 1;
      d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
    }
  };
  // Column pass: `out` first holds the distance (not squared) to the nearest site above, `NO_SITE` when none.
  const last = new Int32Array(width).fill(-1);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (sites[row + x]) { last[x] = y; out[row + x] = 0; } else out[row + x] = last[x]! < 0 ? NO_SITE : y - last[x]!;
    }
  }
  last.fill(-1);
  for (let y = height - 1; y >= 0; y -= 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (sites[row + x]) last[x] = y;
      const below = last[x]! < 0 ? NO_SITE : last[x]! - y, nearest = Math.min(out[row + x]!, below);
      out[row + x] = nearest === NO_SITE ? NO_SITE : nearest * nearest;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) { const c = out[y * width + x]!; f[x] = c === NO_SITE ? INF : c; }
    pass(width);
    for (let x = 0; x < width; x += 1) out[y * width + x] = d[x]! >= INF / 2 ? NO_SITE : d[x]!;
  }
  return out;
}

/**
 * The smallest rectangle holding every site, grown by `margin` and clipped to the frame; null when there is no site.
 * Nothing outside it is within `margin` of a site, so a dilation by `margin` only has to look inside it.
 */
export function siteBounds(mask: Uint8Array, width: number, height: number, margin: number): { x: number; y: number; width: number; height: number } | null {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!mask[row + x]) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  const x0 = Math.max(0, minX - margin), y0 = Math.max(0, minY - margin);
  return { x: x0, y: y0, width: Math.min(width, maxX + margin + 1) - x0, height: Math.min(height, maxY + margin + 1) - y0 };
}

export function dilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return binaryCopy(mask);
  const out = new Uint8Array(mask.length), limit = radius * radius;
  // The distance transform is exact inside the crop because every site lies in it, and every pixel outside the crop is
  // farther than `radius` from all sites. A small mark on a large photo then costs its own neighbourhood, not the frame,
  // which kept Ask's on-device removal blocking the page for over a second as its draft arrived.
  const bounds = siteBounds(mask, width, height, Math.ceil(radius));
  if (!bounds) return out;
  const sites = bounds.width === width && bounds.height === height ? mask : cropMask(mask, width, bounds);
  const distance = squaredDistanceTransform(sites, bounds.width, bounds.height);
  for (let y = 0; y < bounds.height; y += 1) {
    const from = y * bounds.width, to = (bounds.y + y) * width + bounds.x;
    for (let x = 0; x < bounds.width; x += 1) out[to + x] = distance[from + x]! <= limit ? 1 : 0;
  }
  return out;
}

function cropMask(mask: Uint8Array, width: number, bounds: { x: number; y: number; width: number; height: number }): Uint8Array {
  const out = new Uint8Array(bounds.width * bounds.height);
  for (let y = 0; y < bounds.height; y += 1) {
    const from = (bounds.y + y) * width + bounds.x;
    out.set(mask.subarray(from, from + bounds.width), y * bounds.width);
  }
  return out;
}

/** A 0/1 copy; a plain loop, because a mapping `TypedArray.from` costs a callback per pixel. */
function binaryCopy(mask: Uint8Array): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) out[i] = mask[i] ? 1 : 0;
  return out;
}

export function erode(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return binaryCopy(mask);
  const out = new Uint8Array(mask.length), limit = radius * radius;
  // A mask pixel's nearest in-frame outside pixel lies in the mask's bounds grown by one: clamping any farther one onto
  // that ring keeps it in the frame and outside the mask while neither coordinate difference grows. Where the frame cuts
  // the ring, the frame-exterior clause below decides, as it does for the whole frame.
  const bounds = siteBounds(mask, width, height, 1);
  if (!bounds) return out;
  const outside = new Uint8Array(bounds.width * bounds.height);
  for (let y = 0; y < bounds.height; y += 1) {
    const from = (bounds.y + y) * width + bounds.x, to = y * bounds.width;
    for (let x = 0; x < bounds.width; x += 1) outside[to + x] = mask[from + x] ? 0 : 1;
  }
  const distance = squaredDistanceTransform(outside, bounds.width, bounds.height);
  for (let cy = 0; cy < bounds.height; cy += 1) {
    const y = bounds.y + cy;
    for (let cx = 0; cx < bounds.width; cx += 1) {
      const x = bounds.x + cx, i = y * width + x, frame = Math.min(x + 1, width - x, y + 1, height - y);
      out[i] = mask[i] && distance[cy * bounds.width + cx]! > limit && frame * frame > limit ? 1 : 0;
    }
  }
  return out;
}

/**
 * Index of a nearby site for every pixel within `maxSteps` 8-connected steps
 * of the site set (−1 elsewhere). Breadth-first from all sites at once, so the
 * site reached is a chessboard-nearest one, ties broken by scan order.
 */
export function nearestSiteIndex(sites: Uint8Array, width: number, height: number, maxSteps: number): Int32Array {
  const nearest = new Int32Array(sites.length).fill(-1);
  let frontier: number[] = [];
  // Only a site with a non-site 8-neighbour in the frame can claim anything: every neighbour of any other site is a
  // site, already claimed. Leaving those out of the first frontier skips no-op visits and keeps scan order, so every
  // pixel gets the same index (morphology.exact.test.ts compares it element-wise with the all-sites seed).
  for (let i = 0; i < sites.length; i += 1) if (sites[i]) nearest[i] = i;
  for (let y = 0; y < height; y += 1) {
    const top = y > 0 ? -width : 0, bottom = y < height - 1 ? width : 0;
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (!sites[i]) continue;
      const left = x > 0 ? -1 : 0, right = x < width - 1 ? 1 : 0;
      if (!sites[i + top + left] || !sites[i + top] || !sites[i + top + right] || !sites[i + left]
        || !sites[i + right] || !sites[i + bottom + left] || !sites[i + bottom] || !sites[i + bottom + right]) frontier.push(i);
    }
  }
  for (let step = 0; step < maxSteps && frontier.length; step += 1) {
    const next: number[] = [];
    for (const i of frontier) {
      const x = i % width, y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const j = ny * width + nx;
          if (nearest[j] === -1) { nearest[j] = nearest[i]!; next.push(j); }
        }
      }
    }
    frontier = next;
  }
  return nearest;
}
