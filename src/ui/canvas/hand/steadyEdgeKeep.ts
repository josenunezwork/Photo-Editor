/**
 * "Keep to the edge" for Dodge, Burn, Sponge, Tint (Color blend brush) and the mask brush (layer mask & Quick Mask).
 *
 * Computes a local minimax edge-barrier geodesic mask in perceptual OKLab from the pixel where the stroke began:
 * smooths fine surface texture (knit, weave, grain) so strokes flow naturally across textured objects while stopping
 * cleanly at real object boundaries. On 24 MP photos, works locally at view zoom during drag, then refines boundary
 * tiles once at full size before commit.
 */
import type { Compositor } from '@/engine/Compositor';
import type { Document as EditorDocument } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { StrokeDirtyRect } from '@/tools/paint/brush';
import { documentToSourcePoint, prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { HandPhoto } from '@/lib/hand/snapPath';

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

const WORKING_MAX_PIXELS = 115_000;
const FULL_REFINE_TILE = 512;
const FULL_REFINE_MAX_SINGLE = 1_100_000;

/** Compact binary min-heap for O(N log N) geodesic expansion; pops every pixel at most once. */
class PixelMinHeap {
  private keys = new Float32Array(1024);
  private vals = new Int32Array(1024);
  size = 0;

  push(key: number, val: number): void {
    if (this.size >= this.keys.length) {
      const nextKeys = new Float32Array(this.keys.length * 2);
      const nextVals = new Int32Array(this.vals.length * 2);
      nextKeys.set(this.keys);
      nextVals.set(this.vals);
      this.keys = nextKeys;
      this.vals = nextVals;
    }
    let i = this.size;
    this.size += 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= key) break;
      this.keys[i] = this.keys[p]!;
      this.vals[i] = this.vals[p]!;
      i = p;
    }
    this.keys[i] = key;
    this.vals[i] = val;
  }

  pop(): number {
    const top = this.vals[0]!;
    this.size -= 1;
    if (this.size > 0) {
      const key = this.keys[this.size]!;
      const val = this.vals[this.size]!;
      let i = 0;
      const half = this.size >> 1;
      while (i < half) {
        let c = (i << 1) + 1;
        const r = c + 1;
        if (r < this.size && this.keys[r]! < this.keys[c]!) c = r;
        if (key <= this.keys[c]!) break;
        this.keys[i] = this.keys[c]!;
        this.vals[i] = this.vals[c]!;
        i = c;
      }
      this.keys[i] = key;
      this.vals[i] = val;
    }
    return top;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Converts an RGBA photo buffer into a packed perceptual OKLab-like Float32Array (3 floats/pixel). */
function toEyePlane(photo: HandPhoto): Float32Array {
  const { width, height, data } = photo;
  const n = width * height;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    const p = i * 4;
    const r = LINEAR[data[p]!]!;
    const g = LINEAR[data[p + 1]!]!;
    const b = LINEAR[data[p + 2]!]!;
    const L = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b);
    const M = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
    const S = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
    const o = i * 3;
    out[o] = 0.2105 * L + 0.7936 * M - 0.0041 * S;
    out[o + 1] = 2 * (1.978 * L - 2.4286 * M + 0.4506 * S);
    out[o + 2] = 2 * (0.0259 * L + 0.7828 * M - 0.8087 * S);
  }
  return out;
}

/**
 * Separable edge-calming box blur on a 3-channel OKLab plane (O(N)). Removes fine surface texture
 * (knit stitches, fabric weave, grain) while keeping real object boundaries sharp.
 */
function smoothEyePlane(src: Float32Array, width: number, height: number, radius: number, passes = 2): Float32Array {
  if (radius <= 0) return src;
  const cur = new Float32Array(src);
  const tmp = new Float32Array(src.length);
  const win = radius * 2 + 1;

  for (let pass = 0; pass < passes; pass += 1) {
    // Horizontal
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      let s0 = 0, s1 = 0, s2 = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const idx = (row + clamp(k, 0, width - 1)) * 3;
        s0 += cur[idx]!; s1 += cur[idx + 1]!; s2 += cur[idx + 2]!;
      }
      for (let x = 0; x < width; x += 1) {
        const o = (row + x) * 3;
        tmp[o] = s0 / win; tmp[o + 1] = s1 / win; tmp[o + 2] = s2 / win;
        const add = (row + clamp(x + radius + 1, 0, width - 1)) * 3;
        const sub = (row + clamp(x - radius, 0, width - 1)) * 3;
        s0 += cur[add]! - cur[sub]!;
        s1 += cur[add + 1]! - cur[sub + 1]!;
        s2 += cur[add + 2]! - cur[sub + 2]!;
      }
    }
    // Vertical
    for (let x = 0; x < width; x += 1) {
      let s0 = 0, s1 = 0, s2 = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const idx = (clamp(k, 0, height - 1) * width + x) * 3;
        s0 += tmp[idx]!; s1 += tmp[idx + 1]!; s2 += tmp[idx + 2]!;
      }
      for (let y = 0; y < height; y += 1) {
        const o = (y * width + x) * 3;
        cur[o] = s0 / win; cur[o + 1] = s1 / win; cur[o + 2] = s2 / win;
        const add = (clamp(y + radius + 1, 0, height - 1) * width + x) * 3;
        const sub = (clamp(y - radius, 0, height - 1) * width + x) * 3;
        s0 += tmp[add]! - tmp[sub]!;
        s1 += tmp[add + 1]! - tmp[sub + 1]!;
        s2 += tmp[add + 2]! - tmp[sub + 2]!;
      }
    }
  }
  return cur;
}

function computeGradients(plane: Float32Array, width: number, height: number): Float32Array {
  const grad = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y + 1 < height ? y + 1 : height - 1;
    for (let x = 0; x < width; x += 1) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < width ? x + 1 : width - 1;
      const l = (y * width + xm) * 3;
      const r = (y * width + xp) * 3;
      const u = (ym * width + x) * 3;
      const d = (yp * width + x) * 3;
      const gx = Math.hypot(plane[r]! - plane[l]!, plane[r + 1]! - plane[l + 1]!, plane[r + 2]! - plane[l + 2]!) * 0.5;
      const gy = Math.hypot(plane[d]! - plane[u]!, plane[d + 1]! - plane[u + 1]!, plane[d + 2]! - plane[u + 2]!) * 0.5;
      grad[y * width + x] = Math.hypot(gx, gy);
    }
  }
  return grad;
}

interface SeedStats {
  readonly c0: number;
  readonly c1: number;
  readonly c2: number;
  readonly spread: number;
}

function measureSeed(plane: Float32Array, width: number, height: number, sx: number, sy: number, radius: number): SeedStats {
  const cx = clamp(Math.round(sx), 0, width - 1);
  const cy = clamp(Math.round(sy), 0, height - 1);
  const ci = (cy * width + cx) * 3;
  const ref0 = plane[ci]!;
  const ref1 = plane[ci + 1]!;
  const ref2 = plane[ci + 2]!;
  const r = clamp(Math.round(radius), 2, 7);

  let wSum = 0, s0 = 0, s1 = 0, s2 = 0;
  for (let dy = -r; dy <= r; dy += 1) {
    const y = cy + dy;
    if (y < 0 || y >= height) continue;
    for (let dx = -r; dx <= r; dx += 1) {
      const x = cx + dx;
      if (x < 0 || x >= width || dx * dx + dy * dy > r * r + 1) continue;
      const i = (y * width + x) * 3;
      const d = Math.hypot(plane[i]! - ref0, plane[i + 1]! - ref1, plane[i + 2]! - ref2);
      const w = Math.exp(-d / 0.08);
      wSum += w;
      s0 += plane[i]! * w;
      s1 += plane[i + 1]! * w;
      s2 += plane[i + 2]! * w;
    }
  }
  const c0 = wSum > 0 ? s0 / wSum : ref0;
  const c1 = wSum > 0 ? s1 / wSum : ref1;
  const c2 = wSum > 0 ? s2 / wSum : ref2;

  let varSum = 0;
  for (let dy = -r; dy <= r; dy += 1) {
    const y = cy + dy;
    if (y < 0 || y >= height) continue;
    for (let dx = -r; dx <= r; dx += 1) {
      const x = cx + dx;
      if (x < 0 || x >= width || dx * dx + dy * dy > r * r + 1) continue;
      const i = (y * width + x) * 3;
      const d = Math.hypot(plane[i]! - ref0, plane[i + 1]! - ref1, plane[i + 2]! - ref2);
      const w = Math.exp(-d / 0.08);
      varSum += w * ((plane[i]! - c0) ** 2 + (plane[i + 1]! - c1) ** 2 + (plane[i + 2]! - c2) ** 2);
    }
  }
  const spread = clamp(Math.sqrt(wSum > 0 ? varSum / wSum : 0), 0.02, 0.09);
  return { c0, c1, c2, spread };
}

/**
 * Computes a soft [0..1] minimax edge-barrier mask on `photo` starting from `seed`.
 * Minimax bottleneck distance flows across textured interiors (knit, fabric, shading gradients)
 * while stopping cleanly at real boundaries where both local gradient and color deviate from the starting thing.
 */
export function computeEdgeKeepMask(
  photo: HandPhoto,
  seed: { readonly x: number; readonly y: number } | { readonly indices: readonly number[]; readonly stats: SeedStats },
  options: { readonly seedRadius?: number; readonly blurRadius?: number; readonly allowedMask?: Uint8Array | null } = {},
): { readonly alpha: Float32Array; readonly stats: SeedStats } {
  const { width, height } = photo;
  const n = width * height;
  const rawPlane = toEyePlane(photo);
  const blurRadius = options.blurRadius ?? (Math.min(width, height) >= 64 ? 2 : 1);
  const plane = smoothEyePlane(rawPlane, width, height, blurRadius, 2);
  const grad = computeGradients(plane, width, height);

  let stats: SeedStats;
  let seedIndices: number[];
  if ('indices' in seed) {
    stats = seed.stats;
    seedIndices = [...seed.indices];
  } else {
    stats = measureSeed(plane, width, height, seed.x, seed.y, options.seedRadius ?? 4);
    const sx = clamp(Math.round(seed.x), 0, width - 1);
    const sy = clamp(Math.round(seed.y), 0, height - 1);
    seedIndices = [sy * width + sx];
  }

  const low = Math.max(0.11, stats.spread * 1.85 + 0.075);
  const high = low + 0.11;
  const stopCost = high + 0.02;

  const dist = new Float32Array(n).fill(Infinity);
  const settled = new Uint8Array(n);
  const heap = new PixelMinHeap();
  const allowed = options.allowedMask ?? null;

  for (const idx of seedIndices) {
    if (idx < 0 || idx >= n) continue;
    dist[idx] = 0;
    heap.push(0, idx);
  }

  const offsets = [
    [-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1],
    [-1, -1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [1, 1, 1.414],
  ] as const;

  const { c0, c1, c2, spread } = stats;
  const stepTol = spread * 0.7;
  const wallTol = spread * 0.95;
  const seedTol = spread * 1.9;

  while (heap.size > 0) {
    const idx = heap.pop();
    if (settled[idx]) continue;
    settled[idx] = 1;
    const cur = dist[idx]!;
    if (cur >= stopCost) break;
    const y = Math.floor(idx / width);
    const x = idx - y * width;
    const pi = idx * 3;
    const p0 = plane[pi]!, p1 = plane[pi + 1]!, p2 = plane[pi + 2]!;
    const gp = grad[idx]!;

    for (let k = 0; k < 8; k += 1) {
      const [ox, oy, diag] = offsets[k]!;
      const nx = x + ox;
      const ny = y + oy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const nIdx = ny * width + nx;
      if (settled[nIdx] || (allowed && allowed[nIdx] === 0)) continue;
      const qi = nIdx * 3;
      const q0 = plane[qi]!, q1 = plane[qi + 1]!, q2 = plane[qi + 2]!;
      const stepDiff = Math.hypot(q0 - p0, q1 - p1, q2 - p2);
      const wall = Math.max(gp, grad[nIdx]!);
      const fromSeed = Math.hypot(q0 - c0, q1 - c1, q2 - c2);
      // Minimax edge barrier: crossing a real boundary spikes barrier cost, while interior texture stays below tolerance.
      const barrier = Math.max(0, stepDiff - stepTol) * 1.75
        + Math.max(0, wall - wallTol) * 1.05
        + Math.max(0, fromSeed - seedTol) * 0.72;
      const cand = Math.max(cur, barrier) + 0.00006 * diag;
      if (cand < dist[nIdx]! && cand <= stopCost) {
        dist[nIdx] = cand;
        heap.push(cand, nIdx);
      }
    }
  }

  const alpha = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const d = dist[i]!;
    alpha[i] = d <= low ? 1 : d >= high ? 0 : 1 - smoothstep(low, high, d);
  }
  return { alpha, stats };
}

interface MaskPatch {
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly width: number;
  readonly height: number;
  readonly alpha: Float32Array;
}

export interface SteadyEdgeKeepSession {
  readonly alphaAt: (x: number, y: number) => number;
  readonly ensureCovered: (rect: StrokeDirtyRect | null) => void;
  readonly refineFullSize: (dirtyRect: StrokeDirtyRect | null) => boolean;
  readonly dispose: () => void;
}

interface PixelSource {
  readonly width: number;
  readonly height: number;
  readonly readZoomed: (rect: { x: number; y: number; w: number; h: number }, maxPixels: number) => HandPhoto | null;
  readonly readFull: (rect: { x: number; y: number; w: number; h: number }) => HandPhoto | null;
  readonly dispose: () => void;
}

function downsamplePhoto(photo: HandPhoto, maxPixels: number): HandPhoto {
  const total = photo.width * photo.height;
  if (total <= maxPixels) return photo;
  const k = Math.sqrt(total / maxPixels);
  const w = Math.max(1, Math.round(photo.width / k));
  const h = Math.max(1, Math.round(photo.height / k));
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor((y * photo.height) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * photo.height) / h));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor((x * photo.width) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * photo.width) / w));
      let r = 0, g = 0, b = 0, count = 0;
      for (let v = y0; v < y1; v += 1) {
        for (let u = x0; u < x1; u += 1) {
          const p = (v * photo.width + u) * 4;
          r += photo.data[p]!;
          g += photo.data[p + 1]!;
          b += photo.data[p + 2]!;
          count += 1;
        }
      }
      const o = (y * w + x) * 4;
      data[o] = r / count;
      data[o + 1] = g / count;
      data[o + 2] = b / count;
      data[o + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

function createTargetPixelSource(
  compositor: Compositor,
  document: EditorDocument,
  target: { readonly kind: 'layer' | 'mask'; readonly layer: Layer; readonly width: number; readonly height: number } | null,
  backupId: string | null,
): PixelSource | null {
  if (!target) {
    return {
      width: document.width,
      height: document.height,
      readZoomed: (rect, maxPixels) => {
        const read = compositor.captureCompositeRectSample(document, { x: rect.x, y: rect.y, width: rect.w, height: rect.h }, maxPixels);
        return read ? { width: read.width, height: read.height, data: read.data } : null;
      },
      readFull: (rect) => {
        const read = compositor.readCompositeRegionPixelsSrgb(document, rect);
        return read ? { width: read.width, height: read.height, data: read.data } : null;
      },
      dispose: () => undefined,
    };
  }

  if (target.kind === 'layer' && backupId && target.layer.type === 'raster') {
    let source: ReturnType<Compositor['createRasterStrokeSource']> | null = null;
    try {
      source = compositor.createRasterStrokeSource(document, target.layer, false, backupId);
    } catch {
      source = null;
    }
    if (!source) return null;
    return {
      width: source.width,
      height: source.height,
      readZoomed: (rect, maxPixels) => {
        const read = source!.readRegion(rect);
        return read ? downsamplePhoto({ width: read.width, height: read.height, data: read.data }, maxPixels) : null;
      },
      readFull: (rect) => {
        const read = source!.readRegion(rect);
        return read ? { width: read.width, height: read.height, data: read.data } : null;
      },
      dispose: () => source?.dispose(),
    };
  }

  if (target.kind === 'mask' && target.layer.type === 'raster' && !target.layer.quad) {
    return {
      width: target.width,
      height: target.height,
      readZoomed: (rect, maxPixels) => {
        const read = compositor.readLayerRegionPixelsSrgb(target.layer, rect);
        return read ? downsamplePhoto({ width: read.width, height: read.height, data: read.data }, maxPixels) : null;
      },
      readFull: (rect) => {
        const read = compositor.readLayerRegionPixelsSrgb(target.layer, rect);
        return read ? { width: read.width, height: read.height, data: read.data } : null;
      },
      dispose: () => undefined,
    };
  }

  const toDoc = prepareSourceToDocumentPoint(target.layer);
  const mapRect = (rect: { x: number; y: number; w: number; h: number }) => {
    const a = { x: 0, y: 0 };
    const b = { x: 0, y: 0 };
    toDoc(rect.x, rect.y, a);
    toDoc(rect.x + rect.w, rect.y + rect.h, b);
    const x0 = clamp(Math.floor(Math.min(a.x, b.x)), 0, document.width);
    const y0 = clamp(Math.floor(Math.min(a.y, b.y)), 0, document.height);
    const x1 = clamp(Math.ceil(Math.max(a.x, b.x)), x0 + 1, document.width);
    const y1 = clamp(Math.ceil(Math.max(a.y, b.y)), y0 + 1, document.height);
    return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  };
  return {
    width: target.width,
    height: target.height,
    readZoomed: (rect, maxPixels) => {
      const dr = mapRect(rect);
      const read = compositor.captureCompositeRectSample(document, { x: dr.x, y: dr.y, width: dr.w, height: dr.h }, maxPixels);
      return read ? { width: read.width, height: read.height, data: read.data } : null;
    },
    readFull: (rect) => {
      const dr = mapRect(rect);
      const read = compositor.readCompositeRegionPixelsSrgb(document, dr);
      return read ? { width: read.width, height: read.height, data: read.data } : null;
    },
    dispose: () => undefined,
  };
}

function samplePatchBilinear(patch: MaskPatch, x: number, y: number): number {
  const { rect, width, height, alpha } = patch;
  const fx = ((x + 0.5 - rect.x) / rect.w) * width - 0.5;
  const fy = ((y + 0.5 - rect.y) / rect.h) * height - 0.5;
  if (fx < -0.5 || fy < -0.5 || fx > width - 0.5 || fy > height - 0.5) return 0;
  const x0 = clamp(Math.floor(fx), 0, width - 1);
  const y0 = clamp(Math.floor(fy), 0, height - 1);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = clamp(fx - x0, 0, 1);
  const ty = clamp(fy - y0, 0, 1);
  const a = alpha[y0 * width + x0]!;
  const b = alpha[y0 * width + x1]!;
  const c = alpha[y1 * width + x0]!;
  const d = alpha[y1 * width + x1]!;
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

export function createSteadyEdgeKeepSession(params: {
  readonly compositor: Compositor;
  readonly document: EditorDocument;
  readonly target: { readonly kind: 'layer' | 'mask'; readonly layer: Layer; readonly width: number; readonly height: number } | null;
  readonly backupId: string | null;
  readonly startDocPoint: { readonly x: number; readonly y: number };
  readonly brushSize: number;
  readonly zoom: number;
}): SteadyEdgeKeepSession | null {
  const { compositor, document, target, backupId, startDocPoint, brushSize, zoom } = params;
  if (compositor.isContextLost()) return null;
  const source = createTargetPixelSource(compositor, document, target, backupId);
  if (!source) return null;

  const startTarget = target
    ? documentToSourcePoint(target.layer, startDocPoint)
    : startDocPoint;
  const seedX = clamp(startTarget.x, 0, source.width - 1);
  const seedY = clamp(startTarget.y, 0, source.height - 1);
  const viewScale = Math.max(1, 1 / Math.max(0.05, zoom));
  const pad = Math.max(Math.round(brushSize * 2.2), Math.round(140 * viewScale));

  let coarsePatch: MaskPatch | null = null;
  let fullPatch: MaskPatch | null = null;
  let seedStats: SeedStats | null = null;

  const buildCoarse = (want: { x: number; y: number; w: number; h: number }) => {
    const x0 = clamp(Math.min(want.x, Math.floor(seedX - pad)), 0, source.width - 1);
    const y0 = clamp(Math.min(want.y, Math.floor(seedY - pad)), 0, source.height - 1);
    const x1 = clamp(Math.max(want.x + want.w, Math.ceil(seedX + pad)), x0 + 1, source.width);
    const y1 = clamp(Math.max(want.y + want.h, Math.ceil(seedY + pad)), y0 + 1, source.height);
    const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    const maxPixels = Math.min(WORKING_MAX_PIXELS, Math.max(16_384, Math.ceil((rect.w / viewScale) * (rect.h / viewScale))));
    const photo = source.readZoomed(rect, maxPixels);
    if (!photo) return;
    const localSeedX = ((seedX - rect.x) / rect.w) * photo.width;
    const localSeedY = ((seedY - rect.y) / rect.h) * photo.height;
    const scaleX = rect.w / photo.width;
    const { alpha, stats } = computeEdgeKeepMask(
      photo,
      { x: localSeedX, y: localSeedY },
      { seedRadius: clamp(brushSize / (scaleX * 5), 2, 6), blurRadius: 2 },
    );
    seedStats = stats;
    coarsePatch = { rect, width: photo.width, height: photo.height, alpha };
  };

  buildCoarse({
    x: Math.floor(seedX - pad),
    y: Math.floor(seedY - pad),
    w: pad * 2,
    h: pad * 2,
  });
  if (!coarsePatch) {
    source.dispose();
    return null;
  }

  const ensureCovered = (dirty: StrokeDirtyRect | null) => {
    if (!dirty || !coarsePatch) return;
    const margin = Math.max(24, Math.round(brushSize * 0.75));
    const r = coarsePatch.rect;
    const needX0 = clamp(dirty.x - margin, 0, source.width);
    const needY0 = clamp(dirty.y - margin, 0, source.height);
    const needX1 = clamp(dirty.x + dirty.w + margin, 0, source.width);
    const needY1 = clamp(dirty.y + dirty.h + margin, 0, source.height);
    if (needX0 >= r.x && needY0 >= r.y && needX1 <= r.x + r.w && needY1 <= r.y + r.h) return;
    const grow = Math.max(pad, Math.round(Math.max(needX1 - needX0, needY1 - needY0) * 0.35));
    buildCoarse({
      x: Math.min(r.x, needX0 - grow),
      y: Math.min(r.y, needY0 - grow),
      w: Math.max(r.x + r.w, needX1 + grow) - Math.min(r.x, needX0 - grow),
      h: Math.max(r.y + r.h, needY1 + grow) - Math.min(r.y, needY0 - grow),
    });
  };

  const alphaAt = (x: number, y: number): number => {
    if (fullPatch) {
      const r = fullPatch.rect;
      if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) {
        return fullPatch.alpha[(y - r.y) * fullPatch.width + (x - r.x)] ?? 0;
      }
    }
    return coarsePatch ? samplePatchBilinear(coarsePatch, x, y) : 1;
  };

  const refineFullSize = (dirtyRect: StrokeDirtyRect | null): boolean => {
    if (!dirtyRect || !coarsePatch || !seedStats) return false;
    const coarseScale = Math.max(coarsePatch.rect.w / coarsePatch.width, coarsePatch.rect.h / coarsePatch.height);
    if (coarseScale <= 1.25) return false;

    ensureCovered(dirtyRect);
    let sawIn = false;
    let sawOut = false;
    const step = Math.max(1, Math.floor(coarseScale));
    for (let y = dirtyRect.y; y < dirtyRect.y + dirtyRect.h && !(sawIn && sawOut); y += step) {
      for (let x = dirtyRect.x; x < dirtyRect.x + dirtyRect.w; x += step) {
        const a = samplePatchBilinear(coarsePatch, x, y);
        if (a >= 0.85) sawIn = true;
        else if (a <= 0.15) sawOut = true;
        if (sawIn && sawOut) break;
      }
    }
    if (!sawIn || !sawOut) return false;

    const bandMargin = Math.ceil(coarseScale * 3) + 8;
    const rx0 = clamp(dirtyRect.x - bandMargin, 0, source.width);
    const ry0 = clamp(dirtyRect.y - bandMargin, 0, source.height);
    const rx1 = clamp(dirtyRect.x + dirtyRect.w + bandMargin, rx0 + 1, source.width);
    const ry1 = clamp(dirtyRect.y + dirtyRect.h + bandMargin, ry0 + 1, source.height);
    const fullRect = { x: rx0, y: ry0, w: rx1 - rx0, h: ry1 - ry0 };

    const refineTile = (tileRect: { x: number; y: number; w: number; h: number }): Float32Array | null => {
      const photo = source.readFull(tileRect);
      if (!photo) return null;
      const w = photo.width;
      const h = photo.height;
      const n = w * h;
      const seeds: number[] = [];
      const allowed = new Uint8Array(n);
      const bandPx = Math.ceil(coarseScale * 2.5) + 4;
      const coarseVals = new Float32Array(n);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          coarseVals[y * w + x] = samplePatchBilinear(coarsePatch!, tileRect.x + x, tileRect.y + y);
        }
      }
      const isEdge = new Uint8Array(n);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const v = coarseVals[y * w + x]!;
          if (v > 0.06 && v < 0.94) isEdge[y * w + x] = 1;
        }
      }
      const dilH = new Uint8Array(n);
      for (let y = 0; y < h; y += 1) {
        let count = 0;
        for (let x = 0; x < Math.min(w, bandPx + 1); x += 1) count += isEdge[y * w + x]!;
        for (let x = 0; x < w; x += 1) {
          if (count > 0) dilH[y * w + x] = 1;
          const add = x + bandPx + 1;
          const sub = x - bandPx;
          if (add < w) count += isEdge[y * w + add]!;
          if (sub >= 0) count -= isEdge[y * w + sub]!;
        }
      }
      for (let x = 0; x < w; x += 1) {
        let count = 0;
        for (let y = 0; y < Math.min(h, bandPx + 1); y += 1) count += dilH[y * w + x]!;
        for (let y = 0; y < h; y += 1) {
          const i = y * w + x;
          if (count > 0) {
            allowed[i] = 1;
            if (coarseVals[i]! >= 0.95) {
              const nearInside = (x > 0 && dilH[i - 1] === 0 && coarseVals[i - 1]! >= 0.95)
                || (x + 1 < w && dilH[i + 1] === 0 && coarseVals[i + 1]! >= 0.95)
                || (y > 0 && dilH[i - w] === 0 && coarseVals[i - w]! >= 0.95)
                || (y + 1 < h && dilH[i + w] === 0 && coarseVals[i + w]! >= 0.95);
              if (nearInside) seeds.push(i);
            }
          }
          const add = y + bandPx + 1;
          const sub = y - bandPx;
          if (add < h) count += dilH[add * w + x]!;
          if (sub >= 0) count -= dilH[sub * w + x]!;
        }
      }
      if (seeds.length === 0) {
        const lx = Math.round(seedX - tileRect.x);
        const ly = Math.round(seedY - tileRect.y);
        if (lx >= 0 && lx < w && ly >= 0 && ly < h) {
          seeds.push(ly * w + lx);
          allowed[ly * w + lx] = 1;
        } else {
          for (let i = 0; i < n; i += 1) {
            if (allowed[i] === 1 && coarseVals[i]! >= 0.92) seeds.push(i);
          }
        }
      }
      if (seeds.length === 0) return null;

      const refined = computeEdgeKeepMask(
        photo,
        { indices: seeds, stats: seedStats! },
        { allowedMask: allowed, blurRadius: 1 },
      );
      const merged = new Float32Array(n);
      for (let i = 0; i < n; i += 1) {
        merged[i] = allowed[i] === 1 ? refined.alpha[i]! : coarseVals[i]! >= 0.5 ? 1 : 0;
      }
      return merged;
    };

    if (fullRect.w * fullRect.h <= FULL_REFINE_MAX_SINGLE) {
      const alpha = refineTile(fullRect);
      if (!alpha) return false;
      fullPatch = { rect: fullRect, width: fullRect.w, height: fullRect.h, alpha };
      return true;
    }

    const out = new Float32Array(fullRect.w * fullRect.h);
    for (let ty = 0; ty < fullRect.h; ty += FULL_REFINE_TILE) {
      const th = Math.min(FULL_REFINE_TILE, fullRect.h - ty);
      for (let tx = 0; tx < fullRect.w; tx += FULL_REFINE_TILE) {
        const tw = Math.min(FULL_REFINE_TILE, fullRect.w - tx);
        let tileIn = false;
        let tileOut = false;
        for (let y = 0; y < th && !(tileIn && tileOut); y += step) {
          for (let x = 0; x < tw; x += step) {
            const a = samplePatchBilinear(coarsePatch, fullRect.x + tx + x, fullRect.y + ty + y);
            if (a >= 0.85) tileIn = true;
            else if (a <= 0.15) tileOut = true;
          }
        }
        if (tileIn && tileOut) {
          const padT = Math.ceil(coarseScale * 2) + 4;
          const bx0 = clamp(fullRect.x + tx - padT, 0, source.width);
          const by0 = clamp(fullRect.y + ty - padT, 0, source.height);
          const bx1 = clamp(fullRect.x + tx + tw + padT, bx0 + 1, source.width);
          const by1 = clamp(fullRect.y + ty + th + padT, by0 + 1, source.height);
          const tileAlpha = refineTile({ x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 });
          const bw = bx1 - bx0;
          if (tileAlpha) {
            for (let y = 0; y < th; y += 1) {
              const sy = fullRect.y + ty + y - by0;
              const sx = fullRect.x + tx - bx0;
              out.set(tileAlpha.subarray(sy * bw + sx, sy * bw + sx + tw), (ty + y) * fullRect.w + tx);
            }
            continue;
          }
        }
        const fillVal = tileIn ? 1 : 0;
        for (let y = 0; y < th; y += 1) {
          out.fill(fillVal, (ty + y) * fullRect.w + tx, (ty + y) * fullRect.w + tx + tw);
        }
      }
    }
    fullPatch = { rect: fullRect, width: fullRect.w, height: fullRect.h, alpha: out };
    return true;
  };

  return {
    alphaAt,
    ensureCovered,
    refineFullSize,
    dispose: () => {
      source.dispose();
      coarsePatch = null;
      fullPatch = null;
    },
  };
}
