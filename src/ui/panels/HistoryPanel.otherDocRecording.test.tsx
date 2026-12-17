// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { DocumentTabStrip } from '@/ui/layout/DocumentTabStrip';
import { HistoryPanel } from './HistoryPanel';
import { setHistoryRecordingDocument, tieHistoryRecordingTab, useHistoryRecordingStore } from './HistoryPanelRecording';

vi.mock('./recorded-lazy/RecordedAutomationHost', () => ({
  default: () => <div data-testid="recording-host">Recording stopped</div>,
}));
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });

const TABS: DocumentTabSummary[] = [
  { id: 'tab-a', title: 'Beach walk', kind: 'document', dirty: false, memoryBytes: 0 },
  { id: 'tab-b', title: 'Garden', kind: 'document', dirty: false, memoryBytes: 0 },
];

function makeActions(activeDocumentTabId: string, extra: Partial<CanvasActions> = {}) {
  return {
    activeDocumentTabId, canAddDocumentTab: true, closeDocumentTab: vi.fn(async () => undefined),
    captureHistoryThumbnail: vi.fn(async () => null), createNewDocument: vi.fn(async () => undefined), documentTabs: TABS, documentTabsBusy: false,
    documentTabsMemoryLabel: '', switchDocumentTab: vi.fn(async () => undefined), ...extra,
  } as unknown as CanvasActions;
}

function Bridge({ actions, children }: { actions: CanvasActions; children: React.ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => { setActions(actions); return () => setActions(null); }, [actions, setActions]);
  return <>{children}</>;
}

afterEach(() => {
  cleanup();
  setHistoryRecordingDocument(null);
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

describe('History while another tab records', () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro', collapsedPanels: { ...useEditorStore.getState().collapsedPanels, history: false } });
  });

  it('names the recording tab, offers Show, and never offers a second Record', async () => {
    const docA = createBlankDocument(8, 8, 'A');
    useEditorStore.getState().setDocument(docA);
    const panel = (actions: CanvasActions) => <TooltipProvider><CanvasActionsProvider><Bridge actions={actions}><HistoryPanel /></Bridge></CanvasActionsProvider></TooltipProvider>;
    const view = render(panel(makeActions('tab-a')));
    fireEvent.click(screen.getByRole('button', { name: /^Record:/ }));
    await screen.findByTestId('recording-host');
    act(() => tieHistoryRecordingTab(docA.id, 'tab-a'));

    const onB = makeActions('tab-b');
    act(() => useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'B')));
    view.rerender(panel(onB));

    expect(screen.getByTestId('recording-host').closest('[hidden]')).not.toBeNull();
    expect(screen.queryByText(/Recording stopped/)?.closest('[hidden]') ?? 'hidden-or-absent').not.toBeNull();
    expect(screen.getByText('Recording in Beach walk')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Record:/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show Beach walk' }));
    expect(onB.switchDocumentTab).toHaveBeenCalledWith('tab-a');
    expect(useHistoryRecordingStore.getState().documentId).toBe(docA.id);
  });

  it('R6: a tab that changed document in place is not restored by a later tab-first switch', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const strip = (actions: CanvasActions) => <TooltipProvider><CanvasActionsProvider><Bridge actions={actions}><DocumentTabStrip /></Bridge></CanvasActionsProvider></TooltipProvider>;
    const setDoc = (id: string) => useEditorStore.setState({ document: { id } as never });
    setDoc('doc-a');
    const view = render(strip(makeActions('tab-a')));
    act(() => setHistoryRecordingDocument('doc-a'));
    const renamed = TABS.map((tab) => (tab.id === 'tab-a' ? { ...tab, title: 'Other file' } : tab));
    act(() => setDoc('doc-x'));
    view.rerender(strip(makeActions('tab-a', { documentTabs: renamed })));
    now += 60_000;
    view.rerender(strip(makeActions('tab-b', { documentTabs: renamed })));
    act(() => setDoc('doc-b'));
    view.rerender(strip(makeActions('tab-b', { documentTabs: renamed })));
    const labels = [...view.container.querySelectorAll('[data-recording-pill]')].map((n) => n.getAttribute('aria-label')).join('|');
    expect(labels).not.toMatch(/Recording in Other file/);
  });
});
