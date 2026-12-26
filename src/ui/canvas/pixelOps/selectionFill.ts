import type { ReadbackPixels } from '@/engine/Compositor';
import type { NotificationAction } from '@/lib/platform/notifications';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/textureFill';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape, Selection } from '@/model/Selection';
import type { ToastTone } from '@/ui/canvas/CanvasActionsContext';
import { PIXEL_EDIT_FAILURE_COPY } from '@/ui/canvas/pixelEditFailureCopy';

import { canvasRows, selectionSourceRect, selectionValue } from './coverage';
import type { SelectionFillKind } from './selectionFillWorkerProtocol';

/** Below this alpha a pixel's colour says little, so it is not copied from unless nothing more solid is around. */
const SOLID_ALPHA = 250;
/** Less coverage than this cannot change a byte. */
const LEAST_COVERAGE = 0.5 / 255;

export interface SelectionFillSkip {
  readonly skip: { readonly message: string; readonly tone: ToastTone; readonly action?: NotificationAction };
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
  /** The picture under and on this layer over `region`, when the fill was made from it because the layer is clear here. */
  readonly seen?: ReadbackPixels;
  /** The layer's transparent pixels are locked: colors change, transparency does not. */
  readonly keepsAlpha?: boolean;
}

/** Reads the picture as it shows up to the layer, in document pixels. */
export type SeenPixels = (rect: RectShape) => ReadbackPixels | null;

/** How much surround a fill of this size may look at: enough to find texture, never the whole of a large photo. */
export function selectionFillMargin(kind: SelectionFillKind, width: number, height: number, holePixels?: number): number {
  if (kind === 'smooth' || kind === 'strokes') return 64;
  // Thin elongated selections (cables, hairs, scratches) need surround proportional to thickness, not diagonal length.
  const span = holePixels && holePixels > 0
    ? Math.min(Math.max(width, height), Math.max(Math.min(width, height), Math.round(Math.sqrt(holePixels) * 1.4)))
    : Math.max(width, height);
  return Math.min(768, Math.max(64, Math.round(0.8 * span)));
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

/** Share of the pixels just outside the selection that are clear on the layer (or solid in the picture) before the picture is used. */
const MOSTLY = 0.75;
const RIM = 2;

/** How much of the rim just outside the selection is solid, 0 to 1; null when the selection has no outside. */
function solidRim(data: Uint8Array | Uint8ClampedArray, region: RectShape, changed: RectShape, coverage: Float32Array): number | null {
  const selected = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < changed.w && y < changed.h && coverage[y * changed.w + x]! > 0;
  let rim = 0, solid = 0;
  for (let y = -RIM; y < changed.h + RIM; y += 1) for (let x = -RIM; x < changed.w + RIM; x += 1) {
    const u = changed.x - region.x + x, v = changed.y - region.y + y;
    if (u < 0 || v < 0 || u >= region.w || v >= region.h || selected(x, y)) continue;
    if (!selected(x - RIM, y) && !selected(x + RIM, y) && !selected(x, y - RIM) && !selected(x, y + RIM)) continue;
    rim += 1;
    if (data[(v * region.w + u) * 4 + 3]! >= SOLID_ALPHA) solid += 1;
  }
  return rim === 0 ? null : solid / rim;
}

/**
 * The picture on the layer's own grid over `region`; clear where the layer reaches past the photo. Only places on the photo
 * are asked for: `seen` answers nothing at all when a corner lies outside, as one does on a turned or part-pixel layer.
 */
function seenOnLayer(layer: Layer, region: RectShape, photo: Pick<Selection, 'width' | 'height'>, seen: SeenPixels): ReadbackPixels | null {
  const mapPoint = prepareSourceToDocumentPoint(layer);
  const point = { x: 0, y: 0 };
  const places = new Int32Array(region.w * region.h * 2);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let y = 0, p = 0; y < region.h; y += 1) for (let x = 0; x < region.w; x += 1, p += 2) {
    const mapped = mapPoint(region.x + x + 0.5, region.y + y + 0.5, point);
    const u = mapped ? Math.floor(point.x) : -1, v = mapped ? Math.floor(point.y) : -1;
    const inside = u >= 0 && v >= 0 && u < photo.width && v < photo.height;
    places[p] = inside ? u : -1; places[p + 1] = v;
    if (!inside) continue;
    x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
  }
  if (x1 < x0) return null;
  const read = seen({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  if (!read) return null;
  const data = new Uint8Array(region.w * region.h * 4);
  for (let p = 0; p < places.length; p += 2) {
    const u = places[p]! - x0, v = places[p + 1]! - y0;
    if (u < 0 || v < 0 || u >= read.width || v >= read.height) continue;
    const from = (v * read.width + u) * 4;
    data.set(read.data.subarray(from, from + 4), p * 2);
  }
  return { data, width: region.w, height: region.h };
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
  let holePixels = 0;
  for (let y = 0; y < changed.h; y += 1) for (let x = 0; x < changed.w; x += 1) {
    if (strength[(changed.y - scan.y + y) * scan.w + changed.x - scan.x + x]! > 0) holePixels += 1;
  }
  const margin = selectionFillMargin(kind, changed.w, changed.h, holePixels);
  // A crop keeps what it cut away on the layer. Nobody sees it, so the fill does not take from it either.
  const canvas = selectionSourceRect(layer, width, height, { x: 0, y: 0, w: selection.width, h: selection.height }, 0.5)
    ?? { x: 0, y: 0, w: width, h: height };
  const rx = Math.max(canvas.x, x0 - margin), ry = Math.max(canvas.y, y0 - margin);
  const region = {
    x: rx, y: ry,
    w: Math.min(canvas.x + canvas.w, x1 + 1 + margin) - rx,
    h: Math.min(canvas.y + canvas.h, y1 + 1 + margin) - ry,
  };
  const original = regionPixels(source, region, width, height);
  if (!original) return { skip: { message: pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable), tone: 'error' } };
  // Every selected pixel lies in `changed`, inside the region just read.
  let opaque = 0;
  for (let y = 0; y < changed.h; y += 1) for (let x = 0; x < changed.w; x += 1) {
    if (strength[(changed.y - scan.y + y) * scan.w + changed.x - scan.x + x]! > 0
      && original.data[((changed.y - ry + y) * region.w + changed.x - rx + x) * 4 + 3]! > 0) opaque += 1;
  }
  if (opaque === 0 && lockedClear) return lockedClear;
  if (region.w < 3 || region.h < 3) return skip('Selection is too small for this fill.');
  const coverage = new Float32Array(changed.w * changed.h);
  for (let y = 0; y < changed.h; y += 1) {
    const from = (changed.y - scan.y + y) * scan.w + changed.x - scan.x;
    coverage.set(strength.subarray(from, from + changed.w), y * changed.w);
  }
  let seen: ReadbackPixels | undefined;
  if (seenPixels && (opaque === 0 || (solidRim(original.data, region, changed, coverage) ?? 1) <= 1 - MOSTLY)) {
    const picture = seenOnLayer(layer, region, selection, seenPixels);
    if (picture && (solidRim(picture.data, region, changed, coverage) ?? 0) >= MOSTLY) seen = picture;
  }
  if (opaque === 0 && !seen) return skip('The selected area is transparent, so there is nothing to fill.');

  const pixels = new Uint8ClampedArray((seen ?? original).data);
  const state = new Uint8Array(region.w * region.h);
  const onCanvas = canvasRows(layer, region, selection);
  const mark = (least: number): number => {
    let known = 0;
    for (let y = 0, p = 0; y < region.h; y += 1) for (let x = 0; x < region.w; x += 1, p += 1) {
      const shown = !onCanvas || (x >= onCanvas[y * 2]! && x < onCanvas[y * 2 + 1]!);
      state[p] = shown && pixels[p * 4 + 3]! >= least ? FILL_KNOWN : FILL_IGNORED;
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
  return { kind, region, original, pixels, state, coverage, changed, ...(seen ? { seen } : {}), ...(layer.transparencyLocked ? { keepsAlpha: true } : {}) };
}

/**
 * The pixels of `changed` with the fill laid in by selection strength, packed row by row. Every pixel outside the
 * selection is unchanged, and so is alpha, unless the fill was made from the picture: then it is laid over the layer,
 * or on what the layer already holds when its transparent pixels are locked.
 */
export function applySelectionFill(
  prepared: Pick<PreparedSelectionFill, 'region' | 'original' | 'coverage' | 'changed' | 'seen' | 'keepsAlpha'>, filled: Uint8ClampedArray,
): { output: Uint8Array; rect: RectShape } {
  const { region, original, coverage, changed, seen, keepsAlpha } = prepared;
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
  return { output, rect: changed };
}
