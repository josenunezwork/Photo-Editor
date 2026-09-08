import { expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';

it('quarantines when inspecting a replay callback result cannot prove synchronous completion', () => {
  const before = createBlankDocument(2, 2, 'Before throwing then probe');
  useEditorStore.getState().setDocument(before);
  const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
  const compensateUndo = vi.fn();
  const uncertainResult = Object.defineProperty({}, 'then', {
    get: () => {
      throw new Error('then probe failed');
    },
  });
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Throwing then probe',
    before,
    { ...before, name: 'After throwing then probe' },
    () => undefined,
    () => uncertainResult,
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
