import type { ReadbackPixels } from '@/engine/Compositor';
import type { AsyncRawTextureTilePairCapture } from '@/engine/gl/rawTextureTileSnapshot';
import type { NotificationAction } from '@/lib/platform/notifications';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { isFeatheredCoverage, SOFT_RIM_MAX_REACH, softRim } from '@/lib/fill/softRim';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/textureFill';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape, Selection } from '@/model/Selection';
import type { ToastTone } from '@/ui/canvas/CanvasActionsContext';
import { PIXEL_EDIT_FAILURE_COPY } from '@/ui/canvas/pixelEditFailureCopy';

import { canvasRows, selectionSourceRect, selectionValue, type SelectionEditCoverage } from './coverage';
import {
  planRegionTileHistoryFromRects,
  regionTileRects,
  regionTilesAreCheaper,
  type RegionTileDiff,
  type RegionTileHistoryPlan,
  type TileCaptureRect,
} from './regionTileHistory';
import type { RestOfThing } from './restOfThing';
import { SOLID_ALPHA, selectionFillMargin, type SelectionFillKind } from './selectionFillWorkerProtocol';

/** Less coverage than this cannot change a byte. */
const LEAST_COVERAGE = 0.5 / 255;
/** Share of the pixels just outside the selection that are clear on the layer (or solid in the picture) before the picture is used. */
const MOSTLY = 0.75;
const RIM = 2;
const SLICE_MS = 12;

export interface SelectionFillSkip {
  readonly skip: { readonly message: string; readonly tone: ToastTone; readonly action?: NotificationAction };
}

export const outsideActiveLayer = (name: string): SelectionFillSkip => ({
  skip: { message: `The selection does not overlap the active layer, “${name}”.`, tone: 'info' },
});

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
  /** True when `softRim` grew the hole beyond the selection on calm ground. */
  readonly rimGrown?: boolean;
}

export interface PrepareSelectionFillOptions {
  /** Allow `softRim` to clear a soft outer stain rim on calm ground (default true). */
  readonly growSoftRim?: boolean;
  /** Preview downsample ratio (`<= 1`) so downsampled live previews match full-size rim clearing. */
  readonly rimScale?: number;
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

const skipInfo = (message: string): SelectionFillSkip => ({ skip: { message, tone: 'info' } });
const skipUnreadable = (): SelectionFillSkip => ({ skip: { message: pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable), tone: 'error' } });
const STOPPED = skipInfo('Fill canceled.');

/** MessageChannel yield avoids Chromium's 4 ms clamp on nested setTimeout(0) slices. */
function yieldPage(): Promise<void> {
  if (typeof MessageChannel === 'undefined') return new Promise((resolve) => { setTimeout(resolve, 0); });
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve(); };
    channel.port2.postMessage(null);
  });
}

function createSliceYielder(signal?: AbortSignal, isLive?: () => boolean) {
  let sliceStart = performance.now();
  const alive = () => !signal?.aborted && isLive?.() !== false;
  return {
    alive,
    reset: () => { sliceStart = performance.now(); },
    check: async () => {
      if (!alive()) return false;
      if (performance.now() - sliceStart < SLICE_MS) return true;
      await yieldPage();
      sliceStart = performance.now();
      return alive();
    },
  };
}

async function forRowsAsync(from: number, to: number, body: (y: number) => void, check: () => Promise<boolean>): Promise<boolean> {
  for (let y = from; y < to; y += 1) {
    body(y);
    if (((y - from) & 63) === 63 && !(await check())) return false;
  }
  return true;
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

/**
 * What a step of the preparation waits for: a read of pixels, whose answer it is given, or nothing, where the page may draw
 * in between. The preparation is written once, as such steps, so that the call that waits and the one that does not cannot
 * come to differ.
 */
type FillStep = (() => ReadbackPixels | null | Promise<ReadbackPixels | null>) | null;
type FillSteps<T> = Generator<FillStep, T, ReadbackPixels | null>;

function* eachRow(from: number, to: number, body: (y: number) => void): FillSteps<void> {
  for (let y = from; y < to; y += 1) {
    body(y);
    if (((y - from) & 63) === 63) yield null;
  }
}

/** The pixels of `region` from a read of just that or of the whole layer; null when it is of neither size. */
function* regionPixels(read: ReadbackPixels | null, region: RectShape, width: number, height: number): FillSteps<ReadbackPixels | null> {
  if (!read) return null;
  if (read.width === region.w && read.height === region.h && read.data.length === region.w * region.h * 4) return read;
  if (read.width !== width || read.height !== height || read.data.length !== width * height * 4) return null;
  return yield* sliceRegionPixels(read, { x: 0, y: 0, w: width, h: height }, region);
}

/** How much of the rim just outside the selection is solid, 0 to 1; null when the selection has no outside. */
function* solidRim(data: Uint8Array | Uint8ClampedArray, region: RectShape, changed: RectShape, coverage: Float32Array): FillSteps<number | null> {
  const selected = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < changed.w && y < changed.h && coverage[y * changed.w + x]! > 0;
  let rim = 0, solid = 0;
  yield* eachRow(-RIM, changed.h + RIM, (y) => {
    const v = changed.y - region.y + y;
    if (v < 0 || v >= region.h) return;
    for (let x = -RIM; x < changed.w + RIM; x += 1) {
      const u = changed.x - region.x + x;
      if (u < 0 || u >= region.w || selected(x, y)) continue;
      if (!selected(x - RIM, y) && !selected(x + RIM, y) && !selected(x, y - RIM) && !selected(x, y + RIM)) continue;
      rim += 1;
      if (data[(v * region.w + u) * 4 + 3]! >= SOLID_ALPHA) solid += 1;
    }
  });
  return rim === 0 ? null : solid / rim;
}

/**
 * The picture on the layer's own grid over `region`; clear where the layer reaches past the photo. Only places on the photo
 * are asked for: `seen` answers nothing at all when a corner lies outside, as one does on a turned or part-pixel layer.
 */
function* seenOnLayer(layer: Layer, region: RectShape, photo: Pick<Selection, 'width' | 'height'>, seen: SeenPixelsAsync): FillSteps<ReadbackPixels | null> {
  const mapPoint = prepareSourceToDocumentPoint(layer), point = { x: 0, y: 0 };
  const places = new Int32Array(region.w * region.h * 2);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  yield* eachRow(0, region.h, (y) => {
    for (let x = 0, p = y * region.w * 2; x < region.w; x += 1, p += 2) {
      const mapped = mapPoint(region.x + x + 0.5, region.y + y + 0.5, point);
      const u = mapped ? Math.floor(point.x) : -1, v = mapped ? Math.floor(point.y) : -1;
      const inside = u >= 0 && v >= 0 && u < photo.width && v < photo.height;
      places[p] = inside ? u : -1; places[p + 1] = v;
      if (!inside) continue;
      if (u < x0) x0 = u;
      if (u > x1) x1 = u;
      if (v < y0) y0 = v;
      if (v > y1) y1 = v;
    }
  });
  if (x1 < x0) return null;
  yield null;
  const read = yield () => seen({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  if (!read) return null;
  const data = new Uint8Array(region.w * region.h * 4);
  yield* eachRow(0, region.h, (y) => {
    for (let p = y * region.w * 2, end = p + region.w * 2; p < end; p += 2) {
      const u = places[p]! - x0, v = places[p + 1]! - y0;
      if (u < 0 || v < 0 || u >= read.width || v >= read.height) continue;
      const from = (v * read.width + u) * 4;
      data.set(read.data.subarray(from, from + 4), p * 2);
    }
  });
  return { data, width: region.w, height: region.h };
}

function* sliceRegionPixels(src: ReadbackPixels, from: RectShape, to: RectShape): FillSteps<ReadbackPixels> {
  if (from.x === to.x && from.y === to.y && from.w === to.w && from.h === to.h) return src;
  const data = new Uint8Array(to.w * to.h * 4);
  const ox = to.x - from.x, oy = to.y - from.y;
  yield* eachRow(0, to.h, (y) => {
    const start = ((oy + y) * from.w + ox) * 4;
    data.set(src.data.subarray(start, start + to.w * 4), y * to.w * 4);
  });
  return { data, width: to.w, height: to.h };
}

function sliceRegionState(src: Uint8Array<ArrayBuffer>, from: RectShape, to: RectShape): Uint8Array<ArrayBuffer> {
  if (from.x === to.x && from.y === to.y && from.w === to.w && from.h === to.h) return src;
  const out = new Uint8Array(to.w * to.h);
  const ox = to.x - from.x, oy = to.y - from.y;
  for (let y = 0; y < to.h; y += 1) {
    const start = (oy + y) * from.w + ox;
    out.set(src.subarray(start, start + to.w), y * to.w);
  }
  return out;
}

function* fillPreparation(
  layer: Layer, source: SelectionFillAsyncSource, selection: Selection, kind: SelectionFillKind,
  seenPixels?: SeenPixelsAsync, lockedClear?: SelectionFillSkip, options?: PrepareSelectionFillOptions,
): FillSteps<PreparedSelectionFill | SelectionFillSkip> {
  if (!selection.bounds) return skipInfo('Make a selection first.');
  const { w: width, h: height } = layerSourceSize(layer);
  const scan = selectionSourceRect(layer, width, height, selection.bounds, 0.5);
  if (!scan || scan.w < 1 || scan.h < 1) return outsideActiveLayer(layer.name);
  const mapPoint = prepareSourceToDocumentPoint(layer);
  const point = { x: 0, y: 0 };
  const strength = new Float32Array(scan.w * scan.h);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  yield* eachRow(0, scan.h, (y) => {
    const row = y * scan.w, sy = scan.y + y;
    for (let x = 0; x < scan.w; x += 1) {
      if (!mapPoint(scan.x + x + 0.5, sy + 0.5, point)) continue;
      const value = selectionValue(selection, point.x, point.y);
      if (!(value > LEAST_COVERAGE)) continue;
      strength[row + x] = Math.min(1, value);
      const sx = scan.x + x;
      if (sx < x0) x0 = sx;
      if (sx > x1) x1 = sx;
      if (sy < y0) y0 = sy;
      if (sy > y1) y1 = sy;
    }
  });
  if (x1 < x0) return skipInfo('No selected pixels on the active layer.');

  let changed: RectShape = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  let coverage = new Float32Array(changed.w * changed.h);
  for (let y = 0; y < changed.h; y += 1) {
    const from = (changed.y - scan.y + y) * scan.w + changed.x - scan.x;
    coverage.set(strength.subarray(from, from + changed.w), y * changed.w);
  }
  // A crop keeps what it cut away on the layer. Nobody sees it, so the fill does not take from it either.
  const canvas = selectionSourceRect(layer, width, height, { x: 0, y: 0, w: selection.width, h: selection.height }, 0.5)
    ?? { x: 0, y: 0, w: width, h: height };
  const regionFor = (box: RectShape): RectShape => {
    const m = selectionFillMargin(kind, box.w, box.h);
    const x = Math.max(canvas.x, box.x - m), y = Math.max(canvas.y, box.y - m);
    return { x, y, w: Math.min(canvas.x + canvas.w, box.x + box.w + m) - x, h: Math.min(canvas.y + canvas.h, box.y + box.h + m) - y };
  };
  const baseRegion = regionFor(changed);
  if (baseRegion.w < 3 || baseRegion.h < 3) return skipInfo('Selection is too small for this fill.');
  yield null;
  const rimScale = options?.rimScale ?? 1;
  const rimCap = rimScale < 0.9 ? Math.max(2, Math.round(SOFT_RIM_MAX_REACH * Math.max(0.1, rimScale))) : SOFT_RIM_MAX_REACH;
  const maxGrow = options?.growSoftRim !== false && (kind === 'texture' || kind === 'healing')
    && !(selection.feather > 0) && !isFeatheredCoverage(coverage, changed.w, changed.h)
    ? Math.min(rimCap, Math.floor(Math.min(changed.w, changed.h) * 0.15))
    : 0;
  // Pre-pad one eligible read by the soft-rim cap so growing a rim never triggers a second GPU readback.
  const canGrowRim = maxGrow >= (rimScale <= 0.65 ? 2 : 4);
  const readRegion = canGrowRim
    ? regionFor({ x: changed.x - maxGrow, y: changed.y - maxGrow, w: changed.w + maxGrow * 2, h: changed.h + maxGrow * 2 })
    : baseRegion;
  yield null;
  const read = typeof source === 'function' ? yield () => source(readRegion) : source;
  const readOriginal = yield* regionPixels(read, readRegion, width, height);
  if (!readOriginal) return skipUnreadable();
  // Every selected pixel lies in `changed`, inside the region just read.
  let opaque = 0;
  yield* eachRow(0, changed.h, (y) => {
    const row = y * changed.w, from = (changed.y - readRegion.y + y) * readRegion.w + changed.x - readRegion.x;
    for (let x = 0; x < changed.w; x += 1) if (coverage[row + x]! > 0 && readOriginal.data[(from + x) * 4 + 3]! > 0) opaque += 1;
  });
  if (opaque === 0 && lockedClear) return lockedClear;
  let seen: ReadbackPixels | undefined;
  if (seenPixels && (opaque === 0 || ((yield* solidRim(readOriginal.data, readRegion, changed, coverage)) ?? 1) <= 1 - MOSTLY)) {
    const picture = yield* seenOnLayer(layer, baseRegion, selection, seenPixels);
    if (picture && ((yield* solidRim(picture.data, baseRegion, changed, coverage)) ?? 0) >= MOSTLY) seen = picture;
  }
  if (opaque === 0 && !seen) return skipInfo('The selected area is transparent, so there is nothing to fill.');

  const markRegion = function* (pix: Uint8Array | Uint8ClampedArray, reg: RectShape, box: RectShape, cov: Float32Array, least: number): FillSteps<Uint8Array<ArrayBuffer>> {
    const st = new Uint8Array(reg.w * reg.h);
    const onCanvas = canvasRows(layer, reg, selection);
    yield* eachRow(0, reg.h, (y) => {
      const from = onCanvas ? onCanvas[y * 2]! : 0, to = onCanvas ? onCanvas[y * 2 + 1]! : reg.w;
      for (let x = 0, p = y * reg.w; x < reg.w; x += 1, p += 1) st[p] = x >= from && x < to && pix[p * 4 + 3]! >= least ? FILL_KNOWN : FILL_IGNORED;
    });
    yield* eachRow(0, box.h, (y) => {
      const row = (box.y - reg.y + y) * reg.w + box.x - reg.x;
      for (let x = 0; x < box.w; x += 1) if (cov[y * box.w + x] !== 0) st[row + x] = pix[(row + x) * 4 + 3] === 0 ? FILL_IGNORED : FILL_HOLE;
    });
    return st;
  };

  let region = baseRegion;
  let original: ReadbackPixels;
  let state: Uint8Array<ArrayBuffer> | null = null;
  let rimGrown = false;

  if (seen) {
    original = yield* sliceRegionPixels(readOriginal, readRegion, baseRegion);
    state = yield* markRegion(seen.data, baseRegion, changed, coverage, SOLID_ALPHA);
    if (!state.includes(FILL_KNOWN)) state = yield* markRegion(seen.data, baseRegion, changed, coverage, 1);
  } else {
    const readState = yield* markRegion(readOriginal.data, readRegion, changed, coverage, SOLID_ALPHA);
    if (canGrowRim && readState.includes(FILL_KNOWN)) {
      yield null;
      const rim = softRim(readOriginal.data, readState, readRegion, rimScale);
      yield null;
      if (rim.grow > 0 && rim.pixels.length > 0) {
        const rx0 = Math.min(changed.x, readRegion.x + rim.box.x), ry0 = Math.min(changed.y, readRegion.y + rim.box.y);
        const rx1 = Math.max(changed.x + changed.w, readRegion.x + rim.box.x + rim.box.w), ry1 = Math.max(changed.y + changed.h, readRegion.y + rim.box.y + rim.box.h);
        const grown: RectShape = { x: rx0, y: ry0, w: rx1 - rx0, h: ry1 - ry0 };
        const nextRegion = regionFor(grown);
        const insideRead = nextRegion.x >= readRegion.x && nextRegion.y >= readRegion.y
          && nextRegion.x + nextRegion.w <= readRegion.x + readRegion.w && nextRegion.y + nextRegion.h <= readRegion.y + readRegion.h;
        if (insideRead) {
          const nextState = sliceRegionState(readState, readRegion, nextRegion);
          const ox = readRegion.x - nextRegion.x, oy = readRegion.y - nextRegion.y;
          for (let i = 0; i < rim.pixels.length; i += 1) {
            const rp = rim.pixels[i]!, ry = (rp / readRegion.w) | 0, rx = rp - ry * readRegion.w;
            nextState[(ry + oy) * nextRegion.w + rx + ox] = readOriginal.data[rp * 4 + 3] === 0 ? FILL_IGNORED : FILL_HOLE;
          }
          if (nextState.includes(FILL_KNOWN)) {
            const nextCoverage = new Float32Array(grown.w * grown.h);
            for (let y = 0; y < changed.h; y += 1) {
              nextCoverage.set(coverage.subarray(y * changed.w, (y + 1) * changed.w), (changed.y - grown.y + y) * grown.w + changed.x - grown.x);
            }
            const gx = readRegion.x - grown.x, gy = readRegion.y - grown.y;
            for (let i = 0; i < rim.pixels.length; i += 1) {
              const rp = rim.pixels[i]!, ry = (rp / readRegion.w) | 0, rx = rp - ry * readRegion.w;
              const ci = (ry + gy) * grown.w + rx + gx, s = rim.strength[i]!;
              if (s > nextCoverage[ci]!) nextCoverage[ci] = s;
            }
            changed = grown; coverage = nextCoverage; region = nextRegion;
            state = nextState; rimGrown = true;
          }
        }
      }
    }
    original = yield* sliceRegionPixels(readOriginal, readRegion, region);
    if (!state) {
      state = sliceRegionState(readState, readRegion, baseRegion);
      if (!state.includes(FILL_KNOWN)) state = yield* markRegion(original.data, baseRegion, changed, coverage, 1);
    }
  }
  if (!state.includes(FILL_KNOWN)) return skipInfo('This fill needs surrounding pixels to sample from.');
  yield null;
  const pixels = new Uint8ClampedArray((seen ?? original).data);
  return {
    kind, region, original, pixels, state, coverage, changed,
    ...(seen ? { seen } : {}), ...(layer.transparencyLocked ? { keepsAlpha: true } : {}), ...(rimGrown ? { rimGrown: true } : {}),
  };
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
  layer: Layer, source: SelectionFillSource, selection: Selection, kind: SelectionFillKind,
  seenPixels?: SeenPixels, lockedClear?: SelectionFillSkip, options?: PrepareSelectionFillOptions,
): PreparedSelectionFill | SelectionFillSkip {
  const steps = fillPreparation(layer, source, selection, kind, seenPixels, lockedClear, options);
  let next = steps.next(null);
  // Both readers here answer at once, so no step of this call ever holds a promise.
  while (!next.done) next = steps.next(next.value ? next.value() as ReadbackPixels | null : null);
  return next.value;
}

/** Async sister of {@link prepareSelectionFill}: awaits GPU region/seen reads and yields between row slices on large photos. */
export async function prepareSelectionFillAsync(
  layer: Layer, source: SelectionFillAsyncSource, selection: Selection, kind: SelectionFillKind,
  seenPixels?: SeenPixelsAsync, lockedClear?: SelectionFillSkip, signal?: AbortSignal, isLive?: () => boolean,
): Promise<PreparedSelectionFill | SelectionFillSkip> {
  const slice = createSliceYielder(signal, isLive);
  const steps = fillPreparation(layer, source, selection, kind, seenPixels, lockedClear);
  let next = steps.next(null);
  while (!next.done) {
    let given: ReadbackPixels | null = null;
    if (next.value) {
      if (!slice.alive()) return STOPPED;
      given = await raceAbort(next.value(), signal);
      if (!slice.alive()) return STOPPED;
      slice.reset();
    } else if (!(await slice.check())) return STOPPED;
    next = steps.next(given);
  }
  return next.value;
}

/** The selection's own soft edge within so many pixels of what was added to a hole has to go as well. */
const SOFT_EDGE = 4;

/** Where and how strongly a fill is laid back, when the hole was made wider: `hole` as `state`, over `region`. */
export function widerCoverage<Prepared extends Pick<PreparedSelectionFill, 'region' | 'changed' | 'coverage'>>(prepared: Prepared, hole: Uint8Array): Prepared {
  const { region, changed, coverage } = prepared, at = (x: number, y: number): number => (x < changed.x || y < changed.y || x >= changed.x + changed.w || y >= changed.y + changed.h ? 0 : coverage[(y - changed.y) * changed.w + x - changed.x]!);
  const isAdded = (x: number, y: number): boolean => x >= region.x && y >= region.y && x < region.x + region.w && y < region.y + region.h && hole[(y - region.y) * region.w + x - region.x] === FILL_HOLE && at(x, y) === 0;
  let x0 = changed.x, y0 = changed.y, x1 = changed.x + changed.w, y1 = changed.y + changed.h;
  for (let y = region.y; y < region.y + region.h; y += 1) for (let x = region.x; x < region.x + region.w; x += 1) if (isAdded(x, y)) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1); }
  const wider = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, out = new Float32Array(wider.w * wider.h);
  for (let y = y0, to = 0; y < y1; y += 1) for (let x = x0; x < x1; x += 1, to += 1) {
    const own = at(x, y);
    let whole = isAdded(x, y);
    if (own > 0 && own < 1) for (let v = -SOFT_EDGE; v <= SOFT_EDGE && !whole; v += 1) for (let u = -SOFT_EDGE; u <= SOFT_EDGE && !whole; u += 1) whole = isAdded(x + u, y + v);
    out[to] = whole ? 1 : own;
  }
  return { ...prepared, changed: wider, coverage: out };
}

/** Scales a grown fill's coverage from a downsampled preview copy back onto the full-size target. */
export function enlargedFillCoverage(
  prepared: Pick<PreparedSelectionFill, 'changed' | 'coverage' | 'rimGrown'>,
  small: { readonly width: number; readonly height: number },
  target: { readonly width: number; readonly height: number },
  base: SelectionEditCoverage,
): SelectionEditCoverage {
  if (!prepared.rimGrown) return base;
  const { changed, coverage } = prepared;
  const x0 = Math.max(0, Math.min(base.rect.x, Math.floor((changed.x * target.width) / small.width)));
  const y0 = Math.max(0, Math.min(base.rect.y, Math.floor((changed.y * target.height) / small.height)));
  const x1 = Math.min(target.width, Math.max(base.rect.x + base.rect.w, Math.ceil(((changed.x + changed.w) * target.width) / small.width)));
  const y1 = Math.min(target.height, Math.max(base.rect.y + base.rect.h, Math.ceil(((changed.y + changed.h) * target.height) / small.height)));
  const rect: RectShape = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const bytes = new Uint8Array(rect.w * rect.h);
  const sx = small.width / target.width, sy = small.height / target.height;
  for (let y = 0; y < rect.h; y += 1) {
    const ty = y0 + y, v = (ty + 0.5) * sy - 0.5 - changed.y;
    const r0 = Math.floor(v), dv = v - r0, r1 = r0 + 1;
    const inBaseY = ty >= base.rect.y && ty < base.rect.y + base.rect.h;
    const baseRow = (ty - base.rect.y) * base.rect.w;
    for (let x = 0; x < rect.w; x += 1) {
      const tx = x0 + x;
      let orig = 0;
      if (inBaseY && tx >= base.rect.x && tx < base.rect.x + base.rect.w) orig = base.bytes ? base.bytes[baseRow + tx - base.rect.x]! : 255;
      let sampled = 0;
      if (v > -1 && v < changed.h) {
        const u = (tx + 0.5) * sx - 0.5 - changed.x;
        if (u > -1 && u < changed.w) {
          const c0 = Math.floor(u), du = u - c0, c1 = c0 + 1;
          const at = (r: number, c: number): number => (r >= 0 && r < changed.h && c >= 0 && c < changed.w ? coverage[r * changed.w + c]! : 0);
          sampled = Math.round(((at(r0, c0) * (1 - du) + at(r0, c1) * du) * (1 - dv) + (at(r1, c0) * (1 - du) + at(r1, c1) * du) * dv) * 255);
        }
      }
      bytes[y * rect.w + x] = sampled > orig ? sampled : orig;
    }
  }
  return { bytes, rect };
}

function applySelectionFillRow(
  prepared: Pick<PreparedSelectionFill, 'region' | 'original' | 'coverage' | 'changed' | 'seen' | 'keepsAlpha'>,
  filled: Uint8ClampedArray, output: Uint8Array, y: number,
): void {
  const { region, original, coverage, changed, seen, keepsAlpha } = prepared;
  const fromRow = ((changed.y - region.y + y) * region.w + changed.x - region.x) * 4;
  output.set(original.data.subarray(fromRow, fromRow + changed.w * 4), y * changed.w * 4);
  for (let x = 0; x < changed.w; x += 1) {
    const amount = coverage[y * changed.w + x]!;
    if (amount === 0) continue;
    const to = (y * changed.w + x) * 4, from = fromRow + x * 4;
    const over = seen ? amount * seen.data[from + 3]! / 255 : amount;
    if (seen && !keepsAlpha) {
      if (over === 0) continue;
      const under = output[to + 3]! / 255 * (1 - over);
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
  filled: Uint8ClampedArray, signal?: AbortSignal, isLive?: () => boolean,
): Promise<{ output: Uint8Array; rect: RectShape } | null> {
  const output = new Uint8Array(prepared.changed.w * prepared.changed.h * 4);
  const slice = createSliceYielder(signal, isLive);
  if (!(await forRowsAsync(0, prepared.changed.h, (y) => applySelectionFillRow(prepared, filled, output, y), slice.check))) return null;
  return slice.alive() ? { output, rect: prepared.changed } : null;
}

export type InteractiveSelectionFillReady =
  /** `other`: the same pixels filled the other way (selectionFillWorkerHost.ts), where there are two; `rest` as there. */
  | { readonly ok: true; readonly result: { output: Uint8Array; rect: RectShape }; readonly other: Uint8Array | null; readonly rest: RestOfThing | null | undefined; readonly backupId: string }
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
    | { readonly kind: 'ok'; readonly pixels: Uint8ClampedArray; readonly other?: Uint8ClampedArray; readonly rest?: RestOfThing | null; readonly hole?: Uint8Array }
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
  const laid = filled.hole ? widerCoverage(prepared, filled.hole) : prepared;
  const result = await applySelectionFillAsync(laid, filled.pixels, steps.signal, steps.isLive);
  const other = filled.other ? (await applySelectionFillAsync(laid, filled.other, steps.signal, steps.isLive))?.output ?? null : null;
  steps.assertActive();
  if (!result || steps.signal.aborted || !steps.isLive()) return cancelled();
  const backupId = steps.stageBackup();
  try {
    await steps.waitGpu();
  } catch {
    steps.disposeBackup(backupId);
    return steps.signal.aborted || !steps.isLive() ? cancelled() : { ok: false, ...skipUnreadable().skip };
  }
  try {
    steps.assertActive();
  } catch (error) {
    steps.disposeBackup(backupId);
    throw error;
  }
  if (steps.signal.aborted || !steps.isLive()) { steps.disposeBackup(backupId); return cancelled(); }
  return { ok: true, result, other, rest: filled.rest, backupId };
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
 * Captures before/after Undo tiles asynchronously in 8-tile PBO batches so 24–48 MP fills never block
 * the main thread with a synchronous `gl.readPixels`, while registering a pending raster commit so
 * Undo, tab switches, saves, or the next stroke flush it immediately if needed.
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
  const pending: TileCaptureRect[][] = [];
  for (let i = 0; i < rects.length; i += 8) pending.push(rects.slice(i, i + 8));
  const total = pending.length;
  const inFlight: Array<{ rects: TileCaptureRect[]; capture: AsyncRawTextureTilePairCapture }> = [];
  let finished = 0, stopped = false;
  const cancelAll = () => { stopped = true; pending.length = 0; for (const entry of inFlight.splice(0)) entry.capture.cancel(); };
  const fillWindow = (): boolean => {
    try {
      while (!stopped && inFlight.length < 24 && pending.length > 0) {
        const batch = pending.shift()!;
        const capture = bridge.beginCaptureDrawableTilePairAsync!(layerId, 'layer', backupId, layerId, batch, captureOptions);
        if (!capture) { cancelAll(); return false; }
        inFlight.push({ rects: batch, capture });
      }
      return true;
    } catch { cancelAll(); return false; }
  };
  if (!fillWindow()) { publish(fallbackSyncPlan()); return Promise.resolve(); }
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
    } catch { batch.capture.cancel(); next = { status: 'unavailable' }; }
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
    let settled = false, timer: ReturnType<typeof setTimeout> | null = null;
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
      if (live && !ready) { timer = setTimeout(() => settle(false), 4); return; }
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
