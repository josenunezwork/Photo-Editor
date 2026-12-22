// @vitest-environment jsdom
/**
 * The card menu's lifecycle rows: the same icon column as the project page's menu, and Delete
 * Project… behind the project page's confirmation, with focus moved to a surviving card.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ showToast: vi.fn(), listItems: vi.fn(async () => ({ items: [], corruptCount: 0 })) }));

vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => ({ showToast: mocks.showToast }),
}));
vi.mock('@/lib/automation/project/jobs/database', () => ({
  automationJobsDatabase: { listItems: mocks.listItems },
}));
vi.mock('./SyncControls', () => ({ ProjectCardSyncBadge: () => null }));

import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { ProjectCard, type CardIngestPhase } from './ProjectCard';
import { PROJECT_CARD_COPY } from './projectCardCopy';
import { projectDeleteConfirmationBody } from './projectDeleteCopy';
import { PROJECT_LIFECYCLE_COPY as COPY } from './projectLifecycleCopy';
import { PROJECT_CHANGE_STILL_FINISHING } from './refusedProjectControlCopy';

const original = useLibraryStore.getState();
const project = (id: string, extra: Partial<LibraryProject> = {}): LibraryProject =>
  ({ id, name: `Project ${id}`, createdAt: 10, updatedAt: 10, documents: [], ...extra });

const remove = vi.fn<(id: string, expectedIncarnation?: string) => Promise<void>>();
const archive = vi.fn(async () => undefined);

function seed(projects: LibraryProject[]) {
  useLibraryStore.setState({ projects, hubProjectId: null, deleteProject: remove, archiveProject: archive } as never);
}

/** Deletes in the store the way the real action does: the project leaves the active list. */
function deleteInStore() {
  remove.mockImplementation(async (id) => {
    await Promise.resolve();
    useLibraryStore.setState((state) => ({ projects: state.projects.map((candidate) => candidate.id === id ? { ...candidate, deletedAt: 99 } : candidate) }));
  });
}

function Grid({ ingest = {} }: { ingest?: Record<string, CardIngestPhase> }) {
  const projects = useLibraryStore((state) => state.projects).filter((candidate) => candidate.archivedAt === undefined && candidate.deletedAt === undefined);
  return (
    <CanvasActionsProvider>
      <button data-project-create="true" type="button">New Project</button>
      <div data-project-grid="true">
        {projects.map((candidate) => <ProjectCard ingestPhase={ingest[candidate.id]} key={candidate.id}
          onDuplicate={() => false} onOpen={() => undefined} project={candidate} />)}
      </div>
    </CanvasActionsProvider>
  );
}

const opener = (id: string) => screen.getByRole('button', { name: `Project actions for Project ${id}` });
const deleteItem = () => screen.findByRole('menuitem', { name: PROJECT_CARD_COPY.cardDelete });
const focusedCard = () => (document.activeElement as HTMLElement | null)?.dataset.projectCard;

beforeEach(() => {
  remove.mockReset();
  archive.mockClear();
  mocks.showToast.mockReset();
  remove.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  useLibraryStore.setState(original);
});

describe('Project card menu lifecycle rows', () => {
  it('gives every row an icon, with Delete Project… last after a separator', async () => {
    seed([project('a')]);
    render(<Grid />);
    const user = userEvent.setup();
    await user.click(opener('a'));
    const menu = await screen.findByRole('menu');
    for (const name of [PROJECT_CARD_COPY.cardRename, PROJECT_CARD_COPY.cardDuplicate, PROJECT_CARD_COPY.cardArchive, PROJECT_CARD_COPY.cardDelete]) {
      expect(within(menu).getByRole('menuitem', { name }).querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    }
    expect(menu.querySelector('[data-project-card-delete="a"]')?.previousElementSibling?.getAttribute('role')).toBe('separator');
    const items = within(menu).getAllByRole('menuitem');
    expect(items[items.length - 1]?.textContent).toBe(PROJECT_CARD_COPY.cardDelete);
  });

  it('confirms first, then deletes that project and moves focus to the neighbouring card', async () => {
    seed([project('a'), project('b'), project('c')]);
    deleteInStore();
    render(<Grid />);
    const user = userEvent.setup();
    await user.click(opener('b'));
    await user.click(await deleteItem());

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(projectDeleteConfirmationBody(project('b')));
    const facts = within(dialog).getByRole('list', { name: COPY.deleteTitle }).textContent;
    expect(facts).toContain('Photo files and exports on your computer, and Cloud backups');
    expect(facts).toContain('Its notes');
    expect(facts).toContain('Kept until you delete permanently');
    expect(within(dialog).getByText(project('b').name)).toBeTruthy();
    expect(remove).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: COPY.deleteConfirm }));

    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
    expect(remove).toHaveBeenCalledWith('b');
    expect(archive).not.toHaveBeenCalled();
    await waitFor(() => expect(focusedCard()).toBe('c'));
    expect(document.querySelector('[data-project-card="b"]')).toBeNull();
  });

  it('deletes nothing when the confirmation is cancelled', async () => {
    seed([project('a')]);
    render(<Grid />);
    const user = userEvent.setup();
    await user.click(opener('a'));
    await user.click(await deleteItem());
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(remove).not.toHaveBeenCalled();
    expect(document.querySelector('[data-project-card="a"]')).not.toBeNull();
  });

  it('keeps the card and says so in the dialog when the write fails', async () => {
    seed([project('a')]);
    remove.mockRejectedValue(new Error('disk'));
    render(<Grid />);
    const user = userEvent.setup();
    await user.click(opener('a'));
    await user.click(await deleteItem());
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: COPY.deleteConfirm }));
    await waitFor(() => expect(within(dialog).getByText(COPY.failure)).toBeTruthy());
    expect(document.querySelector('[data-project-card="a"]')).not.toBeNull();
  });

  it('refuses Delete while that card is adding photos', async () => {
    seed([project('a')]);
    render(<Grid ingest={{ a: 'adding' }} />);
    const user = userEvent.setup();
    await user.click(opener('a'));
    const refused = await deleteItem();
    expect(refused.getAttribute('aria-disabled')).toBe('true');
    await user.click(refused);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(remove).not.toHaveBeenCalled();
  });

  it('stays open and says why when photos start arriving after the dialog opened, then deletes on the next press', async () => {
    seed([project('a')]);
    const view = render(<Grid />);
    const user = userEvent.setup();
    await user.click(opener('a'));
    await user.click(await deleteItem());
    const dialog = await screen.findByRole('alertdialog');
    view.rerender(<Grid ingest={{ a: 'adding' }} />);
    await user.click(within(dialog).getByRole('button', { name: COPY.deleteConfirm }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(PROJECT_CHANGE_STILL_FINISHING);
    expect(remove).not.toHaveBeenCalled();
    view.rerender(<Grid />);
    await user.click(within(dialog).getByRole('button', { name: COPY.deleteConfirm }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(remove).toHaveBeenCalledWith('a');
  });

  it('never deletes a different project that took the id while the dialog was open', async () => {
    seed([project('a')]);
    const view = render(<CanvasActionsProvider><ProjectCard onDuplicate={() => false} onOpen={() => undefined} project={project('a')} /></CanvasActionsProvider>);
    const user = userEvent.setup();
    await user.click(opener('a'));
    await user.click(await deleteItem());
    const dialog = await screen.findByRole('alertdialog');
    const replacement = project('a', { createdAt: 77 });
    seed([replacement]);
    view.rerender(<CanvasActionsProvider><ProjectCard onDuplicate={() => false} onOpen={() => undefined} project={replacement} /></CanvasActionsProvider>);
    await user.click(within(dialog).getByRole('button', { name: COPY.deleteConfirm }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(remove).not.toHaveBeenCalled();
  });
});
