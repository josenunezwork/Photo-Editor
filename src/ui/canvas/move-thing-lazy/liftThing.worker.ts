import type { ReadbackPixels } from '@/engine/Compositor';
import { linearToSrgb, srgbToLinear } from '@/lib/color/color';
import { dilate } from '@/lib/marketplace/morphology';
import { enlargeMask, ensureFeatheredAreaMask } from '@/lib/selection/areaMaskFeather';
import type { RectShape } from '@/model/Selection';
import type { CutThing, PhotoPixels, PixelBox } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto.worker';

import { darkBesideIn, FAINT, shadePlace, shadowIn, type Cells, type MayBeShadow } from './thingShadow';

/** Per-pixel fill role matching `FILL_KNOWN`, `FILL_HOLE`, `FILL_IGNORED` in `textureFill.ts` without pulling WASM fill code into this worker. */
const FILL_KNOWN = 0, FILL_HOLE = 1, FILL_IGNORED = 2;

/** Over how much of its own length a shadow fades that the photo's edge cuts off. */
const FADE = 0.15;
/** Less than this much of a pixel is not seen. */
const SEEN = 0.02;
/** Below this alpha a pixel's color says little, matching selectionFill.ts. */
const SOLID_ALPHA = 250;
/** Less coverage than this cannot change a byte, matching selectionFill.ts. */
const LEAST_COVERAGE = 0.5 / 255;

const LINEAR = Float32Array.from({ length: 256 }, (_, code) => srgbToLinear(code / 255));

/** Same surround rule as `selectionFillMargin('texture', w, h)` (selectionFill.ts imports the store, so the worker cannot). */
const fillMargin = (w: number, h: number): number => Math.min(768, Math.max(64, Math.round(0.8 * Math.max(w, h))));

export interface PreparedGroundFill {
  readonly kind: 'texture';
  readonly region: RectShape;
  readonly pixels: Uint8ClampedArray<ArrayBuffer>;
  readonly state: Uint8Array<ArrayBuffer>;
}

export interface TrimmedLayerPixels {
  readonly box: PixelBox;
  readonly data: Uint8Array<ArrayBuffer>;
}

export type LiftThingRequest =
  | {
      readonly kind: 'beside';
      readonly source: PhotoPixels;
      readonly cut: CutThing;
      readonly documentSize: { readonly width: number; readonly height: number };
      readonly rim: number;
    }
  | { readonly kind: 'setup'; readonly pixels: ReadbackPixels }
  | { readonly kind: 'shadow'; readonly filled: Uint8ClampedArray | null }
  | { readonly kind: 'finish'; readonly filled: Uint8ClampedArray };

export type LiftThingReply =
  | { readonly kind: 'region'; readonly place: PixelBox; readonly round: PixelBox }
  | { readonly kind: 'first'; readonly prepared: PreparedGroundFill }
  | { readonly kind: 'full'; readonly prepared: PreparedGroundFill }
  | { readonly kind: 'done'; readonly behind: TrimmedLayerPixels; readonly thing: TrimmedLayerPixels }
  | { readonly kind: 'none' }
  | { readonly kind: 'failed' };

interface FillMeta {
  readonly region: RectShape;
  readonly changed: RectShape;
  readonly coverage: Float32Array;
}

export interface LiftThingWorkerState {
  pixels: ReadbackPixels | null;
  cut: CutThing | null;
  beside: MayBeShadow | null;
  place: PixelBox | null;
  here: PixelBox | null;
  documentSize: { readonly width: number; readonly height: number } | null;
  cells: Cells | null;
  rim: number;
  factor: number;
  own: Float32Array | null;
  covered: Uint8Array | null;
  dark: Uint8Array | null;
  small: { readonly pixels: ReadbackPixels; readonly place: PixelBox } | null;
  firstMeta: FillMeta | null;
  shadowStrength: Float32Array | undefined;
  fullTaken: Float32Array | null;
  fullMeta: FillMeta | null;
}

export function createLiftThingWorkerState(): LiftThingWorkerState {
  return {
    pixels: null, cut: null, beside: null, place: null, here: null, documentSize: null, cells: null,
    rim: 2, factor: 1, own: null, covered: null, dark: null, small: null, firstMeta: null,
    shadowStrength: undefined, fullTaken: null, fullMeta: null,
  };
}

const workerState = createLiftThingWorkerState();

function widened({ h, w, x, y }: PixelBox, room: number, { height, width }: { readonly width: number; readonly height: number }): PixelBox {
  const left = Math.max(0, x - room), top = Math.max(0, y - room);
  return { x: left, y: top, w: Math.min(width, x + w + room) - left, h: Math.min(height, y + h + room) - top };
}

function boxOf(width: number, height: number, holds: (at: number) => boolean): PixelBox | null {
  let left = width, right = -1, top = height, foot = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (holds(y * width + x)) {
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); foot = Math.max(foot, y);
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: foot - top + 1 };
}

function partOf({ data, width }: Pick<ReadbackPixels, 'data' | 'width'>, { h, w, x, y }: PixelBox): Uint8Array<ArrayBuffer> {
  const part = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row += 1) part.set(data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), row * w * 4);
  return part;
}

/** Shrinks `before` and `taken` (at `place` inside `before`) by whole `factor`: mean colors per block, and max coverage so any covered pixel puts the block in the hole. */
export function shrunkForShadow(
  before: ReadbackPixels, taken: Float32Array, place: PixelBox, factor: number,
): { readonly pixels: ReadbackPixels; readonly taken: Float32Array; readonly place: PixelBox } {
  const ox = place.x % factor, oy = place.y % factor;
  const sw = Math.ceil((before.width - ox) / factor), sh = Math.ceil((before.height - oy) / factor);
  const smallPlace: PixelBox = {
    x: (place.x - ox) / factor,
    y: (place.y - oy) / factor,
    w: Math.ceil(place.w / factor),
    h: Math.ceil(place.h / factor),
  };
  const data = new Uint8Array(sw * sh * 4);
  const src = before.data, srcW = before.width, srcH = before.height;
  for (let sy = 0; sy < sh; sy += 1) {
    const y0 = oy + sy * factor, y1 = Math.min(srcH, y0 + factor);
    for (let sx = 0; sx < sw; sx += 1) {
      const x0 = ox + sx * factor, x1 = Math.min(srcW, x0 + factor);
      let r = 0, g = 0, b = 0, a = 0, count = 0;
      for (let y = y0; y < y1; y += 1) {
        const row = y * srcW;
        for (let x = x0; x < x1; x += 1) {
          const p = (row + x) * 4;
          r += src[p]!; g += src[p + 1]!; b += src[p + 2]!; a += src[p + 3]!;
          count += 1;
        }
      }
      const dp = (sy * sw + sx) * 4;
      data[dp] = Math.round(r / count);
      data[dp + 1] = Math.round(g / count);
      data[dp + 2] = Math.round(b / count);
      data[dp + 3] = Math.round(a / count);
    }
  }
  const smallTaken = new Float32Array(smallPlace.w * smallPlace.h);
  for (let dy = 0; dy < smallPlace.h; dy += 1) {
    const y0 = dy * factor, y1 = Math.min(place.h, y0 + factor);
    for (let dx = 0; dx < smallPlace.w; dx += 1) {
      const x0 = dx * factor, x1 = Math.min(place.w, x0 + factor);
      let most = 0;
      for (let y = y0; y < y1; y += 1) {
        const row = y * place.w;
        for (let x = x0; x < x1; x += 1) {
          const share = taken[row + x]!;
          if (share > most) most = share;
        }
      }
      smallTaken[dy * smallPlace.w + dx] = most;
    }
  }
  return { pixels: { width: sw, height: sh, data }, taken: smallTaken, place: smallPlace };
}

/** Prepares `selectionFill.worker` buffers for an axis-aligned photo crop and a mask over `place`, matching `prepareSelectionFill`. */
export function prepareGroundFill(
  before: ReadbackPixels, taken: Float32Array, place: PixelBox,
): { readonly work: PreparedGroundFill; readonly meta: FillMeta } | null {
  const { width, height, data: src } = before;
  let x0 = place.w, y0 = place.h, x1 = -1, y1 = -1;
  for (let y = 0; y < place.h; y += 1) {
    const row = y * place.w;
    for (let x = 0; x < place.w; x += 1) {
      const v = taken[row + x]!;
      if (Number.isFinite(v) && v > LEAST_COVERAGE) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0) return null;
  const changed: RectShape = { x: place.x + x0, y: place.y + y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  const margin = fillMargin(changed.w, changed.h);
  const rx = Math.max(0, changed.x - margin), ry = Math.max(0, changed.y - margin);
  const region: RectShape = {
    x: rx, y: ry,
    w: Math.min(width, changed.x + changed.w + margin) - rx,
    h: Math.min(height, changed.y + changed.h + margin) - ry,
  };
  if (region.w < 3 || region.h < 3) return null;

  const pixels = new Uint8ClampedArray(region.w * region.h * 4);
  for (let y = 0; y < region.h; y += 1) {
    const from = ((ry + y) * width + rx) * 4;
    pixels.set(src.subarray(from, from + region.w * 4), y * region.w * 4);
  }
  const coverage = new Float32Array(changed.w * changed.h);
  let opaque = 0;
  for (let y = 0; y < changed.h; y += 1) {
    const takenRow = (y0 + y) * place.w + x0;
    const pixRow = (changed.y - ry + y) * region.w + changed.x - rx;
    const covRow = y * changed.w;
    for (let x = 0; x < changed.w; x += 1) {
      const raw = taken[takenRow + x]!;
      const share = Number.isFinite(raw) && raw > LEAST_COVERAGE ? Math.min(1, raw) : 0;
      coverage[covRow + x] = share;
      if (share > 0 && pixels[(pixRow + x) * 4 + 3]! > 0) opaque += 1;
    }
  }
  if (opaque === 0) return null;

  const state = new Uint8Array(region.w * region.h);
  const mark = (least: number): number => {
    let known = 0;
    for (let p = 0; p < state.length; p += 1) state[p] = pixels[p * 4 + 3]! >= least ? FILL_KNOWN : FILL_IGNORED;
    for (let y = 0; y < changed.h; y += 1) {
      const covRow = y * changed.w;
      const regRow = (changed.y - ry + y) * region.w + changed.x - rx;
      for (let x = 0; x < changed.w; x += 1) {
        if (coverage[covRow + x] === 0) continue;
        const p = regRow + x;
        state[p] = pixels[p * 4 + 3] === 0 ? FILL_IGNORED : FILL_HOLE;
      }
    }
    for (let p = 0; p < state.length; p += 1) if (state[p] === FILL_KNOWN) known += 1;
    return known;
  };
  if (mark(SOLID_ALPHA) === 0 && mark(1) === 0) return null;

  return { work: { kind: 'texture', region, pixels, state }, meta: { region, changed, coverage } };
}

/** Blends the worker's filled pixels into `before` over `place`, matching `applySelectionFill` plus the opaque-hole guard. */
export function applyGroundFill(
  before: ReadbackPixels, place: PixelBox, meta: FillMeta, filled: Uint8ClampedArray,
): Uint8Array<ArrayBuffer> | null {
  const { changed, coverage, region } = meta;
  for (let y = 0; y < changed.h; y += 1) {
    const covRow = y * changed.w;
    const srcRow = (changed.y + y) * before.width + changed.x;
    for (let x = 0; x < changed.w; x += 1) {
      if (coverage[covRow + x]! > 0 && before.data[(srcRow + x) * 4 + 3]! !== 255) return null;
    }
  }
  const ground = partOf(before, place);
  for (let y = 0; y < changed.h; y += 1) {
    const covRow = y * changed.w;
    const fillRow = (changed.y - region.y + y) * region.w + changed.x - region.x;
    const dstRow = (changed.y - place.y + y) * place.w + changed.x - place.x;
    for (let x = 0; x < changed.w; x += 1) {
      const amount = coverage[covRow + x]!;
      if (amount === 0) continue;
      const from = (fillRow + x) * 4, to = (dstRow + x) * 4;
      const keep = 1 - amount;
      ground[to] = Math.round(ground[to]! * keep + filled[from]! * amount);
      ground[to + 1] = Math.round(ground[to + 1]! * keep + filled[from + 1]! * amount);
      ground[to + 2] = Math.round(ground[to + 2]! * keep + filled[from + 2]! * amount);
    }
  }
  return ground;
}

/** The thing over its own shadow, which goes with it: black, and as strong as `shadow` tells (0 to 1). */
function thingWithShadow(
  { h, w, x: left, y: top }: PixelBox, whole: { readonly width: number; readonly height: number }, cut: CutThing, shadow: Float32Array | undefined,
): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(w * h * 4), own = new Int32Array(w * h).fill(-1);
  for (let y = 0; y < cut.height; y += 1) for (let x = 0; x < cut.width; x += 1) own[(y + cut.at.y - top) * w + x + cut.at.x - left] = y * cut.width + x;
  // A shadow that ran out of the photo fades there, or its cut end would lie in the picture as a straight edge.
  const cutOff = { left: left === 0, right: left + w === whole.width, top: top === 0, foot: top + h === whole.height }, fade = Math.max(w, h) * FADE;
  for (let i = 0; i < own.length; i += 1) {
    const x = i % w, y = (i - x) / w, over = own[i]! < 0 ? 0 : cut.mask[own[i]!]!;
    const inside = Math.min(cutOff.left ? x : Infinity, cutOff.right ? w - 1 - x : Infinity, cutOff.top ? y : Infinity, cutOff.foot ? h - 1 - y : Infinity);
    const alpha = over + (shadow?.[i] ?? 0) * Math.min(1, inside / fade) * (1 - over);
    if (alpha <= 0) continue;
    for (let c = 0; over > 0 && c < 3; c += 1) {
      const color = cut.data[own[i]! * 4 + c]!;
      out[i * 4 + c] = alpha === over ? color : Math.round(255 * linearToSrgb((LINEAR[color]! * over) / alpha));
    }
    out[i * 4 + 3] = Math.round(alpha * 255);
  }
  return out;
}

function prepareFull(state: LiftThingWorkerState, shade: Uint8Array | null): { readonly reply: LiftThingReply; readonly transfer: ArrayBuffer[] } {
  const { pixels, here, cells, own } = state;
  if (!pixels || !here || !cells || !own) return { reply: { kind: 'none' }, transfer: [] };
  const around = shade && shadePlace(shade, cells);
  if (around) for (let i = 0; i < own.length; i += 1) if (around[i]! > own[i]!) own[i] = around[i]!;
  const full = prepareGroundFill(pixels, own, here);
  state.own = null;
  state.covered = null;
  state.dark = null;
  if (!full) return { reply: { kind: 'none' }, transfer: [] };
  state.fullTaken = own;
  state.fullMeta = full.meta;
  return { reply: { kind: 'full', prepared: full.work }, transfer: [full.work.pixels.buffer, full.work.state.buffer] };
}

export function handleLiftThingRequest(
  request: LiftThingRequest,
  state: LiftThingWorkerState = workerState,
): { readonly reply: LiftThingReply; readonly transfer: ArrayBuffer[] } {
  if (request.kind === 'beside') {
    const { source, cut, documentSize, rim } = request;
    const beside = darkBesideIn(source, cut, documentSize.width);
    const zoom = beside?.zoom ?? 1, found = beside && boxOf(beside.width, beside.height, (i) => beside.mask[i]! > 0);
    const left = Math.min(cut.at.x, found ? Math.floor(found.x * zoom) : Infinity), top = Math.min(cut.at.y, found ? Math.floor(found.y * zoom) : Infinity);
    const right = Math.max(cut.at.x + cut.width, found ? Math.ceil((found.x + found.w) * zoom) : 0), foot = Math.max(cut.at.y + cut.height, found ? Math.ceil((found.y + found.h) * zoom) : 0);
    const place = widened({ x: left, y: top, w: right - left, h: foot - top }, Math.max(rim * 3, Math.ceil(FAINT * zoom)), documentSize), { h, w } = place;
    const cells: Cells = { columns: Math.max(1, Math.round(w / zoom)), rows: Math.max(1, Math.round(h / zoom)), w, h };
    const round = widened(place, fillMargin(w, h), documentSize);
    const here: PixelBox = { ...place, x: place.x - round.x, y: place.y - round.y };
    Object.assign(state, {
      ...createLiftThingWorkerState(),
      cut, beside, place, here, documentSize, cells, rim, factor: Math.max(1, Math.floor(zoom)),
    });
    return { reply: { kind: 'region', place, round }, transfer: [] };
  }

  if (request.kind === 'setup') {
    const { cut, beside, place, here, cells, rim, factor } = state;
    if (!cut || !place || !here || !cells) return { reply: { kind: 'none' }, transfer: [] };
    const { pixels } = request, { h, w } = place, { columns, rows } = cells;
    const thing = new Uint8Array(w * h), covered = new Uint8Array(columns * rows);
    for (let y = 0; y < cut.height; y += 1) for (let x = 0; x < cut.width; x += 1) if (cut.mask[y * cut.width + x]! > SEEN) {
      const px = x + cut.at.x - place.x, py = y + cut.at.y - place.y;
      thing[py * w + px] = 1;
      covered[Math.floor((py * rows) / h) * columns + Math.floor((px * columns) / w)] = 1;
    }
    const dark = beside ? covered.map((_, i) => {
      const column = i % columns;
      const x = Math.floor((place.x + ((column + 0.5) * w) / columns) / beside.zoom);
      const y = Math.floor((place.y + (((i - column) / columns + 0.5) * h) / rows) / beside.zoom);
      return beside.mask[Math.min(beside.height - 1, y) * beside.width + Math.min(beside.width - 1, x)]!;
    }) : null;
    const own = ensureFeatheredAreaMask(new Float32Array(dilate(thing, w, h, rim * 2)), w, h, { featherRadiusPx: rim });
    state.pixels = pixels;
    state.beside = null;
    state.own = own;
    state.covered = covered;
    state.dark = dark;
    if (dark) {
      const small = factor > 1 ? shrunkForShadow(pixels, own, here, factor) : { pixels, taken: own, place: here };
      const around = shadePlace(dark, { columns: cells.columns, rows: cells.rows, w: small.place.w, h: small.place.h });
      const firstTaken = small.taken.map((share, i) => Math.max(share, around[i]!));
      const first = prepareGroundFill(small.pixels, firstTaken, small.place);
      if (first) {
        state.small = { pixels: small.pixels, place: small.place };
        state.firstMeta = first.meta;
        return { reply: { kind: 'first', prepared: first.work }, transfer: [first.work.pixels.buffer, first.work.state.buffer] };
      }
    }
    return prepareFull(state, null);
  }

  if (request.kind === 'shadow') {
    const { dark, covered, cells, place, small, firstMeta } = state;
    let shadowMask: Uint8Array | null = null;
    if (request.filled && dark && covered && cells && place && small && firstMeta) {
      const bare = applyGroundFill(small.pixels, small.place, firstMeta, request.filled);
      const smallCells: Cells = { columns: cells.columns, rows: cells.rows, w: small.place.w, h: small.place.h };
      const found = bare && shadowIn(dark, covered, partOf(small.pixels, small.place), bare, smallCells);
      if (found) {
        state.shadowStrength = enlargeMask(found.strength, cells.columns, cells.rows, place.w, place.h);
        shadowMask = found.mask;
      }
    }
    state.small = null;
    state.firstMeta = null;
    return prepareFull(state, shadowMask);
  }

  const { pixels, here, place, documentSize, cut, fullTaken, fullMeta, shadowStrength } = state;
  if (!pixels || !here || !place || !documentSize || !cut || !fullTaken || !fullMeta) return { reply: { kind: 'none' }, transfer: [] };
  const ground = applyGroundFill(pixels, here, fullMeta, request.filled);
  if (!ground) return { reply: { kind: 'none' }, transfer: [] };
  for (let i = 0; i < fullTaken.length; i += 1) if (!fullTaken[i]) ground[i * 4 + 3] = 0;
  const moved = thingWithShadow(place, documentSize, cut, shadowStrength);
  const { h, w } = place;
  const trim = (data: Uint8Array): TrimmedLayerPixels => {
    const seen = boxOf(w, h, (i) => data[i * 4 + 3]! > 255 * SEEN) ?? { x: 0, y: 0, w, h };
    return { box: seen, data: partOf({ data, width: w }, seen) };
  };
  const behind = trim(ground), thing = trim(moved);
  Object.assign(state, createLiftThingWorkerState());
  return { reply: { kind: 'done', behind, thing }, transfer: [behind.data.buffer, thing.data.buffer] };
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  const scope = self as unknown as {
    onmessage: ((event: MessageEvent<LiftThingRequest>) => void) | null;
    postMessage: (message: LiftThingReply, transfer?: Transferable[]) => void;
  };
  scope.onmessage = ({ data }) => {
    try {
      const { reply, transfer } = handleLiftThingRequest(data);
      scope.postMessage(reply, transfer);
    } catch {
      scope.postMessage({ kind: 'failed' });
    }
  };
}
