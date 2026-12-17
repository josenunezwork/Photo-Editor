// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { captureDocumentTabPreview } from './documentTabPaging';
import { useDocumentTabPreview } from './useDocumentTabPreview';

vi.mock('./documentTabPaging', () => ({ captureDocumentTabPreview: vi.fn(async () => 'data:image/png;base64,frame') }));
const renderer = { current: {} as Compositor };
const editIsActive = vi.fn(() => false);

beforeEach(() => {
  vi.useFakeTimers();
  editIsActive.mockReturnValue(false);
  useDocumentTabsStore.setState({ tabs: [createEmptyDocumentTab('a')], activeTabId: 'a', busy: false });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

it('captures at idle after edits and retains the existing document and History', async () => {
  const original = createBlankDocument(6000, 4000);
  useEditorStore.getState().setDocument(original);
  const { rerender } = renderHook(({ document }) => useDocumentTabPreview(renderer, document, 'a', false, 0, editIsActive),
    { initialProps: { document: original } });
  const history = useEditorStore.getState().history;
  expect(captureDocumentTabPreview).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(350); });
  expect(captureDocumentTabPreview).toHaveBeenCalledWith(renderer.current, original, expect.any(Function));
  expect(useDocumentTabsStore.getState().tabs[0].preview).toContain('frame');
  expect(useEditorStore.getState().history).toBe(history);
  const edited = { ...original, revision: original.revision + 1 };
  useEditorStore.getState().setDocument(edited);
  const editedHistory = useEditorStore.getState().history;
  rerender({ document: edited });
  await act(async () => { await vi.advanceTimersByTimeAsync(350); });
  expect(captureDocumentTabPreview).toHaveBeenLastCalledWith(renderer.current, edited, expect.any(Function));
  expect(useEditorStore.getState().document).toBe(edited);
  expect(useEditorStore.getState().history).toBe(editedHistory);
});

it('waits until an in-progress edit settles', async () => {
  const document = createBlankDocument(6000, 4000);
  useEditorStore.getState().setDocument(document);
  editIsActive.mockReturnValue(true);
  renderHook(() => useDocumentTabPreview(renderer, document, 'a', false, 0, editIsActive));
  await act(async () => { await vi.advanceTimersByTimeAsync(350); });
  expect(captureDocumentTabPreview).not.toHaveBeenCalled();
  editIsActive.mockReturnValue(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(350); });
  expect(captureDocumentTabPreview).toHaveBeenCalledOnce();
});

it('does not publish an encoding that finishes after the document is replaced', async () => {
  const document = createBlankDocument(6000, 4000);
  useEditorStore.getState().setDocument(document);
  let finish!: (preview: string) => void;
  vi.mocked(captureDocumentTabPreview).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const { unmount } = renderHook(() => useDocumentTabPreview(renderer, document, 'a', false, 0, editIsActive));
  await act(async () => { await vi.advanceTimersByTimeAsync(350); });
  useEditorStore.getState().setDocument(createBlankDocument(6000, 4000));
  unmount();
  await act(async () => { finish('stale'); });
  expect(useDocumentTabsStore.getState().tabs[0].preview).toBeUndefined();
});
