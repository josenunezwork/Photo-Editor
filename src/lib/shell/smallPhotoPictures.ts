import type { DraftThumbnailSampler, ReadbackPixels } from '@/engine/Compositor';
import type { LookPhotoAdaptation, OpPreset, OpPresetNode } from '@/engine/ops/presets';
import { createAdjustmentNode, opFindsItsArea } from '@/engine/ops/registry';
import {
  createLayerBlendPreview,
  documentForLayerBlendPreview,
  isTransientRenderRevision,
  nextTransientRenderRevision,
} from '@/lib/layer/layerBlendPreview';
// Not from subjectPhotoKey: that file loads with the subject selection tool, which is not stored for offline use.
import { photoLayerRevisions, subjectPhotoModelKey, type SubjectPhotoRenderer } from '@/lib/selection/photoModelKey';
import { addAdjustments } from '@/model/AdjustmentArea';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { BlendMode } from '@/model/types';

import { yieldToAskInput } from './askIdleScheduler';
import { loadLookPhotoAdaptation, measureLookPhoto } from './lookPhotoAdaptationLoader';
import { createLookPresetPreview, documentForLookPresetPreview } from './lookPresetPreview';

/** What the canvas lends the UI for small pictures: its renderer, and whether a hand is on the photo. */
export interface SmallPhotoSource {
  readonly renderer: SubjectPhotoRenderer & {
    createDraftThumbnailSampler(document: Document, longEdge: number): DraftThumbnailSampler | null;
    /** The photo itself, as a Look is fitted to it. */
    captureCompositeSample?(document: Document, maxEdge: number, averaged?: boolean): ReadbackPixels;
  };
  /** A stroke, drag or unfinished edit is live, so pictures wait. */
  readonly isBusy: () => boolean;
  /** Ends when the graphics card has the photo: drawing before that holds the window still. */
  readonly caughtUp?: (signal: AbortSignal) => Promise<void>;
}

/** One change to show on the photo. `key` is the caller's own name for the tile and never reaches the cache. */
export type SmallPhotoVariant =
  | { readonly key: string; readonly kind: 'look'; readonly preset: OpPreset; /** 0..1, for the Looks grid: see LookPresetPreviewRequest. */ readonly strength?: number }
  | { readonly key: string; readonly kind: 'adjustment'; readonly type: OpPresetNode['type']; readonly params?: OpPresetNode['params'] }
  | { readonly key: string; readonly kind: 'blend'; readonly mode: BlendMode; /** Every layer that takes the mode; the active one alone when left out. */ readonly layerIds?: readonly string[] };

/** Straight-alpha sRGB bytes, rows top down, ready for `putImageData`. */
export type SmallPhotoPicture = ReadbackPixels;

export interface SmallPhotoRequest {
  readonly source: SmallPhotoSource;
  /** The committed document. A live preview's document is refused. */
  readonly document: Document;
  /** The active layer the variants change. */
  readonly layerId: string;
  readonly variants: readonly SmallPhotoVariant[];
  /** How many of `variants`, from the front, are on screen: all of those are drawn before any other. */
  readonly inView?: number;
  /** Longest side in device pixels, at most 256. */
  readonly longEdge: number;
  /** Abort it when the document, layer or tiles change: nothing is published after that. */
  readonly signal: AbortSignal;
  /** Cached pictures arrive before the call returns, the rest one by one. Null: this one cannot be drawn. */
  readonly onPicture: (key: string, picture: SmallPhotoPicture | null) => void;
}

/** `unavailable`: the photo is not ready on the GPU; asking again later may work. */
export type SmallPhotoOutcome = 'done' | 'cancelled' | 'unavailable';

const MAX_LONG_EDGE = 256;
const CACHE_MAX_BYTES = 24 * 1024 * 1024;
/**
 * These read the pixels right beside each one, so on a tile-sized copy every line and dot is many times too heavy: a
 * sketch of a 15 MP photo came out solid black. They are drawn on a larger copy and shrunk after.
 */
const NEIGHBOUR_OPS = new Set<OpPresetNode['type']>(['sketch', 'comic', 'dither', 'edge-detect', 'emboss', 'noise-rgb', 'noise-hsv', 'spread']);
const NEIGHBOUR_LONG_EDGE = 1024;
const IDLE_TIMEOUT_MS = 100;
const MAX_RESTARTS = 4;

interface PhotoState {
  readonly pictures: Map<string, SmallPhotoPicture | null>;
  bytes: number;
  adaptation?: LookPhotoAdaptation | null;
}

// Per renderer: a new one counts its source revisions from zero again, so its keys could name an older photo.
const caches = new WeakMap<object, Map<string, PhotoState>>();
const selectionTokens = new WeakMap<object, number>();
let nextSelectionToken = 1;
let turn: Promise<unknown> = Promise.resolve();

function selectionIdentity(selection: Selection | null): string | null {
  if (!selection) return null;
  let token = selectionTokens.get(selection.data);
  if (token === undefined) {
    token = nextSelectionToken++;
    selectionTokens.set(selection.data, token);
  }
  return [selection.id, token, selection.feather].join(':');
}

function photoStateKey({ document, layerId, longEdge, source }: SmallPhotoRequest): string {
  return [longEdge, layerId, subjectPhotoModelKey(document, selectionIdentity(document.selection)), photoLayerRevisions(document, source.renderer)].join('|');
}

function variantKey(variant: SmallPhotoVariant): string {
  if (variant.kind === 'look') return JSON.stringify(['look', variant.preset.id, variant.preset.nodes, variant.strength ?? null]);
  if (variant.kind === 'adjustment') return JSON.stringify(['adjustment', variant.type, variant.params ?? null]);
  return JSON.stringify(['blend', variant.mode, variant.layerIds ?? null]);
}

/** The photo's entry, moved to the newest end so the oldest photo state is dropped first. */
function openPhotoState(renderer: object, key: string): PhotoState {
  let cache = caches.get(renderer);
  if (!cache) caches.set(renderer, cache = new Map<string, PhotoState>());
  const state = cache.get(key) ?? { pictures: new Map(), bytes: 0 };
  cache.delete(key);
  cache.set(key, state);
  let bytes = 0;
  for (const held of cache.values()) bytes += held.bytes;
  for (const [oldKey, old] of cache) {
    if (bytes <= CACHE_MAX_BYTES || old === state) break;
    cache.delete(oldKey);
    bytes -= old.bytes;
  }
  return state;
}

function variantDocument(
  document: Document,
  layerId: string,
  variant: SmallPhotoVariant,
  adaptation: LookPhotoAdaptation | null,
): Document | null {
  const revision = nextTransientRenderRevision(0);
  if (variant.kind === 'blend') {
    const ids = variant.layerIds ?? [layerId];
    if (document.layers.every((layer) => !ids.includes(layer.id) || layer.blendMode === variant.mode)) return document;
    const preview = createLayerBlendPreview(document, variant.layerIds ?? layerId, variant.mode, revision);
    return preview && documentForLayerBlendPreview(document, preview);
  }
  // A Look leaves out a step fitted to one photo. This picture is of that photo, so it shows the step, over all of it.
  if (variant.kind === 'adjustment' && opFindsItsArea(variant.type)) {
    const node = createAdjustmentNode(variant.type);
    const added = addAdjustments(document, layerId, [{ ...node, params: { ...node.params, ...variant.params } }]);
    return added.ok ? { ...added.document, revision } : null;
  }
  const preset: OpPreset = variant.kind === 'look'
    ? variant.preset
    : { id: `adjustment:${variant.type}`, label: variant.type, nodes: [{ type: variant.type, params: variant.params }] };
  const preview = createLookPresetPreview(document, layerId, preset, revision, adaptation, variant.kind === 'look' ? variant.strength : undefined);
  const changed = documentForLookPresetPreview(document, preview);
  return changed === document ? null : changed;
}

function needsLargerCopy(variant: SmallPhotoVariant): boolean {
  if (variant.kind === 'blend') return false;
  return variant.kind === 'look' ? variant.preset.nodes.some(({ type }) => NEIGHBOUR_OPS.has(type)) : NEIGHBOUR_OPS.has(variant.type);
}

let linearOfByte: Float32Array | null = null;

/** Averages whole blocks of pixels in linear light, weighted by alpha, down to about `longEdge`. */
function shrink(picture: SmallPhotoPicture, longEdge: number): SmallPhotoPicture {
  const step = Math.floor(Math.max(picture.width, picture.height) / longEdge);
  if (step < 2) return picture;
  const toLinear = linearOfByte ??= Float32Array.from({ length: 256 }, (_, byte) => {
    const value = byte / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const toByte = (value: number) => Math.round(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055));
  const width = Math.max(1, Math.floor(picture.width / step));
  const height = Math.max(1, Math.floor(picture.height / step));
  const columns = Math.min(step, picture.width);
  const rows = Math.min(step, picture.height);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let red = 0, green = 0, blue = 0, alpha = 0;
      for (let row = 0; row < rows; row += 1) {
        let from = ((y * step + row) * picture.width + x * step) * 4;
        for (let column = 0; column < columns; column += 1, from += 4) {
          const weight = picture.data[from + 3]!;
          red += toLinear[picture.data[from]!]! * weight;
          green += toLinear[picture.data[from + 1]!]! * weight;
          blue += toLinear[picture.data[from + 2]!]! * weight;
          alpha += weight;
        }
      }
      if (alpha === 0) continue;
      const to = (y * width + x) * 4;
      data[to] = toByte(red / alpha);
      data[to + 1] = toByte(green / alpha);
      data[to + 2] = toByte(blue / alpha);
      data[to + 3] = Math.round(alpha / (rows * columns));
    }
  }
  return { width, height, data };
}

function whenIdle(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; signal.removeEventListener('abort', finish); resolve(); } };
    signal.addEventListener('abort', finish, { once: true });
    if (typeof requestIdleCallback === 'function') requestIdleCallback(finish, { timeout: IDLE_TIMEOUT_MS });
    else setTimeout(finish, 0);
  });
}

async function whenHandsOff({ signal, source }: Pick<SmallPhotoRequest, 'signal' | 'source'>): Promise<boolean> {
  if (signal.aborted) return false;
  await whenIdle(signal);
  if (signal.aborted) return false;
  await source.caughtUp?.(signal);
  while (!signal.aborted && source.isBusy()) await new Promise((resolve) => { setTimeout(resolve, 80); });
  return !signal.aborted;
}

async function sample(sampler: DraftThumbnailSampler, document: Document, signal: AbortSignal): Promise<SmallPhotoPicture | null> {
  return sampler.sampleAsync ? sampler.sampleAsync(document, signal) : sampler.sample(document);
}

type Drawn = SmallPhotoOutcome | 'restart';

/** One pass over the waiting tiles. Each sampler holds a copy of the photo as it was at `key`, so that is where its pictures are filed. */
async function drawBatch(request: SmallPhotoRequest, waiting: Map<string, SmallPhotoVariant>): Promise<Drawn> {
  const { document, layerId, longEdge, onPicture, signal, source } = request;
  const key = photoStateKey(request);
  const state = openPhotoState(source.renderer, key);
  const publish = (variant: SmallPhotoVariant, picture: SmallPhotoPicture | null) => {
    waiting.delete(variant.key);
    onPicture(variant.key, picture);
  };
  for (const variant of [...waiting.values()]) {
    const held = state.pictures.get(variantKey(variant));
    if (held !== undefined) publish(variant, held);
  }
  if (waiting.size === 0) return 'done';

  let hadMiss = false;
  const interrupted = (): Drawn | null => {
    if (signal.aborted) return 'cancelled';
    return source.isBusy() || photoStateKey(request) !== key ? 'restart' : null;
  };
  const drawOn = async (copyEdge: number, tiles: readonly SmallPhotoVariant[]): Promise<Drawn> => {
    // Here and not only before the turn: a photo that has just come to the front gives the card more to draw meanwhile.
    await source.caughtUp?.(signal);
    const late = interrupted();
    if (late) return late;
    const sampler = source.renderer.createDraftThumbnailSampler(document, copyEdge);
    if (!sampler) return 'unavailable';
    try {
      if (state.adaptation === undefined && tiles.some(({ kind }) => kind === 'look')) {
        const plain = await sample(sampler, document, signal);
        const stop = interrupted();
        if (stop) return stop;
        if (!plain) return 'unavailable';
        const maxEdge = Math.max(plain.width, plain.height);
        const adaptationSample = maxEdge > MAX_LONG_EDGE
          ? shrink(plain, Math.floor(maxEdge / Math.ceil(maxEdge / MAX_LONG_EDGE)))
          : plain;
        state.adaptation = measureLookPhoto(() => adaptationSample, { document, layerId });
      }
      for (const variant of tiles) {
        if (!(await yieldToAskInput(signal, { background: true }))) return 'cancelled';
        const before = interrupted();
        if (before) return before;
        const changed = variantDocument(document, layerId, variant, state.adaptation ?? null);
        let picture: SmallPhotoPicture | null = null;
        let transientMiss = false;
        try {
          const drawn = changed && await sample(sampler, changed, signal);
          if (changed && !drawn) transientMiss = true;
          picture = drawn && shrink(drawn, longEdge);
        } catch {
          // One effect that cannot be drawn small leaves its own tile with a name; the others go on.
        }
        const after = interrupted();
        if (after) return after;
        // A null sample (e.g. tab paging or an unsupported effect) stays in `waiting` at the back so healthy tiles
        // still render right away and the caller retries only the missed tile(s).
        if (transientMiss) {
          waiting.delete(variant.key);
          waiting.set(variant.key, variant);
          hadMiss = true;
          continue;
        }
        if (picture || !changed) state.pictures.set(variantKey(variant), picture);
        state.bytes += picture?.data.byteLength ?? 0;
        publish(variant, picture);
      }
      return 'done';
    } finally {
      sampler.dispose();
    }
  };

  const seen = new Set(request.variants.slice(0, request.inView).map(({ key: name }) => name));
  const tiles = [...waiting.values()];
  for (const part of [tiles.filter((variant) => seen.has(variant.key)), tiles.filter((variant) => !seen.has(variant.key))]) {
    for (const larger of [false, true]) {
      const group = part.filter((variant) => needsLargerCopy(variant) === larger);
      const drawn = group.length > 0 ? await drawOn(larger ? NEIGHBOUR_LONG_EDGE : longEdge, group) : 'done';
      if (drawn !== 'done') return drawn;
    }
  }
  return hadMiss ? 'unavailable' : 'done';
}

async function drawInTurn(request: SmallPhotoRequest, waiting: Map<string, SmallPhotoVariant>): Promise<SmallPhotoOutcome> {
  if (request.signal.aborted) return 'cancelled';
  await loadLookPhotoAdaptation().catch(() => undefined);
  for (let restarts = 0; restarts <= MAX_RESTARTS; restarts += 1) {
    if (!(await whenHandsOff(request))) return 'cancelled';
    const drawn = await drawBatch(request, waiting);
    if (drawn !== 'restart') return drawn;
  }
  return 'unavailable';
}

/** The layer by itself, whole and unturned, wearing its own adjustments; null when it cannot be drawn now. */
export function requestAdjustedLayerPicture({ document, layer, longEdge, signal, source }: {
  readonly document: Document;
  readonly layer: Layer;
  readonly longEdge: number;
  readonly signal: AbortSignal;
  readonly source: SmallPhotoSource;
}): Promise<SmallPhotoPicture | null> {
  const draw = async () => {
    if (!(await whenHandsOff({ signal, source }))) return null;
    const { w, h } = layerSourceSize(layer);
    const alone: Document = {
      ...document, width: w, height: h, selection: null, activeLayerId: layer.id, revision: nextTransientRenderRevision(0),
      layers: [{
        ...layer, parentId: null, visible: true, opacity: 1, blendMode: 'normal', blendIf: undefined, clipToBelow: false,
        offset: { x: 0, y: 0 }, size: { w, h }, sourceSize: { w, h }, rotation: 0, quad: undefined, hasMask: false, styles: [],
      }],
    };
    const larger = layer.effects.some((node) => node.enabled && NEIGHBOUR_OPS.has(node.type));
    const sampler = source.renderer.createDraftThumbnailSampler(alone, larger ? NEIGHBOUR_LONG_EDGE : longEdge);
    if (!sampler) return null;
    try {
      const drawn = await sample(sampler, alone, signal);
      return drawn && !signal.aborted ? shrink(drawn, longEdge) : null;
    } finally {
      sampler.dispose();
    }
  };
  const drawn = turn.then(draw).catch(() => null);
  turn = drawn;
  return drawn;
}

/**
 * Draws small pictures of the photo as it would look with each variant, off screen: no History, no store write, and the
 * canvas does not change. Batches take turns, one tile at a time between a person's inputs, and stop while a stroke or
 * drag is live. Sharpen, clarity and grain are only indicative at this size.
 */
export function requestSmallPhotoPictures(input: SmallPhotoRequest): Promise<SmallPhotoOutcome> {
  if (input.signal.aborted) return Promise.resolve('cancelled');
  if (isTransientRenderRevision(input.document.revision)) return Promise.resolve('unavailable');
  const request = { ...input, longEdge: Math.max(1, Math.min(MAX_LONG_EDGE, Math.round(input.longEdge))) };
  const waiting = new Map(request.variants.map((variant) => [variant.key, variant]));
  const held = caches.get(request.source.renderer)?.get(photoStateKey(request));
  if (held) {
    for (const variant of request.variants) {
      const picture = held.pictures.get(variantKey(variant));
      if (picture === undefined) continue;
      waiting.delete(variant.key);
      request.onPicture(variant.key, picture);
    }
  }
  if (waiting.size === 0) return Promise.resolve('done');
  const drawn = turn.then(() => drawInTurn(request, waiting)).catch((): SmallPhotoOutcome => 'unavailable');
  turn = drawn;
  return drawn;
}
