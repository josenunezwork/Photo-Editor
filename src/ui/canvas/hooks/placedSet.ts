import { cellPlacement, placementCells } from '@/lib/clipboard/pastePlacement';
import { countNoun } from '@/lib/shell/copyFormat';
import { replaceLayers, type Document } from '@/model/Document';
import { createId, layerSourceSize } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

/** Several files placed together: one History step, side by side, all of them selected at the end. */
export interface PlacedSet {
  /** The photo before the first of them; one Undo goes back to it. */
  readonly start: Document;
  readonly coalesceKey: string;
  readonly cells: readonly RectShape[];
  /** Which file is being placed. */
  index: number;
  /** The layers placed so far, in order. */
  readonly layerIds: string[];
}

export function beginPlacedSet(start: Document, count: number): PlacedSet {
  return { start, coalesceKey: createId('place-set'), cells: placementCells(start, count), index: 0, layerIds: [] };
}

const setLabel = (count: number) => (count > 1 ? 'Place ' + countNoun(count, 'image') : 'Place image');
const setHistory = (set: PlacedSet) => ({ coalesceKey: set.coalesceKey, undoDocument: set.start });

/** What the next file's History command is called, and how it joins the ones before it. */
export function placedSetStep(set: PlacedSet | undefined): { label: string; history: Partial<ReturnType<typeof setHistory>> } {
  return set ? { label: setLabel(set.layerIds.length + 1), history: setHistory(set) } : { label: setLabel(1), history: {} };
}

/** Closes the gaps that files left out would leave in the grid, and selects every layer placed. */
export function settlePlacedSet({ cells, layerIds, ...set }: PlacedSet): void {
  const store = useEditorStore.getState();
  const { document, history } = store;
  if (document?.id !== set.start.id || layerIds.length === 0 || !layerIds.every((id) => document.layers.some((layer) => layer.id === id))) return;
  // An edit made while the files loaded has closed the step: the photos stay where they are.
  if (cells.length > 1 && history.undoStack.at(-1)?.coalesceKey === set.coalesceKey) {
    const closed = layerIds.length < cells.length ? placementCells(document, layerIds.length) : [];
    const layers = document.layers.map((layer) => {
      const cell = closed[layerIds.indexOf(layer.id)];
      return cell ? { ...layer, ...sizeAndOffset(cellPlacement(layerSourceSize(layer), cell)) } : layer;
    });
    // Also with no gap to close: this last part of the step is what tells Redo to select them all.
    store.commitDocumentChange(setLabel(layerIds.length), document, replaceLayers(document, layers, layerIds.at(-1)!),
      { ...setHistory({ ...set, cells, layerIds }), selectedLayerIdsAfter: layerIds });
  }
  if (layerIds.length > 1) useEditorStore.getState().setLayerSelection(layerIds, layerIds.at(-1));
}

const sizeAndOffset = ({ offset, size }: ReturnType<typeof cellPlacement>) => ({ offset, size });
