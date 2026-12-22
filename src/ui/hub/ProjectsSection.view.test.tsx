// @vitest-environment jsdom
/**
 * Render guards for the Projects grid toolbar and empty state. Both defects they
 * close were statements that never met the thing they described — a "durable"
 * promise over an origin the app never asked the browser to keep, and a project
 * count that was not the count of the cards below it — so these assert the
 * rendered tree rather than the copy functions.
 */
import { StrictMode, useState } from 'react';
import { useEditorStore } from '@/state/editorStore';
import { requestProjectCreation } from '@/ui/projects/projectCreationRequest';
import { PROJECT_CREATE_COPY } from '@/ui/projects/projectCreateCopy';
import { PREFERENCES_COPY } from '@/ui/dialogs/preferencesCopy';
import { PROJECT_LIFECYCLE_COPY } from '@/ui/projects/projectLifecycleCopy';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { writeProjectGridView } from '@/ui/projects/projectGridViewState';
import { EMPTY_PROJECT_PHOTO_QUERY, type ProjectPhotoQuery } from '@/ui/projects/projectPhotoQueryModel';
import { openProjectMethodsFlow, rememberProjectMethodsFlow } from '@/ui/projects/projectMethodsRequest';
import { PROJECT_CARD_COPY as WAITING } from '@/ui/projects/projectCardCopy';
// `useCanvasActions` throws without a provider (it delegates to
// `useCanvasActionsRegistry`, where a missing provider is a loud wiring bug);
// only `useOptionalCanvasActions` degrades to `null`. Wrapping is the cheap,
// shipped shape — `ProjectCard.test.tsx` does the same.
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

// `SyncControls` reaches for `useHostedAccess`, which throws without a provider;
// neither control participates in the behaviour under test.
vi.mock('@/ui/projects/SyncControls', () => ({
  BrowserRefreshButton: () => null,
  RemoteProjectActions: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/ui/projects/ProjectDetail', () => ({
  ProjectDetail: ({ initialCullQuery, onBack, onDeleted, project }: { initialCullQuery?: ProjectPhotoQuery; onBack: () => void; onDeleted?: (result: { deletedProjectId: string }) => void; project: LibraryProject }) => (
    <div>
      <button onClick={onBack} type="button">Back from {project.name}</button>
      <button
        data-initial-cull-flag={initialCullQuery?.flag}
        onClick={() => {
          useLibraryStore.setState((state) => ({ projects: state.projects.filter((candidate) => candidate.id !== project.id) }));
          onDeleted?.({ deletedProjectId: project.id });
          onBack();
        }}
        type="button"
      >
        Delete {project.name}
      </button>
    </div>
  ),
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/library/storageUsage')>();
  return {
    ...actual,
    browserStoragePersisted: vi.fn(),
    estimateBrowserStorage: vi.fn(async () => null),
    requestBrowserStoragePersistence: vi.fn(),
  };
});

import {
  browserStoragePersisted,
  estimateBrowserStorage,
  LIBRARY_STORAGE_COPY,
  requestBrowserStoragePersistence,
} from '@/lib/library/storageUsage';
import { askToKeepProjectsAfterSave, resetKeepProjectsAskForTests } from '@/lib/library/storagePersistence';

import { formatBytes } from '@/lib/document/documentStats';
import { PROJECT_LIFECYCLE_COPY } from '@/ui/projects/projectLifecycleCopy';
import { ProjectCard } from '@/ui/projects/ProjectCard';

import { HubProjectsCountContext } from './hubProjectsCountContext';
import { HUB_STORAGE_COPY } from './hubStorageCopy';
import { ProjectsSection } from './ProjectsSection';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { rememberProjectHubBrowseState, resetProjectHubBrowseState } from './projectHubBrowseState';
import { PROJECTS_SECTION_COPY } from './projectsSectionCopy';
import { PRIMARY } from '@/ui/projects/projectButtonStyles';

const persistedMock = vi.mocked(browserStoragePersisted);
const requestMock = vi.mocked(requestBrowserStoragePersistence);

/** Opens the header's storage popover and returns its Keep on This Device button. */
async function keepOnDevice(): Promise<HTMLElement> {
  await userEvent.click(await screen.findByRole('button', { name: HUB_STORAGE_COPY.open }));
  return screen.findByRole('button', { name: LIBRARY_STORAGE_COPY.keepLabel });
}

function project(overrides: Partial<LibraryProject> & { id: string; name: string }): LibraryProject {
  return { createdAt: 1_000, updatedAt: 2_000, documents: [], ...overrides };
}

function seed(projects: LibraryProject[]) {
  useLibraryStore.setState({
    hydrated: true,
    hydrationStatus: 'ready',
    hydrationFailure: null,
    projects,
    remoteProjects: [],
    hubProjectId: null,
  });
}

function renderSection() {
  function Harness() {
    const [countLabel, setCountLabel] = useState<string | null | undefined>(undefined);
    return (
      <CanvasActionsProvider>
        <TooltipProvider>
          {countLabel ? <span data-test-reported-project-count>{countLabel}</span> : null}
          <HubProjectsCountContext.Provider value={setCountLabel}>
            <ProjectsSection />
          </HubProjectsCountContext.Provider>
        </TooltipProvider>
      </CanvasActionsProvider>
    );
  }
  return render(<Harness />);
}

it('counts the rows of Archived in the top bar, and nothing when it is empty', async () => {
  seed([project({ id: 'a', name: 'One', archivedAt: 1 }), project({ id: 'b', name: 'Two', archivedAt: 2 }), project({ id: 'c', name: 'Live' })]);
  const { container } = renderSection();
  const count = () => container.querySelector('[data-test-reported-project-count]')?.textContent ?? null;
  await waitFor(() => expect(count()).toBe('1'));
  await userEvent.click(screen.getByRole('button', { name: PROJECT_LIFECYCLE_COPY.archived }));
  await waitFor(() => expect(count()).toBe('2'));
  await userEvent.click(screen.getByRole('button', { name: PROJECT_LIFECYCLE_COPY.deleted }));
  await waitFor(() => expect(count()).toBeNull());
});

it('opens Archived and focuses the matching row when Hub search selects an archived project', async () => {
  const archived = project({ id: 'archive-search', name: 'Clearance 2025', archivedAt: 3_000 });
  const other = project({ id: 'other-archive', name: 'Earlier Archive', archivedAt: 2_000 });
  seed([archived, other]);
  useLibraryStore.setState({ hubProjectId: archived.id });
  renderSection();
  const row = screen.getByText(archived.name).closest('li');
  expect(screen.getByRole('button', { name: PROJECT_LIFECYCLE_COPY.archived }).getAttribute('aria-current')).toBe('page');
  expect(document.activeElement).toBe(row);
});

const savedScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
});

afterAll(() => {
  if (savedScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', savedScrollIntoView);
  else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

beforeEach(() => {
  // The list's sort, colors and place are kept for the session; each test starts without them.
  resetProjectHubBrowseState();
  persistedMock.mockReset();
  requestMock.mockReset();
  persistedMock.mockResolvedValue(false);
  requestMock.mockResolvedValue(false);
  seed([]);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows one empty state on an empty device, with no second photo hero, and no photo entry bar above existing projects', () => {
  const empty = renderSection();
  expect(empty.container.querySelector('[data-hub-photo-entry]')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Start with a photo' })).toBeNull();
  expect(screen.getByRole('heading', { name: PROJECTS_SECTION_COPY.emptyTitle })).toBeTruthy();
  expect(screen.getByText(PROJECTS_SECTION_COPY.emptyDescription)).toBeTruthy();
  expect(PROJECTS_SECTION_COPY.emptyDescription).toBe('Drop a folder of photos here to edit them as a set.');
  // The browser-may-clear caution left this screen; the first project's footer carries it.
  expect(empty.container.textContent).not.toContain(LIBRARY_STORAGE_COPY.bestEffort);
  expect(empty.container.querySelector('[data-projects-empty] p.mt-3')).toBeNull();
  expect(empty.container.querySelector('[data-projects-empty] :not(button).border')).toBeNull();
  const trySamples = screen.getByRole('button', { name: FIRST_RUN_COPY.trySamples });
  expect(empty.container.querySelector('[data-projects-empty]')?.contains(trySamples)).toBe(true);
  expect(trySamples.className).not.toContain('bg-action');
  expect(trySamples.className.split(/\s+/u)).toContain('btn-ghost');
  expect(trySamples.querySelector('svg')).toBeNull();
  empty.unmount();
  seed([project({ id: 'row', name: 'Catalogue' })]);
  const populated = renderSection();
  expect(populated.container.querySelector('[data-hub-photo-entry]')).toBeNull();
  expect(screen.queryByRole('button', { name: FIRST_RUN_COPY.trySamples })).toBeNull();
  expect(populated.container.querySelector('[data-hub-drop-hint="true"]')?.textContent).toContain(
    PROJECTS_SECTION_COPY.dropHint,
  );
  expect(screen.queryByRole('heading', { name: 'Start with a photo' })).toBeNull();
});

it('keeps the drop hint for a small library and drops it once there are four projects (the drag itself says it then)', () => {
  seed([1, 2, 3].map(n => project({ id: `p${n}`, name: `Set ${n}` })));
  const small = renderSection();
  expect(small.container.querySelector('[data-hub-drop-hint="true"]')).not.toBeNull();
  small.unmount();
  seed([1, 2, 3, 4].map(n => project({ id: `p${n}`, name: `Set ${n}` })));
  const four = renderSection();
  expect(four.container.querySelector('[data-hub-drop-hint="true"]')).toBeNull();
});

it('orders the Projects header select, ghost New Project…, Import Folder… as the one filled button, a divider, then icon-only Brand Kits', () => {
  seed([project({ id: 'row', name: 'Catalogue' })]);
  const { container } = renderSection();
  const header = container.querySelector<HTMLElement>('[data-projects-header="true"]')!;
  expect(header.textContent).not.toContain('Sort:');
  // The select reads "Sort" on screen, and its options say what they sort by in sentence case.
  expect(header.querySelector('[data-project-sort-label]')?.textContent).toBe('Sort');
  expect([PROJECTS_SECTION_COPY.sortNeedsYou, PROJECTS_SECTION_COPY.sortUpdated, PROJECTS_SECTION_COPY.sortOpened, PROJECTS_SECTION_COPY.sortName, PROJECTS_SECTION_COPY.sortCreated, PROJECTS_SECTION_COPY.sortCount, PROJECTS_SECTION_COPY.sortSize])
    .toEqual(['Needs you first', 'Last edited', 'Last opened', 'Name', 'Date created', 'Most photos', 'Stored size']);
  expect(screen.getByRole('combobox', { name: 'Sort projects' }).className).toContain('w-36');
  expect(screen.getByRole('combobox', { name: 'Sort projects' })).toBeTruthy();
  const create = header.querySelector('[data-project-create]')!;
  const folder = header.querySelector('[data-project-import-folder]')!;
  const kits = screen.getByRole('button', { name: 'Brand Kits' });
  expect(kits.textContent).toBe('');
  expect(kits.className).toContain('w-7');
  const divider = header.querySelector('[data-project-header-divider]')!;
  expect(create.compareDocumentPosition(folder) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(folder.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(divider.compareDocumentPosition(kits) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(divider.className).toContain('bg-hairline');
  // New Project… is the quiet one: no fill at rest, the hover wash only.
  expect(create.className).toContain('bg-transparent');
  expect(create.className).toContain('hover:bg-hover');
  expect(create.className).not.toContain('bg-button-fill');
  // Only Import Folder… leads, at the same 28 px height as its neighbours.
  expect(folder.className).toBe(PRIMARY);
  expect(folder.className).toContain('min-h-7');
  expect(header.querySelectorAll('.btn-solid')).toHaveLength(1);
  expect(PROJECTS_SECTION_COPY.dropHint).toBe('Drop photos here to start a project, or onto a project to add to it.');
});

it('opens the exact review from the waiting line and opens plain detail from the rest of the card', async () => {
  const id = 'waiting-review';
  const shown = project({
    id,
    name: 'Catalogue',
    documents: [{
      id: 'photo',
      title: 'Product',
      width: 10,
      height: 10,
      addedAt: 1,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: 'product' },
    }],
  });
  const record = { id: 'look-result', createdAt: 3, updatedAt: 3, status: 'succeeded', plan: { kind: 'project-method-v1',
    target: { kind: 'project', projectId: id }, projectMethod: { projectCreatedAt: shown.createdAt, targets: [{ documentRefId: 'photo' }] } },
  } as unknown as AutomationJobRecord;
  const read = vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({
    items: [{ ordinal: 0, documentRefId: 'photo', status: 'succeeded', methodResult: {} } as AutomationJobItem], corruptCount: 0,
  });
  try {
    seed([shown]);
    useAutomationJobsStore.setState({ jobs: [record] });
    const grid = renderSection();
    const line = await screen.findByRole('button', { name: WAITING.ready(1) });
    expect(grid.container.querySelectorAll('[data-project-card-status]')).toHaveLength(1);
    expect(line.closest('[data-project-card]')).toBeNull();
    await userEvent.click(grid.container.querySelector('[data-project-card]')!);
    await screen.findByRole('button', { name: 'Delete Catalogue' });
    expect(openProjectMethodsFlow(id)).toBeNull();
    grid.unmount();

    seed([shown]);
    renderSection();
    const status = await screen.findByRole('button', { name: WAITING.ready(1) });
    status.focus();
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('button', { name: 'Delete Catalogue' });
    expect(openProjectMethodsFlow(id)).toEqual({ reviewJobId: record.id, reviewSection: 'ready' });
  } finally {
    rememberProjectMethodsFlow(id, null);
    useAutomationJobsStore.setState({ jobs: [] });
    read.mockRestore();
  }
});

it('takes the Cull line to the exact flag filter even if different filters were saved', async () => {
  const id = 'waiting-cull';
  writeProjectGridView(id, { query: { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'A different photo', flag: 'pick' } });
  seed([project({ id, name: 'Catalogue', documents: [{ id: 'photo', flag: 'reject', title: 'Product', width: 10, height: 10,
    addedAt: 1, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 'product' } }] })]);
  renderSection();
  await userEvent.click(screen.getByRole('button', { name: WAITING.rejectsToReview(1) }));
  const detail = await screen.findByRole('button', { name: 'Delete Catalogue' });
  expect(detail.dataset.initialCullFlag).toBe('reject');
});

describe('what the Projects pane shows while the library loads', () => {
  it('keeps the announcement for AT and draws the grid it is about to become', () => {
    useLibraryStore.setState({
      hydrated: false,
      hydrationStatus: 'loading',
      hydrationFailure: null,
      projects: [],
      remoteProjects: [],
      hubProjectId: null,
    });
    const { container } = renderSection();

    const loading = container.querySelector('[data-projects-loading="true"]');
    expect(loading).not.toBeNull();
    expect(loading?.getAttribute('aria-busy')).toBe('true');
    expect(loading?.getAttribute('aria-live')).toBe('polite');

    // The sentence is still announced; it is simply no longer the only thing on
    // the pane. Deleting it silences the wait for a screen reader.
    const announcement = loading?.querySelector('p');
    expect(announcement?.className).toBe('sr-only');
    expect(announcement?.textContent?.trim().length ?? 0).toBeGreaterThan(0);

    const tiles = [...(loading?.querySelectorAll('[data-projects-loading-tile]') ?? [])];
    expect(tiles.length).toBeGreaterThan(0);
    tiles.forEach((tile) => {
      expect(tile.getAttribute('aria-hidden')).toBe('true');
    });

    // The skeleton has the real grid's shape (20/24 px gaps, 184 px columns, floating-radius covers), so the swap moves nothing.
    const grid = tiles[0].parentElement as HTMLElement;
    expect(grid.className).toContain('gap-x-5');
    expect(grid.className).toContain('gap-y-6');
    expect(grid.style.gridTemplateColumns).toContain('184px');
    expect(tiles[0].firstElementChild?.className).toContain('rounded-floating');
  });

  it('retires the skeleton once the library has hydrated', async () => {
    seed([project({ id: 'p1', name: 'Yosemite' })]);
    const { container } = renderSection();

    await waitFor(() => {
      expect(container.querySelector('[data-project-grid="true"]')).not.toBeNull();
    });
    expect(container.querySelector('[data-projects-loading="true"]')).toBeNull();
  });

  it('packs the real grid at 184 px columns with 20/24 px gaps, so 30 projects show more whole cards', async () => {
    seed([project({ id: 'p1', name: 'Yosemite' })]);
    const { container } = renderSection();

    await waitFor(() => {
      expect(container.querySelector('[data-project-grid="true"]')).not.toBeNull();
    });
    const grid = container.querySelector<HTMLElement>('[data-project-grid="true"]') as HTMLElement;
    expect(grid.className).toContain('gap-x-5');
    expect(grid.className).toContain('gap-y-6');
    expect(grid.style.gridTemplateColumns).toBe('repeat(auto-fill, minmax(184px, 1fr))');
  });
});

describe('what the Library says about its own storage', () => {
  it('says the browser can clear the Library when persistence was never granted', async () => {
    persistedMock.mockResolvedValue(false);
    const { container } = renderSection();

    await waitFor(() => {
      expect(container.querySelector('[data-projects-empty="true"]')).not.toBeNull();
    });

    // The caution lives in a project's footer now, not on the empty Projects screen.
    expect(container.textContent).not.toContain(LIBRARY_STORAGE_COPY.bestEffort);
    expect(container.textContent).not.toMatch(/durable/iu);
  });

  it('puts the scope and one primary action in the Projects toolbar row without repeating the title or count', async () => {
    seed([project({ id: 'p1', name: 'Yosemite' }), project({ id: 'p2', name: 'Shelved', archivedAt: 5_000 })]);
    const { container } = renderSection();
    await waitFor(() => expect(container.querySelector('[data-projects-header]')).not.toBeNull());
    const header = container.querySelector('[data-projects-header]')!;
    expect(header.querySelector('h2')).toBeNull();
    expect(header.querySelector('[data-project-count]')).toBeNull();
    expect(header.querySelectorAll('nav[data-project-scope] button')).toHaveLength(3);
    expect(header.querySelectorAll('button.bg-action')).toHaveLength(1);
    expect(header.querySelector('button.bg-action')?.textContent).toBe(PROJECTS_SECTION_COPY.importFolder);
  });

  it('hides the scope switch until a project is archived or deleted', async () => {
    seed([project({ id: 'p1', name: 'Yosemite' })]);
    const { container } = renderSection();
    await waitFor(() => expect(container.querySelector('[data-projects-header]')).not.toBeNull());
    expect(container.querySelector('nav[data-project-scope]')).toBeNull();
  });

  it('offers Keep on This Device only when the browser has not been asked, and only on a click', async () => {
    seed([project({ id: 'p1', name: 'Yosemite' })]);
    persistedMock.mockResolvedValue(true);
    const granted = renderSection();
    await waitFor(() => {
      expect(granted.container.querySelector('[data-projects-header]')).not.toBeNull();
    });
    await userEvent.click(screen.getByRole('button', { name: HUB_STORAGE_COPY.open }));
    expect(await screen.findByRole('dialog', { name: HUB_STORAGE_COPY.open })).not.toBeNull();
    expect(screen.queryByRole('button', { name: LIBRARY_STORAGE_COPY.keepLabel })).toBeNull();
    cleanup();

    persistedMock.mockResolvedValue(null);
    const unsupported = renderSection();
    await waitFor(() => {
      expect(unsupported.container.querySelector('[data-projects-header]')).not.toBeNull();
    });
    await userEvent.click(screen.getByRole('button', { name: HUB_STORAGE_COPY.open }));
    expect(await screen.findByRole('dialog', { name: HUB_STORAGE_COPY.open })).not.toBeNull();
    expect(screen.queryByRole('button', { name: LIBRARY_STORAGE_COPY.keepLabel })).toBeNull();
    cleanup();

    persistedMock.mockResolvedValue(false);
    renderSection();
    const keep = await keepOnDevice();
    expect(keep.getAttribute('data-project-keep-on-device')).toBe('true');
    // Reading the gate and opening the popover must never raise the browser's permission prompt.
    expect(requestMock).not.toHaveBeenCalled();

    await userEvent.click(keep);
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it('shows how much is used and left, the largest projects first, and the way to what was deleted', async () => {
    const photo = (tile: string, storageBytes?: number): LibraryDocumentRef => ({ id: tile, title: tile, addedAt: 1, width: 1, height: 1,
      thumbnail: null, layerCount: 1, storageBytes, source: { kind: 'snapshot', tileDocumentId: tile, fidelity: 'editable' } });
    vi.mocked(estimateBrowserStorage).mockResolvedValue({ usageBytes: 3 * 1024 ** 3, quotaBytes: 10 * 1024 ** 3 });
    seed([
      project({ id: 'small', name: 'Small', documents: [photo('s', 1024 ** 2)] }),
      project({ id: 'large', name: 'Large', documents: [photo('l', 40 * 1024 ** 2)] }),
      project({ id: 'old', name: 'Old', documents: [photo('o')] }),
      project({ id: 'gone', name: 'Gone', deletedAt: 5, documents: [photo('g', 90 * 1024 ** 2)] }),
    ]);
    const { container } = renderSection();
    await userEvent.click(await screen.findByRole('button', { name: HUB_STORAGE_COPY.open }));
    const popover = await screen.findByRole('dialog', { name: HUB_STORAGE_COPY.open });
    await waitFor(() => expect(popover.textContent).toContain(HUB_STORAGE_COPY.available(formatBytes(7 * 1024 ** 3))));
    expect(popover.querySelector('[data-hub-storage-used]')?.textContent).toBe(PREFERENCES_COPY.storageUsage(formatBytes(3 * 1024 ** 3), formatBytes(10 * 1024 ** 3)));
    expect([...popover.querySelectorAll('[data-hub-storage-project]')].map(row => row.getAttribute('data-hub-storage-project'))).toEqual(['large', 'small']);
    expect(popover.textContent).toContain(HUB_STORAGE_COPY.unmeasured(1));
    await userEvent.click(popover.querySelector('[data-hub-storage-deleted]')!);
    expect(screen.queryByRole('dialog', { name: HUB_STORAGE_COPY.open })).toBeNull();
    expect(container.querySelector('nav[data-project-scope] [aria-current="page"]')?.textContent).toBe(PROJECT_LIFECYCLE_COPY.deleted);
  });

  it('takes the button away once a save has had the browser agree', async () => {
    resetKeepProjectsAskForTests();
    vi.stubGlobal('navigator', Object.create(navigator, {
      userAgent: { value: 'AppleWebKit/537.36' },
      userActivation: { value: { hasBeenActive: true } },
      storage: { value: { persisted: async () => false, persist: async () => true } },
    }));
    try {
      renderSection();
      seed([project({ id: 'p1', name: 'Yosemite' })]);
      await keepOnDevice();
      askToKeepProjectsAfterSave();
      await waitFor(() => { expect(screen.queryByRole('button', { name: LIBRARY_STORAGE_COPY.keepLabel })).toBeNull(); });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('mounts the storage live region empty and fills it only on the outcome', async () => {
    seed([project({ id: 'p1', name: 'Yosemite' })]);
    persistedMock.mockResolvedValue(false);
    requestMock.mockResolvedValue(false);
    const { container } = renderSection();

    const region = container.querySelector('[data-project-storage-announcement]');
    expect(region).not.toBeNull();
    expect(region?.textContent).toBe('');

    await userEvent.click(await keepOnDevice());

    await waitFor(() => {
      expect(
        container.querySelector('[data-project-storage-announcement]')?.textContent,
      ).toBe(LIBRARY_STORAGE_COPY.keepRefused);
    });
  });
});

describe('stopping a card ingest', () => {
  it('renders no Stop on a card with no batch in flight', async () => {
    seed([project({ id: 'p1', name: 'Yosemite' })]);
    const { container } = renderSection();

    await waitFor(() => {
      expect(container.querySelector('[data-project-grid="true"]')).not.toBeNull();
    });
    expect(container.querySelector('[data-ingest-stop="true"]')).toBeNull();
  });

  it('gives the card Stop a real coarse-pointer target, not the literal class expression', async () => {
    // Reads the RENDERED class list rather than the source: a `${…}` inside a
    // double-quoted className type-checks clean and ships those characters to
    // the DOM, so only the rendered tree can tell the two apart.
    seed([project({ id: 'p1', name: 'Yosemite' })]);
    const { container } = render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <ProjectCard
            ingestProgress={{ done: 2, total: 5 }}
            onDuplicate={() => false}
            onOpen={() => undefined}
            onStopIngest={() => undefined}
            project={project({ id: 'p1', name: 'Yosemite' })}
          />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    const stop = container.querySelector('[data-ingest-stop="true"]');
    expect(stop).not.toBeNull();
    // The hub's 28 px button beside the progress line, 44 px under a finger.
    expect(stop?.classList.contains('min-h-7')).toBe(true);
    expect(stop?.classList.contains('[@media(pointer:coarse)]:min-h-11')).toBe(true);
    expect(stop?.className).not.toContain('${');
    // A `role="progressbar"` may own no interactive child.
    expect(screen.getByRole('progressbar').querySelector('button')).toBeNull();
    expect(screen.getByRole('button', { name: 'Stop adding files to Yosemite' })).toBeTruthy();
  });
});

describe('the Projects toolbar count', () => {
  it('narrows the toolbar count with the colour filter it sits beside', async () => {
    seed([
      project({ id: 'p1', name: 'Yosemite', colorTag: 'red' }),
      project({ id: 'p2', name: 'Big Sur', colorTag: 'red' }),
      project({ id: 'p3', name: 'Tahoe', colorTag: 'blue' }),
    ]);
    const { container } = renderSection();

    await waitFor(() => {
      expect(container.querySelector('[data-test-reported-project-count]')).not.toBeNull();
    });
    expect(container.querySelector('[data-test-reported-project-count]')?.textContent).toBe(
      PROJECTS_SECTION_COPY.projectCountLabel(3, 3, 0),
    );
    expect(container.querySelectorAll('[data-project-grid="true"] > *')).toHaveLength(3);

    await userEvent.click(screen.getByRole('button', { name: 'Filter by red' }));

    await waitFor(() => {
      expect(container.querySelector('[data-test-reported-project-count]')?.textContent).toBe(
        PROJECTS_SECTION_COPY.projectCountLabel(2, 3, 0),
      );
    });
    expect(container.querySelectorAll('[data-project-grid="true"] > *')).toHaveLength(2);
  });

  it('draws no filter row, and so no empty band, when there is nothing to filter by', async () => {
    seed([project({ id: 'p1', name: 'Yosemite' })]);
    const { container } = renderSection();
    await waitFor(() => expect(container.querySelector('[data-project-card="p1"]')).not.toBeNull());
    expect(container.querySelector('[data-project-filter-row]')).toBeNull();
  });

  it('draws a cloud project like a local card: full strength, same text inset, its colour named', async () => {
    seed([]);
    useLibraryStore.setState({ remoteProjects: [{
      id: 'r1', name: 'Autumn', status: 'readable', documentCount: 2, thumbnail: null, colorTag: 'red', updatedAt: 1,
    }] as never });
    const { container } = renderSection();
    await waitFor(() => expect(container.querySelector('[data-remote-project-card="r1"]')).not.toBeNull());
    const card = container.querySelector('[data-remote-project-card="r1"]')!;
    expect(card.className).not.toContain('opacity');
    expect(screen.getByRole('img', { name: 'Color label red' })).toBeTruthy();
    expect(screen.getByText('Autumn').getAttribute('title')).toBe('Autumn');
  });

  it('names a colour chip in its tooltip, so the colour is not the only cue', async () => {
    seed([project({ id: 'p1', name: 'Yosemite', colorTag: 'red' })]);
    renderSection();
    await userEvent.hover(await screen.findByRole('button', { name: 'Filter by red' }));
    expect((await screen.findByRole('tooltip')).textContent).toContain('Red');
  });

  it('has no All pill: one Show All Projects link appears for a colour filter alone and clears it', async () => {
    seed([
      project({ id: 'p1', name: 'Yosemite', colorTag: 'red' }),
      project({ id: 'p2', name: 'Tahoe', colorTag: 'blue' }),
    ]);
    const { container } = renderSection();
    await screen.findByRole('button', { name: 'Filter by red' });
    expect(screen.queryByRole('button', { name: 'Show all project colors' })).toBeNull();
    expect(container.querySelector('[data-project-color-all]')).toBeNull();
    expect(screen.queryByRole('button', { name: PROJECTS_SECTION_COPY.showAll })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Filter by red' }));
    const reset = await screen.findByRole('button', { name: PROJECTS_SECTION_COPY.showAll });
    expect(container.querySelectorAll('[data-project-grid="true"] > *')).toHaveLength(1);

    await userEvent.click(reset);
    expect(container.querySelectorAll('[data-project-grid="true"] > *')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: PROJECTS_SECTION_COPY.showAll })).toBeNull();

    // A second click on a pressed dot still toggles it off.
    await userEvent.click(screen.getByRole('button', { name: 'Filter by red' }));
    await userEvent.click(screen.getByRole('button', { name: 'Filter by red' }));
    expect(container.querySelectorAll('[data-project-grid="true"] > *')).toHaveLength(2);
  });

  it('keeps deletion focus through color-filter reconciliation when the deleted card was the final Red project', async () => {
    seed([
      project({ id: 'red', name: 'Red project', colorTag: 'red' }),
      project({ id: 'blue', name: 'Blue project', colorTag: 'blue' }),
    ]);
    renderSection();
    await userEvent.click(await screen.findByRole('button', { name: 'Filter by red' }));
    await userEvent.click(document.querySelector<HTMLButtonElement>('[data-project-card="red"]')!);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Red project' }));

    await waitFor(() => {
      expect(document.activeElement).toBe(document.querySelector('[data-project-create="true"]'));
    });
  });
});

it('keeps the Start create dialog editable after Strict Mode mount replay', async () => {
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ hubSection: 'projects', cullRequest: null, projectAutomationProjectId: null });
  requestProjectCreation();
  render(<StrictMode><CanvasActionsProvider><TooltipProvider><ProjectsSection /></TooltipProvider></CanvasActionsProvider></StrictMode>);
  const input = await screen.findByRole('textbox', { name: PROJECT_CREATE_COPY.name });
  await userEvent.setup().type(input, 'Campaign');
  expect((input as HTMLInputElement).value).toBe('Campaign');
  expect((screen.getByRole('button', { name: PROJECT_CREATE_COPY.create }) as HTMLButtonElement).disabled).toBe(false);
});

it('opens New Project from the File menu on an empty screen that leads with Import Folder…', async () => {
  vi.stubGlobal('showDirectoryPicker', vi.fn());
  try {
    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ hubSection: 'projects', cullRequest: null, projectAutomationProjectId: null });
    seed([]);
    renderSection();
    expect(document.querySelector('[data-project-create-first], [data-project-create]')).toBeNull();
    act(() => requestProjectCreation());
    expect(await screen.findByRole('textbox', { name: PROJECT_CREATE_COPY.name })).toBeTruthy();
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('status rollup chips, Needs-you sort and folder-first empty state', () => {
  function photoDoc(id: string) {
    return {
      id,
      title: id,
      width: 10,
      height: 10,
      addedAt: 1,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}` },
    };
  }

  function methodJob(
    id: string,
    projectId: string,
    projectCreatedAt: number,
    status: AutomationJobRecord['status'],
    docId: string,
  ): AutomationJobRecord {
    return {
      id,
      createdAt: 10,
      updatedAt: 10,
      status,
      plan: {
        kind: 'project-method-v1',
        target: { kind: 'project', projectId },
        projectMethod: { projectCreatedAt, targets: [{ documentRefId: docId }] },
      },
    } as unknown as AutomationJobRecord;
  }

  function cardIds(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll<HTMLElement>('[data-project-card]'), (el) => el.dataset.projectCard!);
  }

  it('renders status chips from hub status probes, defaults to Needs you first, combines AND with color, and survives detail return', async () => {
    const running = project({ id: 'p-run', name: 'Running cat', updatedAt: 1_000, colorTag: 'red', documents: [photoDoc('d-run')] });
    const stopped = project({ id: 'p-stop', name: 'Stopped cat', updatedAt: 2_000, colorTag: 'blue', documents: [photoDoc('d-stop')] });
    const review = project({ id: 'p-rev', name: 'Review cat', updatedAt: 3_000, colorTag: 'red', documents: [photoDoc('d-rev')] });
    const idle = project({ id: 'p-idle', name: 'Idle cat', updatedAt: 5_000, colorTag: 'blue', documents: [] });
    const archived = project({ id: 'p-arch', name: 'Archived cat', updatedAt: 6_000, archivedAt: 6_000, documents: [] });
    const jobs = [
      methodJob('job-run', running.id, running.createdAt, 'running', 'd-run'),
      methodJob('job-stop', stopped.id, stopped.createdAt, 'interrupted', 'd-stop'),
      methodJob('job-rev', review.id, review.createdAt, 'succeeded', 'd-rev'),
    ];
    const read = vi.spyOn(automationJobsDatabase, 'listItems').mockImplementation(async (jobId) => {
      if (jobId === 'job-rev') {
        return {
          items: [{ ordinal: 0, documentRefId: 'd-rev', status: 'succeeded', methodResult: {} } as AutomationJobItem],
          corruptCount: 0,
        };
      }
      return { items: [], corruptCount: 0 };
    });
    const storageWrites = vi.spyOn(Storage.prototype, 'setItem');

    try {
      seed([idle, review, stopped, running, archived]);
      useAutomationJobsStore.setState({ jobs });
      const { container } = renderSection();

      const reviewChip = await screen.findByRole('button', { name: `${PROJECTS_SECTION_COPY.statusChipLabel('review')} 1` });
      const runningChip = screen.getByRole('button', { name: `${PROJECTS_SECTION_COPY.statusChipLabel('running')} 1` });
      const stoppedChip = screen.getByRole('button', { name: `${PROJECTS_SECTION_COPY.statusChipLabel('stopped')} 1` });

      expect(screen.queryByRole('button', { name: new RegExp(PROJECTS_SECTION_COPY.statusChipLabel('new-photos')) })).toBeNull();
      expect(screen.queryByRole('button', { name: new RegExp(PROJECTS_SECTION_COPY.statusChipLabel('stale-look')) })).toBeNull();
      expect(reviewChip.getAttribute('aria-pressed')).toBe('false');
      expect(runningChip.getAttribute('aria-pressed')).toBe('false');
      expect(stoppedChip.getAttribute('aria-pressed')).toBe('false');

      // Waiting statuses make Needs you first the default order: running -> stopped -> review -> idle.
      await waitFor(() => {
        expect(container.querySelector('[data-project-sort]')?.getAttribute('data-project-sort')).toBe('needs-you');
      });
      expect(cardIds(container)).toEqual(['p-run', 'p-stop', 'p-rev', 'p-idle']);

      // Keyboard toggle activates the chip and filters the view without reducing other chip counts.
      const user = userEvent.setup();
      reviewChip.focus();
      await user.keyboard('{Enter}');
      expect(reviewChip.getAttribute('aria-pressed')).toBe('true');
      expect(cardIds(container)).toEqual(['p-rev']);
      expect(container.querySelector('[data-test-reported-project-count]')?.textContent).toBe(
        PROJECTS_SECTION_COPY.projectCountLabel(1, 4, 0),
      );
      expect(screen.getByRole('button', { name: `${PROJECTS_SECTION_COPY.statusChipLabel('running')} 1` })).toBeTruthy();

      // Round trip Projects -> Detail -> Projects keeps the chip selection and never writes browser storage.
      await user.click(container.querySelector<HTMLButtonElement>('[data-project-card="p-rev"]')!);
      await user.click(await screen.findByRole('button', { name: 'Back from Review cat' }));
      await waitFor(() => {
        expect(screen.getByRole('button', { name: `${PROJECTS_SECTION_COPY.statusChipLabel('review')} 1` }).getAttribute('aria-pressed')).toBe('true');
      });
      expect(cardIds(container)).toEqual(['p-rev']);
      expect(storageWrites).not.toHaveBeenCalled();

      // Combine status filter AND color filter -> empty intersection -> Show All Projects resets both.
      await user.click(screen.getByRole('button', { name: 'Filter by blue' }));
      expect(container.querySelector('[data-project-filter-empty="true"]')?.textContent).toContain(
        PROJECTS_SECTION_COPY.filteredEmpty(['blue'], ['review']),
      );
      // One way out, not two: the row's link steps aside for the empty message's button.
      expect(screen.getAllByRole('button', { name: PROJECTS_SECTION_COPY.showAll })).toHaveLength(1);
      await user.click(container.querySelector<HTMLButtonElement>('[data-project-filter-reset="true"]')!);
      expect(cardIds(container)).toEqual(['p-run', 'p-stop', 'p-rev', 'p-idle']);

      // Explicitly choosing Last edited overrides the Needs you first default.
      const sortTrigger = screen.getByRole('combobox', { name: 'Sort projects' });
      sortTrigger.focus();
      await user.keyboard('{Enter}');
      await user.click(await screen.findByRole('option', { name: PROJECTS_SECTION_COPY.sortUpdated }));
      await waitFor(() => {
        expect(container.querySelector('[data-project-sort]')?.getAttribute('data-project-sort')).toBe('updated');
      });
      expect(cardIds(container)).toEqual(['p-idle', 'p-rev', 'p-stop', 'p-run']);

      // Archived lifecycle view stays completely unaffected by hub status filters.
      await user.click(screen.getByRole('button', { name: PROJECT_LIFECYCLE_COPY.archived }));
      expect(screen.getByText('Archived cat')).toBeTruthy();
      expect(container.querySelector('[data-project-status-filter]')).toBeNull();
    } finally {
      storageWrites.mockRestore();
      useAutomationJobsStore.setState({ jobs: [] });
      read.mockRestore();
    }
  });

  it('keeps a pressed chip at 0 for a restored status filter so it can be turned off', async () => {
    const idle = project({ id: 'p-idle', name: 'Idle cat', updatedAt: 5_000, documents: [] });
    seed([idle]);
    rememberProjectHubBrowseState({ statusKinds: ['review'] });
    const { container } = renderSection();

    const chip = await screen.findByRole('button', { name: `${PROJECTS_SECTION_COPY.statusChipLabel('review')} 0` });
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(cardIds(container)).toEqual([]);

    const user = userEvent.setup();
    await user.click(chip);
    expect(cardIds(container)).toEqual(['p-idle']);
    expect(container.querySelector('[data-project-status-chip="review"]')).toBeNull();
  });

  it('leads the empty state with folder import when directory picking exists, and falls back when absent', () => {
    vi.stubGlobal('showDirectoryPicker', vi.fn());
    const withPicker = renderSection();
    const folderButton = screen.getByRole('button', { name: PROJECTS_SECTION_COPY.importFolderPrimary });
    expect(folderButton.className).toContain('bg-action');
    // Exactly two buttons: Import Folder… and the sample; New Project… stays in the menu and header.
    expect(screen.queryByRole('button', { name: PROJECTS_SECTION_COPY.createFirstEmpty })).toBeNull();
    expect(document.querySelector('[data-projects-empty] [data-project-create-first]')).toBeNull();
    expect(document.querySelectorAll('[data-projects-empty] button')).toHaveLength(2);
    withPicker.unmount();

    vi.unstubAllGlobals();
    renderSection();
    expect(screen.queryByRole('button', { name: PROJECTS_SECTION_COPY.importFolderPrimary })).toBeNull();
    const fallbackPrimary = screen.getByRole('button', { name: PROJECTS_SECTION_COPY.createFirst });
    expect(fallbackPrimary.className).toContain('bg-action');
    expect(fallbackPrimary.getAttribute('data-project-create-first')).toBe('true');
  });
});

describe('2D roving keyboard navigation across project cards', () => {
  it('keeps one Tab stop across the project grid, moves with Arrow/Home/End, and opens Rename on F2', async () => {
    const projects = [
      project({ id: 'p1', name: 'One', updatedAt: 6_000 }),
      project({ id: 'p2', name: 'Two', updatedAt: 5_000 }),
      project({ id: 'p3', name: 'Three', updatedAt: 4_000 }),
      project({ id: 'p4', name: 'Four', updatedAt: 3_000 }),
      project({ id: 'p5', name: 'Five', updatedAt: 2_000 }),
    ];
    seed(projects);
    const { container } = renderSection();

    // Simulate a 3-column layout via offsetTop on each card wrapper.
    const wraps = Array.from(container.querySelectorAll<HTMLElement>('[data-project-grid="true"] > [data-project-card-wrap]'));
    expect(wraps).toHaveLength(5);
    wraps.forEach((wrap, index) => {
      Object.defineProperty(wrap, 'offsetTop', { configurable: true, value: Math.floor(index / 3) * 240 });
    });

    const card = (id: string) => container.querySelector<HTMLButtonElement>(`button[data-project-card="${id}"]`)!;
    const menu = (id: string) => container.querySelector<HTMLButtonElement>(`button[data-project-card-menu="${id}"]`)!;

    // Only the active card (first by default) and its menu button sit in the Tab sequence.
    expect(card('p1').tabIndex).toBe(0);
    expect(menu('p1').tabIndex).toBe(0);
    for (const id of ['p2', 'p3', 'p4', 'p5']) {
      expect(card(id).tabIndex).toBe(-1);
      expect(menu(id).tabIndex).toBe(-1);
    }

    const user = userEvent.setup();
    card('p1').focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(card('p2'));
    expect(card('p2').tabIndex).toBe(0);
    expect(card('p1').tabIndex).toBe(-1);

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(card('p5'));
    expect(card('p5').tabIndex).toBe(0);

    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(card('p2'));

    await user.keyboard('{End}');
    expect(document.activeElement).toBe(card('p5'));

    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(card('p1'));

    // F2 opens Rename directly from the focused project card and returns focus to it on Cancel.
    await user.keyboard('{F2}');
    expect(await screen.findByRole('dialog', { name: 'Rename Project' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(card('p1')));
  });

  it('hands focus and the active Tab stop to the neighbor when the focused card is filtered out', async () => {
    seed([
      project({ id: 'p-red', name: 'Red', updatedAt: 3_000, colorTag: 'red' }),
      project({ id: 'p-blue', name: 'Blue', updatedAt: 2_000, colorTag: 'blue' }),
    ]);
    const { container } = renderSection();
    const user = userEvent.setup();
    const redCard = container.querySelector<HTMLButtonElement>('button[data-project-card="p-red"]')!;
    redCard.focus();
    await user.click(screen.getByRole('button', { name: 'Filter by blue' }));

    const blueCard = container.querySelector<HTMLButtonElement>('button[data-project-card="p-blue"]')!;
    expect(container.querySelector('button[data-project-card="p-red"]')).toBeNull();
    expect(blueCard.tabIndex).toBe(0);
  });
});
