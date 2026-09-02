// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const historyBookmarkMocks = vi.hoisted(() => ({
  loadHistoryBookmarks: vi.fn(() => []),
}));

vi.mock('@/lib/history/historyBookmarks', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/history/historyBookmarks')>();

  return {
    ...original,
    loadHistoryBookmarks: historyBookmarkMocks.loadHistoryBookmarks,
  };
});

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { HistoryPanel } from './HistoryPanel';

class ResizeObserverMock {
  disconnect() {}
  observe() {}
  unobserve() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

function ActionsRegistrar({
  actions,
  children,
}: {
  actions: CanvasActions;
  children: ReactNode;
}) {
  const { setActions } = useCanvasActionsRegistry();

  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);

  return <>{children}</>;
}

beforeEach(() => {
  historyBookmarkMocks.loadHistoryBookmarks.mockClear();
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useEditorStore.getState().setDocument(null);
});

describe('QR1a HistoryPanel hook firing discipline', () => {
  it('ignores same-id document rewraps with unchanged history but reacts to history and id changes', async () => {
    const initialDocument = createBlankDocument(8, 8, 'History hook pin');
    useEditorStore.getState().setDocument(initialDocument);
    const cache = useEditorStore.getState().historyThumbnailCache;
    const schedule = vi.spyOn(cache, 'schedule').mockImplementation(() => undefined);
    const actions = {
      captureHistoryThumbnail: vi.fn(),
      previewHistorySnapshot: vi.fn(),
    } as unknown as CanvasActions;

    render(
      <CanvasActionsProvider>
        <ActionsRegistrar actions={actions}>
          <TooltipProvider>
            <HistoryPanel />
          </TooltipProvider>
        </ActionsRegistrar>
      </CanvasActionsProvider>,
    );

    await waitFor(() => expect(schedule).toHaveBeenCalledOnce());
    expect(historyBookmarkMocks.loadHistoryBookmarks).toHaveBeenCalledOnce();
    expect(historyBookmarkMocks.loadHistoryBookmarks).toHaveBeenLastCalledWith(
      initialDocument.id,
    );

    act(() => {
      useEditorStore.setState({
        document: {
          ...initialDocument,
          revision: initialDocument.revision + 1,
        },
      });
    });

    expect(schedule).toHaveBeenCalledOnce();
    expect(historyBookmarkMocks.loadHistoryBookmarks).toHaveBeenCalledOnce();

    act(() => {
      useEditorStore.getState().commitCompletedResourceCommand(
        'QR1 history hook pin',
        () => undefined,
        () => undefined,
      );
    });

    await waitFor(() => expect(schedule).toHaveBeenCalledTimes(2));
    expect(historyBookmarkMocks.loadHistoryBookmarks).toHaveBeenCalledOnce();

    act(() => {
      useEditorStore.setState({
        document: {
          ...initialDocument,
          id: 'history-hook-pin-next-document',
          revision: initialDocument.revision + 2,
        },
      });
    });

    await waitFor(() => expect(schedule).toHaveBeenCalledTimes(3));
    expect(historyBookmarkMocks.loadHistoryBookmarks).toHaveBeenCalledTimes(2);
    expect(historyBookmarkMocks.loadHistoryBookmarks).toHaveBeenLastCalledWith(
      'history-hook-pin-next-document',
    );
  });
});
