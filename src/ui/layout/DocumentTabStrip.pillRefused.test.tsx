// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { setHistoryRecordingDocument } from '@/ui/panels/HistoryPanelRecording';
import { TooltipProvider } from '@/ui/primitives';
import { DocumentTabStrip } from './DocumentTabStrip';

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });

function makeTabs(memoryBytes = 0): DocumentTabSummary[] {
  return [
    { id: 'tab-a', title: 'Beach walk', kind: 'document', dirty: false, memoryBytes },
    { id: 'tab-b', title: 'Garden', kind: 'document', dirty: false, memoryBytes: 0 },
  ];
}

function makeActions(activeDocumentTabId: string, switchDocumentTab: CanvasActions['switchDocumentTab'], tabs = makeTabs()) {
  return {
    activeDocumentTabId, canAddDocumentTab: true, closeDocumentTab: vi.fn(async () => undefined),
    createNewDocument: vi.fn(async () => undefined), documentTabs: tabs, documentTabsBusy: false,
    documentTabsMemoryLabel: '', switchDocumentTab,
  } as unknown as CanvasActions;
}

function Bridge({ actions }: { actions: CanvasActions }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => { setActions(actions); return () => setActions(null); }, [actions, setActions]);
  return <DocumentTabStrip />;
}

const ui = (actions: CanvasActions) => <TooltipProvider><CanvasActionsProvider><Bridge actions={actions} /></CanvasActionsProvider></TooltipProvider>;

function setActiveDocument(id: string) {
  useEditorStore.setState({ document: { id } as unknown as ReturnType<typeof useEditorStore.getState>['document'] });
}

// Recording in A, then B made active: the pill sits on A while B is the active tab.
function recordOnAThenShowB(switchDocumentTab: CanvasActions['switchDocumentTab']) {
  setActiveDocument('doc-a');
  useDocumentTabsStore.setState({ activeTabId: 'tab-a' });
  const view = render(ui(makeActions('tab-a', switchDocumentTab)));
  act(() => setHistoryRecordingDocument('doc-a'));
  act(() => setActiveDocument('doc-b'));
  act(() => useDocumentTabsStore.setState({ activeTabId: 'tab-b' }));
  view.rerender(ui(makeActions('tab-b', switchDocumentTab)));
  const tabA = view.container.querySelector('[data-document-tab="tab-a"]') as HTMLElement;
  return within(tabA).getByRole('button', { name: /Recording in Beach walk/ });
}

afterEach(() => {
  cleanup();
  setHistoryRecordingDocument(null);
  useDocumentTabsStore.setState({ activeTabId: null });
  vi.restoreAllMocks();
});

describe('DocumentTabStrip recording pill when the switch is refused', () => {
  it('leaves the panels alone when the switch back to the recording tab is refused', async () => {
    const focusPanel = vi.fn();
    useEditorStore.setState({ focusPanel } as never);
    // A refused switch resolves (toast + recovery banner) and leaves the active tab unchanged.
    const switchDocumentTab = vi.fn(async () => undefined) as unknown as CanvasActions['switchDocumentTab'];
    const pill = recordOnAThenShowB(switchDocumentTab);

    fireEvent.click(pill);
    await waitFor(() => expect(switchDocumentTab).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(useDocumentTabsStore.getState().activeTabId).toBe('tab-b');
    expect(focusPanel).not.toHaveBeenCalled();
  });

  it('still brings History forward when the switch lands on the recording tab', async () => {
    const focusPanel = vi.fn();
    useEditorStore.setState({ focusPanel } as never);
    const switchDocumentTab = vi.fn(async (tabId: string) => {
      useDocumentTabsStore.setState({ activeTabId: tabId });
    }) as unknown as CanvasActions['switchDocumentTab'];
    const pill = recordOnAThenShowB(switchDocumentTab);

    fireEvent.click(pill);
    await waitFor(() => expect(focusPanel).toHaveBeenCalledWith('history'));
  });
});

describe('DocumentTabStrip tab tooltip memory', () => {
  it('reads a 4.5 GiB tab as 4.5 GB, with the strip formatter', () => {
    render(ui(makeActions('tab-a', vi.fn() as never, makeTabs(4.5 * 1024 ** 3))));
    const tab = document.getElementById('document-tab-tab-a') as HTMLElement;
    expect(tab.title).toContain('4.5 GB');
    expect(tab.title).not.toContain('4608');
  });

  it('never shows 0.0 MB for a small live session', () => {
    render(ui(makeActions('tab-a', vi.fn() as never, makeTabs(2048))));
    const tab = document.getElementById('document-tab-tab-a') as HTMLElement;
    expect(tab.title).not.toContain('0.0 MB');
    expect(tab.title).toContain('2.0 KB');
  });
});
