import { attachHistoryRecordedWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { cellPlacement, lastCopiedRegion, placementCells, type CopiedRegion } from '@/lib/clipboard/pastePlacement';
import { coveringPlacement, emptyPhotoFrames, isPhotoFrame, nextEmptyPhotoFrame, photoFrameBox, photoInFrame } from '@/lib/layer/photoFrame';
import { countNoun } from '@/lib/shell/copyFormat';
import { replaceLayers, type Document } from '@/model/Document';
import { createId, layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { Size } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';

import { collagePhotoFocusFor } from './collagePhotoFocus';

/** Joins an earlier History step (such as a new collage's frames) so one Undo removes both. */
export interface PlacedSetJoin {
  readonly coalesceKey: string;
  readonly undoDocument: Document;
  readonly label?: string;
  readonly signal?: AbortSignal;
}

/** Several files placed together: one History step, first into the empty frames, the rest side by side, and those selected at the end. */
export interface PlacedSet {
  /** The photo before the first of them (or before the step they join); one Undo goes back to it. */
  readonly start: Document;
  /** The document state when placement began (`start` unless joining an earlier step). */
  readonly batchStart: Document;
  readonly coalesceKey: string;
  readonly label?: string;
  readonly signal?: AbortSignal;
  /** For the files that find no empty frame. */
  readonly cells: readonly RectShape[];
  /** The layers placed so far, in order. */
  readonly layerIds: string[];
  /** Those of them that went into a cell. */
  readonly looseIds: string[];
  /** The History step that holds the newest of them; before the first of them, the step that was newest then. */
  newest: Command | undefined;
}

export function beginPlacedSet(start: Document, count: number, join?: PlacedSetJoin): PlacedSet {
  const loose = Math.max(0, count - emptyPhotoFrames(start).length);
  return {
    start: join?.undoDocument ?? start,
    batchStart: start,
    coalesceKey: join?.coalesceKey ?? createId('place-set'),
    label: join?.label,
    signal: join?.signal,
    cells: loose > 0 ? placementCells(start, loose) : [],
    layerIds: [],
    looseIds: [],
    newest: useEditorStore.getState().history.undoStack.at(-1),
  };
}

/**
 * Whether an Undo has taken back the files placed so far or, before the first of them, the step from before, or the
 * caller cancelled the batch. The files still to come then stay out: nobody wants them any more, and each would throw
 * away what Redo can bring back.
 */
export function placedSetUndone({ layerIds, newest, signal }: PlacedSet): boolean {
  if (signal?.aborted) return true;
  const { document, history } = useEditorStore.getState(), last = layerIds.at(-1);
  if (!newest || history.undoStack.includes(newest)) return false;
  // Gone from both lists: an edit after the Undo took its Redo, or a full History dropped it and the photos still stand.
  return history.redoStack.includes(newest) || (last !== undefined && !document?.layers.some(({ id }) => id === last));
}

/** A file has been placed, in a `frame` or beside the others, or was `pasted`. */
export function notePlaced(
  set: PlacedSet | undefined,
  layerId: string,
  frame?: Layer,
  pasted = false,
  copiedRegion?: CopiedRegion | null,
): void {
  if (set) set.newest = useEditorStore.getState().history.undoStack.at(-1);
  set?.layerIds.push(layerId);
  if (frame) return;
  set?.looseIds.push(layerId);
  const copied = copiedRegion === undefined ? lastCopiedRegion() : copiedRegion;
  // A piece of this photo put back on it is no picture for another one.
  if (!pasted || copied?.documentId !== useEditorStore.getState().document?.id) nameInHistory(set?.looseIds ?? [layerId]);
}

/** Notes on the newest History step which layers it placed, so that a recording can put the same pictures on another photo. */
function nameInHistory(layerIds: readonly string[]): void {
  const { document, history } = useEditorStore.getState(), command = history.undoStack.at(-1);
  if (document && command) attachHistoryRecordedWitnessV1(command, { kind: 'place-image', layerIds }, null, document);
}

/** The next free cell's place for an image; null when the set has none for it. */
export function placementInSet(set: PlacedSet | undefined, image: Size): ReturnType<typeof cellPlacement> | null {
  const cell = set?.cells[set.looseIds.length];
  return cell ? cellPlacement(image, cell) : null;
}

/**
 * The frame an image goes into, if any, and where: the one pointed at, with the photo it `replaced`, or the next empty
 * one. A piece copied from this same photo goes back to its place, unless the frame was chosen for it. Pasted `into` a
 * selection it goes there and in no frame.
 */
export function frameForPlacedImage(document: Document, image: Size, { into, intoFrame, pasted, placedSet, copiedRegion }: {
  readonly into?: boolean; readonly intoFrame?: string; readonly pasted?: boolean; readonly placedSet?: PlacedSet; readonly copiedRegion?: CopiedRegion | null;
}) {
  if (into) return null;
  const covered = (frame: Layer | null | undefined, replaced: Layer | null = null) => (
    frame ? { frame, replaced, scale: 1, ...coveringPlacement(image, photoFrameBox(frame), collagePhotoFocusFor(photoFrameBox(frame))) } : null);
  const pointedAt = document.layers.find((frame) => frame.id === intoFrame && isPhotoFrame(frame));
  if (pointedAt) return covered(pointedAt, photoInFrame(document.layers, pointedAt));
  const copied = copiedRegion === undefined ? lastCopiedRegion() : copiedRegion;
  if (pasted && copied?.documentId === document.id) return covered(emptyPhotoFrames(document).find((frame) => frame.id === document.activeLayerId));
  return pasted || placedSet || intoFrame ? covered(nextEmptyPhotoFrame(document)) : null;
}

const setLabel = (count: number) => (count > 1 ? 'Place ' + countNoun(count, 'image') : 'Place image');
const setHistory = (set: PlacedSet) => ({ coalesceKey: set.coalesceKey, undoDocument: set.start });

/** What the next file's History command is called, and how it joins the ones before it. */
export function placedSetStep(set: PlacedSet | undefined): { label: string; history: Partial<ReturnType<typeof setHistory>> } {
  const { document, history } = useEditorStore.getState();
  // After an edit made while the files loaded, the rest are steps of their own: joined, one Undo would take that edit too.
  const joins = set && (document === set.batchStart || history.undoStack.at(-1)?.coalesceKey === set.coalesceKey);
  return joins ? { label: set.label ?? setLabel(set.layerIds.length + 1), history: setHistory(set) } : { label: setLabel(1), history: {} };
}

/** Closes the gaps that files left out would leave in the grid, and selects every layer in it. */
export function settlePlacedSet({ cells, layerIds, looseIds, ...set }: PlacedSet): void {
  const store = useEditorStore.getState();
  const { document, history } = store;
  if (document?.id !== set.start.id || layerIds.length === 0 || !layerIds.every((id) => document.layers.some((layer) => layer.id === id))) return;
  // An edit made while the files loaded has closed the step: the photos stay where they are.
  const gaps = looseIds.length > 0 && looseIds.length < cells.length;
  if ((gaps || looseIds.length > 1) && history.undoStack.at(-1)?.coalesceKey === set.coalesceKey) {
    const closed = gaps ? placementCells(document, looseIds.length) : [];
    const layers = document.layers.map((layer) => {
      const cell = closed[looseIds.indexOf(layer.id)];
      return cell ? { ...layer, ...sizeAndOffset(cellPlacement(layerSourceSize(layer), cell)) } : layer;
    });
    // Also with no gap to close: this last part of the step is what tells Redo to select them all.
    store.commitDocumentChange(setLabel(layerIds.length), document, replaceLayers(document, layers, looseIds.length > 1 ? looseIds.at(-1)! : document.activeLayerId),
      { ...setHistory({ ...set, cells, layerIds, looseIds }), ...(looseIds.length > 1 ? { selectedLayerIdsAfter: looseIds } : {}) });
    nameInHistory(looseIds);
  }
  // Photos in frames are not picked together: a drag of one is meant for that one.
  if (looseIds.length > 1) useEditorStore.getState().setLayerSelection(looseIds, looseIds.at(-1));
}

/**
 * Call before placing; the function it returns puts the transform frame on what was placed, whatever tool was in hand,
 * and Enter gives that tool back. Not for a photo in a frame, which already fills it, nor once another tool was picked.
 */
export function framePlaced(): () => void {
  const { activeTool, document } = useEditorStore.getState();
  return () => {
    const live = useEditorStore.getState();
    const placed = live.document?.layers.find((layer) => layer.id === live.document?.activeLayerId);
    if (!document || live.document?.id !== document.id || live.activeTool !== activeTool || !placed || placed.clipToBelow) return;
    if (document.layers.some((layer) => layer.id === placed.id)) return;
    live.setActiveTool('transform');
    // The File menu keeps the focus after a pick, and Enter would open it again. Somebody typing keeps their field.
    const { activeElement } = globalThis.document;
    if (!activeElement?.matches('input, textarea, [contenteditable="true"]')) globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
  };
}

const sizeAndOffset = ({ offset, size }: ReturnType<typeof cellPlacement>) => ({ offset, size });
