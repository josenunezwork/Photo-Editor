import type { ReadbackPixels } from '@/engine/Compositor';
import type { AsyncRawTextureTilePairCapture } from '@/engine/gl/rawTextureTileSnapshot';
import type { NotificationAction } from '@/lib/platform/notifications';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/textureFill';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape, Selection } from '@/model/Selection';
import type { ToastTone } from '@/ui/canvas/CanvasActionsContext';
import { PIXEL_EDIT_FAILURE_COPY } from '@/ui/canvas/pixelEditFailureCopy';

import { canvasRows, selectionSourceRect, selectionValue } from './coverage';
import {
  planRegionTileHistoryFromRects,
  regionTileRects,
  regionTilesAreCheaper,
  type RegionTileDiff,
  type RegionTileHistoryPlan,
  type TileCaptureRect,
} from './regionTileHistory';
import { SOLID_ALPHA, selectionFillMargin, type SelectionFillKind } from './selectionFillWorkerProtocol';

/** Less coverage than this cannot change a byte. */
const LEAST_COVERAGE = 0.5 / 255;

export interface SelectionFillSkip {
  readonly skip: { readonly message: string; readonly tone: ToastTone; readonly action?: NotificationAction };
}

export const outsideActiveLayer = (name: string): SelectionFillSkip => ({ skip: { message: `The selection does not overlap the active layer, “${name}”.`, tone: 'info' } });

export interface PreparedSelectionFill {
  readonly kind: SelectionFillKind;
  /** Where the region sits in the layer. */
  readonly region: RectShape;
  /** The layer's pixels over `region`, kept for the blend: `pixels` goes to the worker and comes back empty. */
  readonly original: ReadbackPixels;
  readonly pixels: Uint8ClampedArray<ArrayBuffer>;
  readonly state: Uint8Array<ArrayBuffer>;
  /** Selection strength over `changed`, row by row. */
  readonly coverage: Float32Array;
  /** Layer pixels the fill may write. */
  readonly changed: RectShape;
  /** The picture under and on this layer over `region`, when the fill was made from it because the layer is clear here. */
  readonly seen?: ReadbackPixels;
  /** The layer's transparent pixels are locked: colors change, transparency does not. */
  readonly keepsAlpha?: boolean;
}

/** Reads the picture as it shows up to the layer, in document pixels. */
export type SeenPixels = (rect: RectShape) => ReadbackPixels | null;
/** Async sister of {@link SeenPixels}. */
export type SeenPixelsAsync = (rect: RectShape) => ReadbackPixels | null | Promise<ReadbackPixels | null>;

/**
 * Layer pixels for the fill: the whole layer, or a reader asked for just the region. A reader may answer with the
 * region or, when it cannot read a part, with the whole layer.
 */
export type SelectionFillSource = ReadbackPixels | ((region: RectShape) => ReadbackPixels | null);
/** Async sister of {@link SelectionFillSource}: lets the graphics card deliver the region without holding the window. */
export type SelectionFillAsyncSource = ReadbackPixels | ((region: RectShape) => ReadbackPixels | null | Promise<ReadbackPixels | null>);

const SLICE_MS = 12;
const skipInfo = (message: string): SelectionFillSkip => ({ skip: { message, tone: 'info' } });
const skipUnreadable = (): SelectionFillSkip => ({ skip: { message: pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable), tone: 'error' } });

/** MessageChannel yield avoids Chromium's 4 ms clamp on nested setTimeout(0) slices. */
function yieldPage(): Promise<void> {
  if (typeof MessageChannel === 'undefined') return new Promise((resolve) => { setTimeout(resolve, 0); });
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve(); };
    channel.port2.postMessage(null);
  });
}

function createSliceYielder(signal?: AbortSignal, isLive?: () => boolean): { check: () => Promise<boolean>; reset: () => void } {
  let sliceStart = performance.now();
  return {
    reset: () => { sliceStart = performance.now(); },
    check: async () => {
      if (signal?.aborted || isLive?.() === false) return false;
      if (performance.now() - sliceStart < SLICE_MS) return true;
      await yieldPage();
      sliceStart = performance.now();
      return !signal?.aborted && isLive?.() !== false;
    },
  };
}

function raceAbort<T>(value: T | Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (!signal) return Promise.resolve(value);
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const onAbort = () => resolve(null);
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(value).then(
      (result) => { signal.removeEventListener('abort', onAbort); resolve(signal.aborted ? null : result); },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

function validateReadSize(read: ReadbackPixels | null, region: RectShape, width: number, height: number): 'region' | 'full' | null {
  if (!read) return null;
  if (read.width === region.w && read.height === region.h && read.data.length === region.w * region.h * 4) return 'region';
  if (read.width === width && read.height === height && read.data.length === width * height * 4) return 'full';
  return null;
}

function extractRegionRow(read: ReadbackPixels, region: RectShape, width: number, out: Uint8Array, y: number): void {
  const from = ((region.y + y) * width + region.x) * 4;
  out.set(read.data.subarray(from, from + region.w * 4), y * region.w * 4);
}

/** Share of the pixels just outside the selection that are clear on the layer (or solid in the picture) before the picture is used. */
const MOSTLY = 0.75;
const RIM = 2;

function solidRimRow(
  data: Uint8Array | Uint8ClampedArray, region: RectShape, changed: RectShape, coverage: Float32Array, y: number, counts: { rim: number; solid: number },
): void {
  const v = changed.y - region.y + y;
  if (v < 0 || v >= region.h) return;
  const selected = (x: number, sy: number): boolean => x >= 0 && sy >= 0 && x < changed.w && sy < changed.h && coverage[sy * changed.w + x]! > 0;
  for (let x = -RIM; x < changed.w + RIM; x += 1) {
    const u = changed.x - region.x + x;
    if (u < 0 || u >= region.w || selected(x, y)) continue;
    if (!selected(x - RIM, y) && !selected(x + RIM, y) && !selected(x, y - RIM) && !selected(x, y + RIM)) continue;
    counts.rim += 1;
    if (data[(v * region.w + u) * 4 + 3]! >= SOLID_ALPHA) counts.solid += 1;
  }
}

function solidRimSync(data: Uint8Array | Uint8ClampedArray, region: RectShape, changed: RectShape, coverage: Float32Array): number | null {
  const counts = { rim: 0, solid: 0 };
  for (let y = -RIM; y < changed.h + RIM; y += 1) solidRimRow(data, region, changed, coverage, y, counts);
  return counts.rim === 0 ? null : counts.solid / counts.rim;
}

async function solidRimAsync(
  data: Uint8Array | Uint8ClampedArray, region: RectShape, changed: RectShape, coverage: Float32Array, check: () => Promise<boolean>,
): Promise<number | null | 'stopped'> {
  const counts = { rim: 0, solid: 0 };
  for (let y = -RIM; y < changed.h + RIM; y += 1) {
    solidRimRow(data, region, changed, coverage, y, counts);
    if (((y + RIM) & 63) === 63 && !(await check())) return 'stopped';
  }
  return counts.rim === 0 ? null : counts.solid / counts.rim;
}

function mapSeenRow(
  mapPoint: ReturnType<typeof prepareSourceToDocumentPoint>,
  point: { x: number; y: number },
  region: RectShape,
  photo: Pick<Selection, 'width' | 'height'>,
  places: Int32Array,
  y: number,
  bounds: { x0: number; y0: number; x1: number; y1: number },
): void {
  for (let x = 0, p = y * region.w * 2; x < region.w; x += 1, p += 2) {
    const mapped = mapPoint(region.x + x + 0.5, region.y + y + 0.5, point);
    const u = mapped ? Math.floor(point.x) : -1, v = mapped ? Math.floor(point.y) : -1;
    const inside = u >= 0 && v >= 0 && u < photo.width && v < photo.height;
    places[p] = inside ? u : -1;
    places[p + 1] = v;
    if (!inside) continue;
    if (u < bounds.x0) bounds.x0 = u;
    if (u > bounds.x1) bounds.x1 = u;
    if (v < bounds.y0) bounds.y0 = v;
    if (v > bounds.y1) bounds.y1 = v;
  }
}

function copySeenRow(places: Int32Array, read: ReadbackPixels, x0: number, y0: number, regionW: number, data: Uint8Array, y: number): void {
  const start = y * regionW * 2, end = start + regionW * 2;
  for (let p = start; p < end; p += 2) {
    const u = places[p]! - x0, v = places[p + 1]! - y0;
    if (u < 0 || v < 0 || u >= read.width || v >= read.height) continue;
    const from = (v * read.width + u) * 4;
    data.set(read.data.subarray(from, from + 4), p * 2);
  }
}

/**
 * The picture on the layer's own grid over `region`; clear where the layer reaches past the photo. Only places on the photo
 * are asked for: `seen` answers nothing at all when a corner lies outside, as one does on a turned or part-pixel layer.
 */
function seenOnLayer(layer: Layer, region: RectShape, photo: Pick<Selection, 'width' | 'height'>, seen: SeenPixels): ReadbackPixels | null {
  const mapPoint = prepareSourceToDocumentPoint(layer), point = { x: 0, y: 0 };
  const places = new Int32Array(region.w * region.h * 2);
  const bounds = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (let y = 0; y < region.h; y += 1) mapSeenRow(mapPoint, point, region, photo, places, y, bounds);
  if (bounds.x1 < bounds.x0) return null;
  const read = seen({ x: bounds.x0, y: bounds.y0, w: bounds.x1 - bounds.x0 + 1, h: bounds.y1 - bounds.y0 + 1 });
  if (!read) return null;
  const data = new Uint8Array(region.w * region.h * 4);
  for (let y = 0; y < region.h; y += 1) copySeenRow(places, read, bounds.x0, bounds.y0, region.w, data, y);
  return { data, width: region.w, height: region.h };
}

async function seenOnLayerAsync(
  layer: Layer,
  region: RectShape,
  photo: Pick<Selection, 'width' | 'height'>,
  seen: SeenPixelsAsync,
  check: () => Promise<boolean>,
  signal?: AbortSignal,
): Promise<ReadbackPixels | null | 'stopped'> {
  const mapPoint = prepareSourceToDocumentPoint(layer), point = { x: 0, y: 0 };
  const places = new Int32Array(region.w * region.h * 2);
  const bounds = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (let y = 0; y < region.h; y += 1) {
    mapSeenRow(mapPoint, point, region, photo, places, y, bounds);
    if ((y & 63) === 63 && !(await check())) return 'stopped';
  }
  if (bounds.x1 < bounds.x0) return null;
  if (!(await check())) return 'stopped';
  const read = await raceAbort(seen({ x: bounds.x0, y: bounds.y0, w: bounds.x1 - bounds.x0 + 1, h: bounds.y1 - bounds.y0 + 1 }), signal);
  if (signal?.aborted) return 'stopped';
  if (!read) return null;
  const data = new Uint8Array(region.w * region.h * 4);
  for (let y = 0; y < region.h; y += 1) {
    copySeenRow(places, read, bounds.x0, bounds.y0, region.w, data, y);
    if ((y & 63) === 63 && !(await check())) return 'stopped';
  }
  return { data, width: region.w, height: region.h };
}

function initSelectionFillScan(layer: Layer, selection: Selection) {
  if (!selection.bounds) return skipInfo('Make a selection first.');
  const { w: width, h: height } = layerSourceSize(layer);
  const scan = selectionSourceRect(layer, width, height, selection.bounds, 0.5);
  if (!scan || scan.w < 1 || scan.h < 1) return outsideActiveLayer(layer.name);
  return {
    width, height, scan,
    mapPoint: prepareSourceToDocumentPoint(layer),
    point: { x: 0, y: 0 },
    strength: new Float32Array(scan.w * scan.h),
    bounds: { x0: width, y0: height, x1: -1, y1: -1 },
  };
}

function scanStrengthRow(
  scan: RectShape, selection: Selection, mapPoint: ReturnType<typeof prepareSourceToDocumentPoint>,
  point: { x: number; y: number }, strength: Float32Array, y: number, bounds: { x0: number; y0: number; x1: number; y1: number },
): void {
  const row = y * scan.w, sy = scan.y + y;
  for (let x = 0; x < scan.w; x += 1) {
    if (!mapPoint(scan.x + x + 0.5, sy + 0.5, point)) continue;
    const value = selectionValue(selection, point.x, point.y);
    if (!(value > LEAST_COVERAGE)) continue;
    strength[row + x] = Math.min(1, value);
    const sx = scan.x + x;
    if (sx < bounds.x0) bounds.x0 = sx;
    if (sx > bounds.x1) bounds.x1 = sx;
    if (sy < bounds.y0) bounds.y0 = sy;
    if (sy > bounds.y1) bounds.y1 = sy;
  }
}

function planToRegion(
  layer: Layer, selection: Selection, kind: SelectionFillKind, width: number, height: number, scan: RectShape, strength: Float32Array,
  { x0, y0, x1, y1 }: { x0: number; y0: number; x1: number; y1: number },
) {
  if (x1 < x0) return skipInfo('No selected pixels on the active layer.');
  const changed = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  const margin = selectionFillMargin(kind, changed.w, changed.h);
  // A crop keeps what it cut away on the layer. Nobody sees it, so the fill does not take from it either.
  const canvas = selectionSourceRect(layer, width, height, { x: 0, y: 0, w: selection.width, h: selection.height }, 0.5)
    ?? { x: 0, y: 0, w: width, h: height };
  const rx = Math.max(canvas.x, x0 - margin), ry = Math.max(canvas.y, y0 - margin);
  const region = {
    x: rx, y: ry,
    w: Math.min(canvas.x + canvas.w, x1 + 1 + margin) - rx,
    h: Math.min(canvas.y + canvas.h, y1 + 1 + margin) - ry,
  };
  return { width, height, scan, strength, changed, region };
}

function countOpaqueRow(strength: Float32Array, original: ReadbackPixels, scan: RectShape, region: RectShape, changed: RectShape, y: number): number {
  let opaque = 0;
  const sRow = (changed.y - scan.y + y) * scan.w + changed.x - scan.x;
  const oRow = (changed.y - region.y + y) * region.w + changed.x - region.x;
  for (let x = 0; x < changed.w; x += 1) {
    if (strength[sRow + x]! > 0 && original.data[(oRow + x) * 4 + 3]! > 0) opaque += 1;
  }
  return opaque;
}

function buildCoverage(strength: Float32Array, scan: RectShape, changed: RectShape): Float32Array {
  const coverage = new Float32Array(changed.w * changed.h);
  for (let y = 0; y < changed.h; y += 1) {
    const from = (changed.y - scan.y + y) * scan.w + changed.x - scan.x;
    coverage.set(strength.subarray(from, from + changed.w), y * changed.w);
  }
  return coverage;
}

function markRegionRow(state: Uint8Array, pixels: Uint8ClampedArray, onCanvas: Int32Array | null, regionW: number, y: number, least: number): number {
  let known = 0;
  const from = onCanvas ? onCanvas[y * 2]! : 0;
  const to = onCanvas ? onCanvas[y * 2 + 1]! : regionW;
  for (let x = 0, p = y * regionW; x < regionW; x += 1, p += 1) {
    if (x >= from && x < to && pixels[p * 4 + 3]! >= least) { state[p] = FILL_KNOWN; known += 1; }
    else state[p] = FILL_IGNORED;
  }
  return known;
}

function markChangedRow(state: Uint8Array, pixels: Uint8ClampedArray, coverage: Float32Array, region: RectShape, changed: RectShape, y: number): number {
  let removed = 0;
  const row = (changed.y - region.y + y) * region.w + changed.x - region.x;
  const cRow = y * changed.w;
  for (let x = 0; x < changed.w; x += 1) {
    if (coverage[cRow + x] === 0) continue;
    const p = row + x;
    if (state[p] === FILL_KNOWN) removed += 1;
    state[p] = pixels[p * 4 + 3] === 0 ? FILL_IGNORED : FILL_HOLE;
  }
  return removed;
}

function assemblePrepared(
  layer: Layer, kind: SelectionFillKind, region: RectShape, original: ReadbackPixels,
  pixels: Uint8ClampedArray<ArrayBuffer>, state: Uint8Array<ArrayBuffer>, coverage: Float32Array, changed: RectShape, seen?: ReadbackPixels,
): PreparedSelectionFill {
  return { kind, region, original, pixels, state, coverage, changed, ...(seen ? { seen } : {}), ...(layer.transparencyLocked ? { keepsAlpha: true } : {}) };
}

/**
 * Reads only the selection plus its surround from the layer and marks what each pixel is to the fill. Every pixel the
 * selection touches at all is filled, so nothing the person is removing is ever copied from; a feathered edge then
 * blends by its own strength in `applySelectionFill`.
 *
 * A layer that is clear in and around the selection has nothing to fill from: work above the photo starts on such a
 * layer. The fill is then made from the picture that shows there and laid on this layer, and the photo stays untouched.
 * `lockedClear` is the answer when nothing but clear pixels is selected on a layer that keeps its clear pixels.
 */
export function prepareSelectionFill(
  layer: Layer, source: SelectionFillSource, selection: Selection, kind: SelectionFillKind, seenPixels?: SeenPixels, lockedClear?: SelectionFillSkip,
): PreparedSelectionFill | SelectionFillSkip {
  const init = initSelectionFillScan(layer, selection);
  if ('skip' in init) return init;
  const { width, height, scan, mapPoint, point, strength, bounds } = init;
  for (let y = 0; y < scan.h; y += 1) scanStrengthRow(scan, selection, mapPoint, point, strength, y, bounds);
  const plan = planToRegion(layer, selection, kind, width, height, scan, strength, bounds);
  if ('skip' in plan) return plan;
  const { changed, region } = plan;
  const read = typeof source === 'function' ? source(region) : source;
  const readKind = validateReadSize(read, region, width, height);
  if (!readKind) return skipUnreadable();
  const original: ReadbackPixels = readKind === 'region' ? read! : (() => {
    const data = new Uint8Array(region.w * region.h * 4);
    for (let y = 0; y < region.h; y += 1) extractRegionRow(read!, region, width, data, y);
    return { data, width: region.w, height: region.h };
  })();
  let opaque = 0;
  for (let y = 0; y < changed.h; y += 1) opaque += countOpaqueRow(strength, original, scan, region, changed, y);
  if (opaque === 0 && lockedClear) return lockedClear;
  if (region.w < 3 || region.h < 3) return skipInfo('Selection is too small for this fill.');
  const coverage = buildCoverage(strength, scan, changed);
  let seen: ReadbackPixels | undefined;
  if (seenPixels && (opaque === 0 || (solidRimSync(original.data, region, changed, coverage) ?? 1) <= 1 - MOSTLY)) {
    const picture = seenOnLayer(layer, region, selection, seenPixels);
    if (picture && (solidRimSync(picture.data, region, changed, coverage) ?? 0) >= MOSTLY) seen = picture;
  }
  if (opaque === 0 && !seen) return skipInfo('The selected area is transparent, so there is nothing to fill.');
  const pixels = new Uint8ClampedArray((seen ?? original).data);
  const state = new Uint8Array(region.w * region.h);
  const onCanvas = canvasRows(layer, region, selection);
  const mark = (least: number): number => {
    let known = 0;
    for (let y = 0; y < region.h; y += 1) known += markRegionRow(state, pixels, onCanvas, region.w, y, least);
    for (let y = 0; y < changed.h; y += 1) known -= markChangedRow(state, pixels, coverage, region, changed, y);
    return known;
  };
  if (mark(SOLID_ALPHA) === 0 && mark(1) === 0) return skipInfo('This fill needs surrounding pixels to sample from.');
  return assemblePrepared(layer, kind, region, original, pixels, state, coverage, changed, seen);
}

/** Async sister of {@link prepareSelectionFill}: awaits GPU region/seen reads and yields between row slices on large photos. */
export async function prepareSelectionFillAsync(
  layer: Layer,
  source: SelectionFillAsyncSource,
  selection: Selection,
  kind: SelectionFillKind,
  seenPixels?: SeenPixelsAsync,
  lockedClear?: SelectionFillSkip,
  signal?: AbortSignal,
  isLive?: () => boolean,
): Promise<PreparedSelectionFill | SelectionFillSkip> {
  const init = initSelectionFillScan(layer, selection);
  if ('skip' in init) return init;
  const { width, height, scan, mapPoint, point, strength, bounds } = init;
  const slice = createSliceYielder(signal, isLive);
  const stopped = (): SelectionFillSkip => skipInfo('Fill canceled.');
  for (let y = 0; y < scan.h; y += 1) {
    scanStrengthRow(scan, selection, mapPoint, point, strength, y, bounds);
    if ((y & 63) === 63 && !(await slice.check())) return stopped();
  }
  const plan = planToRegion(layer, selection, kind, width, height, scan, strength, bounds);
  if ('skip' in plan) return plan;
  if (signal?.aborted || isLive?.() === false) return stopped();
  const { changed, region } = plan;
  const read = typeof source === 'function' ? await raceAbort(source(region), signal) : source;
  if (signal?.aborted || isLive?.() === false) return stopped();
  const readKind = validateReadSize(read, region, width, height);
  if (!readKind) return skipUnreadable();
  slice.reset();
  let original: ReadbackPixels;
  if (readKind === 'region') {
    original = read!;
  } else {
    const data = new Uint8Array(region.w * region.h * 4);
    for (let y = 0; y < region.h; y += 1) {
      extractRegionRow(read!, region, width, data, y);
      if ((y & 63) === 63 && !(await slice.check())) return stopped();
    }
    original = { data, width: region.w, height: region.h };
  }
  let opaque = 0;
  for (let y = 0; y < changed.h; y += 1) {
    opaque += countOpaqueRow(strength, original, scan, region, changed, y);
    if ((y & 63) === 63 && !(await slice.check())) return stopped();
  }
  if (opaque === 0 && lockedClear) return lockedClear;
  if (region.w < 3 || region.h < 3) return skipInfo('Selection is too small for this fill.');
  const coverage = buildCoverage(strength, scan, changed);
  let seen: ReadbackPixels | undefined;
  if (seenPixels) {
    const rimRatio = opaque === 0 ? 0 : await solidRimAsync(original.data, region, changed, coverage, slice.check);
    if (rimRatio === 'stopped') return stopped();
    if ((rimRatio ?? 1) <= 1 - MOSTLY) {
      const picture = await seenOnLayerAsync(layer, region, selection, seenPixels, slice.check, signal);
      if (picture === 'stopped') return stopped();
      if (picture) {
        slice.reset();
        const picRim = await solidRimAsync(picture.data, region, changed, coverage, slice.check);
        if (picRim === 'stopped') return stopped();
        if ((picRim ?? 0) >= MOSTLY) seen = picture;
      }
    }
  }
  if (opaque === 0 && !seen) return skipInfo('The selected area is transparent, so there is nothing to fill.');
  if (!(await slice.check())) return stopped();
  const pixels = new Uint8ClampedArray((seen ?? original).data);
  const state = new Uint8Array(region.w * region.h);
  const onCanvas = canvasRows(layer, region, selection);
  const markAsync = async (least: number): Promise<number | null> => {
    let known = 0;
    for (let y = 0; y < region.h; y += 1) {
      known += markRegionRow(state, pixels, onCanvas, region.w, y, least);
      if ((y & 63) === 63 && !(await slice.check())) return null;
    }
    for (let y = 0; y < changed.h; y += 1) {
      known -= markChangedRow(state, pixels, coverage, region, changed, y);
      if ((y & 63) === 63 && !(await slice.check())) return null;
    }
    return known;
  };
  const firstKnown = await markAsync(SOLID_ALPHA);
  if (firstKnown === null) return stopped();
  if (firstKnown === 0) {
    const fallbackKnown = await markAsync(1);
    if (fallbackKnown === null) return stopped();
    if (fallbackKnown === 0) return skipInfo('This fill needs surrounding pixels to sample from.');
  }
  return assemblePrepared(layer, kind, region, original, pixels, state, coverage, changed, seen);
}

function applySelectionFillRow(
  prepared: Pick<PreparedSelectionFill, 'region' | 'original' | 'coverage' | 'changed' | 'seen' | 'keepsAlpha'>,
  filled: Uint8ClampedArray,
  output: Uint8Array,
  y: number,
): void {
  const { region, original, coverage, changed, seen, keepsAlpha } = prepared;
  const fromRow = ((changed.y - region.y + y) * region.w + changed.x - region.x) * 4;
  output.set(original.data.subarray(fromRow, fromRow + changed.w * 4), y * changed.w * 4);
  for (let x = 0; x < changed.w; x += 1) {
    const amount = coverage[y * changed.w + x]!;
    if (amount === 0) continue;
    const to = (y * changed.w + x) * 4;
    const from = fromRow + x * 4;
    const over = seen ? amount * seen.data[from + 3]! / 255 : amount;
    if (seen && !keepsAlpha) {
      const under = output[to + 3]! / 255 * (1 - over);
      if (over === 0) continue;
      for (let c = 0; c < 3; c += 1) output[to + c] = Math.round((filled[from + c]! * over + output[to + c]! * under) / (over + under));
      output[to + 3] = Math.round((over + under) * 255);
      continue;
    }
    for (let c = 0; c < 3; c += 1) output[to + c] = Math.round(output[to + c]! * (1 - over) + filled[from + c]! * over);
  }
}

/**
 * The pixels of `changed` with the fill laid in by selection strength, packed row by row. Every pixel outside the
 * selection is unchanged, and so is alpha, unless the fill was made from the picture: then it is laid over the layer,
 * or on what the layer already holds when its transparent pixels are locked.
 */
export function applySelectionFill(
  prepared: Pick<PreparedSelectionFill, 'region' | 'original' | 'coverage' | 'changed' | 'seen' | 'keepsAlpha'>, filled: Uint8ClampedArray,
): { output: Uint8Array; rect: RectShape } {
  const output = new Uint8Array(prepared.changed.w * prepared.changed.h * 4);
  for (let y = 0; y < prepared.changed.h; y += 1) applySelectionFillRow(prepared, filled, output, y);
  return { output, rect: prepared.changed };
}

/** Async row-sliced sister of {@link applySelectionFill}: avoids >12 ms main-thread blocks at 48 MP. */
export async function applySelectionFillAsync(
  prepared: Pick<PreparedSelectionFill, 'region' | 'original' | 'coverage' | 'changed' | 'seen' | 'keepsAlpha'>,
  filled: Uint8ClampedArray,
  signal?: AbortSignal,
  isLive?: () => boolean,
): Promise<{ output: Uint8Array; rect: RectShape } | null> {
  const output = new Uint8Array(prepared.changed.w * prepared.changed.h * 4);
  const slice = createSliceYielder(signal, isLive);
  for (let y = 0; y < prepared.changed.h; y += 1) {
    applySelectionFillRow(prepared, filled, output, y);
    if ((y & 63) === 63 && !(await slice.check())) return null;
  }
  return signal?.aborted || isLive?.() === false ? null : { output, rect: prepared.changed };
}

export type InteractiveSelectionFillReady =
  | { readonly ok: true; readonly result: { output: Uint8Array; rect: RectShape }; readonly backupId: string }
  | { readonly ok: false; readonly message: string; readonly tone: ToastTone; readonly action?: NotificationAction };

/**
 * Coordinates the async steps of an interactive fill up to the publication fence: re-fences after the GPU read,
 * after the worker, after blending, stages the backup, waits for the GPU to catch up, and re-fences once more
 * (disposing the backup on any abort, error or concurrent edit). The caller writes and commits right after without awaiting.
 */
export async function runInteractiveSelectionFill(steps: {
  readonly label: string;
  readonly signal: AbortSignal;
  readonly assertActive: () => void;
  readonly isLive: () => boolean;
  readonly prepare: () => Promise<PreparedSelectionFill | SelectionFillSkip>;
  readonly runWorker: (prepared: PreparedSelectionFill) => Promise<
    | { readonly kind: 'ok'; readonly pixels: Uint8ClampedArray }
    | { readonly kind: 'cancelled' }
    | { readonly kind: 'failed'; readonly reason: string }
  >;
  readonly stageBackup: () => string;
  readonly waitGpu: () => Promise<void>;
  readonly disposeBackup: (backupId: string) => void;
}): Promise<InteractiveSelectionFillReady> {
  const cancelled = (): InteractiveSelectionFillReady => ({ ok: false, message: `${steps.label} was canceled.`, tone: 'info' });
  const prepared = await steps.prepare();
  steps.assertActive();
  if (steps.signal.aborted || !steps.isLive()) return cancelled();
  if ('skip' in prepared) return { ok: false, ...prepared.skip };
  const filled = await steps.runWorker(prepared);
  steps.assertActive();
  if (filled.kind !== 'ok' || steps.signal.aborted || !steps.isLive()) {
    return filled.kind === 'failed' ? { ok: false, message: filled.reason, tone: 'error' } : cancelled();
  }
  const result = await applySelectionFillAsync(prepared, filled.pixels, steps.signal, steps.isLive);
  steps.assertActive();
  if (!result || steps.signal.aborted || !steps.isLive()) return cancelled();
  const backupId = steps.stageBackup();
  try {
    await steps.waitGpu();
  } catch {
    steps.disposeBackup(backupId);
    if (steps.signal.aborted || !steps.isLive()) return cancelled();
    return { ok: false, message: pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable), tone: 'error' };
  }
  try {
    steps.assertActive();
  } catch (error) {
    steps.disposeBackup(backupId);
    throw error;
  }
  if (steps.signal.aborted || !steps.isLive()) {
    steps.disposeBackup(backupId);
    return cancelled();
  }
  return { ok: true, result, backupId };
}

export interface SelectionFillHistorySettlement {
  readonly layerId: string;
  readonly backupId: string;
  readonly rect: RectShape;
  readonly width: number;
  readonly height: number;
  readonly bridge: Pick<LayerResourceBridge, 'beginCaptureDrawableTilePairAsync' | 'captureDrawableTiles' | 'disposeBackup' | 'restoreDrawableTilesChecked'>;
  readonly isCurrent: () => boolean;
  readonly registerPendingCommit: (flush: () => void) => () => void;
  readonly fallbackSyncPlan: () => RegionTileHistoryPlan;
  readonly publish: (plan: RegionTileHistoryPlan) => void;
}

/**
 * Captures before/after Undo tiles asynchronously in small 8-tile PBO batches so 24–48 MP fills never block
 * the main thread with a multi-hundred-millisecond synchronous `gl.readPixels`. Registers a pending raster
 * commit synchronously so Undo, tab switches, saves, or the next stroke flush it immediately if needed.
 */
export function settleSelectionFillHistory(opts: SelectionFillHistorySettlement): Promise<void> {
  const { layerId, backupId, rect, width, height, bridge, isCurrent, registerPendingCommit, fallbackSyncPlan, publish } = opts;
  const rects = regionTileRects(rect, width, height).map((tile) => {
    const x = Math.max(rect.x, tile.x), y = Math.max(rect.y, tile.y);
    return { x, y, width: Math.min(rect.x + rect.w, tile.x + tile.width) - x, height: Math.min(rect.y + rect.h, tile.y + tile.height) - y };
  });
  const captureOptions = { preferHalfFloat: true } as const;
  if (!bridge.restoreDrawableTilesChecked || !bridge.beginCaptureDrawableTilePairAsync || !regionTilesAreCheaper(rects, width, height, 'layer')) {
    publish(fallbackSyncPlan());
    return Promise.resolve();
  }
  const tilesPerBatch = 8, maxInFlight = 24;
  const pending: TileCaptureRect[][] = [];
  for (let i = 0; i < rects.length; i += tilesPerBatch) pending.push(rects.slice(i, i + tilesPerBatch));
  const total = pending.length;
  const inFlight: Array<{ rects: TileCaptureRect[]; capture: AsyncRawTextureTilePairCapture }> = [];
  let finished = 0, stopped = false;
  const cancelAll = () => {
    stopped = true;
    pending.length = 0;
    for (const entry of inFlight.splice(0)) entry.capture.cancel();
  };
  const fillWindow = (): boolean => {
    try {
      while (!stopped && inFlight.length < maxInFlight && pending.length > 0) {
        const batch = pending.shift()!;
        const capture = bridge.beginCaptureDrawableTilePairAsync!(layerId, 'layer', backupId, layerId, batch, captureOptions);
        if (!capture) { cancelAll(); return false; }
        inFlight.push({ rects: batch, capture });
      }
    } catch { cancelAll(); return false; }
    return true;
  };
  if (!fillWindow()) {
    publish(fallbackSyncPlan());
    return Promise.resolve();
  }
  const combined: RegionTileDiff = { before: [], after: [], bytes: 0 };
  let plan: RegionTileHistoryPlan = { status: 'no-op' };
  const fail = () => { cancelAll(); plan = { status: 'unavailable' }; };
  const done = () => stopped || finished === total;
  const collectOne = () => {
    const batch = inFlight.shift()!;
    finished += 1;
    let next: RegionTileHistoryPlan;
    try {
      const pair = batch.capture.finishSync();
      next = planRegionTileHistoryFromRects(
        { captureTiles: (id, r) => bridge.captureDrawableTiles?.(layerId, 'layer', id, r, captureOptions) ?? [], captureTilePair: () => pair },
        backupId, layerId, batch.rects, width, height, 'layer',
      );
    } catch {
      batch.capture.cancel();
      next = { status: 'unavailable' };
    }
    if (next.status === 'unavailable') { fail(); return; }
    if (next.status === 'tiles') {
      combined.before.push(...next.diff.before);
      combined.after.push(...next.diff.after);
      combined.bytes += next.diff.bytes;
      plan = { status: 'tiles', diff: combined };
    }
    if (!fillWindow()) fail();
  };
  return new Promise<void>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const settle = (forced: boolean) => {
      if (settled) return;
      const live = isCurrent();
      let ready = false;
      try {
        if (live) {
          if (forced) { while (!done()) collectOne(); ready = true; }
          else { if (!done() && inFlight[0]?.capture.pollReady()) collectOne(); ready = done(); }
        }
      } catch { fail(); ready = true; }
      if (live && !ready) {
        timer = setTimeout(() => settle(false), 4);
        return;
      }
      settled = true;
      if (timer !== null) clearTimeout(timer);
      unregister();
      if (live) publish(plan);
      else { cancelAll(); bridge.disposeBackup(backupId); }
      resolve();
    };
    const unregister = registerPendingCommit(() => settle(true));
    timer = setTimeout(() => settle(false), 4);
  });
}
