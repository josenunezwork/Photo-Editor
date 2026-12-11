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
  const NO_SITE = 2147483647; // SQUARED_DISTANCE_NO_SITE as a local literal: no binding lookup in the hot loops.
  // Column pass: `out` first holds the distance (not squared) to the nearest site above, `NO_SITE` when none.
  const last = new Int32Array(width).fill(-1);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (sites[row + x]) { last[x] = y; out[row + x] = 0; } else { const l = last[x]!; out[row + x] = l < 0 ? NO_SITE : y - l; }
    }
  }
  last.fill(-1);
  for (let y = height - 1; y >= 0; y -= 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (sites[i]) { last[x] = y; out[i] = 0; continue; }
      const above = out[i]!, l = last[x]!;
      const nearest = l < 0 ? above : (l - y < above ? l - y : above);
      if (nearest !== NO_SITE) out[i] = nearest * nearest;
    }
  }
  // Row pass: the lower envelope of the columns that have a site. A no-site column's parabola never reaches the
  // envelope once a finite one exists (the doc above), so leaving it out gives the same values with less work, and a
  // row with no finite column stays `NO_SITE` as it is. `h` is f(v) + v² and `fv` is f(v): both are integers below the
  // sentinel (the size check above), so they stay Int32 and the output sum never leaves integer arithmetic.
  const v = new Int32Array(width), fv = new Int32Array(width), h = new Int32Array(width), z = new Float64Array(width + 1);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let k = -1;
    for (let q = 0; q < width; q += 1) {
      const c = out[row + q]!;
      if (c === NO_SITE) continue;
      const hq = c + q * q;
      if (k < 0) { k = 0; v[0] = q; fv[0] = c; h[0] = hq; z[0] = -Infinity; continue; }
      let s = (hq - h[k]!) / (2 * q - 2 * v[k]!);
      while (s <= z[k]!) { k -= 1; s = (hq - h[k]!) / (2 * q - 2 * v[k]!); }
      k += 1; v[k] = q; fv[k] = c; h[k] = hq; z[k] = s;
    }
    if (k < 0) continue;
    z[k + 1] = Infinity;
    // Parabola j owns the q with z[j] < q <= z[j+1]: the same q the scan `while (z[j+1] < q) j++` gives it.
    let q = 0;
    for (let j = 0; j <= k && q < width; j += 1) {
      const vj = v[j]!, fj = fv[j]!, bound = z[j + 1]!, end = bound >= width - 1 ? width - 1 : Math.floor(bound);
      for (; q <= end; q += 1) { const dq = q - vj; out[row + q] = dq * dq + fj; }
    }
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
    // Leftmost site in [0, minX), rightmost in (maxX, width); only when both miss does the row's [minX, maxX] span decide
    // whether the row holds a site, and the first hit there ends the scan.
    let x = 0;
    while (x < minX && !mask[row + x]) x += 1;
    let hit = x < minX;
    if (hit) minX = x;
    if (maxX < 0 && !hit) continue; // No site yet and none in this row (minX was width, so the whole row was scanned).
    let r = width - 1;
    const stop = maxX < minX ? minX : maxX;
    while (r > stop && !mask[row + r]) r -= 1;
    if (r > stop || (r === stop && mask[row + r])) { if (r > maxX) maxX = r; hit = true; }
    if (!hit) { for (let m = minX; m <= maxX; m += 1) if (mask[row + m]) { hit = true; break; } }
    if (hit) { if (y < minY) minY = y; maxY = y; }
  }
  if (maxX < 0) return null;
  const x0 = Math.max(0, minX - margin), y0 = Math.max(0, minY - margin);
  return { x: x0, y: y0, width: Math.min(width, maxX + margin + 1) - x0, height: Math.min(height, maxY + margin + 1) - y0 };
}

/** The largest integer `f` in [0, cap] with f² <= limit (limit >= 0; Infinity gives `cap`). Every square is exact. */
function floorRoot(limit: number, cap: number): number {
  let f = Math.min(Math.floor(Math.sqrt(limit)), cap);
  while (f > 0 && f * f > limit) f -= 1;
  while (f < cap && (f + 1) * (f + 1) <= limit) f += 1;
  return f;
}

/**
 * Marks with 1 every pixel of the `bounds` rectangle of a `width`-wide frame whose squared Euclidean distance to the
 * nearest site inside `bounds` is at most `limit`, writing into `out` (same geometry as `src`; pixels it does not mark
 * are left as they are). A site is a pixel with `src` non-zero, or zero when `invert` is 1. Separable and exact: a column
 * sweep gives each pixel its vertical distance g to the nearest site in its column (capped past the radius), and a
 * site column at distance g covers the row span of half-width floor(sqrt(limit - g²)) around it. Integer-only, O(1) per
 * pixel, and 4 B/px of scratch.
 */
function coverDisk(src: Uint8Array, width: number, bounds: { x: number; y: number; width: number; height: number }, invert: number, limit: number, out: Uint8Array): void {
  const bx = bounds.x, by = bounds.y, bw = bounds.width, bh = bounds.height;
  const gMax = floorRoot(limit, bh - 1), cap = gMax + 1;
  const half = new Int32Array(cap);
  for (let g = 0; g <= gMax; g += 1) half[g] = floorRoot(limit - g * g, bw - 1);
  // Down sweep: g[] holds the distance to the nearest site at or above, capped at `cap` (no reach).
  const above = new Int32Array(bw * bh), last = new Int32Array(bw).fill(-cap);
  for (let y = 0; y < bh; y += 1) {
    const from = (by + y) * width + bx, to = y * bw;
    for (let x = 0; x < bw; x += 1) {
      if ((src[from + x] ? 1 : 0) !== invert) { last[x] = y; above[to + x] = 0; } else { const d = y - last[x]!; above[to + x] = d < cap ? d : cap; }
    }
  }
  // Up sweep, finishing one row at a time: reach[s] is the farthest right end of a span starting at s.
  const next = new Int32Array(bw).fill(bh + cap), reach = new Int32Array(bw);
  for (let y = bh - 1; y >= 0; y -= 1) {
    const from = (by + y) * width + bx, to = y * bw;
    let any = false;
    for (let x = 0; x < bw; x += 1) {
      let g = above[to + x]!;
      if (g !== 0) {
        if ((src[from + x] ? 1 : 0) !== invert) { next[x] = y; g = 0; } else { const d = next[x]! - y; if (d < g) g = d; }
      } else next[x] = y;
      if (g > gMax) continue;
      if (!any) { reach.fill(-1); any = true; }
      const w = half[g]!, s = x > w ? x - w : 0, e = x + w;
      if (e > reach[s]!) reach[s] = e;
    }
    if (!any) continue;
    let end = -1;
    for (let x = 0; x < bw; x += 1) {
      const e = reach[x]!;
      if (e > end) end = e;
      if (end >= x) out[from + x] = 1;
    }
  }
}

export function dilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return binaryCopy(mask);
  const out = new Uint8Array(mask.length);
  if (Number.isNaN(radius)) return out; // NaN compares false everywhere: the old transform path marked nothing either.
  // Every pixel outside the sites' bounds grown by the radius is farther than `radius` from all of them, so a small mark
  // on a large photo costs its own neighbourhood, not the frame (Ask's on-device removal once blocked the page for over
  // a second on this as its draft arrived).
  const bounds = siteBounds(mask, width, height, Math.ceil(radius));
  if (!bounds) return out;
  coverDisk(mask, width, bounds, 0, radius * radius, out);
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
  const out = new Uint8Array(mask.length);
  if (Number.isNaN(radius)) return out;
  const limit = radius * radius;
  // A mask pixel's nearest in-frame outside pixel lies in the mask's bounds grown by one: clamping any farther one onto
  // that ring keeps it in the frame and outside the mask while neither coordinate difference grows. Where the frame cuts
  // the ring, the frame-exterior band below decides, as it does for the whole frame.
  const bounds = siteBounds(mask, width, height, 1);
  if (!bounds) return out;
  // `out` first marks the pixels within the radius of an outside pixel; a mask pixel survives when it is unmarked and
  // its frame distance min(x+1, width-x, y+1, height-y) squared exceeds the limit, i.e. it is more than `band` from
  // every edge.
  coverDisk(mask, width, bounds, 1, limit, out);
  const band = floorRoot(limit, Math.max(width, height));
  const x0 = Math.max(bounds.x, band), x1 = Math.min(bounds.x + bounds.width, width - band);
  const y0 = Math.max(bounds.y, band), y1 = Math.min(bounds.y + bounds.height, height - band);
  for (let y = bounds.y; y < bounds.y + bounds.height; y += 1) {
    const row = y * width, inBand = y >= y0 && y < y1;
    for (let x = bounds.x; x < bounds.x + bounds.width; x += 1) {
      const i = row + x;
      out[i] = inBand && x >= x0 && x < x1 && mask[i] && !out[i] ? 1 : 0;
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
  // One Int32 queue holds every level in turn: a pixel is pushed only when it is claimed, so `sites.length` slots
  // always suffice, and level `step` is queue[from, to). Popping in queue order and pushing neighbours in the same
  // dy/dx order as the level-by-level arrays it replaced gives every pixel the same index (morphology.checkerFast.test.ts
  // compares it element-wise with that version).
  const queue = new Int32Array(sites.length);
  let tail = 0;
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
        || !sites[i + right] || !sites[i + bottom + left] || !sites[i + bottom] || !sites[i + bottom + right]) queue[tail++] = i;
    }
  }
  let head = 0;
  const lastX = width - 1, lastY = height - 1;
  for (let step = 0; step < maxSteps && head < tail; step += 1) {
    const end = tail;
    for (; head < end; head += 1) {
      const i = queue[head]!, site = nearest[i]!;
      const y = (i / width) | 0, x = i - y * width;
      if (x > 0 && y > 0 && x < lastX && y < lastY) {
        // Interior: all eight neighbours are in the frame; same order as the bounded loop below.
        let j = i - width - 1;
        if (nearest[j] === -1) { nearest[j] = site; queue[tail++] = j; }
        j += 1; if (nearest[j] === -1) { nearest[j] = site; queue[tail++] = j; }
        j += 1; if (nearest[j] === -1) { nearest[j] = site; queue[tail++] = j; }
        j = i - 1; if (nearest[j] === -1) { nearest[j] = site; queue[tail++] = j; }
        j = i + 1; if (nearest[j] === -1) { nearest[j] = site; queue[tail++] = j; }
        j = i + width - 1; if (nearest[j] === -1) { nearest[j] = site; queue[tail++] = j; }
        j += 1; if (nearest[j] === -1) { nearest[j] = site; queue[tail++] = j; }
        j += 1; if (nearest[j] === -1) { nearest[j] = site; queue[tail++] = j; }
        continue;
      }
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny > lastY) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx > lastX) continue;
          const j = ny * width + nx;
          if (nearest[j] === -1) { nearest[j] = site; queue[tail++] = j; }
        }
      }
    }
  }
  return nearest;
}
