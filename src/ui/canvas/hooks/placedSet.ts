import { cellPlacement, lastCopiedRegion, placementCells } from '@/lib/clipboard/pastePlacement';
import { emptyPhotoFrames, isPhotoFrame, nextEmptyPhotoFrame } from '@/lib/layer/photoFrame';
import { countNoun } from '@/lib/shell/copyFormat';
import { replaceLayers, type Document } from '@/model/Document';
import { createId, layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

/** Several files placed together: one History step, first into the empty frames, the rest side by side, and those selected at the end. */
export interface PlacedSet {
  /** The photo before the first of them; one Undo goes back to it. */
  readonly start: Document;
  readonly coalesceKey: string;
  /** For the files that find no empty frame. */
  readonly cells: readonly RectShape[];
  /** The layers placed so far, in order. */
  readonly layerIds: string[];
  /** Those of them that went into a cell. */
  readonly looseIds: string[];
}

export function beginPlacedSet(start: Document, count: number): PlacedSet {
  const loose = Math.max(0, count - emptyPhotoFrames(start).length);
  return { start, coalesceKey: createId('place-set'), cells: loose > 0 ? placementCells(start, loose) : [], layerIds: [], looseIds: [] };
}

/**
 * The frame an image goes into, if any: the one pointed at, full or not, or the next empty one. A piece copied from this same photo goes back to its place, unless the frame
 * was chosen for it.
 */
export function frameForPlacedImage(document: Document, { intoFrame, pasted, placedSet }: {
  readonly intoFrame?: string; readonly pasted?: boolean; readonly placedSet?: PlacedSet;
}): Layer | null {
  const empty = emptyPhotoFrames(document);
  const pointedAt = document.layers.find((frame) => frame.id === intoFrame && isPhotoFrame(frame));
  if (pointedAt) return pointedAt;
  if (pasted && lastCopiedRegion()?.documentId === document.id) return empty.find((frame) => frame.id === document.activeLayerId) ?? null;
  return pasted || placedSet || intoFrame ? nextEmptyPhotoFrame(document) : null;
}

const setLabel = (count: number) => (count > 1 ? 'Place ' + countNoun(count, 'image') : 'Place image');
const setHistory = (set: PlacedSet) => ({ coalesceKey: set.coalesceKey, undoDocument: set.start });

/** What the next file's History command is called, and how it joins the ones before it. */
export function placedSetStep(set: PlacedSet | undefined): { label: string; history: Partial<ReturnType<typeof setHistory>> } {
  return set ? { label: setLabel(set.layerIds.length + 1), history: setHistory(set) } : { label: setLabel(1), history: {} };
}

/** Closes the gaps that files left out would leave in the grid, and selects every layer in it. */
export function settlePlacedSet({ cells, layerIds, looseIds, ...set }: PlacedSet): void {
  const store = useEditorStore.getState();
  const { document, history } = store;
  if (document?.id !== set.start.id || layerIds.length === 0 || !layerIds.every((id) => document.layers.some((layer) => layer.id === id))) return;
  // An edit made while the files loaded has closed the step: the photos stay where they are.
  if (looseIds.length > 0 && looseIds.length < cells.length && history.undoStack.at(-1)?.coalesceKey === set.coalesceKey) {
    const closed = placementCells(document, looseIds.length);
    const layers = document.layers.map((layer) => {
      const cell = closed[looseIds.indexOf(layer.id)];
      return cell ? { ...layer, ...sizeAndOffset(cellPlacement(layerSourceSize(layer), cell)) } : layer;
    });
    store.commitDocumentChange(setLabel(layerIds.length), document, replaceLayers(document, layers, document.activeLayerId), setHistory({ ...set, cells, layerIds, looseIds }));
  }
  // Photos in frames are not picked together: a drag of one is meant for that one.
  if (looseIds.length > 1) useEditorStore.getState().setLayerSelection(looseIds, looseIds.at(-1));
}

const sizeAndOffset = ({ offset, size }: ReturnType<typeof cellPlacement>) => ({ offset, size });
