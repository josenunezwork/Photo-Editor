import { expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from './editorStore';

it('quarantines an ordinary asynchronous replay callback without treating compensation as synchronous proof', () => {
  const before = createBlankDocument(2, 2, 'Ordinary async replay');
  useEditorStore.getState().setDocument(before);
  const compensateUndo = vi.fn();
  useEditorStore.getState().commitCompletedDocumentResourceCommand('Ordinary async resources', before, { ...before, name: 'After' }, vi.fn(),
    async () => undefined, undefined, undefined,
    { resourceReplayRecovery: { compensateUndo, compensateRedo: vi.fn(), verifyPublishedUndo: vi.fn(), verifyPublishedRedo: vi.fn() } });
  const predecessor = useEditorStore.getState().document;
  const history = useEditorStore.getState().history;
  expect(() => useEditorStore.getState().undo()).toThrow('recovery is required');
  expect(compensateUndo).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(predecessor);
  expect(useEditorStore.getState().history).toBe(history);
  expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: before.id, reason: 'restore-integrity-failed' });
  expect(() => useEditorStore.getState().previewDocument({ ...before, name: 'Unrelated edit' })).toThrow('recovery is required');
});
