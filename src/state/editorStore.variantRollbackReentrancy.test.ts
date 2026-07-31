import { describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore, type LayerResourceBridge } from './editorStore';

describe('automation variant rollback reentrancy', () => {
  it('rejects a synchronous completed-resource commit during an inverse revision publication', async () => {
    const source = createBlankDocument(20, 20, 'Rollback reentrancy source');
    const inverse = vi.fn();
    useEditorStore.getState().setDocument(source);
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    let attempted = false;
    let injectionError: unknown;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!attempted && state.automationDocumentIsolationActive && state.document !== previous.document) {
        attempted = true;
        try {
          useEditorStore.getState().commitCompletedResourceCommand(
            'Subscriber rollback injection',
            () => undefined,
            () => undefined,
          );
        } catch (error) {
          injectionError = error;
        }
      }
    });

    try {
      await useEditorStore.getState().withRevertedDocumentState(async () => {
        useEditorStore.getState().commitCompletedResourceCommand(
          'Variant resource command',
          () => undefined,
          inverse,
        );
      });
    } finally {
      unsubscribe();
    }

    expect(attempted).toBe(true);
    expect(injectionError).toBeInstanceOf(Error);
    expect((injectionError as Error).message).toBe('An undo or redo transition is already running.');
    expect(inverse).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document).toBe(sourceSession.document);
    expect(useEditorStore.getState().history).toBe(sourceSession.history);
    expect(useEditorStore.getState().history.undoStack).toEqual([]);
    expect(useEditorStore.getState().history.redoStack).toEqual([]);
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(false);
    expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
  });

  it('quarantines when the resource runtime disappears after a variant command commits', async () => {
    const source = createBlankDocument(20, 20, 'Rollback bridge-loss source');
    const inverse = vi.fn();
    const disposeBackup = vi.fn();
    const bridge = { disposeBackup } as unknown as LayerResourceBridge;
    useEditorStore.getState().setResourceBridge(bridge);
    useEditorStore.getState().setDocument(source);

    await expect(useEditorStore.getState().withRevertedDocumentState(async () => {
      useEditorStore.getState().commitCompletedResourceCommand(
        'Variant command before context loss',
        () => undefined,
        inverse,
        ['variant-backup'],
      );
      await Promise.resolve();
      useEditorStore.getState().setResourceBridge(null);
    })).rejects.toThrow('Automation variant cleanup was incomplete.');

    // The inverse and backup disposal would silently no-op through their
    // optional current-bridge lookups. Rollback must retain the branch instead.
    expect(inverse).not.toHaveBeenCalled();
    expect(disposeBackup).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).not.toBe(source);
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual([
      'Variant command before context loss',
    ]);
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
      documentId: source.id,
      reason: 'restore-integrity-failed',
    });
  });
});
