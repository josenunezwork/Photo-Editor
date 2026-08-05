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

export interface LivewireField {
  readonly map: LivewireCostMap;
  /** Source-space seed the wavefront started from. */
  readonly seed: PointShape;
  /** Cumulative cost per region pixel; `Infinity` where unreached. */
  readonly cost: Float32Array;
  /** Incoming link index per region pixel; `SEED_LINK` at the seed, `NO_LINK` if unreached. */
  readonly link: Int8Array;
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
 * pixel over regions of up to two megapixels, so every term it needs is a
 * table read rather than arithmetic: `OMEGA_G`/`OMEGA_D`, the sqrt(2) diagonal
 * premium, and the direction LUT are all folded in here once per process.
 */
const GRADIENT_CARDINAL_TERM = new Float64Array(256);
const GRADIENT_DIAGONAL_TERM = new Float64Array(256);
const DIRECTION_TERM = new Float64Array(256 * 4);

for (let value = 0; value < 256; value += 1) {
  const gradientCost = 255 - value;
  GRADIENT_CARDINAL_TERM[value] = gradientCost * OMEGA_G;
  GRADIENT_DIAGONAL_TERM[value] = Math.floor(gradientCost * SQRT2) * OMEGA_G;

  for (let linkClass = 0; linkClass < 4; linkClass += 1) {
    DIRECTION_TERM[value * 4 + linkClass] = directionPenalty(value, linkClass) * OMEGA_D;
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
    }
  }

  const scratch = new Float32Array(haloWidth * haloHeight);

  for (let hy = 0; hy < haloHeight; hy += 1) {
    const row = hy * haloWidth;

    for (let hx = 0; hx < haloWidth; hx += 1) {
      let acc = 0;

      for (let t = -kernelRadius; t <= kernelRadius; t += 1) {
        acc += luminance[row + clamp(hx + t, 0, haloWidth - 1)] * kernel[t + kernelRadius];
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

      luminance[row + hx] = acc;
    }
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
      const gx = topRight + 2 * right + bottomRight - (topLeft + 2 * left + bottomLeft);
      const gy = bottomLeft + 2 * bottom + bottomRight - (topLeft + 2 * top + topRight);
      const raw = Math.sqrt(gx * gx + gy * gy) / SOBEL_NORMALIZATION;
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

/**
 * Single-source Dijkstra wavefront from `seed` across the whole cost map.
 *
 * Frontier is an indexed binary min-heap over typed arrays (no per-pop
 * allocation, no lazy duplicates); the cumulative-cost array doubles as the
 * heap's key array. See the representation note in §5.9.3.
 */
export function computeLivewireField(map: LivewireCostMap, seed: PointShape): LivewireField {
  const { width, height } = map;
  const count = width * height;
  const cost = new Float32Array(count).fill(Number.POSITIVE_INFINITY);
  const link = new Int8Array(count).fill(NO_LINK);
  const seedX = clamp(Math.floor(seed.x) - map.x, 0, width - 1);
  const seedY = clamp(Math.floor(seed.y) - map.y, 0, height - 1);
  const seedIndex = seedY * width + seedX;

  const heap = new Int32Array(count);
  const heapPosition = new Int32Array(count).fill(-1);
  let heapSize = 0;

  const siftUp = (start: number): void => {
    let child = start;

    while (child > 0) {
      const parent = (child - 1) >> 1;
      const childNode = heap[child];
      const parentNode = heap[parent];

      if (cost[childNode] >= cost[parentNode]) {
        break;
      }

      heap[child] = parentNode;
      heapPosition[parentNode] = child;
      heap[parent] = childNode;
      heapPosition[childNode] = parent;
      child = parent;
    }
  };

  const siftDown = (start: number): void => {
    let parent = start;

    for (;;) {
      const left = parent * 2 + 1;

      if (left >= heapSize) {
        break;
      }

      const right = left + 1;
      const smallestChild = right < heapSize && cost[heap[right]] < cost[heap[left]] ? right : left;
      const childNode = heap[smallestChild];
      const parentNode = heap[parent];

      if (cost[childNode] >= cost[parentNode]) {
        break;
      }

      heap[parent] = childNode;
      heapPosition[childNode] = parent;
      heap[smallestChild] = parentNode;
      heapPosition[parentNode] = smallestChild;
      parent = smallestChild;
    }
  };

  const push = (node: number): void => {
    const existing = heapPosition[node];

    if (existing >= 0) {
      siftUp(existing);
      return;
    }

    heap[heapSize] = node;
    heapPosition[node] = heapSize;
    heapSize += 1;
    siftUp(heapSize - 1);
  };

  const pop = (): number => {
    const top = heap[0];
    heapSize -= 1;
    heapPosition[top] = -1;

    if (heapSize > 0) {
      const last = heap[heapSize];
      heap[0] = last;
      heapPosition[last] = 0;
      siftDown(0);
    }

    return top;
  };

  cost[seedIndex] = 0;
  link[seedIndex] = SEED_LINK;
  push(seedIndex);

  const settled = new Uint8Array(count);
  const { direction, gradient } = map;

  while (heapSize > 0) {
    const node = pop();

    if (settled[node]) {
      continue;
    }

    settled[node] = 1;
    const y = (node / width) | 0;
    const x = node - y * width;
    const base = cost[node];
    const fromDirection = direction[node] * 4;
    const interior = x > 0 && y > 0 && x < width - 1 && y < height - 1;

    for (let index = 0; index < 8; index += 1) {
      const nx = x + LINK_OFFSET_X[index];
      const ny = y + LINK_OFFSET_Y[index];

      if (!interior && (nx < 0 || ny < 0 || nx >= width || ny >= height)) {
        continue;
      }

      const neighbor = ny * width + nx;

      if (settled[neighbor]) {
        continue;
      }

      const linkClass = LINK_CLASS[index];
      const magnitude = gradient[neighbor];
      const candidate = base
        + (LINK_DIAGONAL[index] ? GRADIENT_DIAGONAL_TERM[magnitude] : GRADIENT_CARDINAL_TERM[magnitude])
        + DIRECTION_TERM[fromDirection + linkClass]
        + DIRECTION_TERM[direction[neighbor] * 4 + linkClass];

      if (candidate < cost[neighbor]) {
        cost[neighbor] = candidate;
        link[neighbor] = index;
        push(neighbor);
      }
    }
  }

  return { cost, link, map, seed: { x: map.x + seedX, y: map.y + seedY } };
}

/**
 * Backtraces the wavefront from `target` to the seed. Returns source-space
 * points ordered seed → target, or an empty array when the target is outside
 * the region or was never reached.
 */
export function traceLivewirePath(field: LivewireField, target: PointShape): PointShape[] {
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
