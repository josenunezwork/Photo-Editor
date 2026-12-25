import type { Size } from '@/model/types';
import { historyBaselineToken, type Command, type HistoryState } from '@/state/history';

import type { DocumentGeometryOperation, DocumentGeometryPlan } from './documentGeometry';

// Moving, turning or distorting a layer only places its pixels. Image Size, a turn or flip of the photo, Flip Layer and
// Crop Layer lay them out anew, so a pixel of an earlier moment is no longer at the same column and row. The History
// Brush replays these steps on the earlier pixels, and they then lie where they belong.

export interface PixelRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

export type LayerPixelMove =
  /** Image Size, or a turn or flip of the whole photo. */
  | { readonly kind: 'photo'; readonly operation: DocumentGeometryOperation; readonly from: Size; readonly to: Size }
  /** Flip Layer. `within`: only this box of the layer was mirrored. */
  | { readonly kind: 'mirror'; readonly horizontal: boolean; readonly vertical: boolean; readonly within: PixelRect | null }
  /** Crop Layer. A layer drawn at another scale can be cut between two pixels, so `rect` need not be whole. */
  | { readonly kind: 'cut'; readonly rect: PixelRect; readonly to: Size };

/** By layer id. */
type PixelMoves = ReadonlyMap<string, LayerPixelMove>;

/** One History step that laid pixels out anew. `applied` outlives the command: a step too old for History still counts. */
interface PixelStep {
  readonly command: WeakRef<Command>;
  readonly moves: PixelMoves;
  applied: boolean;
}

interface PixelRecord {
  steps: PixelStep[];
  /** For each copy: the layer it was made from, and the steps that layer had been through. */
  readonly copies: Map<string, { readonly of: string; readonly steps: readonly PixelStep[] }>;
  /** Layers that began without a pixel. */
  readonly empty: Set<string>;
  /** History was cleared, or its oldest steps have left. */
  startMoved: boolean;
}

const records = new Map<string, PixelRecord>();
let publishing = null as PixelMoves | null;

function recordOf(documentId: string): PixelRecord {
  const known = records.get(documentId);
  if (known) return known;
  const record: PixelRecord = { steps: [], copies: new Map(), empty: new Set(), startMoved: false };
  records.set(documentId, record);
  return record;
}

/** `commit`, a synchronous one, with the History step it makes knowing how it laid the pixels out anew. */
export function layingPixelsAnew<Args extends readonly unknown[], Result>(moves: PixelMoves, commit: (...args: Args) => Result): (...args: Args) => Result {
  return (...args) => {
    publishing = moves;
    try {
      return commit(...args);
    } finally {
      publishing = null;
    }
  };
}

/** What a whole-photo step does to the pixels of each layer it rewrites. */
export function photoPixelMoves({ operation, resourceEntries }: Pick<DocumentGeometryPlan, 'operation' | 'resourceEntries'>): PixelMoves {
  return new Map(resourceEntries.flatMap(({ layerId, source }): [string, LayerPixelMove][] => (
    source ? [[layerId, { kind: 'photo', operation, from: source.from, to: source.to }]] : [])));
}

/** The canvas calls this for each change of a photo's History, so Undo, Redo and a cleared start are followed. */
export function followPixelMoves(documentId: string, before: HistoryState, after: HistoryState): void {
  const top = after.undoStack.at(-1);
  if (publishing?.size && top && !before.undoStack.includes(top) && !before.redoStack.includes(top)) {
    recordOf(documentId).steps.push({ command: new WeakRef(top), moves: publishing, applied: true });
  }
  if (before.undoStack.length > 0 && historyBaselineToken(before) !== historyBaselineToken(after)) recordOf(documentId).startMoved = true;
  const record = records.get(documentId);
  if (!record) return;
  for (const step of record.steps) {
    const command = step.command.deref();
    if (command && after.undoStack.includes(command)) step.applied = true;
    else if (command && after.redoStack.includes(command)) step.applied = false;
    // Gone from Redo, it can never happen again. Gone from the oldest end of Undo, it stays done.
    else if (!step.applied) record.steps = record.steps.filter((other) => other !== step);
  }
}

/** Whether the first state in History is still the one the document opened with. */
export const historyStartsAtOpening = (documentId: string): boolean => records.get(documentId)?.startMoved !== true;

export function noteLayerCopy(documentId: string, sourceId: string, copyId: string): void {
  const record = recordOf(documentId);
  record.copies.set(copyId, { of: sourceId, steps: stepsOf(record, sourceId) });
}

export function noteEmptyLayer(documentId: string, layerId: string): void {
  recordOf(documentId).empty.add(layerId);
}

function stepsOf(record: PixelRecord, layerId: string): readonly PixelStep[] {
  const own = record.steps.filter((step) => step.applied && step.moves.has(layerId));
  const copy = record.copies.get(layerId);
  return copy ? [...copy.steps, ...own] : own;
}

export interface LayerPixelStory {
  /** The layer, then the layers it was copied from, the nearest first. */
  readonly ids: readonly string[];
  readonly beganEmpty: boolean;
  readonly moves: readonly LayerPixelMove[];
}

/** How the pixels of `layerId` were laid out anew after the step at `after.index` of History, or since it began. */
export function layerPixelStory(documentId: string, layerId: string, after?: { readonly undoStack: readonly Command[]; readonly index: number }): LayerPixelStory {
  const record = records.get(documentId);
  const ids = [layerId];
  if (!record) return { ids, beganEmpty: false, moves: [] };
  for (let copy = record.copies.get(layerId); copy && !ids.includes(copy.of); copy = record.copies.get(copy.of)) ids.push(copy.of);
  const counts = ({ command }: PixelStep) => {
    const made = command.deref();
    return !after || (made !== undefined && after.undoStack.indexOf(made) > after.index);
  };
  const moves = stepsOf(record, layerId).filter(counts).flatMap((step) => {
    const id = ids.find((known) => step.moves.has(known));
    return id === undefined ? [] : [step.moves.get(id)!];
  });
  return { ids, beganEmpty: ids.some((id) => record.empty.has(id)), moves };
}

/** Keeps only open documents. */
export function prunePixelRecords(liveDocumentIds: ReadonlySet<string>): void {
  for (const id of [...records.keys()]) if (!liveDocumentIds.has(id)) records.delete(id);
}

/** The pixel size that `moves` lead to from `size`, or null when they do not fit together. */
export function sizeAfterMoves(size: Size, moves: readonly LayerPixelMove[]): Size | null {
  let at = size;
  for (const move of moves) {
    if (move.kind === 'mirror') continue;
    if (move.kind === 'photo' && (move.from.w !== at.w || move.from.h !== at.h)) return null;
    at = move.to;
  }
  return at;
}
