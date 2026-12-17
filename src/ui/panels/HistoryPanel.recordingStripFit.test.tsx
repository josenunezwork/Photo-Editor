// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HistoryPanel } from './HistoryPanel';
import RecordedAutomationHost from './recorded-lazy/RecordedAutomationHost';

function classesOf(element: Element | null): string[] {
  return (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
}

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro', collapsedPanels: { ...useEditorStore.getState().collapsedPanels, history: false } });
  useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Strip fit'));
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

describe('History recording strip fits one line', () => {
  it('the recording row never wraps and clips instead of overflowing sideways', async () => {
    render(<TooltipProvider><CanvasActionsProvider><HistoryPanel /></CanvasActionsProvider></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: /^Record:/ }));
    await waitFor(() => expect(document.querySelector('[data-history-recording-row] [role="status"]')).toBeTruthy(), { timeout: 4000 });
    const row = document.querySelector('[data-history-recording-row]');
    expect(row).toBeTruthy();
    const rowClasses = classesOf(row);
    expect(rowClasses).not.toContain('flex-wrap');
    expect(rowClasses).toEqual(expect.arrayContaining(['flex', 'flex-nowrap', 'min-w-0', 'overflow-hidden']));
  });

  it('the live strip shrinks, truncates its label with a full-text title, and keeps Stop and Cancel reachable', () => {
    const documentId = useEditorStore.getState().document!.id;
    render(<CanvasActionsProvider><RecordedAutomationHost onEnd={() => undefined} session={{ documentId, startIndex: 0, anchor: null }} /></CanvasActionsProvider>);
    const strip = screen.getByRole('status');
    const stripClasses = classesOf(strip);
    expect(stripClasses).toEqual(expect.arrayContaining(['min-w-0', 'flex-1', 'whitespace-nowrap']));
    expect(stripClasses).not.toContain('shrink-0');
    const label = strip.querySelector('[data-recording-label]');
    expect(label).toBeTruthy();
    expect(classesOf(label)).toEqual(expect.arrayContaining(['min-w-0', 'truncate']));
    expect(label?.getAttribute('title')).toBeTruthy();
    const buttons = Array.from(strip.querySelectorAll('button'));
    expect(buttons.length).toBe(2);
    for (const button of buttons) expect(classesOf(button)).toContain('shrink-0');
  });
});
