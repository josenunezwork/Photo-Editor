// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createEmptyDocumentTab, type DocumentTabSummary } from '@/lib/document/documentTabs';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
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
  describe('the way back to the project', () => {
    const photo = (id: string, title: string) => ({ id, title, width: 4, height: 4 }) as LibraryDocumentRef;
    const project = (name: string, documents: LibraryDocumentRef[], more: Partial<LibraryProject> = {}): LibraryProject =>
      ({ id: 'project', name, createdAt: 1, updatedAt: 1, documents, ...more });
    const show = (value: LibraryProject, title = 'IMG_2042', more: Partial<CanvasActions> = {}) => {
      const document = createDocument({ id: 'doc', name: title, width: 4, height: 4, layers: [] });
      useEditorStore.setState({ document });
      useLibraryStore.setState({ projects: [value] });
      rememberProjectDocumentLink('doc', { projectId: 'project', refId: 'ref', projectCreatedAt: 1 });
      const leaveEditorForProjectHub = vi.fn(async () => true);
      renderStrip({ ...makeActions({
        documentTabs: [{ id: 'tab-a', title, kind: 'document', dirty: false, memoryBytes: 0 }],
      }), leaveEditorForProjectHub, ...more } as unknown as CanvasActions);
      return leaveEditorForProjectHub;
    };
    const back = () => screen.getByRole('button', { name: /^Back to/ });

    it.each([
      ['Projects', 'one photo, same name', project('IMG_2042', [photo('ref', 'IMG_2042')])],
      ['Projects', 'one photo, same name but for the file type', project('IMG_2042', [photo('ref', 'IMG_2042.jpg')]), 'IMG_2042.jpg'],
      ['Spring', 'one photo, another name', project('Spring', [photo('ref', 'IMG_2042')])],
      ['Vol. 1', 'one photo, a name that differs after a dot', project('Vol. 1', [photo('ref', 'Vol. 2')]), 'Vol. 2'],
      ['IMG_2042', 'two photos', project('IMG_2042', [photo('ref', 'IMG_2042'), photo('other', 'IMG_2043')])],
      ['IMG_2042', 'a second photo that cannot be read', project('IMG_2042', [photo('ref', 'IMG_2042')], { unreadablePhotos: [{ index: 1 }] })],
    ])('reads “%s” for %s, and leads to that project', (text, _case, value, title?: string) => {
      const leave = show(value, title);
      expect(back().textContent).toBe(text);
      expect(back().getAttribute('aria-label')).toBe(text === 'Projects' ? `Back to “${value.name}” in Projects` : `Back to “${value.name}”`);
      fireEvent.click(back());
      expect(leave.mock.calls).toEqual([[{ section: 'projects', projectId: 'project' }]]);
    });

    it('takes the project’s name again when a photo is added or the project is renamed', () => {
      const alone = project('IMG_2042', [photo('ref', 'IMG_2042')]);
      show(alone);
      const becomes = (value: LibraryProject) => { act(() => useLibraryStore.setState({ projects: [value] })); return back().textContent; };
      expect(back().textContent).toBe('Projects');
      expect(becomes({ ...alone, documents: [...alone.documents, photo('other', 'IMG_2043')] })).toBe('IMG_2042');
      expect(becomes(alone)).toBe('Projects');
      expect(becomes({ ...alone, name: 'Spring' })).toBe('Spring');
    });

    it('leaves the unsaved work of both tabs alone when one photo is open twice', () => {
      const value = project('IMG_2042', [photo('ref', 'IMG_2042')]);
      const documents = ['doc', 'again'].map((id) => createDocument({ id, name: 'IMG_2042', width: 4, height: 4, layers: [] }));
      const session = (index: number) => ({ document: documents[index], dirty: index === 0 }) as never;
      const sessions = ['tab-a', 'tab-b'].map((id, index) => (
        { ...createEmptyDocumentTab(id), title: 'IMG_2042', dirty: index === 0, session: session(index) }));
      useDocumentTabsStore.getState().publish(sessions, 'tab-a');
      rememberProjectDocumentLink('again', { projectId: 'project', refId: 'ref', projectCreatedAt: 1 });
      const at = (active: number) => makeActions({ activeDocumentTabId: sessions[active]!.id, documentTabs: sessions });
      useEditorStore.setState({ document: documents[0], dirty: true });
      useLibraryStore.setState({ projects: [value] });
      rememberProjectDocumentLink('doc', { projectId: 'project', refId: 'ref', projectCreatedAt: 1 });
      const before = useDocumentTabsStore.getState().tabs;

      const view = renderStrip(at(0));
      const seen = [back().textContent];
      for (const active of [1, 0]) {
        act(() => useEditorStore.setState({ document: documents[active], dirty: active === 0 }));
        view.rerender(<TooltipProvider><CanvasActionsProvider><ActionsBridge actions={at(active)} /></CanvasActionsProvider></TooltipProvider>);
        seen.push(back().textContent);
      }
      expect(seen).toEqual(['Projects', 'Projects', 'Projects']);
      expect(useDocumentTabsStore.getState().tabs).toBe(before);
      expect(before.map((tab) => [tab.session?.document, tab.dirty])).toEqual([[documents[0], true], [documents[1], false]]);
      expect(useEditorStore.getState()).toMatchObject({ dirty: true, document: documents[0] });
      expect(useLibraryStore.getState().projects).toEqual([value]);
    });
  });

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
});
