// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { setHistoryRecordingDocument } from '@/ui/panels/HistoryPanelRecording';
import { DocumentTabStrip } from './DocumentTabStrip';
import { DOCUMENT_TAB_STRIP_COPY } from './documentTabStripCopy';

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });

afterEach(() => {
  cleanup();
  setHistoryRecordingDocument(null);
  vi.restoreAllMocks();
});

function renderStrip() {
  return render(<TooltipProvider><CanvasActionsProvider><DocumentTabStrip /></CanvasActionsProvider></TooltipProvider>);
}

describe('DocumentTabStrip recording indicator', () => {
  it('shows nothing while not recording', () => {
    renderStrip();
    expect(screen.queryByRole('button', { name: DOCUMENT_TAB_STRIP_COPY.recordingAction })).toBeNull();
  });

  it('shows a recording pill that brings History forward to stop', () => {
    const focusPanel = vi.fn<(panel: string) => void>();
    useEditorStore.setState({ focusPanel: focusPanel as (panel: Parameters<ReturnType<typeof useEditorStore.getState>['focusPanel']>[0]) => void });
    renderStrip();
    act(() => setHistoryRecordingDocument('doc-1'));
    const pill = screen.getByRole('button', { name: DOCUMENT_TAB_STRIP_COPY.recordingAction });
    expect(pill.textContent).toContain(DOCUMENT_TAB_STRIP_COPY.recording);
    fireEvent.click(pill);
    expect(focusPanel).toHaveBeenCalledWith('history');
    act(() => setHistoryRecordingDocument(null));
    expect(screen.queryByRole('button', { name: DOCUMENT_TAB_STRIP_COPY.recordingAction })).toBeNull();
  });
});
