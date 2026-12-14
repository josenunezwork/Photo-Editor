// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { setHistoryRecordingDocument, useHistoryRecordingStore } from '@/ui/panels/HistoryPanelRecording';
import { TooltipProvider } from '@/ui/primitives';
import { DocumentTabStrip } from './DocumentTabStrip';

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });

const TABS: DocumentTabSummary[] = [
  { id: 'tab-a', title: 'Beach walk', kind: 'document', dirty: false, memoryBytes: 0 },
  { id: 'tab-b', title: 'Garden', kind: 'document', dirty: false, memoryBytes: 0 },
];

function makeActions(activeDocumentTabId: string, switchDocumentTab: CanvasActions['switchDocumentTab']) {
  return {
    activeDocumentTabId, canAddDocumentTab: true, closeDocumentTab: vi.fn(async () => undefined),
    createNewDocument: vi.fn(async () => undefined), documentTabs: TABS, documentTabsBusy: false,
    documentTabsMemoryLabel: '', switchDocumentTab,
  } as unknown as CanvasActions;
}

function Bridge({ actions }: { actions: CanvasActions }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => { setActions(actions); return () => setActions(null); }, [actions, setActions]);
  return <DocumentTabStrip />;
}

function setActiveDocument(id: string) {
  useEditorStore.setState({ document: { id } as unknown as ReturnType<typeof useEditorStore.getState>['document'] });
}

afterEach(() => {
  cleanup();
  setHistoryRecordingDocument(null);
  useDocumentTabsStore.setState({ activeTabId: null });
  vi.restoreAllMocks();
});

describe('DocumentTabStrip recording pill follows the recording document', () => {
  it('stays on the recording tab when another tab is active, and clicking returns to it with History forward', async () => {
    const focusPanel = vi.fn();
    useEditorStore.setState({ focusPanel } as never);
    // A completed switch publishes the active tab before it resolves, as CanvasView's does.
    const switchDocumentTab = vi.fn(async (tabId: string) => { useDocumentTabsStore.setState({ activeTabId: tabId }); }) as unknown as CanvasActions['switchDocumentTab'];
    setActiveDocument('doc-a');
    const view = render(<TooltipProvider><CanvasActionsProvider><Bridge actions={makeActions('tab-a', switchDocumentTab)} /></CanvasActionsProvider></TooltipProvider>);
    act(() => setHistoryRecordingDocument('doc-a'));

    // Activate B: editor now shows doc-b, but the recording stays with A.
    act(() => setActiveDocument('doc-b'));
    view.rerender(<TooltipProvider><CanvasActionsProvider><Bridge actions={makeActions('tab-b', switchDocumentTab)} /></CanvasActionsProvider></TooltipProvider>);

    expect(useHistoryRecordingStore.getState().tabId).toBe('tab-a');
    const tabA = view.container.querySelector('[data-document-tab="tab-a"]') as HTMLElement;
    const tabB = view.container.querySelector('[data-document-tab="tab-b"]') as HTMLElement;
    const pill = within(tabA).getByRole('button', { name: /Recording in Beach walk/ });
    expect(pill.textContent).toContain('Recording');
    expect(within(tabB).queryByRole('button', { name: /Recording/ })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Recording/ })).toHaveLength(1);

    fireEvent.click(pill);
    await waitFor(() => expect(vi.mocked(switchDocumentTab).mock.calls.map((call) => call[0])).toEqual(['tab-a']));
    await waitFor(() => expect(focusPanel).toHaveBeenCalledWith('history'));
  });

  it('does not tie the pill to a tab whose document is not the recording one', () => {
    setActiveDocument('doc-b');
    render(<TooltipProvider><CanvasActionsProvider><Bridge actions={makeActions('tab-b', vi.fn() as never)} /></CanvasActionsProvider></TooltipProvider>);
    act(() => setHistoryRecordingDocument('doc-a'));
    expect(useHistoryRecordingStore.getState().tabId).toBeNull();
  });
});
