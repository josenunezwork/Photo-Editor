// @vitest-environment jsdom
/** The card menu: Rename Project… through the store, and right-click opening the same items. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ showToast: vi.fn() }));

vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => ({ showToast: mocks.showToast }),
}));
vi.mock('./SyncControls', () => ({ ProjectCardSyncBadge: () => null }));

import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { ProjectCard } from './ProjectCard';
import { PROJECT_CARD_COPY } from './projectCardCopy';
import { PROJECT_LIFECYCLE_COPY } from './projectLifecycleCopy';

const original = useLibraryStore.getState();
const project: LibraryProject = { id: 'a', name: 'Spring', createdAt: 10, updatedAt: 10, documents: [] };
const rename = vi.fn<(id: string, name: string) => Promise<unknown>>();

beforeEach(() => {
  rename.mockReset();
  rename.mockResolvedValue({ status: 'updated', project });
  mocks.showToast.mockReset();
  useLibraryStore.setState({ projects: [project], renameProject: rename } as never);
});
afterEach(() => { cleanup(); useLibraryStore.setState(original); });

const card = () => render(<ProjectCard onDuplicate={() => false} onOpen={vi.fn()} project={project} />);
const nameField = () => screen.findByRole('textbox') as Promise<HTMLInputElement>;
async function openRename(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Project actions for Spring' }));
  await user.click(await screen.findByRole('menuitem', { name: PROJECT_CARD_COPY.renameAction }));
}

describe('card Rename Project…', () => {
  it('renames through the store with the trimmed name', async () => {
    card();
    const user = userEvent.setup();
    await openRename(user);
    const field = await nameField();
    await user.clear(field);
    await user.type(field, '  Summer  {Enter}');
    await waitFor(() => expect(rename).toHaveBeenCalledTimes(1));
    expect(rename).toHaveBeenCalledWith('a', 'Summer');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it.each([['empty', ''], ['blank', '   '], ['unchanged', 'Spring']])('refuses an %s name quietly', async (_n, text) => {
    card();
    const user = userEvent.setup();
    await openRename(user);
    const field = await nameField();
    await user.clear(field);
    if (text) await user.type(field, text);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rename).not.toHaveBeenCalled();
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('toasts when the save fails', async () => {
    rename.mockRejectedValue(new Error('disk'));
    card();
    const user = userEvent.setup();
    await openRename(user);
    const field = await nameField();
    await user.clear(field);
    await user.type(field, 'Summer{Enter}');
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith(PROJECT_CARD_COPY.renameFailed('Spring'), 'error'));
  });
});

describe('right-click on a card', () => {
  it('shows the same items as the ... menu, with no Delete', async () => {
    card();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Project actions for Spring' }));
    const viaButton = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    fireEvent.contextMenu(document.querySelector('[data-project-card="a"]') as HTMLElement);
    const viaRightClick = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
    expect(viaRightClick).toEqual(viaButton);
    expect(viaRightClick).toEqual(expect.arrayContaining([PROJECT_CARD_COPY.renameAction, PROJECT_CARD_COPY.duplicateAction, PROJECT_LIFECYCLE_COPY.archive]));
    expect(viaRightClick.join(' ')).not.toMatch(/delete/i);
  });
});
