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

import type { LiftedPart, LiftedThing, LiftRefusal } from './liftWork';

const COPY = { behind: 'Filled Place', thing: 'Moved Thing' } as const;

/** Why a thing was not taken off the photo, which is then as it was. */
export type ThingRefusal = LiftRefusal | 'no-photo-showing' | 'changed' | 'no-room' | 'failed';

export const THING_REFUSAL_COPY: Readonly<Record<ThingRefusal, string>> = {
  'no-photo-showing': 'No photo layer is showing. Show it in Layers, then try again.',
  changed: 'The photo changed in the meantime. Try again.',
  'no-room': 'There is no memory left for two more layers. Merge or delete some, then try again.',
  'nothing-marked': 'Nothing was found there to take off. Select it with the Lasso, then try again.',
  'see-through': 'The photo is see-through there, so its place can’t be filled. Put a layer with a color under the photo, then try again.',
  'no-ground-left': 'Nothing of the photo is left beside it to fill its place from. Select less, then try again.',
  'not-filled': 'The place behind it couldn’t be filled just then. Try again.',
  'part-only': 'Only a part of it was found. Draw round it with the Lasso, then try again.',
  failed: 'It could not be taken off this photo just then. Try again.',
};

/** The open photo, held so that things can be found in it and cut out of it. */
export interface PhotoHere {
  readonly document: Document;
  /** Where in the stack, and in which group, the thing comes to lie. */
  readonly at: number;
  readonly parentId: string | null;
  /** What a thing is taken from: the picture in hand and all that lies below it. Words and shapes over it stay where they are. */
  readonly photo: OtherPhoto;
}

/** The photo to take a thing from, or why there is none. */
export async function openPhotoHere(signal: AbortSignal): Promise<PhotoHere | { readonly refused: ThingRefusal }> {
  const id = useEditorStore.getState().document?.id;
  if (id) await awaitPendingFullResolutionUpgrade(id);
  const { document } = useEditorStore.getState(), canvas = shopReadyPort(), renderer = canvas?.renderer();
  if (!document || !canvas || !renderer) return { refused: 'failed' };
  const { height, layers, width } = document, inHand = layers.findIndex((layer) => layer.id === document.activeLayerId);
  const pictures = layers.flatMap((layer, index) => (layer.type === 'raster' && !layer.text && !layer.vector && layerHasVisibleAncestry(document, layer) ? [{ index, layer }] : []));
  const picture = (pictures.filter(({ index }) => index <= inHand).at(-1) ?? pictures.at(-1))?.layer;
  if (!picture) return { refused: 'no-photo-showing' };
  const at = insertionIndexAboveClippingRun(layers, picture.id, picture.parentId);
  const below: Document = {
    ...document, selection: null, revision: nextTransientRenderRevision(document.revision),
    layers: layers.map((layer, index) => (index >= at && layer.type !== 'group' ? { ...layer, visible: false } : layer)),
  };
  const pixels = await readCompositeStrips(renderer, below, signal, () => useEditorStore.getState().document === document);
  canvas.markDirty();
  if (useEditorStore.getState().document !== document) return { refused: 'changed' };
  if (!pixels) return { refused: 'failed' };
  const aiMade = aiMadeIn(below), photo = await holdPhoto({ width, height, data: new Uint8Array(pixels.data.buffer as ArrayBuffer, pixels.data.byteOffset, pixels.data.byteLength) }, { name: document.name, origin: aiMade ? { aiMade } : {} }, signal);
  return { document, at, parentId: picture.parentId, photo };
}

/**
 * Takes what `mark` covers off the photo, in one step: the thing comes to lie on a layer of its own with its shadow, and
 * under it a layer with the place it leaves, filled. The photo itself stays as it is. When nothing was changed it says why.
 * With `by`, from a program, the thing lies that far from its place at once, and nobody is asked for a download. `ways` lays the two layers again: with this ground, and with the other one where the place was filled two ways.
 */
export async function liftThing({ at, document, parentId, photo }: PhotoHere, mark: Float32Array, guessed: boolean, signal: AbortSignal, by?: { readonly x: number; readonly y: number }): Promise<(LiftedThing & { readonly ways: readonly [() => Command | null, (() => Command | null) | null] }) | { readonly refused: ThingRefusal }> {
  const lifted = await photo.lift(mark, guessed, async ({ fill: { h, w }, onlyToLook, pixels, state }) => {
    const outcome = await runSelectionFillWorker(createSelectionFillWorker, { kind: 'texture', region: { x: 0, y: 0, w, h }, pixels, state }, { signal, ...(onlyToLook ? {} : { idea: by ? 'if-here' : 'ask' }) });
    return outcome.kind === 'ok' ? outcome : null;
  });
  if ('refused' in lifted) return lifted;
  if (signal.aborted) return { refused: 'changed' };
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
  if (layOn(document, ground)) return { ...lifted, ways: [again(ground), otherGround && again(otherGround)] };
  return { refused: useEditorStore.getState().document === document ? 'no-room' : 'changed' };
}
