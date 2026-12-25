/**
 * Keeps the earlier pixels the History Brush paints with: the layer in hand as its photo was opened, read again from
 * its file and laid on the pixel grid the layer has now. They live in a texture of their own while the tool is in hand
 * and a little longer. A stroke reads them at its own place (`cloneSessionMachine`); nothing here writes to the photo.
 */
import type { MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { graphicsMemoryJustRefused, TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { layerPixelStory, sizeAfterMoves, type LayerPixelMove } from '@/lib/document/layerPixelRecord';
import { createDocument, type Document } from '@/model/Document';
import { activeLayerOf, createId, createRasterLayer, layerSourceSize } from '@/model/Layer';
import type { Size } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { useHistoryBrushStore, type HistoryBrushPixels } from '@/state/historyBrushStore';
import { assertSnapshotResourcePixels, snapshotRgbaToMask } from '@/ui/canvas/snapshot/snapshotEncode';
import { uploadSnapshotLayers } from '@/ui/canvas/snapshot/snapshotLayerHydration';

import { installPreparedReopen, prepareContextReopen, releasePreparedContextReopen } from './contextReopenSources';
import { openedLayersOf, pictureOf, type OpenedLayer } from './openedLayers';
import { toolPressBlockCopy } from './toolPressBlockCopy';

/** Beside the pointer, before a stroke that could bring nothing back. */
const REFUSALS = {
  reading: 'Reading the photo as it was opened',
  notOpened: 'There is no opened photo to go back to',
  newerLayer: 'This layer is newer than the opened photo',
  otherPicture: 'This layer holds another picture now',
  movedApart: 'This layer’s pixels no longer line up with the opened photo',
  unreadable: 'The opened file can’t be read any more',
  noMemory: 'Not enough graphics memory for this brush',
} as const;

/** Picking another tool for a moment must not cost a second read of a large photo. */
const KEPT_AFTER_USE_MS = 20_000;

/** The layer in hand, the opened layer its pixels come from, and how they were laid out anew since. */
interface Wanted {
  readonly documentId: string;
  readonly layerId: string;
  /** Null where the layer began without a pixel: bringing that back clears. */
  readonly from: OpenedLayer | null;
  readonly moves: readonly LayerPixelMove[];
  readonly size: Size;
}

interface Held {
  readonly compositor: Compositor;
  readonly from: OpenedLayer;
  readonly moves: readonly LayerPixelMove[];
  readonly document: Document;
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
  const { ids, beganEmpty, moves } = layerPixelStory(document.id, layer.id);
  const opened = openedLayersOf(document.id);
  const from = ids.flatMap((id) => opened?.get(id) ?? [])[0] ?? null;
  const size = layerSourceSize(layer);
  const wanted = { documentId: document.id, layerId: layer.id, from, moves, size };
  if (!from) {
    if (!beganEmpty || pictureOf(layer) !== null) return opened ? REFUSALS.newerLayer : REFUSALS.notOpened;
    return layer.transparencyLocked ? toolPressBlockCopy['transparency-locked'] : wanted;
  }
  if (pictureOf(layer) !== from.picture) return REFUSALS.otherPicture;
  const laidOut = sizeAfterMoves(from.size, moves);
  return laidOut?.w === size.w && laidOut.h === size.h ? wanted : REFUSALS.movedApart;
}

const startsWith = (moves: readonly LayerPixelMove[], first: readonly LayerPixelMove[]) => first.every((move, index) => move === moves[index]);

const isResident = ({ compositor, textureId }: Held, now: Compositor) => compositor === now && now.resources.getTexture(textureId) !== null;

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
    } else if (prepared.kind === 'sample') {
      const layer = prepared.model.document.layers[index];
      const raster = prepared.model.rasterLayers.find((entry) => entry.layer.id === layer?.id);
      if (!raster) throw new Error('The sample has no such layer.');
      prepared.sample.uploadSampleLayer(compositor.resources, (layerId, picture) => { compositor.uploadImageToLayer(layerId, picture); },
        { ...raster, layer: { ...raster.layer, id } });
    } else {
      installPreparedReopen(prepared, onlyLayer('', id, size), compositor);
    }
  } finally {
    releasePreparedContextReopen(prepared);
  }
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

async function readPixels(compositor: Compositor, { documentId, moves, size }: Wanted, from: OpenedLayer): Promise<Held> {
  // A further flip or turn only has to be done to what is here already.
  const before = held && held.from === from && isResident(held, compositor) && startsWith(moves, held.moves) ? held : null;
  if (before) held = null;
  else letGo();
  const textureId = before?.textureId ?? createId('history-brush');
  try {
    if (!before) await readOpenedLayer(compositor, from, textureId);
    await replayMoves(compositor, textureId, moves.slice(before?.moves.length ?? 0));
    const witness = compositor.captureLayerResourceWitness(textureId, size.w, size.h);
    if (!witness) throw new Error('The opened pixels do not have the size of the layer.');
    const opaque = await compositor.isLayerResourceOpaqueGpu(textureId, witness, () => true);
    return { compositor, from, moves, textureId, seeThrough: !opaque, document: onlyLayer(documentId, textureId, size) };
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

/** Says what the layer in hand can be painted with, and reads it when it is not here yet. */
function look(): void {
  const compositor = canvas?.current;
  if (!canvas || !compositor || compositor.isContextLost()) return;
  const { document } = useEditorStore.getState();
  if (held && held.document.id !== document?.id) letGo();
  const wanted = wantedPixels(document);
  if (!wanted || typeof wanted === 'string') return say(wanted);
  const { from, layerId, moves } = wanted;
  if (!from) return say(null, { layerId, document: null, seeThrough: true });
  const isFor = (known: Pick<Held, 'from' | 'moves'>) => known.from === from && known.moves.length === moves.length && startsWith(moves, known.moves);
  if (held && isFor(held) && isResident(held, compositor)) return say(null, { layerId, document: held.document, seeThrough: held.seeThrough });
  if (failed && isFor(failed)) return say(failed.reason);
  say(REFUSALS.reading);
  // One read at a time; its end looks again.
  if (reading) return;
  reading = true;
  readPixels(compositor, wanted, from).then((next) => {
    letGo();
    held = next;
    // The first press then finds it staged for the graphics card.
    if (!next.seeThrough) compositor.stageCloneMergedSource(next.document);
  }).catch((error: unknown) => {
    // A lost graphics context says nothing about the file.
    if (canvas?.current !== compositor || compositor.isContextLost()) return;
    failed = { from, moves, reason: error instanceof TextureRefusedError || graphicsMemoryJustRefused() ? REFUSALS.noMemory : REFUSALS.unreadable };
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
  look();
  const stopFollowing = useEditorStore.subscribe((state, previous) => {
    // A turn or flip is tied to its History step by another listener of the same change, which may still be to come.
    if (state.document !== previous.document || state.history !== previous.history) queueMicrotask(look);
  });
  return () => {
    stopFollowing();
    canvas = null;
    say(null);
    leaveLater();
  };
}

/** The earlier pixels for a stroke on this layer. A lost graphics context took them along, so they are read again. */
export function historyBrushPixelsFor(compositor: Compositor, layerId: string): HistoryBrushPixels | null {
  const { pixels } = useHistoryBrushStore.getState();
  if (pixels?.layerId === layerId && (!pixels.document || (held !== null && isResident(held, compositor)))) return pixels;
  look();
  return null;
}
