/**
 * Substrate gate for the paid "add a graphic" route: decides before any call whether the marked surface
 * is too close in colour to the graphic's own inks for a paid model to print it faithfully.
 *
 * The nb3 probe found the failure this guards: a navy mark asked onto a navy backpack came back repainted
 * a lighter blue in both runs, because the model keeps the mark visible by changing its colour. The
 * on-device placement pastes the exact colours, so on such surfaces the paid route is refused and the
 * local result stands. Pure and bounded: every pass samples at most `MAX_SAMPLES` pixels.
 */
import { deltaE2000Lab, encodeLinear, linearRgbToLab, SRGB8_TO_LINEAR, srgb8ToLab, type CieLab } from '@/lib/marketplace/color';
import type { Rect, RgbaImage } from '@/lib/marketplace/types';

export interface InkColour {
  /** `#rrggbb`, the cluster's mean in linear light, encoded back to sRGB. */
  readonly hex: string;
  readonly rgb: readonly [number, number, number];
  readonly lab: CieLab;
  /** Share of the counted ink pixels this colour covers, 0..1. */
  readonly share: number;
}

export interface SubstrateInk {
  readonly hex: string;
  readonly share: number;
  readonly deltaE: number;
  /** True when this ink covers enough of the graphic and sits close enough to the surface to refuse. */
  readonly clashes: boolean;
}

export interface SameColourSurfaceResult {
  readonly refused: boolean;
  readonly reason: 'same-colour-surface' | 'empty-region' | null;
  readonly regionMedianHex: string | null;
  readonly inks: readonly SubstrateInk[];
}

/** A placement region: a rectangle in source pixels, optionally narrowed by a full-frame mask (non-zero = inside). */
export interface GraphicRegion extends Rect {
  readonly mask?: Uint8Array;
}

/** Starting values from the design; the navy-on-navy probe sat at ΔE00 ≈ 6 from its region median. */
export const GRAPHIC_SUBSTRATE_THRESHOLDS = Object.freeze({
  /** An ink must cover at least this share of the graphic to refuse on it (thin outlines do not). */
  minInkShare: 0.15,
  /** CIEDE2000 between that ink and the region's median at or below which the surface is "the same colour". */
  maxDeltaE: 12,
});

const MAX_SAMPLES = 1 << 18;
const MAX_INKS = 4;
/** Two histogram bins whose colours are within this ΔE00 belong to one ink (anti-aliased edges stay apart). */
const CLUSTER_DELTA_E = 10;
/** An opaque asset's pixel counts as ink when it is this far (ΔE00) from the asset's border colour. */
const OPAQUE_INK_DELTA_E = 12;
const MIN_INK_SHARE_REPORTED = 0.02;

/**
 * Groups sRGB8 samples into up to `maxColours` colours by area: a 4-bit-per-channel histogram, then
 * bins merged greedily (largest first) into the first cluster within `CLUSTER_DELTA_E`. Shared with
 * the fidelity gate so both gates name a graphic's inks the same way.
 */
export function clusterInkColours(samples: Uint8Array, count: number, maxColours = MAX_INKS): readonly InkColour[] {
  if (count <= 0) return [];
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < count; i++) {
    const r = samples[i * 3]!, g = samples[i * 3 + 1]!, b = samples[i * 3 + 2]!;
    const key = (r >> 4) << 8 | (g >> 4) << 4 | (b >> 4);
    const bin = bins.get(key);
    const lr = SRGB8_TO_LINEAR[r]!, lg = SRGB8_TO_LINEAR[g]!, lb = SRGB8_TO_LINEAR[b]!;
    if (bin) { bin.n++; bin.r += lr; bin.g += lg; bin.b += lb; } else bins.set(key, { n: 1, r: lr, g: lg, b: lb });
  }
  const ordered = [...bins.values()].sort((a, b) => b.n - a.n);
  const clusters: { seed: CieLab; n: number; r: number; g: number; b: number }[] = [];
  for (const bin of ordered) {
    const lab = linearRgbToLab(bin.r / bin.n, bin.g / bin.n, bin.b / bin.n);
    const home = clusters.find(cluster => deltaE2000Lab(cluster.seed, lab) <= CLUSTER_DELTA_E);
    if (home) { home.n += bin.n; home.r += bin.r; home.g += bin.g; home.b += bin.b; } else clusters.push({ seed: lab, n: bin.n, r: bin.r, g: bin.g, b: bin.b });
  }
  return clusters
    .sort((a, b) => b.n - a.n)
    .slice(0, maxColours)
    .filter(cluster => cluster.n / count >= MIN_INK_SHARE_REPORTED)
    .map(cluster => {
      const rgb = [encodeLinear(cluster.r / cluster.n), encodeLinear(cluster.g / cluster.n), encodeLinear(cluster.b / cluster.n)] as const;
      return { hex: toHex(rgb), rgb, lab: srgb8ToLab(rgb[0], rgb[1], rgb[2]), share: cluster.n / count };
    });
}

/**
 * The graphic's inks, up to four by area. Ink is alpha ≥ 50% when the asset carries transparency; an
 * opaque asset (a logo on a white card) uses its border's median colour as paper and counts as ink
 * whatever is clearly different from it.
 */
export function assetInkColours(asset: RgbaImage): readonly InkColour[] {
  const { width, height, data } = asset;
  const pixels = width * height;
  if (pixels <= 0 || data.length < pixels * 4) return [];
  const stride = Math.max(1, Math.ceil(Math.sqrt(pixels / MAX_SAMPLES)));
  let transparent = false;
  for (let i = 3; i < data.length; i += 4) if (data[i]! < 255) { transparent = true; break; }
  const paper = transparent ? null : borderMedian(asset);
  const samples = new Uint8Array(Math.ceil(width / stride) * Math.ceil(height / stride) * 3);
  let count = 0;
  for (let y = 0; y < height; y += stride) for (let x = 0; x < width; x += stride) {
    const o = (y * width + x) * 4;
    const r = data[o]!, g = data[o + 1]!, b = data[o + 2]!;
    if (transparent ? data[o + 3]! < 128 : deltaE2000Lab(paper!, srgb8ToLab(r, g, b)) <= OPAQUE_INK_DELTA_E) continue;
    samples[count * 3] = r; samples[count * 3 + 1] = g; samples[count * 3 + 2] = b;
    count++;
  }
  return clusterInkColours(samples, count);
}

/**
 * Refuses the paid route when an ink covering at least `minInkShare` of the graphic is within `maxDeltaE`
 * (CIEDE2000) of the region's per-channel median colour. Transparent source pixels are not surface.
 */
export function sameColourSurface(
  source: RgbaImage,
  region: GraphicRegion,
  colours: readonly InkColour[],
  thresholds: Partial<typeof GRAPHIC_SUBSTRATE_THRESHOLDS> = {},
): SameColourSurfaceResult {
  const { minInkShare, maxDeltaE } = { ...GRAPHIC_SUBSTRATE_THRESHOLDS, ...thresholds };
  const median = regionMedian(source, region);
  if (!median) return { refused: true, reason: 'empty-region', regionMedianHex: null, inks: [] };
  const surface = srgb8ToLab(median[0], median[1], median[2]);
  const inks = colours.map(colour => {
    const deltaE = deltaE2000Lab(colour.lab, surface);
    return { hex: colour.hex, share: colour.share, deltaE, clashes: colour.share >= minInkShare && deltaE <= maxDeltaE };
  });
  const refused = inks.some(ink => ink.clashes);
  return { refused, reason: refused ? 'same-colour-surface' : null, regionMedianHex: toHex(median), inks };
}

function regionMedian(source: RgbaImage, region: GraphicRegion): readonly [number, number, number] | null {
  const x0 = Math.max(0, Math.floor(region.x)), y0 = Math.max(0, Math.floor(region.y));
  const x1 = Math.min(source.width, Math.ceil(region.x + region.width)), y1 = Math.min(source.height, Math.ceil(region.y + region.height));
  if (x1 <= x0 || y1 <= y0) return null;
  if (region.mask && region.mask.length !== source.width * source.height) return null;
  const stride = Math.max(1, Math.ceil(Math.sqrt((x1 - x0) * (y1 - y0) / MAX_SAMPLES)));
  const histograms = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let count = 0;
  for (let y = y0; y < y1; y += stride) for (let x = x0; x < x1; x += stride) {
    const i = y * source.width + x;
    if (region.mask && !region.mask[i]) continue;
    if (source.data[i * 4 + 3]! < 128) continue;
    for (let c = 0; c < 3; c++) histograms[c]![source.data[i * 4 + c]!]!++;
    count++;
  }
  if (count === 0) return null;
  return [histogramMedian(histograms[0]!, count), histogramMedian(histograms[1]!, count), histogramMedian(histograms[2]!, count)];
}

function borderMedian(asset: RgbaImage): CieLab {
  const { width, height, data } = asset;
  const histograms = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let count = 0;
  const add = (x: number, y: number) => {
    const o = (y * width + x) * 4;
    for (let c = 0; c < 3; c++) histograms[c]![data[o + c]!]!++;
    count++;
  };
  for (let x = 0; x < width; x++) { add(x, 0); add(x, height - 1); }
  for (let y = 1; y < height - 1; y++) { add(0, y); add(width - 1, y); }
  return srgb8ToLab(histogramMedian(histograms[0]!, count), histogramMedian(histograms[1]!, count), histogramMedian(histograms[2]!, count));
}

function histogramMedian(histogram: Uint32Array, count: number): number {
  const half = count / 2;
  let seen = 0;
  for (let v = 0; v < 256; v++) {
    seen += histogram[v]!;
    if (seen >= half) return v;
  }
  return 255;
}

function toHex(rgb: readonly [number, number, number] | readonly number[]): string {
  return `#${rgb.map(v => v.toString(16).padStart(2, '0')).join('')}`;
}
