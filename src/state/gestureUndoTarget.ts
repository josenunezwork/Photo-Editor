import type { Document } from '@/model/Document';
import type { Command } from './history';

// The undo target a keyed (coalescing) document command actually restores. A gesture's later steps
// merge into that entry, so they inherit this target rather than the caller's retained document.
export const gestureUndoDocuments = new WeakMap<Command, Document>();

/**
 * Decides the undo target of a keyed (gesture) document command. A gesture's `undoDocument` is the
 * document from before its run began, so it is a valid target only while the run's own entry tops
 * History. `coalesceKey`/`supplied` are the incoming command's; `topCoalesceKey`/`recorded` describe
 * the top History entry and the undo target recorded for it (if any). A raster commit settled just
 * before this command pushes its own row, so the run's entry no longer tops History.
 *
 * - Merging into a recorded same-key entry always keeps that entry's target, whatever was supplied.
 * - An unrecorded same-key entry (pushed by a non-gesture path such as commitDocumentChange or
 *   commitCompletedResourceCommand) is never merged into: merging would replace that entry, dispose
 *   its retained data and lose its edit from Undo. The command becomes its own entry, undoing to
 *   the current document; that entry is recorded, so the run's later steps merge into it.
 * - With nothing to merge into, a stale target is dropped (the entry undoes to the document it was
 *   applied to) and the key is kept so the run's later steps merge into this entry.
 */
export function decideGestureUndoTarget<D>(input: {
  coalesceKey: string | undefined;
  topCoalesceKey: string | undefined;
  recorded: D | undefined;
  supplied: D | undefined;
  current: D | null;
}): { undoDocument: D | undefined; coalesce: boolean } {
  const { coalesceKey, topCoalesceKey, recorded, supplied, current } = input;
  const merging = coalesceKey !== undefined && topCoalesceKey === coalesceKey;
  const stale = supplied !== undefined && supplied !== current;
  if (merging && recorded !== undefined) return { undoDocument: recorded, coalesce: true };
  if (merging) return { undoDocument: undefined, coalesce: false };
  return { undoDocument: stale ? undefined : supplied, coalesce: true };
}
