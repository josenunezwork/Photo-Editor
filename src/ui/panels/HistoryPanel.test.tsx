// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEffect, type ReactNode } from 'react';

import { HistoryPanel, HistoryRow } from './HistoryPanel';
import { TooltipProvider } from '@/ui/primitives';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';

class ResizeObserverMock {
  disconnect() {}
  observe() {}
  unobserve() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

function ActionsRegistrar({ actions, children }: { actions: CanvasActions; children: ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);
  return <>{children}</>;
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  useEditorStore.getState().setDocument(null);
});

describe('HistoryRow visual scrub interaction', () => {
  it('uses the same preview request for keyboard focus as hover', () => {
    const onPreview = vi.fn();
    const onPreviewClear = vi.fn();
    const onRequestThumbnail = vi.fn();
    render(
      <TooltipProvider>
        <HistoryRow
        command={null}
        currentIndex={1}
        index={0}
        label="Brush stroke"
        onJump={() => undefined}
        onPreview={onPreview}
        onPreviewClear={onPreviewClear}
        onRequestThumbnail={onRequestThumbnail}
        thumbnail={null}
        thumbnailKey="test-command"
        thumbnailStatus="placeholder"
        />
      </TooltipProvider>,
    );

    const row = screen.getByRole('button', { name: /undo to this state: Brush stroke/i });
    fireEvent.mouseEnter(row);
    fireEvent.mouseLeave(row);
    fireEvent.focus(row);
    fireEvent.blur(row);

    expect(onRequestThumbnail).toHaveBeenCalledTimes(2);
    expect(onPreview).toHaveBeenNthCalledWith(1, 0, 'test-command', 'Brush stroke');
    expect(onPreview).toHaveBeenNthCalledWith(2, 0, 'test-command', 'Brush stroke');
    expect(onPreviewClear).toHaveBeenCalledTimes(2);
  });

  it('keeps a captured thumbnail when the history panel closes and reopens', async () => {
    const captureHistoryThumbnail = vi.fn(async () => ({ dataUrl: 'data:image/png;base64,history-thumb' }));
    const actions = {
      captureHistoryThumbnail,
      previewHistorySnapshot: vi.fn(),
    } as unknown as CanvasActions;
    const document = createBlankDocument(8, 8, 'Panel cache lifetime');
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);

    const view = render(
      <CanvasActionsProvider>
        <ActionsRegistrar actions={actions}>
          <TooltipProvider><HistoryPanel /></TooltipProvider>
        </ActionsRegistrar>
      </CanvasActionsProvider>,
    );

    await waitFor(() => expect(captureHistoryThumbnail).toHaveBeenCalledOnce());
    await waitFor(() => expect(view.container.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,history-thumb'));

    view.rerender(
      <CanvasActionsProvider>
        <ActionsRegistrar actions={actions}><TooltipProvider><div /></TooltipProvider></ActionsRegistrar>
      </CanvasActionsProvider>,
    );
    view.rerender(
      <CanvasActionsProvider>
        <ActionsRegistrar actions={actions}>
          <TooltipProvider><HistoryPanel /></TooltipProvider>
        </ActionsRegistrar>
      </CanvasActionsProvider>,
    );

    await waitFor(() => expect(view.container.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,history-thumb'));
    expect(captureHistoryThumbnail).toHaveBeenCalledOnce();
  });

  it('drops the previous document cache when the active document changes', async () => {
    const first = createBlankDocument(8, 8, 'First cache document');
    useEditorStore.getState().setDocument(first);
    const cache = useEditorStore.getState().historyThumbnailCache;
    cache.request('first-entry', async () => ({ dataUrl: 'data:image/png;base64,first' }));
    await waitFor(() => expect(cache.status('first-entry')).toBe('ready'));

    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Second cache document'));

    expect(cache.status('first-entry')).toBe('placeholder');
    expect(cache.memoryBytes).toBe(0);
    expect(useEditorStore.getState().historyThumbnailCache).not.toBe(cache);
  });

  it('clears the document cache with history', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Clear cache history'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    const cache = useEditorStore.getState().historyThumbnailCache;
    cache.request('current-entry', async () => ({ dataUrl: 'data:image/png;base64,current' }));
    await waitFor(() => expect(cache.status('current-entry')).toBe('ready'));

    useEditorStore.getState().clearHistory();

    expect(cache.status('current-entry')).toBe('placeholder');
    expect(cache.memoryBytes).toBe(0);
  });
});
