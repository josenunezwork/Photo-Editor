import type { PixelBuffer } from '@/tools/select/fuzzy';
import { dilate, erode, labelComponents } from './morphology';

/**
 * A product on a smooth backdrop that is not one colour: a radial vignette, a lighting gradient, a soft floor shadow,
 * with or without flat letterbox bars. The border-colour routes cannot model such a backdrop, so they read it as a
 * busy scene. Here the backdrop is whatever the frame border reaches without crossing an edge: the photo is high-passed
 * (a smooth ramp of any strength vanishes, an outline stays), edges are linked with hysteresis and sealed, and the
 * product is what the flood cannot enter. A soft shadow has no edge, so it stays with the backdrop.
 *
 * The answer is refused (null) rather than guessed whenever the outline could have leaked: see the guards below.
 */
export const SMOOTH_BACKDROP = Object.freeze({
  /** Longest edge this runs on; callers pass the Method working grid. */
  maximumEdge: 1024,
  /** Blur radii (px at a 768 px long edge) of the band-pass that removes the smooth backdrop. */
  fineSigma: 0.8, coarseSigma: 8,
  /** Multiple of the coarse slope taken off the fine slope. */
  rampAllowance: 1.5,
  /** Weak edge level in units of the frame's median band-pass gradient, with a floor for a noiseless render. */
  weakOverMedian: 3, weakFloor: 0.9,
  /** A linked edge run needs one pixel this many times the weak level. */
  strongOverWeak: 3,
  /** More of the frame than this above the weak level is texture everywhere (a room, a table), not a smooth backdrop. */
  maximumEdgeShare: 0.4,
  /** Width of the outer band (share of the short edge) and the most of it that may be edge for a quiet backdrop. */
  borderBandShare: 0.06, maximumBorderEdgeShare: 0.075,
  /** Gaps up to twice this many pixels in an outline are sealed before the flood. */
  sealRadius: 2,
  /** Anything thinner than twice this is a line or whisker, not a product part. */
  coreRadius: 3,
  /** Less matte than this share of the frame is a speck or a corner mark, not the product. */
  minimumProductShare: 0.01,
  /** The flood must reach at least this share of the frame. */
  minimumBackdropShare: 0.35,
  /** Edge pixels the flood stopped at that belong to no product piece, as a share of the frame. */
  maximumStrayShare: 0.006,
  /** The same strays against the product's own contour length: a leaked outline leaves most of itself behind. */
  maximumStrayPerContour: 0.3,
  /** Edge levels tried, each `levelStep` times the last; a level answers when the next one agrees this much (IoU). */
  levels: 4, levelStep: 1.5, minimumStability: 0.95,
  /** An enclosed smooth region with flooded backdrop within `gapNeighbourReach` px is a see-through gap when closer than this to it. */
  gapNeighbourReach: 10, gapBesideDifference: 4,
  /** At least this far it is a product face; in between, only a patch up to `maximumUnsureShare` of the product is kept. */
  solidBesideDifference: 20, maximumUnsureShare: 0.03,
  /** How far (share of the long edge) to look across the product for backdrop when none is close by. */
  gapFarReach: 0.12,
  /** One with product all round is a gap when at most this far (max channel) from the backdrop around it. */
  gapMaximumDifference: 14,
  /** Enclosed regions smaller than this share of the frame are left as product. */
  minimumGapShare: 0.001,
  /** A part thinner than twice this, within the lowest `shadowFootShare` of the product, may be a contact shadow. */
  shadowThinRadius: 6, shadowFootShare: 0.15,
  /** An enclosed region wholly within this lowest share of the product is checked for being a cast shadow. */
  shadowRegionShare: 0.3,
  /** Shadow: every channel between these multiples of the backdrop beside it, and within this spread of each other. */
  shadowMinimumRatio: 0.4, shadowMaximumRatio: 0.97, shadowMaximumSpread: 0.08,
  /** A low part up to this share of the product's height thick, and at least this share of its pixels, may be a cast shadow slab. */
  shadowSlabHeight: 0.08, shadowSlabShare: 0.003,
  /** A slab's channels may sit this far apart: a shadow on a warm backdrop is also more saturated (0.082 on the lamp). */
  shadowSlabSpread: 0.12,
  /**
   * Such a slab is dropped, not refused, when it is a cast shadow by its shading: it brightens toward the backdrop with
   * distance from the product (bands of `shadowFadeBand` px along that path, each no darker than the last by more than
   * `shadowFadeSlack`, the far band at least `shadowFadeRise` brighter than the near one, over `shadowFadeBands` bands
   * or more) and is no more textured than the paper beside it (`shadowMaximumTexture` times its mean |Laplacian|: a
   * linen or wooden part reads about 2x or more). A uniform plinth has no fade and is still refused.
   */
  shadowFadeBand: 8, shadowFadeBandPixels: 12, shadowFadeBands: 3, shadowFadeSlack: 0.01, shadowFadeRise: 0.05, shadowMaximumTexture: 2,
  /** Matte pieces below this share of the frame are dropped. */
  minimumPieceShare: 0.0005,
  /** Share of a border row or column that must hold the bar colour, and the least step that ends a bar. */
  barFlatShare: 0.8, barTolerance: 4, barEndStep: 10, maximumBarShare: 0.35,
});

export interface SmoothBackdropCutout {
  /** 0..255 at the input size. */
  readonly alpha: Uint8Array;
  readonly measures: {
    readonly medianGradient: number; readonly backdropShare: number; readonly strayShare: number;
    readonly strayPerContour: number; readonly stability: number; readonly level: number; readonly edgeShare: number; readonly borderEdgeShare: number; readonly pieces: number;
    readonly content: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  };
}
export type SmoothBackdropRefusal = 'unsupported-source' | 'textured-backdrop' | 'no-backdrop' | 'no-product'
  | 'stray-edges' | 'unstable-outline' | 'ambiguous-gap' | 'ambiguous-shadow';

function gaussianKernel(sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i += 1) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); kernel[i + radius] = v; sum += v; }
  for (let i = 0; i < kernel.length; i += 1) kernel[i] = kernel[i]! / sum;
  return kernel;
}

function blur(src: Float32Array, width: number, height: number, sigma: number, scratch: Float32Array): Float32Array {
  const kernel = gaussianKernel(sigma), radius = (kernel.length - 1) / 2;
  const out = new Float32Array(src.length);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let k = -radius; k <= radius; k += 1) sum += kernel[k + radius]! * src[row + Math.min(width - 1, Math.max(0, x + k))]!;
      scratch[row + x] = sum;
    }
  }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let k = -radius; k <= radius; k += 1) sum += kernel[k + radius]! * scratch[Math.min(height - 1, Math.max(0, y + k)) * width + x]!;
    out[y * width + x] = sum;
  }
  return out;
}

/** Flat bars on the frame edges (letterboxing). A bar ends at a hard step; a backdrop that merely darkens is not a bar. */
function contentRect(source: PixelBuffer): { x: number; y: number; width: number; height: number } {
  const { width, height, data } = source, limits = SMOOTH_BACKDROP;
  const line = (index: number, horizontal: boolean): { rgb: [number, number, number]; flat: number } => {
    const length = horizontal ? width : height, hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    const at = (k: number) => (horizontal ? index * width + k : k * width + index) * 4;
    for (let k = 0; k < length; k += 1) { const p = at(k); hist[0]![data[p]!]! += 1; hist[1]![data[p + 1]!]! += 1; hist[2]![data[p + 2]!]! += 1; }
    const rgb = hist.map(channel => { let sum = 0; for (let v = 0; v < 256; v += 1) { sum += channel[v]!; if (sum * 2 >= length) return v; } return 255; }) as [number, number, number];
    let flat = 0;
    for (let k = 0; k < length; k += 1) {
      const p = at(k);
      if (Math.abs(data[p]! - rgb[0]) <= limits.barTolerance && Math.abs(data[p + 1]! - rgb[1]) <= limits.barTolerance
        && Math.abs(data[p + 2]! - rgb[2]) <= limits.barTolerance) flat += 1;
    }
    return { rgb, flat: flat / length };
  };
  const bar = (horizontal: boolean, fromEnd: boolean): number => {
    const size = horizontal ? height : width, most = Math.floor(size * limits.maximumBarShare);
    const index = (k: number) => fromEnd ? size - 1 - k : k;
    const first = line(index(0), horizontal);
    if (first.flat < limits.barFlatShare) return 0;
    const differs = (rgb: readonly number[]) => Math.max(Math.abs(rgb[0]! - first.rgb[0]), Math.abs(rgb[1]! - first.rgb[1]), Math.abs(rgb[2]! - first.rgb[2]));
    for (let k = 1; k < most; k += 1) {
      const here = line(index(k), horizontal);
      if (here.flat >= limits.barFlatShare && differs(here.rgb) <= limits.barTolerance) continue;
      // The row after the mixed boundary row decides: a hard step ends a bar, a drift means there was none.
      const beyond = line(index(Math.min(size - 1, k + 1)), horizontal);
      return differs(beyond.rgb) >= limits.barEndStep ? k + 2 : 0;
    }
    return 0;
  };
  const top = bar(true, false), bottom = bar(true, true), left = bar(false, false), right = bar(false, true);
  return { x: left, y: top, width: width - left - right, height: height - top - bottom };
}

interface Segmented { readonly piece: Uint8Array; readonly backdrop: Uint8Array; readonly wall: Uint8Array; readonly blocked: Uint8Array }

function segment(gradient: Float32Array, width: number, height: number, weak: number, strong: number): Segmented {
  const n = width * height, limits = SMOOTH_BACKDROP;
  // Hysteresis: weak edge pixels count only when 8-connected to a strong one.
  const wall = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  for (let i = 0; i < n; i += 1) if (gradient[i]! > strong) { wall[i] = 1; queue[tail++] = i; }
  while (head < tail) {
    const i = queue[head++]!, x = i % width, y = (i - x) / width;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const j = ny * width + nx;
      if (!wall[j] && gradient[j]! > weak) { wall[j] = 1; queue[tail++] = j; }
    }
  }
  // The flood moves as a disk of `sealRadius`, so it cannot squeeze through a gap narrower than twice that; growing
  // what it reached by the same radius returns the backdrop up to the edges without crossing one.
  const seal = limits.sealRadius;
  const thick = dilate(wall, width, height, seal);
  const reached = new Uint8Array(n);
  head = 0; tail = 0;
  const seed = (i: number) => { if (!thick[i] && !reached[i]) { reached[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x += 1) { seed(x); seed((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y += 1) { seed(y * width); seed(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    if (x > 0) seed(i - 1);
    if (x + 1 < width) seed(i + 1);
    if (i >= width) seed(i - width);
    if (i + width < n) seed(i + width);
  }
  const backdrop = dilate(reached, width, height, seal);
  for (let i = 0; i < n; i += 1) if (wall[i]) backdrop[i] = 0;
  const blocked = Uint8Array.from(backdrop, v => (v ? 0 : 1));
  // Opening by a bounded reconstruction: lines, whiskers and a shadow's lone edge have no core and drop out.
  const grown = dilate(erode(blocked, width, height, limits.coreRadius), width, height, limits.coreRadius + 1);
  const piece = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) piece[i] = grown[i] && blocked[i] ? 1 : 0;
  return { piece, backdrop, wall, blocked };
}

function contourLength(mask: Uint8Array, width: number, height: number): number {
  let count = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (!mask[i]) continue;
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1 || !mask[i - 1] || !mask[i + 1] || !mask[i - width] || !mask[i + width]) count += 1;
  }
  return count;
}

/**
 * Whether a shadow-coloured slab at the product's foot is a cast shadow by its shading rather than a product part of
 * the same tone: walking away from the product it only brightens toward the backdrop, and it is as smooth as the paper.
 */
function castShadowSlab(rgb: Uint8Array, width: number, height: number, piece: Uint8Array, backdrop: Uint8Array, labels: Int32Array,
  id: number, box: { x: number; y: number; width: number; height: number }, nearLuma: number): boolean {
  const limits = SMOOTH_BACKDROP;
  const luma = (i: number) => 0.299 * rgb[i * 3]! + 0.587 * rgb[i * 3 + 1]! + 0.114 * rgb[i * 3 + 2]!;
  // Path distance inside the slab from where it touches the rest of the product.
  const distance = new Int32Array(box.width * box.height).fill(-1), queue: number[] = [];
  const local = (i: number) => { const x = i % width, y = (i - x) / width; return (y - box.y) * box.width + x - box.x; };
  for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
    const i = y * width + x;
    if (labels[i] !== id) continue;
    const touches = (x > 0 && piece[i - 1] && labels[i - 1] !== id) || (x + 1 < width && piece[i + 1] && labels[i + 1] !== id)
      || (y > 0 && piece[i - width] && labels[i - width] !== id) || (y + 1 < height && piece[i + width] && labels[i + width] !== id);
    if (touches) { distance[local(i)] = 0; queue.push(i); }
  }
  for (let head = 0; head < queue.length; head += 1) {
    const i = queue[head]!, x = i % width, d = distance[local(i)]!;
    for (const j of [x > 0 ? i - 1 : -1, x + 1 < width ? i + 1 : -1, i - width, i + width]) {
      if (j < 0 || j >= width * height || labels[j] !== id || distance[local(j)]! >= 0) continue;
      distance[local(j)] = d + 1; queue.push(j);
    }
  }
  const sums: number[] = [], counts: number[] = [];
  for (const i of queue) {
    const band = Math.floor(distance[local(i)]! / limits.shadowFadeBand);
    sums[band] = (sums[band] ?? 0) + luma(i); counts[band] = (counts[band] ?? 0) + 1;
  }
  const profile: number[] = [];
  for (let band = 0; band < counts.length; band += 1) if ((counts[band] ?? 0) >= limits.shadowFadeBandPixels) profile.push(sums[band]! / counts[band]! / Math.max(1, nearLuma));
  if (profile.length < limits.shadowFadeBands || profile[profile.length - 1]! - profile[0]! < limits.shadowFadeRise) return false;
  for (let k = 1; k < profile.length; k += 1) if (profile[k]! < profile[k - 1]! - limits.shadowFadeSlack) return false;
  // Texture: mean |Laplacian| of luminance in the slab against the backdrop around it.
  const laplacian = (i: number) => Math.abs(4 * luma(i) - luma(i - 1) - luma(i + 1) - luma(i - width) - luma(i + width));
  let own = 0, ownCount = 0, paper = 0, paperCount = 0;
  for (let y = Math.max(1, box.y - 12); y < Math.min(height - 1, box.y + box.height + 12); y += 1) for (let x = Math.max(1, box.x - 12); x < Math.min(width - 1, box.x + box.width + 12); x += 1) {
    const i = y * width + x;
    if (labels[i] === id) { own += laplacian(i); ownCount += 1; } else if (backdrop[i]) { paper += laplacian(i); paperCount += 1; }
  }
  return ownCount > 0 && paperCount > 0 && own / ownCount <= limits.shadowMaximumTexture * Math.max(0.25, paper / paperCount);
}

/** The product matte on a smooth, non-uniform backdrop, or the reason there is none. Pure; reads only `source`. */
export interface SmoothBackdropRefused {
  readonly refusal: SmoothBackdropRefusal;
  /** True when the frame's outer band is free of edges: the backdrop is a studio one and only the outline is missing. */
  readonly quietBackdrop: boolean;
  readonly measures?: Readonly<Record<string, number>>;
}

export function smoothBackdropCutout(source: PixelBuffer): SmoothBackdropCutout | SmoothBackdropRefused {
  const limits = SMOOTH_BACKDROP;
  if (!Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height) || source.width < 64 || source.height < 64
    || Math.max(source.width, source.height) > limits.maximumEdge || source.data.length !== source.width * source.height * 4) {
    return { quietBackdrop: false, refusal: 'unsupported-source' };
  }
  for (let i = 3; i < source.data.length; i += 4) if (source.data[i] !== 255) return { quietBackdrop: false, refusal: 'unsupported-source' };
  const content = contentRect(source);
  const { width, height } = content;
  if (width < 64 || height < 64) return { quietBackdrop: false, refusal: 'unsupported-source' };
  const n = width * height, scale = Math.max(width, height) / 768;
  const fine = Math.max(0.6, limits.fineSigma * Math.min(1, scale)), coarse = Math.max(3, limits.coarseSigma * scale);

  const gradient = new Float32Array(n), plane = new Float32Array(n), scratch = new Float32Array(n);
  const rgb = new Uint8Array(n * 3);
  for (let c = 0; c < 3; c += 1) {
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const v = source.data[((y + content.y) * source.width + x + content.x) * 4 + c]!;
      plane[y * width + x] = v; rgb[(y * width + x) * 3 + c] = v;
    }
    const low = blur(plane, width, height, fine, scratch), high = blur(plane, width, height, coarse, scratch);
    const sobel = (field: Float32Array, i: number): number => Math.hypot(
      (field[i - width + 1]! + 2 * field[i + 1]! + field[i + width + 1]! - field[i - width - 1]! - 2 * field[i - 1]! - field[i + width - 1]!) / 8,
      (field[i + width - 1]! + 2 * field[i + width]! + field[i + width + 1]! - field[i - width - 1]! - 2 * field[i - width]! - field[i - width + 1]!) / 8);
    for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      // The coarse slope is the backdrop's own ramp (and the wide skirt of a strong edge); only what exceeds it is an edge.
      const g = sobel(low, i) - limits.rampAllowance * sobel(high, i);
      if (g > gradient[i]!) gradient[i] = g;
    }
  }
  const histogram = new Uint32Array(4096);
  for (let i = 0; i < n; i += 1) histogram[Math.min(4095, Math.floor(gradient[i]! * 64))]! += 1;
  let medianGradient = 0;
  for (let bin = 0, sum = 0; bin < 4096; bin += 1) { sum += histogram[bin]!; if (sum * 2 >= n) { medianGradient = (bin + 0.5) / 64; break; } }
  const weak = Math.max(limits.weakFloor, limits.weakOverMedian * medianGradient), strong = weak * limits.strongOverWeak;
  let edgePixels = 0;
  for (let i = 0; i < n; i += 1) if (gradient[i]! > weak) edgePixels += 1;
  const edgeShare = edgePixels / n;
  // The frame's outer band: a studio backdrop is edge-free there whatever the product does; a room or a table is not.
  const band = Math.max(4, Math.round(Math.min(width, height) * limits.borderBandShare));
  let bandPixels = 0, bandEdges = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (x >= band && x < width - band && y >= band && y < height - band) continue;
    bandPixels += 1;
    if (gradient[y * width + x]! > weak) bandEdges += 1;
  }
  const borderEdgeShare = bandEdges / bandPixels;
  const quietBackdrop = borderEdgeShare <= limits.maximumBorderEdgeShare;
  if (edgeShare > limits.maximumEdgeShare) return { quietBackdrop: false, refusal: 'textured-backdrop', measures: { medianGradient, edgeShare, borderEdgeShare } };

  // The answer must not depend on the edge level: the first level whose matte survives raising it by `levelStep`.
  // A faint outline that only holds at one level, or a shadow edge that closes at one and opens at the next, has none.
  let found: Segmented | null = null, level = 1, stability = 0, lower = segment(gradient, width, height, weak, strong);
  for (let step = 0; step < limits.levels && !found; step += 1) {
    const factor = limits.levelStep ** (step + 1);
    const upper = segment(gradient, width, height, weak * factor, strong * factor);
    let both = 0, either = 0;
    for (let i = 0; i < n; i += 1) { if (lower.piece[i] && upper.piece[i]) both += 1; if (lower.piece[i] || upper.piece[i]) either += 1; }
    if (!either) return { quietBackdrop, refusal: 'no-product', measures: { medianGradient, edgeShare, borderEdgeShare } };
    stability = both / either;
    if (stability >= limits.minimumStability) { found = lower; level = limits.levelStep ** step; } else lower = upper;
  }
  if (!found) return { quietBackdrop, refusal: 'unstable-outline', measures: { medianGradient, edgeShare, borderEdgeShare, stability } };
  let backdropPixels = 0, piecePixels = 0, blockedPixels = 0;
  for (let i = 0; i < n; i += 1) { backdropPixels += found.backdrop[i]!; piecePixels += found.piece[i]!; blockedPixels += found.blocked[i]!; }
  const backdropShare = backdropPixels / n;
  if (backdropShare < limits.minimumBackdropShare) return { quietBackdrop, refusal: 'no-backdrop', measures: { medianGradient, edgeShare, borderEdgeShare, backdropShare } };
  if (piecePixels < n * limits.minimumProductShare) return { quietBackdrop, refusal: 'no-product', measures: { medianGradient, edgeShare, borderEdgeShare, backdropShare } };
  const piece = found.piece;
  const stray = blockedPixels - piecePixels, contour = contourLength(piece, width, height);
  const strayShare = stray / n, strayPerContour = stray / Math.max(1, contour);
  if (strayShare > limits.maximumStrayShare || strayPerContour > limits.maximumStrayPerContour) {
    return { quietBackdrop, refusal: 'stray-edges', measures: { medianGradient, edgeShare, borderEdgeShare, backdropShare, strayShare, strayPerContour, level } };
  }

  // Enclosed smooth regions: a handle's opening shows the backdrop; a flat product face does not.
  const enclosed = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) enclosed[i] = piece[i] && !found.wall[i] ? 1 : 0;
  const regions = labelComponents(erode(enclosed, width, height, 1), width, height);
  const reach = limits.gapNeighbourReach;
  let pieceTop = height, pieceBottom = -1;
  for (let i = 0; i < n; i += 1) if (piece[i]) { const y = (i - (i % width)) / width; if (y < pieceTop) pieceTop = y; if (y > pieceBottom) pieceBottom = y; }
  const shadowBand = pieceBottom - (pieceBottom - pieceTop) * limits.shadowRegionShare;
  for (const region of regions.components) {
    if (region.pixels < n * limits.minimumGapShare) continue;
    const { box } = region, mean = [0, 0, 0];
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * width + x;
      if (regions.labels[i] !== region.id) continue;
      mean[0]! += rgb[i * 3]!; mean[1]! += rgb[i * 3 + 1]!; mean[2]! += rgb[i * 3 + 2]!;
    }
    // Backdrop the flood reached close beside the region, compared pixel against pixel across whatever separates them.
    // Across a product's outline the two differ by that outline's own contrast, even when the face and the backdrop
    // average the same; across a thin wire or strap it is the same backdrop seen through, and they do not.
    const straddle = (span: number) => {
      const beside = [0, 0, 0], steps = new Uint32Array(256);
      let count = 0;
      const x0 = Math.max(0, box.x - span), x1 = Math.min(width, box.x + box.width + span);
      const y0 = Math.max(0, box.y - span), y1 = Math.min(height, box.y + box.height + span);
      for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
        const i = y * width + x;
        if (!found.backdrop[i]) continue;
        let across = -1;
        for (let d = 1; d <= span && across < 0; d += 1) {
          if (x - d >= 0 && regions.labels[i - d] === region.id) across = i - d;
          else if (x + d < width && regions.labels[i + d] === region.id) across = i + d;
          else if (y - d >= 0 && regions.labels[i - d * width] === region.id) across = i - d * width;
          else if (y + d < height && regions.labels[i + d * width] === region.id) across = i + d * width;
        }
        if (across < 0) continue;
        steps[Math.max(Math.abs(rgb[i * 3]! - rgb[across * 3]!), Math.abs(rgb[i * 3 + 1]! - rgb[across * 3 + 1]!), Math.abs(rgb[i * 3 + 2]! - rgb[across * 3 + 2]!))]! += 1;
        beside[0]! += rgb[i * 3]!; beside[1]! += rgb[i * 3 + 1]!; beside[2]! += rgb[i * 3 + 2]!;
        count += 1;
      }
      let median = 0;
      for (let v = 0, sum = 0; v < 256; v += 1) { sum += steps[v]!; if (sum * 2 >= count) { median = v; break; } }
      return { count, median, beside };
    };
    // Close by first; a region with product all round (a handle's opening) is compared across the product instead.
    let crossing = straddle(reach);
    const adjacent = crossing.count * 4 >= Math.sqrt(region.pixels);
    if (!adjacent) crossing = straddle(Math.round(limits.gapFarReach * Math.max(width, height)));
    if (!crossing.count) continue;
    const difference = crossing.median, besideCount = crossing.count, { beside } = crossing;
    if (adjacent && box.y >= shadowBand) {
      // A cast shadow with a crisp edge closes like a product part. Low on the product, evenly darkened backdrop could be
      // either, so it is not guessed.
      const ratios = [0, 1, 2].map(c => (mean[c]! / region.pixels) / Math.max(1, beside[c]! / besideCount));
      const low = Math.min(...ratios), high = Math.max(...ratios);
      if (high <= limits.shadowMaximumRatio && low >= limits.shadowMinimumRatio && high - low <= limits.shadowSlabSpread) {
        return { quietBackdrop, refusal: 'ambiguous-shadow', measures: { low, high, level, borderEdgeShare } };
      }
    }
    const gap = adjacent ? difference < limits.gapBesideDifference : difference <= limits.gapMaximumDifference;
    if (!gap) {
      // A face is proven only across its own outline: the backdrop sits right beside it and differs. With product all
      // round, a region that differs from the far backdrop may still be backdrop in other light (inside a headband), so
      // it is never proven. An unproven patch is kept when small (a filled pinhole at worst); a large one is not guessed.
      const solid = adjacent && difference >= limits.solidBesideDifference;
      if (!solid && region.pixels > piecePixels * limits.maximumUnsureShare) {
        return { quietBackdrop, refusal: 'ambiguous-gap', measures: { difference, level, borderEdgeShare } };
      }
      continue;
    }
    const band = dilate(Uint8Array.from(regions.labels, id => (id === region.id ? 1 : 0)), width, height, 2);
    for (let i = 0; i < n; i += 1) if (band[i] && !found.wall[i]) piece[i] = 0;
  }

  // The flood stops at the foot of an edge; the outline belongs on its crest. Peel while the gradient still rises inward.
  for (let pass = 0; pass < 4; pass += 1) {
    const drop: number[] = [];
    for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      if (!piece[i] || (piece[i - 1] && piece[i + 1] && piece[i - width] && piece[i + width])) continue;
      // Along the axis that leaves the matte only: a stronger neighbour along the contour is not "inward".
      let rises = false;
      for (const step of [-1, 1, -width, width]) {
        if (!piece[i + step] && piece[i - step] && gradient[i - step]! > gradient[i]!) { rises = true; break; }
      }
      if (rises) drop.push(i);
    }
    if (!drop.length) break;
    for (const i of drop) piece[i] = 0;
  }

  // The crest of a crisp edge is two pixels wide; the outer one is still backdrop. A contour pixel nearer in colour to
  // the backdrop two steps out than to the product two steps in goes.
  {
    const drop: number[] = [];
    const distance = (a: number, b: number) => Math.abs(rgb[a * 3]! - rgb[b * 3]!) + Math.abs(rgb[a * 3 + 1]! - rgb[b * 3 + 1]!) + Math.abs(rgb[a * 3 + 2]! - rgb[b * 3 + 2]!);
    for (let y = 2; y < height - 2; y += 1) for (let x = 2; x < width - 2; x += 1) {
      const i = y * width + x;
      if (!piece[i]) continue;
      for (const step of [-1, 1, -width, width]) {
        if (piece[i + step] || piece[i + 2 * step] || !piece[i - step] || !piece[i - 2 * step]) continue;
        if (distance(i, i + 2 * step) < distance(i, i - 2 * step)) { drop.push(i); break; }
      }
    }
    for (const i of drop) piece[i] = 0;
  }

  // A hard contact shadow has an edge of its own and stays attached at the product's foot. A thin part low on the
  // product that is the backdrop darkened evenly in every channel is that shadow, not a part of the product.
  {
    const thin = limits.shadowThinRadius;
    const thick = dilate(erode(piece, width, height, thin), width, height, thin + 1);
    const slim = new Uint8Array(n);
    let top = height, bottom = -1;
    for (let i = 0; i < n; i += 1) if (piece[i]) { const y = (i - (i % width)) / width; if (y < top) top = y; if (y > bottom) bottom = y; slim[i] = thick[i] ? 0 : 1; }
    const foot = bottom - (bottom - top) * limits.shadowFootShare;
    const slimParts = labelComponents(slim, width, height), partLabels = slimParts.labels;
    for (const part of slimParts.components) {
      const { box } = part;
      if (part.pixels < 12 || box.y < foot) continue;
      const own = [0, 0, 0], near = [0, 0, 0];
      let nearCount = 0;
      for (let y = Math.max(0, box.y - 12); y < Math.min(height, box.y + box.height + 12); y += 1) for (let x = Math.max(0, box.x - 12); x < Math.min(width, box.x + box.width + 12); x += 1) {
        const i = y * width + x;
        if (partLabels[i] === part.id) { own[0]! += rgb[i * 3]!; own[1]! += rgb[i * 3 + 1]!; own[2]! += rgb[i * 3 + 2]!; }
        else if (found.backdrop[i]) { near[0]! += rgb[i * 3]!; near[1]! += rgb[i * 3 + 1]!; near[2]! += rgb[i * 3 + 2]!; nearCount += 1; }
      }
      if (!nearCount) continue;
      const ratios = [0, 1, 2].map(c => (own[c]! / part.pixels) / Math.max(1, near[c]! / nearCount));
      const low = Math.min(...ratios), high = Math.max(...ratios);
      if (high <= limits.shadowMaximumRatio && low >= limits.shadowMinimumRatio && high - low <= limits.shadowMaximumSpread) {
        for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
          const i = y * width + x;
          if (partLabels[i] === part.id) piece[i] = 0;
        }
      }
    }
  }

  // A wider cast shadow is not thin, so it survives the step above as a slab beside the foot (seen on a lamp on beige:
  // the release carried a hard-edged beige patch). A low part up to `shadowSlabHeight` of the product's height thick
  // that reads as the backdrop darkened evenly is too big to drop by colour alone, so the photo is refused instead.
  {
    let top = height, bottom = -1, productPixels = 0;
    for (let i = 0; i < n; i += 1) if (piece[i]) { const y = (i - (i % width)) / width; if (y < top) top = y; if (y > bottom) bottom = y; productPixels += 1; }
    const radius = Math.max(limits.shadowThinRadius + 1, Math.round((bottom - top) * limits.shadowSlabHeight / 2));
    const thick = dilate(erode(piece, width, height, radius), width, height, radius + 1);
    const slim = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) slim[i] = piece[i] && !thick[i] ? 1 : 0;
    const foot = bottom - (bottom - top) * limits.shadowFootShare;
    const slimParts = labelComponents(slim, width, height), partLabels = slimParts.labels;
    const castShadows: number[] = [];
    for (const part of slimParts.components) {
      const { box } = part;
      if (part.pixels < productPixels * limits.shadowSlabShare || box.y < foot) continue;
      const own = [0, 0, 0], near = [0, 0, 0];
      let nearCount = 0;
      for (let y = Math.max(0, box.y - 12); y < Math.min(height, box.y + box.height + 12); y += 1) for (let x = Math.max(0, box.x - 12); x < Math.min(width, box.x + box.width + 12); x += 1) {
        const i = y * width + x;
        if (partLabels[i] === part.id) { own[0]! += rgb[i * 3]!; own[1]! += rgb[i * 3 + 1]!; own[2]! += rgb[i * 3 + 2]!; }
        else if (found.backdrop[i]) { near[0]! += rgb[i * 3]!; near[1]! += rgb[i * 3 + 1]!; near[2]! += rgb[i * 3 + 2]!; nearCount += 1; }
      }
      if (!nearCount) continue;
      const ratios = [0, 1, 2].map(c => (own[c]! / part.pixels) / Math.max(1, near[c]! / nearCount));
      const low = Math.min(...ratios), high = Math.max(...ratios);
      if (high <= limits.shadowMaximumRatio && low >= limits.shadowMinimumRatio && high - low <= limits.shadowSlabSpread) {
        const nearLuma = (0.299 * near[0]! + 0.587 * near[1]! + 0.114 * near[2]!) / nearCount;
        if (castShadowSlab(rgb, width, height, piece, found.backdrop, partLabels, part.id, box, nearLuma)) { castShadows.push(part.id); continue; }
        return { quietBackdrop, refusal: 'ambiguous-shadow', measures: { low, high, slabShare: part.pixels / productPixels, level, borderEdgeShare } };
      }
    }
    if (castShadows.length) for (let i = 0; i < n; i += 1) if (piece[i] && castShadows.includes(partLabels[i]!)) piece[i] = 0;
  }

  // Peeling can strand crumbs of a whisker; anything this small is dust in the result, not a product part.
  const parts = labelComponents(piece, width, height);
  let pieces = 0;
  const kept = new Uint8Array(parts.components.length + 1);
  for (const part of parts.components) if (part.pixels >= n * limits.minimumPieceShare) { kept[part.id] = 1; pieces += 1; }
  for (let i = 0; i < n; i += 1) if (piece[i] && !kept[parts.labels[i]!]) piece[i] = 0;
  let finalPixels = 0;
  for (let i = 0; i < n; i += 1) finalPixels += piece[i]!;
  if (!pieces || finalPixels < n * limits.minimumProductShare) return { quietBackdrop, refusal: 'no-product' };
  const alpha = new Uint8Array(source.width * source.height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    // A one-pixel ramp, so the crest pixel is partly covered rather than a stair step.
    let sum = 0, weight = 0;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const w = (dx ? 1 : 2) * (dy ? 1 : 2);
      sum += w * piece[ny * width + nx]!; weight += w;
    }
    alpha[(y + content.y) * source.width + x + content.x] = Math.round(255 * sum / weight);
  }
  return { alpha, measures: { medianGradient, edgeShare, borderEdgeShare, backdropShare, strayShare, strayPerContour, stability, level, pieces, content } };
}
