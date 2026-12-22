import type { Command, HistoryState } from './history';

interface Cursor {
  readonly lineage: { saved: object | null };
  readonly position: object;
}

/** Weak cursor identities survive trimming and tab switches without retaining documents or commands. */
export function createDocumentCleanHistory() {
  const cursors = new WeakMap<HistoryState, Cursor>();
  const edges = new WeakMap<Command, { readonly lineage: Cursor['lineage']; readonly before: object; readonly after: object }>();
  const initialize = (history: HistoryState, clean: boolean): Cursor => {
    const position = {};
    const cursor = { lineage: { saved: clean ? position : null }, position };
    cursors.set(history, cursor);
    return cursor;
  };
  const current = (history: HistoryState): Cursor => cursors.get(history) ?? initialize(history, false);
  const isClean = (history: HistoryState): boolean => {
    const cursor = current(history);
    return cursor.lineage.saved === cursor.position;
  };
  return {
    initialize,
    isClean,
    save(history: HistoryState): void {
      const cursor = current(history);
      cursor.lineage.saved = cursor.position;
    },
    /** The saved file is gone: no position of this history, reached by Undo or Redo, is clean any more. */
    forget(history: HistoryState): void {
      current(history).lineage.saved = null;
    },
    invalidate(history: HistoryState): void {
      const cursor = current(history);
      cursors.set(history, { ...cursor, position: {} });
    },
    carry(before: HistoryState, after: HistoryState): void {
      cursors.set(after, current(before));
    },
    push(before: HistoryState, after: HistoryState, command: Command): void {
      const cursor = current(before);
      const superseded = before.undoStack.at(-1);
      const coalescing = !!(superseded && command.coalesceKey && command.coalesceKey === superseded.coalesceKey);
      const edge = coalescing ? edges.get(superseded) : undefined;
      const position = {};
      edges.set(command, { lineage: cursor.lineage,
        before: edge?.lineage === cursor.lineage && edge.after === cursor.position ? edge.before : coalescing ? {} : cursor.position,
        after: position });
      cursors.set(after, { lineage: cursor.lineage, position });
    },
    replay(before: HistoryState, after: HistoryState, command: Command, direction: 'undo' | 'redo'): boolean {
      const cursor = current(before);
      const edge = edges.get(command);
      const matches = edge?.lineage === cursor.lineage
        && cursor.position === (direction === 'undo' ? edge.after : edge.before);
      cursors.set(after, { lineage: cursor.lineage,
        position: matches ? (direction === 'undo' ? edge.before : edge.after) : {} });
      return isClean(after);
    },
  };
}
