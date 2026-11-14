import { describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';

describe('ordinary resource publication verification', () => {
  it.each(['undo', 'redo'] as const)('quarantines %s resource corruption observed after model publication', async direction => {
    vi.resetModules();
    const { useEditorStore } = await import('./editorStore');
    const before = createBlankDocument(2, 2, 'Ordinary publication');
    useEditorStore.getState().setDocument(before);
    let pixels = 'after';
    const compensateUndo = vi.fn(); const compensateRedo = vi.fn();
    useEditorStore.getState().commitCompletedDocumentResourceCommand('Verified ordinary resources', before, { ...before, name: 'After' },
      () => { pixels = 'after'; }, () => { pixels = 'before'; }, undefined, undefined,
      { resourceReplayRecovery: { compensateUndo, compensateRedo,
        verifyPublishedUndo: () => { if (pixels !== 'before') throw new Error('Undo verification failed'); },
        verifyPublishedRedo: () => { if (pixels !== 'after') throw new Error('Redo verification failed'); } } });
    if (direction === 'redo') {
      useEditorStore.getState().markDocumentSaved();
      useEditorStore.getState().undo();
    }
    const sourceHistory = useEditorStore.getState().history;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.document !== previous.document) pixels = 'corrupt';
    });
    try { expect(() => useEditorStore.getState()[direction]()).toThrow('resource verification failed'); } finally { unsubscribe(); }
    expect(useEditorStore.getState().document?.name).toBe(direction === 'undo' ? before.name : 'After');
    expect(useEditorStore.getState().history).toBe(sourceHistory);
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(compensateUndo).not.toHaveBeenCalled(); expect(compensateRedo).not.toHaveBeenCalled();
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: before.id, reason: 'restore-integrity-failed' });
    expect(() => useEditorStore.getState().previewDocument({ ...before, name: 'Blocked' })).toThrow('recovery is required');
  });

  it('quarantines an asynchronous compensation instead of releasing ordinary edit permission', async () => {
    vi.resetModules();
    const { useEditorStore } = await import('./editorStore');
    const before = createBlankDocument(2, 2, 'Ordinary async compensation');
    useEditorStore.getState().setDocument(before);
    const compensateUndo = vi.fn(async () => undefined);
    useEditorStore.getState().commitCompletedDocumentResourceCommand('Async compensation', before, { ...before, name: 'After' }, vi.fn(),
      () => { throw new Error('Partial write failed'); }, undefined, undefined,
      { resourceReplayRecovery: { compensateUndo, compensateRedo: vi.fn(), verifyPublishedUndo: vi.fn(), verifyPublishedRedo: vi.fn() } });
    const predecessor = useEditorStore.getState().document;
    const history = useEditorStore.getState().history;
    expect(() => useEditorStore.getState().undo()).toThrow('recovery is required');
    expect(compensateUndo).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document).toBe(predecessor);
    expect(useEditorStore.getState().history).toBe(history);
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: before.id, reason: 'restore-integrity-failed' });
  });
});
