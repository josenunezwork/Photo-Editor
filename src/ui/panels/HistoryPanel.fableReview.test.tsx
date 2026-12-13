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

const hostLife = vi.hoisted(() => ({ mounts: 0, unmounts: 0 }));
vi.mock('./recorded-lazy/RecordedAutomationHost', async () => {
  const React = await import('react');
  return { default: () => {
    React.useEffect(() => { hostLife.mounts += 1; return () => { hostLife.unmounts += 1; }; }, []);
    return <div data-testid="recording-host">host</div>;
  } };
});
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
    expect(screen.queryByText(/Recording stopped/)).toBeNull();
    expect(screen.getByText('Recording in Beach walk').getAttribute('title')).toBe('Recording in Beach walk');
    const show = screen.getByRole('button', { name: 'Show Beach walk' });
    expect(show.textContent).toBe('Show');
    expect(screen.queryByRole('button', { name: /^Record:/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show Beach walk' }));
    expect(onB.switchDocumentTab).toHaveBeenCalledWith('tab-a');
    expect(useHistoryRecordingStore.getState().documentId).toBe(docA.id);
  });

  it('keeps the recording host (its captured contexts) alive across a visit to another tab', async () => {
    const docA = createBlankDocument(8, 8, 'A');
    useEditorStore.getState().setDocument(docA);
    const panel = (actions: CanvasActions) => <TooltipProvider><CanvasActionsProvider><Bridge actions={actions}><HistoryPanel /></Bridge></CanvasActionsProvider></TooltipProvider>;
    const view = render(panel(makeActions('tab-a')));
    fireEvent.click(screen.getByRole('button', { name: /^Record:/ }));
    await screen.findByTestId('recording-host');
    act(() => tieHistoryRecordingTab(docA.id, 'tab-a'));
    const before = { ...hostLife };
    act(() => useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'B')));
    view.rerender(panel(makeActions('tab-b')));
    act(() => useEditorStore.getState().setDocument(docA));
    view.rerender(panel(makeActions('tab-a')));
    await screen.findByTestId('recording-host');
    expect({ mounts: hostLife.mounts - before.mounts, unmounts: hostLife.unmounts - before.unmounts }).toEqual({ mounts: 0, unmounts: 0 });
  });

});
