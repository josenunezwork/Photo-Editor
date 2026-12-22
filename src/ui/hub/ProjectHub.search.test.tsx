// @vitest-environment jsdom
/**
 * Render guards for the hub search dropdown. These assert the *rendered tree* —
 * what the listbox contains, what the live region carries, what the highlight
 * does — rather than the shape of the source, because the two defects they close
 * (announcing the twenty-result cap as the match count, and a roving highlight
 * that never scrolls) were both invisible to every assertion this repo already
 * had. `ProjectHub.ask.test.tsx` is owned by another lane; this file is additive.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { LibraryProject } from '@/lib/library/types';
import type { RecentFileEntry } from '@/lib/recent/recent';
import { createBlankDocument } from '@/model/Document';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECT_LIFECYCLE_COPY } from '@/ui/projects/projectLifecycleCopy';
import { registerProjectDetailEscapeLayer } from '@/ui/projects/projectDetailEscape';

import { ProjectHub, type ProjectHubProps } from './ProjectHub';
import { PROJECT_HUB_SEARCH_COPY } from './projectHubSearchCopy';

function props(): ProjectHubProps {
  return {
    projectsSlot: null, continueTabs: [], onActivateTab: vi.fn(), hasLiveDocument: false,
    newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
    pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'),
    sampleTourItems: [],
    quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
    onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(),
    onImportFolder: vi.fn(), onPasteImage: vi.fn(), onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(),
    onOpenSampleTour: vi.fn(), recentPreview: [], recentAssets: {}, onOpenRecent: vi.fn(),
  };
}

function sunsets(count: number): LibraryProject[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index.toString()}`,
    name: `Sunset ${index.toString()}`,
    createdAt: 1_000,
    updatedAt: 2_000,
    documents: [],
  }));
}

function renderHub(projects: LibraryProject[]) {
  useLibraryStore.setState({ hydrated: true, projects, hubSection: 'projects', hubProjectId: null });
  return render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
}

function typeQuery(value: string): HTMLElement {
  const search = screen.getByRole('combobox', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel });
  fireEvent.change(search, { target: { value } });
  return search;
}

// jsdom implements no `Element.prototype.scrollIntoView` and `src/test/setup.ts`
// installs no global stub, so the effect's optional call is guarded in source and
// the spy is installed per test here (the `DocumentTabStrip.test.tsx` shape).
let scrollIntoView: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  scrollIntoView = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollIntoView,
    writable: true,
  });
  useEditorStore.setState({ hubOpen: true, document: null });
  useAgentWorkspaceStore.setState({ open: false, surface: 'legacy', liveRunGuard: false });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('hub search keyboard recovery', () => {
  it('gives the field 280 px at desktop widths, room for its whole placeholder', () => {
    renderHub(sunsets(2));
    const field = document.querySelector<HTMLInputElement>('[data-hub-search]')!;
    expect(field.className).toContain('sm:w-[280px]');
    expect(field.className).not.toContain('sm:w-[200px]');
    expect(field.placeholder).toBe('Search projects and photos');
  });

  it('finds archived projects when the active library is empty and selects the archived ID', () => {
    const archived = { ...sunsets(1)[0], id: 'archive', name: 'Clearance 2025', archivedAt: 3_000 };
    const deleted = { ...archived, id: 'deleted', deletedAt: 4_000 };
    renderHub([archived, deleted]);

    const search = typeQuery(archived.name);
    const result = screen.getByRole('option');
    expect(result.textContent).toContain(archived.name);
    expect(result.textContent).toContain(PROJECT_LIFECYCLE_COPY.archived);
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(useLibraryStore.getState().hubProjectId).toBe(archived.id);
  });

  it('keeps IME confirmation and cancellation inside the search field', () => {
    const entry: RecentFileEntry = { id: 'image:Beach.psd', name: 'Beach.psd', kind: 'image', timestamp: 1_000 };
    const input = { ...props(), hasLiveDocument: true, recentPreview: [entry] };
    useEditorStore.setState({ document: createBlankDocument(100, 100, 'Open') });
    render(<TooltipProvider><ProjectHub {...input} /></TooltipProvider>);
    const search = typeQuery('beach') as HTMLInputElement;
    search.focus();

    fireEvent.compositionStart(search);
    fireEvent.keyDown(search, { key: 'Enter' });
    fireEvent.keyDown(search, { key: 'Escape' });

    expect(input.onOpenRecent).not.toHaveBeenCalled();
    expect(search.value).toBe('beach');
    expect(useEditorStore.getState().hubOpen).toBe(true);

    fireEvent.compositionEnd(search);
    fireEvent.keyDown(search, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(search, { key: 'Escape', keyCode: 229 });
    expect(input.onOpenRecent).not.toHaveBeenCalled();
    expect(useEditorStore.getState().hubOpen).toBe(true);

    fireEvent.keyDown(search, { key: 'Enter' });
    expect(input.onOpenRecent).toHaveBeenCalledExactlyOnceWith(entry);
  });

  it.each(['{Enter}', ' '])('clears through native %s activation and returns focus to the field', async (key) => {
    const user = userEvent.setup();
    renderHub(sunsets(3));
    const search = typeQuery('sunset');
    screen.getByRole('button', { name: PROJECT_HUB_SEARCH_COPY.clearLabel }).focus();

    await user.keyboard(key);

    expect((search as HTMLInputElement).value).toBe('');
    expect(document.activeElement).toBe(search);
  });

  it('clears on the first Escape and returns to the mobile trigger on the second', async () => {
    const user = userEvent.setup();
    renderHub(sunsets(3));
    const trigger = screen.getByRole('button', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel });
    await user.click(trigger);
    const search = typeQuery('sunset');
    search.focus();

    await user.keyboard('{Escape}');
    expect((search as HTMLInputElement).value).toBe('');
    expect(document.activeElement).toBe(search);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    await user.keyboard('{Escape}');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(useEditorStore.getState().hubOpen).toBe(true);
  });
});

describe('hub search result total', () => {
  it('says the list was cut instead of reporting the cap as the count', () => {
    renderHub(sunsets(30));
    typeQuery('sunset');

    const sentence = PROJECT_HUB_SEARCH_COPY.truncated(20, 30, 'sunset');
    expect(document.querySelector('[data-hub-search-overflow]')?.textContent).toBe(sentence);
    expect(document.querySelector('[data-hub-search-announcement]')?.textContent).toBe(sentence);
  });

  it('keeps the overflow row out of the listbox so every listbox child is an option', () => {
    renderHub(sunsets(30));
    typeQuery('sunset');

    expect(within(screen.getByRole('listbox')).queryByText(/Showing the top/u)).toBeNull();
    expect(screen.getAllByRole('option')).toHaveLength(20);
  });

  it('names no active option once a click outside closes the list, and keeps the words typed', () => {
    renderHub(sunsets(3));
    const search = typeQuery('sunset') as HTMLInputElement;
    expect(search.getAttribute('aria-activedescendant')).toBe('hub-search-results-option-0');
    fireEvent(document.body, new Event('pointerdown', { bubbles: true }));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(search.value).toBe('sunset');
    expect(search.getAttribute('aria-activedescendant')).toBeNull();
  });

  it('states a plain count when nothing was cut', () => {
    renderHub(sunsets(3));
    typeQuery('sunset');

    expect(document.querySelector('[data-hub-search-overflow]')).toBeNull();
    expect(document.querySelector('[data-hub-search-announcement]')?.textContent).toBe(
      PROJECT_HUB_SEARCH_COPY.resultCount(3, 'sunset'),
    );
  });

  it('mounts the search live region at rest and empty', () => {
    renderHub(sunsets(3));
    expect(document.querySelector('[data-hub-search-announcement]')?.textContent).toBe('');
  });

  it('filters before the cap so exact document matches remain reachable', async () => {
    const projects = Array.from({ length: 25 }, (_, index) => ({
      ...sunsets(1)[0]!,
      id: `p${index}`,
      documents: [{ id: `d${index}`, title: `Sunset document ${index}`, width: 1, height: 1, layerCount: 1, thumbnail: null, source: { kind: 'snapshot' as const, tileDocumentId: `tile-${index}` }, addedAt: 0 }],
    }));
    renderHub(projects);
    typeQuery('sunset');

    await userEvent.setup().click(screen.getByRole('button', { name: /Photos 25/ }));

    expect(screen.getAllByRole('option')).toHaveLength(20);
    expect(screen.getAllByRole('option').every((row) => row.textContent?.includes('Sunset document'))).toBe(true);
    expect(document.querySelector('[data-hub-search-overflow]')?.textContent).toBe(
      PROJECT_HUB_SEARCH_COPY.truncated(20, 25, 'sunset'),
    );
  });

  it('loads later results and keeps them in the keyboard listbox order', async () => {
    renderHub(sunsets(45));
    const user = userEvent.setup();
    const search = typeQuery('sunset');

    expect(screen.getAllByRole('option')).toHaveLength(20);
    await user.click(screen.getByRole('button', { name: 'Show 20 more' }));
    expect(screen.getAllByRole('option')).toHaveLength(40);
    expect(document.activeElement).toBe(search);
    screen.getByRole('button', { name: 'Show 5 more' }).focus();
    await user.keyboard('{Enter}');
    expect(screen.getAllByRole('option')).toHaveLength(45);
    expect(document.activeElement).toBe(search);
    expect(document.querySelector('[data-hub-search-overflow]')).toBeNull();
    expect(document.querySelector('[data-hub-search-announcement]')?.textContent).toBe(
      PROJECT_HUB_SEARCH_COPY.resultCount(45, 'sunset'),
    );
    expect(document.querySelector('[data-hub-search-more]')).toBeNull();

    for (let index = 0; index < 44; index += 1) {
      fireEvent.keyDown(search, { key: 'ArrowDown' });
    }
    expect(screen.getByRole('option', { selected: true }).textContent).toContain('Sunset 44');
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(useLibraryStore.getState().hubProjectId).toBe('p44');
  });

  it('keeps the search list scroll position when another page is appended', async () => {
    renderHub(sunsets(45));
    typeQuery('sunset');
    const listbox = screen.getByRole('listbox', { name: 'Search results' });
    listbox.scrollTop = 120;
    scrollIntoView.mockClear();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Show 20 more' }));

    expect(listbox.scrollTop).toBe(120);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('resets the visible page when the query changes', async () => {
    renderHub(sunsets(25));
    const search = typeQuery('sunset');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show 5 more' }));
    expect(screen.getAllByRole('option')).toHaveLength(25);

    fireEvent.change(search, { target: { value: 'sunset 2' } });

    expect(screen.getAllByRole('option').length).toBeLessThanOrEqual(20);
  });

  it('resets the roving result before Enter after switching to a shorter kind', async () => {
    // More matches than the first page, so the kind chips are offered.
    const projects = [
      ...sunsets(24),
      {
        ...sunsets(1)[0]!,
        id: 'document-project',
        documents: [{ id: 'document-ref', title: 'Sunset document', width: 1, height: 1, layerCount: 1, thumbnail: null, source: { kind: 'snapshot' as const, tileDocumentId: 'tile-document' }, addedAt: 0 }],
      },
    ];
    renderHub(projects);
    const search = typeQuery('sunset');

    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    await userEvent.setup().click(screen.getByRole('button', { name: /Photos 1/ }));
    fireEvent.keyDown(search, { key: 'Enter' });

    expect(useLibraryStore.getState().hubProjectId).toBe('document-project');
  });

  it('clamps a deep roving index when the matching corpus shrinks', () => {
    const { rerender } = renderHub(sunsets(9));
    const search = typeQuery('sunset');
    for (let index = 0; index < 8; index += 1) {
      fireEvent.keyDown(search, { key: 'ArrowDown' });
    }

    useLibraryStore.setState({ projects: sunsets(1) });
    rerender(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);

    expect(search.getAttribute('aria-activedescendant')).toBe('hub-search-results-option-0');
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(useLibraryStore.getState().hubProjectId).toBe('p0');
  });

  it('keeps the All count equal to the full pre-filter kind total', () => {
    const projects = [
      ...sunsets(20),
      {
        ...sunsets(1)[0]!,
        id: 'document-project',
        documents: [{ id: 'document-ref', title: 'Sunset document', width: 1, height: 1, layerCount: 1, thumbnail: null, source: { kind: 'snapshot' as const, tileDocumentId: 'tile-document' }, addedAt: 0 }],
      },
    ];
    renderHub(projects);
    typeQuery('sunset');

    expect(screen.getByRole('button', { name: /All 22/ })).toBeTruthy();
  });
});

describe('hub search kind filter with no matches', () => {
  function documentOnly(): LibraryProject[] {
    return [{
      ...sunsets(1)[0]!,
      id: 'holder',
      name: 'Holder',
      documents: [{ id: 'doc', title: 'Harbor poster', width: 1, height: 1, layerCount: 1, thumbnail: null, source: { kind: 'snapshot' as const, tileDocumentId: 'tile-doc' }, addedAt: 0 }],
    }];
  }

  /** The poster plus 21 "Harbor n" projects: "harbor" overflows the first page, so the kind chips show. */
  function harborLibrary(): LibraryProject[] {
    return [
      ...documentOnly(),
      ...Array.from({ length: 21 }, (_, index) => ({ ...sunsets(1)[0]!, id: `harbor-${index.toString()}`, name: `Harbor ${index.toString()}` })),
    ];
  }

  /** Picks the Projects chip while it is offered, then narrows the query to one that holds no project. */
  async function projectsChipThen(query: string, user = userEvent.setup()): Promise<HTMLElement> {
    renderHub(harborLibrary());
    typeQuery('harbor');
    await user.click(screen.getByRole('button', { name: /Projects 21/ }));
    return typeQuery(query);
  }

  it('names the empty kind and offers every result instead of a false dead end', async () => {
    await projectsChipThen('harbor poster');

    const sentence = PROJECT_HUB_SEARCH_COPY.kindNoMatches('project', 'harbor poster');
    expect(sentence).toBe('No projects match “harbor poster”.');
    expect(document.querySelector('[data-hub-search-empty]')?.textContent).toBe(sentence);
    expect(screen.queryByText(PROJECT_HUB_SEARCH_COPY.noMatches('harbor poster'))).toBeNull();
    expect(screen.getByRole('button', { name: /Projects 0/ }).getAttribute('aria-pressed')).toBe('true');
    const showAll = screen.getByRole('button', { name: PROJECT_HUB_SEARCH_COPY.showAll(1) });
    expect(within(screen.getByRole('listbox')).queryByRole('button')).toBeNull();
    expect(showAll.closest('[role="listbox"]')).toBeNull();
  });

  it('shows the hidden result and returns focus to the field from Show All', async () => {
    const user = userEvent.setup();
    const search = await projectsChipThen('harbor poster', user);

    await user.click(screen.getByRole('button', { name: PROJECT_HUB_SEARCH_COPY.showAll(1) }));

    expect(screen.getByRole('option').textContent).toContain('Harbor poster');
    // Back on All with every match shown, so the chip row (kept while a kind is narrowed) is gone.
    expect(document.querySelector('[data-hub-search-kind]')).toBeNull();
    expect(document.activeElement).toBe(search);
    expect(document.querySelector('[data-hub-search-show-all]')).toBeNull();
  });

  it('keeps the plain sentence when nothing in the library matches', async () => {
    renderHub(documentOnly());
    typeQuery('zebra');
    expect(document.querySelector('[data-hub-search-empty]')?.textContent).toBe('No projects or photos match “zebra”.');
    expect(PROJECT_HUB_SEARCH_COPY.placeholder).toBe('Search projects and photos');
    expect(document.querySelector<HTMLInputElement>('[data-hub-search]')?.placeholder).toBe('Search projects and photos');
    expect(document.querySelector('[data-hub-search-kind]')).toBeNull();
    cleanup();
    await projectsChipThen('zebra');

    expect(document.querySelector('[data-hub-search-empty]')?.textContent).toBe(PROJECT_HUB_SEARCH_COPY.noMatches('zebra'));
    expect(document.querySelector('[data-hub-search-show-all]')).toBeNull();
  });

  it('announces the same sentence the list shows', async () => {
    await projectsChipThen('harbor poster');

    expect(document.querySelector('[data-hub-search-announcement]')?.textContent).toBe(
      document.querySelector('[data-hub-search-empty]')?.textContent,
    );
    expect(document.querySelector('[data-hub-search-announcement]')?.textContent).toBe('No projects match “harbor poster”.');
  });

  it('labels the result groups with the kind chip words', () => {
    renderHub(documentOnly());
    typeQuery('harbor');
    const group = screen.getByRole('group', { name: PROJECT_HUB_SEARCH_COPY.kindDocument });
    expect(group).toBeTruthy();
    const heading = group.firstElementChild as HTMLElement;
    expect(heading.className).toContain('text-muted');
    expect(heading.className).not.toContain('text-secondary');
    expect(PROJECT_HUB_SEARCH_COPY.documentsGroup).toBe(PROJECT_HUB_SEARCH_COPY.kindDocument);
    expect(PROJECT_HUB_SEARCH_COPY.projectsGroup).toBe(PROJECT_HUB_SEARCH_COPY.kindProject);
  });

  it('offers the kind chips only when matches are hidden, on one line, without empty kinds', () => {
    renderHub(documentOnly());
    typeQuery('harbor');
    expect(document.querySelector('[data-hub-search-kind]')).toBeNull();
    cleanup();

    renderHub(harborLibrary());
    typeQuery('harbor');
    const row = screen.getByRole('group', { name: PROJECT_HUB_SEARCH_COPY.kindLabel });
    expect(row.className).toContain('flex-nowrap');
    expect(row.className).not.toContain('flex-wrap ');
    // Four chips with three-digit counts must fit the 336 px row unwrapped.
    for (const chip of row.querySelectorAll('[data-hub-search-kind]')) expect(chip.className).toContain('whitespace-nowrap rounded-full px-2 ');
    expect([...row.querySelectorAll('[data-hub-search-kind]')].map((chip) => chip.getAttribute('data-hub-search-kind')))
      .toEqual(['all', 'project', 'document']);
  });

  it('names the kinds with the field’s nouns: Projects, Photos, Recent', () => {
    expect(PROJECT_HUB_SEARCH_COPY.kindDocument).toBe('Photos');
    expect(PROJECT_HUB_SEARCH_COPY.kindRecent).toBe('Recent');
    expect(PROJECT_HUB_SEARCH_COPY.ariaLabel).toBe('Search projects, photos, and recent files');
    expect(PROJECT_HUB_SEARCH_COPY.truncated(20, 45, 'x')).toBe('Showing 20 of 45 for “x”.');
    expect(PROJECT_HUB_SEARCH_COPY.showMore(20)).toBe('Show 20 more');
    expect(PROJECT_HUB_SEARCH_COPY.resultCount(3, 'x')).toBe('3 results for “x”');
    expect(PROJECT_HUB_SEARCH_COPY.kindNoMatches('recent', 'x')).toBe('No recent files match “x”.');
    expect(PROJECT_HUB_SEARCH_COPY.kindNoMatches('document', 'x')).toBe('No photos match “x”.');
    renderHub(documentOnly());
    typeQuery('harbor');
    expect(screen.getByRole('group', { name: 'Photos' })).toBeTruthy();
  });
});

describe('hub search roving highlight', () => {
  it('scrolls the roving highlight into view so Enter never fires on a row off-screen', () => {
    renderHub(sunsets(5));
    const search = typeQuery('sunset');
    scrollIntoView.mockClear();

    fireEvent.keyDown(search, { key: 'ArrowDown' });

    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('marks exactly one option active for the scroll query to find', () => {
    renderHub(sunsets(5));
    const search = typeQuery('sunset');

    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });

    const active = document.querySelectorAll('[data-active="true"]');
    expect(active).toHaveLength(1);
    expect(active[0]).toBe(screen.getAllByRole('option')[2]);
  });

  it('can search for and open a different project while inside a project detail view', () => {
    useLibraryStore.setState({ hydrated: true, projects: sunsets(2), hubSection: 'projects', hubProjectId: 'p0' });
    render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);

    const search = typeQuery('Sunset 1');
    expect(screen.getByRole('option').textContent).toBe('Sunset 1No photos');
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(useLibraryStore.getState().hubProjectId).toBe('p1');
  });
});

describe('hub search popover closes on navigation', () => {
  it('leaves no open popover after a project is opened from outside the results', () => {
    renderHub(sunsets(3));
    typeQuery('sunset');
    expect(screen.queryByRole('listbox')).not.toBeNull();

    // A project card click goes through the store, not through the popover.
    act(() => { useLibraryStore.getState().selectHubProject('p1'); });

    expect(screen.queryByRole('listbox')).toBeNull();
    expect((screen.getByRole('combobox', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel }) as HTMLInputElement).value).toBe('');
  });

  it('closes the popover when the hub section changes', () => {
    renderHub(sunsets(3));
    typeQuery('sunset');
    act(() => { useLibraryStore.getState().setHubSection('recents'); });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('closes the popover on Escape and keeps the photo selection', () => {
    useLibraryStore.setState({ hydrated: true, projects: sunsets(2), hubSection: 'projects', hubProjectId: 'p0' });
    render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    const clearSelection = vi.fn(() => true);
    const unregister = registerProjectDetailEscapeLayer(0, clearSelection);
    typeQuery('sunset');
    expect(screen.queryByRole('listbox')).not.toBeNull();
    (document.activeElement as HTMLElement | null)?.blur();

    fireEvent.keyDown(document.body, { key: 'Escape' });

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(clearSelection).not.toHaveBeenCalled();
    expect(useLibraryStore.getState().hubProjectId).toBe('p0');

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(clearSelection).toHaveBeenCalledOnce();
    unregister();
  });

  it('closes the listbox on outside pointerdown without losing the query and reopens when clicking the input', async () => {
    const user = userEvent.setup();
    const { container } = renderHub(sunsets(3));
    const search = typeQuery('sunset') as HTMLInputElement;
    expect(screen.getByRole('listbox')).toBeTruthy();

    fireEvent.pointerDown(container.querySelector('#project-hub')!);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(search.value).toBe('sunset');
    expect(search.getAttribute('aria-expanded')).toBe('false');

    await user.click(search);
    expect(screen.getByRole('listbox')).toBeTruthy();
    expect(search.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByRole('option')).toHaveLength(3);

    // An external alertdialog (e.g. export departure guard) keeps the popover open.
    const externalDialog = document.createElement('div');
    externalDialog.setAttribute('role', 'alertdialog');
    const keepExporting = document.createElement('button');
    externalDialog.append(keepExporting);
    document.body.append(externalDialog);
    try {
      fireEvent.pointerDown(keepExporting);
      expect(screen.getByRole('listbox')).toBeTruthy();
    } finally {
      externalDialog.remove();
    }

    // An outside control inside the Hub that stops pointerdown propagation still dismisses the popover.
    const sealed = document.createElement('div');
    sealed.addEventListener('pointerdown', (event) => event.stopPropagation());
    container.querySelector('#project-hub')!.append(sealed);
    try {
      fireEvent.pointerDown(sealed);
      expect(screen.queryByRole('listbox')).toBeNull();
      expect(search.value).toBe('sunset');
    } finally {
      sealed.remove();
    }
  });

  it('keeps the selected kind filter across typing and backspacing and returns focus so Enter activates the first hit', async () => {
    const user = userEvent.setup();
    const projects: LibraryProject[] = [
      {
        id: 'proj-alpha',
        name: 'Alpha Studio',
        createdAt: 1_000,
        updatedAt: 3_000,
        documents: [{
          id: 'doc-alpha',
          title: 'Alpha shot',
          width: 1,
          height: 1,
          layerCount: 1,
          thumbnail: null,
          source: { kind: 'snapshot', tileDocumentId: 'tile-alpha' },
          addedAt: 0,
        }],
      },
      {
        id: 'proj-almond',
        name: 'Almond Lookbook',
        createdAt: 1_000,
        updatedAt: 2_000,
        documents: [{
          id: 'doc-almond',
          title: 'Almond banner',
          width: 1,
          height: 1,
          layerCount: 1,
          thumbnail: null,
          source: { kind: 'snapshot', tileDocumentId: 'tile-almond' },
          addedAt: 0,
        }],
      },
      // Twenty "Alley" photos push "al" past the first page, so the kind chips are offered.
      {
        id: 'proj-zed',
        name: 'Zed',
        createdAt: 1_000,
        updatedAt: 1_000,
        documents: Array.from({ length: 20 }, (_, index) => ({
          id: `doc-alley-${index.toString()}`,
          title: `Alley ${index.toString()}`,
          width: 1,
          height: 1,
          layerCount: 1,
          thumbnail: null,
          source: { kind: 'snapshot' as const, tileDocumentId: `tile-alley-${index.toString()}` },
          addedAt: 0,
        })),
      },
    ];
    renderHub(projects);
    const search = screen.getByRole('combobox', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel }) as HTMLInputElement;
    await user.type(search, 'al');
    expect(screen.getAllByRole('option')).toHaveLength(20);
    expect(screen.getByRole('button', { name: /All 24/ })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Projects 2/ }));
    expect(document.activeElement).toBe(search);
    expect(screen.getByRole('button', { name: /Projects 2/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByRole('option')).toHaveLength(2);

    await user.type(search, 'm');
    expect(screen.getByRole('button', { name: /Projects 1/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option').textContent).toContain('Almond Lookbook');

    await user.keyboard('{Backspace}');
    expect(screen.getByRole('button', { name: /Projects 2/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByRole('option')).toHaveLength(2);

    await user.keyboard('{Enter}');
    expect(useLibraryStore.getState().hubProjectId).toBe('proj-alpha');
  });
});

describe('hub search notes-only projects and kind-only recents', () => {
  function notesAndPhoto(): LibraryProject[] {
    return [
      { ...sunsets(1)[0]!, id: 'by-notes', name: 'Spring catalogue', notes: 'Reshoot the harbor lockers', updatedAt: 9_000 },
      {
        ...sunsets(1)[0]!,
        id: 'holder',
        name: 'Holder',
        documents: [{ id: 'doc', title: 'Harbor', width: 1, height: 1, layerCount: 1, thumbnail: null, source: { kind: 'snapshot' as const, tileDocumentId: 'tile-doc' }, addedAt: 0 }],
      },
    ];
  }

  it('lists notes-only projects last under their own heading and opens the photo match on Enter', () => {
    useLibraryStore.setState({ hydrated: true, projects: notesAndPhoto(), hubSection: 'projects', hubProjectId: null });
    const recentEntry: RecentFileEntry = { id: 'image:harbor.png', name: 'harbor.png', kind: 'image', timestamp: 1 };
    render(<TooltipProvider><ProjectHub {...props()} recentPreview={[recentEntry]} /></TooltipProvider>);
    const search = typeQuery('harbor');

    expect(screen.queryByRole('group', { name: PROJECT_HUB_SEARCH_COPY.projectsGroup })).toBeNull();
    const groups = [...screen.getByRole('listbox').querySelectorAll('[role="group"]')].map((group) => group.getAttribute('aria-label'));
    expect(groups).toEqual([PROJECT_HUB_SEARCH_COPY.documentsGroup, PROJECT_HUB_SEARCH_COPY.recentsGroup, 'In project notes']);
    const options = screen.getAllByRole('option');
    expect(options.map((option) => option.id)).toEqual(options.map((_, index) => `${options[0]!.id.replace(/-0$/, '')}-${index.toString()}`));
    expect(options[2]!.textContent).toContain('Spring catalogue');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(search.getAttribute('aria-activedescendant')).toBe(options[2]!.id);
    fireEvent.keyDown(search, { key: 'ArrowUp' });
    fireEvent.keyDown(search, { key: 'ArrowUp' });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(useLibraryStore.getState().hubProjectId).toBe('holder');
  });

  it('gives notes their own chip, so every chip counts the rows of its own group', async () => {
    const user = userEvent.setup();
    renderHub([
      ...Array.from({ length: 21 }, (_, index) => ({ ...sunsets(1)[0]!, id: `notes-${index.toString()}`, name: `Client ${index.toString()}`, notes: 'harbor reshoot' })),
      { ...sunsets(1)[0]!, id: 'named', name: 'Harbor' },
    ]);
    typeQuery('harbor');
    const chips = () => [...document.querySelectorAll('[data-hub-search-kind]')].map((chip) => chip.textContent);
    expect(chips()).toEqual(['All 22', 'Projects 1', 'Notes 21']);

    await user.click(screen.getByRole('button', { name: 'Projects 1' }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['HarborNo photos']);
    expect(screen.queryByRole('group', { name: 'In project notes' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Notes 21' }));
    await user.click(screen.getByRole('button', { name: 'Show 1 more' }));
    expect(within(screen.getByRole('group', { name: 'In project notes' })).getAllByRole('option')).toHaveLength(21);
    expect(PROJECT_HUB_SEARCH_COPY.kindNoMatches('notes', 'x')).toBe('No project notes match “x”.');
  });

  it('bolds the kind word on a recent listed for its kind alone, and lists none on a prefix', () => {
    useLibraryStore.setState({ hydrated: true, projects: [], hubSection: 'projects', hubProjectId: null });
    const recentEntry: RecentFileEntry = { id: 'export:final.webp', name: 'final.webp', kind: 'export', timestamp: 1 };
    render(<TooltipProvider><ProjectHub {...props()} recentPreview={[recentEntry]} /></TooltipProvider>);
    typeQuery('exp');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    typeQuery('export');
    const [option] = screen.getAllByRole('option');
    expect(option!.textContent).toBe('final.webpExport');
    expect([...option!.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['Export']);
  });
});
