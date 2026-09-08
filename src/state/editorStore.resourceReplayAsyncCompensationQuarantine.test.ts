import { expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';

it('quarantines an async resource compensation instead of treating it as restored', () => {
  const before = createBlankDocument(2, 2, 'Before async compensation');
  useEditorStore.getState().setDocument(before);
  const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
  const compensateUndo = vi.fn(async () => undefined);
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Async resource compensation',
    before,
    { ...before, name: 'After async compensation' },
    () => undefined,
    () => {
      throw new Error('resource replay failed');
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

  let replayError: unknown = null;
  try {
    useEditorStore.getState().undo();
  } catch (error) {
    replayError = error;
  }

  expect((replayError as { errors: Error[] }).errors.map((error) => error.message)).toEqual([
    'resource replay failed',
    'Document resource replay callbacks must complete synchronously.',
  ]);
  expect(compensateUndo).toHaveBeenCalledOnce();
  expect(useEditorStore.getState().document).toBe(postimage);
  expect(useEditorStore.getState().history).toBe(history);
  expect(useEditorStore.getState().automationIsolationQuarantine).toMatchObject({
    documentId: before.id,
    reason: 'restore-integrity-failed',
  });
});
