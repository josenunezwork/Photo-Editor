import { expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';

it('quarantines without compensation after resource replay loses the exact model predecessor', () => {
  const before = createBlankDocument(2, 2, 'Before replay identity drift');
  useEditorStore.getState().setDocument(before);
  const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
  const compensateUndo = vi.fn();
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Identity-drift resource edit',
    before,
    { ...before, name: 'After replay identity drift' },
    () => undefined,
    () => {
      const current = useEditorStore.getState().document;
      if (!current) throw new Error('Expected a replay predecessor.');
      useEditorStore.setState({ document: { ...current, layers: [...current.layers] } });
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
  const history = useEditorStore.getState().history;
  const postimage = useEditorStore.getState().document;
  useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
    useEditorStore.getState().document === postimage
  ));

  expect(() => useEditorStore.getState().undo()).toThrow(
    'Document resource replay failed and recovery is required.',
  );
  expect(compensateUndo).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).not.toBe(postimage);
  expect(useEditorStore.getState().document).toMatchObject({
    id: postimage?.id,
    revision: postimage?.revision,
  });
  expect(useEditorStore.getState().history).toBe(history);
  expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
  expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
    documentId: before.id,
    reason: 'restore-integrity-failed',
  });
});
