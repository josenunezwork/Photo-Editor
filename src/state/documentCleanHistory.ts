import type { Document } from '@/model/Document';
import type { Command, HistoryState } from './history';

interface Cursor {
  readonly lineage: { saved: object | null; /** Which layers the saved state shows. */ shown?: ReadonlyMap<string, boolean> };
  readonly position: object;
}

const layersShown = (document: Document | null | undefined): ReadonlyMap<string, boolean> | undefined =>
  document ? new Map(document.layers.map((layer) => [layer.id, layer.visible])) : undefined;

/** Weak cursor identities survive trimming and tab switches without retaining documents or commands. */
export function createDocumentCleanHistory() {
  const cursors = new WeakMap<HistoryState, Cursor>();
  const edges = new WeakMap<Command, { readonly lineage: Cursor['lineage']; readonly before: object; readonly after: object }>();
  const initialize = (history: HistoryState, clean: boolean, document?: Document | null): Cursor => {
    const position = {};
    const cursor = { lineage: { saved: clean ? position : null, shown: clean ? layersShown(document) : undefined }, position };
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
    save(history: HistoryState, document?: Document | null): void {
      const cursor = current(history);
      cursor.lineage.saved = cursor.position;
      cursor.lineage.shown = layersShown(document);
    },
    /** Showing or hiding a layer moves no cursor, so a saved position is only clean while it shows the saved layers. */
    isCleanShowing(history: HistoryState, document: Document): boolean {
      const { shown } = current(history).lineage;
      return isClean(history) && !!shown && document.layers.every((layer) => shown.get(layer.id) === layer.visible);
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
    /**
     * The command just pushed (File ▸ Revert to Saved) put the saved state back, so its far side IS the saved position.
     * A fresh position here would leave the reverted photo marked unsaved, and a moved `saved` would strand the
     * opened state further down the same timeline.
     */
    landOnSaved(history: HistoryState, command: Command, document?: Document | null): void {
      const cursor = current(history);
      const edge = edges.get(command);
      if (edge?.lineage !== cursor.lineage || edge.after !== cursor.position) return;
      const position = cursor.lineage.saved ?? cursor.position;
      cursor.lineage.saved = position;
      cursor.lineage.shown = layersShown(document);
      edges.set(command, { ...edge, after: position });
      cursors.set(history, { lineage: cursor.lineage, position });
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
