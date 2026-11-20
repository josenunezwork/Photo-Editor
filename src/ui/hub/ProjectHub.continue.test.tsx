// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { createBlankDocument } from '@/model/Document';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';
import { readProjectGridView, writeProjectGridView } from '@/ui/projects/projectGridViewState';

import { ProjectHub, type ProjectHubProps } from './ProjectHub';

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

    expect(finder?.closest('header')).not.toBeNull();
  });

  it('names the open action Open File, once, on the hub sections that show the header actions', () => {
    for (const hubSection of ['projects', 'recents'] as const) {
      useLibraryStore.setState({ hubSection, hubProjectId: hubSection === 'projects' ? 'selected-project' : null });
      const rendered = renderHub(async () => false);
      const open = rendered.getAllByRole('button', { name: /open/i }).filter((button) => /file|image|pick/i.test(button.textContent ?? ''));
      expect(open.map((button) => button.textContent?.trim())).toEqual(['Open File']);
      expect(rendered.getByRole('button', { name: 'Open File' }).closest('header')).not.toBeNull();
      rendered.unmount();
    }
  });

  it('leaves photo entry to the project grid rather than repeating it in the header', () => {
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: null });
    const rendered = renderHub(async () => false);
    expect(rendered.queryByRole('button', { name: 'Open File' })).toBeNull();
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
});
