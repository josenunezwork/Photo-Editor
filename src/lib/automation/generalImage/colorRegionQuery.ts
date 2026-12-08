import { labelComponents, type MaskComponent } from '@/lib/pixelOps/connectedComponents';
import { deltaE2000Lab, srgb8ToLabInto, type CieLab } from '@/lib/marketplace/color';

/**
 * Colour-bounded region query: CIELAB DeltaE00 selection around a reference
 * colour, connected components restricted to `within`, thin-line suppression,
 * optional nearest-to-`near` pick. Pure and deterministic; no wiring yet.
 */

export interface ColorRegionImage {
  /** RGBA, row-major, length width * height * 4. */
  readonly data: Uint8Array | Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export interface ColorRegionBox { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

export interface ColorRegionQueryOptions {
  readonly image: ColorRegionImage;
  /** Reference colour. Exactly one of `rgb` or `sampleBox` is required. */
  readonly rgb?: readonly [number, number, number];
  /** Reference is the mean Lab of the opaque pixels in this box. */
  readonly sampleBox?: ColorRegionBox;
  readonly toleranceDe: number;
  /** Full-size mask (non-zero = allowed). Pixels outside are never selected. */
  readonly within?: Uint8Array;
  /** Keep only the component nearest to this point. */
  readonly near?: { readonly x: number; readonly y: number };
  /** Drop pixels whose horizontal or vertical run is shorter than this. Default 3; 1 disables. */
  readonly minThicknessPx?: number;
  /** Drop components smaller than this. Default 1. */
  readonly minPixels?: number;
  readonly connectivity?: 4 | 8;
}

export interface ColorRegionComponent extends MaskComponent {
  readonly centroid: { readonly x: number; readonly y: number };
  readonly meanDeltaE: number;
  /** Distance from `near` to the closest pixel of the component; null without `near`. */
  readonly distanceToNear: number | null;
  readonly selected: boolean;
}

export interface ColorRegionResult {
  /** 255 on selected pixels, else 0. */
  readonly matte: Uint8Array;
  readonly components: readonly ColorRegionComponent[];
  readonly selectedPixels: number;
  readonly referenceLab: CieLab;
  /** Pixels inside the tolerance before thinning and size filters (still honouring `within`). */
  readonly candidatePixels: number;
}

function referenceLab(o: ColorRegionQueryOptions): CieLab {
  const { image } = o, tmp = new Float64Array(3);
  if (o.rgb) {
    srgb8ToLabInto(o.rgb[0], o.rgb[1], o.rgb[2], tmp);
    return { l: tmp[0]!, a: tmp[1]!, b: tmp[2]! };
  }
  const box = o.sampleBox;
  if (!box) throw new Error('colorRegionQuery needs rgb or sampleBox');
  const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(image.width, Math.ceil(box.x + box.width)), y1 = Math.min(image.height, Math.ceil(box.y + box.height));
  let l = 0, a = 0, b = 0, n = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const p = (y * image.width + x) * 4;
      if (image.data[p + 3]! < 128) continue;
      srgb8ToLabInto(image.data[p]!, image.data[p + 1]!, image.data[p + 2]!, tmp);
      l += tmp[0]!; a += tmp[1]!; b += tmp[2]!; n += 1;
    }
  }
  if (!n) throw new Error('colorRegionQuery sampleBox has no opaque pixels');
  return { l: l / n, a: a / n, b: b / n };
}

/** Keep pixels whose horizontal AND vertical runs are both >= t. */
function suppressThin(mask: Uint8Array, width: number, height: number, t: number): void {
  const keep = new Uint8Array(mask.length);
  for (let y = 0; y < height; y += 1) {
    let x = 0;
    while (x < width) {
      if (!mask[y * width + x]) { x += 1; continue; }
      let e = x; while (e < width && mask[y * width + e]) e += 1;
      if (e - x >= t) for (let k = x; k < e; k += 1) keep[y * width + k] = 1;
      x = e;
    }
  }
  const out = new Uint8Array(mask.length);
  for (let x = 0; x < width; x += 1) {
    let y = 0;
    while (y < height) {
      if (!keep[y * width + x]) { y += 1; continue; }
      let e = y; while (e < height && keep[e * width + x]) e += 1;
      if (e - y >= t) for (let k = y; k < e; k += 1) out[k * width + x] = 1;
      y = e;
    }
  }
  mask.set(out);
}

export function colorRegionQuery(o: ColorRegionQueryOptions): ColorRegionResult {
  const { image } = o, { width, height, data } = image, total = width * height;
  if (data.length < total * 4) throw new Error('colorRegionQuery image data too short');
  if (o.within && o.within.length !== total) throw new Error('colorRegionQuery within size mismatch');
  const ref = referenceLab(o), tol = o.toleranceDe;
  // 0 unknown, 1 in tolerance, 2 out; keyed by 24-bit colour so repeated colours cost one DeltaE00.
  const memo = new Uint8Array(1 << 24), deMemo = new Map<number, number>(), tmp = new Float64Array(3), lab = { l: 0, a: 0, b: 0 };
  const mask = new Uint8Array(total), de = new Float32Array(total);
  let candidatePixels = 0;
  for (let i = 0; i < total; i += 1) {
    const p = i * 4;
    if (data[p + 3]! < 128 || (o.within && !o.within[i])) continue;
    const key = (data[p]! << 16) | (data[p + 1]! << 8) | data[p + 2]!;
    let m = memo[key]!;
    if (!m) {
      srgb8ToLabInto(data[p]!, data[p + 1]!, data[p + 2]!, tmp);
      lab.l = tmp[0]!; lab.a = tmp[1]!; lab.b = tmp[2]!;
      const d = deltaE2000Lab(ref, lab);
      m = d <= tol ? 1 : 2; memo[key] = m;
      if (m === 1) deMemo.set(key, d);
    }
    if (m === 1) { mask[i] = 1; de[i] = deMemo.get(key)!; candidatePixels += 1; }
  }
  const thick = Math.max(1, Math.floor(o.minThicknessPx ?? 3));
  if (thick > 1) suppressThin(mask, width, height, thick);
  const { labels, components } = labelComponents(mask, width, height, o.connectivity ?? 8);
  const minPixels = Math.max(1, o.minPixels ?? 1);
  const n = components.length;
  const sumX = new Float64Array(n + 1), sumY = new Float64Array(n + 1), sumDe = new Float64Array(n + 1);
  const dist = new Float64Array(n + 1).fill(Infinity);
  for (let i = 0; i < total; i += 1) {
    const id = labels[i]!;
    if (!id) continue;
    const x = i % width, y = (i - x) / width;
    sumX[id]! += x; sumY[id]! += y; sumDe[id]! += de[i]!;
    if (o.near) {
      const d = Math.hypot(x - o.near.x, y - o.near.y);
      if (d < dist[id]!) dist[id] = d;
    }
  }
  const eligible = components.filter((c) => c.pixels >= minPixels);
  let chosen = null as number | null;
  if (o.near && eligible.length) {
    let best = Infinity;
    for (const c of eligible) if (dist[c.id]! < best) { best = dist[c.id]!; chosen = c.id; }
  }
  const selectedIds = new Set(eligible.filter((c) => chosen === null || c.id === chosen).map((c) => c.id));
  const matte = new Uint8Array(total);
  let selectedPixels = 0;
  for (let i = 0; i < total; i += 1) if (selectedIds.has(labels[i]!)) { matte[i] = 255; selectedPixels += 1; }
  return {
    matte,
    selectedPixels,
    candidatePixels,
    referenceLab: ref,
    components: components.map((c) => ({
      ...c,
      centroid: { x: sumX[c.id]! / c.pixels, y: sumY[c.id]! / c.pixels },
      meanDeltaE: sumDe[c.id]! / c.pixels,
      distanceToNear: o.near ? dist[c.id]! : null,
      selected: selectedIds.has(c.id),
    })),
  };
}
