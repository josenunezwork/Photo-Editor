import type { Compositor } from '@/engine/Compositor';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import { useEditorStore } from '@/state/editorStore';
import type { DrawnLayer } from '@/state/slices/addFromAnotherPhoto';
import { createSelectionFillWorker, runSelectionFillWorker } from '@/ui/canvas/pixelOps/selectionFillWorkerFactory';
import { holdPhoto, type OtherPhoto } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto';

import LiftThingWorker from './liftThing.worker?worker';
import type { LiftThingReply, LiftThingRequest, TrimmedLayerPixels } from './liftThing.worker';

const COPY = { behind: 'Filled Place', step: 'Take a thing off the photo', thing: 'Moved Thing' } as const;

/** Long side of the picture a shadow is looked for in. */
const LOOK_EDGE = 1024;
/** How far round a thing its place is filled, as a share of the photo's long side: its rim has colored the ground there. */
const RIM = 0.002;

const ownsWholeBuffer = (view: ArrayBufferView | null | undefined): view is ArrayBufferView<ArrayBuffer> =>
  Boolean(view && view.buffer instanceof ArrayBuffer && view.byteOffset === 0 && view.byteLength === view.buffer.byteLength);

/** Whole buffers owned by `views`, deduplicated so `postMessage` hands them over without copying. */
function transferable(...views: readonly (ArrayBufferView | null | undefined)[]): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  for (const view of views) if (ownsWholeBuffer(view)) buffers.add(view.buffer);
  return [...buffers];
}

/** The open photo, held so that things can be found in it and cut out of it. */
export interface PhotoHere {
  readonly document: Document;
  /** What a thing is taken from: the picture in hand and all that lies below it. Words and shapes over it stay where they are. */
  readonly below: Document;
  /** Where in the stack, and in which group, the thing comes to lie. */
  readonly at: number;
  readonly parentId: string | null;
  readonly photo: OtherPhoto;
  readonly renderer: Compositor;
}

/** Null when there is no picture to take a thing from, or it cannot be read. */
export async function openPhotoHere(signal: AbortSignal): Promise<PhotoHere | null> {
  const id = useEditorStore.getState().document?.id;
  if (id) await awaitPendingFullResolutionUpgrade(id);
  const { document } = useEditorStore.getState(), canvas = shopReadyPort(), renderer = canvas?.renderer();
  if (!document || !canvas || !renderer) return null;
  const { height, layers, width } = document, inHand = layers.findIndex((layer) => layer.id === document.activeLayerId);
  const pictures = layers.flatMap((layer, index) => (layer.type === 'raster' && !layer.text && !layer.vector && layerHasVisibleAncestry(document, layer) ? [{ index, layer }] : []));
  const picture = (pictures.filter(({ index }) => index <= inHand).at(-1) ?? pictures.at(-1))?.layer;
  if (!picture) return null;
  const at = insertionIndexAboveClippingRun(layers, picture.id, picture.parentId);
  const below: Document = {
    ...document, selection: null, revision: nextTransientRenderRevision(document.revision),
    layers: layers.map((layer, index) => (index >= at && layer.type !== 'group' ? { ...layer, visible: false } : layer)),
  };
  const pixels = await renderer.readCompositeRegionPixelsSrgbAsync(below, { x: 0, y: 0, w: width, h: height }, signal);
  canvas.markDirty();
  if (!pixels) return null;
  const data = ownsWholeBuffer(pixels.data) ? new Uint8Array(pixels.data.buffer) : new Uint8Array(pixels.data);
  const aiMade = aiMadeIn(below), photo = await holdPhoto({ width, height, data }, { name: document.name, origin: aiMade ? { aiMade } : {} }, signal);
  return { document, below, at, parentId: picture.parentId, photo, renderer };
}

/** One short-lived worker per lift: holds the large pixel arrays off the page and stops at once when `signal` ends. */
function startLiftWorker(signal: AbortSignal): {
  readonly ask: (request: LiftThingRequest, transfer: ArrayBuffer[]) => Promise<LiftThingReply | null>;
  readonly close: () => void;
} | null {
  if (signal.aborted) return null;
  let worker: Worker;
  try { worker = new LiftThingWorker(); } catch { return null; }
  let closed = false;
  let pending: ((reply: LiftThingReply | null) => void) | null = null;
  const finish = (reply: LiftThingReply | null): void => { const resolve = pending; pending = null; resolve?.(reply); };
  const close = (): void => {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', close);
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
    finish(null);
  };
  signal.addEventListener('abort', close, { once: true });
  worker.onmessage = ({ data }: MessageEvent<LiftThingReply>) => finish(data);
  worker.onerror = () => close();
  worker.onmessageerror = () => close();
  return {
    close,
    ask: (request, transfer) => (closed || signal.aborted ? Promise.resolve(null) : new Promise((resolve) => {
      pending = resolve;
      try { worker.postMessage(request, transfer); } catch { close(); }
    })),
  };
}

/**
 * Takes what `mark` covers off the photo, in one step: the thing comes to lie on a layer of its own with its shadow, and
 * under it a layer with the place it leaves, filled. The photo itself stays as it is. False when nothing was changed.
 */
export async function liftThing({ at, below, document, parentId, photo, renderer }: PhotoHere, mark: Float32Array, signal: AbortSignal): Promise<boolean> {
  const cut = await photo.cut(mark);
  if (!cut || signal.aborted) return false;
  const { height, width } = document, rim = Math.max(2, Math.round(Math.max(width, height) * RIM));
  const source = photo.read(LOOK_EDGE);
  const helper = startLiftWorker(signal);
  if (!helper) return false;
  try {
    const region = await helper.ask(
      { kind: 'beside', source, cut, documentSize: { width, height }, rim },
      transferable(source.data, cut.data, cut.mask),
    );
    if (region?.kind !== 'region' || signal.aborted) return false;
    const { place, round } = region;
    const pixels = await renderer.readCompositeRegionPixelsSrgbAsync(below, round, signal);
    shopReadyPort()?.markDirty();
    if (!pixels || signal.aborted) return false;

    let step = await helper.ask({ kind: 'setup', pixels }, transferable(pixels.data));
    // The first ground only tells the shadow from other dark things: shrunk to cell size, and never asking for the fill model.
    if (step?.kind === 'first') {
      const first = await runSelectionFillWorker(createSelectionFillWorker, step.prepared, { signal });
      if (signal.aborted) return false;
      const filled = first.kind === 'ok' ? first.pixels : null;
      step = await helper.ask({ kind: 'shadow', filled }, transferable(filled));
    }
    // The ground that is kept is always drawn at full size, once.
    if (step?.kind !== 'full') return false;
    const full = await runSelectionFillWorker(createSelectionFillWorker, step.prepared, { signal, idea: 'ask' });
    if (full.kind !== 'ok' || signal.aborted) return false;
    const done = await helper.ask({ kind: 'finish', filled: full.pixels }, transferable(full.pixels));
    if (done?.kind !== 'done' || signal.aborted || useEditorStore.getState().document !== document) return false;

    const layer = (name: string, { box, data }: TrimmedLayerPixels): DrawnLayer => ({
      layer: createRasterLayer({ ...photo.origin, name, parentId, width: box.w, height: box.h, offset: { x: place.x + box.x, y: place.y + box.y } }),
      data,
    });
    return useEditorStore.getState().addDrawnLayers(document, COPY.step, [layer(COPY.behind, done.behind), layer(COPY.thing, done.thing)], at);
  } finally {
    helper.close();
  }
}
