import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { PixelRect, Raster } from './layerProgramTypes';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Recovery Contracts and Limits — Opacity fits, hardware islands, inventory results, and processing bounds.
//   2. Raster, Gradient, and Mask Primitives — Linear color, filtering, distance, morphology, and component helpers.
//   3. Blind Ink, Opacity, and Substrate Recovery — Estimates ink and opacity, inverts the observed blend, and forms ink-independent gradients.
//   4. FFT Template Matching — Frequency transforms and normalized, optionally masked correlation.
//   5. Clean Hardware and Periodic Lattice — Detects clean-side centroids and fits a periodic inventory model.
//   6. Hardware Inventory Audit — Matches expected hardware against observed evidence and tracks uncertain sites.
//   7. Recovery Proposal — Returns a bounded candidate using the fitted ink and inventory evidence.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Recovery Contracts and Limits ───────────────────────────────────────────
export interface ThroughInkOpacityFit {
  readonly valid: boolean;
  readonly alphaScalar: number;
  readonly shadowScale: number;
  readonly inkRgb: readonly [number, number, number];
  readonly shadowRgb: readonly [number, number, number];
  readonly medianResidual: number;
  readonly usedFallback: boolean;
  readonly samples: number;
  readonly alphaMap: Float32Array;
  readonly coverMap: Float32Array;
}

export interface ThroughInkHardwareIsland {
  readonly bbox: PixelRect;
  readonly mask: Uint8Array;
  readonly snr: number;
  readonly sourceEnergy: number;
  readonly draftEnergy: number;
  readonly energyRatio: number;
  readonly directionalAlignment: number;
  readonly erased: boolean;
  readonly area: number;
  readonly centroid: readonly [number, number];
}

export interface DuplicateHardwareMatch {
  readonly bbox: PixelRect;
  readonly mask: Uint8Array;
  readonly donorBbox: PixelRect;
  readonly offset: readonly [number, number];
  readonly ncc: number;
  readonly sourceEnergy: number;
  readonly draftEnergy: number;
  readonly area: number;
}

export interface PeriodicHardwareLattice {
  readonly fitted: boolean;
  readonly origin: readonly [number, number];
  readonly dxCol: number;
  readonly dyRow: number;
  readonly residualPx: number;
  readonly matchedDetections: number;
  readonly expectedSites: readonly (readonly [number, number])[];
  readonly missingSites: readonly (readonly [number, number])[];
  readonly extraSites: readonly (readonly [number, number])[];
}

export interface HardwareInventoryAuditStats {
  readonly reached: number;
  readonly triggered: number;
  readonly latticeFitted: number;
  readonly latticeMissing: number;
  readonly erasedCount: number;
  readonly duplicatedCount: number;
  readonly hallucinatedCount: number;
  readonly minEdgeRetention: number;
  readonly adversarialRejected: number;
  /** 1 when the audit could not run within its memory bounds; the result is then refused (fail closed), never admitted. */
  readonly unaudited: number;
  /** Bounded crops the audit ran on: 1 for a raster at or under the single-pass limit, more for a focused tiled run. */
  readonly tiles: number;
  /** Largest crop (pixels) one pass held; never above the single-pass limit. */
  readonly maxTilePixels: number;
  /** Source-visible repeated hardware (on the whole-context lattice) that the draft deleted. */
  readonly latticeRemoved: number;
  /** Draft hardware added on a lattice site the source showed blank (not under the mark). */
  readonly latticeAdded: number;
  /** New compact hardware the draft drew over an opaque occluder with no lattice support (included in hallucinatedCount). */
  readonly opaqueInvented: number;
  /** New round parts left out of opaqueInvented because the source shows their rim beside the mark. */
  readonly opaqueCompleted: number;
}

export interface HardwareInventoryAudit {
  readonly admitted: boolean;
  readonly opacityFit: ThroughInkOpacityFit;
  readonly invertedRgb: Float32Array;
  readonly erasedIslands: readonly ThroughInkHardwareIsland[];
  readonly intactIslands: readonly ThroughInkHardwareIsland[];
  readonly duplicatedMatches: readonly DuplicateHardwareMatch[];
  readonly lattice: PeriodicHardwareLattice;
  readonly hallucinatedCount: number;
  readonly stats: HardwareInventoryAuditStats;
}

export interface ThroughInkHardwareInput {
  readonly source: Raster;
  readonly draft: Raster;
  readonly authorizedWriteMask: Uint8Array;
  readonly overlayMask: Uint8Array;
  readonly protectedMask?: Uint8Array;
  readonly inkRgb?: readonly [number, number, number];
  readonly shadowRgb?: readonly [number, number, number];
  readonly cohortOpacity?: number;
  readonly cleanCentroids?: readonly (readonly [number, number])[];
  readonly snrThreshold?: number;
  readonly erasureRatio?: number;
  readonly nccThreshold?: number;
  /**
   * The mark's own pixels when the caller knows them (a site under the mark may legitimately gain lattice hardware);
   * defaults to overlayMask. An all-zero core treats every written site as visible in the source.
   */
  readonly markCore?: Uint8Array;
  /**
   * The whole frame this raster was cropped from, with the crop's offset, so periodic hardware outside a tight crop
   * still defines the lattice (clean centroids are then detected on the frame minus the crop's write area).
   */
  readonly fullFrameContext?: Readonly<{ raster: Raster; x: number; y: number }>;
  /**
   * False: summary audit for callers that only read verdicts and counts (alphaMap, coverMap, invertedRgb and island
   * masks come back empty). Default true keeps full-raster outputs, which caps a tiled audit at MAX_RETAINED_AUDIT_PIXELS.
   */
  readonly retainRasters?: boolean;
  /**
   * True: a new round part over an opaque mark is not counted as invented when the source shows enough of its rim beside
   * the mark to fix its place and size, and the draft closes exactly that circle (`completesVisibleRound`).
   */
  readonly acceptVisibleCompletions?: boolean;
}

export interface ThroughInkRecoveryCandidate {
  readonly raster: Raster;
  readonly restoredMask: Uint8Array;
  readonly erasedMask: Uint8Array;
  readonly duplicatedMask: Uint8Array;
  readonly pixelsRestored: number;
}

const DEFAULT_COHORT_OPACITY = 0.64;
const DEFAULT_SHADOW_RGB: readonly [number, number, number] = [0, 0, 0];
const DEFAULT_SNR_THRESHOLD = 4.5;
const DEFAULT_ERASURE_RATIO = 0.45;
const DEFAULT_NCC_THRESHOLD = 0.78;
const MAX_THROUGH_INK_PIXELS = 262_144;
/** Focused/tiled audit: each crop's core plus its context pad stays within MAX_THROUGH_INK_PIXELS (512 x 512). */
const AUDIT_TILE_CORE = 384;
const AUDIT_TILE_PAD = 64;
/** Beyond this many crops the audit refuses (fail closed) rather than run unbounded. */
const MAX_AUDIT_TILES = 64;
/** Full-raster outputs (20 bytes per pixel) are only materialised up to this size; summary audits have no cap. */
const MAX_RETAINED_AUDIT_PIXELS = 4_194_304;
/** Clean-centroid detection crops for lattice context (core plus a pad wider than the 85 px component limit). */
const CONTEXT_TILE_CORE = 768;
const CONTEXT_TILE_PAD = 96;
/** Context margin around the write area searched for repeated clean hardware when no full frame is given. */
const LATTICE_CONTEXT_MARGIN = 256;
/** Hardware centroid matching tolerance between source and draft, and the on-lattice site tolerance. */
const HARDWARE_MATCH_PX = 6;
const LATTICE_SITE_PX = 7.5;

// ── 2. Raster, Gradient, and Mask Primitives ───────────────────────────────────
function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function quantile(values: Float32Array | number[], length: number, q: number): number {
  if (length <= 0) return 0;
  const copy = new Float32Array(length);
  for (let i = 0; i < length; i++) copy[i] = values[i]!;
  copy.sort();
  const pos = clamp(q, 0, 1) * (length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(length - 1, lo + 1);
  const frac = pos - lo;
  return copy[lo]! * (1 - frac) + copy[hi]! * frac;
}

function lumaPlaneFromRgba(data: Uint8Array, size: number): Float32Array {
  const out = new Float32Array(size);
  for (let p = 0; p < size; p++) {
    const i = p * 4;
    out[p] = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
  }
  return out;
}

function lumaPlaneFromRgbFloat(rgb: Float32Array, size: number): Float32Array {
  const out = new Float32Array(size);
  for (let p = 0; p < size; p++) {
    const i = p * 3;
    out[p] = 0.299 * rgb[i]! + 0.587 * rgb[i + 1]! + 0.114 * rgb[i + 2]!;
  }
  return out;
}

function sobelSingleChannel(plane: Float32Array, width: number, height: number): { gx: Float32Array; gy: Float32Array } {
  const size = width * height;
  const gx = new Float32Array(size);
  const gy = new Float32Array(size);
  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y + 1 < height ? y + 1 : height - 1;
    const rowM = ym * width;
    const row0 = y * width;
    const rowP = yp * width;
    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < width ? x + 1 : width - 1;
      const tl = plane[rowM + xm]!;
      const tc = plane[rowM + x]!;
      const tr = plane[rowM + xp]!;
      const ml = plane[row0 + xm]!;
      const mr = plane[row0 + xp]!;
      const bl = plane[rowP + xm]!;
      const bc = plane[rowP + x]!;
      const br = plane[rowP + xp]!;
      const idx = row0 + x;
      gx[idx] = ((tr - tl) + 2 * (mr - ml) + (br - bl)) * 0.25;
      gy[idx] = ((bl - tl) + 2 * (bc - tc) + (br - tr)) * 0.25;
    }
  }
  return { gx, gy };
}

function rgbGradients(rgb: Float32Array, width: number, height: number): { gx: Float32Array; gy: Float32Array; mag: Float32Array } {
  const size = width * height;
  const gx = new Float32Array(size * 3);
  const gy = new Float32Array(size * 3);
  const mag = new Float32Array(size);
  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y + 1 < height ? y + 1 : height - 1;
    const rowM = ym * width;
    const row0 = y * width;
    const rowP = yp * width;
    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < width ? x + 1 : width - 1;
      const p = row0 + x;
      const o = p * 3;
      const iTL = (rowM + xm) * 3;
      const iTC = (rowM + x) * 3;
      const iTR = (rowM + xp) * 3;
      const iML = (row0 + xm) * 3;
      const iMR = (row0 + xp) * 3;
      const iBL = (rowP + xm) * 3;
      const iBC = (rowP + x) * 3;
      const iBR = (rowP + xp) * 3;
      let sumSq = 0;
      for (let c = 0; c < 3; c++) {
        const dx = ((rgb[iTR + c]! - rgb[iTL + c]!) + 2 * (rgb[iMR + c]! - rgb[iML + c]!) + (rgb[iBR + c]! - rgb[iBL + c]!)) * 0.25;
        const dy = ((rgb[iBL + c]! - rgb[iTL + c]!) + 2 * (rgb[iBC + c]! - rgb[iTC + c]!) + (rgb[iBR + c]! - rgb[iTR + c]!)) * 0.25;
        gx[o + c] = dx;
        gy[o + c] = dy;
        sumSq += dx * dx + dy * dy;
      }
      mag[p] = Math.sqrt(sumSq);
    }
  }
  return { gx, gy, mag };
}

function rgbaToRgbFloat(data: Uint8Array, size: number): Float32Array {
  const out = new Float32Array(size * 3);
  for (let p = 0; p < size; p++) {
    const i = p * 4;
    const o = p * 3;
    out[o] = data[i]!;
    out[o + 1] = data[i + 1]!;
    out[o + 2] = data[i + 2]!;
  }
  return out;
}

function gaussianKernel1d(sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;
  const inv2s2 = 1 / (2 * sigma * sigma);
  for (let k = -radius; k <= radius; k++) {
    const w = Math.exp(-k * k * inv2s2);
    kernel[k + radius] = w;
    sum += w;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] = kernel[i]! / sum;
  return kernel;
}

function gaussianBlurSingle(plane: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const kernel = gaussianKernel1d(sigma);
  const radius = (kernel.length - 1) >> 1;
  const tmp = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = clamp(x + k, 0, width - 1);
        acc += plane[row + sx]! * kernel[k + radius]!;
      }
      tmp[row + x] = acc;
    }
  }
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sy = clamp(y + k, 0, height - 1);
        acc += tmp[sy * width + x]! * kernel[k + radius]!;
      }
      out[row + x] = acc;
    }
  }
  return out;
}

function gaussianBlurRgb(rgb: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const kernel = gaussianKernel1d(sigma);
  const radius = (kernel.length - 1) >> 1;
  const tmp = new Float32Array(width * height * 3);
  const out = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = clamp(x + k, 0, width - 1);
        const o = (row + sx) * 3;
        const w = kernel[k + radius]!;
        r += rgb[o]! * w;
        g += rgb[o + 1]! * w;
        b += rgb[o + 2]! * w;
      }
      const d = (row + x) * 3;
      tmp[d] = r;
      tmp[d + 1] = g;
      tmp[d + 2] = b;
    }
  }
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0;
      for (let k = -radius; k <= radius; k++) {
        const sy = clamp(y + k, 0, height - 1);
        const o = (sy * width + x) * 3;
        const w = kernel[k + radius]!;
        r += tmp[o]! * w;
        g += tmp[o + 1]! * w;
        b += tmp[o + 2]! * w;
      }
      const d = (row + x) * 3;
      out[d] = r;
      out[d + 1] = g;
      out[d + 2] = b;
    }
  }
  return out;
}

function medianFilterSingle(plane: Float32Array, width: number, height: number, size: 3 | 5): Float32Array {
  const radius = size >> 1;
  const out = new Float32Array(width * height);
  const buf = new Float32Array(size * size);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let n = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        const sy = clamp(y + dy, 0, height - 1) * width;
        for (let dx = -radius; dx <= radius; dx++) {
          buf[n++] = plane[sy + clamp(x + dx, 0, width - 1)]!;
        }
      }
      buf.sort();
      out[y * width + x] = buf[n >> 1]!;
    }
  }
  return out;
}

/** Exact 2D Euclidean nearest-anchor index transform via Felzenszwalb-Huttenlocher 1D parabolic lower envelopes. */
function nearestValidPixelIndices(invalid: Uint8Array, width: number, height: number): Int32Array {
  const size = width * height;
  const inf = 1e12;
  const f = new Float64Array(size);
  const colDist = new Float64Array(size);
  const colY = new Int32Array(size);
  const out = new Int32Array(size);
  for (let p = 0; p < size; p++) f[p] = invalid[p] ? inf : 0;

  const maxDim = Math.max(width, height);
  const v = new Int32Array(maxDim);
  const z = new Float64Array(maxDim + 1);
  const line = new Float64Array(maxDim);

  // Vertical pass: for each column x, compute nearest valid y and squared vertical distance.
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) line[y] = f[y * width + x]!;
    let k = 0;
    v[0] = 0;
    z[0] = -inf;
    z[1] = inf;
    for (let q = 1; q < height; q++) {
      let s = ((line[q]! + q * q) - (line[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      while (s <= z[k]!) {
        k--;
        s = ((line[q]! + q * q) - (line[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = inf;
    }
    let idx = 0;
    for (let q = 0; q < height; q++) {
      while (z[idx + 1]! < q) idx++;
      const bestY = v[idx]!;
      const p = q * width + x;
      colDist[p] = (q - bestY) * (q - bestY) + line[bestY]!;
      colY[p] = bestY;
    }
  }

  // Horizontal pass: for each row y, combine vertical distances with squared horizontal offset.
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) line[x] = colDist[row + x]!;
    let k = 0;
    v[0] = 0;
    z[0] = -inf;
    z[1] = inf;
    for (let q = 1; q < width; q++) {
      let s = ((line[q]! + q * q) - (line[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      while (s <= z[k]!) {
        k--;
        s = ((line[q]! + q * q) - (line[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = inf;
    }
    let idx = 0;
    for (let q = 0; q < width; q++) {
      while (z[idx + 1]! < q) idx++;
      const bestX = v[idx]!;
      const bestY = colY[row + bestX]!;
      out[row + q] = bestY * width + bestX;
    }
  }
  return out;
}

function binaryErodeCross(mask: Uint8Array, width: number, height: number, iterations: number): Uint8Array {
  let cur = mask.slice();
  for (let it = 0; it < iterations; it++) {
    const next = new Uint8Array(cur.length);
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const p = row + x;
        if (!cur[p]) continue;
        const ok = (x === 0 || cur[p - 1])
          && (x + 1 === width || cur[p + 1])
          && (y === 0 || cur[p - width])
          && (y + 1 === height || cur[p + width]);
        if (ok) next[p] = 1;
      }
    }
    cur = next;
  }
  return cur;
}

function binaryDilateCross(mask: Uint8Array, width: number, height: number, iterations: number): Uint8Array {
  let cur = mask.slice();
  for (let it = 0; it < iterations; it++) {
    const next = cur.slice();
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const p = row + x;
        if (!cur[p]) continue;
        if (x > 0) next[p - 1] = 1;
        if (x + 1 < width) next[p + 1] = 1;
        if (y > 0) next[p - width] = 1;
        if (y + 1 < height) next[p + width] = 1;
      }
    }
    cur = next;
  }
  return cur;
}

function binaryCloseSquare(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const dilated = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      for (let ny = y0; ny <= y1; ny++) {
        dilated.fill(1, ny * width + x0, ny * width + x1 + 1);
      }
    }
  }
  const closed = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let all = true;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      for (let ny = y0; ny <= y1 && all; ny++) {
        const row = ny * width;
        for (let nx = x0; nx <= x1; nx++) {
          if (!dilated[row + nx]) {
            all = false;
            break;
          }
        }
      }
      if (all) closed[y * width + x] = 1;
    }
  }
  return closed;
}

function labelComponents4(mask: Uint8Array, width: number, height: number): { labels: Int32Array; count: number; boxes: PixelRect[]; sizes: number[] } {
  const size = width * height;
  const labels = new Int32Array(size);
  const queue = new Int32Array(size);
  const boxes: PixelRect[] = [];
  const sizes: number[] = [];
  let count = 0;
  for (let start = 0; start < size; start++) {
    if (!mask[start] || labels[start]) continue;
    count++;
    let head = 0, tail = 0;
    queue[tail++] = start;
    labels[start] = count;
    let x0 = width, y0 = height, x1 = 0, y1 = 0;
    while (head < tail) {
      const p = queue[head++]!;
      const x = p % width;
      const y = (p - x) / width;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = count; queue[tail++] = p - 1; }
      if (x + 1 < width && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = count; queue[tail++] = p + 1; }
      if (y > 0 && mask[p - width] && !labels[p - width]) { labels[p - width] = count; queue[tail++] = p - width; }
      if (y + 1 < height && mask[p + width] && !labels[p + width]) { labels[p + width] = count; queue[tail++] = p + width; }
    }
    boxes.push({ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 });
    sizes.push(tail);
  }
  return { labels, count, boxes, sizes };
}

function rgbChromaNorm(rgb: readonly [number, number, number]): number {
  const mean = (rgb[0] + rgb[1] + rgb[2]) / 3;
  return Math.hypot(rgb[0] - mean, rgb[1] - mean, rgb[2] - mean);
}

function rgbChromaDelta(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  const ma = (a[0] + a[1] + a[2]) / 3;
  const mb = (b[0] + b[1] + b[2]) / 3;
  return Math.hypot((a[0] - ma) - (b[0] - mb), (a[1] - ma) - (b[1] - mb), (a[2] - ma) - (b[2] - mb));
}

function inkChromaUnit(inkRgb: readonly [number, number, number]): readonly [number, number, number] | null {
  const mean = (inkRgb[0] + inkRgb[1] + inkRgb[2]) / 3;
  const c0 = inkRgb[0] - mean;
  const c1 = inkRgb[1] - mean;
  const c2 = inkRgb[2] - mean;
  const norm = Math.hypot(c0, c1, c2);
  if (norm < 12) return null;
  return [c0 / norm, c1 / norm, c2 / norm];
}

function nearestCleanSubstrate(rgb: Float32Array, unknown: Uint8Array, width: number, height: number): Float32Array {
  const size = width * height;
  let anyUnknown = false;
  let anyClean = false;
  for (let p = 0; p < size; p++) {
    if (unknown[p]) anyUnknown = true;
    else anyClean = true;
  }
  if (!anyUnknown || !anyClean) return rgb.slice();
  const indices = nearestValidPixelIndices(unknown, width, height);
  const filled = new Float32Array(size * 3);
  for (let p = 0; p < size; p++) {
    const srcP = indices[p]! * 3;
    const dstP = p * 3;
    filled[dstP] = rgb[srcP]!;
    filled[dstP + 1] = rgb[srcP + 1]!;
    filled[dstP + 2] = rgb[srcP + 2]!;
  }
  const smoothed = gaussianBlurRgb(filled, width, height, 2.0);
  const out = rgb.slice();
  for (let p = 0; p < size; p++) {
    if (!unknown[p]) continue;
    const o = p * 3;
    out[o] = smoothed[o]!;
    out[o + 1] = smoothed[o + 1]!;
    out[o + 2] = smoothed[o + 2]!;
  }
  return out;
}
// ── 3. Blind Ink, Opacity, and Substrate Recovery ──────────────────────────────

/** Excess (8-bit levels) beyond the gamut that sensor noise, JPEG ringing and a specular edge cannot explain. */
const IMPOSSIBLE_TRANSMISSION_EXCESS = 40;
const MAX_IMPOSSIBLE_TRANSMISSION_SHARE = 0.05;

/** Share of the mark whose through-ink inversion lands far outside [0, 255]: physically impossible for translucent ink. */
export function impossibleTransmissionShare(
  srcRgb: Float32Array,
  mark: Uint8Array,
  alpha: number,
  ink: readonly [number, number, number],
): number {
  const transmit = Math.max(1 - alpha, 0.12);
  let total = 0, impossible = 0;
  for (let p = 0; p < mark.length; p++) {
    if (!mark[p]) continue;
    total++;
    for (let c = 0; c < 3; c++) {
      const clean = (srcRgb[p * 3 + c]! - alpha * ink[c]!) / transmit;
      if (clean < -IMPOSSIBLE_TRANSMISSION_EXCESS || clean > 255 + IMPOSSIBLE_TRANSMISSION_EXCESS) { impossible++; break; }
    }
  }
  return total ? impossible / total : 0;
}

/**
 * Estimate translucent ink colour and peak opacity blindly from (source, draft, overlayMask)
 * using shadow-invariant deviation from scalar darkening and two-pass Tukey-biweight IRLS.
 */
function estimateBlindInkAndAlpha(
  srcRgb: Float32Array,
  drfRgb: Float32Array,
  overlayWritable: Uint8Array,
  width: number,
  height: number,
  explicitInk?: readonly [number, number, number],
  cohortOpacity = DEFAULT_COHORT_OPACITY,
): { valid: boolean; alphaScalar: number; inkRgb: readonly [number, number, number]; medianResidual: number; usedFallback: boolean; samples: number } {
  const size = width * height;
  if (explicitInk) {
    return { valid: true, alphaScalar: clamp(cohortOpacity, 0.25, 0.85), inkRgb: explicitInk, medianResidual: 1.5, usedFallback: false, samples: 0 };
  }
  // Separate chromatic/additive ink from cast drop shadow via residual orthogonal to scalar darkening I ≈ s * B.
  const inkRegion = new Uint8Array(size);
  let inkRegionCount = 0;
  for (let p = 0; p < size; p++) {
    if (!overlayWritable[p]) continue;
    const o = p * 3;
    const sr = srcRgb[o]!, sg = srcRgb[o + 1]!, sb = srcRgb[o + 2]!;
    const br = drfRgb[o]!, bg = drfRgb[o + 1]!, bb = drfRgb[o + 2]!;
    const bSq = br * br + bg * bg + bb * bb;
    const s = clamp((sr * br + sg * bg + sb * bb) / Math.max(bSq, 1), 0, 1);
    const rx = sr - s * br, ry = sg - s * bg, rz = sb - s * bb;
    if (Math.hypot(rx, ry, rz) >= 18) {
      inkRegion[p] = 1;
      inkRegionCount++;
    }
  }
  if (inkRegionCount < 24) {
    return { valid: false, alphaScalar: 0, inkRgb: [0, 0, 0], medianResidual: 99, usedFallback: true, samples: 0 };
  }

  let core = binaryErodeCross(inkRegion, width, height, 2);
  let coreCount = 0;
  for (let p = 0; p < size; p++) if (core[p]) coreCount++;
  if (coreCount < 24) {
    core = binaryErodeCross(inkRegion, width, height, 1);
    coreCount = 0;
    for (let p = 0; p < size; p++) if (core[p]) coreCount++;
  }
  if (coreCount < 16) {
    return { valid: false, alphaScalar: 0, inkRgb: [0, 0, 0], medianResidual: 99, usedFallback: true, samples: 0 };
  }

  const gs = rgbGradients(srcRgb, width, height).mag;
  const gd = rgbGradients(drfRgb, width, height).mag;
  const makeSmooth = (mask: Uint8Array): Uint8Array => {
    const smooth = new Uint8Array(size);
    let cnt = 0;
    for (let p = 0; p < size; p++) {
      if (mask[p] && gs[p]! < 20 && gd[p]! < 20) {
        smooth[p] = 1;
        cnt++;
      }
    }
    return cnt >= 24 ? smooth : mask;
  };

  type FitAttempt =
    | { status: 'ok'; alpha: number; ink: readonly [number, number, number]; medianResidual: number; samples: number }
    | { status: 'opaque'; alpha: number }
    | { status: 'low-var'; aMin: number; bm0: readonly [number, number, number]; im0: readonly [number, number, number]; samples: number };

  const irlsFit = (mask: Uint8Array): FitAttempt => {
    const idxList: number[] = [];
    for (let p = 0; p < size; p++) if (mask[p]) idxList.push(p);
    const n = idxList.length;
    if (n < 16) return { status: 'low-var', aMin: 0.35, bm0: [128, 128, 128], im0: [128, 128, 128], samples: n };

    const bChan = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    const iChan = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    for (let k = 0; k < n; k++) {
      const o = idxList[k]! * 3;
      for (let c = 0; c < 3; c++) {
        bChan[c]![k] = drfRgb[o + c]!;
        iChan[c]![k] = srcRgb[o + c]!;
      }
    }
    const bm0: [number, number, number] = [
      quantile(bChan[0]!, n, 0.5),
      quantile(bChan[1]!, n, 0.5),
      quantile(bChan[2]!, n, 0.5),
    ];
    const im0: [number, number, number] = [
      quantile(iChan[0]!, n, 0.5),
      quantile(iChan[1]!, n, 0.5),
      quantile(iChan[2]!, n, 0.5),
    ];
    // Gamut lower bound on alpha so O = B + (I - B) / alpha stays inside [0, 255]^3.
    let aMin = 0.15;
    for (let c = 0; c < 3; c++) {
      if (im0[c]! > bm0[c]! + 1) aMin = Math.max(aMin, (im0[c]! - bm0[c]!) / Math.max(255 - bm0[c]!, 1));
      else if (im0[c]! < bm0[c]! - 1) aMin = Math.max(aMin, (bm0[c]! - im0[c]!) / Math.max(bm0[c]!, 1));
    }
    aMin = clamp(aMin, 0.15, 0.88);

    // Seed Tukey biweight weights before iteration 0 so erased structures inside the core do not pull initial OLS.
    let T = 1 - Math.max(aMin, cohortOpacity);
    const bVec = [im0[0] - T * bm0[0], im0[1] - T * bm0[1], im0[2] - T * bm0[2]];
    const resid = new Float32Array(n);
    const weights = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const r0 = iChan[0]![k]! - (T * bChan[0]![k]! + bVec[0]!);
      const r1 = iChan[1]![k]! - (T * bChan[1]![k]! + bVec[1]!);
      const r2 = iChan[2]![k]! - (T * bChan[2]![k]! + bVec[2]!);
      resid[k] = Math.hypot(r0, r1, r2);
    }
    const c0 = Math.max(12, 3 * quantile(resid, n, 0.5));
    for (let k = 0; k < n; k++) {
      const u = resid[k]! / Math.max(c0, 1e-6);
      weights[k] = u < 1 ? (1 - u * u) * (1 - u * u) : 0;
    }

    for (let it = 0; it < 12; it++) {
      let ws = 0;
      let bmR = 0, bmG = 0, bmB = 0;
      let imR = 0, imG = 0, imB = 0;
      for (let k = 0; k < n; k++) {
        const w = weights[k]!;
        if (w <= 0) continue;
        ws += w;
        bmR += w * bChan[0]![k]!;
        bmG += w * bChan[1]![k]!;
        bmB += w * bChan[2]![k]!;
        imR += w * iChan[0]![k]!;
        imG += w * iChan[1]![k]!;
        imB += w * iChan[2]![k]!;
      }
      if (ws < 16) return { status: 'low-var', aMin, bm0, im0, samples: n };
      bmR /= ws; bmG /= ws; bmB /= ws;
      imR /= ws; imG /= ws; imB /= ws;
      let varB = 0, covBI = 0;
      for (let k = 0; k < n; k++) {
        const w = weights[k]!;
        if (w <= 0) continue;
        const db0 = bChan[0]![k]! - bmR, db1 = bChan[1]![k]! - bmG, db2 = bChan[2]![k]! - bmB;
        const di0 = iChan[0]![k]! - imR, di1 = iChan[1]![k]! - imG, di2 = iChan[2]![k]! - imB;
        varB += w * (db0 * db0 + db1 * db1 + db2 * db2);
        covBI += w * (db0 * di0 + db1 * di1 + db2 * di2);
      }
      if (varB < ws * 3 * 16) return { status: 'low-var', aMin, bm0, im0, samples: n };
      T = clamp(covBI / varB, 0, 1 - aMin);
      bVec[0] = imR - T * bmR;
      bVec[1] = imG - T * bmG;
      bVec[2] = imB - T * bmB;
      const activeResid: number[] = [];
      for (let k = 0; k < n; k++) {
        const r0 = iChan[0]![k]! - (T * bChan[0]![k]! + bVec[0]!);
        const r1 = iChan[1]![k]! - (T * bChan[1]![k]! + bVec[1]!);
        const r2 = iChan[2]![k]! - (T * bChan[2]![k]! + bVec[2]!);
        const r = Math.hypot(r0, r1, r2);
        resid[k] = r;
        if (weights[k]! > 0.1) activeResid.push(r);
      }
      const mad = activeResid.length >= 8 ? quantile(activeResid, activeResid.length, 0.5) : quantile(resid, n, 0.5);
      const cut = Math.max(5, 3.5 * mad);
      for (let k = 0; k < n; k++) {
        const u = resid[k]! / Math.max(cut, 1e-6);
        weights[k] = u < 1 ? (1 - u * u) * (1 - u * u) : 0;
      }
    }

    const alpha = 1 - T;
    if (alpha > 0.88) return { status: 'opaque', alpha };
    const inkRaw: [number, number, number] = [
      bVec[0]! / Math.max(alpha, 0.15),
      bVec[1]! / Math.max(alpha, 0.15),
      bVec[2]! / Math.max(alpha, 0.15),
    ];
    if (inkRaw.some(v => v < -10 || v > 265)) return { status: 'low-var', aMin, bm0, im0, samples: n };

    const inlierResid: number[] = [];
    let meanI0 = 0, meanI1 = 0, meanI2 = 0;
    for (let k = 0; k < n; k++) {
      if (weights[k]! <= 0.1) continue;
      inlierResid.push(resid[k]!);
      meanI0 += iChan[0]![k]!;
      meanI1 += iChan[1]![k]!;
      meanI2 += iChan[2]![k]!;
    }
    const inlierCount = inlierResid.length;
    if (inlierCount < 16) return { status: 'low-var', aMin, bm0, im0, samples: n };
    meanI0 /= inlierCount; meanI1 /= inlierCount; meanI2 /= inlierCount;
    let ssRes = 0, ssTot = 0;
    for (let k = 0; k < n; k++) {
      if (weights[k]! <= 0.1) continue;
      ssRes += resid[k]! * resid[k]!;
      const di0 = iChan[0]![k]! - meanI0, di1 = iChan[1]![k]! - meanI1, di2 = iChan[2]![k]! - meanI2;
      ssTot += di0 * di0 + di1 * di1 + di2 * di2;
    }
    if (ssTot > 1e-3 && 1 - ssRes / ssTot < 0.85) return { status: 'low-var', aMin, bm0, im0, samples: n };

    return {
      status: 'ok',
      alpha,
      ink: [clamp(inkRaw[0], 0, 255), clamp(inkRaw[1], 0, 255), clamp(inkRaw[2], 0, 255)],
      medianResidual: quantile(inlierResid, inlierCount, 0.5),
      samples: inlierCount,
    };
  };

  // Verify an (alpha, inkRgb) hypothesis across the entire inkRegion (not just the trimmed subset).
  // A poisoned regression (e.g. from a wide broken rail or tone step) fails consistency across clean ink pixels.
  const medianInkRegionResidual = (alpha: number, ink: readonly [number, number, number]): { medRes: number; medU: number } => {
    const resList: number[] = [];
    const uList: number[] = [];
    const invA = 1 / Math.max(alpha, 0.15);
    for (let p = 0; p < size; p++) {
      if (!inkRegion[p]) continue;
      const o = p * 3;
      const br = drfRgb[o]!, bg = drfRgb[o + 1]!, bb = drfRgb[o + 2]!;
      const sr = srcRgb[o]!, sg = srcRgb[o + 1]!, sb = srcRgb[o + 2]!;
      const ar = ink[0] - br, ag = ink[1] - bg, ab = ink[2] - bb;
      const a00 = ar * ar + ag * ag + ab * ab;
      if (a00 <= 3 * 256) continue;
      const dr = sr - br, dg = sg - bg, db = sb - bb;
      const u = clamp((ar * dr + ag * dg + ab * db) / a00, 0, 0.92);
      const pr = br + u * ar, pg = bg + u * ag, pb = bb + u * ab;
      resList.push(Math.max(Math.abs(sr - pr), Math.abs(sg - pg), Math.abs(sb - pb)));
      if (core[p] && u >= 0.25) uList.push(u);
    }
    const medRes = resList.length >= 16 ? quantile(resList, resList.length, 0.5) : 99;
    const medU = uList.length >= 16 ? quantile(uList, uList.length, 0.5) : alpha;
    // Reject if implied ink color is out-of-range or inconsistent with core opacity.
    return { medRes: Number.isFinite(invA) ? medRes : 99, medU };
  };

  // Fallback candidate from clean exterior boundary pairs (source inside ink vs adjacent clean source outside overlay),
  // which is completely independent of any damage present in draft.
  const boundaryCandidate = (): { alpha: number; ink: readonly [number, number, number]; medRes: number; samples: number } | null => {
    const bList: [number, number, number][] = [];
    const iList: [number, number, number][] = [];
    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const p = row + x;
        if (!core[p]) continue;
        // Look up to 3 px away for an uncontaminated clean anchor outside overlayWritable.
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          for (let step = 1; step <= 4; step++) {
            const nx = x + dx * step, ny = y + dy * step;
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;
            const q = ny * width + nx;
            if (!overlayWritable[q]) {
              const qo = q * 3, po = p * 3;
              bList.push([srcRgb[qo]!, srcRgb[qo + 1]!, srcRgb[qo + 2]!]);
              iList.push([srcRgb[po]!, srcRgb[po + 1]!, srcRgb[po + 2]!]);
              break;
            }
          }
        }
      }
    }
    const n = bList.length;
    if (n < 24) return null;
    const bMean = [0, 0, 0], iMean = [0, 0, 0];
    for (let k = 0; k < n; k++) {
      for (let c = 0; c < 3; c++) {
        bMean[c] = bMean[c]! + bList[k]![c]!;
        iMean[c] = iMean[c]! + iList[k]![c]!;
      }
    }
    for (let c = 0; c < 3; c++) { bMean[c] = bMean[c]! / n; iMean[c] = iMean[c]! / n; }
    let varB = 0, covBI = 0;
    for (let k = 0; k < n; k++) {
      for (let c = 0; c < 3; c++) {
        const db = bList[k]![c]! - bMean[c]!;
        const di = iList[k]![c]! - iMean[c]!;
        varB += db * db;
        covBI += db * di;
      }
    }
    if (varB < n * 3 * 100) return null;
    const T = clamp(covBI / varB, 0, 0.85);
    const alpha = 1 - T;
    if (alpha < 0.2 || alpha > 0.88) return null;
    const ink: [number, number, number] = [
      (iMean[0]! - T * bMean[0]!) / alpha,
      (iMean[1]! - T * bMean[1]!) / alpha,
      (iMean[2]! - T * bMean[2]!) / alpha,
    ];
    if (ink.some(v => v < -10 || v > 265)) return null;
    const clampedInk: [number, number, number] = [clamp(ink[0], 0, 255), clamp(ink[1], 0, 255), clamp(ink[2], 0, 255)];
    const check = medianInkRegionResidual(alpha, clampedInk);
    if (Math.abs(check.medU - alpha) > 0.1) return null;
    return { alpha, ink: clampedInk, medRes: check.medRes, samples: n };
  };

  const acceptCandidate = (cand: { alpha: number; ink: readonly [number, number, number]; medianResidual: number; samples: number }) => {
    const check = medianInkRegionResidual(cand.alpha, cand.ink);
    return check.medRes <= 3.5 && Math.abs(check.medU - cand.alpha) <= 0.08;
  };

  const r1 = irlsFit(makeSmooth(core));
  if (r1.status === 'opaque') {
    return { valid: false, alphaScalar: r1.alpha, inkRgb: [0, 0, 0], medianResidual: 99, usedFallback: false, samples: 0 };
  }
  if (r1.status === 'ok') {
    // Pass 2: select core from B-invariant opacity plateau u_est >= 0.88 * P95(u_est).
    const [o0, o1, o2] = r1.ink;
    const uEst = new Float32Array(size);
    const posU: number[] = [];
    for (let p = 0; p < size; p++) {
      if (!inkRegion[p]) continue;
      const o = p * 3;
      const a0 = o0 - drfRgb[o]!, a1 = o1 - drfRgb[o + 1]!, a2 = o2 - drfRgb[o + 2]!;
      const denom = a0 * a0 + a1 * a1 + a2 * a2;
      if (denom <= 3 * 256) continue;
      const u = ((srcRgb[o]! - drfRgb[o]!) * a0 + (srcRgb[o + 1]! - drfRgb[o + 1]!) * a1 + (srcRgb[o + 2]! - drfRgb[o + 2]!) * a2) / denom;
      uEst[p] = u;
      if (u >= 0.25) posU.push(u);
    }
    if (posU.length >= 24) {
      const p95u = quantile(posU, posU.length, 0.95);
      const plateau = new Uint8Array(size);
      for (let p = 0; p < size; p++) if (inkRegion[p] && uEst[p]! >= 0.88 * p95u) plateau[p] = 1;
      const core2 = binaryErodeCross(plateau, width, height, 1);
      const use2 = makeSmooth(core2);
      const r2 = irlsFit(use2);
      if (r2.status === 'ok' && acceptCandidate(r2)) {
        return {
          valid: true,
          alphaScalar: r2.alpha,
          inkRgb: r2.ink,
          medianResidual: r2.medianResidual,
          usedFallback: false,
          samples: r2.samples,
        };
      }
    }
    if (acceptCandidate(r1)) {
      return {
        valid: true,
        alphaScalar: r1.alpha,
        inkRgb: r1.ink,
        medianResidual: r1.medianResidual,
        usedFallback: false,
        samples: r1.samples,
      };
    }
    const bnd = boundaryCandidate();
    if (bnd && bnd.medRes <= 3.5) {
      return {
        valid: true,
        alphaScalar: bnd.alpha,
        inkRgb: bnd.ink,
        medianResidual: bnd.medRes,
        usedFallback: false,
        samples: bnd.samples,
      };
    }
  }

  // Low-variance or inconsistent regression fallback: verify internal source gradient so opaque marks still abstain.
  let maxCoreGrad = 0;
  for (let p = 0; p < size; p++) if (core[p] && gs[p]! > maxCoreGrad) maxCoreGrad = gs[p]!;
  if (maxCoreGrad < 4) {
    return { valid: false, alphaScalar: 1, inkRgb: [0, 0, 0], medianResidual: 99, usedFallback: true, samples: r1.samples };
  }
  const coreIdx: number[] = [];
  for (let p = 0; p < size; p++) if (core[p]) coreIdx.push(p);
  const bm0: [number, number, number] = [0, 0, 0];
  const im0: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const bArr = new Float32Array(coreIdx.length);
    const iArr = new Float32Array(coreIdx.length);
    for (let k = 0; k < coreIdx.length; k++) {
      const o = coreIdx[k]! * 3 + c;
      bArr[k] = drfRgb[o]!;
      iArr[k] = srcRgb[o]!;
    }
    bm0[c] = quantile(bArr, coreIdx.length, 0.5);
    im0[c] = quantile(iArr, coreIdx.length, 0.5);
  }
  let aMin = 0.15;
  for (let c = 0; c < 3; c++) {
    if (im0[c]! > bm0[c]! + 1) aMin = Math.max(aMin, (im0[c]! - bm0[c]!) / Math.max(255 - bm0[c]!, 1));
    else if (im0[c]! < bm0[c]! - 1) aMin = Math.max(aMin, (bm0[c]! - im0[c]!) / Math.max(bm0[c]!, 1));
  }
  aMin = clamp(aMin, 0.15, 0.88);
  const alpha = clamp(Math.max(aMin + 0.04, cohortOpacity), 0.35, 0.85);
  const ink: [number, number, number] = [
    clamp(bm0[0] + (im0[0] - bm0[0]) / alpha, 0, 255),
    clamp(bm0[1] + (im0[1] - bm0[1]) / alpha, 0, 255),
    clamp(bm0[2] + (im0[2] - bm0[2]) / alpha, 0, 255),
  ];
  // Without a measured transmission slope from substrate variance, blind inversion cannot separate
  // achromatic embossed/engraved shading or near-opaque marks from real hardware under translucent ink.
  if (aMin > 0.78 || rgbChromaNorm(ink) < 24 || rgbChromaNorm(im0) < 16 || rgbChromaDelta(im0, bm0) < 18) {
    return { valid: false, alphaScalar: alpha, inkRgb: ink, medianResidual: 99, usedFallback: true, samples: coreIdx.length };
  }
  // Ink that transmits cannot leave a pixel outside what that ink gives over black or white. A mark where a real share of
  // pixels inverts far outside the gamut carries its own opaque print (a sticker's lettering), and nothing shows through it.
  if (impossibleTransmissionShare(srcRgb, inkRegion, alpha, ink) > MAX_IMPOSSIBLE_TRANSMISSION_SHARE) {
    return { valid: false, alphaScalar: alpha, inkRgb: ink, medianResidual: 99, usedFallback: true, samples: coreIdx.length };
  }
  const fbCheck = medianInkRegionResidual(alpha, ink);
  if (fbCheck.medRes > 4.5) {
    return { valid: false, alphaScalar: alpha, inkRgb: ink, medianResidual: fbCheck.medRes, usedFallback: true, samples: coreIdx.length };
  }
  return { valid: true, alphaScalar: alpha, inkRgb: ink, medianResidual: Math.max(2.0, fbCheck.medRes), usedFallback: true, samples: coreIdx.length };
}

/**
 * Fit per-pixel gamma-sRGB ink opacity and cast-shadow cover maps inside overlayMask via the
 * 3x2 system I - B = u*(O - B) + v*(S - B) with anomalous-u interpolation and smooth shadow clamping.
 */
export function fitThroughInkOpacity(
  source: Raster,
  draft: Raster,
  overlayMask: Uint8Array,
  authorizedWriteMask: Uint8Array,
  options: Readonly<{
    inkRgb?: readonly [number, number, number];
    shadowRgb?: readonly [number, number, number];
    cohortOpacity?: number;
  }> = {},
): ThroughInkOpacityFit {
  const { width, height } = source;
  const size = width * height;
  const empty: ThroughInkOpacityFit = {
    valid: false,
    alphaScalar: 0,
    shadowScale: 1,
    inkRgb: options.inkRgb ?? [0, 0, 0],
    shadowRgb: options.shadowRgb ?? DEFAULT_SHADOW_RGB,
    medianResidual: 99,
    usedFallback: true,
    samples: 0,
    alphaMap: new Float32Array(size),
    coverMap: new Float32Array(size),
  };
  if (draft.width !== width || draft.height !== height || size > MAX_THROUGH_INK_PIXELS) return empty;

  const overlay = new Uint8Array(size);
  const overlayWritable = new Uint8Array(size);
  for (let p = 0; p < size; p++) {
    const i = p * 4;
    if (overlayMask[p] && source.data[i + 3] === 255 && draft.data[i + 3] === 255) {
      overlay[p] = 1;
      if (authorizedWriteMask[p] === 255) overlayWritable[p] = 1;
    }
  }
  const srcRgb = rgbaToRgbFloat(source.data, size);
  const drfRgb = rgbaToRgbFloat(draft.data, size);
  const blind = estimateBlindInkAndAlpha(
    srcRgb,
    drfRgb,
    overlayWritable,
    width,
    height,
    options.inkRgb,
    options.cohortOpacity ?? DEFAULT_COHORT_OPACITY,
  );
  if (!blind.valid) return empty;

  const ink = blind.inkRgb;
  const shade = options.shadowRgb ?? DEFAULT_SHADOW_RGB;
  const u3x2 = new Float32Array(size);
  const v3x2 = new Float32Array(size);
  const res3x2 = new Float32Array(size);
  const coreVals: number[] = [];

  for (let p = 0; p < size; p++) {
    if (!overlay[p]) continue;
    const o = p * 3;
    const br = drfRgb[o]!, bg = drfRgb[o + 1]!, bb = drfRgb[o + 2]!;
    const sr = srcRgb[o]!, sg = srcRgb[o + 1]!, sb = srcRgb[o + 2]!;
    const ar = ink[0] - br, ag = ink[1] - bg, ab = ink[2] - bb;
    const shR = shade[0] - br, shG = shade[1] - bg, shB = shade[2] - bb;
    const dr = sr - br, dg = sg - bg, db = sb - bb;
    const a00 = ar * ar + ag * ag + ab * ab;
    const a01 = ar * shR + ag * shG + ab * shB;
    const a11 = shR * shR + shG * shG + shB * shB;
    const rhs0 = ar * dr + ag * dg + ab * db;
    const rhs1 = shR * dr + shG * dg + shB * db;
    const det = a00 * a11 - a01 * a01;
    const uOnly = clamp(rhs0 / Math.max(a00, 1), 0, 0.88);
    const vOnly = clamp(rhs1 / Math.max(a11, 1), 0, 0.85);
    let u = 0, v = 0;
    if (det > 1e3 && a00 > 3 * 256) {
      const uRaw = (a11 * rhs0 - a01 * rhs1) / det;
      const vRaw = (a00 * rhs1 - a01 * rhs0) / det;
      if (uRaw < 0) {
        u = 0;
        v = vOnly;
      } else if (vRaw < 0) {
        u = uOnly;
        v = 0;
      } else {
        u = uRaw;
        v = vRaw;
      }
    } else if (a00 > 3 * 256) {
      u = uOnly;
    }
    u3x2[p] = u;
    v3x2[p] = v;
    if (u >= 0.35 && u <= 0.84) coreVals.push(u);
    const pr = br + u * ar + v * shR;
    const pg = bg + u * ag + v * shG;
    const pb = bb + u * ab + v * shB;
    res3x2[p] = Math.max(Math.abs(sr - pr), Math.abs(sg - pg), Math.abs(sb - pb));
  }

  const alphaScalar = clamp(
    coreVals.length >= 24 ? quantile(coreVals, coreVals.length, 0.5) : blind.alphaScalar,
    0.35,
    0.82,
  );
  const resLimit = Math.max(4.0, 2.0 * blind.medianResidual);
  const uCap = Math.min(0.88, alphaScalar + 0.05);
  const uEst = new Float32Array(size);
  const anomalousU = new Uint8Array(size);
  let anyAnomalous = false;
  let anyValid = false;
  for (let p = 0; p < size; p++) {
    const clampedU = clamp(u3x2[p]!, 0, uCap);
    uEst[p] = clampedU;
    if (overlay[p] && (res3x2[p]! > resLimit || u3x2[p]! > alphaScalar + 0.04)) {
      anomalousU[p] = 1;
      anyAnomalous = true;
    } else {
      anyValid = true;
    }
  }
  if (anyAnomalous && anyValid) {
    const nearest = nearestValidPixelIndices(anomalousU, width, height);
    const uInterp = new Float32Array(size);
    for (let p = 0; p < size; p++) uInterp[p] = uEst[nearest[p]!]!;
    const uMed = medianFilterSingle(uInterp, width, height, 3);
    for (let p = 0; p < size; p++) {
      if (anomalousU[p]) uEst[p] = clamp(uMed[p]!, 0, alphaScalar);
    }
  }

  const alphaMap = new Float32Array(size);
  const glyphEst = new Float32Array(size);
  const rawCover = new Float32Array(size);
  const exposed = new Uint8Array(size);
  const notExposed = new Uint8Array(size);
  const notOverlay = new Uint8Array(size);
  let anyExposed = false;
  for (let p = 0; p < size; p++) {
    const a = overlay[p] && uEst[p]! >= 0.015 ? uEst[p]! : 0;
    alphaMap[p] = a;
    const g = clamp(a / Math.max(alphaScalar, 0.15), 0, 1);
    glyphEst[p] = g;
    if (overlay[p] && g < 0.92) {
      rawCover[p] = clamp(v3x2[p]! / Math.max(1 - a, 0.15), 0, 0.8);
    }
    if (overlay[p] && g < 0.15) {
      exposed[p] = 1;
      anyExposed = true;
    } else {
      notExposed[p] = 1;
    }
    if (!overlay[p]) notOverlay[p] = 1;
  }

  const coverMap = new Float32Array(size);
  if (anyExposed) {
    const rawCast = new Float32Array(size);
    const extrap = new Float32Array(size);
    for (let p = 0; p < size; p++) {
      if (exposed[p]) {
        const val = clamp(rawCover[p]! / Math.max(1 - glyphEst[p]!, 0.25), 0, 0.82);
        rawCast[p] = val;
        extrap[p] = val;
      }
    }
    const expIdx = nearestValidPixelIndices(notExposed, width, height);
    for (let p = 0; p < size; p++) {
      if (overlay[p] && !exposed[p]) extrap[p] = rawCast[expIdx[p]!]!;
    }
    const ovIdx = nearestValidPixelIndices(notOverlay, width, height);
    for (let p = 0; p < size; p++) {
      if (!overlay[p]) extrap[p] = extrap[ovIdx[p]!]!;
    }
    const castSmooth = gaussianBlurSingle(medianFilterSingle(extrap, width, height, 5), width, height, 0.7);
    for (let p = 0; p < size; p++) {
      if (!overlay[p]) continue;
      const predCover = clamp(castSmooth[p]! * (1 - glyphEst[p]!), 0, 0.8);
      const raw = rawCover[p]!;
      const coverEst = glyphEst[p]! < 0.9 && Math.abs(raw - predCover) <= 0.12 ? raw : predCover;
      coverMap[p] = coverEst >= 0.015 ? coverEst : 0;
    }
  }

  return {
    valid: true,
    alphaScalar,
    shadowScale: 1,
    inkRgb: ink,
    shadowRgb: shade,
    medianResidual: blind.medianResidual,
    usedFallback: blind.usedFallback,
    samples: coreVals.length || blind.samples,
    alphaMap,
    coverMap,
  };
}

/** Invert gamma-sRGB Porter-Duff knockout overlay: I = ((1-c)*B + c*S)*(1-a) + a*O. */
export function invertThroughInkGammaSrgb(
  source: Raster,
  alphaMap: Float32Array,
  inkRgb: readonly [number, number, number],
  coverMap?: Float32Array,
  shadowRgb: readonly [number, number, number] = DEFAULT_SHADOW_RGB,
): Float32Array {
  const size = source.width * source.height;
  const out = new Float32Array(size * 3);
  for (let p = 0; p < size; p++) {
    const i = p * 4;
    const o = p * 3;
    const tint = clamp(alphaMap[p]!, 0, 0.88);
    const invTint = Math.max(1 - tint, 0.12);
    const cover = coverMap ? clamp(coverMap[p]!, 0, 0.85) : 0;
    const invCover = Math.max(1 - cover, 0.2);
    for (let c = 0; c < 3; c++) {
      const afterInk = (source.data[i + c]! - tint * inkRgb[c]!) / invTint;
      const clean = cover > 0 ? (afterInk - cover * shadowRgb[c]!) / invCover : afterInk;
      out[o + c] = clamp(clean, 0, 255);
    }
  }
  return out;
}

/**
 * Project RGB spatial gradients into the 2D subspace orthogonal to local ink displacement (O - B_local),
 * annihilating ink-edge grad(alpha) while preserving achromatic hardware and rail relief underneath.
 */
export function computeInkNullspaceGradient(
  source: Raster,
  inkRgb: readonly [number, number, number],
  alphaMap?: Float32Array,
  coverMap?: Float32Array,
  localBgRgb?: Float32Array,
): Float32Array {
  const { width, height } = source;
  const size = width * height;
  const srcRgb = rgbaToRgbFloat(source.data, size);
  const bg = localBgRgb ?? gaussianBlurRgb(srcRgb, width, height, 6.0);
  const meanInk = (inkRgb[0] + inkRgb[1] + inkRgb[2]) / 3;
  const fb0 = inkRgb[0] - meanInk, fb1 = inkRgb[1] - meanInk, fb2 = inkRgb[2] - meanInk;
  const fbNorm = Math.hypot(fb0, fb1, fb2);
  const fbUnit: readonly [number, number, number] = fbNorm > 1e-4 ? [fb0 / fbNorm, fb1 / fbNorm, fb2 / fbNorm] : [1, 0, 0];

  const { gx, gy } = rgbGradients(srcRgb, width, height);
  const mag = new Float32Array(size);
  for (let p = 0; p < size; p++) {
    const o = p * 3;
    const d0 = inkRgb[0] - bg[o]!, d1 = inkRgb[1] - bg[o + 1]!, d2 = inkRgb[2] - bg[o + 2]!;
    const dn = Math.hypot(d0, d1, d2);
    const u0 = dn >= 16 ? d0 / dn : fbUnit[0];
    const u1 = dn >= 16 ? d1 / dn : fbUnit[1];
    const u2 = dn >= 16 ? d2 / dn : fbUnit[2];
    const gx0 = gx[o]!, gx1 = gx[o + 1]!, gx2 = gx[o + 2]!;
    const gy0 = gy[o]!, gy1 = gy[o + 1]!, gy2 = gy[o + 2]!;
    const dotX = gx0 * u0 + gx1 * u1 + gx2 * u2;
    const dotY = gy0 * u0 + gy1 * u1 + gy2 * u2;
    const px0 = gx0 - dotX * u0, px1 = gx1 - dotX * u1, px2 = gx2 - dotX * u2;
    const py0 = gy0 - dotY * u0, py1 = gy1 - dotY * u1, py2 = gy2 - dotY * u2;
    let m = Math.sqrt(px0 * px0 + px1 * px1 + px2 * px2 + py0 * py0 + py1 * py1 + py2 * py2);
    if (alphaMap || coverMap) {
      const a = alphaMap ? clamp(alphaMap[p]!, 0, 0.88) : 0;
      const c = coverMap ? clamp(coverMap[p]!, 0, 0.85) : 0;
      const trans = Math.max((1 - a) * (1 - c), 0.2);
      m *= Math.min(3.5, 1 / trans);
    }
    mag[p] = m;
  }
  return mag;
}
// ── 4. FFT Template Matching ───────────────────────────────────────────────────

// --- Separable radix-2 2D FFT for exact ZNCC donor-clone detection ---

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function fft1dInPlace(re: Float64Array, im: Float64Array, n: number, inverse: boolean): void {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!; re[i] = re[j]!; re[j] = tr;
      const ti = im[i]!; im[i] = im[j]!; im[j] = ti;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (sign * 2 * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wRe = 1, wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j]!, uIm = im[i + j]!;
        const vRe = re[i + j + half]! * wRe - im[i + j + half]! * wIm;
        const vIm = re[i + j + half]! * wIm + im[i + j + half]! * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] = re[i]! * invN;
      im[i] = im[i]! * invN;
    }
  }
}

interface Spectrum2D {
  readonly fftW: number;
  readonly fftH: number;
  readonly re: Float64Array;
  readonly im: Float64Array;
}

function fft2dReal(data: Float64Array, width: number, height: number, fftW: number, fftH: number): Spectrum2D {
  const re = new Float64Array(fftW * fftH);
  const im = new Float64Array(fftW * fftH);
  for (let y = 0; y < height; y++) {
    const srcRow = y * width;
    const dstRow = y * fftW;
    for (let x = 0; x < width; x++) re[dstRow + x] = data[srcRow + x]!;
  }
  const rowRe = new Float64Array(fftW);
  const rowIm = new Float64Array(fftW);
  for (let y = 0; y < height; y++) {
    const row = y * fftW;
    rowRe.set(re.subarray(row, row + fftW));
    rowIm.fill(0);
    fft1dInPlace(rowRe, rowIm, fftW, false);
    re.set(rowRe, row);
    im.set(rowIm, row);
  }
  const colRe = new Float64Array(fftH);
  const colIm = new Float64Array(fftH);
  for (let x = 0; x < fftW; x++) {
    for (let y = 0; y < fftH; y++) {
      colRe[y] = re[y * fftW + x]!;
      colIm[y] = im[y * fftW + x]!;
    }
    fft1dInPlace(colRe, colIm, fftH, false);
    for (let y = 0; y < fftH; y++) {
      re[y * fftW + x] = colRe[y]!;
      im[y * fftW + x] = colIm[y]!;
    }
  }
  return { fftW, fftH, re, im };
}

function ifft2dProductReal(a: Spectrum2D, b: Spectrum2D): Float64Array {
  const { fftW, fftH } = a;
  const total = fftW * fftH;
  const re = new Float64Array(total);
  const im = new Float64Array(total);
  for (let i = 0; i < total; i++) {
    const ar = a.re[i]!, ai = a.im[i]!, br = b.re[i]!, bi = b.im[i]!;
    re[i] = ar * br - ai * bi;
    im[i] = ar * bi + ai * br;
  }
  const colRe = new Float64Array(fftH);
  const colIm = new Float64Array(fftH);
  for (let x = 0; x < fftW; x++) {
    for (let y = 0; y < fftH; y++) {
      colRe[y] = re[y * fftW + x]!;
      colIm[y] = im[y * fftW + x]!;
    }
    fft1dInPlace(colRe, colIm, fftH, true);
    for (let y = 0; y < fftH; y++) {
      re[y * fftW + x] = colRe[y]!;
      im[y * fftW + x] = colIm[y]!;
    }
  }
  const rowRe = new Float64Array(fftW);
  const rowIm = new Float64Array(fftW);
  for (let y = 0; y < fftH; y++) {
    const row = y * fftW;
    rowRe.set(re.subarray(row, row + fftW));
    rowIm.set(im.subarray(row, row + fftW));
    fft1dInPlace(rowRe, rowIm, fftW, true);
    re.set(rowRe, row);
  }
  return re;
}

function flipTemplate2d(tpl: Float64Array, tw: number, th: number): Float64Array {
  const flipped = new Float64Array(tw * th);
  for (let y = 0; y < th; y++) {
    const dstRow = (th - 1 - y) * tw;
    const srcRow = y * tw;
    for (let x = 0; x < tw; x++) flipped[dstRow + (tw - 1 - x)] = tpl[srcRow + x]!;
  }
  return flipped;
}

/** Exact 2D zero-mean normalized cross-correlation excluding self-overlap. */
export function fftZnccBestMatch(
  image: Float32Array,
  width: number,
  height: number,
  template: Float64Array,
  tw: number,
  th: number,
  excludeBox: PixelRect,
  getSpectrum?: (fftW: number, fftH: number, square: boolean) => Spectrum2D,
): { ncc: number; donorBox: PixelRect } {
  if (th < 3 || tw < 3 || th >= height || tw >= width) return { ncc: 0, donorBox: excludeBox };
  const area = tw * th;
  let tplSum = 0;
  for (let i = 0; i < area; i++) tplSum += template[i]!;
  const tplMean = tplSum / area;
  const tplZero = new Float64Array(area);
  let tplEnergy = 0;
  for (let i = 0; i < area; i++) {
    const d = template[i]! - tplMean;
    tplZero[i] = d;
    tplEnergy += d * d;
  }
  if (tplEnergy < 1e-4 || Math.sqrt(tplEnergy / area) < 5) return { ncc: 0, donorBox: excludeBox };

  const outH = height - th + 1;
  const outW = width - tw + 1;
  const fftW = nextPow2(width + tw - 1);
  const fftH = nextPow2(height + th - 1);
  const imgSpec = getSpectrum ? getSpectrum(fftW, fftH, false) : fft2dReal(Float64Array.from(image), width, height, fftW, fftH);
  const tplSpec = fft2dReal(flipTemplate2d(tplZero, tw, th), tw, th, fftW, fftH);
  const corrFull = ifft2dProductReal(imgSpec, tplSpec);

  // Exact sliding sums via 2D integral images.
  const stride = width + 1;
  const pSum = new Float64Array((height + 1) * stride);
  const pSq = new Float64Array((height + 1) * stride);
  for (let y = 0; y < height; y++) {
    let rowSum = 0, rowSq = 0;
    for (let x = 0; x < width; x++) {
      const val = image[y * width + x]!;
      rowSum += val;
      rowSq += val * val;
      const idx = (y + 1) * stride + (x + 1);
      pSum[idx] = pSum[y * stride + (x + 1)]! + rowSum;
      pSq[idx] = pSq[y * stride + (x + 1)]! + rowSq;
    }
  }

  const marginX = Math.max(6, tw >> 1);
  const marginY = Math.max(6, th >> 1);
  const xLo = Math.max(0, excludeBox.x - marginX);
  const xHi = Math.min(outW, excludeBox.x + excludeBox.width + marginX - tw + 1);
  const yLo = Math.max(0, excludeBox.y - marginY);
  const yHi = Math.min(outH, excludeBox.y + excludeBox.height + marginY - th + 1);

  let bestNcc = -1;
  let bestX = 0, bestY = 0;
  for (let y = 0; y < outH; y++) {
    const corrRow = (th - 1 + y) * fftW;
    for (let x = 0; x < outW; x++) {
      if (y >= yLo && y < yHi && x >= xLo && x < xHi) continue;
      const iBR = (y + th) * stride + (x + tw);
      const iTR = y * stride + (x + tw);
      const iBL = (y + th) * stride + x;
      const iTL = y * stride + x;
      const wSum = pSum[iBR]! - pSum[iTR]! - pSum[iBL]! + pSum[iTL]!;
      const wSq = pSq[iBR]! - pSq[iTR]! - pSq[iBL]! + pSq[iTL]!;
      const wVar = Math.max(wSq - (wSum * wSum) / area, 0);
      // Match the template contrast floor on the donor side so flat panels never amplify noise.
      if (wVar < 25 * area) continue;
      const ncc = clamp(corrFull[corrRow + (tw - 1 + x)]! / Math.sqrt(wVar * tplEnergy), -1, 1);
      if (ncc > bestNcc) {
        bestNcc = ncc;
        bestX = x;
        bestY = y;
      }
    }
  }
  return { ncc: bestNcc > -1 ? bestNcc : 0, donorBox: { x: bestX, y: bestY, width: tw, height: th } };
}

/** Exact 2D masked zero-mean normalized cross-correlation excluding self-overlap. */
export function fftMaskedZnccBestMatch(
  image: Float32Array,
  width: number,
  height: number,
  template: Float64Array,
  weightMask: Float64Array,
  tw: number,
  th: number,
  excludeBox: PixelRect,
  getSpectrum?: (fftW: number, fftH: number, square: boolean) => Spectrum2D,
): { ncc: number; donorBox: PixelRect } {
  if (th < 3 || tw < 3 || th >= height || tw >= width) return { ncc: 0, donorBox: excludeBox };
  const area = tw * th;
  let wSum = 0;
  let weightedSum = 0;
  for (let i = 0; i < area; i++) {
    const w = weightMask[i]!;
    wSum += w;
    weightedSum += w * template[i]!;
  }
  if (wSum < 12) return { ncc: 0, donorBox: excludeBox };
  const tplMean = weightedSum / wSum;
  const tplZero = new Float64Array(area);
  let tplEnergy = 0;
  for (let i = 0; i < area; i++) {
    const v = weightMask[i]! * (template[i]! - tplMean);
    tplZero[i] = v;
    tplEnergy += v * v;
  }
  if (tplEnergy < 1e-4 || Math.sqrt(tplEnergy / wSum) < 5) return { ncc: 0, donorBox: excludeBox };

  const outH = height - th + 1;
  const outW = width - tw + 1;
  const fftW = nextPow2(width + tw - 1);
  const fftH = nextPow2(height + th - 1);
  const fImg = getSpectrum ? getSpectrum(fftW, fftH, false) : fft2dReal(Float64Array.from(image), width, height, fftW, fftH);
  const fImgSq = getSpectrum
    ? getSpectrum(fftW, fftH, true)
    : fft2dReal(Float64Array.from(image, v => v * v), width, height, fftW, fftH);
  const fW = fft2dReal(flipTemplate2d(weightMask, tw, th), tw, th, fftW, fftH);
  const fTpl = fft2dReal(flipTemplate2d(tplZero, tw, th), tw, th, fftW, fftH);

  const corrFull = ifft2dProductReal(fImg, fTpl);
  const s1Full = ifft2dProductReal(fImg, fW);
  const s2Full = ifft2dProductReal(fImgSq, fW);

  const marginX = Math.max(6, tw >> 1);
  const marginY = Math.max(6, th >> 1);
  const xLo = Math.max(0, excludeBox.x - marginX);
  const xHi = Math.min(outW, excludeBox.x + excludeBox.width + marginX - tw + 1);
  const yLo = Math.max(0, excludeBox.y - marginY);
  const yHi = Math.min(outH, excludeBox.y + excludeBox.height + marginY - th + 1);

  let bestNcc = -1;
  let bestX = 0, bestY = 0;
  for (let y = 0; y < outH; y++) {
    const row = (th - 1 + y) * fftW;
    for (let x = 0; x < outW; x++) {
      if (y >= yLo && y < yHi && x >= xLo && x < xHi) continue;
      const idx = row + (tw - 1 + x);
      const s1 = s1Full[idx]!;
      const wVar = Math.max(s2Full[idx]! - (s1 * s1) / wSum, 0);
      if (wVar < 25 * wSum) continue;
      const ncc = clamp(corrFull[idx]! / Math.sqrt(wVar * tplEnergy), -1, 1);
      if (ncc > bestNcc) {
        bestNcc = ncc;
        bestX = x;
        bestY = y;
      }
    }
  }
  return { ncc: bestNcc > -1 ? bestNcc : 0, donorBox: { x: bestX, y: bestY, width: tw, height: th } };
}
// ── 5. Clean Hardware and Periodic Lattice ─────────────────────────────────────

/** Detect compact high-contrast hardware centroids outside excludedMask. */
export function detectCleanHardwareCentroids(
  image: Raster,
  excludedMask?: Uint8Array,
  minArea = 16,
  maxArea = 2400,
): readonly (readonly [number, number])[] {
  const { width, height } = image;
  const size = width * height;
  const allowed = new Uint8Array(size);
  let allowedCount = 0;
  for (let p = 0; p < size; p++) {
    if ((!excludedMask || !excludedMask[p]) && image.data[p * 4 + 3] === 255) {
      allowed[p] = 1;
      allowedCount++;
    }
  }
  if (!allowedCount) return [];
  const luma = lumaPlaneFromRgba(image.data, size);
  const localBg = gaussianBlurSingle(luma, width, height, 6.0);
  const contrast = new Float32Array(size);
  const allowedContrast = new Float32Array(allowedCount);
  let k = 0;
  for (let p = 0; p < size; p++) {
    const c = Math.abs(luma[p]! - localBg[p]!);
    contrast[p] = c;
    if (allowed[p]) allowedContrast[k++] = c;
  }
  const sigma = Math.max(3, quantile(allowedContrast, allowedCount, 0.6));
  const threshold = Math.max(16, 4.5 * sigma);
  const peaks = new Uint8Array(size);
  for (let p = 0; p < size; p++) if (allowed[p] && contrast[p]! >= threshold) peaks[p] = 1;
  const closed = binaryCloseSquare(peaks, width, height, 1);
  for (let p = 0; p < size; p++) if (!allowed[p]) closed[p] = 0;
  const { labels, count, boxes, sizes } = labelComponents4(closed, width, height);
  const centroids: [number, number][] = [];
  for (let id = 1; id <= count; id++) {
    const area = sizes[id - 1]!;
    if (area < minArea || area > maxArea) continue;
    const box = boxes[id - 1]!;
    if (Math.max(box.width, box.height) > 85 || Math.max(box.width / Math.max(box.height, 1), box.height / Math.max(box.width, 1)) > 5) continue;
    let sumX = 0, sumY = 0;
    for (let y = box.y; y < box.y + box.height; y++) {
      for (let x = box.x; x < box.x + box.width; x++) {
        if (labels[y * width + x] === id) {
          sumX += x;
          sumY += y;
        }
      }
    }
    centroids.push([sumX / area, sumY / area]);
  }
  centroids.sort((a, b) => Math.round(a[1] * 10) - Math.round(b[1] * 10) || Math.round(a[0] * 10) - Math.round(b[0] * 10));
  return centroids;
}

function fundamentalPitch(diffs: number[], minPitch = 20, tol = 4): number {
  const valid = diffs.filter(d => d >= minPitch).sort((a, b) => a - b);
  if (valid.length === 0) return 0;
  let bestPitch = 0;
  let bestScore = -1;
  const visited: number[] = [];
  for (const cand of valid) {
    if (visited.some(prev => Math.abs(cand - prev) <= tol)) continue;
    const cluster = valid.filter(v => Math.abs(v - cand) <= tol);
    const pitch = quantile(cluster, cluster.length, 0.5);
    visited.push(pitch);
    let inliers = 0, direct = 0;
    for (const v of valid) {
      const nearest = Math.max(1, Math.round(v / pitch));
      if (Math.abs(v - nearest * pitch) <= tol) inliers++;
      if (Math.abs(v - pitch) <= tol) direct++;
    }
    const score = inliers + 0.5 * direct - 0.002 * pitch;
    if (score > bestScore && direct >= 1) {
      bestScore = score;
      bestPitch = pitch;
    }
  }
  return bestPitch;
}

/**
 * Fit a regular 1D or 2D door-grid lattice to clean hardware detections.
 * Activates strictly when >= minDetections fit with RMS residual < maxResidualPx and inlier ratio >= 0.60.
 */
export function fitPeriodicHardwareLattice(
  centroids: readonly (readonly [number, number])[],
  options: Readonly<{
    authorizedMask?: Uint8Array;
    width?: number;
    height?: number;
    candidateCentroids?: readonly (readonly [number, number])[];
    maxResidualPx?: number;
    minDetections?: number;
  }> = {},
): PeriodicHardwareLattice {
  const maxResidualPx = options.maxResidualPx ?? 3.0;
  const minDetections = options.minDetections ?? 3;
  const empty: PeriodicHardwareLattice = {
    fitted: false,
    origin: [0, 0],
    dxCol: 0,
    dyRow: 0,
    residualPx: Number.POSITIVE_INFINITY,
    matchedDetections: 0,
    expectedSites: [],
    missingSites: [],
    extraSites: [],
  };
  const n = centroids.length;
  if (n < minDetections) return empty;
  const dxList: number[] = [];
  const dyList: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = Math.abs(centroids[j]![0] - centroids[i]![0]);
      const dy = Math.abs(centroids[j]![1] - centroids[i]![1]);
      if (dy <= 6 && dx >= 20) dxList.push(dx);
      if (dx <= 6 && dy >= 20) dyList.push(dy);
    }
  }
  const dxCol = fundamentalPitch(dxList, 20);
  const dyRow = fundamentalPitch(dyList, 20);
  if (dxCol <= 0 && dyRow <= 0) return empty;

  let best: {
    matched: number;
    rms: number;
    origin: [number, number];
    cols: number[];
    rows: number[];
    inliers: boolean[];
  } | null = null;

  for (let anchor = 0; anchor < n; anchor++) {
    const [ox0, oy0] = centroids[anchor]!;
    const cols = centroids.map(([x]) => (dxCol > 0 ? Math.round((x - ox0) / dxCol) : 0));
    const rows = centroids.map(([, y]) => (dyRow > 0 ? Math.round((y - oy0) / dyRow) : 0));
    const oxVals = centroids.map(([x], i) => x - cols[i]! * dxCol);
    const oyVals = centroids.map(([, y], i) => y - rows[i]! * dyRow);
    let ox = quantile(oxVals, n, 0.5);
    let oy = quantile(oyVals, n, 0.5);
    let inliers = centroids.map(([x, y], i) => Math.hypot(x - (ox + cols[i]! * dxCol), y - (oy + rows[i]! * dyRow)) <= maxResidualPx);
    let matched = inliers.filter(Boolean).length;
    if (matched < minDetections) continue;
    let sumOx = 0, sumOy = 0;
    for (let i = 0; i < n; i++) {
      if (!inliers[i]) continue;
      sumOx += centroids[i]![0] - cols[i]! * dxCol;
      sumOy += centroids[i]![1] - rows[i]! * dyRow;
    }
    ox = sumOx / matched;
    oy = sumOy / matched;
    let sumDistSq = 0;
    matched = 0;
    inliers = centroids.map(([x, y], i) => {
      const d = Math.hypot(x - (ox + cols[i]! * dxCol), y - (oy + rows[i]! * dyRow));
      if (d <= maxResidualPx) {
        matched++;
        sumDistSq += d * d;
        return true;
      }
      return false;
    });
    const rms = matched ? Math.sqrt(sumDistSq / matched) : Number.POSITIVE_INFINITY;
    if (!best || matched > best.matched || (matched === best.matched && rms < best.rms)) {
      best = { matched, rms, origin: [ox, oy], cols, rows, inliers };
    }
  }
  if (!best || best.matched < minDetections || best.rms >= maxResidualPx || best.matched / n < 0.6) return empty;

  let cMin = Infinity, cMax = -Infinity, rMin = Infinity, rMax = -Infinity;
  for (let i = 0; i < n; i++) {
    if (!best.inliers[i]) continue;
    cMin = Math.min(cMin, best.cols[i]!);
    cMax = Math.max(cMax, best.cols[i]!);
    rMin = Math.min(rMin, best.rows[i]!);
    rMax = Math.max(rMax, best.rows[i]!);
  }
  const cand = options.candidateCentroids ?? [];
  const allObserved = [...centroids, ...cand];
  const matchTol = Math.max(6, 2.5 * maxResidualPx);
  const expectedSites: [number, number][] = [];
  const missingSites: [number, number][] = [];
  for (let r = rMin; r <= rMax; r++) {
    for (let c = cMin; c <= cMax; c++) {
      const sx = best.origin[0] + c * dxCol;
      const sy = best.origin[1] + r * dyRow;
      expectedSites.push([sx, sy]);
      if (options.authorizedMask && options.width && options.height) {
        const ix = Math.round(sx), iy = Math.round(sy);
        if (ix < 0 || ix >= options.width || iy < 0 || iy >= options.height || !options.authorizedMask[iy * options.width + ix]) {
          continue;
        }
      }
      let nearest = Infinity;
      for (const [ox, oy] of allObserved) {
        const d = Math.hypot(ox - sx, oy - sy);
        if (d < nearest) nearest = d;
      }
      if (nearest > matchTol) missingSites.push([sx, sy]);
    }
  }
  const extraSites: [number, number][] = [];
  for (const [cx, cy] of cand) {
    let nearest = Infinity;
    for (const [sx, sy] of expectedSites) {
      const d = Math.hypot(cx - sx, cy - sy);
      if (d < nearest) nearest = d;
    }
    if (nearest > matchTol) extraSites.push([cx, cy]);
  }
  return {
    fitted: true,
    origin: best.origin,
    dxCol,
    dyRow,
    residualPx: best.rms,
    matchedDetections: best.matched,
    expectedSites,
    missingSites,
    extraSites,
  };
}
// ── 6. Hardware Inventory Audit ────────────────────────────────────────────────

/** What one bounded pass measures; the lattice and the verdict are decided over all passes in finishHardwareInventory. */
interface HardwareInventoryMeasure {
  readonly writableCount: number;
  readonly opacityFit: ThroughInkOpacityFit;
  readonly invertedRgb: Float32Array;
  readonly islands: readonly ThroughInkHardwareIsland[];
  readonly duplicatedMatches: readonly DuplicateHardwareMatch[];
  /** Through-ink introduced 2D stamps without donor support (hallucination candidates before the lattice check). */
  readonly unsupported: readonly (readonly [number, number])[];
  /** Compact source hardware inside the write area and outside the mark (visible in the source). */
  readonly srcVisible: readonly (readonly [number, number])[];
  /** srcVisible centroids the draft no longer shows. */
  readonly vanished: readonly (readonly [number, number])[];
  /** Compact draft hardware inside the write area with no source counterpart. */
  readonly appeared: readonly Readonly<{ pt: readonly [number, number]; underMark: boolean; throughInk: boolean; completed: boolean }>[];
  /** Every compact draft hardware centroid inside the write area (a lattice site it fills is not missing). */
  readonly drawn: readonly (readonly [number, number])[];
  /** Bounding box of the write area, or null when nothing is writable. */
  readonly writeBox: PixelRect | null;
}

const ROUND_BINS = 72;
const ROUND_MIN_RADIUS = 5;
const ROUND_MAX_RADIUS = 42;
/** Rim directions the source must show (120 degrees): a shorter arc does not fix a circle's place and size. */
const ROUND_MIN_VISIBLE_BINS = 24;
const ROUND_MIN_CONTRAST = 16;
/** How far a rim may lie from the fitted circle: one pixel, less on a small part, where a pixel is a real change of size. */
const roundRimTolerance = (radius: number): number => Math.min(1, 0.08 * radius);
const ROUND_FACE_TOLERANCE = 28;

/**
 * Whether the new part at `pt` is the rest of a round part the source shows beside the mark. The circle is found in the
 * source alone, from rim pixels no mark covers; the draft must then carry the same rim, at the same radius and with the
 * same dark-to-light direction, all the way round. A moved, resized or second part has no such rim in the source.
 */
function completesVisibleRound(
  source: Float32Array, draft: Float32Array, hidden: Uint8Array, width: number, height: number, pt: readonly [number, number],
): boolean {
  const reach = ROUND_MAX_RADIUS;
  const bx = Math.round(pt[0]) - reach, by = Math.round(pt[1]) - reach, side = 2 * reach + 1;
  // Rim pixels vote for the centre lying one radius along their gradient, on either side.
  const rim: { x: number; y: number; ux: number; uy: number }[] = [];
  for (let y = Math.max(1, by - reach); y < Math.min(height - 1, by + side + reach); y++) {
    for (let x = Math.max(1, bx - reach); x < Math.min(width - 1, bx + side + reach); x++) {
      const p = y * width + x;
      if (hidden[p]) continue;
      const gx = source[p + 1]! - source[p - 1]!, gy = source[p + width]! - source[p - width]!;
      const strength = Math.hypot(gx, gy);
      if (strength >= ROUND_MIN_CONTRAST) rim.push({ x, y, ux: gx / strength, uy: gy / strength });
    }
  }
  const at = (plane: Float32Array, x: number, y: number): number => {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) return Number.NaN;
    const fx = x - x0, fy = y - y0, p = y0 * width + x0;
    return (plane[p]! * (1 - fx) + plane[p + 1]! * fx) * (1 - fy) + (plane[p + width]! * (1 - fx) + plane[p + width + 1]! * fx) * fy;
  };
  /** The strongest signed step within 3 px of the radius, and how far from the radius it lies; null when there is none. */
  const step = (plane: Float32Array, cx: number, cy: number, radius: number, bin: number): { rise: number; offset: number } | null => {
    const angle = bin * 2 * Math.PI / ROUND_BINS, ux = Math.cos(angle), uy = Math.sin(angle);
    const rises: number[] = [];
    let best = 0;
    for (let d = -3; d <= 3; d += 0.5) {
      const rise = at(plane, cx + ux * (radius + d + 1), cy + uy * (radius + d + 1)) - at(plane, cx + ux * (radius + d - 1), cy + uy * (radius + d - 1));
      if (Number.isNaN(rise)) return null;
      rises.push(rise);
      if (Math.abs(rise) > Math.abs(best)) best = rise;
    }
    if (Math.abs(best) < ROUND_MIN_CONTRAST) return null;
    let sum = 0, n = 0;
    rises.forEach((rise, i) => { if (rise * best >= 0.9 * best * best) { sum += i * 0.5 - 3; n++; } });
    return { rise: best, offset: sum / n };
  };
  const uncovered = (cx: number, cy: number, radius: number): number[] => {
    const bins: number[] = [];
    for (let bin = 0; bin < ROUND_BINS; bin++) {
      const angle = bin * 2 * Math.PI / ROUND_BINS;
      let covered = false;
      for (let d = -4; d <= 4 && !covered; d++) {
        const x = Math.round(cx + Math.cos(angle) * (radius + d)), y = Math.round(cy + Math.sin(angle) * (radius + d));
        covered = x < 0 || y < 0 || x >= width || y >= height || hidden[y * width + x] !== 0;
      }
      if (!covered) bins.push(bin);
    }
    return bins;
  };
  /** No new detail on the face: hidden pixels stay within the tones the source shows at their distance, the others keep theirs. */
  const plainFace = (cx: number, cy: number, radius: number): boolean => {
    const rings = Math.max(1, Math.floor(radius)), low = new Float32Array(rings).fill(256), high = new Float32Array(rings).fill(-1);
    const covered: { ring: number; tone: number }[] = [];
    let odd = 0, face = 0;
    for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(height - 1, cy + radius); y++) {
      for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(width - 1, cx + radius); x++) {
        const ring = Math.floor(Math.hypot(x - cx, y - cy)), p = y * width + x;
        if (ring >= rings) continue;
        face++;
        if (hidden[p]) { covered.push({ ring, tone: draft[p]! }); continue; }
        if (Math.abs(draft[p]! - source[p]!) > ROUND_FACE_TOLERANCE) odd++;
        low[ring] = Math.min(low[ring]!, source[p]!);
        high[ring] = Math.max(high[ring]!, source[p]!);
      }
    }
    // The mark may hide the very middle: it is compared with the nearest distance the source does show.
    for (let ring = rings - 2; ring >= 0; ring--) if (high[ring]! < 0) { low[ring] = low[ring + 1]!; high[ring] = high[ring + 1]!; }
    for (const { ring, tone } of covered) if (tone < low[ring]! - ROUND_FACE_TOLERANCE || tone > high[ring]! + ROUND_FACE_TOLERANCE) odd++;
    return odd <= Math.max(2, 0.01 * face);
  };
  /** Refines a voted circle on the rim the source shows, then asks the draft for the same rim all the way round. */
  const closes = (cx: number, cy: number, radius: number): boolean => {
    for (let pass = 0; pass < 3; pass++) {
      const bins = uncovered(cx, cy, radius);
      if (bins.length < ROUND_MIN_VISIBLE_BINS) return false;
      // Least squares of offset = dr + dx cos + dy sin.
      const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
      let shown = 0, on = 0, contrast = 0;
      for (const bin of bins) {
        const found = step(source, cx, cy, radius, bin);
        if (!found) continue;
        shown++;
        contrast += found.rise;
        if (Math.abs(found.offset) <= roundRimTolerance(radius)) on++;
        const angle = bin * 2 * Math.PI / ROUND_BINS, row = [1, Math.cos(angle), Math.sin(angle), found.offset];
        for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) m[i]![j] = m[i]![j]! + row[i]! * row[j]!;
      }
      if (shown < 0.7 * bins.length) return false;
      if (pass === 2) {
        const mean = contrast / shown;
        if (on < 0.9 * bins.length || Math.abs(mean) < ROUND_MIN_CONTRAST) return false;
        let closed = 0;
        for (let bin = 0; bin < ROUND_BINS; bin++) {
          const found = step(draft, cx, cy, radius, bin);
          if (found && Math.abs(found.offset) <= roundRimTolerance(radius) && found.rise * mean >= 0.5 * mean * mean) closed++;
        }
        return closed >= 0.95 * ROUND_BINS && plainFace(cx, cy, radius);
      }
      for (let i = 0; i < 3; i++) {
        if (Math.abs(m[i]![i]!) < 1e-6) return false;
        for (let k = 0; k < 3; k++) {
          if (k === i) continue;
          const f = m[k]![i]! / m[i]![i]!;
          for (let j = i; j < 4; j++) m[k]![j] = m[k]![j]! - f * m[i]![j]!;
        }
      }
      radius += m[0]![3]! / m[0]![0]!;
      cx += m[1]![3]! / m[1]![1]!;
      cy += m[2]![3]! / m[2]![2]!;
      if (radius < ROUND_MIN_RADIUS || radius > ROUND_MAX_RADIUS || Math.hypot(cx - pt[0], cy - pt[1]) > radius) return false;
    }
    return false;
  };
  const votes = new Uint16Array(side * side);
  for (let radius = ROUND_MAX_RADIUS; radius >= ROUND_MIN_RADIUS; radius--) {
    votes.fill(0);
    for (const { x, y, ux, uy } of rim) for (const sign of [-1, 1]) {
      const cx = Math.round(x + sign * ux * radius) - bx, cy = Math.round(y + sign * uy * radius) - by;
      if (cx >= 1 && cy >= 1 && cx < side - 1 && cy < side - 1) {
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) votes[(cy + dy) * side + cx + dx]!++;
      }
    }
    let top = 0;
    for (let v = 1; v < votes.length; v++) if (votes[v]! > votes[top]!) top = v;
    if (votes[top]! >= radius && closes(top % side + bx, Math.floor(top / side) + by, radius)) return true;
  }
  return false;
}

function emptyOpacityFit(size: number, input: ThroughInkHardwareInput): ThroughInkOpacityFit {
  return {
    valid: false, alphaScalar: 0, shadowScale: 1, inkRgb: input.inkRgb ?? [0, 0, 0], shadowRgb: input.shadowRgb ?? DEFAULT_SHADOW_RGB,
    medianResidual: 99, usedFallback: true, samples: 0, alphaMap: new Float32Array(size), coverMap: new Float32Array(size),
  };
}

const EMPTY_LATTICE: PeriodicHardwareLattice = {
  fitted: false, origin: [0, 0], dxCol: 0, dyRow: 0, residualPx: Number.POSITIVE_INFINITY,
  matchedDetections: 0, expectedSites: [], missingSites: [], extraSites: [],
};

/**
 * Audit a removal draft for erased through-ink hardware/structure islands, ZNCC-confirmed duplicated donor stamps,
 * periodic lattice mismatches, deleted or added repeated hardware, and unsupported invented 2D stamps (through
 * translucent ink or over an opaque occluder). Rasters above the single-pass limit run focused on the write area in
 * bounded tiles; when even that cannot run, the audit refuses (admitted false, stats.unaudited 1). It never skips.
 */
export function auditHardwareInventory(input: ThroughInkHardwareInput): HardwareInventoryAudit {
  const { source, draft } = input;
  const size = source.width * source.height;
  if (draft.width !== source.width || draft.height !== source.height) return unauditedHardwareInventory(input, 0);
  if (size <= MAX_THROUGH_INK_PIXELS) {
    const measured = measureHardwareInventory(input);
    const cleanPts = measured.writableCount ? input.cleanCentroids ?? contextCleanCentroids(input) ?? detectCleanHardwareCentroids(source, cleanExclusion(input)) : [];
    return finishHardwareInventory(measured, cleanPts, input, { tiles: 1, maxTilePixels: size });
  }
  return auditHardwareInventoryFocused(input);
}

function cleanExclusion(input: ThroughInkHardwareInput): Uint8Array {
  const { authorizedWriteMask, protectedMask } = input;
  const excluded = new Uint8Array(authorizedWriteMask.length);
  for (let p = 0; p < excluded.length; p++) {
    if (authorizedWriteMask[p] === 255 || (protectedMask && protectedMask[p])) excluded[p] = 1;
  }
  return excluded;
}

function unauditedHardwareInventory(input: ThroughInkHardwareInput, tiles: number): HardwareInventoryAudit {
  return {
    admitted: false,
    opacityFit: emptyOpacityFit(0, input),
    invertedRgb: new Float32Array(0),
    erasedIslands: [],
    intactIslands: [],
    duplicatedMatches: [],
    lattice: EMPTY_LATTICE,
    hallucinatedCount: 0,
    stats: {
      reached: 0, triggered: 1, latticeFitted: 0, latticeMissing: 0, erasedCount: 0, duplicatedCount: 0, hallucinatedCount: 0,
      minEdgeRetention: 1, adversarialRejected: 1, unaudited: 1, tiles, maxTilePixels: 0, latticeRemoved: 0, latticeAdded: 0, opaqueInvented: 0, opaqueCompleted: 0,
    },
  };
}

/** One bounded pass (the raster must be at most MAX_THROUGH_INK_PIXELS). */
function measureHardwareInventory(input: ThroughInkHardwareInput): HardwareInventoryMeasure {
  const { source, draft, authorizedWriteMask, overlayMask, protectedMask } = input;
  const { width, height } = source;
  const size = width * height;
  const snrThreshold = input.snrThreshold ?? DEFAULT_SNR_THRESHOLD;
  const erasureRatio = input.erasureRatio ?? DEFAULT_ERASURE_RATIO;
  const nccThreshold = input.nccThreshold ?? DEFAULT_NCC_THRESHOLD;

  const writable = new Uint8Array(size);
  let writableCount = 0;
  for (let p = 0; p < size; p++) {
    const i = p * 4;
    if (authorizedWriteMask[p] === 255 && (!protectedMask || !protectedMask[p])
      && source.data[i + 3] === 255 && draft.data[i + 3] === 255) {
      writable[p] = 1;
      writableCount++;
    }
  }

  const opacityFit = fitThroughInkOpacity(source, draft, overlayMask, authorizedWriteMask, {
    inkRgb: input.inkRgb,
    shadowRgb: input.shadowRgb,
    cohortOpacity: input.cohortOpacity,
  });

  if (!writableCount) {
    return {
      writableCount: 0, opacityFit, invertedRgb: rgbaToRgbFloat(source.data, size), islands: [], duplicatedMatches: [],
      unsupported: [], srcVisible: [], vanished: [], appeared: [], drawn: [], writeBox: null,
    };
  }

  const srcRgb = rgbaToRgbFloat(source.data, size);
  const drfRgb = rgbaToRgbFloat(draft.data, size);
  const invertedRgb = opacityFit.valid
    ? invertThroughInkGammaSrgb(source, opacityFit.alphaMap, opacityFit.inkRgb, opacityFit.coverMap, opacityFit.shadowRgb)
    : srcRgb.slice();

  const unknownForBg = new Uint8Array(size);
  for (let p = 0; p < size; p++) {
    if (opacityFit.alphaMap[p]! > 0.02 || opacityFit.coverMap[p]! > 0.02
      || (protectedMask && protectedMask[p]) || source.data[p * 4 + 3] !== 255) {
      unknownForBg[p] = 1;
    }
  }
  const bg = nearestCleanSubstrate(srcRgb, unknownForBg, width, height);
  const nullGrad = opacityFit.valid
    ? computeInkNullspaceGradient(source, opacityFit.inkRgb, opacityFit.alphaMap, opacityFit.coverMap, bg)
    : rgbGradients(srcRgb, width, height).mag;

  const invGrad = rgbGradients(invertedRgb, width, height);
  const drfGrad = rgbGradients(drfRgb, width, height);
  const diffRgb = new Float32Array(size);
  const gDelta = new Float32Array(size);
  const invMoreThanDrf = new Uint8Array(size);
  const drfMoreThanInv = new Uint8Array(size);

  const uInk = opacityFit.valid ? inkChromaUnit(opacityFit.inkRgb) : null;
  const pureInkAxis = new Uint8Array(size);
  const writableNull = new Float32Array(writableCount);
  const writableDrfGrad = new Float32Array(writableCount);
  let wk = 0;

  for (let p = 0; p < size; p++) {
    const o = p * 3;
    const d0 = invertedRgb[o]! - drfRgb[o]!;
    const d1 = invertedRgb[o + 1]! - drfRgb[o + 1]!;
    const d2 = invertedRgb[o + 2]! - drfRgb[o + 2]!;
    diffRgb[p] = (Math.abs(d0) + Math.abs(d1) + Math.abs(d2)) / 3;

    let delSq = 0, dotSign = 0;
    for (let c = 0; c < 3; c++) {
      const ix = invGrad.gx[o + c]!, iy = invGrad.gy[o + c]!;
      const dx = drfGrad.gx[o + c]!, dy = drfGrad.gy[o + c]!;
      const ex = ix - dx, ey = iy - dy;
      delSq += ex * ex + ey * ey;
      dotSign += (ix + dx) * ex + (iy + dy) * ey;
    }
    gDelta[p] = Math.sqrt(delSq);
    if (dotSign > 0) invMoreThanDrf[p] = 1;
    else if (dotSign < 0) drfMoreThanInv[p] = 1;

    if (opacityFit.valid) {
      const dNorm = Math.hypot(d0, d1, d2);
      if (dNorm > 1e-4) {
        let isPure = false;
        if (uInk) {
          const proj = Math.abs(d0 * uInk[0] + d1 * uInk[1] + d2 * uInk[2]) / dNorm;
          if (proj > 0.88) isPure = true;
        }
        // Also reject differences strictly parallel to local ink displacement (O - B_local),
        // which arise from residual ink slivers rather than erased achromatic hardware.
        if (!isPure) {
          const disp0 = opacityFit.inkRgb[0] - bg[o]!;
          const disp1 = opacityFit.inkRgb[1] - bg[o + 1]!;
          const disp2 = opacityFit.inkRgb[2] - bg[o + 2]!;
          const dispNorm = Math.hypot(disp0, disp1, disp2);
          if (dispNorm >= 24) {
            const dispProj = Math.abs(d0 * disp0 + d1 * disp1 + d2 * disp2) / (dNorm * dispNorm);
            if (dispProj > 0.90) isPure = true;
          }
        }
        if (isPure) pureInkAxis[p] = 1;
      }
    }

    if (writable[p]) {
      writableNull[wk] = nullGrad[p]!;
      writableDrfGrad[wk] = drfGrad.mag[p]!;
      wk++;
    }
  }

  const sigmaGrad = Math.max(2.2, quantile(writableNull, writableCount, 0.25));
  const sigmaDrf = Math.max(2.2, quantile(writableDrfGrad, writableCount, 0.25));
  const nullSnr = new Float32Array(size);
  for (let p = 0; p < size; p++) nullSnr[p] = nullGrad[p]! / sigmaGrad;

  // --- 1. Through-ink hardware/structure island detection ---
  const islands: ThroughInkHardwareIsland[] = [];
  if (opacityFit.valid) {
    const overlayBin = new Uint8Array(size);
    for (let p = 0; p < size; p++) if (overlayMask[p]) overlayBin[p] = 1;
    const overlayNear = binaryDilateCross(overlayBin, width, height, 1);

    // Exclude steep ink/shadow rim transitions (glyph-to-shadow rims and 4:2:0 chroma ringing)
    // when confirming erased islands, matching hardwareInventoryGuard.py's non-rim SNR check.
    const rimSeed = new Uint8Array(size);
    const coverSobel = sobelSingleChannel(opacityFit.coverMap, width, height);
    let chromaSobel: { gx: Float32Array; gy: Float32Array } | null = null;
    if (uInk) {
      const srcChroma = new Float32Array(size);
      for (let p = 0; p < size; p++) {
        const o = p * 3;
        srcChroma[p] = srcRgb[o]! * uInk[0] + srcRgb[o + 1]! * uInk[1] + srcRgb[o + 2]! * uInk[2];
      }
      chromaSobel = sobelSingleChannel(srcChroma, width, height);
    }
    for (let p = 0; p < size; p++) {
      const gCover = Math.hypot(coverSobel.gx[p]!, coverSobel.gy[p]!);
      const gChroma = chromaSobel ? Math.hypot(chromaSobel.gx[p]!, chromaSobel.gy[p]!) : 0;
      if (gChroma > 12 || gCover > 0.08) rimSeed[p] = 1;
    }
    const overlayRim = binaryDilateCross(rimSeed, width, height, 1);
    const nonRimNullVals: number[] = [];
    for (let p = 0; p < size; p++) {
      if (writable[p] && !overlayRim[p]) nonRimNullVals.push(nullGrad[p]!);
    }
    const sigmaNonRim = nonRimNullVals.length >= 64
      ? Math.max(2.2, quantile(nonRimNullVals, nonRimNullVals.length, 0.5))
      : sigmaGrad;

    const hwEdge = new Uint8Array(size);
    const erasedSeed = new Uint8Array(size);
    const hwEdgeOrErased = new Uint8Array(size);
    const hwThresh = Math.max(10, snrThreshold * sigmaGrad);
    const invThresh = Math.max(10, 3.2 * sigmaGrad);
    const erNullThresh = Math.max(9, 2.8 * sigmaGrad);
    const erInvThresh = Math.max(11, 3.0 * sigmaGrad);
    const erDelThresh = Math.max(10, 2.8 * sigmaGrad);

    for (let p = 0; p < size; p++) {
      if (!writable[p]) continue;
      if (nullGrad[p]! >= hwThresh && invGrad.mag[p]! >= invThresh) hwEdge[p] = 1;
      // Scope through-ink erasure seeds to the removed-ink footprint (plus 1-px stitch) so
      // non-ink regions remain governed by direct source-backed damage detectors.
      if (overlayNear[p] && !pureInkAxis[p] && nullGrad[p]! >= erNullThresh && invGrad.mag[p]! >= erInvThresh
        && gDelta[p]! >= erDelThresh && diffRgb[p]! >= 10 && invMoreThanDrf[p]) {
        erasedSeed[p] = 1;
      }
      if (hwEdge[p] || erasedSeed[p]) hwEdgeOrErased[p] = 1;
    }

    const candidates = binaryCloseSquare(hwEdgeOrErased, width, height, 2);
    const erasedClusters = binaryCloseSquare(erasedSeed, width, height, 2);
    for (let p = 0; p < size; p++) {
      if (!writable[p]) {
        candidates[p] = 0;
        erasedClusters[p] = 0;
      }
    }

    const seen = new Uint8Array(size);
    for (const [maskSource, requireErased] of [[erasedClusters, true], [candidates, false]] as const) {
      const masked = new Uint8Array(size);
      for (let p = 0; p < size; p++) if (maskSource[p] && !seen[p]) masked[p] = 1;
      const { labels, count, boxes, sizes } = labelComponents4(masked, width, height);
      for (let id = 1; id <= count; id++) {
        if (sizes[id - 1]! < 12) continue;
        const box = boxes[id - 1]!;
        if (box.width < 4 || box.height < 4) continue;
        const comp = new Uint8Array(size);
        for (let y = box.y; y < box.y + box.height; y++) {
          const row = y * width;
          for (let x = box.x; x < box.x + box.width; x++) {
            if (labels[row + x] === id) comp[row + x] = 1;
          }
        }
        let tight: Uint8Array;
        if (requireErased) {
          // Grow by at most 1 px into adjacent erased strokes inside the ink footprint so Sobel support + feather stays strictly within the 4-px collar.
          const halo = binaryDilateCross(comp, width, height, 1);
          tight = new Uint8Array(size);
          for (let p = 0; p < size; p++) {
            if ((comp[p] && diffRgb[p]! >= 6) || (halo[p] && writable[p] && overlayNear[p] && !pureInkAxis[p] && diffRgb[p]! >= 9)) {
              tight[p] = 1;
            }
          }
        } else {
          tight = comp;
        }

        let area = 0, srcESum = 0, drfESum = 0, diffSum = 0, oobScalarCount = 0;
        let dotG = 0, normInv = 0, sumX = 0, sumY = 0;
        let x0 = width, y0 = height, x1 = 0, y1 = 0;
        const snrVals: number[] = [];
        const nonRimSnrVals: number[] = [];
        const fallbackAlpha = opacityFit.alphaScalar;
        const fallbackInvAlpha = Math.max(1 - fallbackAlpha, 0.12);
        for (let p = 0; p < size; p++) {
          if (!tight[p]) continue;
          area++;
          srcESum += invGrad.mag[p]!;
          drfESum += drfGrad.mag[p]!;
          diffSum += diffRgb[p]!;
          snrVals.push(nullGrad[p]! / sigmaGrad);
          if (!overlayRim[p]) nonRimSnrVals.push(nullGrad[p]! / sigmaNonRim);
          const o = p * 3;
          if (requireErased && opacityFit.usedFallback) {
            let maxExc = 0;
            for (let c = 0; c < 3; c++) {
              const clean = (srcRgb[o + c]! - fallbackAlpha * opacityFit.inkRgb[c]!) / fallbackInvAlpha;
              const exc = clean < 0 ? -clean : clean > 255 ? clean - 255 : 0;
              if (exc > maxExc) maxExc = exc;
            }
            if (maxExc > 16) oobScalarCount++;
          }
          for (let c = 0; c < 3; c++) {
            const ix = invGrad.gx[o + c]!, iy = invGrad.gy[o + c]!;
            const dx = drfGrad.gx[o + c]!, dy = drfGrad.gy[o + c]!;
            dotG += ix * dx + iy * dy;
            normInv += ix * ix + iy * iy;
          }
          const x = p % width;
          const y = (p - x) / width;
          sumX += x; sumY += y;
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
        if (area < 12) continue;
        const srcE = srcESum / area;
        const drfE = drfESum / area;
        const ratio = drfE / Math.max(srcE, 1e-6);
        const dirAlign = dotG / Math.max(normInv, 1e-6);
        const meanDiff = diffSum / area;
        const peakSnr = quantile(snrVals, area, 0.9);
        const nonRimPeakSnr = nonRimSnrVals.length >= 6 ? quantile(nonRimSnrVals, nonRimSnrVals.length, 0.9) : 0;
        if (peakSnr < snrThreshold && !requireErased) continue;
        // Under a prior-guessed opacity, opaque bevels and highlights invert far outside [0, 255]^3.
        const fallbackGamutOk = !opacityFit.usedFallback || oobScalarCount / area <= 0.65;
        const isErased = requireErased
          && fallbackGamutOk
          && (ratio < erasureRatio || (dirAlign < 0.35 && ratio < 0.52))
          && meanDiff >= 9
          && peakSnr >= 2.8
          && (nonRimSnrVals.length >= 4 ? nonRimPeakSnr >= 2.5 : peakSnr >= snrThreshold);
        if (requireErased && !isErased) continue;
        const mask255 = new Uint8Array(size);
        for (let p = 0; p < size; p++) {
          if (tight[p]) {
            seen[p] = 1;
            mask255[p] = 255;
          }
        }
        islands.push({
          bbox: { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 },
          mask: mask255,
          snr: peakSnr,
          sourceEnergy: srcE,
          draftEnergy: drfE,
          energyRatio: ratio,
          directionalAlignment: dirAlign,
          erased: isErased,
          area,
          centroid: [sumX / area, sumY / area],
        });
      }
    }
  }

  // --- 2. Duplicated donor hardware & unsupported 2D stamp detection ---
  // Without a valid through-ink inversion, pixels inside overlayMask are occluded in source and
  // cannot distinguish legitimately reconstructed periodic structure from an introduced donor clone.
  const introduced = new Uint8Array(size);
  let introducedCount = 0;
  const drfThresh = Math.max(11, 3.0 * sigmaDrf);
  const delThresh = Math.max(11, 2.8 * sigmaDrf);
  for (let p = 0; p < size; p++) {
    if (writable[p] && (opacityFit.valid || !overlayMask[p]) && !pureInkAxis[p] && drfGrad.mag[p]! >= drfThresh
      && gDelta[p]! >= delThresh && diffRgb[p]! >= 10 && drfMoreThanInv[p]) {
      introduced[p] = 1;
      introducedCount++;
    }
  }

  const duplicatedMatches: DuplicateHardwareMatch[] = [];
  const unsupportedCentroids: [number, number][] = [];

  if (introducedCount >= 8) {
    const closedIntro = binaryCloseSquare(introduced, width, height, 2);
    for (let p = 0; p < size; p++) if (!writable[p]) closedIntro[p] = 0;
    const { labels, count, boxes, sizes } = labelComponents4(closedIntro, width, height);

    const lumaDrf = lumaPlaneFromRgba(draft.data, size);
    const lumaInv = lumaPlaneFromRgbFloat(invertedRgb, size);
    const deltaLuma = new Float32Array(size);
    for (let p = 0; p < size; p++) deltaLuma[p] = lumaDrf[p]! - lumaInv[p]!;
    const hpDrf = new Float32Array(size);
    const blurDrf = gaussianBlurSingle(lumaDrf, width, height, 5.0);
    for (let p = 0; p < size; p++) hpDrf[p] = lumaDrf[p]! - blurDrf[p]!;
    const drfSobel = sobelSingleChannel(lumaDrf, width, height);
    const planes = [lumaDrf, hpDrf, drfSobel.gx, drfSobel.gy] as const;

    const specCache = new Map<string, Spectrum2D>();
    const getSpecFor = (planeIdx: number) => (fftW: number, fftH: number, square: boolean): Spectrum2D => {
      const key = `${planeIdx}:${fftW},${fftH}:${square ? 1 : 0}`;
      let spec = specCache.get(key);
      if (!spec) {
        const plane = planes[planeIdx]!;
        const f64 = new Float64Array(size);
        if (square) for (let i = 0; i < size; i++) f64[i] = plane[i]! * plane[i]!;
        else for (let i = 0; i < size; i++) f64[i] = plane[i]!;
        spec = fft2dReal(f64, width, height, fftW, fftH);
        specCache.set(key, spec);
      }
      return spec;
    };

    for (let id = 1; id <= count; id++) {
      if (sizes[id - 1]! < 12) continue;
      const box = boxes[id - 1]!;
      const comp = new Uint8Array(size);
      for (let y = box.y; y < box.y + box.height; y++) {
        const row = y * width;
        for (let x = box.x; x < box.x + box.width; x++) {
          if (labels[row + x] === id) comp[row + x] = 1;
        }
      }
      const dil = binaryDilateCross(comp, width, height, 1);
      const tight = new Uint8Array(size);
      let area = 0, srcESum = 0, drfESum = 0, delESum = 0, diffSum = 0, dotG = 0, normDrf = 0;
      let sumX = 0, sumY = 0;
      let x0 = width, y0 = height, x1 = 0, y1 = 0;
      const snrIntro: number[] = [];
      for (let p = 0; p < size; p++) {
        if (!dil[p] || !writable[p] || (!comp[p] && diffRgb[p]! < 4)) continue;
        tight[p] = 255;
        area++;
        srcESum += invGrad.mag[p]!;
        drfESum += drfGrad.mag[p]!;
        delESum += gDelta[p]!;
        diffSum += diffRgb[p]!;
        if (introduced[p]) snrIntro.push(nullSnr[p]!);
        const o = p * 3;
        for (let c = 0; c < 3; c++) {
          const ix = invGrad.gx[o + c]!, iy = invGrad.gy[o + c]!;
          const dx = drfGrad.gx[o + c]!, dy = drfGrad.gy[o + c]!;
          dotG += ix * dx + iy * dy;
          normDrf += dx * dx + dy * dy;
        }
        const x = p % width;
        const y = (p - x) / width;
        sumX += x; sumY += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (area < 12) continue;
      const wBox = x1 - x0 + 1;
      const hBox = y1 - y0 + 1;
      if (wBox < 4 || hBox < 4) continue;
      const srcE = srcESum / area;
      const drfE = drfESum / area;
      const delE = delESum / area;
      const dirDrf = dotG / Math.max(normDrf, 1e-6);
      if (delE < 12 || drfE <= 1.12 * srcE || dirDrf >= 0.65) continue;
      const compact = Math.max(wBox, hBox) <= 85 && Math.max(wBox / hBox, hBox / wBox) <= 8;
      if (!compact) continue;
      // Require 2D corner/stroke variation so a straight 1D rail or silhouette edge cannot self-match along itself.
      let jxx = 0, jyy = 0, jxy = 0;
      for (let y = y0; y <= y1; y++) {
        const row = y * width;
        for (let x = x0; x <= x1; x++) {
          const p = row + x;
          if (!tight[p]) continue;
          const lx = drfSobel.gx[p]!;
          const ly = drfSobel.gy[p]!;
          jxx += lx * lx;
          jyy += ly * ly;
          jxy += lx * ly;
        }
      }
      const tr = jxx + jyy;
      const disc = Math.sqrt(Math.max(0, (jxx - jyy) * (jxx - jyy) + 4 * jxy * jxy));
      const isotropy = (0.5 * (tr - disc)) / Math.max(0.5 * (tr + disc), 1e-6);
      if (isotropy < 0.08) continue;

      const px0 = Math.max(0, x0 - 1), py0 = Math.max(0, y0 - 1);
      const px1 = Math.min(width, x1 + 2), py1 = Math.min(height, y1 + 2);
      const tw = px1 - px0, th = py1 - py0;
      const padBox: PixelRect = { x: px0, y: py0, width: tw, height: th };

      const slicePlane = (plane: Float32Array): Float64Array => {
        const crop = new Float64Array(tw * th);
        for (let ry = 0; ry < th; ry++) {
          const srcRow = (py0 + ry) * width + px0;
          const dstRow = ry * tw;
          for (let rx = 0; rx < tw; rx++) crop[dstRow + rx] = plane[srcRow + rx]!;
        }
        return crop;
      };
      const tplLuma = slicePlane(lumaDrf);
      const tplHp = slicePlane(hpDrf);
      const deltaCropF32 = new Float32Array(tw * th);
      const strokeMask = new Uint8Array(tw * th);
      for (let ry = 0; ry < th; ry++) {
        const srcRow = (py0 + ry) * width + px0;
        const dstRow = ry * tw;
        for (let rx = 0; rx < tw; rx++) {
          const v = deltaLuma[srcRow + rx]!;
          deltaCropF32[dstRow + rx] = v;
          if (Math.abs(v) >= 8) strokeMask[dstRow + rx] = 1;
        }
      }
      const strokeDil = binaryDilateCross(strokeMask, tw, th, 1);
      const strokeW = new Float64Array(tw * th);
      const deltaCropF64 = new Float64Array(tw * th);
      for (let i = 0; i < tw * th; i++) {
        strokeW[i] = strokeDil[i]!;
        deltaCropF64[i] = deltaCropF32[i]!;
      }

      const mLuma = fftZnccBestMatch(lumaDrf, width, height, tplLuma, tw, th, padBox, getSpecFor(0));
      const mHp = fftZnccBestMatch(hpDrf, width, height, tplHp, tw, th, padBox, getSpecFor(1));
      const mMaskHp = fftMaskedZnccBestMatch(hpDrf, width, height, deltaCropF64, strokeW, tw, th, padBox, getSpecFor(1));
      const mMaskLuma = fftMaskedZnccBestMatch(lumaDrf, width, height, deltaCropF64, strokeW, tw, th, padBox, getSpecFor(0));
      const dSobel = sobelSingleChannel(deltaCropF32, tw, th);
      const mGx = fftMaskedZnccBestMatch(planes[2], width, height, Float64Array.from(dSobel.gx), strokeW, tw, th, padBox, getSpecFor(2));
      const mGy = fftMaskedZnccBestMatch(planes[3], width, height, Float64Array.from(dSobel.gy), strokeW, tw, th, padBox, getSpecFor(3));
      const sameDonor = mGx.donorBox.x === mGy.donorBox.x && mGx.donorBox.y === mGy.donorBox.y;
      const nccGrad = sameDonor ? 0.5 * (mGx.ncc + mGy.ncc) : Math.min(mGx.ncc, mGy.ncc);

      let bestNcc = mLuma.ncc;
      let donorBox = mLuma.donorBox;
      for (const [score, boxCand] of [
        [mHp.ncc, mHp.donorBox],
        [mMaskHp.ncc, mMaskHp.donorBox],
        [mMaskLuma.ncc, mMaskLuma.donorBox],
        [nccGrad, mGx.donorBox],
      ] as const) {
        if (score > bestNcc) {
          bestNcc = score;
          donorBox = boxCand;
        }
      }

      if (bestNcc >= nccThreshold) {
        duplicatedMatches.push({
          bbox: { x: x0, y: y0, width: wBox, height: hBox },
          mask: tight,
          donorBbox: donorBox,
          offset: [px0 - donorBox.x, py0 - donorBox.y],
          ncc: bestNcc,
          sourceEnergy: srcE,
          draftEnergy: drfE,
          area,
        });
      } else if (opacityFit.valid) {
        const flatSource = snrIntro.length > 0 && quantile(snrIntro, snrIntro.length, 0.9) < 2.0;
        const replacedWith2d = drfE >= 1.8 * srcE && dirDrf < 0.25 && diffSum / area >= 20 && isotropy >= 0.2;
        if (flatSource || replacedWith2d) {
          unsupportedCentroids.push([sumX / area, sumY / area]);
        }
      }
    }
  }

  // --- 2b. Visible hardware deleted or added, under any occluder ---
  // Compact hardware the source shows inside the write area (outside the mark) must survive, and the draft may not
  // draw new compact hardware where the source had none. The lattice decides which of these are repeated hardware.
  const notWritable = Uint8Array.from(writable, value => (value ? 0 : 1));
  const srcPts = detectCleanHardwareCentroids(source, notWritable);
  const drfPts = detectCleanHardwareCentroids(draft, notWritable);
  const core = input.markCore ?? overlayMask;
  const at = ([x, y]: readonly [number, number]) => clamp(Math.round(y), 0, height - 1) * width + clamp(Math.round(x), 0, width - 1);
  const near = (pts: readonly (readonly [number, number])[], [x, y]: readonly [number, number]) =>
    pts.some(([px, py]) => Math.hypot(px - x, py - y) <= HARDWARE_MATCH_PX);
  const changedNear = ([x, y]: readonly [number, number]): boolean => {
    let sum = 0, n = 0;
    const cx = Math.round(x), cy = Math.round(y);
    for (let yy = Math.max(0, cy - 2); yy <= Math.min(height - 1, cy + 2); yy++) {
      for (let xx = Math.max(0, cx - 2); xx <= Math.min(width - 1, cx + 2); xx++) {
        const i = (yy * width + xx) * 4;
        sum += (Math.abs(source.data[i]! - draft.data[i]!) + Math.abs(source.data[i + 1]! - draft.data[i + 1]!)
          + Math.abs(source.data[i + 2]! - draft.data[i + 2]!)) / 3;
        n++;
      }
    }
    return n > 0 && sum / n >= 10;
  };
  const srcVisible = srcPts.filter(pt => !core[at(pt)]);
  const vanished = srcVisible.filter(pt => !near(drfPts, pt) && changedNear(pt));
  const appearedPts = drfPts.filter(pt => !near(srcPts, pt) && changedNear(pt));
  // Without a known mark, everything writable may be under it: only the photo outside the write area is evidence.
  const hidden = appearedPts.length && input.acceptVisibleCompletions && !opacityFit.valid
    ? binaryDilateCross(input.markCore?.some(Boolean) ? input.markCore : writable, width, height, 2) : null;
  const sourceLuma = hidden ? lumaPlaneFromRgba(source.data, size) : null;
  const draftLuma = hidden ? lumaPlaneFromRgba(draft.data, size) : null;
  const appeared = appearedPts.map(pt => ({
    pt, underMark: Boolean(core[at(pt)]), throughInk: opacityFit.valid,
    completed: hidden !== null && completesVisibleRound(sourceLuma!, draftLuma!, hidden, width, height, pt),
  }));

  let bx0 = width, by0 = height, bx1 = -1, by1 = -1;
  for (let p = 0; p < size; p++) {
    if (!writable[p]) continue;
    const x = p % width, y = (p - x) / width;
    if (x < bx0) bx0 = x; if (x > bx1) bx1 = x;
    if (y < by0) by0 = y; if (y > by1) by1 = y;
  }
  return {
    writableCount, opacityFit, invertedRgb, islands, duplicatedMatches, unsupported: unsupportedCentroids,
    srcVisible, vanished, appeared, drawn: drfPts, writeBox: { x: bx0, y: by0, width: bx1 - bx0 + 1, height: by1 - by0 + 1 },
  };
}

/** Fit the lattices over every pass's evidence and decide the verdict. */
function finishHardwareInventory(
  measured: HardwareInventoryMeasure,
  cleanPts: readonly (readonly [number, number])[],
  input: ThroughInkHardwareInput,
  tiling: Readonly<{ tiles: number; maxTilePixels: number }>,
): HardwareInventoryAudit {
  const { width, height } = input.source;
  const snrThreshold = input.snrThreshold ?? DEFAULT_SNR_THRESHOLD;
  const { opacityFit, invertedRgb, islands, duplicatedMatches } = measured;
  const base = { unaudited: 0, tiles: tiling.tiles, maxTilePixels: tiling.maxTilePixels };
  if (!measured.writableCount) {
    return {
      admitted: true, opacityFit, invertedRgb, erasedIslands: [], intactIslands: [], duplicatedMatches: [], lattice: EMPTY_LATTICE,
      hallucinatedCount: 0,
      stats: {
        reached: 0, triggered: 0, latticeFitted: 0, latticeMissing: 0, erasedCount: 0, duplicatedCount: 0, hallucinatedCount: 0,
        minEdgeRetention: 1, adversarialRejected: 0, ...base, latticeRemoved: 0, latticeAdded: 0, opaqueInvented: 0, opaqueCompleted: 0,
      },
    };
  }
  const erasedIslands = islands.filter(item => item.erased);
  const intactIslands = islands.filter(item => !item.erased);

  // --- 3. Periodic hardware lattice audit ---
  const candPts: [number, number][] = [
    ...intactIslands.map(i => [i.centroid[0], i.centroid[1]] as [number, number]),
    ...duplicatedMatches.map(m => [m.bbox.x + m.bbox.width * 0.5, m.bbox.y + m.bbox.height * 0.5] as [number, number]),
    ...measured.drawn.map(([x, y]) => [x, y] as [number, number]),
  ];
  const lattice = fitPeriodicHardwareLattice(cleanPts, {
    authorizedMask: input.authorizedWriteMask,
    width,
    height,
    candidateCentroids: candPts,
  });
  // A missing site is one the mark hid; a visible site the source shows blank is not missing (a visible element the
  // draft deleted is latticeRemoved below).
  const core = input.markCore ?? input.overlayMask;
  const hidden = ([x, y]: readonly [number, number]) =>
    Boolean(core[clamp(Math.round(y), 0, height - 1) * width + clamp(Math.round(x), 0, width - 1)]);
  const latticeMissing = lattice.fitted ? lattice.missingSites.filter(hidden).length : 0;
  let hallucinatedCount = 0;
  for (const [ux, uy] of measured.unsupported) {
    const onLattice = lattice.expectedSites.some(([sx, sy]) => Math.hypot(ux - sx, uy - sy) <= LATTICE_SITE_PX);
    if (!onLattice) hallucinatedCount++;
  }
  // Repeated hardware: the lattice is fitted on clean hardware outside the write area only (with fullFrameContext, the
  // whole frame around a crop), so the mark's own glyphs can never define it. A source-visible element on a lattice
  // site that the draft deleted, or a blank visible site the draft filled, changes the product's hardware.
  const onSite = ([x, y]: readonly [number, number]) =>
    lattice.fitted && lattice.expectedSites.some(([sx, sy]) => Math.hypot(x - sx, y - sy) <= LATTICE_SITE_PX);
  const latticeRemoved = measured.vanished.filter(onSite).length;
  const latticeAdded = measured.appeared.filter(item => !item.underMark && onSite(item.pt)).length;
  // Over an opaque occluder the source cannot attest anything; new compact hardware is invented unless the lattice
  // predicts it there (through translucent ink the unsupported-stamp check above decides instead). A surround already
  // dotted with compact off-lattice detail (speckle, grain, knots) abstains: there a new blob is texture continuation.
  const box = measured.writeBox;
  const ringClutter = box ? cleanPts.filter(([x, y]) => x >= box.x - 48 && x < box.x + box.width + 48
    && y >= box.y - 48 && y < box.y + box.height + 48 && !onSite([x, y])).length : 0;
  const opaqueNew = ringClutter >= 3 ? [] : measured.appeared.filter(item => !item.throughInk && !onSite(item.pt));
  const opaqueCompleted = opaqueNew.filter(item => item.completed).length;
  const opaqueInvented = opaqueNew.length - opaqueCompleted;
  hallucinatedCount += opaqueInvented;
  let minEdgeRetention = 1;
  for (const island of islands) {
    if (island.snr >= snrThreshold && island.energyRatio < minEdgeRetention) {
      minEdgeRetention = island.energyRatio;
    }
  }

  const admitted = erasedIslands.length === 0 && duplicatedMatches.length === 0
    && latticeMissing === 0 && hallucinatedCount === 0 && latticeRemoved === 0 && latticeAdded === 0;
  return {
    admitted,
    opacityFit,
    invertedRgb,
    erasedIslands,
    intactIslands,
    duplicatedMatches,
    lattice,
    hallucinatedCount,
    stats: {
      reached: 1,
      triggered: admitted ? 0 : 1,
      latticeFitted: lattice.fitted ? 1 : 0,
      latticeMissing,
      erasedCount: erasedIslands.length,
      duplicatedCount: duplicatedMatches.length,
      hallucinatedCount,
      minEdgeRetention,
      adversarialRejected: admitted ? 0 : 1,
      ...base,
      latticeRemoved,
      latticeAdded,
      opaqueInvented,
      opaqueCompleted,
    },
  };
}

function cropRaster(image: Raster, rect: PixelRect): Raster {
  const data = new Uint8Array(rect.width * rect.height * 4);
  for (let y = 0; y < rect.height; y++) {
    const from = ((rect.y + y) * image.width + rect.x) * 4;
    data.set(image.data.subarray(from, from + rect.width * 4), y * rect.width * 4);
  }
  return { width: rect.width, height: rect.height, data };
}

function cropPlane(plane: Uint8Array, width: number, rect: PixelRect, core?: PixelRect): Uint8Array {
  const out = new Uint8Array(rect.width * rect.height);
  for (let y = 0; y < rect.height; y++) {
    const gy = rect.y + y;
    if (core && (gy < core.y || gy >= core.y + core.height)) continue;
    for (let x = 0; x < rect.width; x++) {
      const gx = rect.x + x;
      if (core && (gx < core.x || gx >= core.x + core.width)) continue;
      out[y * rect.width + x] = plane[gy * width + gx]!;
    }
  }
  return out;
}

function padRect(core: PixelRect, pad: number, width: number, height: number): PixelRect {
  const x = Math.max(0, core.x - pad), y = Math.max(0, core.y - pad);
  return { x, y, width: Math.min(width, core.x + core.width + pad) - x, height: Math.min(height, core.y + core.height + pad) - y };
}

function splitRect(rect: PixelRect, step: number): PixelRect[] {
  const out: PixelRect[] = [];
  for (let y = rect.y; y < rect.y + rect.height; y += step) {
    for (let x = rect.x; x < rect.x + rect.width; x += step) {
      out.push({ x, y, width: Math.min(step, rect.x + rect.width - x), height: Math.min(step, rect.y + rect.height - y) });
    }
  }
  return out;
}

/** Clean hardware centroids over `rect` of `image`, detected in bounded crops; a centroid belongs to its crop's core. */
function detectCleanHardwareCentroidsTiled(
  image: Raster,
  excludedAt: (x: number, y: number) => boolean,
  rect: PixelRect,
): [number, number][] {
  const out: [number, number][] = [];
  for (const core of splitRect(rect, CONTEXT_TILE_CORE)) {
    const crop = padRect(core, CONTEXT_TILE_PAD, image.width, image.height);
    const excluded = new Uint8Array(crop.width * crop.height);
    for (let y = 0; y < crop.height; y++) {
      for (let x = 0; x < crop.width; x++) if (excludedAt(crop.x + x, crop.y + y)) excluded[y * crop.width + x] = 1;
    }
    for (const [cx, cy] of detectCleanHardwareCentroids(cropRaster(image, crop), excluded)) {
      const gx = cx + crop.x, gy = cy + crop.y;
      if (gx >= core.x && gx < core.x + core.width && gy >= core.y && gy < core.y + core.height) out.push([gx, gy]);
    }
  }
  out.sort((a, b) => Math.round(a[1] * 10) - Math.round(b[1] * 10) || Math.round(a[0] * 10) - Math.round(b[0] * 10));
  return out;
}

/**
 * Clean centroids from the whole frame around a crop (input.fullFrameContext), in crop coordinates. The search spans
 * the crop plus max(512, crop side) on every side, which holds at least one neighbouring unit of a door or panel row.
 */
function contextCleanCentroids(input: ThroughInkHardwareInput): [number, number][] | null {
  const context = input.fullFrameContext;
  if (!context) return null;
  const { width, height } = input.source;
  const frame = context.raster;
  const roi: PixelRect = { x: context.x, y: context.y, width, height };
  const span = padRect(roi, Math.max(512, width, height), frame.width, frame.height);
  const { authorizedWriteMask, protectedMask } = input;
  const excludedAt = (fx: number, fy: number): boolean => {
    const x = fx - roi.x, y = fy - roi.y;
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    const p = y * width + x;
    return authorizedWriteMask[p] === 255 || Boolean(protectedMask && protectedMask[p]);
  };
  return detectCleanHardwareCentroidsTiled(frame, excludedAt, span).map(([x, y]) => [x - roi.x, y - roi.y]);
}

/**
 * Above the single-pass limit: audit only the write area's bounding box, in crops whose core plus context pad stay
 * within MAX_THROUGH_INK_PIXELS. Each written pixel belongs to exactly one crop core; donors and context come from the
 * pad. The opacity fit of the crop with the most mark pixels seeds the ink for the others. Fails closed when the
 * crop count or the retained output would exceed its bound.
 */
function auditHardwareInventoryFocused(input: ThroughInkHardwareInput): HardwareInventoryAudit {
  const { source, draft, authorizedWriteMask, overlayMask, protectedMask } = input;
  const { width, height } = source;
  const size = width * height;
  const retain = input.retainRasters !== false;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (authorizedWriteMask[p] !== 255 || (protectedMask && protectedMask[p]) || source.data[p * 4 + 3] !== 255 || draft.data[p * 4 + 3] !== 255) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) {
    const opacityFit = emptyOpacityFit(retain ? size : 0, input);
    const empty: HardwareInventoryMeasure = {
      writableCount: 0, opacityFit, invertedRgb: retain ? rgbaToRgbFloat(source.data, size) : new Float32Array(0),
      islands: [], duplicatedMatches: [], unsupported: [], srcVisible: [], vanished: [], appeared: [], drawn: [], writeBox: null,
    };
    return finishHardwareInventory(empty, [], input, { tiles: 0, maxTilePixels: 0 });
  }
  if (retain && size > MAX_RETAINED_AUDIT_PIXELS) return unauditedHardwareInventory(input, 0);
  const box: PixelRect = { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  const whole = padRect(box, AUDIT_TILE_PAD, width, height);
  const cores = whole.width * whole.height <= MAX_THROUGH_INK_PIXELS ? [box] : splitRect(box, AUDIT_TILE_CORE);
  if (cores.length > MAX_AUDIT_TILES) return unauditedHardwareInventory(input, cores.length);

  const overlayIn = (core: PixelRect) => {
    let n = 0;
    for (let y = core.y; y < core.y + core.height; y++) for (let x = core.x; x < core.x + core.width; x++) if (overlayMask[y * width + x]) n++;
    return n;
  };
  const ordered = cores.map(core => ({ core, mark: overlayIn(core) })).sort((a, b) => b.mark - a.mark).map(item => item.core);

  let ink: Pick<ThroughInkHardwareInput, 'inkRgb' | 'shadowRgb' | 'cohortOpacity'> = {
    inkRgb: input.inkRgb, shadowRgb: input.shadowRgb, cohortOpacity: input.cohortOpacity,
  };
  let reference: ThroughInkOpacityFit | null = null;
  const invertedRgb = retain ? rgbaToRgbFloat(source.data, size) : new Float32Array(0);
  const alphaMap = new Float32Array(retain ? size : 0);
  const coverMap = new Float32Array(retain ? size : 0);
  const islands: ThroughInkHardwareIsland[] = [];
  const duplicatedMatches: DuplicateHardwareMatch[] = [];
  const unsupported: [number, number][] = [];
  const srcVisible: [number, number][] = [];
  const vanished: [number, number][] = [];
  const appeared: { pt: readonly [number, number]; underMark: boolean; throughInk: boolean; completed: boolean }[] = [];
  const drawn: [number, number][] = [];
  let writableCount = 0, maxTilePixels = 0;
  const toFrame = (crop: PixelRect, mask: Uint8Array): Uint8Array => {
    if (!retain) return new Uint8Array(0);
    const out = new Uint8Array(size);
    for (let y = 0; y < crop.height; y++) out.set(mask.subarray(y * crop.width, (y + 1) * crop.width), (crop.y + y) * width + crop.x);
    return out;
  };
  const shift = (crop: PixelRect, [x, y]: readonly [number, number]): [number, number] => [x + crop.x, y + crop.y];
  const shiftBox = (crop: PixelRect, b: PixelRect): PixelRect => ({ ...b, x: b.x + crop.x, y: b.y + crop.y });

  for (const core of ordered) {
    const crop = padRect(core, AUDIT_TILE_PAD, width, height);
    maxTilePixels = Math.max(maxTilePixels, crop.width * crop.height);
    const measured = measureHardwareInventory({
      ...input,
      ...ink,
      source: cropRaster(source, crop),
      draft: cropRaster(draft, crop),
      authorizedWriteMask: cropPlane(authorizedWriteMask, width, crop, core),
      overlayMask: cropPlane(overlayMask, width, crop),
      ...(protectedMask ? { protectedMask: cropPlane(protectedMask, width, crop) } : {}),
      ...(input.markCore ? { markCore: cropPlane(input.markCore, width, crop) } : {}),
      fullFrameContext: undefined,
    });
    if (!reference) {
      reference = measured.opacityFit;
      if (measured.opacityFit.valid && !input.inkRgb) {
        ink = { inkRgb: measured.opacityFit.inkRgb, shadowRgb: measured.opacityFit.shadowRgb, cohortOpacity: measured.opacityFit.alphaScalar };
      }
    }
    if (!measured.writableCount) continue;
    writableCount += measured.writableCount;
    if (retain) {
      for (let y = core.y; y < core.y + core.height; y++) {
        for (let x = core.x; x < core.x + core.width; x++) {
          const p = y * width + x;
          const q = (y - crop.y) * crop.width + (x - crop.x);
          alphaMap[p] = measured.opacityFit.alphaMap[q]!;
          coverMap[p] = measured.opacityFit.coverMap[q]!;
          invertedRgb[p * 3] = measured.invertedRgb[q * 3]!;
          invertedRgb[p * 3 + 1] = measured.invertedRgb[q * 3 + 1]!;
          invertedRgb[p * 3 + 2] = measured.invertedRgb[q * 3 + 2]!;
        }
      }
    }
    for (const island of measured.islands) {
      islands.push({ ...island, bbox: shiftBox(crop, island.bbox), mask: toFrame(crop, island.mask), centroid: shift(crop, island.centroid) });
    }
    for (const match of measured.duplicatedMatches) {
      duplicatedMatches.push({ ...match, bbox: shiftBox(crop, match.bbox), donorBbox: shiftBox(crop, match.donorBbox), mask: toFrame(crop, match.mask) });
    }
    for (const pt of measured.unsupported) unsupported.push(shift(crop, pt));
    for (const pt of measured.srcVisible) srcVisible.push(shift(crop, pt));
    for (const pt of measured.vanished) vanished.push(shift(crop, pt));
    for (const item of measured.appeared) appeared.push({ ...item, pt: shift(crop, item.pt) });
    for (const pt of measured.drawn) drawn.push(shift(crop, pt));
  }
  const fit = reference ?? emptyOpacityFit(0, input);
  const opacityFit: ThroughInkOpacityFit = { ...fit, alphaMap, coverMap };
  const cleanPts = input.cleanCentroids ?? contextCleanCentroids(input) ?? detectCleanHardwareCentroidsTiled(
    source,
    (x, y) => {
      const p = y * width + x;
      return authorizedWriteMask[p] === 255 || Boolean(protectedMask && protectedMask[p]);
    },
    padRect(box, LATTICE_CONTEXT_MARGIN, width, height),
  );
  return finishHardwareInventory(
    { writableCount, opacityFit, invertedRgb, islands, duplicatedMatches, unsupported, srcVisible, vanished, appeared, drawn, writeBox: box },
    cleanPts,
    input,
    { tiles: cores.length, maxTilePixels },
  );
}
// ── 7. Recovery Proposal ───────────────────────────────────────────────────────

/**
 * Build a local recovery candidate from an inventory audit: restore confirmed erased through-ink
 * islands and strip confirmed duplicated donor stamps using invertedRgb strictly inside writable pixels.
 */
export function proposeThroughInkHardwareRepair(
  checkpoint: Raster,
  authorizedWriteMask: Uint8Array,
  audit: HardwareInventoryAudit,
  protectedMask?: Uint8Array,
): ThroughInkRecoveryCandidate | null {
  if (audit.admitted || (audit.erasedIslands.length === 0 && audit.duplicatedMatches.length === 0)) {
    return null;
  }
  const { width, height } = checkpoint;
  const size = width * height;
  const writable = new Uint8Array(size);
  for (let p = 0; p < size; p++) {
    if (authorizedWriteMask[p] === 255 && (!protectedMask || !protectedMask[p]) && checkpoint.data[p * 4 + 3] === 255) {
      writable[p] = 1;
    }
  }

  const erasedMask = new Uint8Array(size);
  const duplicatedMask = new Uint8Array(size);
  const coreRestore = new Uint8Array(size);
  for (const island of audit.erasedIslands) {
    for (let p = 0; p < size; p++) {
      if (island.mask[p] && writable[p]) {
        erasedMask[p] = 255;
        coreRestore[p] = 1;
      }
    }
  }
  for (const match of audit.duplicatedMatches) {
    for (let p = 0; p < size; p++) {
      if (match.mask[p] && writable[p]) {
        duplicatedMask[p] = 255;
        coreRestore[p] = 1;
      }
    }
  }
  const dil = binaryDilateCross(coreRestore, width, height, 1);
  const out = checkpoint.data.slice();
  const restoredMask = new Uint8Array(size);
  let pixelsRestored = 0;

  for (let p = 0; p < size; p++) {
    if (!writable[p]) continue;
    const i = p * 4;
    const o = p * 3;
    if (coreRestore[p]) {
      const r = clamp(Math.round(audit.invertedRgb[o]!), 0, 255);
      const g = clamp(Math.round(audit.invertedRgb[o + 1]!), 0, 255);
      const b = clamp(Math.round(audit.invertedRgb[o + 2]!), 0, 255);
      const delta = (Math.abs(r - out[i]!) + Math.abs(g - out[i + 1]!) + Math.abs(b - out[i + 2]!)) / 3;
      if (delta >= 4 && (r !== out[i] || g !== out[i + 1] || b !== out[i + 2])) {
        out[i] = r;
        out[i + 1] = g;
        out[i + 2] = b;
        restoredMask[p] = 255;
        pixelsRestored++;
      }
    } else if (dil[p]) {
      // Feather a 1-px outer seam collar in linear-light RGB only where the inverted value differs meaningfully.
      const invR = clamp(Math.round(audit.invertedRgb[o]!), 0, 255);
      const invG = clamp(Math.round(audit.invertedRgb[o + 1]!), 0, 255);
      const invB = clamp(Math.round(audit.invertedRgb[o + 2]!), 0, 255);
      const delta = (Math.abs(invR - out[i]!) + Math.abs(invG - out[i + 1]!) + Math.abs(invB - out[i + 2]!)) / 3;
      if (delta < 3) continue;
      const r = encodeLinear(0.5 * SRGB8_TO_LINEAR[invR]! + 0.5 * SRGB8_TO_LINEAR[out[i]!]!);
      const g = encodeLinear(0.5 * SRGB8_TO_LINEAR[invG]! + 0.5 * SRGB8_TO_LINEAR[out[i + 1]!]!);
      const b = encodeLinear(0.5 * SRGB8_TO_LINEAR[invB]! + 0.5 * SRGB8_TO_LINEAR[out[i + 2]!]!);
      if (r !== out[i] || g !== out[i + 1] || b !== out[i + 2]) {
        out[i] = r;
        out[i + 1] = g;
        out[i + 2] = b;
        restoredMask[p] = 255;
        pixelsRestored++;
      }
    }
  }
  if (!pixelsRestored) return null;
  return {
    raster: { width, height, data: out },
    restoredMask,
    erasedMask,
    duplicatedMask,
    pixelsRestored,
  };
}
