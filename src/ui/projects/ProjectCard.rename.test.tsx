// @vitest-environment jsdom
/** The card's Rename Project… dialog keeps the typed name on failure and says why Rename is unavailable. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ showToast: vi.fn() }));

vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => ({ showToast: mocks.showToast }),
}));
vi.mock('./SyncControls', () => ({ ProjectCardSyncBadge: () => null }));

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { CARD_RENAME_COPY, ProjectCard } from './ProjectCard';
import { PROJECT_CARD_COPY } from './projectCardCopy';
import { PROJECT_RENAME_COPY } from './projectRenameCopy';

const original = useLibraryStore.getState();
const makeDoc = (id: string): LibraryDocumentRef => ({
  id,
  title: id,
  width: 1200,
  height: 900,
  addedAt: 1,
  layerCount: 1,
  thumbnail: null,
  source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
});
const makeProject = (name: string, count: number): LibraryProject => ({
  id: 'a',
  name,
  createdAt: 10,
  updatedAt: 10,
  documents: Array.from({ length: count }, (_, idx) => makeDoc(`doc-${idx}`)),
});
const project: LibraryProject = makeProject('Spring', 0);
const rename = vi.fn<(id: string, name: string) => Promise<unknown>>();

beforeEach(() => {
  rename.mockReset();
  mocks.showToast.mockReset();
  useLibraryStore.setState({ projects: [project], renameProject: rename } as never);
});
afterEach(() => { cleanup(); useLibraryStore.setState(original); });

/** Reads the card's project from the store, as the Hub grid does. */
function LiveCard() {
  const live = useLibraryStore((state) => state.projects.find((candidate) => candidate.id === 'a'));
  return live ? <ProjectCard onDuplicate={() => false} onOpen={vi.fn()} project={live} /> : null;
}

const nameField = () => screen.findByRole('textbox') as Promise<HTMLInputElement>;
const renameButton = () => screen.getByRole('button', { name: PROJECT_RENAME_COPY.rename });
async function openRename(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Project actions for Spring' }));
  await user.click(await screen.findByRole('menuitem', { name: PROJECT_CARD_COPY.renameAction }));
}

describe('card Rename Project… shell and layout', () => {
  it('renders Pencil DialogIconTile, saved project + photo count subtitle, borderless 13px input, and pinned footer', async () => {
    const fourPhotos = makeProject('Studio Ceramics Fall', 4);
    useLibraryStore.setState({ projects: [fourPhotos], renameProject: rename } as never);
    render(<LiveCard />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Project actions for Studio Ceramics Fall' }));
    await user.click(await screen.findByRole('menuitem', { name: PROJECT_CARD_COPY.renameAction }));

    const dialog = screen.getByRole('dialog', { name: PROJECT_RENAME_COPY.title });
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(dialog.textContent).toContain('Studio Ceramics Fall · 4 photos');
    expect(dialog.textContent).not.toContain(PROJECT_RENAME_COPY.description);

    const field = await nameField();
    expect(field.id).toBe('project-card-rename-name');
    expect(field.getAttribute('data-project-card-rename-name')).toBe('true');
    expect(field.className).toContain('bg-control-fill');
    expect(field.className).toContain('text-[13px]');
    expect(field.className).not.toContain('bg-input');
    expect(field.className).not.toContain('border-border');
    expect(document.activeElement).toBe(field);

    // Subtitle tracks the saved project name, not the edited draft.
    await user.clear(field);
    await user.type(field, 'Studio Ceramics Winter');
    expect(dialog.textContent).toContain('Studio Ceramics Fall · 4 photos');

    const form = dialog.querySelector('form');
    expect(form).not.toBeNull();
    const submit = within(dialog).getByRole('button', { name: PROJECT_RENAME_COPY.rename });
    const cancel = within(dialog).getByRole('button', { name: PROJECT_RENAME_COPY.cancel });
    expect(form?.contains(submit)).toBe(false);
    expect(form?.contains(cancel)).toBe(false);
    expect(submit.getAttribute('form')).toBe(form?.id);
  });

  it('uses singular photo count in the subtitle for a 1-photo project', async () => {
    const onePhoto = makeProject('Lookbook', 1);
    useLibraryStore.setState({ projects: [onePhoto], renameProject: rename } as never);
    render(<LiveCard />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Project actions for Lookbook' }));
    await user.click(await screen.findByRole('menuitem', { name: PROJECT_CARD_COPY.renameAction }));
    expect(screen.getByRole('dialog').textContent).toContain('Lookbook · 1 photo');
  });

  it('ignores Enter during IME composition and submits once composition ends', async () => {
    rename.mockResolvedValue({ status: 'updated', project: { ...project, name: 'Summer' } });
    render(<LiveCard />);
    const user = userEvent.setup();
    await openRename(user);
    const field = await nameField();
    await user.clear(field);
    await user.type(field, 'Summer');

    fireEvent.compositionStart(field);
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.submit(field.closest('form')!);
    expect(rename).not.toHaveBeenCalled();

    fireEvent.compositionEnd(field);
    await user.type(field, '{Enter}');
    await waitFor(() => expect(rename).toHaveBeenCalledWith('a', 'Summer'));
  });
});

describe('card Rename Project… failures', () => {
  it('keeps the dialog open with the typed name and a visible reason when the save rejects', async () => {
    rename.mockRejectedValue(new Error('disk'));
    render(<LiveCard />);
    const user = userEvent.setup();
    await openRename(user);
    const field = await nameField();
    await user.clear(field);
    await user.type(field, 'Summer{Enter}');
    await waitFor(() => expect(rename).toHaveBeenCalledWith('a', 'Summer'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(PROJECT_CARD_COPY.renameFailed('Spring'));
    expect(alert.getAttribute('data-project-card-rename-failure')).toBe('true');
    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeTruthy();
    expect(dialog.querySelector('[data-dialog-icon-tile="warn"]')).not.toBeNull();
    expect((await nameField()).value).toBe('Summer');
    expect(renameButton().getAttribute('aria-disabled')).not.toBe('true');
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('keeps the typed name when the project is missing', async () => {
    rename.mockResolvedValue({ status: 'missing' });
    render(<LiveCard />);
    const user = userEvent.setup();
    await openRename(user);
    const field = await nameField();
    await user.clear(field);
    await user.type(field, 'Summer{Enter}');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(PROJECT_RENAME_COPY.missing);
    expect((await nameField()).value).toBe('Summer');
  });

  it('sends one rename while a save is in flight', async () => {
    let settle = (_value: unknown) => {};
    rename.mockImplementation(() => new Promise((resolve) => { settle = resolve; }));
    render(<LiveCard />);
    const user = userEvent.setup();
    await openRename(user);
    const field = await nameField();
    await user.clear(field);
    await user.type(field, 'Summer{Enter}');
    await user.keyboard('{Enter}');
    const busy = screen.getByRole('button', { name: PROJECT_RENAME_COPY.pending });
    await user.click(busy);
    expect(rename).toHaveBeenCalledTimes(1);
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    settle({ status: 'updated', project: { ...project, name: 'Summer' } });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('card Rename Project… refusals', () => {
  it.each([
    ['empty', '', CARD_RENAME_COPY.blankRefusal],
    ['blank', '   ', CARD_RENAME_COPY.blankRefusal],
    ['unchanged', 'Spring', CARD_RENAME_COPY.unchangedRefusal],
  ])('disables Rename with a reason for an %s name', async (_label, text, reason) => {
    render(<LiveCard />);
    const user = userEvent.setup();
    await openRename(user);
    const field = await nameField();
    await user.clear(field);
    if (text) await user.type(field, text);
    const button = renameButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    const describedBy = button.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy as string)?.textContent).toBe(reason);
    expect(screen.getByText(reason)).toBeTruthy();
    await user.keyboard('{Enter}');
    await user.click(button);
    expect(rename).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('card Rename Project… success', () => {
  it('closes and the card shows the new name', async () => {
    rename.mockImplementation(async (id, name) => {
      const renamed = { ...project, id, name };
      useLibraryStore.setState({ projects: [renamed] } as never);
      return { status: 'updated', project: renamed };
    });
    render(<LiveCard />);
    const user = userEvent.setup();
    await openRename(user);
    const field = await nameField();
    await user.clear(field);
    await user.type(field, '  Summer  {Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rename).toHaveBeenCalledWith('a', 'Summer');
    expect(screen.getByRole('button', { name: 'Project actions for Summer' })).toBeTruthy();
  });

  it('returns focus to the card menu button on Cancel', async () => {
    render(<LiveCard />);
    const user = userEvent.setup();
    await openRename(user);
    await nameField();
    await user.click(screen.getByRole('button', { name: PROJECT_RENAME_COPY.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Project actions for Spring' })));
  });
});
