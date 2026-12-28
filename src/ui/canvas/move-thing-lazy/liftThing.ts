import { liftedStep, MOVED_STEP } from '@/lib/history/liftedStep';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import type { DrawnLayer } from '@/state/slices/addFromAnotherPhoto';
import { createSelectionFillWorker, runSelectionFillWorker } from '@/ui/canvas/pixelOps/selectionFillWorkerFactory';
import { readCompositeStrips } from '@/ui/canvas/readCompositeStrips';
import { holdPhoto, type OtherPhoto } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto';

import type { LiftedPart, LiftedThing } from './liftWork';

const COPY = { behind: 'Filled Place', thing: 'Moved Thing' } as const;

/** The open photo, held so that things can be found in it and cut out of it. */
export interface PhotoHere {
  readonly document: Document;
  /** Where in the stack, and in which group, the thing comes to lie. */
  readonly at: number;
  readonly parentId: string | null;
  /** What a thing is taken from: the picture in hand and all that lies below it. Words and shapes over it stay where they are. */
  readonly photo: OtherPhoto;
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
  const pixels = await readCompositeStrips(renderer, below, signal, () => useEditorStore.getState().document === document);
  canvas.markDirty();
  if (!pixels || useEditorStore.getState().document !== document) return null;
  const aiMade = aiMadeIn(below), photo = await holdPhoto({ width, height, data: new Uint8Array(pixels.data.buffer as ArrayBuffer, pixels.data.byteOffset, pixels.data.byteLength) }, { name: document.name, origin: aiMade ? { aiMade } : {} }, signal);
  return { document, at, parentId: picture.parentId, photo };
}

/**
 * Takes what `mark` covers off the photo, in one step: the thing comes to lie on a layer of its own with its shadow, and
 * under it a layer with the place it leaves, filled. The photo itself stays as it is. Null when nothing was changed.
 * With `by`, from a program, the thing lies that far from its place at once, and nobody is asked for a download. `ways` lays the two layers again: with this ground, and with the other one where the place was filled two ways.
 */
export async function liftThing({ at, document, parentId, photo }: PhotoHere, mark: Float32Array, guessed: boolean, signal: AbortSignal, by?: { readonly x: number; readonly y: number }): Promise<LiftedThing & { readonly ways: readonly [() => Command | null, (() => Command | null) | null] } | null> {
  const lifted = await photo.lift(mark, guessed, async ({ fill: { h, w }, onlyToLook, pixels, state }) => {
    const outcome = await runSelectionFillWorker(createSelectionFillWorker, { kind: 'texture', region: { x: 0, y: 0, w, h }, pixels, state }, { signal, ...(onlyToLook ? {} : { idea: by ? 'if-here' : 'ask' }) });
    return outcome.kind === 'ok' ? outcome : null;
  });
  if (!lifted || signal.aborted) return null;
  const layer = (name: string, { box, data }: LiftedPart): DrawnLayer =>
    ({ data, layer: createRasterLayer({ ...photo.origin, name, parentId, width: box.w, height: box.h, offset: { x: box.x, y: box.y } }) });
  const { ground, otherGround } = lifted, { box } = lifted.thing, moved = { ...lifted.thing, box: { ...box, x: box.x + (by?.x ?? 0), y: box.y + (by?.y ?? 0) } };
  const layOn = (source: Document | null, ground: LiftedPart): Command | null => {
    const behind = layer(COPY.behind, ground), thing = layer(COPY.thing, moved);
    // What a program has moved already is a finished step: the next move is one of its own.
    const step = by ? MOVED_STEP : liftedStep(thing.layer.id);
    return source && useEditorStore.getState().addDrawnLayers(source, step, [behind, thing], at) ? useEditorStore.getState().history.undoStack.at(-1) ?? null : null;
  };
  const again = (behind: LiftedPart) => (): Command | null => layOn(useEditorStore.getState().document, behind);
  return layOn(document, ground) ? { ...lifted, ways: [again(ground), otherGround && again(otherGround)] } : null;
}
