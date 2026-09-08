import { expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';

it('retains a terminal replay quarantine when compensation and its subscriber notification fail', () => {
  const before = createBlankDocument(2, 2, 'Before replay quarantine');
  useEditorStore.getState().setDocument(before);
  const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
  const compensateUndo = vi.fn(() => {
    throw new Error('resource compensation failed');
  });
  const disposeRetainedSnapshots = vi.fn();
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Uncertain resource edit',
    before,
    { ...before, name: 'After replay quarantine' },
    () => undefined,
    () => {
      throw new Error('resource replay failed');
    },
    undefined,
    undefined,
    {
      isolationToken: publicationToken,
      disposeRetainedSnapshots,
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
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (state.automationIsolationQuarantine !== previous.automationIsolationQuarantine) {
      useEditorStore.setState({
        document: before,
        history: {
          ...state.history,
          undoStack: [],
          redoStack: [],
          estimatedMemoryBytes: 0,
        },
      });
      throw new Error('quarantine subscriber failed');
    }
  });

  let replayError: unknown = null;
  try {
    useEditorStore.getState().undo();
  } catch (error) {
    replayError = error;
  } finally {
    unsubscribe();
  }

  expect(replayError).toMatchObject({
    name: 'AggregateError',
    message: 'Document resource replay failed and recovery is required.',
  });
  expect((replayError as { errors: Error[] }).errors.map((error) => error.message)).toEqual([
    'resource replay failed',
    'resource compensation failed',
    'quarantine subscriber failed',
  ]);
  expect(compensateUndo).toHaveBeenCalledOnce();
  expect(disposeRetainedSnapshots).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history).toBe(history);
  expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
  expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
    documentId: before.id,
    reason: 'restore-integrity-failed',
  });
  expect(() => useEditorStore.getState().previewDocument({ ...before, name: 'Blocked edit' }))
    .toThrow('recovery is required');
});
