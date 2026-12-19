/**
 * Intelligent Scissors livewire — the math behind the Magnetic Lasso tool.
 *
 * Faithful to GIMP's `app/tools/gimpiscissorstool.c` and documented in
 * `GIMP_ALGORITHMS.md` §5.9: an 8-bit gradient-magnitude / gradient-direction
 * map, an inverted-gradient link cost weighted by `OMEGA_G`, a direction
 * penalty LUT weighted by `OMEGA_D`, and a single-source Dijkstra wavefront
 * whose backtrace is the live boundary.
 *
 * Pure, deterministic, allocation-light: no GL, no DOM, no per-pixel objects.
 * Every computation is windowed to a bounded region of interest — a
 * full-document solve per pointer move is not viable (§5.9.4).
 */

import type { PointShape } from '@/model/Selection';

/** RGBA, sRGB-encoded, interleaved — the shape both compositor readbacks return. */
export interface LivewireSource {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** Region of interest in source-pixel coordinates. */
export interface LivewireRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LivewireCostMapOptions {
  /** 0–100; scales gradient-magnitude normalization. 50 = unity gain. */
  contrast?: number;
  /** Gaussian smoothing sigma applied to luminance before Sobel. */
  sigma?: number;
}

export interface LivewireCostMap extends LivewireRegion {
  /** 0..255 normalized gradient magnitude, one byte per region pixel. */
  gradient: Uint8Array;
  /** 0..254 quantized gradient orientation; 255 = undefined. */
  direction: Uint8Array;
}

/**
 * Minimal wavefront output needed by `traceLivewirePath`: the region frame,
 * source-space seed, and incoming-link bytes (`<= 1.5 MB`). Returned by the
 * worker so `cost`, `gradient`, and `direction` never cross `postMessage`.
 */
export interface LivewireLinkField {
  readonly map: LivewireRegion;
  /** Source-space seed the wavefront started from. */
  readonly seed: PointShape;
  /** Incoming link index per region pixel; `SEED_LINK` at the seed, `NO_LINK` if unreached. */
  readonly link: Int8Array;
}

export interface LivewireField extends LivewireLinkField {
  readonly map: LivewireCostMap;
  /** Cumulative cost per region pixel; `Infinity` where unreached. */
  readonly cost: Float32Array;
}

/** Gradient weight (GIMP `OMEGA_G`). */
export const OMEGA_G = 0.8;
/** Direction weight (GIMP `OMEGA_D`). */
export const OMEGA_D = 0.2;
/** Reserved "no usable gradient orientation" sentinel. */
export const DIRECTION_UNDEFINED = 255;
/** Padding added around the (anchor, cursor) bounding box to build a region. */
export const DEFAULT_LIVEWIRE_PADDING = 64;
/** Douglas–Peucker tolerance used before polygon rasterization. */
export const DEFAULT_DECIMATION_TOLERANCE = 0.75;
/**
 * Largest region the tool will solve. A single anchor dragged corner-to-corner
 * on a 4000x3000 document would otherwise make the "window" the whole image,
 * which is exactly the unwindowed solve the design forbids. Past this budget
 * the caller falls back to a straight segment (and says so in the guide chip).
 */
export const MAX_LIVEWIRE_REGION_PIXELS = 1_500_000;

export const SEED_LINK = -1;
export const NO_LINK = -2;

/**
 * 8-connected link offsets. Index is the value stored in `LivewireField.link`
 * and always names the step that *entered* the pixel.
 */
const LINK_OFFSET_X = new Int8Array([0, 1, 1, 1, 0, -1, -1, -1]);
const LINK_OFFSET_Y = new Int8Array([-1, -1, 0, 1, 1, 1, 0, -1]);
/** Link class (0 vertical, 1 horizontal, 2 "\" diagonal, 3 "/" diagonal) — see §5.9.2. */
const LINK_CLASS = new Uint8Array([0, 3, 1, 2, 0, 3, 1, 2]);
const LINK_DIAGONAL = [false, true, false, true, false, true, false, true] as const;

const SQRT2 = Math.SQRT2;
const REC709_R = 0.2126;
const REC709_G = 0.7152;
const REC709_B = 0.0722;
/**
 * Sobel over 0..255 luminance peaks at 1020 for an ideal step edge, so a
 * quarter scale maps a full-contrast edge onto the byte range exactly.
 */
const SOBEL_NORMALIZATION = 4;

/**
 * GIMP's `direction_value[256][4]` penalty table. Higher = the local edge
 * orientation disagrees more with travelling along this link class.
 */
export function directionPenalty(direction: number, linkClass: number): number {
  if (direction === DIRECTION_UNDEFINED) {
    return 255;
  }

  if (linkClass === 0) return (127 - Math.abs(127 - direction)) * 2;
  if (linkClass === 1) return Math.abs(127 - direction) * 2;
  if (linkClass === 2) return Math.abs(191 - direction) * 2;
  return Math.abs(63 - direction) * 2;
}

/**
 * Pre-weighted lookup tables. The Dijkstra inner loop runs eight times per
 * pixel over regions of up to 1.5 megapixels, so every term it needs is a
 * table read rather than arithmetic: `OMEGA_G`/`OMEGA_D`, the sqrt(2) diagonal
 * premium, and the direction LUT are all folded in here once per process.
 *
 * Because `OMEGA_G = 4/5` and `OMEGA_D = 1/5`, every link cost is an exact
 * integer multiple of `0.2` (max single-edge integer cost:
 * `floor(255 * sqrt(2)) * 4 + 382 + 382 = 2204 < 4096`). The `*_INT` tables
 * feed Dial's 4096-bucket circular queue with zero float32 accumulation drift.
 */
const GRADIENT_CARDINAL_TERM = new Float64Array(256);
const GRADIENT_DIAGONAL_TERM = new Float64Array(256);
const DIRECTION_TERM = new Float64Array(256 * 4);
const GRADIENT_CARDINAL_INT = new Int32Array(256);
const GRADIENT_DIAGONAL_INT = new Int32Array(256);
const DIRECTION_INT = new Int32Array(256 * 4);

/**
 * Circular bucket count for Dial's Dijkstra queue. Must strictly exceed the
 * maximum single-edge integer cost (2,204); 2048 would wrap and break shortest
 * paths.
 */
const DIAL_BUCKETS = 4096;
const DIAL_MASK = DIAL_BUCKETS - 1;
const INF_DIST = 0xffffffff;

for (let value = 0; value < 256; value += 1) {
  const gradientCost = 255 - value;
  const diagGradientCost = Math.floor(gradientCost * SQRT2);
  GRADIENT_CARDINAL_TERM[value] = gradientCost * OMEGA_G;
  GRADIENT_DIAGONAL_TERM[value] = diagGradientCost * OMEGA_G;
  GRADIENT_CARDINAL_INT[value] = gradientCost * 4;
  GRADIENT_DIAGONAL_INT[value] = diagGradientCost * 4;

  for (let linkClass = 0; linkClass < 4; linkClass += 1) {
    const penalty = directionPenalty(value, linkClass);
    DIRECTION_TERM[value * 4 + linkClass] = penalty * OMEGA_D;
    DIRECTION_INT[value * 4 + linkClass] = penalty;
  }
}

/** Cost of stepping into `toIndex` from `fromIndex` over link `link` (§5.9.2). */
export function linkCost(map: LivewireCostMap, fromIndex: number, toIndex: number, link: number): number {
  const linkClass = LINK_CLASS[link];
  const magnitude = map.gradient[toIndex];
  const base = LINK_DIAGONAL[link] ? GRADIENT_DIAGONAL_TERM[magnitude] : GRADIENT_CARDINAL_TERM[magnitude];

  return base
    + DIRECTION_TERM[map.direction[fromIndex] * 4 + linkClass]
    + DIRECTION_TERM[map.direction[toIndex] * 4 + linkClass];
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function gaussianKernel(sigma: number): Float32Array {
  const safeSigma = Math.max(0.3, sigma);
  const radius = Math.max(1, Math.ceil(safeSigma * 3));
  const kernel = new Float32Array(radius * 2 + 1);
  const inv = 1 / (2 * safeSigma * safeSigma);
  let sum = 0;

  for (let i = -radius; i <= radius; i += 1) {
    const weight = Math.exp(-(i * i) * inv);
    kernel[i + radius] = weight;
    sum += weight;
  }

  for (let i = 0; i < kernel.length; i += 1) {
    kernel[i] /= sum;
  }

  return kernel;
}

/** Bounding box of two points, padded and clamped to the document. */
export function livewireRegion(
  a: PointShape,
  b: PointShape,
  bounds: { width: number; height: number },
  padding = DEFAULT_LIVEWIRE_PADDING,
): LivewireRegion {
  const minX = Math.floor(Math.min(a.x, b.x)) - padding;
  const minY = Math.floor(Math.min(a.y, b.y)) - padding;
  const maxX = Math.ceil(Math.max(a.x, b.x)) + padding;
  const maxY = Math.ceil(Math.max(a.y, b.y)) + padding;
  const x = clamp(minX, 0, Math.max(0, bounds.width - 1));
  const y = clamp(minY, 0, Math.max(0, bounds.height - 1));

  return {
    x,
    y,
    width: Math.max(1, clamp(maxX, 0, bounds.width) - x),
    height: Math.max(1, clamp(maxY, 0, bounds.height) - y),
  };
}

export function regionContainsPoint(region: LivewireRegion, point: PointShape): boolean {
  const x = Math.floor(point.x);
  const y = Math.floor(point.y);
  return x >= region.x && y >= region.y && x < region.x + region.width && y < region.y + region.height;
}

export function regionPixelCount(region: LivewireRegion): number {
  return region.width * region.height;
}

export function regionExceedsBudget(region: LivewireRegion, budget = MAX_LIVEWIRE_REGION_PIXELS): boolean {
  return regionPixelCount(region) > budget;
}

function blurSeparablePlane(
  plane: Float32Array,
  scratch: Float32Array,
  haloWidth: number,
  haloHeight: number,
  kernel: Float32Array,
  kernelRadius: number,
): void {
  for (let hy = 0; hy < haloHeight; hy += 1) {
    const row = hy * haloWidth;

    for (let hx = 0; hx < haloWidth; hx += 1) {
      let acc = 0;

      for (let t = -kernelRadius; t <= kernelRadius; t += 1) {
        acc += plane[row + clamp(hx + t, 0, haloWidth - 1)] * kernel[t + kernelRadius];
      }

      scratch[row + hx] = acc;
    }
  }

  for (let hy = 0; hy < haloHeight; hy += 1) {
    const row = hy * haloWidth;

    for (let hx = 0; hx < haloWidth; hx += 1) {
      let acc = 0;

      for (let t = -kernelRadius; t <= kernelRadius; t += 1) {
        acc += scratch[clamp(hy + t, 0, haloHeight - 1) * haloWidth + hx] * kernel[t + kernelRadius];
      }

      plane[row + hx] = acc;
    }
  }
}

/**
 * Builds the gradient-magnitude / gradient-direction map for one region.
 *
 * Luminance is sampled from the *source* with clamp-to-edge, over a halo wide
 * enough that every blurred value the Sobel pass reads is identical to what a
 * full-document pass would produce — that is what makes a windowed path equal
 * the full-document path whenever the path stays inside the window.
 */
export function buildCostMap(
  source: LivewireSource,
  region: LivewireRegion,
  options: LivewireCostMapOptions = {},
): LivewireCostMap {
  const width = Math.max(1, Math.floor(region.width));
  const height = Math.max(1, Math.floor(region.height));
  const originX = Math.floor(region.x);
  const originY = Math.floor(region.y);
  const gradient = new Uint8Array(width * height);
  const direction = new Uint8Array(width * height).fill(DIRECTION_UNDEFINED);
  const kernel = gaussianKernel(options.sigma ?? 1);
  const kernelRadius = (kernel.length - 1) / 2;
  const pad = kernelRadius + 1;
  const haloWidth = width + pad * 2;
  const haloHeight = height + pad * 2;
  const contrastGain = 2 ** ((clamp(options.contrast ?? 50, 0, 100) - 50) / 25);

  const maxX = Math.max(0, source.width - 1);
  const maxY = Math.max(0, source.height - 1);
  const luminance = new Float32Array(haloWidth * haloHeight);
  let hasTransparency = false;

  for (let hy = 0; hy < haloHeight; hy += 1) {
    const sy = clamp(originY - pad + hy, 0, maxY);
    const sourceRow = sy * source.width;
    const haloRow = hy * haloWidth;

    for (let hx = 0; hx < haloWidth; hx += 1) {
      const sx = clamp(originX - pad + hx, 0, maxX);
      const index = (sourceRow + sx) * 4;
      luminance[haloRow + hx] =
        source.data[index] * REC709_R +
        source.data[index + 1] * REC709_G +
        source.data[index + 2] * REC709_B;
      if (source.data[index + 3] < 255) {
        hasTransparency = true;
      }
    }
  }

  const scratch = new Float32Array(haloWidth * haloHeight);
  blurSeparablePlane(luminance, scratch, haloWidth, haloHeight, kernel, kernelRadius);

  let alphaPlane: Float32Array | null = null;
  if (hasTransparency) {
    alphaPlane = new Float32Array(haloWidth * haloHeight);
    for (let hy = 0; hy < haloHeight; hy += 1) {
      const sy = clamp(originY - pad + hy, 0, maxY);
      const sourceRow = sy * source.width;
      const haloRow = hy * haloWidth;

      for (let hx = 0; hx < haloWidth; hx += 1) {
        const sx = clamp(originX - pad + hx, 0, maxX);
        alphaPlane[haloRow + hx] = source.data[(sourceRow + sx) * 4 + 3];
      }
    }
    blurSeparablePlane(alphaPlane, scratch, haloWidth, haloHeight, kernel, kernelRadius);
  }

  const inversePi = 254 / Math.PI;

  for (let y = 0; y < height; y += 1) {
    const haloRow = (y + pad) * haloWidth;
    const outRow = y * width;

    for (let x = 0; x < width; x += 1) {
      const center = haloRow + x + pad;
      const topLeft = luminance[center - haloWidth - 1];
      const top = luminance[center - haloWidth];
      const topRight = luminance[center - haloWidth + 1];
      const left = luminance[center - 1];
      const right = luminance[center + 1];
      const bottomLeft = luminance[center + haloWidth - 1];
      const bottom = luminance[center + haloWidth];
      const bottomRight = luminance[center + haloWidth + 1];
      let gx = topRight + 2 * right + bottomRight - (topLeft + 2 * left + bottomLeft);
      let gy = bottomLeft + 2 * bottom + bottomRight - (topLeft + 2 * top + topRight);
      let raw = Math.sqrt(gx * gx + gy * gy) / SOBEL_NORMALIZATION;

      if (alphaPlane) {
        const aTopLeft = alphaPlane[center - haloWidth - 1];
        const aTop = alphaPlane[center - haloWidth];
        const aTopRight = alphaPlane[center - haloWidth + 1];
        const aLeft = alphaPlane[center - 1];
        const aRight = alphaPlane[center + 1];
        const aBottomLeft = alphaPlane[center + haloWidth - 1];
        const aBottom = alphaPlane[center + haloWidth];
        const aBottomRight = alphaPlane[center + haloWidth + 1];
        const agx = aTopRight + 2 * aRight + aBottomRight - (aTopLeft + 2 * aLeft + aBottomLeft);
        const agy = aBottomLeft + 2 * aBottom + aBottomRight - (aTopLeft + 2 * aTop + aTopRight);
        const alphaRaw = Math.sqrt(agx * agx + agy * agy) / SOBEL_NORMALIZATION;
        if (alphaRaw > raw) {
          raw = alphaRaw;
          gx = agx;
          gy = agy;
        }
      }

      const magnitude = Math.round(clamp(raw * contrastGain, 0, 255));
      const outIndex = outRow + x;
      gradient[outIndex] = magnitude;

      if (magnitude > 0) {
        let angle = Math.atan2(gy, gx);

        if (angle < 0) {
          angle += Math.PI;
        }

        if (angle >= Math.PI) {
          angle -= Math.PI;
        }

        direction[outIndex] = clamp(Math.round(angle * inversePi), 0, 254);
      }
    }
  }

  return { direction, gradient, height, width, x: originX, y: originY };
}

interface LivewireDialResult {
  readonly dist: Uint32Array;
  readonly link: Int8Array;
  readonly seed: PointShape;
}

/**
 * Single-source Dijkstra wavefront from `seed` across `map` using Dial's
 * 4096-bucket lazy circular queue on exact integer costs (0.2-unit scale).
 *
 * Every edge weight lies in `[0, 2204] < 4096`, so active buckets never wrap
 * and each push/pop is O(1) without decrease-key unlinking. Stale entries for
 * already-settled pixels are skipped on pop.
 */
function solveLivewireDial(map: LivewireCostMap, seed: PointShape): LivewireDialResult {
  const { width, height, direction, gradient } = map;
  const count = width * height;
  const dist = new Uint32Array(count);
  dist.fill(INF_DIST);
  const link = new Int8Array(count);
  link.fill(NO_LINK);
  const settled = new Uint8Array(count);

  const seedX = clamp(Math.floor(seed.x) - map.x, 0, width - 1);
  const seedY = clamp(Math.floor(seed.y) - map.y, 0, height - 1);
  const seedIndex = seedY * width + seedX;

  const bucketHead = new Int32Array(DIAL_BUCKETS);
  bucketHead.fill(-1);
  let poolCap = Math.max(64, count + (count >> 1));
  let poolNode = new Int32Array(poolCap);
  let poolNext = new Int32Array(poolCap);
  let poolSize = 0;
  let queuedCount = 0;
  let currentDist = 0;

  const pushLazy = (node: number, candidateDist: number): void => {
    if (poolSize === poolCap) {
      poolCap *= 2;
      const nextNodes = new Int32Array(poolCap);
      nextNodes.set(poolNode);
      poolNode = nextNodes;
      const nextLinks = new Int32Array(poolCap);
      nextLinks.set(poolNext);
      poolNext = nextLinks;
    }
    const slot = candidateDist & DIAL_MASK;
    const entry = poolSize;
    poolSize += 1;
    poolNode[entry] = node;
    poolNext[entry] = bucketHead[slot];
    bucketHead[slot] = entry;
    queuedCount += 1;
  };

  dist[seedIndex] = 0;
  link[seedIndex] = SEED_LINK;
  pushLazy(seedIndex, 0);

  const neighborOffsets = new Int32Array([
    -width,
    -width + 1,
    1,
    width + 1,
    width,
    width - 1,
    -1,
    -width - 1,
  ]);
  const maxInteriorX = width - 1;
  const maxInteriorY = height - 1;

  while (queuedCount > 0) {
    let slot = currentDist & DIAL_MASK;
    let entry = bucketHead[slot];
    while (entry === -1) {
      currentDist += 1;
      slot = currentDist & DIAL_MASK;
      entry = bucketHead[slot];
    }
    bucketHead[slot] = poolNext[entry];
    queuedCount -= 1;

    const node = poolNode[entry];
    if (settled[node]) {
      continue;
    }

    settled[node] = 1;
    const y = (node / width) | 0;
    const x = node - y * width;
    const base = currentDist;
    const fromDirection = direction[node] * 4;
    const dir0 = DIRECTION_INT[fromDirection];
    const dir1 = DIRECTION_INT[fromDirection + 1];
    const dir2 = DIRECTION_INT[fromDirection + 2];
    const dir3 = DIRECTION_INT[fromDirection + 3];

    if (x > 0 && y > 0 && x < maxInteriorX && y < maxInteriorY) {
      for (let index = 0; index < 8; index += 1) {
        const neighbor = node + neighborOffsets[index];
        if (settled[neighbor]) {
          continue;
        }
        const linkClass = LINK_CLASS[index];
        const fromDir = linkClass === 0 ? dir0 : linkClass === 1 ? dir1 : linkClass === 2 ? dir2 : dir3;
        const magnitude = gradient[neighbor];
        const gradTerm = (index & 1) === 1
          ? GRADIENT_DIAGONAL_INT[magnitude]
          : GRADIENT_CARDINAL_INT[magnitude];
        const candidate = base + gradTerm + fromDir + DIRECTION_INT[direction[neighbor] * 4 + linkClass];

        if (candidate < dist[neighbor]) {
          dist[neighbor] = candidate;
          link[neighbor] = index;
          pushLazy(neighbor, candidate);
        }
      }
    } else {
      for (let index = 0; index < 8; index += 1) {
        const nx = x + LINK_OFFSET_X[index];
        const ny = y + LINK_OFFSET_Y[index];
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
          continue;
        }
        const neighbor = ny * width + nx;
        if (settled[neighbor]) {
          continue;
        }
        const linkClass = LINK_CLASS[index];
        const fromDir = linkClass === 0 ? dir0 : linkClass === 1 ? dir1 : linkClass === 2 ? dir2 : dir3;
        const magnitude = gradient[neighbor];
        const gradTerm = (index & 1) === 1
          ? GRADIENT_DIAGONAL_INT[magnitude]
          : GRADIENT_CARDINAL_INT[magnitude];
        const candidate = base + gradTerm + fromDir + DIRECTION_INT[direction[neighbor] * 4 + linkClass];

        if (candidate < dist[neighbor]) {
          dist[neighbor] = candidate;
          link[neighbor] = index;
          pushLazy(neighbor, candidate);
        }
      }
    }
  }

  return { dist, link, seed: { x: map.x + seedX, y: map.y + seedY } };
}

/**
 * Single-source Dijkstra wavefront returning only the incoming-link field
 * needed for `traceLivewirePath`. Used by the worker and interactive preview so
 * neither allocates or transfers the `Float32Array` cumulative-cost plane.
 */
export function computeLivewireLinkField(map: LivewireCostMap, seed: PointShape): LivewireLinkField {
  const solved = solveLivewireDial(map, seed);
  return {
    link: solved.link,
    map: { x: map.x, y: map.y, width: map.width, height: map.height },
    seed: solved.seed,
  };
}

/**
 * Single-source Dijkstra wavefront from `seed` across the whole cost map.
 *
 * Uses Dial's 4096-bucket lazy circular queue on exact integer costs and
 * exposes the cumulative costs in float32 units (`0.2 * intCost`).
 */
export function computeLivewireField(map: LivewireCostMap, seed: PointShape): LivewireField {
  const solved = solveLivewireDial(map, seed);
  const count = solved.dist.length;
  const cost = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const value = solved.dist[i];
    cost[i] = value === INF_DIST ? Number.POSITIVE_INFINITY : value * OMEGA_D;
  }

  return { cost, link: solved.link, map, seed: solved.seed };
}

/**
 * Backtraces the wavefront from `target` to the seed. Returns source-space
 * points ordered seed → target, or an empty array when the target is outside
 * the region or was never reached.
 */
export function traceLivewirePath(field: LivewireLinkField, target: PointShape): PointShape[] {
  const { map } = field;
  const x = Math.floor(target.x) - map.x;
  const y = Math.floor(target.y) - map.y;

  if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
    return [];
  }

  let index = y * map.width + x;

  if (field.link[index] === NO_LINK) {
    return [];
  }

  const reversed: PointShape[] = [];
  // Every pixel is visited at most once, so the region area bounds the walk.
  const limit = map.width * map.height + 1;

  for (let step = 0; step < limit; step += 1) {
    const cy = (index / map.width) | 0;
    const cx = index - cy * map.width;
    reversed.push({ x: map.x + cx, y: map.y + cy });

    const incoming = field.link[index];

    if (incoming === SEED_LINK) {
      reversed.reverse();
      return reversed;
    }

    if (incoming === NO_LINK) {
      return [];
    }

    const px = cx - LINK_OFFSET_X[incoming];
    const py = cy - LINK_OFFSET_Y[incoming];

    if (px < 0 || py < 0 || px >= map.width || py >= map.height) {
      return [];
    }

    index = py * map.width + px;
  }

  return [];
}

/** Convenience: build a wavefront and immediately trace one path through it. */
export function livewirePath(map: LivewireCostMap, seed: PointShape, target: PointShape): PointShape[] {
  return traceLivewirePath(computeLivewireField(map, seed), target);
}

function perpendicularDistance(point: PointShape, start: PointShape, end: PointShape): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared === 0) {
    return Math.hypot(point.x - start.x, point.y - start.y);
  }

  return Math.abs(dy * point.x - dx * point.y + end.x * start.y - end.y * start.x) / Math.sqrt(lengthSquared);
}

/**
 * Douglas–Peucker simplification. A raw livewire trace has one vertex per
 * pixel; decimation shrinks a committed boundary by roughly 9x at a tolerance
 * below the quantization of a pixel-stepping trace (§5.9.5). Iterative — a
 * 12 000-vertex trace would blow a recursive stack.
 */
export function decimatePath(points: readonly PointShape[], tolerance = DEFAULT_DECIMATION_TOLERANCE): PointShape[] {
  if (points.length <= 2 || tolerance <= 0) {
    return points.map((point) => ({ x: point.x, y: point.y }));
  }

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];

  while (stack.length > 0) {
    const segment = stack.pop();

    if (!segment) {
      continue;
    }

    const [first, last] = segment;
    const start = points[first];
    const end = points[last];

    if (!start || !end || last - first < 2) {
      continue;
    }

    let farthest = -1;
    let maxDistance = tolerance;

    for (let index = first + 1; index < last; index += 1) {
      const point = points[index];

      if (!point) {
        continue;
      }

      const distance = perpendicularDistance(point, start, end);

      if (distance > maxDistance) {
        maxDistance = distance;
        farthest = index;
      }
    }

    if (farthest > 0) {
      keep[farthest] = 1;
      stack.push([first, farthest], [farthest, last]);
    }
  }

  const result: PointShape[] = [];

  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];

    if (keep[index] && point) {
      result.push({ x: point.x, y: point.y });
    }
  }

  return result;
}

// ── Off-main-thread livewire worker protocol and host ────────────────────────

export interface LivewireWorkerSourceUpload {
  readonly sourceKey: string;
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
}

export interface LivewireWorkerRequest {
  readonly kind: 'compute';
  readonly requestId: number;
  readonly generation: number;
  readonly sourceKey: string;
  readonly uploadSource: LivewireWorkerSourceUpload | null;
  readonly anchor: PointShape;
  readonly region: LivewireRegion;
  readonly contrast: number;
}

export type LivewireWorkerFailureReason =
  | 'bad-request'
  | 'missing-source'
  | 'over-budget'
  | 'kernel-threw';

export type LivewireWorkerResponse =
  | {
      readonly kind: 'ok';
      readonly requestId: number;
      readonly generation: number;
      readonly region: LivewireRegion;
      readonly seed: PointShape;
      readonly linkBuffer: ArrayBuffer;
    }
  | {
      readonly kind: 'failed';
      readonly requestId: number;
      readonly generation: number;
      readonly reason: LivewireWorkerFailureReason;
    };

export interface LivewireWorkerRunInput {
  readonly sourceKey: string;
  readonly sourcePixels: LivewireSource;
  readonly anchor: PointShape;
  readonly region: LivewireRegion;
  readonly contrast: number;
}

export type LivewireWorkerOutcome =
  | {
      readonly kind: 'ok';
      readonly field: LivewireLinkField;
      readonly uploadedSourceBytes: number;
    }
  | { readonly kind: 'cancelled'; readonly reason: string }
  | { readonly kind: 'failed'; readonly reason: string };

export type LivewireWorkerFactory = () => Worker;

interface PendingLivewireJob {
  readonly requestId: number;
  readonly generation: number;
  readonly region: LivewireRegion;
  readonly uploadedSourceBytes: number;
  readonly settle: (outcome: LivewireWorkerOutcome) => void;
  readonly detach: () => void;
  settled: boolean;
}

function isLivewireRegionShape(value: unknown): value is LivewireRegion {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<LivewireRegion>;
  return Number.isInteger(candidate.x)
    && Number.isInteger(candidate.y)
    && Number.isInteger(candidate.width)
    && Number.isInteger(candidate.height)
    && (candidate.width ?? 0) > 0
    && (candidate.height ?? 0) > 0;
}

function isPointShape(value: unknown): value is PointShape {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<PointShape>;
  return typeof candidate.x === 'number'
    && Number.isFinite(candidate.x)
    && typeof candidate.y === 'number'
    && Number.isFinite(candidate.y);
}

function isLivewireWorkerResponse(value: unknown): value is LivewireWorkerResponse {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<LivewireWorkerResponse>;
  if (!Number.isInteger(candidate.requestId) || !Number.isInteger(candidate.generation)) return false;
  if (candidate.kind === 'failed') return typeof candidate.reason === 'string';
  if (candidate.kind !== 'ok') return false;
  const ok = candidate as Partial<Extract<LivewireWorkerResponse, { kind: 'ok' }>>;
  return isLivewireRegionShape(ok.region)
    && isPointShape(ok.seed)
    && ok.linkBuffer instanceof ArrayBuffer;
}

/**
 * Coordinates the off-main-thread Magnetic Lasso livewire worker.
 *
 * Mirrors `WandSelectWorkerHost`: uploads the source RGBA bytes once per
 * `sourceKey` (without detaching the caller's retained buffer), sends only
 * `{ anchor, region, contrast, requestId }` on subsequent regions, supersedes
 * stale requests by generation/requestId, and receives only the transferred
 * `Int8Array` link field (`<= 1.5 MB`) so `traceLivewirePath` stays synchronous
 * on the main thread.
 */
export class LivewireWorkerHost {
  readonly #createWorker: LivewireWorkerFactory;

  #worker: Worker | null = null;

  #uploadedSourceKey: string | null = null;

  #generation = 0;

  #requestId = 0;

  #pending: PendingLivewireJob | null = null;

  constructor(createWorker: LivewireWorkerFactory) {
    this.#createWorker = createWorker;
  }

  get generation(): number {
    return this.#generation;
  }

  get busy(): boolean {
    return this.#pending !== null;
  }

  get uploadedSourceKey(): string | null {
    return this.#uploadedSourceKey;
  }

  run(
    input: LivewireWorkerRunInput,
    signal?: AbortSignal,
  ): Promise<LivewireWorkerOutcome> {
    if (signal?.aborted) {
      return Promise.resolve({ kind: 'cancelled', reason: 'The livewire solve was cancelled.' });
    }

    if (this.#pending) {
      if (this.#uploadedSourceKey === input.sourceKey) {
        // Supersede in place on the same source so a 24 MP (96 MB) buffer is
        // not re-copied on the main thread; the stale reply is dropped by
        // generation/requestId while the worker retains the uploaded source.
        this.#generation += 1;
        this.#takePending()?.settle({
          kind: 'cancelled',
          reason: 'Superseded by a newer livewire request.',
        });
      } else {
        this.cancel('Superseded by a newer livewire source.');
      }
    }

    const region: LivewireRegion = {
      x: Math.floor(input.region.x),
      y: Math.floor(input.region.y),
      width: Math.max(1, Math.floor(input.region.width)),
      height: Math.max(1, Math.floor(input.region.height)),
    };
    const anchor: PointShape = { x: input.anchor.x, y: input.anchor.y };

    let worker: Worker;
    try {
      worker = this.#worker ?? this.#createWorker();
    } catch {
      return Promise.resolve({
        kind: 'failed',
        reason: 'Could not start the livewire worker.',
      });
    }
    this.#worker = worker;

    const needsUpload = this.#uploadedSourceKey !== input.sourceKey;
    let uploadBuffer: ArrayBuffer | null = null;
    if (needsUpload) {
      const copy = new Uint8Array(input.sourcePixels.data.length);
      copy.set(input.sourcePixels.data);
      uploadBuffer = copy.buffer;
    }

    this.#requestId += 1;
    const requestId = this.#requestId;
    const generation = this.#generation;

    return new Promise<LivewireWorkerOutcome>((resolve) => {
      const onMessage = (event: MessageEvent): void => { this.#onMessage(event); };
      const onError = (): void => { this.#failPending('Could not compute the livewire field.'); };
      const onAbort = (): void => { this.cancel('The livewire solve was cancelled.'); };

      const pending: PendingLivewireJob = {
        requestId,
        generation,
        region,
        uploadedSourceBytes: uploadBuffer ? uploadBuffer.byteLength : 0,
        settled: false,
        settle: resolve,
        detach: () => {
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
          worker.removeEventListener('messageerror', onError);
          signal?.removeEventListener('abort', onAbort);
        },
      };
      this.#pending = pending;

      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.addEventListener('messageerror', onError);
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        if (uploadBuffer) {
          const message: LivewireWorkerRequest = {
            kind: 'compute',
            requestId,
            generation,
            sourceKey: input.sourceKey,
            uploadSource: {
              sourceKey: input.sourceKey,
              width: input.sourcePixels.width,
              height: input.sourcePixels.height,
              pixels: uploadBuffer,
            },
            anchor,
            region,
            contrast: input.contrast,
          };
          worker.postMessage(message, [uploadBuffer]);
          this.#uploadedSourceKey = input.sourceKey;
        } else {
          const message: LivewireWorkerRequest = {
            kind: 'compute',
            requestId,
            generation,
            sourceKey: input.sourceKey,
            uploadSource: null,
            anchor,
            region,
            contrast: input.contrast,
          };
          worker.postMessage(message);
        }
      } catch {
        this.#failPending('Could not compute the livewire field.');
      }
    });
  }

  cancel(reason: string): void {
    this.#generation += 1;
    if (this.#pending) this.#terminate();
    this.#takePending()?.settle({ kind: 'cancelled', reason });
  }

  dispose(): void {
    this.#generation += 1;
    this.#terminate();
    this.#takePending()?.settle({
      kind: 'cancelled',
      reason: 'The livewire solve was cancelled because the session ended.',
    });
  }

  #takePending(): PendingLivewireJob | null {
    const pending = this.#pending;
    this.#pending = null;
    if (!pending || pending.settled) return null;
    pending.settled = true;
    pending.detach();
    return pending;
  }

  #terminate(): void {
    const worker = this.#worker;
    this.#worker = null;
    this.#uploadedSourceKey = null;
    if (!worker) return;
    try { worker.terminate(); } catch { /* already terminated */ }
  }

  #failPending(reason: string): void {
    const pending = this.#takePending();
    if (!pending) return;
    this.#generation += 1;
    this.#terminate();
    pending.settle({ kind: 'failed', reason });
  }

  #onMessage(event: MessageEvent): void {
    const pending = this.#pending;
    if (!pending || pending.settled) return;

    const response: unknown = event.data;
    if (!isLivewireWorkerResponse(response)) return;
    if (response.generation !== this.#generation || response.requestId !== pending.requestId) return;

    this.#takePending();

    if (response.kind === 'failed') {
      if (response.reason === 'missing-source') {
        this.#uploadedSourceKey = null;
      }
      pending.settle({
        kind: 'failed',
        reason: 'Could not compute the livewire field.',
      });
      return;
    }

    const expectedBytes = pending.region.width * pending.region.height;
    if (
      response.region.x !== pending.region.x
      || response.region.y !== pending.region.y
      || response.region.width !== pending.region.width
      || response.region.height !== pending.region.height
      || response.linkBuffer.byteLength !== expectedBytes
    ) {
      pending.settle({
        kind: 'failed',
        reason: 'Could not verify the livewire field output.',
      });
      return;
    }

    pending.settle({
      kind: 'ok',
      field: {
        map: { ...response.region },
        seed: { ...response.seed },
        link: new Int8Array(response.linkBuffer),
      },
      uploadedSourceBytes: pending.uploadedSourceBytes,
    });
  }
}
