// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { clearProjectDocumentLinks } from '@/ui/projects/projectDocumentLinkage';
import { DocumentTabStrip } from './DocumentTabStrip';
import { DOCUMENT_TAB_MENU_COPY } from './documentTabStripCopy';

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
  configurable: true,
  value: vi.fn(),
});

function makeActions(
  overrides: Partial<Pick<
    CanvasActions,
    | 'activeDocumentTabId'
    | 'canAddDocumentTab'
    | 'closeDocumentTab'
    | 'documentTabs'
    | 'documentTabsBusy'
    | 'documentTabsMemoryLabel'
    | 'duplicateDocumentTab'
    | 'switchDocumentTab'
  >> = {},
) {
  return {
    activeDocumentTabId: 'tab-a',
    canAddDocumentTab: true,
    closeDocumentTab: vi.fn(async () => undefined),
    createNewDocument: vi.fn(async () => undefined),
    documentTabs: [
      { id: 'tab-a', title: 'First draft', kind: 'document', dirty: false, memoryBytes: 0 },
      { id: 'tab-b', title: 'Second draft', kind: 'document', dirty: true, memoryBytes: 2 * 1024 * 1024 },
    ] satisfies DocumentTabSummary[],
    documentTabsBusy: false,
    documentTabsMemoryLabel: '2 tabs · 2.0 MB live session',
    switchDocumentTab: vi.fn(async () => undefined),
    ...overrides,
  } as unknown as CanvasActions;
}

function ActionsBridge({ actions }: { actions: CanvasActions }) {
  const { setActions } = useCanvasActionsRegistry();

  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);

  return <DocumentTabStrip />;
}

function renderStrip(actions: CanvasActions) {
  return render(
    <TooltipProvider><CanvasActionsProvider>
      <ActionsBridge actions={actions} />
    </CanvasActionsProvider></TooltipProvider>,
  );
}

afterEach(() => {
  cleanup();
  clearProjectDocumentLinks();
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useEditorStore.setState({ hubOpen: false, document: null });
  useLibraryStore.setState({ projects: [], hubProjectId: null, hubSection: 'start' });
  vi.clearAllMocks();
});

describe('DocumentTabStrip', () => {

  describe('the menu on a tab', () => {
    const four: DocumentTabSummary[] = ['a', 'b', 'c', 'd'].map((id) => (
      { id: 'tab-' + id, title: 'Photo ' + id, kind: 'document' as const, dirty: id === 'c', memoryBytes: 0 }));
    /** A close that answers as the canvas does; `stopAt` is the tab whose question is cancelled. */
    const closing = (stopAt?: string) => vi.fn(async (tabId: string, observer?: Parameters<CanvasActions['closeDocumentTab']>[1]) => {
      observer?.({ phase: 'settled', outcome: { disposition: tabId === stopAt ? 'cancelled' : 'completed', code: 'none' } });
    });
    const open = async (tab: string) => {
      fireEvent.contextMenu(screen.getByRole('tab', { name: tab }), { clientX: 40, clientY: 20 });
      return screen.findByRole('menu', { name: DOCUMENT_TAB_MENU_COPY.label(tab.replace(', unsaved changes', '')) }, { timeout: 20_000 });
    };
    const choose = async (menu: HTMLElement, name: string) => {
      fireEvent.click(within(menu).getByRole('menuitem', { name }));
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      await waitFor(() => expect(screen.getByRole('navigation', { name: 'Open documents' }).getAttribute('data-document-tabs-busy')).toBe('false'));
    };
    const closed = (spy: ReturnType<typeof closing>) => spy.mock.calls.map(([id]) => id);

    it('closes the others one at a time through the tab’s own close, the active one last', async () => {
      const closeDocumentTab = closing();
      renderStrip(makeActions({ closeDocumentTab, documentTabs: four }));
      await choose(await open('Photo b'), DOCUMENT_TAB_MENU_COPY.closeOthers);
      expect(closed(closeDocumentTab)).toEqual(['tab-c', 'tab-d', 'tab-a']);
    });

    it('stops at the first question that is cancelled', async () => {
      const closeDocumentTab = closing('tab-c');
      renderStrip(makeActions({ closeDocumentTab, documentTabs: four }));
      await choose(await open('Photo a'), DOCUMENT_TAB_MENU_COPY.closeRight);
      expect(closed(closeDocumentTab)).toEqual(['tab-b', 'tab-c']);
    });

    it('closes only saved documents with Close Saved', async () => {
      const closeDocumentTab = closing();
      renderStrip(makeActions({ closeDocumentTab, documentTabs: four }));
      await choose(await open('Photo c, unsaved changes'), DOCUMENT_TAB_MENU_COPY.closeSaved);
      expect(closed(closeDocumentTab)).toEqual(['tab-b', 'tab-d', 'tab-a']);
    });
  });

  describe('button tooltips', () => {
    async function tooltipText(element: HTMLElement): Promise<string> {
      act(() => { element.focus(); });
      const text = (await screen.findByRole('tooltip')).textContent ?? '';
      act(() => { element.blur(); });
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
      return text;
    }
  });

  describe('keys and presses that belong to the tab, not the canvas', () => {
  });
});
