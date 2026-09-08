import { expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';

it('quarantines an async resource replay callback before model or cursor publication', () => {
  const before = createBlankDocument(2, 2, 'Before async replay');
  useEditorStore.getState().setDocument(before);
  const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
  const compensateUndo = vi.fn();
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Async resource replay',
    before,
    { ...before, name: 'After async replay' },
    () => undefined,
    async () => {
      // Exact target identity is not publication proof when it came from the
      // untrusted callback before the host's synchronous model publication.
      useEditorStore.setState({ document: before });
    },
    undefined,
    undefined,
    {
      isolationToken: publicationToken,
      resourceReplayRecovery: {
        compensateRedo: vi.fn(),
        compensateUndo,
        verifyPublishedRedo: vi.fn(),
        verifyPublishedUndo: vi.fn(),
      },
    },
  );
  const postimage = useEditorStore.getState().document;
  const history = useEditorStore.getState().history;
  useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
    useEditorStore.getState().document === postimage
  ));

  expect(() => useEditorStore.getState().undo()).toThrow(
    'Document resource replay failed and recovery is required.',
  );
  expect(compensateUndo).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history).toBe(history);
  expect(useEditorStore.getState().automationIsolationQuarantine).toMatchObject({
    documentId: before.id,
    reason: 'restore-integrity-failed',
  });
});
