import type { ReadbackPixels } from '@/engine/Compositor';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/textureFill';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape, Selection } from '@/model/Selection';
import type { ToastTone } from '@/ui/canvas/CanvasActionsContext';
import { PIXEL_EDIT_FAILURE_COPY } from '@/ui/canvas/pixelEditFailureCopy';

import { selectionSourceRect, selectionValue } from './coverage';
import type { SelectionFillKind } from './selectionFillWorkerProtocol';

/** Below this alpha a pixel's colour says little, so it is not copied from unless nothing more solid is around. */
const SOLID_ALPHA = 250;
/** Less coverage than this cannot change a byte. */
const LEAST_COVERAGE = 0.5 / 255;

export interface SelectionFillSkip {
  readonly skip: { readonly message: string; readonly tone: ToastTone };
}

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
}

/** How much surround a fill of this size may look at: enough to find texture, never the whole of a large photo. */
export function selectionFillMargin(kind: SelectionFillKind, width: number, height: number): number {
  return kind === 'smooth' ? 64 : Math.min(768, Math.max(64, Math.round(0.8 * Math.max(width, height))));
}

/**
 * Layer pixels for the fill: the whole layer, or a reader asked for just the region. A reader may answer with the
 * region or, when it cannot read a part, with the whole layer.
 */
export type SelectionFillSource = ReadbackPixels | ((region: RectShape) => ReadbackPixels | null);

function regionPixels(source: SelectionFillSource, region: RectShape, width: number, height: number): ReadbackPixels | null {
  const read = typeof source === 'function' ? source(region) : source;
  if (!read) return null;
  if (read.width === region.w && read.height === region.h && read.data.length === region.w * region.h * 4) return read;
  if (read.width !== width || read.height !== height || read.data.length !== width * height * 4) return null;
  const data = new Uint8Array(region.w * region.h * 4);
  for (let y = 0; y < region.h; y += 1) {
    const from = ((region.y + y) * width + region.x) * 4;
    data.set(read.data.subarray(from, from + region.w * 4), y * region.w * 4);
  }
  return { data, width: region.w, height: region.h };
}

/**
 * Reads only the selection plus its surround from the layer and marks what each pixel is to the fill. Every pixel the
 * selection touches at all is filled, so nothing the person is removing is ever copied from; a feathered edge then
 * blends by its own strength in `applySelectionFill`.
 */
export function prepareSelectionFill(
  layer: Layer, source: SelectionFillSource, selection: Selection, kind: SelectionFillKind,
): PreparedSelectionFill | SelectionFillSkip {
  const skip = (message: string): SelectionFillSkip => ({ skip: { message, tone: 'info' } });
  if (!selection.bounds) return skip('Make a selection first.');
  const { w: width, h: height } = layerSourceSize(layer);
  const scan = selectionSourceRect(layer, width, height, selection.bounds, 0.5);
  if (!scan || scan.w < 1 || scan.h < 1) return skip('The selection does not overlap the active layer.');
  const mapPoint = prepareSourceToDocumentPoint(layer);
  const point = { x: 0, y: 0 };
  const strength = new Float32Array(scan.w * scan.h);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < scan.h; y += 1) for (let x = 0; x < scan.w; x += 1) {
    if (!mapPoint(scan.x + x + 0.5, scan.y + y + 0.5, point)) continue;
    const value = selectionValue(selection, point.x, point.y);
    if (!(value > LEAST_COVERAGE)) continue;
    strength[y * scan.w + x] = Math.min(1, value);
    x0 = Math.min(x0, scan.x + x); x1 = Math.max(x1, scan.x + x);
    y0 = Math.min(y0, scan.y + y); y1 = Math.max(y1, scan.y + y);
  }
  if (x1 < x0) return skip('No selected pixels on the active layer.');

  const changed = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  const margin = selectionFillMargin(kind, changed.w, changed.h);
  const rx = Math.max(0, x0 - margin), ry = Math.max(0, y0 - margin);
  const region = { x: rx, y: ry, w: Math.min(width, x1 + 1 + margin) - rx, h: Math.min(height, y1 + 1 + margin) - ry };
  const original = regionPixels(source, region, width, height);
  if (!original) return { skip: { message: pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable), tone: 'error' } };
  // Every selected pixel lies in `changed`, inside the region just read.
  let opaque = 0;
  for (let y = 0; y < changed.h; y += 1) for (let x = 0; x < changed.w; x += 1) {
    if (strength[(changed.y - scan.y + y) * scan.w + changed.x - scan.x + x]! > 0
      && original.data[((changed.y - ry + y) * region.w + changed.x - rx + x) * 4 + 3]! > 0) opaque += 1;
  }
  if (opaque === 0) return skip('The selected area is transparent, so there is nothing to fill.');
  if (region.w < 3 || region.h < 3) return skip('Selection is too small for this fill.');

  const pixels = new Uint8ClampedArray(original.data);
  const coverage = new Float32Array(changed.w * changed.h);
  for (let y = 0; y < changed.h; y += 1) {
    const from = (changed.y - scan.y + y) * scan.w + changed.x - scan.x;
    coverage.set(strength.subarray(from, from + changed.w), y * changed.w);
  }
  const state = new Uint8Array(region.w * region.h);
  const mark = (least: number): number => {
    let known = 0;
    for (let p = 0; p < state.length; p += 1) {
      const alpha = pixels[p * 4 + 3]!;
      state[p] = alpha >= least ? FILL_KNOWN : FILL_IGNORED;
    }
    for (let y = 0; y < changed.h; y += 1) for (let x = 0; x < changed.w; x += 1) {
      if (coverage[y * changed.w + x] === 0) continue;
      const p = (changed.y - ry + y) * region.w + changed.x - rx + x;
      state[p] = pixels[p * 4 + 3] === 0 ? FILL_IGNORED : FILL_HOLE;
    }
    for (const value of state) if (value === FILL_KNOWN) known += 1;
    return known;
  };
  if (mark(SOLID_ALPHA) === 0 && mark(1) === 0) return skip('This fill needs surrounding pixels to sample from.');
  return { kind, region, original, pixels, state, coverage, changed };
}

/**
 * The pixels of `changed` with the fill laid in by selection strength, packed row by row. Alpha, and every pixel
 * outside the selection, is unchanged.
 */
export function applySelectionFill(
  prepared: Pick<PreparedSelectionFill, 'region' | 'original' | 'coverage' | 'changed'>, filled: Uint8ClampedArray,
): { output: Uint8Array; rect: RectShape } {
  const { region, original, coverage, changed } = prepared;
  const output = new Uint8Array(changed.w * changed.h * 4);
  for (let y = 0; y < changed.h; y += 1) {
    const from = ((changed.y - region.y + y) * region.w + changed.x - region.x) * 4;
    output.set(original.data.subarray(from, from + changed.w * 4), y * changed.w * 4);
  }
  for (let y = 0; y < changed.h; y += 1) for (let x = 0; x < changed.w; x += 1) {
    const amount = coverage[y * changed.w + x]!;
    if (amount === 0) continue;
    const to = (y * changed.w + x) * 4;
    const from = ((changed.y - region.y + y) * region.w + changed.x - region.x + x) * 4;
    for (let c = 0; c < 3; c += 1) output[to + c] = Math.round(output[to + c]! * (1 - amount) + filled[from + c]! * amount);
  }
  return { output, rect: changed };
}
