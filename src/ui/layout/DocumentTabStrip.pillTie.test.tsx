// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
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
  { id: 'tab-c', title: 'Third', kind: 'document', dirty: false, memoryBytes: 0 },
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


const pills = (c: HTMLElement) => [...c.querySelectorAll('[data-recording-pill]')].map((n) => `${n.getAttribute('data-recording-pill')}:${n.closest('[data-document-tab]')?.getAttribute('data-document-tab') ?? '-'}:${n.getAttribute('aria-label')}`);
describe('fable round 2', () => {
  it('R1: switch where the tab id lands before the document keeps the pill on tab-a', () => {
    const view = startOnA(vi.fn() as never);
    view.rerender(ui(makeActions('tab-b', vi.fn() as never)));
    act(() => setActiveDocument('doc-b'));
    view.rerender(ui(makeActions('tab-b', vi.fn() as never)));
    expect(useHistoryRecordingStore.getState().tabId).toBe('tab-a');
    expect(pills(view.container)).toEqual(['tab:tab-a:Recording in Beach walk: show it and History to stop or cancel']);
  });
  it('R2: after R1 order, going on to tab-c does not name Garden', () => {
    const view = startOnA(vi.fn() as never);
    view.rerender(ui(makeActions('tab-b', vi.fn() as never)));
    act(() => setActiveDocument('doc-b'));
    view.rerender(ui(makeActions('tab-b', vi.fn() as never)));
    act(() => setActiveDocument('doc-c'));
    view.rerender(ui(makeActions('tab-c', vi.fn() as never)));
    expect(pills(view.container).join('|')).not.toMatch(/Recording in Garden/);
  });
  it('R3: document-first order keeps the pill on tab-a', () => {
    const view = startOnA(vi.fn() as never);
    act(() => setActiveDocument('doc-b'));
    view.rerender(ui(makeActions('tab-b', vi.fn() as never)));
    expect(pills(view.container)).toEqual(['tab:tab-a:Recording in Beach walk: show it and History to stop or cancel']);
  });
  it('R4: stale tie: tab-a changed document, then another tab active, pill does not name tab-a', () => {
    const view = startOnA(vi.fn() as never);
    const renamed = TABS.map((tab) => (tab.id === 'tab-a' ? { ...tab, title: 'Other file' } : tab));
    act(() => setActiveDocument('doc-x'));
    view.rerender(ui(makeActions('tab-a', vi.fn() as never, { documentTabs: renamed })));
    act(() => setActiveDocument('doc-b'));
    view.rerender(ui(makeActions('tab-b', vi.fn() as never, { documentTabs: renamed })));
    expect(pills(view.container).join('|')).not.toMatch(/Recording in Other file/);
  });
  it('R5: busy pill on active tab does not focus history', () => {
    const focusPanel = vi.fn();
    useEditorStore.setState({ focusPanel } as never);
    const view = startOnA(vi.fn() as never);
    view.rerender(ui(makeActions('tab-a', vi.fn() as never, { documentTabsBusy: true })));
    fireEvent.click(view.container.querySelector('[data-recording-pill]') as HTMLElement);
    expect(focusPanel).not.toHaveBeenCalled();
  });
});
