import type { Size } from '@/model/types';
import type { Command } from '@/state/history';

import { pixelRecords, stepsOf, type LayerPixelMove, type PixelStep } from './layerPixelRecord';

// Reads what `layerPixelRecord.ts` noted. Only the History Brush asks, so this half loads with its reader.

export interface LayerPixelStory {
  /** The layer, then the layers it was copied from, the nearest first. */
  readonly ids: readonly string[];
  readonly beganEmpty: boolean;
  readonly moves: readonly LayerPixelMove[];
}

/** How the pixels of `layerId` were laid out anew after the step at `after.index` of History, or since it began. */
export function layerPixelStory(documentId: string, layerId: string, after?: { readonly undoStack: readonly Command[]; readonly index: number }): LayerPixelStory {
  const record = pixelRecords.get(documentId);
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
