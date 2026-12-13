// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { HistoryPanel } from './HistoryPanel';
import { setHistoryRecordingDocument, tieHistoryRecordingTab, useHistoryRecordingStore } from './HistoryPanelRecording';

const hostLife = vi.hoisted(() => ({ mounts: 0, unmounts: 0 }));
vi.mock('./recorded-lazy/RecordedAutomationHost', async () => {
  const React = await import('react');
  function MockHost() {
    React.useEffect(() => { hostLife.mounts += 1; return () => { hostLife.unmounts += 1; }; }, []);
    return <div data-testid="recording-host">host</div>;
  }
  return { default: MockHost };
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

  it('the hidden recording host row is really hidden: no display utility that beats [hidden]', async () => {
    const docA = createBlankDocument(8, 8, 'A');
    useEditorStore.getState().setDocument(docA);
    const panel = (actions: CanvasActions) => <TooltipProvider><CanvasActionsProvider><Bridge actions={actions}><HistoryPanel /></Bridge></CanvasActionsProvider></TooltipProvider>;
    const view = render(panel(makeActions('tab-a')));
    fireEvent.click(screen.getByRole('button', { name: /^Record:/ }));
    await screen.findByTestId('recording-host');
    act(() => tieHistoryRecordingTab(docA.id, 'tab-a'));
    act(() => useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'B')));
    view.rerender(panel(makeActions('tab-b')));
    const wrapper = screen.getByTestId('recording-host').closest('[hidden]');
    expect(wrapper).not.toBeNull();
    // Tailwind 3 preflight: [hidden]{display:none} has the same specificity as .flex and comes first,
    // so a hidden element with class "flex" computes display:flex and is painted.
    expect(wrapper?.className.split(/\s+/).filter((c) => /^(flex|grid|block|inline-flex|inline-block|inline)$/.test(c))).toEqual([]);
  });
});
