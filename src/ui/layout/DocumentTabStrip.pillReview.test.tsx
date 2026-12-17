// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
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

function makeActions(activeDocumentTabId: string, switchDocumentTab: CanvasActions['switchDocumentTab'], extra: Partial<CanvasActions> = {}) {
  return {
    activeDocumentTabId, canAddDocumentTab: true, closeDocumentTab: vi.fn(async () => undefined),
    createNewDocument: vi.fn(async () => undefined), documentTabs: TABS, documentTabsBusy: false,
    documentTabsMemoryLabel: '', switchDocumentTab, ...extra,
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

function startOnA(switchDocumentTab: CanvasActions['switchDocumentTab']) {
  setActiveDocument('doc-a');
  const view = render(ui(makeActions('tab-a', switchDocumentTab)));
  act(() => setHistoryRecordingDocument('doc-a'));
  return view;
}

afterEach(() => {
  cleanup();
  setHistoryRecordingDocument(null);
  vi.restoreAllMocks();
});

describe('DocumentTabStrip recording pill review round 1', () => {
  it('F1: respects the strip busy guard', () => {
    useEditorStore.setState({ focusPanel: vi.fn() } as never);
    const switchDocumentTab = vi.fn(async () => undefined) as unknown as CanvasActions['switchDocumentTab'];
    const view = startOnA(switchDocumentTab);
    act(() => setActiveDocument('doc-b'));
    view.rerender(ui(makeActions('tab-b', switchDocumentTab, { documentTabsBusy: true })));
    const tabA = view.container.querySelector('[data-document-tab="tab-a"]') as HTMLElement;
    fireEvent.click(within(tabA).getByRole('button', { name: /Recording in Beach walk/ }));
    expect(switchDocumentTab).not.toHaveBeenCalled();
  });

  it('F2: in-tab pill is a tab stop', () => {
    const view = startOnA(vi.fn() as never);
    const tabA = view.container.querySelector('[data-document-tab="tab-a"]') as HTMLElement;
    expect(within(tabA).getByRole('button', { name: /Recording in Beach walk/ }).tabIndex).toBeGreaterThanOrEqual(0);
  });

  it('F3: label does not name a tab whose document is no longer the recording one', () => {
    const view = startOnA(vi.fn() as never);
    act(() => setActiveDocument('doc-x'));
    const renamed = TABS.map((tab) => (tab.id === 'tab-a' ? { ...tab, title: 'Other file' } : tab));
    view.rerender(ui(makeActions('tab-a', vi.fn() as never, { documentTabs: renamed })));
    expect(view.queryByRole('button', { name: /Recording in Other file/ })).toBeNull();
    expect(useHistoryRecordingStore.getState().documentId).toBe('doc-a');
  });

  it('F4: a wrong early tie is corrected once the recording document shows in its real tab', () => {
    setActiveDocument('doc-a');
    const view = render(ui(makeActions('tab-b', vi.fn() as never)));
    act(() => setHistoryRecordingDocument('doc-a'));
    view.rerender(ui(makeActions('tab-a', vi.fn() as never)));
    expect(useHistoryRecordingStore.getState().tabId).toBe('tab-a');
  });
});
