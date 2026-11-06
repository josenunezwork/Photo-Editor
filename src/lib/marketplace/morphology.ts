/**
 * Binary morphology for the marketplace checker: exact Euclidean disk dilation
 * and erosion, connected components, and a bounded nearest-site map.
 *
 * The worker's collateral gate has the same disk semantics, but `src/lib` must
 * not import worker modules, so this file carries its own copy. The disk rule:
 * a pixel is within radius `r` of a set when its squared Euclidean distance to
 * the nearest set pixel is at most `r²`. Erosion counts the frame exterior as
 * outside (SciPy `binary_erosion` with border value 0). Masks are `Uint8Array`
 * with non-zero meaning "in the set".
 */

/**
 * Squared Euclidean distance from every pixel to the nearest non-zero site
 * (Felzenszwalb–Huttenlocher lower envelope). No site gives `Infinity`.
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
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) f[y] = sites[y * width + x] ? 0 : INF;
    pass(height);
    for (let y = 0; y < height; y += 1) out[y * width + x] = d[y]!;
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) f[x] = out[y * width + x]!;
    pass(width);
    for (let x = 0; x < width; x += 1) out[y * width + x] = d[x]! >= INF / 2 ? Infinity : d[x]!;
  }
  return out;
}

export function dilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return Uint8Array.from(mask, (value) => (value ? 1 : 0));
  const distance = squaredDistanceTransform(mask, width, height);
  const out = new Uint8Array(mask.length), limit = radius * radius;
  for (let i = 0; i < mask.length; i += 1) out[i] = distance[i]! <= limit ? 1 : 0;
  return out;
}

export function erode(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return Uint8Array.from(mask, (value) => (value ? 1 : 0));
  const outside = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) outside[i] = mask[i] ? 0 : 1;
  const distance = squaredDistanceTransform(outside, width, height);
  const out = new Uint8Array(mask.length), limit = radius * radius;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, frame = Math.min(x + 1, width - x, y + 1, height - y);
      out[i] = mask[i] && distance[i]! > limit && frame * frame > limit ? 1 : 0;
    }
  }
  return out;
}

export interface MaskComponent {
  /** Label in `labels`, from 1. */
  readonly id: number;
  readonly pixels: number;
  readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly touchesFrame: boolean;
}

export interface LabelledMask {
  readonly labels: Int32Array;
  /** Every component in scan order of its first pixel, whatever its size. */
  readonly components: readonly MaskComponent[];
}

/** Connected components (4- or 8-connected) with frame contact. */
export function labelComponents(mask: Uint8Array, width: number, height: number, connectivity: 4 | 8 = 8): LabelledMask {
  const labels = new Int32Array(mask.length), stack: number[] = [], components: MaskComponent[] = [];
  let next = 0;
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || labels[start]) continue;
    next += 1; labels[start] = next; stack.push(start);
    let count = 0, minX = width, minY = height, maxX = -1, maxY = -1, touchesFrame = false;
    while (stack.length) {
      const i = stack.pop()!, x = i % width, y = (i - x) / width;
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) touchesFrame = true;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if ((dx === 0 && dy === 0) || (connectivity === 4 && dx !== 0 && dy !== 0)) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const j = ny * width + nx;
          if (mask[j] && !labels[j]) { labels[j] = next; stack.push(j); }
        }
      }
    }
    components.push({ id: next, pixels: count, box: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }, touchesFrame });
  }
  return { labels, components };
}

/**
 * Index of a nearby site for every pixel within `maxSteps` 8-connected steps
 * of the site set (−1 elsewhere). Breadth-first from all sites at once, so the
 * site reached is a chessboard-nearest one, ties broken by scan order.
 */
export function nearestSiteIndex(sites: Uint8Array, width: number, height: number, maxSteps: number): Int32Array {
  const nearest = new Int32Array(sites.length).fill(-1);
  let frontier: number[] = [];
  for (let i = 0; i < sites.length; i += 1) if (sites[i]) { nearest[i] = i; frontier.push(i); }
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
