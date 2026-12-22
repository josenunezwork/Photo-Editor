// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useProjectSaveFeedback } from './useProjectSaveFeedback';

afterEach(() => { useEditorStore.getState().setDocument(null); });

it('tells a different edit after Undo from the saved photo, though both have the same revision', async () => {
  useEditorStore.getState().setDocument(createBlankDocument(8, 8));
  const rename = (name: string) => {
    const state = useEditorStore.getState();
    state.setLayerName(state.document!.layers[0]!.id, name);
  };
  rename('Saved');
  const photo = useEditorStore.getState().document!;
  const { result } = renderHook(() => useProjectSaveFeedback({
    activeDocumentTabId: 'tab', document: photo, nativeSave: vi.fn(async () => true),
    readDestination: () => ({ tabId: 'tab', documentId: photo.id, documentEpoch: 1, kind: 'download', fileName: 'a.gimpshop', openedFileName: null }),
  }));
  await result.current.save();
  const unchanged = () => result.current.readAttempt()!.documentIsUnchanged!();
  expect(unchanged()).toBe(true);
  useEditorStore.getState().undo();
  expect(unchanged()).toBe(false);
  useEditorStore.getState().redo();
  expect(unchanged()).toBe(true);
  useEditorStore.getState().undo();
  rename('Different');
  expect(useEditorStore.getState().document!.revision).toBe(photo.revision);
  expect(unchanged()).toBe(false);
});
