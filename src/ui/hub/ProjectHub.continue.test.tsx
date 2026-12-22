// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { createBlankDocument } from '@/model/Document';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { readProjectGridView, writeProjectGridView } from '@/ui/projects/projectGridViewState';

import { CONTINUE_STRIP_COPY } from './continueStripCopy';
import { ProjectHub, type ProjectHubProps } from './ProjectHub';
import { PROJECT_HUB_SEARCH_COPY } from './projectHubSearchCopy';

const tabs: DocumentTabSummary[] = [
  { id: 'first', title: 'Retouch', kind: 'document', dirty: false, memoryBytes: 0 },
  { id: 'second', title: 'Retouch', kind: 'document', dirty: true, memoryBytes: 0 },
];

function props(onActivateTab: ProjectHubProps['onActivateTab']): ProjectHubProps {
  return {
    activeTabId: 'first', continueTabs: tabs, onActivateTab, hasLiveDocument: true,
    projectsSlot: null, newMeta: emptyCanvasActionMeta('new'),
    openMeta: emptyCanvasActionMeta('open'), pasteMeta: emptyCanvasActionMeta('paste'),
    sampleMeta: emptyCanvasActionMeta('sample'), sampleTourItems: [],
    quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
    onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(),
    onImportFolder: vi.fn(), onPasteImage: vi.fn(), onCreateSample: vi.fn(),
    onCreateNewDocument: vi.fn(), onOpenSampleTour: vi.fn(), recentPreview: [], recentAssets: {},
    onOpenRecent: vi.fn(),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function renderHub(onActivateTab: ProjectHubProps['onActivateTab']) {
  return render(<TooltipProvider><ProjectHub {...props(onActivateTab)} /></TooltipProvider>);
}

function card(id: string): HTMLButtonElement {
  const button = document.querySelector(`[data-hub-tab-card="${id}"]`);
  if (!(button instanceof HTMLButtonElement)) throw new Error(`Missing Continue card ${id}`);
  return button;
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    disconnect() {}
    observe() {}
    unobserve() {}
  });
  useEditorStore.setState({ hubOpen: true, document: createBlankDocument(100, 100, 'Retouch') });
  useLibraryStore.setState({ hydrated: true, projects: [], hubSection: 'start', hubAdaptiveLandingPending: false });
  useAgentWorkspaceStore.setState({ open: false, surface: 'legacy', liveRunGuard: false });
});

afterEach(() => {
  cleanup();
  clearProjectDocumentLinks();
  useDocumentTabsStore.setState({ tabs: [], activeTabId: '' });
  vi.unstubAllGlobals();
});

describe('Project Hub Continue ownership', () => {
  it('marks the exact current tab even when another tab has the same title', () => {
    renderHub(async () => false);

    expect(card('first').getAttribute('aria-current')).toBe('page');
    expect(card('first').getAttribute('data-hub-tab-current')).toBe('true');
    expect(card('second').getAttribute('aria-current')).toBeNull();
    expect(card('second').getAttribute('data-hub-tab-current')).toBeNull();
  });

  it('says Current only when there is another card to tell it from', () => {
    const { rerender } = renderHub(async () => false);
    expect(card('first').textContent).toContain(CONTINUE_STRIP_COPY.current);
    rerender(<TooltipProvider><ProjectHub {...props(async () => false)} continueTabs={tabs.slice(0, 1)} /></TooltipProvider>);
    expect(card('first').textContent).toBe('Retouch');
    expect(card('first').getAttribute('aria-current')).toBe('page');
  });

  it('tells two open documents with one title apart by their tab number', () => {
    renderHub(async () => false);

    expect(card('first').getAttribute('aria-label')).toBe('Continue editing Retouch, Tab 1');
    expect(card('second').getAttribute('aria-label')).toBe('Continue editing Retouch, Tab 2 (unsaved changes)');
    expect(card('first').textContent).toContain('Tab 1');
    expect(card('second').textContent).toContain('Tab 2');
  });

  it('puts Find an open document in the header beside search, with no row of its own', () => {
    renderHub(async () => false);
    const finder = document.querySelector('#project-hub [aria-label="Find an open document"]');

    expect(finder).not.toBeNull();
    expect(finder!.closest('header')).not.toBeNull();
  });

  it('shows no header quick actions on Recents or Projects (Start carries them)', () => {
    for (const [hubSection, hubProjectId] of [['recents', null], ['projects', null], ['projects', 'selected-project']] as const) {
      useLibraryStore.setState({ hubSection, hubProjectId });
      const view = renderHub(async () => false);
      expect(view.queryByRole('button', { name: 'Open File' })).toBeNull();
      expect(view.queryByRole('button', { name: 'Import folder' })).toBeNull();
      expect(view.queryByRole('button', { name: /new canvas setup/i })).toBeNull();
      view.unmount();
    }
  });

  it('keeps Hub-wide Search available while scoping Continue editing to the open project', () => {
    const catalogueDoc = createBlankDocument(1000, 1000, 'Catalogue Item');
    const mailboxDoc = createBlankDocument(1000, 1000, 'Mailbox Item');
    rememberProjectDocumentLink(catalogueDoc.id, { projectId: 'catalogue', refId: 'cat-1' });
    rememberProjectDocumentLink(mailboxDoc.id, { projectId: 'mailboxes', refId: 'box-1' });
    const scopedTabs: DocumentTabSummary[] = [
      { id: 'tab-cat', title: 'Catalogue Item', kind: 'document', dirty: false, memoryBytes: 0 },
      { id: 'tab-box', title: 'Mailbox Item', kind: 'document', dirty: true, memoryBytes: 0 },
      { id: 'tab-free', title: 'Standalone', kind: 'document', dirty: false, memoryBytes: 0 },
    ];
    useEditorStore.setState({ hubOpen: true, document: catalogueDoc });
    useDocumentTabsStore.setState({
      activeTabId: 'tab-cat',
      tabs: [
        { ...scopedTabs[0]!, session: null },
        { ...scopedTabs[1]!, session: { document: mailboxDoc } as never },
        { ...scopedTabs[2]!, session: { document: createBlankDocument(10, 10, 'Standalone') } as never },
      ],
    });
    useLibraryStore.setState({
      hydrated: true,
      hubSection: 'projects',
      hubProjectId: null,
      projects: [
        { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] },
        { id: 'mailboxes', name: 'Mailbox Hardware', createdAt: 2, updatedAt: 2, documents: [] },
      ],
    });

    const view = render(
      <TooltipProvider>
        <ProjectHub {...props(async () => false)} activeTabId="tab-cat" continueTabs={scopedTabs} />
      </TooltipProvider>,
    );
    expect(view.queryByRole('combobox', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel })).not.toBeNull();
    expect(view.container.querySelectorAll('[data-hub-tab-card]')).toHaveLength(3);

    // On a project's own page the strip shows only that project's open photos, and only while one has unsaved changes:
    // the page's grid already shows the photo, and a saved one needs no row above it.
    act(() => useLibraryStore.setState({ hubProjectId: 'catalogue' }));
    expect(view.getByRole('combobox', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel })).toBeTruthy();
    expect(view.container.querySelectorAll('[data-hub-tab-card]')).toHaveLength(0);

    act(() => useLibraryStore.setState({ hubProjectId: 'mailboxes' }));
    expect([...view.container.querySelectorAll('[data-hub-tab-card]')].map((el) => el.getAttribute('data-hub-tab-card'))).toEqual(['tab-box']);
  });

  it('keeps Continue available after a refused or rejected activation', async () => {
    const onActivateTab = vi.fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('Switch refused'));
    renderHub(onActivateTab);

    fireEvent.click(card('second'));
    await act(async () => { await Promise.resolve(); });
    expect(useEditorStore.getState().hubOpen).toBe(true);

    fireEvent.click(card('second'));
    await act(async () => { await Promise.resolve(); });
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(onActivateTab).toHaveBeenNthCalledWith(1, 'second');
    expect(onActivateTab).toHaveBeenNthCalledWith(2, 'second');
  });

  it('lets only the latest confirmed request close the Hub', async () => {
    const first = deferred<boolean>();
    const second = deferred<boolean>();
    const onActivateTab = vi.fn((id: string) => id === 'first' ? first.promise : second.promise);
    renderHub(onActivateTab);

    fireEvent.click(card('first'));
    fireEvent.click(card('second'));
    await act(async () => { first.resolve(true); await first.promise; });
    expect(useEditorStore.getState().hubOpen).toBe(true);

    await act(async () => { second.resolve(true); await second.promise; });
    expect(useEditorStore.getState().hubOpen).toBe(false);
    expect(onActivateTab.mock.calls.map(([id]) => id)).toEqual(['first', 'second']);
  });

  it('does not let a prior request close a reopened Hub', async () => {
    const pending = deferred<boolean>();
    renderHub(() => pending.promise);

    fireEvent.click(card('first'));
    act(() => useEditorStore.getState().setHubOpen(false));
    act(() => useEditorStore.getState().setHubOpen(true));
    await act(async () => { pending.resolve(true); await pending.promise; });

    expect(useEditorStore.getState().hubOpen).toBe(true);
  });

  it('persists and restores project detail scrollTop across leaving and returning to the Hub', () => {
    localStorage.clear();
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'proj-scroll' });
    const first = render(
      <TooltipProvider>
        <ProjectHub {...props(async () => false)} projectsSlot={<div data-project-detail="proj-scroll" />} />
      </TooltipProvider>,
    );
    const pane = first.container.querySelector<HTMLElement>('[data-project-detail="proj-scroll"]')!;
    pane.scrollTop = 320;
    first.unmount();

    expect(readProjectGridView('proj-scroll').scrollTop).toBe(320);

    writeProjectGridView('proj-scroll', { scrollTop: 320 });
    const returned = render(
      <TooltipProvider>
        <ProjectHub {...props(async () => false)} projectsSlot={<div data-project-detail="proj-scroll" />} />
      </TooltipProvider>,
    );
    expect(returned.container.querySelector<HTMLElement>('[data-project-detail="proj-scroll"]')?.scrollTop).toBe(320);
  });

  it('does not overwrite saved scrollTop with 0 when leaving while a project detail scroll restore is still pending', () => {
    localStorage.clear();
    writeProjectGridView('proj-pending-scroll', { scrollTop: 480 });
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'proj-pending-scroll' });
    const view = render(
      <TooltipProvider>
        <ProjectHub {...props(async () => false)} projectsSlot={<div data-project-detail="proj-pending-scroll" data-project-scroll-pending="true" />} />
      </TooltipProvider>,
    );
    const pane = view.container.querySelector<HTMLElement>('[data-project-detail="proj-pending-scroll"]')!;
    pane.scrollTop = 0;
    view.unmount();

    expect(readProjectGridView('proj-pending-scroll').scrollTop).toBe(480);
  });
});
