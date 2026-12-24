import type { DraftThumbnailSampler, ReadbackPixels } from '@/engine/Compositor';
import type { LookPhotoAdaptation, OpPreset, OpPresetNode } from '@/engine/ops/presets';
import {
  createLayerBlendPreview,
  documentForLayerBlendPreview,
  isTransientRenderRevision,
  nextTransientRenderRevision,
} from '@/lib/layer/layerBlendPreview';
import { subjectPhotoContentKey, type SubjectPhotoRenderer } from '@/lib/selection/subjectPhotoKey';
import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';
import type { BlendMode } from '@/model/types';

import { yieldToAskInput } from './askIdleScheduler';
import { loadLookPhotoAdaptation, measureLookPhoto } from './lookPhotoAdaptationLoader';
import { createLookPresetPreview, documentForLookPresetPreview } from './lookPresetPreview';

/** What the canvas lends the UI for small pictures: its renderer, and whether a hand is on the photo. */
export interface SmallPhotoSource {
  readonly renderer: SubjectPhotoRenderer & {
    createDraftThumbnailSampler(document: Document, longEdge: number): DraftThumbnailSampler | null;
  };
  /** A stroke, drag or unfinished edit is live, so pictures wait. */
  readonly isBusy: () => boolean;
}

/** One change to show on the photo. `key` is the caller's own name for the tile and never reaches the cache. */
export type SmallPhotoVariant =
  | { readonly key: string; readonly kind: 'look'; readonly preset: OpPreset; /** 0..1 */ readonly strength?: number }
  | { readonly key: string; readonly kind: 'adjustment'; readonly type: OpPresetNode['type']; readonly params?: OpPresetNode['params'] }
  | { readonly key: string; readonly kind: 'blend'; readonly mode: BlendMode };

/** Straight-alpha sRGB bytes, rows top down, ready for `putImageData`. */
export type SmallPhotoPicture = ReadbackPixels;

export interface SmallPhotoRequest {
  readonly source: SmallPhotoSource;
  /** The committed document. A live preview's document is refused. */
  readonly document: Document;
  /** The active layer the variants change. */
  readonly layerId: string;
  readonly variants: readonly SmallPhotoVariant[];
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
const IDLE_TIMEOUT_MS = 400;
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
  return [longEdge, layerId, subjectPhotoContentKey(document, source.renderer, selectionIdentity(document.selection))].join('|');
}

function variantKey(variant: SmallPhotoVariant): string {
  if (variant.kind === 'look') return JSON.stringify(['look', variant.preset.id, variant.preset.nodes, variant.strength ?? 1]);
  if (variant.kind === 'adjustment') return JSON.stringify(['adjustment', variant.type, variant.params ?? null]);
  return JSON.stringify(['blend', variant.mode]);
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
    const layer = document.layers.find((candidate) => candidate.id === layerId);
    if (layer?.blendMode === variant.mode) return document;
    const preview = createLayerBlendPreview(document, layerId, variant.mode, revision);
    return preview && documentForLayerBlendPreview(document, preview);
  }
  const preset: OpPreset = variant.kind === 'look'
    ? variant.preset
    : { id: `adjustment:${variant.type}`, label: variant.type, nodes: [{ type: variant.type, params: variant.params }] };
  const preview = createLookPresetPreview(document, layerId, preset, revision, adaptation, variant.kind === 'look' ? variant.strength : 1);
  const changed = documentForLookPresetPreview(document, preview);
  return changed === document ? null : changed;
}

function whenIdle(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: IDLE_TIMEOUT_MS });
    else setTimeout(resolve, 0);
  });
}

async function whenHandsOff({ signal, source }: SmallPhotoRequest): Promise<boolean> {
  await whenIdle();
  while (!signal.aborted && source.isBusy()) await new Promise((resolve) => { setTimeout(resolve, 80); });
  return !signal.aborted;
}

async function sample(sampler: DraftThumbnailSampler, document: Document, signal: AbortSignal): Promise<SmallPhotoPicture | null> {
  return sampler.sampleAsync ? sampler.sampleAsync(document, signal) : sampler.sample(document);
}

type Drawn = SmallPhotoOutcome | 'restart';

/** One sampler's worth of tiles. The sampler holds a copy of the photo as it was at `key`, so that is where its pictures are filed. */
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

  const sampler = source.renderer.createDraftThumbnailSampler(document, longEdge);
  if (!sampler) return 'unavailable';
  const interrupted = (): Drawn | null => {
    if (signal.aborted) return 'cancelled';
    return source.isBusy() || photoStateKey(request) !== key ? 'restart' : null;
  };
  try {
    if (state.adaptation === undefined && [...waiting.values()].some(({ kind }) => kind === 'look')) {
      const plain = await sample(sampler, document, signal);
      const stop = interrupted();
      if (stop) return stop;
      if (!plain) return 'unavailable';
      state.adaptation = measureLookPhoto(() => plain);
    }
    for (const variant of [...waiting.values()]) {
      if (!(await yieldToAskInput(signal, { background: true }))) return 'cancelled';
      const before = interrupted();
      if (before) return before;
      const changed = variantDocument(document, layerId, variant, state.adaptation ?? null);
      let picture: SmallPhotoPicture | null = null;
      try {
        picture = changed && await sample(sampler, changed, signal);
      } catch {
        // One effect that cannot be drawn small leaves its own tile with a name; the others go on.
      }
      const after = interrupted();
      if (after) return after;
      // A failed draw is not filed, so a later request tries it again; a change the photo refuses is.
      if (picture || !changed) state.pictures.set(variantKey(variant), picture);
      state.bytes += picture?.data.byteLength ?? 0;
      publish(variant, picture);
    }
    return 'done';
  } finally {
    sampler.dispose();
  }
}

async function drawInTurn(request: SmallPhotoRequest, waiting: Map<string, SmallPhotoVariant>): Promise<SmallPhotoOutcome> {
  await loadLookPhotoAdaptation().catch(() => undefined);
  for (let restarts = 0; restarts <= MAX_RESTARTS; restarts += 1) {
    if (!(await whenHandsOff(request))) return 'cancelled';
    const drawn = await drawBatch(request, waiting);
    if (drawn !== 'restart') return drawn;
  }
  return 'unavailable';
}

/**
 * Draws small pictures of the photo as it would look with each variant, off screen: no History, no store write, and the
 * canvas does not change. Batches take turns, one tile at a time between a person's inputs, and stop while a stroke or
 * drag is live. Radius effects (sharpen, clarity, grain) are only indicative at this size.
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
