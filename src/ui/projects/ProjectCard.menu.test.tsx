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
  await user.click(await screen.findByRole('menuitem', { name: PROJECT_CARD_COPY.cardRename }));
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

  // Refusals and failures: ProjectCard.rename.test.tsx.
});

describe('right-click on a card', () => {
  it('shows the same items as the ... menu', async () => {
    card();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Project actions for Spring' }));
    const viaButton = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    fireEvent.contextMenu(document.querySelector('[data-project-card="a"]') as HTMLElement);
    const viaRightClick = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
    expect(viaRightClick).toEqual(viaButton);
    expect(viaRightClick).toEqual(expect.arrayContaining([PROJECT_CARD_COPY.cardRename, PROJECT_CARD_COPY.cardDuplicate, PROJECT_CARD_COPY.cardArchive]));
  });

  it('gives focus back to the card when a right-click menu closes, not to the page', async () => {
    card();
    const button = document.querySelector('[data-project-card="a"]') as HTMLElement;
    button.focus();
    fireEvent.contextMenu(button, { button: 2, clientX: 30, clientY: 30 });
    await screen.findByRole('menu');
    await userEvent.setup().keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
  });
});

describe('card menu words', () => {
  it('says the row verbs only, since the menu is already named Project actions; shared and dialog copy keep the noun', () => {
    expect([PROJECT_CARD_COPY.cardRename, PROJECT_CARD_COPY.cardDuplicate, PROJECT_CARD_COPY.cardArchive, PROJECT_CARD_COPY.cardDelete])
      .toEqual(['Rename…', 'Duplicate', 'Archive', 'Delete…']);
    expect(PROJECT_CARD_COPY.duplicateTitle).toBe('Duplicate Project');
    expect(PROJECT_LIFECYCLE_COPY.deleteTitle).toBe('Delete Project');
    expect(PROJECT_LIFECYCLE_COPY.archive).toBe('Archive Project');
    expect(PROJECT_LIFECYCLE_COPY.deleteProject).toBe('Delete Project…');
  });
});
