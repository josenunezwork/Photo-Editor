// @vitest-environment jsdom
import { useEffect, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_RUN_EMPTY_COPY as COPY } from '@/lib/shell/firstRunEmptyCopy';
import * as askRouting from '@/lib/shell/askEntryRouting';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { HistoryPanel } from './HistoryPanel';

function Registrar({ children, open }: { children: ReactNode; open: () => Promise<void> }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions({ openFilePicker: open, previewHistorySnapshot: vi.fn(), captureHistoryThumbnail: vi.fn(async () => null) } as unknown as CanvasActions);
    return () => setActions(null);
  }, [open, setActions]);
  return children;
}
function show(children: ReactNode, open = vi.fn(async () => undefined)) {
  render(<CanvasActionsProvider><Registrar open={open}><TooltipProvider>{children}</TooltipProvider></Registrar></CanvasActionsProvider>);
  return open;
}
beforeEach(() => {
  useEditorStore.getState().setDocument(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); useEditorStore.getState().setDocument(null); });

describe('empty editor panels', () => {
  it('the three no-photo bodies read exactly as designed', () => {
    expect(COPY.layersPhotoBody).toBe('Layers let you edit parts of a photo separately.');
    expect(COPY.historyPurpose).toBe('Your edits appear here so you can go back.');
  });
  it('invites a first edit, opens Ask without writing history, and retires the invitation after an edit', async () => {
    const openAsk = vi.spyOn(askRouting, 'openAskEntry').mockReturnValue(true);
    useEditorStore.getState().setDocument(createBlankDocument(16, 12));
    show(<HistoryPanel />);
    expect(screen.getByText(COPY.historyFirstEdit)).toBeTruthy();
    const history = useEditorStore.getState().history;
    const ask = screen.getByRole('button', { name: COPY.historyAsk });
    expect(ask.closest('[role="listbox"]')).toBeNull();
    fireEvent.click(ask);
    expect(openAsk).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history).toBe(history);
    act(() => { useEditorStore.getState().commitCompletedResourceCommand('First change', () => undefined, () => undefined); });
    await waitFor(() => expect(screen.queryByText(COPY.historyFirstEdit)).toBeNull());
  });
});
