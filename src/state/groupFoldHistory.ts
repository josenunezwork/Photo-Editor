import type { Document } from '@/model/Document';
import type { Command, HistoryState } from './history';

/**
 * Folding a group is view state: it adds no History step. Undo and Redo publish whole documents, though, and an
 * older one still holds the folds of its time, so this remembers each fold the person made and puts back the ones
 * a replayed command never saw. A group that a command itself opened (a layer added into it) stays the command's.
 */
export function createGroupFoldHistory() {
  let clock = 0;
  const folds = new Map<string, Map<string, { readonly collapsed: boolean; readonly at: number }>>();
  const recordedAt = new WeakMap<Command, number>();

  return {
    fold(before: Document, after: Document): void {
      clock += 1;
      const document = folds.get(after.id) ?? new Map<string, { collapsed: boolean; at: number }>();
      folds.set(after.id, document);
      const previous = new Map(before.layers.map((layer) => [layer.id, layer.collapsed]));
      for (const layer of after.layers) {
        if (previous.get(layer.id) !== layer.collapsed) document.set(layer.id, { collapsed: layer.collapsed, at: clock });
      }
    },
    /** A closed document's folds go with it. */
    forget(documentId: string): void {
      folds.delete(documentId);
    },
    /** A command knows every fold made before it. One that joins a gesture still undoes to the gesture's start. */
    record(history: HistoryState, command: Command): void {
      const top = history.undoStack.at(-1);
      const joined = top && command.coalesceKey && top.coalesceKey === command.coalesceKey ? recordedAt.get(top) : undefined;
      recordedAt.set(command, joined ?? clock);
    },
    /** The document a replay of `command` just published, with every later fold still in place. */
    keep(command: Command, document: Document): Document {
      const at = recordedAt.get(command);
      const made = folds.get(document.id);
      if (at === undefined || !made) return document;
      let changed = false;
      const layers = document.layers.map((layer) => {
        const fold = layer.type === 'group' ? made.get(layer.id) : undefined;
        if (!fold || fold.at <= at || fold.collapsed === layer.collapsed) return layer;
        changed = true;
        return { ...layer, collapsed: fold.collapsed };
      });
      return changed ? { ...document, layers } : document;
    },
  };
}
