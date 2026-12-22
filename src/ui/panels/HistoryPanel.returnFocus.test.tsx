// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HistoryPanel } from './HistoryPanel';
import { HISTORY_TIMELINE_RETURN_CONFIRMED, HISTORY_TIMELINE_RETURN_DISMISS, HISTORY_TIMELINE_RETURN_REFUSED, HISTORY_TIMELINE_RETURN_SHOW } from './historyPanelCopy';
import { TooltipProvider } from '@/ui/primitives';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';

const { jumpToHistory } = useEditorStore.getState();

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro', collapsedPanels: { ...useEditorStore.getState().collapsedPanels, history: false } });
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ jumpToHistory });
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

function renderAndClickFirstStep(): HTMLElement {
  useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Return focus'));
  useEditorStore.getState().commitCompletedResourceCommand('Paint 0', () => undefined, () => undefined);
  useEditorStore.getState().commitCompletedResourceCommand('Paint 1', () => undefined, () => undefined);
  const { container } = render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
  const row = container.querySelector<HTMLButtonElement>('[role="option"][data-history-index="0"]');
  if (!row) throw new Error('History did not render the first command row.');
  fireEvent.click(row);
  const readout = container.querySelector<HTMLElement>('[data-history-current-state]');
  if (!readout) throw new Error('History did not render its current-state readout.');
  return readout;
}

/** Only a jump that did not land shows the notice and its buttons. */
function renderWithReturnNotice(): HTMLElement {
  useEditorStore.setState({ jumpToHistory: vi.fn(() => 'ran' as const) });
  const readout = renderAndClickFirstStep();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
  expect(readout.className).toContain('bg-control-fill');
  expect(screen.getByRole('status').textContent).toContain(HISTORY_TIMELINE_RETURN_REFUSED);
  return readout;
}

describe('History jump feedback', () => {
  it('announces a jump that landed without drawing a box or moving the timeline', () => {
    const readout = renderAndClickFirstStep();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain(HISTORY_TIMELINE_RETURN_CONFIRMED);
    expect(status.firstElementChild?.className).toBe('sr-only');
    expect(readout.className).not.toContain('bg-control-fill');
    expect(screen.queryByRole('button', { name: HISTORY_TIMELINE_RETURN_SHOW })).toBeNull();
    expect(screen.queryByRole('button', { name: HISTORY_TIMELINE_RETURN_DISMISS })).toBeNull();
  });
});

describe('History return notice focus', () => {
  it('hands focus to the current-state readout when the notice retires under it', () => {
    const readout = renderWithReturnNotice();
    const show = screen.getByRole('button', { name: HISTORY_TIMELINE_RETURN_SHOW });
    act(() => show.focus());
    expect(document.activeElement).toBe(show);

    act(() => useEditorStore.getState().undo());

    expect(screen.queryByRole('button', { name: HISTORY_TIMELINE_RETURN_SHOW })).toBeNull();
    expect(document.activeElement).toBe(readout);
  });

  it('hands focus to the readout from Dismiss when the window blurs', () => {
    const readout = renderWithReturnNotice();
    const dismiss = screen.getByRole('button', { name: HISTORY_TIMELINE_RETURN_DISMISS });
    act(() => dismiss.focus());

    act(() => { window.dispatchEvent(new Event('blur')); });

    expect(screen.queryByRole('button', { name: HISTORY_TIMELINE_RETURN_DISMISS })).toBeNull();
    expect(document.activeElement).toBe(readout);
  });

  it('never takes focus that already moved elsewhere', () => {
    renderWithReturnNotice();
    expect(screen.getByRole('button', { name: HISTORY_TIMELINE_RETURN_SHOW })).toBeTruthy();
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    act(() => elsewhere.focus());

    act(() => useEditorStore.getState().undo());

    expect(screen.queryByRole('button', { name: HISTORY_TIMELINE_RETURN_SHOW })).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });
});
