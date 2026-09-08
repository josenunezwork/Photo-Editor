import { expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';

it('does not reconcile Redo when a quarantine subscriber substitutes the exact target', () => {
  const before = createBlankDocument(2, 2, 'Before redo quarantine');
  useEditorStore.getState().setDocument(before);
  const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
  let failRedo = false;
  const compensateRedo = vi.fn(() => {
    throw new Error('redo compensation failed');
  });
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Uncertain redo resource edit',
    before,
    { ...before, name: 'After redo quarantine' },
    () => {
      if (failRedo) throw new Error('redo resource replay failed');
    },
    () => undefined,
    undefined,
    undefined,
    {
      isolationToken: publicationToken,
      resourceReplayRecovery: {
        compensateRedo,
        compensateUndo: vi.fn(),
        verifyPublishedRedo: vi.fn(),
        verifyPublishedUndo: vi.fn(),
      },
    },
  );
  const initialPostimage = useEditorStore.getState().document;
  useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
    useEditorStore.getState().document === initialPostimage
  ));

  useEditorStore.getState().undo();
  useEditorStore.getState().redo();
  const exactRedoTarget = useEditorStore.getState().document;
  useEditorStore.getState().undo();
  const historyBeforeFailedRedo = useEditorStore.getState().history;
  failRedo = true;
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (state.automationIsolationQuarantine !== previous.automationIsolationQuarantine) {
      useEditorStore.setState({ document: exactRedoTarget });
      throw new Error('redo quarantine subscriber failed');
    }
  });

  let replayError: unknown = null;
  try {
    useEditorStore.getState().redo();
  } catch (error) {
    replayError = error;
  } finally {
    unsubscribe();
  }

  expect((replayError as { errors: Error[] }).errors.map((error) => error.message)).toEqual([
    'redo resource replay failed',
    'redo compensation failed',
    'redo quarantine subscriber failed',
  ]);
  expect(compensateRedo).toHaveBeenCalledOnce();
  expect(useEditorStore.getState().document).toBe(exactRedoTarget);
  expect(useEditorStore.getState().history).toBe(historyBeforeFailedRedo);
  expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
    documentId: before.id,
    reason: 'restore-integrity-failed',
  });
});
