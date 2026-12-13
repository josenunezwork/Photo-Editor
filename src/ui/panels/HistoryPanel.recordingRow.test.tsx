// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HistoryPanel } from './HistoryPanel';
import { useHistoryRecordingStore } from './HistoryPanelRecording';

vi.mock('./recorded-lazy/RecordedAutomationHost', () => ({
  default: ({ onEnd }: { onEnd: () => void }) => <div data-testid="recording-host"><button onClick={onEnd} type="button">Cancel recording</button></div>,
}));

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro', collapsedPanels: { ...useEditorStore.getState().collapsedPanels, history: false } });
  useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Recording row'));
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

describe('HistoryPanel recording row', () => {
  it('puts the recording strip on its own row, apart from Undo and Redo, and publishes the recording state', async () => {
    render(<TooltipProvider><CanvasActionsProvider><HistoryPanel /></CanvasActionsProvider></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: /^Record:/ }));
    const host = await screen.findByTestId('recording-host');
    const row = host.closest('[data-history-recording-row]');
    expect(row).toBeTruthy();
    const undo = screen.getAllByRole('button').find((button) => /undo/i.test(button.getAttribute('aria-label') ?? ''));
    expect(undo).toBeTruthy();
    expect(row?.contains(undo!)).toBe(false);
    expect(undo!.parentElement?.contains(host)).toBe(false);
    expect(useHistoryRecordingStore.getState().documentId).toBe(useEditorStore.getState().document?.id);
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Cancel recording' })); });
    expect(useHistoryRecordingStore.getState().documentId).toBeNull();
  });
});
