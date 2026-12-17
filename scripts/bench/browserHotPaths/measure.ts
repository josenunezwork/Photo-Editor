// Hand-run: npx vite-node scripts/bench/browserHotPaths/measure.ts [--label run] [--only id,id] [--budget-ms 30000] [--fast]
// Every plain-JS CPU path a person waits on in the browser editor, timed in Node on synthetic images only: each
// `WHOLE_LAYER_FILTERS` entry through `applyWholeLayerFilter` (so a capped filter pays its own workingEdge bound and
// resample, as in the worker) at 1 / 4 / 12 MP plus `process` alone at its cap, the export encoders, the selection
// ops (magic wand, select by colour, Select > Modify), the heal/spot-heal dab kernels, the project review-measure and
// photo-measurement kernels, and the composite histogram. Median of 3 (one run when a size is slow); a size whose
// first run exceeds --budget-ms ends that path (larger sizes are recorded as over budget, not run).
// Each row says where it runs, whether Node took a WASM path (filters.wasm call count), and an ESTIMATED WASM-SIMD
// ratio from its inner-loop shape (not measured; no prototype here). GPU paths are listed, not timed.
// Inputs: `productImage` from the jpegEncode bench plus seeded noise and alpha holes. No file is read.
// Writes numbers only under .tmp/bench/browserHotPaths/.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

import { productImage } from '../jpegEncode/measure';
import type { CarveImage } from '@/lib/bilinearResample';
import { histogramFromPixels } from '@/engine/histogram';
import { encodeBmp } from '@/lib/export/bmp';
import { encodePdf } from '@/lib/export/pdf';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { resizeExportPixels } from '@/lib/export/resize';
import { encodeTiff } from '@/lib/export/tiff';
import { encodeWebpLossless } from '@/lib/export/webpLossless';
import { measurePhoto } from '@/lib/library/photoMeasurements';
import { plainBackgroundCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { matchColor } from '@/lib/matchColor';
import { filtersWasmCallCount } from '@/lib/pixelOps/filtersWasm';
import { featherSelectionFast } from '@/lib/selection/featherSelectionFast';
import { refinementMask } from '@/lib/selection/refinementMask';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { computeWandSelection } from '@/tools/select/fuzzy';
import { healRegion } from '@/tools/paint/heal';
import { findSpotHealSource } from '@/tools/paint/spotHeal';
import { WHOLE_LAYER_FILTERS, type WholeLayerFilterSpec } from '@/ui/canvas/pixelOps/wholeLayerFilterRegistry';
import { resolveWholeLayerFilterParams } from '@/ui/canvas/pixelOps/wholeLayerFilterResolvedParams';
import { applyWholeLayerFilter } from '@/ui/canvas/pixelOps/wholeLayerFilterRun';
import { measureResult } from '@/ui/projects/project-methods-lazy/projectMethodResultDifference';
import jpegEncode from 'jpeg-js/lib/encoder.js';

/** Inner-loop shape, which sets the estimated WASM-SIMD ratio. */
export type LoopShape = 'float-simd' | 'int-simd' | 'branchy' | 'memory-bound' | 'serial-dependency' | 'already-wasm';

export interface PathMeta {
  /** Where a person waits on it in the browser. */
  readonly runsOn: string;
  readonly shape: LoopShape;
  /** Estimated WASM-SIMD / JS speed-up from the loop shape (1 = no gain). An estimate, not a measurement. */
  readonly estRatio: number;
  readonly note: string;
  /** Set to skip the path; the reason is printed and written. */
  readonly skip?: string;
}

const W = 'wholeLayerFilter.worker';
/**
 * One row per registry key. Typed against the registry so a new filter without a row fails typecheck, and
 * `measure.test.ts` fails if a key is neither measured nor skipped with a reason.
 */
export const REGISTRY_META: Record<keyof typeof WHOLE_LAYER_FILTERS, PathMeta> = {
  adaptiveEqualize: { runsOn: W, shape: 'memory-bound', estRatio: 1.6, note: 'CLAHE: per-tile histograms, then a bilinear blend of 4 tile LUTs per pixel (gathers)' },
  dehazeImage: { runsOn: W, shape: 'float-simd', estRatio: 2.5, note: 'dark-channel min filter + guided-filter box sums over float planes' },
  surfaceBlur: { runsOn: W, shape: 'float-simd', estRatio: 3, note: 'bilateral 9x9 window, exp range weight per sample (LUT-able)' },
  pixelSortImage: { runsOn: W, shape: 'branchy', estRatio: 1.3, note: 'threshold spans then comparison sorts per span' },
  quantizeColors: { runsOn: W, shape: 'int-simd', estRatio: 2, note: 'median-cut box splits, then nearest-palette search per pixel' },
  ditherImage: { runsOn: W, shape: 'serial-dependency', estRatio: 1.5, note: 'Floyd-Steinberg error diffusion: each pixel depends on the previous; palette search per pixel' },
  superpixelMosaic: { runsOn: W, shape: 'float-simd', estRatio: 2.5, note: 'SLIC: Lab distance over a 2Sx2S window per centre, per iteration' },
  lowPolyImage: { runsOn: W, shape: 'branchy', estRatio: 1.3, note: 'Delaunay triangulation + per-triangle raster fill' },
  inkSketch: { runsOn: W, shape: 'float-simd', estRatio: 3, note: 'XDoG: two separable Gaussians on float luma + tanh threshold' },
  denoiseImage: { runsOn: W, shape: 'float-simd', estRatio: 3.5, note: 'non-local means: 120 displacements x 3 full-image float passes' },
  retinexImage: { runsOn: `${W} (filters.wasm preloaded)`, shape: 'already-wasm', estRatio: 1, note: 'multi-scale retinex already runs filters.wasm (w-retinexpreload)' },
  anisotropicSmooth: { runsOn: W, shape: 'float-simd', estRatio: 3, note: 'Perona-Malik: 4-neighbour float stencil with an exp conductance, 15 iterations' },
  stippleImage: { runsOn: W, shape: 'branchy', estRatio: 1.5, note: 'weighted Voronoi (Lloyd) relaxation at a fixed 360 px working edge' },
  oilPaintImage: { runsOn: W, shape: 'float-simd', estRatio: 2.5, note: 'anisotropic Kuwahara: rotated ellipse, 8 sector sums per sample' },
  halftoneImage: { runsOn: W, shape: 'float-simd', estRatio: 2.5, note: 'four rotated dot screens: per-pixel rotation and coverage' },
  cannyEdges: { runsOn: W, shape: 'branchy', estRatio: 2, note: 'Gaussian + Sobel (SIMD-friendly) then NMS and hysteresis (branchy, stack flood)' },
  generateNormalMap: { runsOn: W, shape: 'memory-bound', estRatio: 1.8, note: 'Sobel on luma + normalise; one pass' },
  tvDenoise: { runsOn: W, shape: 'float-simd', estRatio: 3.5, note: 'Chambolle TV: float dual-field updates with a sqrt per unit, 40 iterations' },
  crosshatchImage: { runsOn: W, shape: 'float-simd', estRatio: 2, note: 'per-pixel line-pattern evaluation on luma bands' },
  medianDenoise: { runsOn: `${W} (filters.wasm at radius 1)`, shape: 'already-wasm', estRatio: 1, note: 'radius 1 (default) runs filters.wasm; wider radii stay JS (measured < 2x)' },
  pixelArtImage: { runsOn: W, shape: 'memory-bound', estRatio: 1.5, note: 'box downsample + palette quantise + nearest upsample' },
  equalizeImage: { runsOn: W, shape: 'memory-bound', estRatio: 1.2, note: 'one histogram pass + one LUT pass' },
};

/** GPU (or browser-native) paths a person waits on: listed so the table is complete, never timed here. */
export const NOT_TIMED: readonly { id: string; reason: string }[] = [
  { id: 'adjustments (levels, curves, hue/sat, ...)', reason: 'GPU: adjustment layers apply in the compositor shaders' },
  { id: 'brush / clone stamp painting', reason: 'GPU: dabs composite on the GPU; only heal dabs solve on the CPU (timed below)' },
  { id: 'layer compositing, blend modes, filters with shaders', reason: 'GPU compositor' },
  { id: 'project thumbnail (projectThumbnail.worker)', reason: 'browser-native: createImageBitmap resize + OffscreenCanvas.convertToBlob(webp)' },
  { id: 'photo decode (decode.worker)', reason: 'browser-native createImageBitmap / existing decoders; out of scope' },
  { id: 'JPEG q<0.9 / WebP lossy / AVIF export', reason: 'browser-native canvas encoders (w-webwasm measured JPEG/PNG/WebP)' },
  { id: 'segmentation / subject cutout workers', reason: 'already WASM/ONNX/LiteRT runtimes' },
];

export type SizeKind = 'mp' | 'dab' | 'fixed';
export interface BenchSize { readonly label: string; readonly width: number; readonly height: number }

export interface HotPath extends PathMeta {
  readonly id: string;
  readonly group: 'filter' | 'export' | 'selection' | 'heal' | 'measure';
  readonly sizes: SizeKind;
  /** Builds the input outside the timed region; returns the timed call. */
  readonly prepare: (size: BenchSize) => () => unknown;
  /** For capped registry filters: the cap, timed once with `process` alone at a 3:2 frame of that edge. */
  readonly workingEdge?: number;
}

const MP_SIZES: readonly BenchSize[] = [
  { label: '1MP', width: 1224, height: 816 },
  { label: '4MP', width: 2448, height: 1632 },
  { label: '12MP', width: 4242, height: 2828 },
];
const DAB_SIZES: readonly BenchSize[] = [
  { label: 'dab97', width: 97, height: 97 },
  { label: 'dab225', width: 225, height: 225 },
  { label: 'dab511', width: 511, height: 511 },
];
const FIXED_SIZES: readonly BenchSize[] = [{ label: 'fixed768', width: 768, height: 512 }];
const FAST_SIZE: BenchSize = { label: 'fast', width: 48, height: 32 };
const FAST_DAB: BenchSize = { label: 'fast', width: 33, height: 33 };

// ── synthetic inputs ───────────────────────────────────────────────────────────

const imageCache = new Map<string, Uint8ClampedArray>();
/** productImage + seeded +/-10 noise + three alpha holes (one hard, two soft-edged). Cached per size and seed. */
export function syntheticRgba(width: number, height: number, seed = 7): Uint8ClampedArray {
  const key = `${width}x${height}:${seed}`;
  const hit = imageCache.get(key);
  if (hit) return hit;
  const base = productImage(width, height, seed);
  const data = new Uint8ClampedArray(base.buffer, base.byteOffset, base.byteLength);
  let s = (seed * 2654435761) >>> 0;
  const rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < data.length; i += 4) {
    const n = (rand() - 0.5) * 20;
    data[i] = data[i]! + n; data[i + 1] = data[i + 1]! + n; data[i + 2] = data[i + 2]! + n;
  }
  const holes = [0, 1, 2].map(() => ({ x: width * (0.1 + 0.8 * rand()), y: height * (0.1 + 0.8 * rand()), r: Math.max(2, Math.min(width, height) * (0.03 + 0.05 * rand())) }));
  holes.forEach((hole, index) => {
    const soft = index > 0 ? hole.r * 0.5 : 0;
    const x0 = Math.max(0, Math.floor(hole.x - hole.r - soft)), x1 = Math.min(width - 1, Math.ceil(hole.x + hole.r + soft));
    const y0 = Math.max(0, Math.floor(hole.y - hole.r - soft)), y1 = Math.min(height - 1, Math.ceil(hole.y + hole.r + soft));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - hole.x, y - hole.y);
      const a = d <= hole.r ? 0 : soft > 0 && d < hole.r + soft ? (d - hole.r) / soft : 1;
      const o = (y * width + x) * 4 + 3;
      data[o] = Math.min(data[o]!, Math.round(255 * a));
    }
  });
  imageCache.set(key, data);
  return data;
}

const carve = (size: BenchSize, seed = 7): CarveImage => ({ width: size.width, height: size.height, data: syntheticRgba(size.width, size.height, seed).slice() });
const bytes = (size: BenchSize, seed = 7) => ({ width: size.width, height: size.height, data: new Uint8Array(syntheticRgba(size.width, size.height, seed)) });

/** The object region of the synthetic frame as a selection (non-white, visible pixels). */
function objectSelection(size: BenchSize): Selection {
  const rgba = syntheticRgba(size.width, size.height);
  const mask = new Float32Array(size.width * size.height);
  for (let i = 0; i < mask.length; i++) mask[i] = rgba[i * 4 + 3]! > 0 && rgba[i * 4]! + rgba[i * 4 + 1]! + rgba[i * 4 + 2]! < 690 ? 1 : 0;
  return createSelectionFromNormalizedMask(size.width, size.height, mask);
}

// ── the path list ──────────────────────────────────────────────────────────────

/** Registry ids whose `process` the bench reached; the test reads it. */
export const reachedRegistryIds = new Set<string>();

function registryPaths(): HotPath[] {
  const specs: Record<string, WholeLayerFilterSpec> = WHOLE_LAYER_FILTERS;
  return (Object.keys(WHOLE_LAYER_FILTERS) as (keyof typeof WHOLE_LAYER_FILTERS)[]).map((id) => {
    const spec = specs[id]!;
    const counted: WholeLayerFilterSpec = {
      workingEdge: spec.workingEdge,
      process: (img, params) => { reachedRegistryIds.add(id); return spec.process(img, params); },
    };
    const params = resolveWholeLayerFilterParams(id, {});
    return {
      ...REGISTRY_META[id], id, group: 'filter', sizes: 'mp', workingEdge: spec.workingEdge,
      prepare: (size) => { const img = carve(size); return () => applyWholeLayerFilter(counted, { ...img, data: img.data.slice() }, params); },
    } satisfies HotPath;
  });
}

const ENC = 'export encoder worker (encoderWorker)';
const otherPaths: readonly HotPath[] = [
  { id: 'matchColor', group: 'filter', sizes: 'mp', runsOn: W, shape: 'float-simd', estRatio: 2.5, note: 'Lab statistics of target and reference, then a per-pixel Lab transfer',
    prepare: (size) => { const t = carve(size, 7), r = carve(MP_SIZES[0]!.width > size.width ? size : MP_SIZES[0]!, 11); return () => matchColor(t, r); } },
  { id: 'export.tiff', group: 'export', sizes: 'mp', runsOn: ENC, shape: 'memory-bound', estRatio: 1.5, note: 'TIFF writer: byte shuffles + deflate (fflate, JS)', prepare: (size) => { const p = bytes(size); return () => encodeTiff(p); } },
  { id: 'export.bmp', group: 'export', sizes: 'mp', runsOn: ENC, shape: 'memory-bound', estRatio: 1.1, note: 'BMP writer: BGR row copy, no compression', prepare: (size) => { const p = bytes(size); return () => encodeBmp(p); } },
  { id: 'export.pdf-rgba', group: 'export', sizes: 'mp', runsOn: ENC, shape: 'memory-bound', estRatio: 1.5, note: 'PDF with an RGB+SMask image stream (deflate)', prepare: (size) => { const p = bytes(size); return () => encodePdf({ kind: 'rgba', pixels: p }); } },
  { id: 'export.png-fast', group: 'export', sizes: 'mp', runsOn: ENC, shape: 'memory-bound', estRatio: 1.5, note: 'PNG writer (reference: w-webwasm measured it)', prepare: (size) => { const p = bytes(size); return () => encodeRgba8PngFastBytes(p); } },
  { id: 'export.jpeg-js-q95', group: 'export', sizes: 'mp', runsOn: ENC, shape: 'int-simd', estRatio: 3, note: 'jpeg-js at q>=0.90 (reference: native/jpeg-wasm exists for the CLI)', prepare: (size) => { const p = bytes(size); return () => jpegEncode(p, 95); } },
  { id: 'export.webp-lossless', group: 'export', sizes: 'mp', runsOn: ENC, shape: 'branchy', estRatio: 2, note: 'VP8L writer at quality 1 with alpha (reference: w-webwasm measured it)', prepare: (size) => { const p = bytes(size); return () => encodeWebpLossless(p); } },
  { id: 'export.resize-2000', group: 'export', sizes: 'mp', runsOn: `${ENC} (filters.wasm)`, shape: 'already-wasm', estRatio: 1, note: 'linear-light resize to a 2000 px edge; filters.wasm when loaded', prepare: (size) => { const p = bytes(size); const s = 2000 / Math.max(size.width, size.height); return () => resizeExportPixels(p, Math.max(1, Math.round(size.width * s)), Math.max(1, Math.round(size.height * s))); } },
  { id: 'select.wand-contiguous', group: 'selection', sizes: 'mp', runsOn: 'wandSelect.worker', shape: 'branchy', estRatio: 1.5, note: 'fuzzy flood fill with antialiased threshold; queue-driven',
    prepare: (size) => { const p = bytes(size); return () => computeWandSelection(p, 1, 1, { threshold: 15, criterion: 'composite', antialias: true, diagonal: false, contiguous: true }); } },
  { id: 'select.by-color', group: 'selection', sizes: 'mp', runsOn: 'wandSelect.worker', shape: 'int-simd', estRatio: 2.5, note: 'global colour distance per pixel',
    prepare: (size) => { const p = bytes(size); return () => computeWandSelection(p, 1, 1, { threshold: 15, criterion: 'composite', antialias: true, diagonal: false, contiguous: false }); } },
  ...(['grow', 'shrink', 'feather', 'border', 'smooth'] as const).map((kind): HotPath => ({
    id: `select.modify-${kind}-r8`, group: 'selection', sizes: 'mp', runsOn: 'selection refinement.worker', shape: kind === 'feather' ? 'float-simd' : 'int-simd', estRatio: kind === 'feather' ? 3 : 2,
    note: kind === 'feather' ? 'exact Gaussian feather on the float mask' : 'van Herk min/max morphology on the float mask',
    prepare: (size) => { const sel = objectSelection(size); return () => refinementMask(sel, kind, 8); },
  })),
  { id: 'select.feather-fast-r20', group: 'selection', sizes: 'mp', runsOn: 'main thread (editorStore Select > Feather)', shape: 'float-simd', estRatio: 2.5, note: 'three running-sum boxes over the padded bounds',
    prepare: (size) => { const sel = objectSelection(size); return () => featherSelectionFast(sel, 20, true); } },
  { id: 'heal.spot-dab', group: 'heal', sizes: 'dab', runsOn: 'main thread (useCanvasInteraction spot heal)', shape: 'float-simd', estRatio: 2.5, note: 'linear-light membrane solve, multigrid red-black sweeps',
    prepare: (size) => healInputs(size, (s, d, m) => healRegion(s, d, m, size.width, size.height, { linearLight: true, multigrid: true })) },
  { id: 'heal.brush-dab', group: 'heal', sizes: 'dab', runsOn: 'main thread (strokeSamples heal brush)', shape: 'float-simd', estRatio: 2.5, note: 'sRGB membrane solve at a 320 px cap',
    prepare: (size) => healInputs(size, (s, d, m) => healRegion(s, d, m, size.width, size.height, { cap: 320 })) },
  { id: 'heal.spot-source-search', group: 'heal', sizes: 'dab', runsOn: 'main thread (useCanvasInteraction spot heal)', shape: 'float-simd', estRatio: 3, note: 'up to 128 candidate ring comparisons (SSD over a ring)',
    prepare: (size) => {
      const side = Math.max(64, size.width * 3);
      const img = { width: side, height: side, data: syntheticRgba(side, side, 5).map((v, i) => (i & 3) === 3 ? 255 : v) };
      const radius = Math.max(2, Math.floor(size.width / 8));
      return () => findSpotHealSource(img, { x: side / 2, y: side / 2 }, { radius, maxSearchRadius: Math.min(192, radius * 6) });
    } },
  { id: 'measure.review-result', group: 'measure', sizes: 'mp', runsOn: 'projectMethodResultMeasure.worker', shape: 'branchy', estRatio: 1.5, note: 'scale to ~512 px, then catalogue-row measure (backdrop, subject box)',
    prepare: (size) => { const rgba = new Uint8Array(syntheticRgba(size.width, size.height)); return () => measureResult('row', { width: size.width, height: size.height, rgba }); } },
  { id: 'measure.photo', group: 'measure', sizes: 'fixed', runsOn: 'photoMeasurementWorker (after a native 768 px decode)', shape: 'branchy', estRatio: 1.5, note: 'plainBackgroundCutout at 1/3 scale + measurePhoto at 768 px',
    prepare: (size) => {
      const p = bytes(size); const small = { width: Math.round(size.width / 3), height: Math.round(size.height / 3) };
      const sp = { ...small, data: new Uint8Array(syntheticRgba(small.width, small.height)) };
      return () => { plainBackgroundCutout(sp); return measurePhoto(p); };
    } },
  { id: 'histogram.composite', group: 'measure', sizes: 'mp', runsOn: 'main thread (levels/curves panel; samples a 192 px composite)', shape: 'memory-bound', estRatio: 1.3, note: 'one pass, 4 bin increments per pixel; the panel samples 192 px, so 1 MP is already an upper bound',
    prepare: (size) => { const p = new Uint8Array(syntheticRgba(size.width, size.height)); return () => histogramFromPixels(p, 256); } },
];

function healInputs(size: BenchSize, solve: (s: Uint8ClampedArray, d: Uint8ClampedArray, m: Uint8Array) => unknown): () => unknown {
  const s = syntheticRgba(size.width, size.height, 3), d = syntheticRgba(size.width, size.height, 9);
  const mask = new Uint8Array(size.width * size.height);
  const c = (size.width - 1) / 2, r = size.width * 0.38;
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) mask[y * size.width + x] = Math.hypot(x - c, y - c) < r ? 1 : 0;
  return () => solve(s, d, mask);
}

export function allPaths(): HotPath[] {
  return [...registryPaths(), ...otherPaths];
}

// ── timing ─────────────────────────────────────────────────────────────────────

export interface SizeResult { readonly size: string; readonly ms: number | null; readonly runs: number; readonly overBudget?: boolean; readonly wasmCalls: number }
export interface PathResult extends PathMeta {
  readonly id: string;
  readonly group: HotPath['group'];
  readonly workingEdge: number | null;
  readonly atCapMs: number | null;
  readonly results: readonly SizeResult[];
  readonly tookWasm: boolean;
  readonly error?: string;
}
export interface BenchOptions {
  readonly fast?: boolean;
  readonly only?: readonly string[];
  readonly budgetMs?: number;
  readonly log?: (line: string) => void;
}
export interface BenchResult {
  readonly fast: boolean;
  readonly rows: readonly PathResult[];
  readonly skipped: readonly { id: string; reason: string }[];
  readonly notTimed: typeof NOT_TIMED;
}

const median = (v: readonly number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!;

async function timeOnce(run: () => unknown): Promise<number> {
  const t = performance.now();
  const value = run();
  if (value instanceof Promise) await value;
  return performance.now() - t;
}

/** Median of 3 after the first run; one run only when the first exceeds a third of the budget. */
async function timeSize(path: HotPath, size: BenchSize, budgetMs: number, runsWanted: number): Promise<SizeResult> {
  const run = path.prepare(size);
  const before = filtersWasmCallCount();
  const first = await timeOnce(run);
  const samples = [first];
  if (first <= budgetMs / 3) while (samples.length < runsWanted) samples.push(await timeOnce(run));
  return { size: size.label, ms: Math.round(median(samples) * 10) / 10, runs: samples.length, wasmCalls: filtersWasmCallCount() - before, ...(first > budgetMs ? { overBudget: true } : {}) };
}

function sizesFor(path: HotPath, fast: boolean): readonly BenchSize[] {
  if (fast) return [path.sizes === 'dab' ? FAST_DAB : FAST_SIZE];
  return path.sizes === 'mp' ? MP_SIZES : path.sizes === 'dab' ? DAB_SIZES : FIXED_SIZES;
}

export async function runHotPathBench(options: BenchOptions = {}): Promise<BenchResult> {
  const fast = options.fast === true, budgetMs = options.budgetMs ?? 30_000, log = options.log ?? (() => {});
  const runsWanted = fast ? 1 : 3;
  const rows: PathResult[] = [];
  const skipped: { id: string; reason: string }[] = [];
  for (const path of allPaths()) {
    if (options.only && !options.only.includes(path.id)) continue;
    if (path.skip) { skipped.push({ id: path.id, reason: path.skip }); continue; }
    const { prepare: _prepare, sizes: _sizes, workingEdge, ...meta } = path;
    const results: SizeResult[] = [];
    let atCapMs = null as number | null;
    let error: string | undefined;
    try {
      let stop = false;
      for (const size of sizesFor(path, fast)) {
        if (stop) { results.push({ size: size.label, ms: null, runs: 0, overBudget: true, wasmCalls: 0 }); continue; }
        const result = await timeSize(path, size, budgetMs, runsWanted);
        results.push(result);
        if (result.overBudget) stop = true;
      }
      if (!fast && workingEdge !== undefined) {
        const spec = (WHOLE_LAYER_FILTERS as Record<string, WholeLayerFilterSpec>)[path.id]!;
        const capSize = { label: 'cap', width: workingEdge, height: Math.round(workingEdge * 2 / 3) };
        const capPath: HotPath = { ...path, prepare: (size) => { const img = carve(size); const params = resolveWholeLayerFilterParams(path.id, {}); return () => spec.process({ ...img, data: img.data.slice() }, params); } };
        atCapMs = (await timeSize(capPath, capSize, budgetMs, runsWanted)).ms;
      }
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    }
    const row: PathResult = { ...meta, id: path.id, group: path.group, workingEdge: workingEdge ?? null, atCapMs, results, tookWasm: results.some(r => r.wasmCalls > 0), ...(error ? { error } : {}) };
    rows.push(row);
    log(`${path.id} ${results.map(r => `${r.size}=${r.ms ?? (r.overBudget ? 'over-budget' : '-')}`).join(' ')}${atCapMs !== null ? ` cap=${atCapMs}` : ''}${error ? ` ERROR ${error}` : ''}`);
  }
  return { fast, rows, skipped, notTimed: NOT_TIMED };
}

/** The 4 MP time a row is ranked by (dab and fixed rows rank by their largest measured size). */
export function rankMs(row: PathResult): number {
  const at4 = row.results.find(r => r.size === '4MP');
  if (at4) return at4.ms ?? Number.POSITIVE_INFINITY;
  const measured = row.results.filter(r => r.ms !== null);
  return measured.length ? measured[measured.length - 1]!.ms! : 0;
}

export function rankedTable(result: BenchResult): string {
  const rows = [...result.rows].sort((a, b) => rankMs(b) - rankMs(a));
  const cell = (row: PathResult, label: string) => { const r = row.results.find(x => x.size === label); return r ? (r.ms === null ? 'over' : String(r.ms)) : ''; };
  const lines = ['| # | path | 1 MP ms | 4 MP ms | 12 MP ms | other | cap ms | runs on | WASM now | shape | est. WASM x |', '|---|---|---|---|---|---|---|---|---|---|---|'];
  rows.forEach((row, i) => {
    const other = row.results.filter(r => !['1MP', '4MP', '12MP'].includes(r.size)).map(r => `${r.size}: ${r.ms ?? 'over'}`).join(', ');
    lines.push(`| ${i + 1} | ${row.id} | ${cell(row, '1MP')} | ${cell(row, '4MP')} | ${cell(row, '12MP')} | ${other} | ${row.atCapMs ?? ''}${row.workingEdge ? ` @${row.workingEdge}` : ''} | ${row.runsOn} | ${row.tookWasm ? 'yes' : 'no'} | ${row.shape} | ${row.estRatio} |`);
  });
  return lines.join('\n');
}

// ── CLI ────────────────────────────────────────────────────────────────────────

// vite-node does not put the script path in argv, so the guard is "not under vitest" (the test imports this module).
if (!process.env.VITEST) void main().then(code => { process.exitCode = code; });

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const flag = (name: string) => { const at = args.indexOf(`--${name}`); return at >= 0 ? args[at + 1] : undefined; };
  const label = flag('label') ?? 'run';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(label) || label.includes('..') || /holdout|heldout/iu.test(label)) {
    console.error(`measure.ts: invalid label "${label}"`); return 2;
  }
  const budgetMs = Number(flag('budget-ms') ?? 30_000);
  if (!(budgetMs > 0)) { console.error('measure.ts: --budget-ms must be > 0'); return 2; }
  const only = flag('only')?.split(',').filter(Boolean);
  const outDir = '.tmp/bench/browserHotPaths';
  const outFile = `${outDir}/${label}.json`;
  if (existsSync(outFile)) { console.error(`measure.ts: ${outFile} already exists`); return 2; }
  const result = await runHotPathBench({ fast: args.includes('--fast'), only, budgetMs, log: line => console.log(line) });
  const table = rankedTable(result);
  console.log(`\n${table}`);
  if (result.skipped.length) console.log('\nskipped:', JSON.stringify(result.skipped));
  console.log('\nnot timed (GPU / browser-native):'); for (const n of NOT_TIMED) console.log(`- ${n.id}: ${n.reason}`);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(outFile, `${JSON.stringify({ label, node: process.version, generatedAt: new Date().toISOString(), ...result }, null, 2)}\n`);
  writeFileSync(`${outDir}/${label}.md`, `${table}\n`);
  console.log(`\nwrote ${outFile}`);
  return result.rows.some(r => r.error) ? 1 : 0;
}
