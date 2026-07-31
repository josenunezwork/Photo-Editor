import { afterEach, describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

/**
 * This is intentionally a store-seam regression probe rather than a product
 * fix.  Reviewed Content-Aware Fill, Opaque Cover, and Regional Blur all enter
 * the same commitCompletedResourceCommand boundary after their GPU transaction
 * has allocated backup/final resources.
 */
describe('reviewed spatial commit atomicity', () => {
  afterEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ resourceBridge: null });
  });

  it.each(['Content-aware fill', 'Opaque cover', 'Regional Blur'])
    ('keeps the published commit coherent when a synchronous subscriber rejects %s', (label) => {
      const source = createBlankDocument(1, 1, 'Spatial source');
      useEditorStore.getState().setDocument(source);
      const revisionBefore = source.revision;
      const original = Uint8Array.from([19, 23, 29, 31]);
      const final = Uint8Array.from([0, 0, 0, 255]);
      let livePixels = original.slice();
      const resources = new Map<string, Uint8Array>();

      const backupId = `${label}-backup`;
      const finalId = `${label}-final`;
      const unsubscribe = useEditorStore.subscribe((state, previousState) => {
        if (state.history.undoStack.length > previousState.history.undoStack.length) {
          throw new Error('review subscriber rejected the published commit');
        }
      });

      // The resource IDs model the checked GPU snapshots owned by the spatial
      // transaction. Zustand publishes this command before running subscribers.
      resources.set(backupId, livePixels.slice());
      livePixels = final.slice();
      resources.set(finalId, livePixels.slice());
      let witness: { documentId: string; revision: number } | null = null;
      try {
        expect(() => {
          witness = useEditorStore.getState().commitCompletedResourceCommand(
            label,
            () => { livePixels = resources.get(finalId)?.slice() ?? livePixels; },
            () => { livePixels = resources.get(backupId)?.slice() ?? livePixels; },
            [finalId, backupId],
          );
        }).not.toThrow();
      } finally {
        unsubscribe();
      }

      // The subscriber exception happens after publication. The completed
      // command owns both GPU snapshots, so the result must remain live and
      // undoable instead of restoring pixels and disposing those snapshots.
      expect({
        livePixels: Array.from(livePixels),
        resourceCount: resources.size,
        historyCount: useEditorStore.getState().history.undoStack.length,
        revision: useEditorStore.getState().document?.revision,
      }).toEqual({
        livePixels: Array.from(final),
        resourceCount: 2,
        historyCount: 1,
        revision: revisionBefore + 1,
      });
      expect(witness).toEqual({ documentId: source.id, revision: revisionBefore + 1 });

      useEditorStore.getState().undo();
      expect(Array.from(livePixels)).toEqual(Array.from(original));
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().history.redoStack).toHaveLength(1);

      useEditorStore.getState().redo();
      expect(Array.from(livePixels)).toEqual(Array.from(final));
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    });
});
