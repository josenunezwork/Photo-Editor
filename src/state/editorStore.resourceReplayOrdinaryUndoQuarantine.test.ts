import { expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from './editorStore';

it('quarantines an ordinary partial Undo with failed compensation and retains its exact predecessor after observer errors', () => {
  const before = createBlankDocument(2, 2, 'Ordinary Undo quarantine');
  useEditorStore.getState().setDocument(before);
  let pixels = 'after';
  const dispose = vi.fn();
  const compensateUndo = vi.fn(() => { throw new Error('Undo compensation failed'); });
  useEditorStore.getState().commitCompletedDocumentResourceCommand('Ordinary partial Undo', before, { ...before, name: 'After' }, vi.fn(),
    () => { pixels = 'partial'; throw new Error('Undo write failed'); }, undefined, undefined,
    { disposeRetainedSnapshots: dispose, resourceReplayRecovery: { compensateUndo, compensateRedo: vi.fn(), verifyPublishedUndo: vi.fn(), verifyPublishedRedo: vi.fn() } });
  const predecessor = useEditorStore.getState().document;
  const history = useEditorStore.getState().history;
  const command = history.undoStack.at(-1)!;
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (state.automationIsolationQuarantine !== previous.automationIsolationQuarantine) {
      expect(() => state.previewDocument({ ...before, name: 'Observer edit' })).toThrow('recovery is required');
      throw new Error('Quarantine observer failed');
    }
  });
  try { expect(() => useEditorStore.getState().undo()).toThrow('recovery is required'); } finally { unsubscribe(); }
  expect(pixels).toBe('partial'); expect(compensateUndo).toHaveBeenCalledOnce();
  expect(useEditorStore.getState().document).toBe(predecessor);
  expect(useEditorStore.getState().history).toBe(history);
  expect(history.undoStack).toEqual([command]);
  expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: before.id, reason: 'restore-integrity-failed' });
  expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
  expect(() => useEditorStore.getState().previewDocument({ ...before, name: 'Unrelated edit' })).toThrow('recovery is required');
  expect(() => useEditorStore.getState().setDocument(createBlankDocument(2, 2, 'Replacement'))).toThrow('recovery is required');
  expect(() => useEditorStore.getState().undo()).toThrow();
  expect(() => useEditorStore.getState().redo()).toThrow();
  expect(dispose).not.toHaveBeenCalled();
});
