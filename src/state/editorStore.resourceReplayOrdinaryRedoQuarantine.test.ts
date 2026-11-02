import { expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from './editorStore';

it('quarantines an ordinary Redo after bridge loss defeats whole-predecessor compensation', () => {
  const before = createBlankDocument(2, 2, 'Ordinary Redo quarantine');
  useEditorStore.getState().setDocument(before);
  let bridgeAvailable = true;
  let pixels = 'after';
  const dispose = vi.fn();
  const compensateRedo = vi.fn(() => { if (!bridgeAvailable) throw new Error('Backing bridge lost'); pixels = 'before'; });
  useEditorStore.getState().commitCompletedDocumentResourceCommand('Ordinary partial Redo', before, { ...before, name: 'After' },
    () => { pixels = 'partial'; bridgeAvailable = false; throw new Error('Redo write failed'); }, () => { pixels = 'before'; }, undefined, undefined,
    { disposeRetainedSnapshots: dispose, resourceReplayRecovery: { compensateRedo, compensateUndo: vi.fn(),
      verifyPublishedUndo: () => { expect(pixels).toBe('before'); }, verifyPublishedRedo: vi.fn() } });
  useEditorStore.getState().undo();
  const history = useEditorStore.getState().history;
  const command = history.redoStack.at(-1)!;
  expect(() => useEditorStore.getState().redo()).toThrow('recovery is required');
  expect(compensateRedo).toHaveBeenCalledOnce(); expect(pixels).toBe('partial');
  expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history).toBe(history);
  expect(history.redoStack).toEqual([command]);
  expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: before.id, reason: 'restore-integrity-failed' });
  expect(() => useEditorStore.getState().previewDocument({ ...before, name: 'Unrelated edit' })).toThrow('recovery is required');
  expect(() => useEditorStore.getState().setDocument(null)).toThrow('recovery is required');
  expect(() => useEditorStore.getState().undo()).toThrow();
  expect(() => useEditorStore.getState().redo()).toThrow();
  expect(dispose).not.toHaveBeenCalled();
});
