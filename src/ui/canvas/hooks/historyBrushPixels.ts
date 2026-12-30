/**
 * Keeps the earlier pixels the History Brush paints with: the layer in hand as its photo was opened, read again from
 * its file, or as it was at the step marked in History, copied there. They are laid on the pixel grid the layer has now
 * and live in a texture of their own while the tool is in hand and a little longer. A stroke reads them at its own
 * place (`cloneSessionMachine`); nothing here writes to the photo.
 */
import type { MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { graphicsMemoryJustRefused, TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { historyStartsAtOpening, type LayerPixelMove } from '@/lib/document/layerPixelRecord';
import { layerPixelStory, sizeAfterMoves } from '@/lib/document/layerPixelStory';
import { createDocument, type Document } from '@/model/Document';
import { activeLayerOf, createId, createRasterLayer, findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { Size } from '@/model/types';
import { hasActiveMaskPropertiesDraft, useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { historyBrushStepOf, useHistoryBrushStore, type HistoryBrushPixels } from '@/state/historyBrushStore';
import { visitHistoryStep } from '@/state/visitHistoryStep';
import { assertSnapshotResourcePixels, snapshotRgbaToMask } from '@/ui/canvas/snapshot/snapshotEncode';
import { uploadSnapshotLayers } from '@/ui/canvas/snapshot/snapshotLayerHydration';

import { installPreparedReopen, prepareContextReopen, releasePreparedContextReopen } from './contextReopenSources';
import { openedLayersOf, pictureOf, type OpenedLayer } from './openedLayers';
import { toolPressBlockCopy } from './toolPressBlockCopy';

/** Beside the pointer, before a stroke that could bring nothing back. */
const REFUSALS = {
  reading: 'Reading the photo as it was opened',
  readingStep: 'Reading the marked step',
  newerLayer: (than: 'opened photo' | 'marked step' | 'starting point') => 'This layer is newer than the ' + than,
  otherPicture: 'This layer holds another picture now',
  movedApart: 'This layer’s pixels no longer line up with the earlier ones',
  unreadable: 'The opened file can’t be read any more',
  unreadStep: 'That step could not be read. Mark another in History',
  undoneStep: 'The marked step is undone. Mark another in History',
  noMemory: 'Not enough graphics memory for this brush',
} as const;

/** Its message is one of `REFUSALS`. */
class Refusal extends Error {}

/** The person went on working before a step was read: no failure, only another look at what is needed now. */
const INTERRUPTED = new Error('The photo changed before the step was read.');

/** Picking another tool for a moment must not cost a second read of a large photo. */
const KEPT_AFTER_USE_MS = 20_000;

/** A layer at a step of History; a null step is the state History starts from. */
interface StepLayer { readonly step: Command | null; readonly layerId: string }

type Origin = OpenedLayer | StepLayer;

/** The layer in hand, where its earlier pixels come from, and how they were laid out anew since. */
interface Wanted {
  readonly documentId: string;
  readonly layer: Layer;
  /** Null where the layer began without a pixel: bringing that back clears. */
  readonly from: Origin | null;
  readonly moves: readonly LayerPixelMove[];
}

interface Held {
  readonly compositor: Compositor;
  readonly documentId: string;
  readonly from: Origin;
  readonly moves: readonly LayerPixelMove[];
  /** Null where the layer had not begun at that step, so that bringing it back clears. */
  readonly document: Document | null;
  readonly textureId: string;
  readonly seeThrough: boolean;
}

/** The canvas whose tool in hand is the History Brush. */
let canvas: MutableRefObject<Compositor | null> | null = null;
let held: Held | null = null;
let leaving: ReturnType<typeof setTimeout> | undefined;
let reading = false;
let failed: Pick<Held, 'from' | 'moves'> & { readonly reason: string } | null = null;

/** What the layer in hand needs, the reason it can have nothing, or null where another refusal speaks first. */
function wantedPixels(document: Document | null): Wanted | string | null {
  const layer = activeLayerOf(document);
  if (!document || layer?.type !== 'raster' || layer.text || layer.vector || layer.smartObject) return null;
  const documentId = document.id;
  const opened = openedLayersOf(documentId);
  const marked = historyBrushStepOf(documentId);
  // A document the app itself put into a tab was read from no file: the start of its History stands in for that.
  if (marked || !opened) {
    const step = marked?.step ?? null;
    const { undoStack } = useEditorStore.getState().history;
    const index = step ? undoStack.indexOf(step) : -1;
    if (step && index < 0) return REFUSALS.undoneStep;
    const { beganEmpty, moves } = layerPixelStory(documentId, layer.id, { undoStack, index });
    if (!step && beganEmpty && pictureOf(layer) === null && historyStartsAtOpening(documentId) && undoStack.length > 0) {
      return { documentId, layer, from: null, moves };
    }
    return { documentId, layer, from: { step, layerId: layer.id }, moves };
  }
  const { ids, beganEmpty, moves } = layerPixelStory(documentId, layer.id);
  const from = ids.flatMap((id) => opened.get(id) ?? [])[0] ?? null;
  if (!from) return beganEmpty && pictureOf(layer) === null ? { documentId, layer, from, moves } : REFUSALS.newerLayer('opened photo');
  return misfit(layer, from, moves) ?? { documentId, layer, from, moves };
}

/** Why the pixels of `earlier` cannot be laid where the layer has them now. */
function misfit(layer: Layer, earlier: Pick<OpenedLayer, 'picture' | 'size'>, moves: readonly LayerPixelMove[]): string | null {
  if (pictureOf(layer) !== earlier.picture) return REFUSALS.otherPicture;
  const laidOut = sizeAfterMoves(earlier.size, moves);
  const size = layerSourceSize(layer);
  return laidOut?.w === size.w && laidOut.h === size.h ? null : REFUSALS.movedApart;
}

const sameOrigin = (one: Origin, other: Origin) => (
  one === other || ('step' in one && 'step' in other && one.step === other.step && one.layerId === other.layerId));

const startsWith = (moves: readonly LayerPixelMove[], first: readonly LayerPixelMove[]) => first.every((move, index) => move === moves[index]);

const isResident = ({ compositor, document, textureId }: Held, now: Compositor) => (
  compositor === now && (!document || now.resources.getTexture(textureId) !== null));

function free(compositor: Compositor, textureId: string): void {
  try {
    compositor.disposeLayerResource(textureId);
  } catch { /* The canvas closed first and took the texture with it. */ }
}

function letGo(): void {
  if (held) free(held.compositor, held.textureId);
  held = null;
}

/** Puts one opened layer, without its mask, into a texture of its own. */
async function readOpenedLayer(compositor: Compositor, { source, index, size }: OpenedLayer, id: string): Promise<void> {
  if (source.kind === 'version') {
    const { loadProjectDocumentSnapshotHeader, loadProjectDocumentSnapshotResource } = await import('@/lib/library/projectDocuments');
    const header = await loadProjectDocumentSnapshotHeader(source.tileDocumentId);
    const layer = header?.document.layers[index];
    if (!header || !layer) throw new Error('The opened version is not on this device.');
    await uploadSnapshotLayers(compositor, header,
      { document: { ...header.document, layers: [{ ...layer, id, hasMask: false }] }, sourceLayerIdByRuntimeId: new Map([[id, layer.id]]) },
      (resourceId) => loadProjectDocumentSnapshotResource(source.tileDocumentId, resourceId),
      { assertSize: assertSnapshotResourcePixels, toMask: snapshotRgbaToMask }, () => undefined);
    return;
  }
  const { colorBufferFloat, maxTextureSize } = compositor.caps;
  const prepared = await prepareContextReopen(source, { maxTextureSize, deepSource: colorBufferFloat });
  try {
    if (prepared.kind === 'layers') {
      const layer = prepared.layers[index];
      if (!layer) throw new Error('The opened file no longer has this layer.');
      const model = { ...layer.model, hasMask: false };
      installPreparedReopen({ ...prepared, layers: [{ ...layer, model, mask: null }] }, { ...prepared.document, layers: [{ ...model, id }] }, compositor);
    } else {
      installPreparedReopen(prepared, onlyLayer('', id, size), compositor);
    }
  } finally {
    releasePreparedContextReopen(prepared);
  }
}

/** Copies the layer as it was at a step of History into a texture of its own. False where it had not begun yet. */
async function readLayerAtStep(compositor: Compositor, { documentId, layer, moves }: Wanted, step: Command | null, id: string): Promise<boolean> {
  // The way there and back can hold up a large photo for a second. The mark and the words about it show first.
  await new Promise<void>((resolve) => { requestAnimationFrame(() => { setTimeout(resolve); }); });
  const stillWanted = () => {
    if (canvas?.current !== compositor) return false;
    const { document } = useEditorStore.getState();
    return document?.id === documentId && activeLayerOf(document)?.id === layer.id
      && (historyBrushStepOf(documentId)?.step ?? null) === step;
  };
  if (!stillWanted()) throw INTERRUPTED;
  const { ids, beganEmpty } = layerPixelStory(documentId, layer.id);
  const { undoStack } = useEditorStore.getState().history;
  const index = step ? undoStack.indexOf(step) : -1;
  if (step && index < 0) throw INTERRUPTED;
  const copied = await visitHistoryStep(index, ({ document }) => {
    const then = ids.flatMap((known) => findLayerById(document?.layers, known) ?? [])[0];
    if (!then && beganEmpty) return false;
    if (!then) throw new Refusal(REFUSALS.newerLayer(step ? 'marked step' : 'starting point'));
    const refusal = misfit(layer, { picture: pictureOf(then), size: layerSourceSize(then) }, moves);
    if (refusal) throw new Refusal(refusal);
    if (!compositor.copyLayerTexture(then.id, id)) throw new Error('The layer could not be copied.');
    return true;
  }, stillWanted);
  if (copied === null) throw INTERRUPTED;
  return copied;
}

/** A document of one plain layer over the texture `id`, for calls that take a whole document. */
function onlyLayer(documentId: string, id: string, { w: width, h: height }: Size): Document {
  return createDocument({ id: documentId, name: '', width, height, layers: [createRasterLayer({ id, name: '', width, height })] });
}

/** Lays the pixels out anew as those of the layer were, step by step. */
async function replayMoves(compositor: Compositor, id: string, moves: readonly LayerPixelMove[]): Promise<void> {
  for (const move of moves) {
    if (move.kind === 'mirror') compositor.flipLayerResources(id, move.horizontal, move.vertical, move.within ?? undefined);
    else if (move.kind === 'cut') compositor.resampleDrawableToLayer(id, 'layer', move.rect, move.to.w, move.to.h);
    else {
      const plan = ({ w: width, h: height }: Size) => [{ layerId: id, source: true, mask: false, width, height }];
      const geometry = await compositor.prepareBoundedDocumentGeometry();
      geometry.transformSync({ operation: move.operation, beforePlan: plan(move.from), afterPlan: plan(move.to) });
      compositor.finishBoundedDocumentGeometry(plan(move.to));
    }
  }
}

async function readPixels(compositor: Compositor, wanted: Wanted, from: Origin): Promise<Held> {
  const { documentId, layer, moves } = wanted;
  const size = layerSourceSize(layer);
  // A further flip or turn only has to be done to what is here already.
  const before = held?.document && sameOrigin(held.from, from) && isResident(held, compositor) && startsWith(moves, held.moves) ? held : null;
  if (before) held = null;
  else letGo();
  const textureId = before?.textureId ?? createId('history-brush');
  try {
    if (!before) {
      if (!('step' in from)) await readOpenedLayer(compositor, from, textureId);
      else if (!await readLayerAtStep(compositor, wanted, from.step, textureId)) {
        return { compositor, documentId, from, moves, textureId, seeThrough: true, document: null };
      }
    }
    await replayMoves(compositor, textureId, moves.slice(before?.moves.length ?? 0));
    const witness = compositor.captureLayerResourceWitness(textureId, size.w, size.h);
    if (!witness) throw new Error('The earlier pixels do not have the size of the layer.');
    const opaque = await compositor.isLayerResourceOpaqueGpu(textureId, witness, () => true);
    return { compositor, documentId, from, moves, textureId, seeThrough: !opaque, document: onlyLayer(documentId, textureId, size) };
  } catch (error) {
    free(compositor, textureId);
    throw error;
  }
}

function say(refusal: string | null, pixels: HistoryBrushPixels | null = null): void {
  const now = useHistoryBrushStore.getState();
  if (now.refusal === refusal && now.pixels?.layerId === pixels?.layerId && now.pixels?.document === pixels?.document) return;
  useHistoryBrushStore.setState({ refusal, pixels });
}

/** The layer can be painted: with `document`, or cleared where that is null. */
function sayReady({ id: layerId, transparencyLocked }: Layer, document: Document | null, seeThrough: boolean): void {
  if (!document && transparencyLocked) say(toolPressBlockCopy['transparency-locked']);
  else say(null, { layerId, document, seeThrough });
}

/** Says what the layer in hand can be painted with, and reads it when it is not here yet. */
function look(): void {
  const compositor = canvas?.current;
  if (!canvas || !compositor || compositor.isContextLost()) return;
  const { document, effectDraft, opacityDraft } = useEditorStore.getState();
  if (held && held.documentId !== document?.id) letGo();
  const wanted = wantedPixels(document);
  if (!wanted || typeof wanted === 'string') return say(wanted);
  const { from, layer, moves } = wanted;
  if (!from) return sayReady(layer, null, true);
  const isFor = (known: Pick<Held, 'from' | 'moves'>) => sameOrigin(known.from, from) && known.moves.length === moves.length && startsWith(moves, known.moves);
  if (held && isFor(held) && isResident(held, compositor)) return sayReady(layer, held.document, held.seeThrough);
  if (failed && isFor(failed)) return say(failed.reason);
  say('step' in from ? REFUSALS.readingStep : REFUSALS.reading);
  // One read at a time; its end looks again. The way to a step would end an edit that is still open, so it waits.
  if (reading || ('step' in from && (effectDraft || opacityDraft || hasActiveMaskPropertiesDraft()))) return;
  reading = true;
  readPixels(compositor, wanted, from).then((next) => {
    if (canvas?.current !== compositor || compositor.isContextLost()) { free(compositor, next.textureId); return; }
    letGo();
    held = next;
    // The first press then finds it staged for the graphics card.
    if (next.document && !next.seeThrough) compositor.stageCloneMergedSource(next.document);
  }).catch((error: unknown) => {
    // A lost graphics context says nothing about the file.
    if (error === INTERRUPTED || canvas?.current !== compositor || compositor.isContextLost()) return;
    failed = { from, moves, reason: error instanceof Refusal ? error.message
      : error instanceof TextureRefusedError || graphicsMemoryJustRefused() ? REFUSALS.noMemory
        : 'step' in from ? REFUSALS.unreadStep : REFUSALS.unreadable };
  }).finally(() => {
    reading = false;
    if (canvas) look();
    else leaveLater();
  });
}

function leaveLater(): void {
  clearTimeout(leaving);
  leaving = setTimeout(letGo, KEPT_AFTER_USE_MS);
}

/** Follows the layer in hand while the History Brush is, and returns the function that stops. */
export function keepHistoryBrushPixels(compositorRef: MutableRefObject<Compositor | null>): () => void {
  canvas = compositorRef;
  failed = null;
  clearTimeout(leaving);
  // Before a photo is open there is nothing to look at, and then a press must come through and ask again.
  useHistoryBrushStore.setState({ refusal: null, lookAgain: look });
  look();
  const stopFollowing = useEditorStore.subscribe((state, previous) => {
    // A cleared History starts from the photo as it is now.
    if (state.history !== previous.history && state.history.undoStack.length + state.history.redoStack.length === 0 && held && 'step' in held.from) letGo();
    if (state.resourceBridge !== previous.resourceBridge) {
      if (state.resourceBridge === null) { letGo(); say(null); return; }
      failed = null;
      queueMicrotask(look);
      return;
    }
    // A turn or flip is tied to its History step by another listener of the same change, which may still be to come.
    if (state.document !== previous.document || state.history !== previous.history
      || state.effectDraft !== previous.effectDraft || state.opacityDraft !== previous.opacityDraft) queueMicrotask(look);
  });
  const stopMarking = useHistoryBrushStore.subscribe(({ marked }, previous) => {
    if (marked === previous.marked) return;
    failed = null;
    look();
  });
  return () => {
    stopFollowing();
    stopMarking();
    canvas = null;
    say(null);
    leaveLater();
  };
}
