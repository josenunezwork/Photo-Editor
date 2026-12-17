import { GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE, type GeneralImageInspectionRect } from './types';
import { generalImageCollateralSentence, parseGeneralImageCollateralBoxes } from './collateralFacts';
import { countNoun } from '@/lib/shell/copyFormat';
import type { CropPair, NormRect, PixelRect, RankCropsFn, Raster, ResolvedMatte, RgbCrop } from './layerProgramTypes';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Rect and matte helpers — Convert pixel rectangles and sample resolved mattes.
//   2. Change atlas and rim sweep — Tile every changed component and sweep the subject rim for uncovered halos.
//   3. Verification regions — Choose and pack the crop regions a verification turn inspects.
//   4. Crop ranker — Rank before/after crops and cover review changes.
//   5. Collateral facts and coverage feedback — Parse collateral boxes, cache subject masks and word the coverage feedback.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Rect and matte helpers ────────────────────────────────────────────
const NORM_RECT_GRID = 10_000;

/** Converts an integer pixel rectangle to a clamped `0..10000` `NormRect` (`left < right`, `top < bottom`). */
export function pixelRectToNormRect(rect: PixelRect, width: number, height: number): NormRect {
  if (width < 1 || height < 1) return Object.freeze({ left: 0, top: 0, right: NORM_RECT_GRID, bottom: NORM_RECT_GRID });
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(rect.x)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(rect.y)));
  const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil(rect.x + rect.width)));
  const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil(rect.y + rect.height)));
  const left = Math.max(0, Math.min(NORM_RECT_GRID - 1, Math.round((x0 / width) * NORM_RECT_GRID)));
  const top = Math.max(0, Math.min(NORM_RECT_GRID - 1, Math.round((y0 / height) * NORM_RECT_GRID)));
  const right = Math.max(left + 1, Math.min(NORM_RECT_GRID, Math.round((x1 / width) * NORM_RECT_GRID)));
  const bottom = Math.max(top + 1, Math.min(NORM_RECT_GRID, Math.round((y1 / height) * NORM_RECT_GRID)));
  return Object.freeze({ left, top, right, bottom });
}

/** Reads an alpha or band value from a `ResolvedMatte`, accepting either ROI-packed or full-frame buffers. */
export function sampleResolvedMatteBuffer(
  buffer: Uint8Array,
  roi: PixelRect,
  x: number,
  y: number,
  fullWidth: number,
  fullHeight: number,
): number {
  if (x < 0 || y < 0 || x >= fullWidth || y >= fullHeight) return 0;
  const roiLen = roi.width * roi.height;
  const fullLen = fullWidth * fullHeight;
  if (buffer.length === roiLen && roiLen > 0) {
    if (x < roi.x || y < roi.y || x >= roi.x + roi.width || y >= roi.y + roi.height) return 0;
    return buffer[(y - roi.y) * roi.width + (x - roi.x)] ?? 0;
  }
  if (buffer.length === fullLen) {
    return buffer[y * fullWidth + x] ?? 0;
  }
  return 0;
}

/** 1 = ROI-packed, 2 = full-frame, 0 = neither (reads 0): the layout `sampleResolvedMatteBuffer` picks for an in-frame, in-ROI pixel. */
function resolvedMatteLayout(buffer: Uint8Array, roi: PixelRect, fullWidth: number, fullHeight: number): 0 | 1 | 2 {
  const roiLen = roi.width * roi.height;
  if (buffer.length === roiLen && roiLen > 0) return 1;
  if (buffer.length === fullWidth * fullHeight) return 2;
  return 0;
}

export interface ResolvedMatteMasks {
  readonly insideAnyMatte: Uint8Array; readonly combinedBand: Uint8Array; readonly layerIndexAt: Int16Array;
  readonly anyBand: boolean; readonly strongAlpha: readonly Uint8Array[];
}

/**
 * Combined matte and band masks, per-pixel layer attribution (last matte wins) and each matte's `alpha >= 128` mask over
 * its frame-clipped ROI. Equal to sampling every clipped-ROI pixel with `sampleResolvedMatteBuffer`; the layout of alpha and
 * band is chosen once per buffer and rows are walked with hoisted offsets.
 */
export function resolveMatteMasks(
  mattes: readonly { readonly matte: ResolvedMatte }[],
  width: number,
  height: number,
): ResolvedMatteMasks {
  const N = width * height;
  const insideAnyMatte = new Uint8Array(N);
  const combinedBand = new Uint8Array(N);
  const layerIndexAt = new Int16Array(N).fill(-1);
  let anyBand = false;
  const strongAlpha: Uint8Array[] = [];
  for (let m = 0; m < mattes.length; m += 1) {
    const { matte } = mattes[m]!;
    const { roi, alpha, band } = matte;
    const x0 = Math.max(0, roi.x);
    const y0 = Math.max(0, roi.y);
    const x1 = Math.min(width, roi.x + roi.width);
    const y1 = Math.min(height, roi.y + roi.height);
    const rw = Math.max(0, x1 - x0);
    const active = new Uint8Array(rw * Math.max(0, y1 - y0));
    strongAlpha.push(active);
    criticKernelReductionStats.matteAlphaPasses++;
    criticKernelReductionStats.matteDirectPasses++;
    const alphaLayout = resolvedMatteLayout(alpha, roi, width, height);
    const bandLayout = resolvedMatteLayout(band, roi, width, height);
    // Index = rowOffset + (x - colOrigin): ROI-packed uses `(y - roi.y) * roi.width` and `roi.x`, full-frame `y * width` and 0.
    const alphaCol = alphaLayout === 1 ? roi.x : 0;
    const bandCol = bandLayout === 1 ? roi.x : 0;
    for (let y = y0; y < y1; y += 1) {
      const row = y * width;
      if (alphaLayout !== 0) {
        const off = alphaLayout === 1 ? (y - roi.y) * roi.width : row;
        const activeRow = (y - y0) * rw;
        for (let x = x0; x < x1; x += 1) {
          const a = alpha[off + (x - alphaCol)] ?? 0;
          if (a > 0) {
            insideAnyMatte[row + x] = 1;
            layerIndexAt[row + x] = m;
            if (a >= 128) active[activeRow + (x - x0)] = 1;
          }
        }
      }
      if (bandLayout !== 0) {
        const off = bandLayout === 1 ? (y - roi.y) * roi.width : row;
        for (let x = x0; x < x1; x += 1) {
          if ((band[off + (x - bandCol)] ?? 0) > 0) {
            combinedBand[row + x] = 1;
            anyBand = true;
          }
        }
      }
    }
  }
  return { insideAnyMatte, combinedBand, layerIndexAt, anyBand, strongAlpha };
}

// ── 2. Change atlas and rim sweep ────────────────────────────────────────
/**
 * Critic coverage for generative candidates (pure, CPU only): a change atlas of every changed component outside the views the
 * critic already holds, plus a bounded native sweep of the subject rim, where pre-existing halos sit that a diff cannot show.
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

/** Binary dilation by a (2r+1)-px square, as two separable running-count passes (the vertical one row-major, a count per column). */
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
  const counts = new Int32Array(width);
  for (let y = 0; y < Math.min(height, radius); y++) for (let x = 0, row = y * width; x < width; x++) counts[x]! += rows[row + x]!;
  for (let y = 0; y < height; y++) {
    const add = y + radius < height ? (y + radius) * width : -1, drop = y - radius - 1 >= 0 ? (y - radius - 1) * width : -1, row = y * width;
    for (let x = 0; x < width; x++) {
      let count = counts[x]!;
      if (add >= 0 && rows[add + x]) count++;
      if (drop >= 0 && rows[drop + x]) count--;
      counts[x] = count;
      out[row + x] = count > 0 ? 1 : 0;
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
 * Full-frame reductions the crop ranker shares instead of repeating (one pass each per ranking); tests read them to prove
 * the sharing. `deltaPasses`: per-pixel before/after delta scans; `peakIntegrals`: summed-area tables built for the
 * peak-box search; `matteAlphaPasses`: per-matte alpha sampling passes.
 */
export const criticKernelReductionStats = { deltaPasses: 0, peakIntegrals: 0, matteAlphaPasses: 0, matteDirectPasses: 0 };

export function generalImageChangeAtlas(input: Pick<GeneralImageCriticCoverageInput, 'source' | 'candidate' | 'width' | 'height' | 'views'>): Readonly<{ tiles: readonly GeneralImageChangeAtlasTile[]; componentsInViews: number }> {
  const { source, candidate, width, height } = input, N = width * height;
  if (width < 1 || height < 1 || source.length !== N * 4 || candidate.length !== N * 4) return { tiles: [], componentsInViews: 0 };
  const delta = new Uint8Array(N), changed = new Uint8Array(N);
  criticKernelReductionStats.deltaPasses++;
  for (let i = 0; i < N; i++) {
    const o = i * 4, d = Math.max(Math.abs(source[o]! - candidate[o]!), Math.abs(source[o + 1]! - candidate[o + 1]!), Math.abs(source[o + 2]! - candidate[o + 2]!));
    delta[i] = d; if (d > GENERAL_IMAGE_CHANGE_ATLAS_DELTA) changed[i] = 1;
  }
  return changeAtlasFromDelta(delta, changed, width, height, input.views);
}

/**
 * The atlas from a precomputed RGB delta and its `> GENERAL_IMAGE_CHANGE_ATLAS_DELTA` mask. Components of the dilated
 * mask (8-connected) are labelled by horizontal runs joined with a union-find whose root is the earliest run, so each
 * component is visited in raster order of its first pixel, exactly the order a seed-scan flood fill finds them.
 */
function changeAtlasFromDelta(delta: Uint8Array, changed: Uint8Array, width: number, height: number, views: readonly GeneralImageInspectionRect[]): Readonly<{ tiles: readonly GeneralImageChangeAtlasTile[]; componentsInViews: number }> {
  const grown = dilateSquare(changed, width, height, DILATE);
  // Runs of the grown mask, raster order; rowFirst[y] is the first run of row y.
  const runStart: number[] = [], runEnd: number[] = [], rowFirst = new Int32Array(height + 1);
  for (let y = 0; y < height; y++) {
    rowFirst[y] = runStart.length;
    const row = y * width;
    for (let x = 0; x < width;) {
      if (!grown[row + x]) { x++; continue; }
      const start = x;
      while (x < width && grown[row + x]) x++;
      runStart.push(row + start); runEnd.push(row + x);
    }
  }
  rowFirst[height] = runStart.length;
  const runs = runStart.length, parent = new Int32Array(runs);
  for (let r = 0; r < runs; r++) parent[r] = r;
  const find = (r: number): number => { while (parent[r] !== r) { parent[r] = parent[parent[r]!]!; r = parent[r]!; } return r; };
  for (let y = 1; y < height; y++) {
    let above = rowFirst[y - 1]!; const aboveEnd = rowFirst[y]!, rowEnd = rowFirst[y + 1]!, shift = width;
    for (let r = rowFirst[y]!; r < rowEnd; r++) {
      const s = runStart[r]! - shift, e = runEnd[r]! - shift;
      while (above < aboveEnd && runEnd[above]! < s) above++;
      // Runs [s, e) and [s2, e2) on adjacent rows touch (8-connected) when s2 <= e and s <= e2.
      for (let a = above; a < aboveEnd && runStart[a]! <= e; a++) {
        const ra = find(a), rr = find(r);
        if (ra !== rr) { if (ra < rr) parent[rr] = ra; else parent[ra] = rr; }
      }
    }
  }
  const component = new Int32Array(runs).fill(-1), roots: number[] = [];
  for (let r = 0; r < runs; r++) { const root = find(r); if (component[root] === -1) { component[root] = roots.length; roots.push(root); } component[r] = component[root]!; }
  const C = roots.length, count = new Float64Array(C), sum = new Float64Array(C);
  const left = new Int32Array(C).fill(width), top = new Int32Array(C).fill(height), right = new Int32Array(C).fill(-1), bottom = new Int32Array(C).fill(-1);
  for (let r = 0; r < runs; r++) {
    const c = component[r]!, end = runEnd[r]!, y = Math.floor(runStart[r]! / width), row = y * width;
    for (let i = runStart[r]!; i < end; i++) {
      if (!changed[i]) continue;
      const x = i - row;
      count[c]! += 1; sum[c]! += delta[i]!;
      if (x < left[c]!) left[c] = x; if (x > right[c]!) right[c] = x; if (y < top[c]!) top[c] = y; if (y > bottom[c]!) bottom[c] = y;
    }
  }
  const viewed = views.length ? rasterize(views, width, height) : null;
  let labels = null as Int32Array | null;
  const tiles: GeneralImageChangeAtlasTile[] = []; let componentsInViews = 0;
  for (let c = 0; c < C; c++) {
    if (count[c]! < MIN_COMPONENT) continue;
    const box = { x: left[c]!, y: top[c]!, width: right[c]! - left[c]! + 1, height: bottom[c]! - top[c]! + 1 };
    // With no views nothing is inside one, so the scan cannot change the result.
    if (viewed) {
      let inside = 0;
      for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) inside += viewed[y * width + x]!;
      if (inside >= INSIDE_VIEW * box.width * box.height) { componentsInViews++; continue; }
    }
    const parts = tileRects(box, width, height);
    for (const rect of parts) {
      let partCount = count[c]!, partSum = sum[c]!;
      if (parts.length > 1) {
        if (!labels) {
          labels = new Int32Array(width * height).fill(-1);
          for (let r = 0; r < runs; r++) labels.fill(component[r]!, runStart[r]!, runEnd[r]!);
        }
        partCount = 0; partSum = 0;
        for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) { const i = y * width + x; if (changed[i] && labels[i] === c) { partCount++; partSum += delta[i]!; } }
        if (!partCount) continue;
      }
      tiles.push(Object.freeze({ rect: Object.freeze(rect), changedPixels: partCount, summedDelta: partSum }));
    }
  }
  // Stable sort keeps raster order among equal sums, so the atlas is deterministic.
  tiles.sort((a, b) => b.summedDelta - a.summedDelta);
  return { tiles: Object.freeze(tiles), componentsInViews };
}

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
  return nullSubjectRim(source, width, height).slice();
}
/** Counts for the null-subject rim memo: `computed` Sobel passes, `memoHits` reuses of a verified-equal source. */
export const subjectRimStats = { computed: 0, memoHits: 0 };
/** Counts for the control crop's luma edge-energy plane of `before`: `computed` builds, `memoHits` reuses (rule 12). */
export const controlEnergyStats = { computed: 0, memoHits: 0 };
type SourceMemoEntry = { width: number; height: number; snapshot: Uint8Array; rim: Uint8Array | null; energy: Float32Array | null };
// The `before` raster of a review is the same working source on every review turn of a task, so planes derived only
// from it (the null-subject rim, the control crop's edge energy) are kept per source buffer. A hit needs the same
// width/height and a byte-equal snapshot: a mutated buffer misses and drops every plane of the old bytes.
const sourceMemo = new WeakMap<Uint8Array, SourceMemoEntry>();
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  const words = a.length >>> 2;
  if (a.byteOffset % 4 === 0 && b.byteOffset % 4 === 0) {
    const a32 = new Uint32Array(a.buffer, a.byteOffset, words), b32 = new Uint32Array(b.buffer, b.byteOffset, words);
    for (let i = 0; i < words; i++) if (a32[i] !== b32[i]) return false;
    for (let i = words * 4; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
function sourceMemoEntry(source: Uint8Array, width: number, height: number): SourceMemoEntry {
  const cached = sourceMemo.get(source);
  if (cached && cached.width === width && cached.height === height && sameBytes(cached.snapshot, source)) return cached;
  const entry: SourceMemoEntry = { width, height, snapshot: source.slice(), rim: null, energy: null };
  sourceMemo.set(source, entry);
  return entry;
}
function nullSubjectRim(source: Uint8Array, width: number, height: number): Uint8Array {
  const entry = sourceMemoEntry(source, width, height);
  if (entry.rim) { subjectRimStats.memoHits++; return entry.rim; }
  subjectRimStats.computed++;
  return (entry.rim = computeNullSubjectRim(source, width, height));
}
/**
 * Per pixel of `before`, the control crop's edge energy `|lum - lum(x+1)| + |lum - lum(y+1)|` (Rec. 601 luma) on
 * interior pixels and 0 on the frame border, stored as the same Float32 value the control-crop pass used to write.
 * Memoised per verified source buffer; callers must not write to it.
 */
function controlEdgeEnergy(before: Uint8Array, width: number, height: number): Float32Array {
  const entry = sourceMemoEntry(before, width, height);
  if (entry.energy) { controlEnergyStats.memoHits++; return entry.energy; }
  controlEnergyStats.computed++;
  const energy = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = row + x;
      const o = i * 4;
      const ox = (i + 1) * 4;
      const oy = (i + width) * 4;
      const lum = 0.299 * before[o]! + 0.587 * before[o + 1]! + 0.114 * before[o + 2]!;
      const lx = 0.299 * before[ox]! + 0.587 * before[ox + 1]! + 0.114 * before[ox + 2]!;
      const ly = 0.299 * before[oy]! + 0.587 * before[oy + 1]! + 0.114 * before[oy + 2]!;
      energy[i] = Math.abs(lum - lx) + Math.abs(lum - ly);
    }
  }
  return (entry.energy = energy);
}
function computeNullSubjectRim(source: Uint8Array, width: number, height: number): Uint8Array {
  const N = width * height;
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

export function generalImageRimSweep(rim: Uint8Array, covered: Uint8Array, width: number, height: number, max: number): GeneralImageInspectionRect[] {
  const open = new Uint8Array(rim.length);
  for (let i = 0; i < rim.length; i++) open[i] = rim[i]! && !covered[i] ? 1 : 0;
  const windowWidth = Math.min(MAX_TILE, width), windowHeight = Math.min(MAX_TILE, height), stride = width + 1, rects: GeneralImageInspectionRect[] = [];
  const integral = new Int32Array((width + 1) * (height + 1));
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

// ── 3. Verification regions ──────────────────────────────────────────────
export const GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE = GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE;
export const GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS = 10;
export const GENERAL_IMAGE_VERIFICATION_MAX_REGIONS = 4;
export const GENERAL_IMAGE_VERIFICATION_REGIONS_PER_CALL = 2;
/** Single-turn verification packs up to 4 matched native pairs into one call, capped by the 10-preview limit. */
export const GENERAL_IMAGE_VERIFICATION_SINGLE_TURN_REGIONS = GENERAL_IMAGE_VERIFICATION_MAX_REGIONS;
export type GeneralImageVerificationScope = 'all' | 'edit' | 'preservation';

export function generalImageVerificationMaxCropPairs(hasReference: boolean): number {
  const overviews = hasReference ? 3 : 2;
  return Math.min(
    GENERAL_IMAGE_VERIFICATION_SINGLE_TURN_REGIONS,
    Math.floor((GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS - overviews) / 2),
  );
}

/**
 * Computes a 24 px boundary-ring mask straddling either the supplied edit mask's perimeter or the changed-pixel boundary.
 * Used to guarantee native 100% crops along edit seams where halos, fringes and retouch edges appear.
 */
export function generalImageEditBoundaryRing(
  source: Uint8Array,
  candidate: Uint8Array,
  width: number,
  height: number,
  targetMask: Uint8Array | null,
): Uint8Array {
  const N = width * height;
  const inside = new Uint8Array(N);
  const outside = new Uint8Array(N);
  let anyInside = false;
  let anyOutside = false;
  if (targetMask && targetMask.length === N) {
    for (let i = 0; i < N; i += 1) {
      if (targetMask[i]!) { inside[i] = 1; anyInside = true; }
      else { outside[i] = 1; anyOutside = true; }
    }
  } else if (source.length === N * 4 && candidate.length === N * 4) {
    for (let i = 0; i < N; i += 1) {
      const o = i * 4;
      const d = Math.max(
        Math.abs(source[o]! - candidate[o]!),
        Math.abs(source[o + 1]! - candidate[o + 1]!),
        Math.abs(source[o + 2]! - candidate[o + 2]!),
      );
      if (d > GENERAL_IMAGE_CHANGE_ATLAS_DELTA) { inside[i] = 1; anyInside = true; }
      else { outside[i] = 1; anyOutside = true; }
    }
  }
  const ring = new Uint8Array(N);
  if (!anyInside || !anyOutside) return ring;
  const grownInside = dilateSquare(inside, width, height, RIM_HALF_BAND);
  const grownOutside = dilateSquare(outside, width, height, RIM_HALF_BAND);
  for (let i = 0; i < N; i += 1) {
    ring[i] = grownInside[i]! && grownOutside[i]! ? 1 : 0;
  }
  return ring;
}

function validCropRect(rect: GeneralImageInspectionRect, width: number, height: number): boolean {
  return [rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger)
    && rect.x >= 0 && rect.y >= 0
    && rect.width >= 1 && rect.height >= 1
    && rect.width <= MAX_TILE && rect.height <= MAX_TILE
    && rect.x + rect.width <= width && rect.y + rect.height <= height;
}

/**
 * Selects up to `maxPairs` native 100% crop rects for one single-turn verification call:
 * edited-part rects first, then boundary-ring crops around the edit seam, then subject-rim and criterion part crops.
 */
export function generalImagePartVerificationRegions(input: Readonly<{
  source: Uint8Array;
  candidate: Uint8Array;
  width: number;
  height: number;
  targetMask: Uint8Array | null;
  subjectMask: Uint8Array | null;
  targetRects?: readonly GeneralImageInspectionRect[];
  partRects?: readonly GeneralImageInspectionRect[];
  coverage?: Pick<GeneralImageCriticCoverage, 'atlasPairs' | 'sweepPairs'> | null;
  maxPairs: number;
}>): readonly GeneralImageInspectionRect[] {
  const { source, candidate, width, height, targetMask, subjectMask, maxPairs } = input;
  if (maxPairs <= 0 || width < 1 || height < 1 || source.length !== width * height * 4 || candidate.length !== width * height * 4) {
    return [];
  }
  const chosen: GeneralImageInspectionRect[] = [];
  const pushUnique = (rect: GeneralImageInspectionRect) => {
    if (chosen.length >= maxPairs || !validCropRect(rect, width, height)) return;
    if (chosen.some(existing => contains(existing, rect))) return;
    chosen.push(Object.freeze({ x: rect.x, y: rect.y, width: rect.width, height: rect.height }));
  };

  // 1. Edited-part crops (up to half the budget, reserving room for boundary-ring crops).
  const editQuota = Math.max(1, Math.min(2, maxPairs - (maxPairs >= 2 ? 1 : 0)));
  const coverage = input.coverage ?? generalImageCriticCoverage({
    source, candidate, width, height, subject: subjectMask, views: [], maxPairs,
  });
  for (const rect of [...(input.targetRects ?? []), ...coverage.atlasPairs]) {
    if (chosen.length >= editQuota) break;
    pushUnique(rect);
  }

  // 2. Boundary-ring crops around the edit perimeter (seams, halos, hardware rims).
  const ringSlots = Math.min(2, maxPairs - chosen.length);
  if (ringSlots > 0) {
    const ring = generalImageEditBoundaryRing(source, candidate, width, height, targetMask);
    const covered = rasterize(chosen, width, height);
    for (const rect of generalImageRimSweep(ring, covered, width, height, ringSlots)) {
      pushUnique(rect);
    }
  }

  // 3. Remaining open-criterion part crops, subject-rim sweep, and extra edited-part crops.
  for (const rect of [...(input.partRects ?? []), ...coverage.sweepPairs, ...coverage.atlasPairs, ...(input.targetRects ?? [])]) {
    if (chosen.length >= maxPairs) break;
    pushUnique(rect);
  }
  return Object.freeze(chosen);
}

/**
 * Selects up to `maxCrops` high-detail native 100% candidate crops for cross-grid framing/upscale verification
 * where source and candidate coordinates differ.
 */
export function generalImageCrossGridDetailRects(
  candidate: Uint8Array,
  width: number,
  height: number,
  maxCrops = 2,
): readonly GeneralImageInspectionRect[] {
  if (maxCrops <= 0 || width < 1 || height < 1 || candidate.length !== width * height * 4) return [];
  if (width <= GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE && height <= GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE) {
    // Full overview already shows 100% native pixels.
    return [];
  }
  const rim = generalImageSubjectRim(candidate, width, height, null);
  const covered = new Uint8Array(width * height);
  return Object.freeze(
    generalImageRimSweep(rim, covered, width, height, Math.min(maxCrops, GENERAL_IMAGE_VERIFICATION_MAX_REGIONS))
      .filter(rect => validCropRect(rect, width, height))
      .map(rect => Object.freeze(rect)),
  );
}

/** Packs up to `maxRegions` unique verification rects into one single-turn `'all'` request. */
export function packSingleTurnVerificationRegions(
  coverage: Pick<GeneralImageCriticCoverage, 'atlasPairs' | 'sweepPairs'>,
  maxRegions = GENERAL_IMAGE_VERIFICATION_SINGLE_TURN_REGIONS,
): readonly Readonly<{ scope: GeneralImageVerificationScope; rects: readonly GeneralImageInspectionRect[] }>[] {
  const unique = new Map<string, GeneralImageInspectionRect>();
  for (const rect of [...coverage.atlasPairs, ...coverage.sweepPairs]) {
    const { x, y, width, height } = rect;
    if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0
      || width < 1 || height < 1 || width > MAX_TILE || height > MAX_TILE) continue;
    unique.set(`${x}/${y}/${width}/${height}`, rect);
  }
  const cap = Math.max(0, Math.min(GENERAL_IMAGE_VERIFICATION_MAX_REGIONS, maxRegions));
  const regions = [...unique.values()].slice(0, cap);
  return [{ scope: 'all', rects: regions }];
}

export function packGeneralImageVerificationRegions(
  coverage: Pick<GeneralImageCriticCoverage, 'atlasPairs' | 'sweepPairs'>,
): readonly Readonly<{ scope: GeneralImageVerificationScope; rects: readonly GeneralImageInspectionRect[] }>[] {
  const unique = new Map<string, GeneralImageInspectionRect>();
  for (const rect of [...coverage.atlasPairs, ...coverage.sweepPairs]) {
    const { x, y, width, height } = rect;
    if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0
      || width < 1 || height < 1 || width > MAX_TILE || height > MAX_TILE) continue;
    unique.set(`${x}/${y}/${width}/${height}`, rect);
  }
  const regions = [...unique.values()].slice(0, GENERAL_IMAGE_VERIFICATION_MAX_REGIONS);
  if (regions.length <= GENERAL_IMAGE_VERIFICATION_REGIONS_PER_CALL) return [{ scope: 'all', rects: regions }];
  return [
    { scope: 'edit', rects: regions.slice(0, GENERAL_IMAGE_VERIFICATION_REGIONS_PER_CALL) },
    { scope: 'preservation', rects: regions.slice(GENERAL_IMAGE_VERIFICATION_REGIONS_PER_CALL) },
  ];
}

// ── 4. Crop ranker ───────────────────────────────────────────────────────
// --- Unified LayerProgram crop ranker (`rankCrops`) ---

const RANK_MIN_NOISE_DELTA = 4;
const RANK_STRONG_DELTA = 6;
const RANK_MIN_SIGNAL_PIXELS = 8;
const RANK_GHOST_BLOCK = 16;
const RANK_GHOST_MEAN_DELTA = 4;
const RANK_SKIPPED_FRACTION = 0.08;
const RANK_CONTROL_SIZE = 256;
const RANK_MIN_CROP_SIDE = 64;
const RANK_GLOBAL_LAYER_ID = '__global__';

interface RankedCropCandidate {
  readonly layerId: string;
  readonly roi: PixelRect;
  readonly reason: CropPair['reason'];
  /** Priority tier (4 = outside-matte spill / skipped target, 3 = faint ghost, 2 = peak change / seam, 1 = protected detail, 0 = control). */
  readonly tier: number;
  readonly score: number;
  /** Set only on candidates built from supplied hotspot boxes, with the box clipped to the frame. */
  readonly hotspot?: true;
  readonly hotspotBox?: PixelRect;
}

function clampCropToTile(box: PixelRect, width: number, height: number, pad = MIN_MARGIN): PixelRect {
  const targetW = Math.min(width, Math.min(MAX_TILE, Math.max(RANK_MIN_CROP_SIDE, box.width + pad * 2)));
  const targetH = Math.min(height, Math.min(MAX_TILE, Math.max(RANK_MIN_CROP_SIDE, box.height + pad * 2)));
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const x = Math.max(0, Math.min(width - targetW, Math.round(cx - targetW / 2)));
  const y = Math.max(0, Math.min(height - targetH, Math.round(cy - targetH / 2)));
  return Object.freeze({ x, y, width: targetW, height: targetH });
}

function rectOverlapMetrics(a: PixelRect, b: PixelRect): Readonly<{ iou: number; bContained: number }> {
  const ix0 = Math.max(a.x, b.x);
  const iy0 = Math.max(a.y, b.y);
  const ix1 = Math.min(a.x + a.width, b.x + b.width);
  const iy1 = Math.min(a.y + a.height, b.y + b.height);
  if (ix1 <= ix0 || iy1 <= iy0) return { iou: 0, bContained: 0 };
  const inter = (ix1 - ix0) * (iy1 - iy0);
  const areaA = a.width * a.height;
  const areaB = b.width * b.height;
  return { iou: inter / (areaA + areaB - inter), bContained: areaB > 0 ? inter / areaB : 0 };
}

function extractRgbCrop(raster: Raster, roi: PixelRect): RgbCrop {
  const out = new Uint8Array(roi.width * roi.height * 4);
  const srcStride = raster.width * 4;
  const dstStride = roi.width * 4;
  for (let row = 0; row < roi.height; row += 1) {
    const srcOff = (roi.y + row) * srcStride + roi.x * 4;
    out.set(raster.data.subarray(srcOff, srcOff + dstStride), row * dstStride);
  }
  return Object.freeze({ width: roi.width, height: roi.height, data: out, roi });
}

/**
 * Retains ranked detail when it covers the changes. Otherwise crop every occupied
 * tile, including changes outside the requested mattes and small isolated defects.
 * Every coverage crop is at most 512 px a side, so its review pair is shown at native 1:1: a tile whose changes
 * span more than that is cut to its densest 512 px window (the overviews still show the rest).
 */
export function coverReviewChanges(
  before: Raster, after: Raster, ranked: readonly CropPair[], limit: number, layerId: string,
): readonly CropPair[] {
  return coverReviewChangesWithRemainder(before, after, ranked, limit, layerId).crops;
}

/**
 * `coverReviewChanges` plus the changed regions no crop shows at 1:1: when a capped coverage tile dropped changed
 * pixels and crop slots are spare, further windows (strongest summed delta first) are appended after the usual
 * crops; `uncovered` lists what is still only visible in the overviews (bounding box and changed-pixel count per
 * capped tile, empty when nothing was dropped), for the caller to name in the review text. The re-tile branch (ranked
 * crops leave no room for full coverage) has no spare slot, so it only reports what its capped tiles dropped.
 * A difference crop cut narrower than its ranked box (`uncutRoi`) counts as covering that box when tiles are chosen, so
 * the cut never evicts another ranked crop; the columns it cut off are handled like a capped tile's remainder.
 * Every supplied hotspot (ranked `hotspot` crops, wherever they rank, and `unshownHotspots`) ends either inside the
 * returned crops (one crop, or a cut crop and its spare windows together) or as an `uncovered` entry with its crop
 * box, after the tile entries.
 */
export function coverReviewChangesWithRemainder(
  before: Raster, after: Raster, ranked: readonly CropPair[], limit: number, layerId: string,
): Readonly<{ crops: readonly CropPair[]; uncovered: readonly UncoveredChange[] }> {
  const chosen = coverSelection(before, after, ranked, limit, layerId);
  const missed = unshownHotspots(before, after, suppliedHotspots(ranked), chosen.crops, chosen.uncovered);
  const main = missed.length === 0 ? chosen : { crops: chosen.crops, uncovered: [...chosen.uncovered, ...missed.map(({ roi, changedPixels }) => ({ roi, changedPixels }))] };
  if (main.uncovered.length === 0) return main;
  const merged = mergeForRemainder(before, after, ranked, main, layerId);
  return merged !== main ? merged : splitTallRemainder(before, after, ranked, main, layerId);
}

/** Calls of the remainder merge (only reached when the slots left changes uncovered), for tests. */
export const coverageRemainderMergeStats = { calls: 0, covered: 0 };

/**
 * A non-control crop without a difference panel, hotspot, cut box or unshown-hotspot list: merging it into a union
 * rect still shows its whole box at 1:1 and keeps its id, reason and score (the earlier crop of a pair wins).
 */
const mergeableCrop = (crop: CropPair): boolean => {
  const pair = crop as ReviewCropPair;
  return crop.reason !== 'control' && !pair.difference && !pair.hotspot && !pair.uncutRoi && !pair.unshownHotspots;
};

/**
 * When the full slots left changed regions uncovered: merge the two mergeable crops whose union rect is
 * smallest (at most `MAX_TILE` a side, so its review pair stays native 1:1) and spend the freed slot on the densest
 * native window over the changed pixels still outside every non-control crop; repeat until nothing changed is outside
 * the crops and every supplied hotspot is inside one, or no merge fits. Anything short of full coverage returns
 * `main` unchanged (same object), so a request the merge cannot fix is byte-identical.
 */
function mergeForRemainder(
  before: Raster, after: Raster, ranked: readonly CropPair[],
  main: Readonly<{ crops: readonly CropPair[]; uncovered: readonly UncoveredChange[] }>, layerId: string,
): Readonly<{ crops: readonly CropPair[]; uncovered: readonly UncoveredChange[] }> {
  coverageRemainderMergeStats.calls++;
  const { width, height } = after;
  const hotspots = suppliedHotspots(ranked);
  const whole: PixelRect = { x: 0, y: 0, width, height };
  let crops = [...main.crops];
  let next = crops.reduce((max, crop) => Math.max(max, Number(/^coverage-(\d+)$/.exec(crop.id)?.[1] ?? 0)), 0);
  for (let round = 0; round < main.crops.length; round++) {
    let best = null as { i: number; j: number; roi: PixelRect } | null;
    for (let i = 0; i < crops.length; i++) {
      if (!mergeableCrop(crops[i]!)) continue;
      for (let j = i + 1; j < crops.length; j++) {
        if (!mergeableCrop(crops[j]!)) continue;
        const a = crops[i]!.roi, b = crops[j]!.roi;
        const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
        const roi = { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
        if (roi.width > MAX_TILE || roi.height > MAX_TILE) continue;
        if (!best || roi.width * roi.height < best.roi.width * best.roi.height) best = { i, j, roi };
      }
    }
    if (!best) return main;
    const { i, j, roi } = best;
    const merged: CropPair = {
      ...crops[i]!, roi, normRect: pixelRectToNormRect(roi, width, height),
      before: extractRgbCrop(before, roi), after: extractRgbCrop(after, roi),
    };
    crops = crops.flatMap((crop, k) => (k === i ? [merged] : k === j ? [] : [crop]));
    const extra = spareWindows(before, after, [whole], crops, 1, layerId, next);
    next += extra.crops.length;
    crops = [...crops, ...extra.crops];
    if (extra.uncovered.length === 0 && unshownHotspots(before, after, hotspots, crops, []).length === 0) {
      coverageRemainderMergeStats.covered++;
      return { crops, uncovered: [] };
    }
  }
  return main;
}

/** Calls of the tall-remainder split (only reached when the merge failed and the remainder is over 512 px long), for tests. */
export const coverageRemainderSplitStats = { calls: 0, covered: 0 };

/** Overlap, in pixels, between the two tiles a tall remainder is split into. */
const SPLIT_OVERLAP = 32;

/**
 * When the merge could not cover the remainder because it is longer than `MAX_TILE`: show it as two 1:1 tiles along its
 * long axis (each at most `MAX_TILE` a side, overlapping by `SPLIT_OVERLAP`), over its bounding box alone (two merges pay
 * for the tiles) or over its box joined with one mergeable crop the tiles absorb (one merge pays for the second tile).
 * Merges take the smallest union rect (at most `MAX_TILE` a side) among the other mergeable crops; the control crop is
 * never taken. The smallest span that leaves nothing changed outside the crops and every supplied hotspot inside one
 * wins; otherwise `main` is returned unchanged (same object).
 */
function splitTallRemainder(
  before: Raster, after: Raster, ranked: readonly CropPair[],
  main: Readonly<{ crops: readonly CropPair[]; uncovered: readonly UncoveredChange[] }>, layerId: string,
): Readonly<{ crops: readonly CropPair[]; uncovered: readonly UncoveredChange[] }> {
  const { width, height } = after;
  const whole: PixelRect = { x: 0, y: 0, width, height };
  const crops = main.crops;
  const rest = spareWindows(before, after, [whole], crops, 0, layerId, 0).uncovered[0];
  if (!rest || Math.max(rest.roi.width, rest.roi.height) <= MAX_TILE) return main;
  coverageRemainderSplitStats.calls++;
  const union = (a: PixelRect, b: PixelRect): PixelRect => {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
  };
  const fits = (r: PixelRect) => Math.min(r.width, r.height) <= MAX_TILE && Math.max(r.width, r.height) <= 2 * MAX_TILE - SPLIT_OVERLAP;
  const hotspots = suppliedHotspots(ranked);
  const mergeable = crops.flatMap((crop, k) => (mergeableCrop(crop) ? [k] : []));
  const spans = [-1, ...mergeable]
    .map(absorbed => ({ absorbed, span: absorbed < 0 ? rest.roi : union(rest.roi, crops[absorbed]!.roi) }))
    .filter(({ span }) => fits(span))
    .sort((a, b) => a.span.width * a.span.height - b.span.width * b.span.height);
  const last = crops.reduce((max, crop) => Math.max(max, Number(/^coverage-(\d+)$/.exec(crop.id)?.[1] ?? 0)), 0);
  for (const { absorbed, span } of spans) {
    // Merges that free the slots the two tiles need beyond the absorbed crop's, each crop used at most once.
    const used = new Set(absorbed < 0 ? [] : [absorbed]);
    const merges: { i: number; j: number; roi: PixelRect }[] = [];
    for (let n = absorbed < 0 ? 2 : 1; n > 0; n--) {
      let best = null as { i: number; j: number; roi: PixelRect } | null;
      for (const i of mergeable) {
        if (used.has(i)) continue;
        for (const j of mergeable) {
          if (j <= i || used.has(j)) continue;
          const roi = union(crops[i]!.roi, crops[j]!.roi);
          if (roi.width > MAX_TILE || roi.height > MAX_TILE) continue;
          if (!best || roi.width * roi.height < best.roi.width * best.roi.height) best = { i, j, roi };
        }
      }
      if (!best) break;
      used.add(best.i); used.add(best.j); merges.push(best);
    }
    if (merges.length !== (absorbed < 0 ? 2 : 1)) continue;
    // Pad the span by the usual margin when the padded span still splits into two 1:1 tiles.
    const x0 = Math.max(0, span.x - MIN_MARGIN), y0 = Math.max(0, span.y - MIN_MARGIN);
    const padded = { x: x0, y: y0, width: Math.min(width, span.x + span.width + MIN_MARGIN) - x0, height: Math.min(height, span.y + span.height + MIN_MARGIN) - y0 };
    const box = fits(padded) ? padded : span;
    const tall = box.height >= box.width;
    const long = tall ? box.height : box.width;
    const side = Math.ceil((long + SPLIT_OVERLAP) / 2);
    const tiles: PixelRect[] = tall
      ? [{ ...box, height: side }, { ...box, y: box.y + box.height - side, height: side }]
      : [{ ...box, width: side }, { ...box, x: box.x + box.width - side, width: side }];
    const out: CropPair[] = [];
    crops.forEach((crop, k) => {
      const merge = merges.find(m => m.i === k);
      if (merge) out.push({ ...crop, roi: merge.roi, normRect: pixelRectToNormRect(merge.roi, width, height), before: extractRgbCrop(before, merge.roi), after: extractRgbCrop(after, merge.roi) });
      else if (!used.has(k)) out.push(crop);
    });
    tiles.forEach((roi, t) => {
      out.push({
        id: `coverage-${last + t + 1}`, layerId, roi, reason: 'peak-change', score: 0,
        normRect: pixelRectToNormRect(roi, width, height),
        before: extractRgbCrop(before, roi), after: extractRgbCrop(after, roi),
      });
    });
    if (spareWindows(before, after, [whole], out, 0, layerId, 0).uncovered.length === 0 && unshownHotspots(before, after, hotspots, out, []).length === 0) {
      coverageRemainderSplitStats.covered++;
      return { crops: out, uncovered: [] };
    }
  }
  return main;
}

/** The ranked box of a cut difference crop, which coverage counts as shown (its cut-off columns are reported apart). */
const uncutView = (crop: CropPair): CropPair => {
  const uncut = (crop as ReviewCropPair).uncutRoi;
  return uncut ? { ...crop, roi: uncut } : crop;
};
const uncutBoxes = (crops: readonly CropPair[]): PixelRect[] =>
  crops.flatMap(crop => (crop as ReviewCropPair).uncutRoi ?? []);

function coverSelection(
  before: Raster, after: Raster, ranked: readonly CropPair[], limit: number, layerId: string,
): Readonly<{ crops: readonly CropPair[]; uncovered: readonly UncoveredChange[] }> {
  if (limit < 1) return { crops: [], uncovered: [] };
  const preferred = ranked.slice(0, limit);
  const views = preferred.map(uncutView);
  const occupied = occupiedChangeTiles(before, after, views, limit);
  if (occupied.length === 0) {
    const cut = uncutBoxes(preferred);
    if (cut.length === 0) return { crops: preferred, uncovered: [] };
    const extra = spareWindows(before, after, cut, preferred, limit - preferred.length, layerId, 0);
    return { crops: [...preferred, ...extra.crops], uncovered: extra.uncovered };
  }
  if (preferred.length + occupied.length <= limit) {
    const coverage = coverageCrops(before, after, occupied, layerId, views);
    const capped = [
      ...occupied.map(tileBox(after.width, after.height)).filter(box => box.width > MAX_TILE || box.height > MAX_TILE),
      ...uncutBoxes(preferred),
    ];
    if (capped.length === 0) return { crops: [...preferred, ...coverage], uncovered: [] };
    const extra = spareWindows(before, after, capped, [...preferred, ...coverage], limit - preferred.length - coverage.length, layerId, coverage.length);
    return { crops: [...preferred, ...coverage, ...extra.crops], uncovered: extra.uncovered };
  }

  // Ranked crops leave no room for complete coverage: re-tile the whole change instead of dropping overflow or
  // sending only the strongest changes, but keep the top-priority crop (its 1:1 detail), the unchanged control
  // crop (control subtraction needs it) and further supplied-hotspot crops while at least one slot remains for the
  // coverage tiles.
  const reserved: CropPair[] = [];
  const top = preferred.find(crop => crop.reason !== 'control');
  if (top && limit - reserved.length > 1) reserved.push(top);
  const control = ranked.find(crop => crop.reason === 'control');
  const keepControl = Boolean(control) && limit - reserved.length > 1;
  const hotspots = preferred.filter(crop => crop !== top && (crop as ReviewCropPair).hotspot === true);
  const keptHotspots = hotspots.slice(0, Math.max(0, limit - reserved.length - Number(keepControl) - 1));
  reserved.push(...keptHotspots);
  if (keepControl) reserved.push(control!);
  const reservedViews = reserved.map(uncutView);
  const tiles = occupiedChangeTiles(before, after, reservedViews, limit - reserved.length);
  const retiled = [...reserved, ...coverageCrops(before, after, tiles, layerId, reservedViews)];
  // A re-tiled box over MAX_TILE was cut to its densest window: report the changed pixels it left out (no spare slots).
  const capped = [...tiles.map(tileBox(after.width, after.height)).filter(box => box.width > MAX_TILE || box.height > MAX_TILE), ...uncutBoxes(reserved)];
  if (capped.length === 0) return { crops: retiled, uncovered: [] };
  return { crops: retiled, uncovered: spareWindows(before, after, capped, retiled, 0, layerId, 0).uncovered };
}

/** Every supplied hotspot the ranked crops carry (clipped box and padded crop box), first occurrence of each box. */
function suppliedHotspots(ranked: readonly CropPair[]): Readonly<{ box: PixelRect; roi: PixelRect }>[] {
  const seen = new Set<string>();
  const out: Readonly<{ box: PixelRect; roi: PixelRect }>[] = [];
  const add = (box: PixelRect, roi: PixelRect) => {
    const key = `${box.x},${box.y},${box.width},${box.height}`;
    if (!seen.has(key)) { seen.add(key); out.push({ box, roi }); }
  };
  for (const crop of ranked) {
    const pair = crop as ReviewCropPair;
    if (pair.hotspot === true) add(pair.hotspotBox ?? pair.roi, pair.uncutRoi ?? pair.roi);
  }
  for (const crop of ranked) for (const entry of (crop as ReviewCropPair).unshownHotspots ?? []) add(entry.box, entry.roi);
  return out;
}

/**
 * Supplied hotspots with at least one pixel of their box outside every shown non-control crop and `listed` entry
 * (a box split across a cut crop and its spare window counts as shown): each with its padded crop box and the changed
 * pixels inside it that no shown crop or listed entry covers (0 for an unchanged defect).
 */
function unshownHotspots(
  before: Raster, after: Raster, hotspots: readonly Readonly<{ box: PixelRect; roi: PixelRect }>[],
  shown: readonly CropPair[], listed: readonly UncoveredChange[],
): UnshownHotspot[] {
  if (hotspots.length === 0) return [];
  const { width, height } = after;
  const visible = shown.filter(crop => crop.reason !== 'control');
  const uncontained = hotspots.filter(({ box }) => !visible.some(view => contains(view.roi, box)) && !listed.some(entry => contains(entry.roi, box)));
  if (uncontained.length === 0) return [];
  const covered = rasterize([...visible.map(crop => crop.roi), ...listed.map(entry => entry.roi)], width, height);
  const missing = uncontained.filter(({ box }) => {
    if (box.width <= 0 || box.height <= 0 || box.x < 0 || box.y < 0 || box.x + box.width > width || box.y + box.height > height) return true;
    for (let y = box.y; y < box.y + box.height; y++) if (covered.subarray(y * width + box.x, y * width + box.x + box.width).includes(0)) return true;
    return false;
  });
  if (missing.length === 0) return [];
  return missing.map(({ box, roi }): UnshownHotspot => {
    let changedPixels = 0;
    for (let y = roi.y; y < roi.y + roi.height; y++) {
      for (let x = roi.x; x < roi.x + roi.width; x++) {
        const i = y * width + x, o = i * 4;
        if (!covered[i] && (before.data[o] !== after.data[o] || before.data[o + 1] !== after.data[o + 1]
          || before.data[o + 2] !== after.data[o + 2] || before.data[o + 3] !== after.data[o + 3])) changedPixels++;
      }
    }
    return { box: { ...box }, roi: { ...roi }, changedPixels };
  });
}

/** Changed pixels a capped coverage tile left out of every crop. */
export interface UncoveredChange { readonly roi: PixelRect; readonly changedPixels: number }

const tileBox = (width: number, height: number) => (tile: ChangeTile): PixelRect => {
  const x = Math.max(0, tile.left - MIN_MARGIN), y = Math.max(0, tile.top - MIN_MARGIN);
  return { x, y, width: Math.min(width, tile.right + MIN_MARGIN) - x, height: Math.min(height, tile.bottom + MIN_MARGIN) - y };
};

/**
 * Spends up to `spare` slots on further native windows over the changed pixels the capped boxes lost, strongest
 * summed |delta| first; returns the extra crops and the capped-box remainders still not shown at 1:1.
 */
function spareWindows(
  before: Raster, after: Raster, capped: readonly PixelRect[], shown: readonly CropPair[], spare: number, layerId: string, firstIndex: number,
): Readonly<{ crops: CropPair[]; uncovered: UncoveredChange[] }> {
  const { width, height } = after;
  const covered = rasterize(shown.filter(crop => crop.reason !== 'control').map(crop => crop.roi), width, height);
  const crops: CropPair[] = [];
  const remaining = () => {
    // Per capped box: changed pixels no shown crop covers, their summed delta and bounding box.
    return capped.map(box => {
      let sum = 0, count = 0, left = width, top = height, right = 0, bottom = 0;
      for (let y = box.y; y < box.y + box.height; y++) {
        for (let x = box.x; x < box.x + box.width; x++) {
          const i = y * width + x;
          if (covered[i]) continue;
          const o = i * 4;
          const delta = Math.abs(before.data[o]! - after.data[o]!) + Math.abs(before.data[o + 1]! - after.data[o + 1]!)
            + Math.abs(before.data[o + 2]! - after.data[o + 2]!) + Math.abs(before.data[o + 3]! - after.data[o + 3]!);
          if (delta === 0) continue;
          sum += delta; count++;
          if (x < left) left = x; if (x + 1 > right) right = x + 1;
          if (y < top) top = y; if (y + 1 > bottom) bottom = y + 1;
        }
      }
      return { box, sum, count, left, top, right, bottom };
    });
  };
  for (let n = 0; n < spare; n++) {
    const best = remaining().filter(r => r.count > 0).sort((a, b) => b.sum - a.sum)[0];
    if (!best) break;
    const integral = new Int32Array((width + 1) * (height + 1));
    const stride = width + 1;
    for (let y = 0, i = 0; y < height; y++) {
      let rowSum = 0;
      for (let x = 0; x < width; x++, i++) {
        const o = i * 4;
        if (!covered[i] && (before.data[o] !== after.data[o] || before.data[o + 1] !== after.data[o + 1]
          || before.data[o + 2] !== after.data[o + 2] || before.data[o + 3] !== after.data[o + 3])) rowSum++;
        integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1]! + rowSum;
      }
    }
    const roi = capCoverageBox({ x: best.left, y: best.top, width: best.right - best.left, height: best.bottom - best.top }, integral, width);
    if (roi.width < 1 || roi.height < 1) break;
    crops.push({
      id: `coverage-${firstIndex + n + 1}`, layerId, roi, reason: 'peak-change', score: 0,
      normRect: pixelRectToNormRect(roi, width, height),
      before: extractRgbCrop(before, roi), after: extractRgbCrop(after, roi),
    });
    rasterize([roi], width, height, covered);
  }
  const uncovered = remaining().filter(r => r.count > 0).map((r): UncoveredChange => ({
    roi: { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top }, changedPixels: r.count,
  }));
  return { crops, uncovered };
}

interface ChangeTile { left: number; top: number; right: number; bottom: number }

/** Bounding boxes of changed pixels outside the non-control `kept` crops, per tile of a grid with at most `slots` tiles. */
function occupiedChangeTiles(before: Raster, after: Raster, kept: readonly CropPair[], slots: number): ChangeTile[] {
  const { width, height } = after;
  const covered = new Uint8Array(width * height);
  rasterize(kept.filter(crop => crop.reason !== 'control').map(crop => crop.roi), width, height, covered);

  // A horizontal pair fits the review preview at native scale up to 512 × 1024 per panel.
  let columns = 1;
  let rows = 1;
  while (columns * rows < slots) {
    const wider = width / columns * 2 >= height / rows;
    if (width / columns <= 512 && height / rows <= 1024) break;
    if (wider && (columns + 1) * rows <= slots) columns++;
    else if (columns * (rows + 1) <= slots) rows++;
    else if ((columns + 1) * rows <= slots) columns++;
    else break;
  }
  const tileWidth = Math.ceil(width / columns);
  const tileHeight = Math.ceil(height / rows);
  const tiles: ChangeTile[] = Array.from({ length: rows * columns }, () => ({ left: width, top: height, right: 0, bottom: 0 }));
  for (let y = 0, i = 0; y < height; y++) {
    const row = Math.floor(y / tileHeight) * columns;
    for (let x = 0; x < width; x++, i++) {
      if (covered[i]) continue;
      const o = i * 4;
      if (before.data[o] === after.data[o] && before.data[o + 1] === after.data[o + 1]
        && before.data[o + 2] === after.data[o + 2] && before.data[o + 3] === after.data[o + 3]) continue;
      const tile = tiles[row + Math.floor(x / tileWidth)]!;
      tile.left = Math.min(tile.left, x);
      tile.top = Math.min(tile.top, y);
      tile.right = Math.max(tile.right, x + 1);
      tile.bottom = Math.max(tile.bottom, y + 1);
    }
  }
  return tiles.filter(tile => tile.right > tile.left);
}

/**
 * Changed pixels outside the non-control `kept` crops as a summed-area table, for choosing the densest native window
 * inside a coverage box that would not fit a review panel at 1:1.
 */
function uncoveredChangeIntegral(before: Raster, after: Raster, kept: readonly CropPair[]): Int32Array {
  const { width, height } = after;
  const covered = rasterize(kept.filter(crop => crop.reason !== 'control').map(crop => crop.roi), width, height);
  const stride = width + 1;
  const integral = new Int32Array((width + 1) * (height + 1));
  for (let y = 0, i = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++, i++) {
      const o = i * 4;
      if (!covered[i] && (before.data[o] !== after.data[o] || before.data[o + 1] !== after.data[o + 1]
        || before.data[o + 2] !== after.data[o + 2] || before.data[o + 3] !== after.data[o + 3])) rowSum++;
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1]! + rowSum;
    }
  }
  return integral;
}

/**
 * Caps a coverage box at `MAX_TILE` a side so its review pair stays native 1:1: the `MAX_TILE` window inside `box`
 * holding the most uncovered changed pixels (first in row-major order on ties), tightened to those pixels plus margin.
 */
function capCoverageBox(box: PixelRect, integral: Int32Array, width: number, maxWidth = MAX_TILE, maxHeight = MAX_TILE): PixelRect {
  const stride = width + 1;
  const sum = (x0: number, y0: number, x1: number, y1: number) =>
    integral[y1 * stride + x1]! - integral[y0 * stride + x1]! - integral[y1 * stride + x0]! + integral[y0 * stride + x0]!;
  const winW = Math.min(maxWidth, box.width), winH = Math.min(maxHeight, box.height);
  const starts = (origin: number, extent: number, size: number) => {
    const out: number[] = [];
    for (let v = origin; v < origin + extent - size; v += 8) out.push(v);
    out.push(origin + extent - size);
    return out;
  };
  let best = -1, bx = box.x, by = box.y;
  for (const y of starts(box.y, box.height, winH)) {
    for (const x of starts(box.x, box.width, winW)) {
      const count = sum(x, y, x + winW, y + winH);
      if (count > best) { best = count; bx = x; by = y; }
    }
  }
  // Tighten to the changed support inside the window, then pad by the usual margin without leaving the window.
  let left = bx, right = bx + winW, top = by, bottom = by + winH;
  if (best > 0) {
    while (sum(left, top, left + 1, bottom) === 0) left++;
    while (sum(right - 1, top, right, bottom) === 0) right--;
    while (sum(left, top, right, top + 1) === 0) top++;
    while (sum(left, bottom - 1, right, bottom) === 0) bottom--;
    left = Math.max(bx, left - MIN_MARGIN); top = Math.max(by, top - MIN_MARGIN);
    right = Math.min(bx + winW, right + MIN_MARGIN); bottom = Math.min(by + winH, bottom + MIN_MARGIN);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function coverageCrops(before: Raster, after: Raster, tiles: readonly ChangeTile[], layerId: string, kept: readonly CropPair[]): CropPair[] {
  const { width, height } = after;
  let integral = null as Int32Array | null;
  return tiles.map((tile, index): CropPair => {
    const x = Math.max(0, tile.left - MIN_MARGIN), y = Math.max(0, tile.top - MIN_MARGIN);
    let roi: PixelRect = {
      x, y, width: Math.min(width, tile.right + MIN_MARGIN) - x, height: Math.min(height, tile.bottom + MIN_MARGIN) - y,
    };
    // A wider or taller box is downscaled in its review pair, below 1:1, where scattered specks vanish.
    if (roi.width > MAX_TILE || roi.height > MAX_TILE) {
      integral ??= uncoveredChangeIntegral(before, after, kept);
      roi = capCoverageBox(roi, integral, width);
    }
    return {
      id: `coverage-${index + 1}`, layerId, roi, reason: 'peak-change', score: 0,
      normRect: pixelRectToNormRect(roi, width, height),
      before: extractRgbCrop(before, roi), after: extractRgbCrop(after, roi),
    };
  });
}

/** A weight plane and its summed-area table, built once and searched by every pass of `findPeakWeightedBox`. */
interface PeakPlane {
  readonly weights: Float32Array;
  readonly width: number;
  readonly height: number;
  readonly integral: Float64Array;
  readonly total: number;
}

function peakPlane(weights: Float32Array, width: number, height: number): PeakPlane {
  criticKernelReductionStats.peakIntegrals++;
  const stride = width + 1;
  const integral = new Float64Array((width + 1) * (height + 1));
  let total = 0;
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      rowSum += weights[row + x]!;
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1]! + rowSum;
    }
    total += rowSum;
  }
  return { weights, width, height, integral, total };
}

/**
 * The best `windowSide` window of `plane` with the weights inside `excluded` (earlier picks) counted as zero.
 * Excluded weight is subtracted from the one summed-area table by inclusion-exclusion over the excluded boxes instead of
 * rebuilding the table per pass. That is exact, not approximate, for every plane searched with exclusions: their weights
 * are integers, quarters (seam), or float32 values of at least 64 (faint blocks, so multiples of 2^-17), and every
 * partial sum stays far below 2^53 of those units, so each sum is the same double whatever the order of additions.
 * Without exclusions the arithmetic is the single-pass table's own.
 */
function findPeakWeightedBox(
  plane: PeakPlane,
  windowSide: number,
  excluded: readonly PixelRect[] = [],
): Readonly<{ roi: PixelRect; score: number }> | null {
  const { weights, width, height, integral } = plane;
  const winW = Math.min(width, Math.min(MAX_TILE, windowSide));
  const winH = Math.min(height, Math.min(MAX_TILE, windowSide));
  const stride = width + 1;
  const boxSum = (x0: number, y0: number, x1: number, y1: number) =>
    integral[y1 * stride + x1]! - integral[y0 * stride + x1]! - integral[y1 * stride + x0]! + integral[y0 * stride + x0]!;
  // Every non-empty intersection of excluded boxes (clipped to the frame) with its inclusion-exclusion sign.
  const terms: { x0: number; y0: number; x1: number; y1: number; sign: number }[] = [];
  const clipped = excluded.map(r => ({ x0: Math.max(0, r.x), y0: Math.max(0, r.y), x1: Math.min(width, r.x + r.width), y1: Math.min(height, r.y + r.height) }))
    .filter(r => r.x1 > r.x0 && r.y1 > r.y0);
  for (let mask = 1; mask < 1 << clipped.length; mask++) {
    let x0 = 0, y0 = 0, x1 = width, y1 = height, bits = 0;
    for (let j = 0; j < clipped.length; j++) {
      if (!(mask & (1 << j))) continue;
      const r = clipped[j]!; bits++;
      x0 = Math.max(x0, r.x0); y0 = Math.max(y0, r.y0); x1 = Math.min(x1, r.x1); y1 = Math.min(y1, r.y1);
    }
    if (x1 > x0 && y1 > y0) terms.push({ x0, y0, x1, y1, sign: bits % 2 ? 1 : -1 });
  }
  const excludedSum = (x0: number, y0: number, x1: number, y1: number) => {
    let out = 0;
    for (const t of terms) {
      const ax0 = Math.max(x0, t.x0), ay0 = Math.max(y0, t.y0), ax1 = Math.min(x1, t.x1), ay1 = Math.min(y1, t.y1);
      if (ax1 > ax0 && ay1 > ay0) out += t.sign * boxSum(ax0, ay0, ax1, ay1);
    }
    return out;
  };
  const total = terms.length ? plane.total - excludedSum(0, 0, width, height) : plane.total;
  if (total <= 0) return null;

  const step = Math.max(8, Math.min(SWEEP_STRIDE, Math.floor(Math.min(winW, winH) / 4)));
  const starts = (limit: number, size: number) => {
    const out: number[] = [];
    for (let v = 0; v < limit - size; v += step) out.push(v);
    out.push(limit - size);
    return out;
  };
  const xs = starts(width, winW);
  const ys = starts(height, winH);
  let best = 0;
  let bx = 0;
  let by = 0;
  for (const y of ys) {
    for (const x of xs) {
      let sum = integral[(y + winH) * stride + x + winW]!
        - integral[y * stride + x + winW]!
        - integral[(y + winH) * stride + x]!
        + integral[y * stride + x]!;
      if (terms.length) sum -= excludedSum(x, y, x + winW, y + winH);
      if (sum > best) { best = sum; bx = x; by = y; }
    }
  }
  if (best <= 0) return null;

  // Tighten to the non-zero support inside the winning window, then pad to a readable native crop.
  const isExcluded = (x: number, y: number) => clipped.some(r => x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = by; y < by + winH; y += 1) {
    const row = y * width;
    for (let x = bx; x < bx + winW; x += 1) {
      if (weights[row + x]! > 0 && !(clipped.length && isExcluded(x, y))) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const tight = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  return { roi: clampCropToTile(tight, width, height), score: best };
}

/** Counts `findUnchangedTargetComponents` labelling passes (one per supplied matte with a non-empty clipped box). */
export const unchangedTargetLabelStats = { calls: 0 };

/** Exported for the oracle test only; the ranker is its one caller. */
export function findUnchangedTargetComponents(
  matte: ResolvedMatte,
  active: Uint8Array,
  delta: Uint8Array,
  width: number,
  height: number,
  layerId: string,
): RankedCropCandidate[] {
  const x0 = Math.max(0, matte.roi.x);
  const y0 = Math.max(0, matte.roi.y);
  const x1 = Math.min(width, matte.roi.x + matte.roi.width);
  const y1 = Math.min(height, matte.roi.y + matte.roi.height);
  const rw = x1 - x0;
  const rh = y1 - y0;
  if (rw < 1 || rh < 1) return [];
  unchangedTargetLabelStats.calls += 1;

  // `active`: the matte's `alpha >= 128` over this clipped box, from the ranker's matte pass.
  // 8-connected labelling by row runs + union-find. Unions always keep the smaller run index as root, and runs are
  // made in raster order, so a component's root is the run holding its first raster pixel: emitting roots in run
  // order reproduces the flood fill's seed order. Area, changed count and box are order-independent sums.
  const maxRuns = rh * ((rw + 1) >> 1);
  const runY = new Int32Array(maxRuns);
  const runS = new Int32Array(maxRuns);
  const runE = new Int32Array(maxRuns); // inclusive
  const parent = new Int32Array(maxRuns);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r]!;
    while (parent[i] !== r) { const n = parent[i]!; parent[i] = r; i = n; }
    return r;
  };
  let runs = 0;
  let prevStart = 0;
  let prevEnd = 0;
  for (let ly = 0; ly < rh; ly += 1) {
    const row = ly * rw;
    const curStart = runs;
    let p = prevStart;
    let lx = 0;
    while (lx < rw) {
      if (!active[row + lx]) { lx += 1; continue; }
      const s = lx;
      while (lx < rw && active[row + lx]) lx += 1;
      const e = lx - 1;
      const r = runs++;
      runY[r] = ly; runS[r] = s; runE[r] = e; parent[r] = r;
      // Previous-row runs touching [s-1, e+1] (8-connected); skip those ending before s-1.
      while (p < prevEnd && runE[p]! < s - 1) p += 1;
      for (let q = p; q < prevEnd && runS[q]! <= e + 1; q += 1) {
        const a = find(q);
        const b = find(r);
        if (a < b) parent[b] = a; else if (b < a) parent[a] = b;
      }
    }
    prevStart = curStart;
    prevEnd = runs;
  }

  const area = new Int32Array(runs);
  const changed = new Int32Array(runs);
  const minX = new Int32Array(runs).fill(rw);
  const maxX = new Int32Array(runs).fill(-1);
  const minY = new Int32Array(runs).fill(rh);
  const maxY = new Int32Array(runs).fill(-1);
  for (let r = 0; r < runs; r += 1) {
    const root = find(r);
    const s = runS[r]!;
    const e = runE[r]!;
    const ly = runY[r]!;
    area[root] += e - s + 1;
    const base = (y0 + ly) * width + x0;
    let c = 0;
    for (let x = s; x <= e; x += 1) if (delta[base + x]! >= RANK_STRONG_DELTA) c += 1;
    changed[root] += c;
    if (s < minX[root]!) minX[root] = s;
    if (e > maxX[root]!) maxX[root] = e;
    if (ly < minY[root]!) minY[root] = ly;
    if (ly > maxY[root]!) maxY[root] = ly;
  }

  const results: RankedCropCandidate[] = [];
  for (let r = 0; r < runs; r += 1) {
    if (parent[r] !== r) continue;
    const a = area[r]!;
    if (a < 16) continue;
    const changedFraction = changed[r]! / a;
    if (changedFraction < RANK_SKIPPED_FRACTION) {
      const compBox = { x: x0 + minX[r]!, y: y0 + minY[r]!, width: maxX[r]! - minX[r]! + 1, height: maxY[r]! - minY[r]! + 1 };
      results.push({
        layerId,
        roi: clampCropToTile(compBox, width, height),
        reason: 'unchanged-target',
        tier: 4,
        // Skipped targets get top priority scaled by component area and untouched share.
        score: a * (1 - changedFraction) * 20,
      });
    }
  }

  return results;
}

function findControlCrop(
  before: Uint8Array,
  delta: Uint8Array,
  insideAnyMatte: Uint8Array,
  width: number,
  height: number,
  existing: readonly PixelRect[],
): PixelRect | null {
  const winW = Math.min(width, Math.min(RANK_CONTROL_SIZE, Math.max(RANK_MIN_CROP_SIDE, Math.floor(width / 2))));
  const winH = Math.min(height, Math.min(RANK_CONTROL_SIZE, Math.max(RANK_MIN_CROP_SIDE, Math.floor(height / 2))));
  if (winW < 16 || winH < 16) return null;

  // Blocked pixels (inside a matte, or changed) count 0 energy; the rest read the memoised plane of `before`.
  const edgeEnergy = controlEdgeEnergy(before, width, height);
  const stride = width + 1;
  const blockedInt = new Int32Array((width + 1) * (height + 1));
  const energyInt = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let bRow = 0;
    let eRow = 0;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (insideAnyMatte[i] || delta[i]! > 2) bRow += 1;
      else eRow += edgeEnergy[i]!;
      blockedInt[(y + 1) * stride + x + 1] = blockedInt[y * stride + x + 1]! + bRow;
      energyInt[(y + 1) * stride + x + 1] = energyInt[y * stride + x + 1]! + eRow;
    }
  }

  const step = Math.max(16, Math.floor(Math.min(winW, winH) / 4));
  let bestScore = -1;
  let bestRect: PixelRect | null = null;
  for (let y = 0; y <= height - winH; y += step) {
    for (let x = 0; x <= width - winW; x += step) {
      const bSum = blockedInt[(y + winH) * stride + x + winW]!
        - blockedInt[y * stride + x + winW]!
        - blockedInt[(y + winH) * stride + x]!
        + blockedInt[y * stride + x]!;
      if (bSum > 0) continue;
      const candidate: PixelRect = { x, y, width: winW, height: winH };
      if (existing.some(rect => rectOverlapMetrics(rect, candidate).iou > 0.25)) continue;
      const eSum = energyInt[(y + winH) * stride + x + winW]!
        - energyInt[y * stride + x + winW]!
        - energyInt[(y + winH) * stride + x]!
        + energyInt[y * stride + x]!;
      // Prefer informative textured control regions over blank white corners, while still accepting flat clean regions.
      const score = 1 + eSum;
      if (score > bestScore) {
        bestScore = score;
        bestRect = Object.freeze(candidate);
      }
    }
  }
  return bestRect;
}

/** An externally measured defect location (for example a removal-witness seam or residue box) that must get a 1:1 crop. */
export interface RankCropsHotspot {
  /** Native pixel box on the shared `before`/`after` grid; clipped to the frame, padded and capped at 512 px a side. */
  readonly box: PixelRect;
  /** Defaults to the layer whose matte covers most of the crop. */
  readonly layerId?: string;
  /** Defaults to `'peak-change'`. */
  readonly reason?: Exclude<CropPair['reason'], 'control'>;
  /** Higher first; ties keep the supplied order. Default 0. */
  readonly score?: number;
}

export interface RankCropsOptions {
  /** Include one unchanged `'control'` crop pair for D5 pre-existing flaw subtraction when `k >= 2`. Default `true`. */
  readonly includeControl?: boolean;
  /**
   * Hotspot boxes ranked above every measured tier. They take at most all but one anomaly slot when the ranker has
   * its own candidates, so one of those always survives. Ignored for cross-grid drafts. Absent or empty: unchanged.
   */
  readonly hotspots?: readonly RankCropsHotspot[];
  /**
   * Attach a 4x amplified `difference` view to the first non-control crop (same grid only). That crop is cut to its
   * densest window at most `GENERAL_IMAGE_REVIEW_DIFFERENCE_MAX_WIDTH` px wide (its three-panel strip then fits the
   * review edge at 1:1) and renamed `crop-<n>-diff` (the agy JPEG rule keeps it PNG). Default `false`.
   */
  readonly amplifiedDifference?: boolean;
}

/**
 * A ranked crop pair, optionally with the amplified before/after difference of the same native region; `hotspot`
 * marks a crop from a supplied hotspot box (present only when hotspots were supplied), so re-tiling keeps it, and
 * `hotspotBox` is that box clipped to the frame. A difference crop cut narrower keeps its ranked box in `uncutRoi`, so
 * coverage counts the cut-off columns as this crop's and names them instead of re-tiling for them. The first crop
 * carries `unshownHotspots`: supplied hotspots the returned crops together do not show (no slot, or wider than the
 * difference window), each with its padded crop box; `coverReviewChangesWithRemainder` reads them from every ranked crop, so they
 * survive a caller's `{ ...crop }` copies. All three are absent when no hotspots or difference view were asked for.
 */
export type ReviewCropPair = CropPair & Readonly<{
  difference?: RgbCrop; hotspot?: true; hotspotBox?: PixelRect; uncutRoi?: PixelRect; unshownHotspots?: readonly UnshownHotspot[];
}>;

/** A supplied hotspot no returned crop contains: its clipped box, its padded crop box and the changed pixels no crop shows. */
export type UnshownHotspot = UncoveredChange & Readonly<{ box: PixelRect }>;

/**
 * Widest crop that carries the difference panel: BEFORE | AFTER | DIFF side by side fit the 1024 px review edge
 * (`reviewCropPreview`) at native 1:1 only when each panel is at most a third of it.
 */
export const GENERAL_IMAGE_REVIEW_DIFFERENCE_MAX_WIDTH = Math.floor(GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE / 3);

/** Gain of the review difference view; the candidate contact sheet's DIFF tile uses the same amplification. */
export const GENERAL_IMAGE_REVIEW_DIFFERENCE_GAIN = 4;

/**
 * Renders `|after - before|` per channel times `gain` (opaque, black = identical), the contact sheet's DIFF formula:
 * an alpha change counts in full and a colour change is weighted by the shared opacity. Inputs must be the same size.
 */
export function renderAmplifiedDifference(before: RgbCrop, after: RgbCrop, gain = GENERAL_IMAGE_REVIEW_DIFFERENCE_GAIN): RgbCrop {
  const { width, height } = after;
  const data = new Uint8Array(width * height * 4);
  if (before.width !== width || before.height !== height) return Object.freeze({ width, height, data, roi: after.roi });
  for (let o = 0; o < data.length; o += 4) {
    const sharedOpacity = Math.min(before.data[o + 3]!, after.data[o + 3]!) / 255;
    const alphaDifference = Math.abs(before.data[o + 3]! - after.data[o + 3]!);
    for (let c = 0; c < 3; c++) {
      data[o + c] = Math.min(255, Math.round(gain * Math.max(alphaDifference, sharedOpacity * Math.abs(before.data[o + c]! - after.data[o + c]!))));
    }
    data[o + 3] = 255;
  }
  return Object.freeze({ width, height, data, roi: after.roi });
}

/** Rec. 601 luma of pixel `idx` (the ghost check's per-pixel read, hoisted out of its loop). */
const lumAt = (buf: Uint8Array, idx: number): number => {
  const o = idx * 4;
  return 0.299 * buf[o]! + 0.587 * buf[o + 1]! + 0.114 * buf[o + 2]!;
};

/** Valid hotspots as tier-5 candidates, strongest first (stable), each a padded native crop inside the frame. */
function hotspotCandidates(
  hotspots: readonly RankCropsHotspot[] | undefined,
  width: number,
  height: number,
  layerForRoi: (roi: PixelRect) => string,
): RankedCropCandidate[] {
  if (!hotspots?.length) return [];
  const out: (RankedCropCandidate & { order: number })[] = [];
  hotspots.forEach((hotspot, order) => {
    const { x, y, width: w, height: h } = hotspot.box;
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return;
    const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(width, Math.ceil(x + w)), y1 = Math.min(height, Math.ceil(y + h));
    if (x1 <= x0 || y1 <= y0) return;
    const roi = clampCropToTile({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, width, height);
    const score = Number.isFinite(hotspot.score) ? hotspot.score! : 0;
    const hotspotBox = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    out.push({ layerId: hotspot.layerId ?? layerForRoi(roi), roi, reason: hotspot.reason ?? 'peak-change', tier: 5, score, order, hotspot: true, hotspotBox });
  });
  out.sort((a, b) => (b.score - a.score) || (a.order - b.order));
  return out.map(({ order: _order, ...candidate }) => candidate);
}

/**
 * Ranks up to `k` matched native before/after crop pairs for single-turn review.
 * Covers peak changes, faint-ghost residuals, outside-matte / seam-ring spills, unchanged-target mattes,
 * protected detail near seams, and one unchanged control crop (D5), while returning `[]` on untouched photos.
 */
export function rankCropsWithOptions(
  before: Raster,
  after: Raster,
  mattes: readonly Readonly<{ layerId: string; matte: ResolvedMatte }>[],
  k: number,
  options: RankCropsOptions = {},
): readonly ReviewCropPair[] {
  const limit = Math.max(0, Math.min(GENERAL_IMAGE_VERIFICATION_MAX_REGIONS, Math.floor(k)));
  if (limit === 0 || before.width < 1 || before.height < 1 || after.width < 1 || after.height < 1) {
    return Object.freeze([]);
  }
  if (before.data.length !== before.width * before.height * 4 || after.data.length !== after.width * after.height * 4) {
    return Object.freeze([]);
  }

  // Cross-grid drafts (frame / straighten / upscale): pick up to `limit` native 1:1 high-detail crops on `after`
  // (using a bounded 288 px sweep even when `after <= 1024 px` so fine edges, hardware, vents, and logos get 1:1 crops)
  // paired with their proportional regions on `before`.
  if (before.width !== after.width || before.height !== after.height) {
    const nativeDetailEdge = Math.min(288, Math.min(after.width, after.height));
    const afterRim = generalImageSubjectRim(after.data, after.width, after.height, null);
    const rimWeights = new Float32Array(after.width * after.height);
    let anyRim = false;
    for (let i = 0; i < afterRim.length; i += 1) {
      if (afterRim[i]) {
        rimWeights[i] = 1;
        anyRim = true;
      }
    }
    const pickedRects: PixelRect[] = [];
    if (anyRim) {
      const plane = peakPlane(rimWeights, after.width, after.height);
      const maxDetailCrops = Math.min(limit, 3);
      for (let pass = 0; pass < maxDetailCrops; pass += 1) {
        const hit = findPeakWeightedBox(plane, nativeDetailEdge, pickedRects);
        if (!hit) break;
        pickedRects.push(hit.roi);
      }
    }
    const crossRects = pickedRects.length > 0
      ? pickedRects
      : generalImageCrossGridDetailRects(after.data, after.width, after.height, limit);
    const fallbackRects = crossRects.length > 0 ? crossRects : [
      clampCropToTile(
        { x: Math.floor(after.width / 4), y: Math.floor(after.height / 4), width: Math.ceil(after.width / 2), height: Math.ceil(after.height / 2) },
        after.width,
        after.height,
        0,
      ),
    ];
    return Object.freeze(fallbackRects.slice(0, limit).map((afterRoi, index) => {
      const normRect = pixelRectToNormRect(afterRoi, after.width, after.height);
      const bx0 = Math.max(0, Math.min(before.width - 1, Math.floor((afterRoi.x / after.width) * before.width)));
      const by0 = Math.max(0, Math.min(before.height - 1, Math.floor((afterRoi.y / after.height) * before.height)));
      const bw = Math.max(1, Math.min(MAX_TILE, Math.min(before.width - bx0, Math.round((afterRoi.width / after.width) * before.width))));
      const bh = Math.max(1, Math.min(MAX_TILE, Math.min(before.height - by0, Math.round((afterRoi.height / after.height) * before.height))));
      const beforeRoi = Object.freeze({ x: bx0, y: by0, width: bw, height: bh });
      return Object.freeze({
        id: `crop-${index + 1}`,
        layerId: mattes[0]?.layerId ?? RANK_GLOBAL_LAYER_ID,
        roi: Object.freeze(afterRoi),
        normRect,
        reason: index === 0 ? ('peak-change' as const) : ('protected-detail' as const),
        score: 10_000 - index * 100,
        before: extractRgbCrop(before, beforeRoi),
        after: extractRgbCrop(after, afterRoi),
      });
    }));
  }

  const { width, height } = before;
  const N = width * height;
  // One delta pass feeds the ranker (RGBA) and its change atlas (RGB, step 4).
  const delta = new Uint8Array(N);
  const atlasDelta = new Uint8Array(N);
  const atlasChanged = new Uint8Array(N);
  let strongCount = 0;
  let maxDelta = 0;
  criticKernelReductionStats.deltaPasses++;
  for (let i = 0; i < N; i += 1) {
    const o = i * 4;
    const rgb = Math.max(
      Math.abs(before.data[o]! - after.data[o]!),
      Math.abs(before.data[o + 1]! - after.data[o + 1]!),
      Math.abs(before.data[o + 2]! - after.data[o + 2]!),
    );
    const d = Math.max(rgb, Math.abs(before.data[o + 3]! - after.data[o + 3]!));
    delta[i] = d;
    atlasDelta[i] = rgb;
    if (rgb > GENERAL_IMAGE_CHANGE_ATLAS_DELTA) atlasChanged[i] = 1;
    if (d > maxDelta) maxDelta = d;
    if (d >= RANK_STRONG_DELTA) strongCount += 1;
  }

  // Coherent low-amplitude ghost check on 16x16 blocks over strictly low-amplitude pixels (4 <= delta < 25),
  // so faint stains/ghosts stand out cleanly even when a strong (delta >= 25) primary edit sits elsewhere.
  const stride = width + 1;
  const faintDeltaInt = new Int32Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const d = delta[row + x]!;
      rowSum += d >= RANK_MIN_NOISE_DELTA && d < GENERAL_IMAGE_CHANGE_ATLAS_DELTA ? d : 0;
      faintDeltaInt[(y + 1) * stride + x + 1] = faintDeltaInt[y * stride + x + 1]! + rowSum;
    }
  }

  let hasCoherentFaintChange = false;
  const block = Math.min(RANK_GHOST_BLOCK, Math.min(width, height));
  const faintWeights = new Float32Array(N);
  if (maxDelta >= RANK_MIN_NOISE_DELTA && block >= 4) {
    const blockStep = Math.max(4, Math.floor(block / 2));
    const blockArea = block * block;
    for (let y = 0; y <= height - block; y += blockStep) {
      for (let x = 0; x <= width - block; x += blockStep) {
        const sum = faintDeltaInt[(y + block) * stride + x + block]!
          - faintDeltaInt[y * stride + x + block]!
          - faintDeltaInt[(y + block) * stride + x]!
          + faintDeltaInt[y * stride + x]!;
        const mean = sum / blockArea;
        if (mean >= RANK_GHOST_MEAN_DELTA) {
          hasCoherentFaintChange = true;
          const cx = x + Math.floor(block / 2);
          const cy = y + Math.floor(block / 2);
          faintWeights[cy * width + cx] = mean * blockArea;
        }
      }
    }
  }

  // Untouched photo with no target mattes and no coherent pixel signal: emit zero crops (0% false-flag rate),
  // unless the caller measured a hotspot there.
  if (mattes.length === 0 && strongCount < RANK_MIN_SIGNAL_PIXELS && !hasCoherentFaintChange && !options.hotspots?.length) {
    return Object.freeze([]);
  }

  // Build combined matte and band masks, plus per-pixel layer attribution.
  // The same pass keeps each matte's `alpha >= 128` mask over its clipped box for the unchanged-target search (step 1).
  const { insideAnyMatte, combinedBand, layerIndexAt, anyBand, strongAlpha } = resolveMatteMasks(mattes, width, height);

  if (!anyBand) {
    const autoRing = generalImageEditBoundaryRing(
      before.data,
      after.data,
      width,
      height,
      mattes.length > 0 ? insideAnyMatte : null,
    );
    combinedBand.set(autoRing);
  }

  const layerForRoi = (roi: PixelRect): string => {
    if (mattes.length === 0) return RANK_GLOBAL_LAYER_ID;
    const counts = new Int32Array(mattes.length);
    let bestIdx = -1;
    let bestCount = 0;
    const step = Math.max(1, Math.floor(Math.min(roi.width, roi.height) / 16));
    for (let y = roi.y; y < roi.y + roi.height; y += step) {
      const row = y * width;
      for (let x = roi.x; x < roi.x + roi.width; x += step) {
        const idx = layerIndexAt[row + x]!;
        if (idx >= 0) {
          counts[idx]! += 1;
          if (counts[idx]! > bestCount) { bestCount = counts[idx]!; bestIdx = idx; }
        }
      }
    }
    return bestIdx >= 0 ? mattes[bestIdx]!.layerId : mattes[0]!.layerId;
  };

  const candidates: RankedCropCandidate[] = [];

  // 1. Unchanged-target signal inside supplied mattes (catches skipped targets and skipped sub-marks).
  mattes.forEach(({ layerId, matte }, m) => {
    candidates.push(...findUnchangedTargetComponents(matte, strongAlpha[m]!, delta, width, height, layerId));
  });

  // 2. Outside-matte spill signal (catches 2 px halos/bleed outside matte even when interior change is huge).
  if (mattes.length > 0) {
    const spillWeights = new Float32Array(N);
    let anySpill = false;
    for (let i = 0; i < N; i += 1) {
      if (!insideAnyMatte[i] && delta[i]! >= RANK_MIN_NOISE_DELTA) {
        spillWeights[i] = delta[i]! * 8;
        anySpill = true;
      }
    }
    if (anySpill) {
      const spillPlane = peakPlane(spillWeights, width, height), spillExclude: PixelRect[] = [];
      for (let pass = 0; pass < 2; pass += 1) {
        const hit = findPeakWeightedBox(spillPlane, 256, spillExclude);
        if (!hit) break;
        candidates.push({
          layerId: layerForRoi(hit.roi),
          roi: hit.roi,
          reason: 'seam-ring',
          tier: 4,
          score: hit.score,
        });
        spillExclude.push(hit.roi);
      }
    }
  }

  // 3. Faint-ghost gradient-retention inside mattes (catches low-opacity mark residuals where edges of `before` persist in `after`).
  if (mattes.length > 0) {
    const ghostWeights = new Float32Array(N);
    let anyGhost = false;
    const bd = before.data, ad = after.data;
    for (let y = 1; y < height - 1; y += 1) {
      const row = y * width;
      for (let x = 1; x < width - 1; x += 1) {
        const i = row + x;
        if (!insideAnyMatte[i] || delta[i]! < RANK_MIN_NOISE_DELTA) continue;
        const gxb = lumAt(bd, i + 1) - lumAt(bd, i - 1);
        const gyb = lumAt(bd, i + width) - lumAt(bd, i - width);
        const magB2 = gxb * gxb + gyb * gyb;
        if (magB2 < 400) continue;
        const gxa = lumAt(ad, i + 1) - lumAt(ad, i - 1);
        const gya = lumAt(ad, i + width) - lumAt(ad, i - width);
        const dot = gxb * gxa + gyb * gya;
        const retention = dot / (magB2 + 1);
        if (retention >= 0.08 && retention <= 0.85) {
          ghostWeights[i] = Math.sqrt(magB2) * retention;
          anyGhost = true;
        }
      }
    }
    if (anyGhost) {
      const hit = findPeakWeightedBox(peakPlane(ghostWeights, width, height), 256);
      if (hit) {
        candidates.push({
          layerId: layerForRoi(hit.roi),
          roi: hit.roi,
          reason: 'peak-change',
          tier: 3,
          score: hit.score,
        });
      }
    }
  }

  // 4. Peak-change regions (orthogonal low-amplitude faint-change patches + strong atlas tiles).
  const atlas = changeAtlasFromDelta(atlasDelta, atlasChanged, width, height, []);
  for (const tile of atlas.tiles.slice(0, 6)) {
    const roi = clampCropToTile(tile.rect, width, height, 0);
    candidates.push({
      layerId: layerForRoi(roi),
      roi,
      reason: 'peak-change',
      tier: 2,
      score: tile.summedDelta,
    });
  }
  if (hasCoherentFaintChange) {
    const faintPlane = peakPlane(faintWeights, width, height), faintExclude: PixelRect[] = [];
    for (let pass = 0; pass < 2; pass += 1) {
      const hit = findPeakWeightedBox(faintPlane, 256, faintExclude);
      if (!hit) break;
      candidates.push({
        layerId: layerForRoi(hit.roi),
        roi: hit.roi,
        reason: 'peak-change',
        tier: 3,
        score: hit.score,
      });
      faintExclude.push(hit.roi);
    }
  }

  // 5. Weighted seam-ring crops along `combinedBand` (weighted by actual delta so active seams beat quiet perimeter).
  const seamWeights = new Float32Array(N);
  let anySeam = false;
  for (let i = 0; i < N; i += 1) {
    if (!combinedBand[i]) continue;
    seamWeights[i] = delta[i]! >= RANK_MIN_NOISE_DELTA ? 10 + delta[i]! * 2 : 0.25;
    anySeam = true;
  }
  if (anySeam) {
    const seamPlane = peakPlane(seamWeights, width, height), seamExclude: PixelRect[] = [];
    for (let pass = 0; pass < 2; pass += 1) {
      const hit = findPeakWeightedBox(seamPlane, 320, seamExclude);
      if (!hit) break;
      candidates.push({
        layerId: layerForRoi(hit.roi),
        roi: hit.roi,
        reason: 'seam-ring',
        tier: 2,
        score: hit.score,
      });
      seamExclude.push(hit.roi);
    }
  }

  // 6. Protected-detail and interior-transition regions: prioritize internal changed<->unchanged boundaries
  //    (locks, handles, vents, labels, and unedited interior pockets inside an edit's bounding box) so large
  //    outer silhouette edges never crowd out interior hardware rims and perforations.
  const subjectRim = generalImageSubjectRim(before.data, width, height, null);
  let editMinX = width;
  let editMinY = height;
  let editMaxX = -1;
  let editMaxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (delta[row + x]! >= 12) {
        if (x < editMinX) editMinX = x;
        if (x > editMaxX) editMaxX = x;
        if (y < editMinY) editMinY = y;
        if (y > editMaxY) editMaxY = y;
      }
    }
  }
  const interiorMargin = 10;
  const hasInteriorBox = editMaxX - editMinX > interiorMargin * 3 && editMaxY - editMinY > interiorMargin * 3;
  const interiorWeights = new Float32Array(N);
  let anyInteriorTransition = false;
  if (hasInteriorBox) {
    const ix0 = Math.max(3, editMinX + interiorMargin);
    const iy0 = Math.max(3, editMinY + interiorMargin);
    const ix1 = Math.min(width - 4, editMaxX - interiorMargin);
    const iy1 = Math.min(height - 4, editMaxY - interiorMargin);
    for (let y = iy0; y <= iy1; y += 1) {
      const row = y * width;
      for (let x = ix0; x <= ix1; x += 1) {
        const i = row + x;
        if (delta[i]! >= 6) continue;
        // Skip uniform pure-white backdrop pixels so interior weighting locks onto hardware, locks, vents, and labels.
        const o = i * 4;
        const r = before.data[o]!;
        const g = before.data[o + 1]!;
        const b = before.data[o + 2]!;
        if (r > 240 && g > 240 && b > 240 && !subjectRim[i]) continue;
        // Check whether this unchanged interior pixel sits right beside strongly edited pixels (changed <-> unchanged rim).
        const nearEdited =
          delta[i - 3]! >= 12 || delta[i + 3]! >= 12
          || delta[i - width * 3]! >= 12 || delta[i + width * 3]! >= 12
          || delta[i - 1]! >= 12 || delta[i + 1]! >= 12
          || delta[i - width]! >= 12 || delta[i + width]! >= 12;
        if (nearEdited) {
          interiorWeights[i] = subjectRim[i] ? 24 : 10;
          anyInteriorTransition = true;
        }
      }
    }
  }
  if (anyInteriorTransition) {
    const interiorPlane = peakPlane(interiorWeights, width, height), interiorExclude: PixelRect[] = [];
    for (let pass = 0; pass < 2; pass += 1) {
      const hit = findPeakWeightedBox(interiorPlane, 288, interiorExclude);
      if (!hit) break;
      candidates.push({
        layerId: layerForRoi(hit.roi),
        roi: hit.roi,
        reason: 'protected-detail',
        tier: pass === 0 ? 3 : 2,
        score: hit.score,
      });
      interiorExclude.push(hit.roi);
    }
  }

  const detailWeights = new Float32Array(N);
  let anyDetail = false;
  for (let i = 0; i < N; i += 1) {
    if (subjectRim[i] && (combinedBand[i] || delta[i]! >= RANK_MIN_NOISE_DELTA)) {
      detailWeights[i] = 1 + delta[i]! * 0.5;
      anyDetail = true;
    }
  }
  if (anyDetail) {
    const hit = findPeakWeightedBox(peakPlane(detailWeights, width, height), 320);
    if (hit) {
      candidates.push({
        layerId: layerForRoi(hit.roi),
        roi: hit.roi,
        reason: 'protected-detail',
        tier: 1,
        score: hit.score,
      });
    }
  }

  // Tiered deterministic priority sort: critical anomalies (spill/skipped) -> faint ghosts -> peak/seam -> detail.
  candidates.sort((a, b) => (b.tier - a.tier) || (b.score - a.score) || (a.roi.y - b.roi.y) || (a.roi.x - b.roi.x));

  const includeControl = (options.includeControl ?? true) && limit >= 2;
  const anomalySlots = includeControl ? limit - 1 : limit;
  const chosen: RankedCropCandidate[] = [];

  const canAdd = (cand: RankedCropCandidate) =>
    !chosen.some(existing => {
      const { iou, bContained } = rectOverlapMetrics(existing.roi, cand.roi);
      return iou >= 0.55 || bContained >= 0.8;
    });

  // Hotspot tier: externally measured defect boxes first, leaving one anomaly slot for the ranker's own best crop.
  const hotspots = hotspotCandidates(options.hotspots, width, height, layerForRoi);
  const hotspotSlots = candidates.length > 0 ? Math.max(1, anomalySlots - 1) : anomalySlots;
  for (const cand of hotspots) {
    if (chosen.length >= Math.min(anomalySlots, hotspotSlots)) break;
    if (canAdd(cand)) chosen.push(cand);
  }

  // First pass: guarantee representation of distinct high-severity reasons (spill/unchanged/peak/seam) before duplicates.
  const seenReasons = new Set<CropPair['reason']>();
  for (const cand of candidates) {
    if (chosen.length >= anomalySlots) break;
    if (seenReasons.has(cand.reason) || !canAdd(cand)) continue;
    chosen.push(cand);
    seenReasons.add(cand.reason);
  }
  // Second pass: fill remaining anomaly slots by highest tier and score.
  for (const cand of candidates) {
    if (chosen.length >= anomalySlots) break;
    if (!canAdd(cand)) continue;
    chosen.push(cand);
  }

  // Control crop (D5): attach one unchanged outside-matte pair when we have at least one anomaly/edit crop.
  if (includeControl && chosen.length > 0 && chosen.length < limit) {
    const controlRoi = findControlCrop(
      before.data,
      delta,
      insideAnyMatte,
      width,
      height,
      chosen.map(entry => entry.roi),
    );
    if (controlRoi) {
      chosen.push({
        layerId: RANK_GLOBAL_LAYER_ID,
        roi: controlRoi,
        reason: 'control',
        tier: 0,
        score: 1,
      });
    } else {
      // No unedited region exists outside the edit; use the last slot for the next best anomaly crop.
      for (const cand of candidates) {
        if (chosen.length >= limit) break;
        if (!canAdd(cand)) continue;
        chosen.push(cand);
      }
    }
  }

  const pairs: ReviewCropPair[] = chosen.map((entry, index) => Object.freeze({
    id: `crop-${index + 1}`,
    layerId: entry.layerId,
    roi: entry.roi,
    normRect: pixelRectToNormRect(entry.roi, width, height),
    reason: entry.reason,
    score: Math.round(entry.score * 100) / 100,
    before: extractRgbCrop(before, entry.roi),
    after: extractRgbCrop(after, entry.roi),
    ...(entry.hotspot ? { hotspot: true as const, hotspotBox: entry.hotspotBox! } : {}),
  }));
  if (options.amplifiedDifference) {
    const top = pairs.findIndex(pair => pair.reason !== 'control');
    if (top >= 0) {
      const pair = pairs[top]!;
      const roi = differenceWindow(before, after, pair.roi, pair.hotspotBox);
      const cut = roi === pair.roi ? pair : {
        ...pair, roi, uncutRoi: pair.roi, normRect: pixelRectToNormRect(roi, width, height), before: extractRgbCrop(before, roi), after: extractRgbCrop(after, roi),
      };
      pairs[top] = Object.freeze({ ...cut, id: `${pair.id}-diff`, difference: renderAmplifiedDifference(cut.before, cut.after) });
    }
  }
  // Hotspots without a slot (or wider than the difference window) are named on the first crop, never dropped silently.
  const unshown = unshownHotspots(before, after, hotspots.map(cand => ({ box: cand.hotspotBox!, roi: cand.roi })), pairs, []);
  if (unshown.length > 0 && pairs.length > 0) pairs[0] = Object.freeze({ ...pairs[0]!, unshownHotspots: Object.freeze(unshown) });
  return Object.freeze(pairs);
}

/**
 * `roi` itself when it is at most `GENERAL_IMAGE_REVIEW_DIFFERENCE_MAX_WIDTH` wide; otherwise a window of that width
 * and `roi`'s height centred on its densest changed pixels (`capCoverageBox`), or centred when nothing changed. With a
 * `hotspot` box the window is then shifted the least distance that holds the whole box, or its centre when the box is
 * wider than the window: density alone would show the edit and cut away the defect the caller measured.
 * The change count reads only `roi` (a summed-area table of the crop, not the frame).
 */
export function differenceWindow(before: Raster, after: Raster, roi: PixelRect, hotspot?: PixelRect): PixelRect {
  const maxWidth = GENERAL_IMAGE_REVIEW_DIFFERENCE_MAX_WIDTH;
  if (roi.width <= maxWidth) return roi;
  const integral = new Int32Array((roi.width + 1) * (roi.height + 1));
  const stride = roi.width + 1;
  for (let row = 0; row < roi.height; row++) {
    let rowSum = 0;
    for (let column = 0, o = ((roi.y + row) * after.width + roi.x) * 4; column < roi.width; column++, o += 4) {
      if (before.data[o] !== after.data[o] || before.data[o + 1] !== after.data[o + 1]
        || before.data[o + 2] !== after.data[o + 2] || before.data[o + 3] !== after.data[o + 3]) rowSum++;
      integral[(row + 1) * stride + column + 1] = integral[row * stride + column + 1]! + rowSum;
    }
  }
  let x: number;
  if (integral[roi.height * stride + roi.width] === 0) x = roi.x + Math.floor((roi.width - maxWidth) / 2);
  else {
    // Keep the full window width and the crop's height for context, centred on the densest window's changed support.
    const dense = capCoverageBox({ x: 0, y: 0, width: roi.width, height: roi.height }, integral, roi.width, maxWidth, roi.height);
    x = Math.max(roi.x, Math.min(roi.x + roi.width - maxWidth, Math.round(roi.x + dense.x + dense.width / 2 - maxWidth / 2)));
  }
  if (hotspot) {
    const [low, high] = hotspot.width <= maxWidth
      ? [hotspot.x + hotspot.width - maxWidth, hotspot.x]
      : [Math.floor(hotspot.x + hotspot.width / 2) - maxWidth + 1, Math.floor(hotspot.x + hotspot.width / 2)];
    x = Math.max(roi.x, Math.min(roi.x + roi.width - maxWidth, Math.max(low, Math.min(high, x))));
  }
  return { x, y: roi.y, width: maxWidth, height: roi.height };
}

/** Unified §3 `rankCrops(before, after, mattes, k)` implementation. */
export const rankCrops: RankCropsFn = (before, after, mattes, k) =>
  rankCropsWithOptions(before, after, mattes, k);

// ── 5. Collateral facts and coverage feedback ────────────────────────────
export function generalImageCollateralFacts(summary: string): Readonly<{ strong: string; evidence: string }> {
  return { strong: generalImageCollateralSentence(summary, 'strong'), evidence: generalImageCollateralSentence(summary, 'evidence') };
}
export const extractCollateralBoxes = (summary: string): GeneralImageInspectionRect[] => parseGeneralImageCollateralBoxes(summary, 'strong');

export type GeneralImageSubjectRegion = Readonly<{ id: string; width: number; height: number; alpha8Base64: string }>;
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
export function generalImageCriticCoverageFeedback(coverage: GeneralImageCriticCoverage, summary: string): string {
  const facts = generalImageCollateralFacts(summary);
  const listed = coverage.tiles.filter(tile => !coverage.atlasPairs.some(pair => contains(pair, tile.rect)));
  const lines = [facts.strong, facts.evidence].filter(Boolean);
  if (coverage.atlasPairs.length) lines.push(`Change atlas (${countNoun(coverage.tiles.length, 'changed region')} outside the other attached views): the attached native source|candidate pairs at ${coverage.atlasPairs.map(formatGeneralImageCoverageBox).join('; ')} show the strongest; give one finding per atlas pair (intended change, nonissue or defect).`);
  if (listed.length) lines.push(`Changed regions not attached (inspect where needed): ${listed.slice(0, LISTED_TILES).map(tile => formatGeneralImageCoverageBox(tile.rect)).join('; ')}${listed.length > LISTED_TILES ? `; and ${listed.length - LISTED_TILES} more` : ''}.`);
  if (coverage.sweepPairs.length) lines.push(`Subject-rim sweep: native pairs at ${coverage.sweepPairs.map(formatGeneralImageCoverageBox).join('; ')} show subject edges no other view covers; check them for halos, pale fringes and matte remnants.`);
  return lines.join('\n');
}
