import { expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';

it('quarantines when a pending replay Promise prevents rejection observation', () => {
  const before = createBlankDocument(2, 2, 'Before throwing Promise observer');
  useEditorStore.getState().setDocument(before);
  const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
  const compensateUndo = vi.fn();
  const pending = new Promise<void>(() => undefined);
  Object.defineProperty(pending, 'constructor', {
    get: () => {
      throw new Error('Promise constructor probe failed');
    },
  });
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Throwing Promise observer',
    before,
    { ...before, name: 'After throwing Promise observer' },
    () => undefined,
    () => pending,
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
  expect(useEditorStore.getState().document).toBe(postimage);
  expect(useEditorStore.getState().history).toBe(history);
  expect(useEditorStore.getState().automationIsolationQuarantine).toMatchObject({
    documentId: before.id,
    reason: 'restore-integrity-failed',
  });
});
