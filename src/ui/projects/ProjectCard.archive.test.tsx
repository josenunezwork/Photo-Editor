// @vitest-environment jsdom
/**
 * Archive Project from a card's overflow menu: the existing lifecycle write, one per choice, with
 * nothing opened, deleted or lost, and keyboard focus left on a card that is still there.
 */
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ showToast: vi.fn(), listItems: vi.fn(async () => ({ items: [], corruptCount: 0 })) }));

vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => ({ showToast: mocks.showToast }),
}));
// Only reading is offered: any job write from the card would throw here.
vi.mock('@/lib/automation/project/jobs/database', () => ({
  automationJobsDatabase: { listItems: mocks.listItems },
}));
vi.mock('./SyncControls', () => ({ ProjectCardSyncBadge: () => null }));

import { loadProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { ProjectCard, type CardIngestPhase } from './ProjectCard';
import { ProjectLifecycleList } from './ProjectLifecycleArea';
import { PROJECT_CARD_COPY } from './projectCardCopy';
import { PROJECT_LIFECYCLE_COPY } from './projectLifecycleCopy';

const original = useLibraryStore.getState();
const project = (id: string, extra: Partial<LibraryProject> = {}): LibraryProject =>
  ({ id, name: `Project ${id}`, createdAt: 10, updatedAt: 10, documents: [], ...extra });

const spies = {
  archive: vi.fn<(id: string, archived: boolean) => Promise<void>>(),
  remove: vi.fn(async () => undefined),
  removeForever: vi.fn(async () => undefined),
  color: vi.fn(async () => undefined),
  onOpen: vi.fn(),
  onDuplicate: vi.fn(() => false),
};

/** Archives in the store the way the real action does: the project leaves the active list. */
function archiveInStore() {
  spies.archive.mockImplementation(async (id) => {
    await Promise.resolve();
    useLibraryStore.setState((state) => ({ projects: state.projects.map((candidate) => candidate.id === id ? { ...candidate, archivedAt: 99 } : candidate) }));
  });
}

function seed(projects: LibraryProject[]) {
  useLibraryStore.setState({
    projects, hubProjectId: null,
    archiveProject: spies.archive, deleteProject: spies.remove, permanentlyDeleteProject: spies.removeForever, setProjectColor: spies.color,
  } as never);
}

/** The cards as Projects lays them out: active projects in a grid, with its New Project action. */
function Grid({ ingest = {} }: { ingest?: Record<string, CardIngestPhase> }) {
  const projects = useLibraryStore((state) => state.projects).filter((candidate) => candidate.archivedAt === undefined && candidate.deletedAt === undefined);
  return (
    <CanvasActionsProvider>
      <button data-project-create="true" type="button">New Project</button>
      <div data-project-grid="true">
        {projects.map((candidate) => <ProjectCard ingestPhase={ingest[candidate.id]} key={candidate.id}
          onDuplicate={spies.onDuplicate} onOpen={spies.onOpen} project={candidate} />)}
      </div>
      <button type="button">Elsewhere</button>
    </CanvasActionsProvider>
  );
}

const opener = (id: string) => screen.getByRole('button', { name: `Project actions for Project ${id}` });
const archiveItem = () => screen.findByRole('menuitem', { name: PROJECT_CARD_COPY.cardArchive });
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
const focusedCard = () => (document.activeElement as HTMLElement | null)?.dataset.projectCard;

beforeEach(() => {
  for (const spy of Object.values(spies)) spy.mockReset();
  mocks.showToast.mockReset();
  spies.archive.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useLibraryStore.setState(original);
});

describe('Archive Project on a project card', () => {
  it('archives exactly that project and opens, duplicates, recolours or deletes nothing', async () => {
    seed([project('a'), project('b')]);
    render(<Grid />);
    const user = userEvent.setup();
    await user.click(opener('a'));
    await user.click(await archiveItem());

    expect(spies.archive).toHaveBeenCalledTimes(1);
    expect(spies.archive).toHaveBeenCalledWith('a', true);
    for (const untouched of [spies.onOpen, spies.onDuplicate, spies.color, spies.remove, spies.removeForever]) expect(untouched).not.toHaveBeenCalled();
    expect(mocks.showToast).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it.each([
    ['Enter', '{Enter}'],
    ['Space', ' '],
  ])('makes one write for %s on the menu item, and none for opening and closing the menu', async (_name, key) => {
    seed([project('a'), project('b')]);
    archiveInStore();
    render(<Grid />);
    const user = userEvent.setup();
    opener('a').focus();
    await user.keyboard('{Enter}');
    await archiveItem();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(spies.archive).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    const item = await archiveItem();
    // Archive sits just above the separator and Delete Project…, the last row.
    await user.keyboard('{End}{ArrowUp}');
    await waitFor(() => expect(document.activeElement).toBe(item));
    await user.keyboard(key);
    await waitFor(() => expect(focusedCard()).toBe('b'));
    expect(spies.archive).toHaveBeenCalledTimes(1);
    expect(spies.onOpen).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'first', ids: ['a', 'b', 'c'], archived: 'a', focus: 'b' },
    { name: 'middle', ids: ['a', 'b', 'c'], archived: 'b', focus: 'c' },
    { name: 'last', ids: ['a', 'b', 'c'], archived: 'c', focus: 'b' },
  ])('moves focus to a surviving neighbour after archiving the $name card', async ({ ids, archived, focus }) => {
    seed(ids.map((id) => project(id)));
    archiveInStore();
    render(<Grid />);
    const user = userEvent.setup();
    await user.click(opener(archived));
    await user.click(await archiveItem());

    await waitFor(() => expect(focusedCard()).toBe(focus));
    expect(document.querySelector(`[data-project-card="${archived}"]`)).toBeNull();
    expect(spies.onOpen).not.toHaveBeenCalled();
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
  });

  it('moves focus to New Project when the only card, or the only card a filter showed, is archived', async () => {
    seed([project('a')]);
    archiveInStore();
    const only = render(<Grid />);
    const user = userEvent.setup();
    await user.click(opener('a'));
    await user.click(await archiveItem());
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-project-create]')));
    only.unmount();

    // The neighbour it would have chosen is itself gone by the time the list refreshes.
    seed([project('a'), project('b')]);
    spies.archive.mockImplementation(async () => {
      useLibraryStore.setState({ projects: [] });
    });
    render(<Grid />);
    await user.click(opener('a'));
    await user.click(await archiveItem());
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-project-create]')));
  });

  it('leaves focus alone when the person has already moved on', async () => {
    seed([project('a'), project('b')]);
    let finish!: () => void;
    spies.archive.mockImplementation(() => new Promise<void>((resolve) => {
      finish = () => {
        useLibraryStore.setState((state) => ({ projects: state.projects.filter((candidate) => candidate.id !== 'a') }));
        resolve();
      };
    }));
    render(<Grid />);
    const user = userEvent.setup();
    await user.click(opener('a'));
    await user.click(await archiveItem());
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();
    await act(async () => finish());
    await settle();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('refuses while that card is adding photos, and only that card', async () => {
    seed([project('a'), project('b')]);
    render(<Grid ingest={{ a: 'adding' }} />);
    const user = userEvent.setup();
    await user.click(opener('a'));
    const refused = await archiveItem();
    expect(refused.getAttribute('aria-disabled')).toBe('true');
    await user.click(refused);
    expect(spies.archive).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');

    await user.click(opener('b'));
    await user.click(await archiveItem());
    expect(spies.archive).toHaveBeenCalledTimes(1);
    expect(spies.archive).toHaveBeenCalledWith('b', true);
  });

  it('archives a project whose Look runs are idle or paused', async () => {
    const job = (status: string) => ({ id: `job-${status}`, createdAt: 1, updatedAt: 1, status,
      plan: { kind: 'project-method-v1', recipeId: 'white', recipeVersion: '1', target: { kind: 'project', projectId: 'a' },
        projectMethod: { projectCreatedAt: 10, targets: [] } } }) as never;
    seed([project('a')]);
    render(<CanvasActionsProvider><ProjectCard onDuplicate={spies.onDuplicate} onOpen={spies.onOpen} project={project('a')}
      waitingInputs={{ jobs: [job('paused'), job('succeeded')] }} /></CanvasActionsProvider>);
    const user = userEvent.setup();
    await user.click(opener('a'));
    const item = await archiveItem();
    expect(item.getAttribute('aria-disabled')).toBeNull();
    await user.click(item);
    expect(spies.archive).toHaveBeenCalledWith('a', true);
  });

  it('never archives a different project that took the id while the menu was open', async () => {
    seed([project('a')]);
    const view = render(<CanvasActionsProvider><ProjectCard onDuplicate={spies.onDuplicate} onOpen={spies.onOpen} project={project('a')} /></CanvasActionsProvider>);
    const user = userEvent.setup();
    await user.click(opener('a'));
    const item = await archiveItem();
    const replacement = project('a', { createdAt: 77 });
    act(() => seed([replacement]));
    view.rerender(<CanvasActionsProvider><ProjectCard onDuplicate={spies.onDuplicate} onOpen={spies.onOpen} project={replacement} /></CanvasActionsProvider>);
    fireEvent.click(item);
    await settle();
    expect(spies.archive).not.toHaveBeenCalled();

    // Gone, already archived or in Recently deleted: nothing to archive either.
    for (const projects of [[], [project('a', { createdAt: 77, archivedAt: 5 })], [project('a', { createdAt: 77, deletedAt: 5 })]]) {
      await user.keyboard('{Escape}');
      act(() => seed([replacement]));
      await user.click(opener('a'));
      const again = await archiveItem();
      act(() => seed(projects));
      fireEvent.click(again);
      await settle();
    }
    expect(spies.archive).not.toHaveBeenCalled();
  });

  it('keeps the card and says so when the write fails', async () => {
    seed([project('a'), project('b')]);
    spies.archive.mockRejectedValue(new Error('disk'));
    render(<Grid />);
    const user = userEvent.setup();
    await user.click(opener('a'));
    await user.click(await archiveItem());

    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith(PROJECT_LIFECYCLE_COPY.failure, 'error'));
    expect(mocks.showToast).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-project-card="a"]')).not.toBeNull();
    expect(screen.queryByRole('menu')).toBeNull();
    await settle();
    expect(focusedCard()).toBeUndefined();
    // The card can be tried again.
    spies.archive.mockResolvedValue(undefined);
    await user.click(opener('a'));
    await user.click(await archiveItem());
    expect(spies.archive).toHaveBeenCalledTimes(2);
  });

  it('keeps all 300 photos, their sources, heads and versions through archive and Unarchive', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    useLibraryStore.setState({ ...original, projects: [], hubProjectId: null });
    const documents: LibraryDocumentRef[] = Array.from({ length: 300 }, (_, index) => ({
      id: `photo-${index.toString()}`, title: `Photo ${index.toString()}`, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: index,
      source: { kind: 'snapshot', tileDocumentId: `head-${index.toString()}` },
      versions: [{ id: `v-${index.toString()}`, tileDocumentId: `version-${index.toString()}`, savedAt: 1, estimatedBytes: 1, revisionAtSave: 1 }],
    }));
    const created = await useLibraryStore.getState().createProject('Catalogue', documents);
    const before = structuredClone(await loadProject(created.id));
    expect(before?.documents).toHaveLength(300);
    const deleteProject = vi.fn(useLibraryStore.getState().deleteProject);
    const permanentlyDeleteProject = vi.fn(useLibraryStore.getState().permanentlyDeleteProject);
    useLibraryStore.setState({ deleteProject, permanentlyDeleteProject });

    const view = render(<CanvasActionsProvider><ProjectCard onDuplicate={spies.onDuplicate} onOpen={spies.onOpen} project={created} /></CanvasActionsProvider>);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Project actions for Catalogue' }));
    await user.click(await archiveItem());

    await waitFor(async () => expect((await loadProject(created.id))?.archivedAt).toEqual(expect.any(Number)));
    // The card's archive offers the same Undo bar as delete.
    await waitFor(() => expect(useLibraryStore.getState().lastArchivedProjectId).toBe(created.id));
    const archived = await loadProject(created.id);
    expect(archived?.deletedAt).toBeUndefined();
    expect(archived?.documents).toEqual(before?.documents);
    expect(deleteProject).not.toHaveBeenCalled();
    expect(permanentlyDeleteProject).not.toHaveBeenCalled();
    view.unmount();

    render(<ProjectLifecycleList view="archived" />);
    fireEvent.click(await screen.findByRole('button', { name: PROJECT_LIFECYCLE_COPY.unarchive }));
    await waitFor(async () => expect((await loadProject(created.id))?.archivedAt).toBeUndefined());
    expect(await loadProject(created.id)).toEqual(before);
  });
});
