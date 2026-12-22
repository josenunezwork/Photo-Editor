import type { Document } from '@/model/Document';
import type { Command, HistoryState } from './history';

const NONE: ReadonlySet<string> = new Set();

/** The layers in both documents that are shown in one and hidden in the other. */
function visibilityDifferences(before: Document | null, after: Document | null): ReadonlySet<string> {
  if (!before || !after || before.layers === after.layers || before.id !== after.id) return NONE;
  const shown = new Map(before.layers.map((layer) => [layer.id, layer.visible]));
  const differing = after.layers.filter((layer) => (shown.get(layer.id) ?? layer.visible) !== layer.visible);
  return differing.length ? new Set(differing.map((layer) => layer.id)) : NONE;
}

/** Whether two copies of one document show the same layers. Showing or hiding shares a History checkpoint, so that alone does not say. */
export function showsSameLayers(left: Document, right: Document): boolean {
  return visibilityDifferences(left, right).size === 0;
}

/**
 * Showing or hiding a layer adds no History step. Undo and Redo publish whole documents, though, and an older one
 * still holds the visibility of its time, so a replay keeps what is on screen for every layer its command did not
 * itself show or hide. A command that did (an agent's reviewed layer edit) still puts back its own change.
 */
export function createLayerVisibilityHistory() {
  /** Documents whose visibility a person has changed; every other document replays exactly as it was stored. */
  const changed = new Set<string>();
  const commandChanges = new WeakMap<Command, ReadonlySet<string>>();
  /** How a layer was left when a replay took it out of the document, for when a later replay brings it back. */
  const absent = new Map<string, Map<string, boolean>>();
  /** The highest revision each document has published. Redo keeps its steps past an eye press, so `+ 1` alone could repeat one of theirs. */
  const highest = new Map<string, number>();
  const seen = (documentId: string, ...revisions: readonly number[]): number => {
    const revision = Math.max(highest.get(documentId) ?? 0, ...revisions);
    highest.set(documentId, revision);
    return revision;
  };
  const withUnusedRevision = (document: Document, ...revisions: readonly number[]): Document => {
    const revision = seen(document.id, ...revisions) + 1;
    highest.set(document.id, revision);
    return { ...document, revision };
  };

  return {
    /** `after`, the photo with other layers shown than `before`, as it is to be published. */
    change(before: Document, after: Document): Document {
      changed.add(after.id);
      return withUnusedRevision(after, before.revision);
    },
    hasChanged(documentId: string): boolean {
      return changed.has(documentId);
    },
    /** A closed document's record goes with it. */
    forget(documentId: string): void {
      changed.delete(documentId);
      absent.delete(documentId);
      highest.delete(documentId);
    },
    /** Notes what `command` itself showed or hid, as it enters History. One that joins a gesture carries the gesture's. */
    record(history: HistoryState, command: Command, before: Document | null, after: Document | null): void {
      if (after) seen(after.id, after.revision);
      const own = visibilityDifferences(before, after);
      const top = history.undoStack.at(-1);
      const joined = top && command.coalesceKey && top.coalesceKey === command.coalesceKey ? commandChanges.get(top) : undefined;
      if (own.size || joined?.size) commandChanges.set(command, new Set([...own, ...(joined ?? [])]));
    },
    /** `replayed`, as a replay of `command` just published it over `before`, with the visibility the person left. */
    keep(command: Command, before: Document, replayed: Document): Document {
      if (before.id !== replayed.id || !changed.has(replayed.id)) return replayed;
      const own = commandChanges.get(command) ?? NONE;
      const left = absent.get(replayed.id) ?? new Map<string, boolean>();
      absent.set(replayed.id, left);
      const onScreen = new Map(before.layers.map((layer) => [layer.id, layer.visible]));
      const present = new Set(replayed.layers.map((layer) => layer.id));
      for (const [id, visible] of onScreen) if (!present.has(id)) left.set(id, visible);
      let differs = false;
      const layers = replayed.layers.map((layer) => {
        const visible = own.has(layer.id) ? layer.visible : onScreen.get(layer.id) ?? left.get(layer.id) ?? layer.visible;
        left.delete(layer.id);
        if (visible === layer.visible) return layer;
        differs = true;
        return { ...layer, visible };
      });
      // A revision neither side has used: caches and Ask's source binding key on it, and the stored one showed other layers.
      return differs ? withUnusedRevision({ ...replayed, layers }, before.revision, replayed.revision) : replayed;
    },
  };
}
