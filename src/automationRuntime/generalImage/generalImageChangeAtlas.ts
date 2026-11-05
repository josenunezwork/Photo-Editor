import type { GeneralImageInspectionRect } from '@/lib/automation/generalImage/types';
import { generalImageCollateralSentence, parseGeneralImageCollateralBoxes } from '@/lib/automation/generalImage/collateralFacts';
import { countNoun } from '@/lib/shell/copyFormat';

/**
 * Critic coverage for generative candidates (pure, CPU only): a change atlas of every changed component outside the views the
 * critic already holds, plus a bounded native sweep of the subject rim, where pre-existing halos sit that a diff cannot show.
 *
 * The 2026-11-05 loss taxonomy found critic detail views covering 3-26% of the frame on routed losers; a new pale blob ranked
 * 12th of 33 changed components and fell in no view, so the atlas has no top-K cutoff. Requests carry at most 10 own previews
 * (the worker's working-input review rebuilds each one from native pixels, and previews are at most 512 px a side), so only the
 * strongest tiles become native source|candidate pairs; every tile is still listed by box in the critic feedback.
 */
export const GENERAL_IMAGE_CHANGE_ATLAS_DELTA = 25;
const DILATE = 15; const MIN_COMPONENT = 12; const INSIDE_VIEW = 0.8; const MAX_TILE = 512; const MIN_MARGIN = 16;
/** Rim band half-width either side of the subject boundary (a 24 px band), the sweep cap and the rim coverage it aims for. */
const RIM_HALF_BAND = 12; export const GENERAL_IMAGE_RIM_SWEEP_MAX_PAIRS = 4; export const GENERAL_IMAGE_RIM_COVERAGE_TARGET = 0.9;
const SWEEP_STRIDE = 32; const EDGE_DECILE = 0.9;

export interface GeneralImageChangeAtlasTile { readonly rect: GeneralImageInspectionRect; readonly changedPixels: number; readonly summedDelta: number }
export interface GeneralImageCriticCoverage {
  /** Every changed component outside the views, strongest summed delta first; a component wider than 512 px spans several tiles. */
  readonly tiles: readonly GeneralImageChangeAtlasTile[];
  /** Native pair rects to attach, atlas first then rim sweep, each 1-512 px a side and inside the frame. */
  readonly atlasPairs: readonly GeneralImageInspectionRect[];
  readonly sweepPairs: readonly GeneralImageInspectionRect[];
  /** Tiles whose box lies in no attached pair (listed in feedback only). */
  readonly atlasDroppedTiles: number;
  readonly componentsInViews: number;
  /** Share of rim pixels inside views and attached atlas pairs, then also inside sweep pairs; null when there is no rim. */
  readonly rimCoverageBefore: number | null;
  readonly rimCoverageAfter: number | null;
}
export interface GeneralImageCriticCoverageInput {
  readonly source: Uint8Array; readonly candidate: Uint8Array; readonly width: number; readonly height: number;
  /** Native rects the critic already sees at full resolution. */
  readonly views: readonly GeneralImageInspectionRect[];
  /** Union of the task's subject regions (nonzero = inside); null uses the source's top-decile Sobel edges as the rim. */
  readonly subject: Uint8Array | null;
  readonly maxPairs: number;
}

const contains = (outer: GeneralImageInspectionRect, inner: GeneralImageInspectionRect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const join = (a: GeneralImageInspectionRect, b: GeneralImageInspectionRect): GeneralImageInspectionRect => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};

/** Binary dilation by a (2r+1)-px square, as two separable running-count passes. */
export function dilateSquare(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const rows = new Uint8Array(mask.length), out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    let count = 0; const row = y * width;
    for (let x = 0; x < Math.min(width, radius); x++) count += mask[row + x]! ? 1 : 0;
    for (let x = 0; x < width; x++) {
      if (x + radius < width && mask[row + x + radius]) count++;
      if (x - radius - 1 >= 0 && mask[row + x - radius - 1]) count--;
      rows[row + x] = count > 0 ? 1 : 0;
    }
  }
  for (let x = 0; x < width; x++) {
    let count = 0;
    for (let y = 0; y < Math.min(height, radius); y++) count += rows[y * width + x]!;
    for (let y = 0; y < height; y++) {
      if (y + radius < height && rows[(y + radius) * width + x]) count++;
      if (y - radius - 1 >= 0 && rows[(y - radius - 1) * width + x]) count--;
      out[y * width + x] = count > 0 ? 1 : 0;
    }
  }
  return out;
}
function rasterize(rects: readonly GeneralImageInspectionRect[], width: number, height: number, into: Uint8Array = new Uint8Array(width * height)): Uint8Array {
  for (const r of rects) for (let y = Math.max(0, r.y); y < Math.min(height, r.y + r.height); y++) into.fill(1, y * width + Math.max(0, r.x), y * width + Math.min(width, r.x + r.width));
  return into;
}
/** A box padded by max(16, a quarter of its longer side), clamped to the frame; larger than 512 px it splits into a grid of tiles. */
function tileRects(box: GeneralImageInspectionRect, width: number, height: number): GeneralImageInspectionRect[] {
  const margin = Math.max(MIN_MARGIN, Math.round(0.25 * Math.max(box.width, box.height)));
  const x0 = Math.max(0, box.x - margin), y0 = Math.max(0, box.y - margin), x1 = Math.min(width, box.x + box.width + margin), y1 = Math.min(height, box.y + box.height + margin);
  const columns = Math.ceil((x1 - x0) / MAX_TILE), rows = Math.ceil((y1 - y0) / MAX_TILE), out: GeneralImageInspectionRect[] = [];
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const x = x0 + Math.round(column * (x1 - x0) / columns), y = y0 + Math.round(row * (y1 - y0) / rows);
    out.push({ x, y, width: x0 + Math.round((column + 1) * (x1 - x0) / columns) - x, height: y0 + Math.round((row + 1) * (y1 - y0) / rows) - y });
  }
  return out;
}

/**
 * Changed components: the largest RGB channel delta above 25, dilated by 15 px, 8-connected, at least 12 changed pixels. A
 * component whose changed-pixel box lies at least 80% inside the views is already seen; the rest become tiles, strongest
 * summed delta first (no cutoff), with each grid part of a split component keeping only parts that hold changed pixels.
 */
export function generalImageChangeAtlas(input: Pick<GeneralImageCriticCoverageInput, 'source' | 'candidate' | 'width' | 'height' | 'views'>): Readonly<{ tiles: readonly GeneralImageChangeAtlasTile[]; componentsInViews: number }> {
  const { source, candidate, width, height } = input, N = width * height;
  if (width < 1 || height < 1 || source.length !== N * 4 || candidate.length !== N * 4) return { tiles: [], componentsInViews: 0 };
  const delta = new Uint8Array(N), changed = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const o = i * 4, d = Math.max(Math.abs(source[o]! - candidate[o]!), Math.abs(source[o + 1]! - candidate[o + 1]!), Math.abs(source[o + 2]! - candidate[o + 2]!));
    delta[i] = d; if (d > GENERAL_IMAGE_CHANGE_ATLAS_DELTA) changed[i] = 1;
  }
  const grown = dilateSquare(changed, width, height, DILATE), labels = new Int32Array(N), viewed = rasterize(input.views, width, height);
  const tiles: GeneralImageChangeAtlasTile[] = []; let componentsInViews = 0, label = 0; const stack: number[] = [];
  for (let seed = 0; seed < N; seed++) {
    if (!grown[seed] || labels[seed]) continue;
    label++; labels[seed] = label; stack.push(seed);
    let count = 0, sum = 0, left = width, top = height, right = -1, bottom = -1;
    while (stack.length) {
      const i = stack.pop()!, x = i % width, y = (i - x) / width;
      if (changed[i]) { count++; sum += delta[i]!; if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y; }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const next = ny * width + nx;
        if (grown[next] && !labels[next]) { labels[next] = label; stack.push(next); }
      }
    }
    if (count < MIN_COMPONENT) continue;
    const box = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
    let inside = 0;
    for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) inside += viewed[y * width + x]!;
    if (inside >= INSIDE_VIEW * box.width * box.height) { componentsInViews++; continue; }
    const parts = tileRects(box, width, height);
    for (const rect of parts) {
      let partCount = count, partSum = sum;
      if (parts.length > 1) {
        partCount = 0; partSum = 0;
        for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) { const i = y * width + x; if (changed[i] && labels[i] === label) { partCount++; partSum += delta[i]!; } }
        if (!partCount) continue;
      }
      tiles.push(Object.freeze({ rect: Object.freeze(rect), changedPixels: partCount, summedDelta: partSum }));
    }
  }
  // Stable sort keeps raster order among equal sums, so the atlas is deterministic.
  tiles.sort((a, b) => b.summedDelta - a.summedDelta);
  return { tiles: Object.freeze(tiles), componentsInViews };
}

/** Tile boxes, strongest first, merged into at most `max` native rects of at most 512 px a side; a contained box adds nothing. */
export function generalImageAtlasPairRects(tiles: readonly GeneralImageChangeAtlasTile[], max: number): GeneralImageInspectionRect[] {
  const rects: GeneralImageInspectionRect[] = [];
  for (const { rect } of tiles) {
    if (rects.some(previous => contains(previous, rect))) continue;
    const merge = rects.findIndex(previous => { const joined = join(previous, rect); return joined.width <= MAX_TILE && joined.height <= MAX_TILE; });
    if (merge >= 0) rects[merge] = join(rects[merge]!, rect);
    else if (rects.length < max) rects.push(rect);
  }
  return rects;
}

/** The 24 px band straddling the subject boundary, or with no subject the source's top-decile Sobel luminance edges. */
export function generalImageSubjectRim(source: Uint8Array, width: number, height: number, subject: Uint8Array | null): Uint8Array {
  const N = width * height;
  if (subject) {
    const inside = new Uint8Array(N), outside = new Uint8Array(N);
    let any = false;
    for (let i = 0; i < N; i++) { if (subject[i]) { inside[i] = 1; any = true; } else outside[i] = 1; }
    if (any) {
      const grown = dilateSquare(inside, width, height, RIM_HALF_BAND), shrunkOutside = dilateSquare(outside, width, height, RIM_HALF_BAND), rim = new Uint8Array(N);
      for (let i = 0; i < N; i++) rim[i] = grown[i]! && shrunkOutside[i]! ? 1 : 0;
      return rim;
    }
  }
  const lum = new Float32Array(N), magnitude = new Float32Array(N);
  for (let i = 0; i < N; i++) lum[i] = 0.299 * source[i * 4]! + 0.587 * source[i * 4 + 1]! + 0.114 * source[i * 4 + 2]!;
  const histogram = new Uint32Array(1024); let samples = 0;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    const gx = lum[i - width + 1]! + 2 * lum[i + 1]! + lum[i + width + 1]! - lum[i - width - 1]! - 2 * lum[i - 1]! - lum[i + width - 1]!;
    const gy = lum[i + width - 1]! + 2 * lum[i + width]! + lum[i + width + 1]! - lum[i - width - 1]! - 2 * lum[i - width]! - lum[i - width + 1]!;
    const m = Math.hypot(gx, gy); magnitude[i] = m; histogram[Math.min(1023, Math.floor(m))]++; samples++;
  }
  const rim = new Uint8Array(N);
  if (!samples) return rim;
  let threshold = 0;
  for (let seen = 0; threshold < 1024; threshold++) { seen += histogram[threshold]!; if (seen >= EDGE_DECILE * samples) break; }
  for (let i = 0; i < N; i++) if (magnitude[i]! > Math.max(threshold, 0)) rim[i] = 1;
  return rim;
}
const coverageOf = (rim: Uint8Array, covered: Uint8Array): number | null => {
  let total = 0, inside = 0;
  for (let i = 0; i < rim.length; i++) if (rim[i]) { total++; inside += covered[i]!; }
  return total ? inside / total : null;
};

/**
 * Native sweep rects along uncovered rim: each pick is the 512 px window (32 px stride) holding the most uncovered rim pixels,
 * shrunk to those pixels plus a 16 px margin, until `max` rects or no uncovered rim remains.
 */
export function generalImageRimSweep(rim: Uint8Array, covered: Uint8Array, width: number, height: number, max: number): GeneralImageInspectionRect[] {
  const open = new Uint8Array(rim.length);
  for (let i = 0; i < rim.length; i++) open[i] = rim[i]! && !covered[i] ? 1 : 0;
  const windowWidth = Math.min(MAX_TILE, width), windowHeight = Math.min(MAX_TILE, height), stride = width + 1, rects: GeneralImageInspectionRect[] = [];
  const integral = new Float64Array((width + 1) * (height + 1));
  const starts = (limit: number, size: number) => { const out: number[] = []; for (let v = 0; v < limit - size; v += SWEEP_STRIDE) out.push(v); out.push(limit - size); return out; };
  const xs = starts(width, windowWidth), ys = starts(height, windowHeight);
  while (rects.length < max) {
    for (let y = 0; y < height; y++) { let row = 0; for (let x = 0; x < width; x++) { row += open[y * width + x]!; integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1]! + row; } }
    let best = 0, bx = 0, by = 0;
    for (const y of ys) for (const x of xs) {
      const sum = integral[(y + windowHeight) * stride + x + windowWidth]! - integral[y * stride + x + windowWidth]! - integral[(y + windowHeight) * stride + x]! + integral[y * stride + x]!;
      if (sum > best) { best = sum; bx = x; by = y; }
    }
    if (best <= 0) break;
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = by; y < by + windowHeight; y++) for (let x = bx; x < bx + windowWidth; x++) if (open[y * width + x]) { if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y; }
    const x0 = Math.max(bx, left - MIN_MARGIN), y0 = Math.max(by, top - MIN_MARGIN), x1 = Math.min(bx + windowWidth, right + 1 + MIN_MARGIN), y1 = Math.min(by + windowHeight, bottom + 1 + MIN_MARGIN);
    const rect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    rects.push(rect);
    for (let y = rect.y; y < rect.y + rect.height; y++) open.fill(0, y * width + rect.x, y * width + rect.x + rect.width);
  }
  return rects;
}

/**
 * Atlas pairs first, then (when views and atlas pairs leave under 90% of the rim covered) up to 4 sweep pairs, within
 * `maxPairs` in all: a rim short of coverage takes half the slots (rounded down), and slots the sweep cannot use return to the atlas.
 */
export function generalImageCriticCoverage(input: GeneralImageCriticCoverageInput): GeneralImageCriticCoverage {
  const { width, height } = input, max = Math.max(0, Math.floor(input.maxPairs));
  const { tiles, componentsInViews } = generalImageChangeAtlas(input);
  if (width < 1 || height < 1 || input.source.length !== width * height * 4) return Object.freeze({ tiles, atlasPairs: [], sweepPairs: [], atlasDroppedTiles: tiles.length, componentsInViews, rimCoverageBefore: null, rimCoverageAfter: null });
  const rim = generalImageSubjectRim(input.source, width, height, input.subject);
  const allAtlas = generalImageAtlasPairRects(tiles, max);
  const rimShare = Math.min(GENERAL_IMAGE_RIM_SWEEP_MAX_PAIRS, Math.floor(max / 2));
  let atlasPairs = allAtlas.slice(0, max - rimShare);
  let covered = rasterize([...input.views, ...atlasPairs], width, height);
  const rimCoverageBefore = coverageOf(rim, covered);
  let sweepPairs: GeneralImageInspectionRect[] = [];
  if (rimCoverageBefore !== null && rimCoverageBefore < GENERAL_IMAGE_RIM_COVERAGE_TARGET) sweepPairs = generalImageRimSweep(rim, covered, width, height, rimShare);
  if (atlasPairs.length + sweepPairs.length < max && allAtlas.length > atlasPairs.length) {
    atlasPairs = allAtlas.slice(0, max - sweepPairs.length);
    covered = rasterize(atlasPairs, width, height, covered);
  }
  covered = rasterize(sweepPairs, width, height, covered);
  const atlasDroppedTiles = tiles.filter(tile => !atlasPairs.some(pair => contains(pair, tile.rect))).length;
  return Object.freeze({ tiles, atlasPairs: Object.freeze(atlasPairs.map(rect => Object.freeze(rect))), sweepPairs: Object.freeze(sweepPairs.map(rect => Object.freeze(rect))), atlasDroppedTiles, componentsInViews, rimCoverageBefore, rimCoverageAfter: coverageOf(rim, covered) });
}

/** The strong collateral sentence and the evidence sentence found in a candidate summary, each '' when absent. */
export function generalImageCollateralFacts(summary: string): Readonly<{ strong: string; evidence: string }> {
  return { strong: generalImageCollateralSentence(summary, 'strong'), evidence: generalImageCollateralSentence(summary, 'evidence') };
}
/** Source-pixel boxes of the STRONG collateral sentence ('at x A-B, y C-D'); [] when the sentence is absent. */
export const extractCollateralBoxes = (summary: string): GeneralImageInspectionRect[] => parseGeneralImageCollateralBoxes(summary, 'strong');

/** A held subject region: its id, frame and base64 alpha8 bytes. */
export type GeneralImageSubjectRegion = Readonly<{ id: string; width: number; height: number; alpha8Base64: string }>;
/**
 * The union mask of the held subject regions that match the frame, or null when none decodes. Cached: decoding every region per review
 * is the cost, so the union is recomputed only when the frame size or the held region set (ids, count or region objects) changes.
 */
export function createGeneralImageSubjectMaskCache(decode: (base64: string, length: number) => Uint8Array | null) {
  let key: Readonly<{ width: number; height: number; regions: readonly GeneralImageSubjectRegion[] }> | null = null, mask: Uint8Array | null = null;
  return (regions: readonly GeneralImageSubjectRegion[], width: number, height: number): Uint8Array | null => {
    if (key && key.width === width && key.height === height && key.regions.length === regions.length && key.regions.every((region, index) => region === regions[index] || region.id === regions[index]!.id && region.alpha8Base64 === regions[index]!.alpha8Base64)) return mask;
    const N = width * height;
    mask = null;
    for (const region of regions) {
      if (region.width !== width || region.height !== height) continue;
      const alpha = decode(region.alpha8Base64, N);
      if (!alpha) continue;
      mask ??= new Uint8Array(N);
      for (let i = 0; i < N; i++) if (alpha[i]) mask[i] = 1;
    }
    key = { width, height, regions: Object.freeze([...regions]) };
    return mask;
  };
}

const LISTED_TILES = 12;
export const formatGeneralImageCoverageBox = (rect: GeneralImageInspectionRect) => `x ${rect.x}-${rect.x + rect.width}, y ${rect.y}-${rect.y + rect.height}`;
/**
 * Critic feedback lines for one coverage result: the strong and evidence collateral sentences verbatim, the attached atlas pairs
 * with a request for one finding each, up to 12 unattached tiles by box (then a count), and the rim-sweep pairs.
 */
export function generalImageCriticCoverageFeedback(coverage: GeneralImageCriticCoverage, summary: string): string {
  const facts = generalImageCollateralFacts(summary);
  const listed = coverage.tiles.filter(tile => !coverage.atlasPairs.some(pair => contains(pair, tile.rect)));
  const lines = [facts.strong, facts.evidence].filter(Boolean);
  if (coverage.atlasPairs.length) lines.push(`Change atlas (${countNoun(coverage.tiles.length, 'changed region')} outside the other attached views): the attached native source|candidate pairs at ${coverage.atlasPairs.map(formatGeneralImageCoverageBox).join('; ')} show the strongest; give one finding per atlas pair (intended change, nonissue or defect).`);
  if (listed.length) lines.push(`Changed regions not attached (inspect where needed): ${listed.slice(0, LISTED_TILES).map(tile => formatGeneralImageCoverageBox(tile.rect)).join('; ')}${listed.length > LISTED_TILES ? `; and ${listed.length - LISTED_TILES} more` : ''}.`);
  if (coverage.sweepPairs.length) lines.push(`Subject-rim sweep: native pairs at ${coverage.sweepPairs.map(formatGeneralImageCoverageBox).join('; ')} show subject edges no other view covers; check them for halos, pale fringes and matte remnants.`);
  return lines.join('\n');
}
