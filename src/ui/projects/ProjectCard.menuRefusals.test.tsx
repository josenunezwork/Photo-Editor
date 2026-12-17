// @vitest-environment jsdom
/** The card menu's refused rows stay reachable by keyboard and say why, as the project page's options menu does. */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./SyncControls', () => ({ ProjectCardSyncBadge: () => null }));

import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { ProjectCard, type CardIngestPhase } from './ProjectCard';
import { PROJECT_CARD_COPY } from './projectCardCopy';
import { PROJECT_LIFECYCLE_COPY } from './projectLifecycleCopy';

const original = useLibraryStore.getState();
const project: LibraryProject = { id: 'a', name: 'Spring', createdAt: 10, updatedAt: 10, documents: [] };
const archive = vi.fn(async () => undefined);
const remove = vi.fn(async () => undefined);
const onDuplicate = vi.fn(() => false);

beforeEach(() => {
  archive.mockClear();
  remove.mockClear();
  onDuplicate.mockClear();
  useLibraryStore.setState({ projects: [project], hubProjectId: null, archiveProject: archive, deleteProject: remove } as never);
});
afterEach(() => { cleanup(); useLibraryStore.setState(original); });

function card({ ingestPhase, duplicateBusy }: { ingestPhase?: CardIngestPhase; duplicateBusy?: boolean } = {}) {
  render(<CanvasActionsProvider>
    <ProjectCard duplicateBusy={duplicateBusy} ingestPhase={ingestPhase} onDuplicate={onDuplicate} onOpen={vi.fn()} project={project} />
  </CanvasActionsProvider>);
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  const trigger = screen.getByRole('button', { name: 'Project actions for Spring' });
  trigger.focus();
  await user.keyboard('{Enter}');
  return screen.findByRole('menu');
}

const describedBy = (item: HTMLElement) =>
  (item.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');

describe('card menu refusals', () => {
  it('keeps Archive reachable by ArrowDown during an import, aria-disabled and described by the reason', async () => {
    card({ ingestPhase: 'adding' });
    const user = userEvent.setup();
    const menu = await openMenu(user);
    const archiveItem = within(menu).getByRole('menuitem', { name: PROJECT_LIFECYCLE_COPY.archive });
    for (let step = 0; step < 6 && document.activeElement !== archiveItem; step += 1) await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(archiveItem);
    expect(archiveItem.getAttribute('aria-disabled')).toBe('true');
    expect(describedBy(archiveItem)).toContain(PROJECT_CARD_COPY.ingestRefusal);
    const deleteItem = within(menu).getByRole('menuitem', { name: PROJECT_LIFECYCLE_COPY.deleteProject });
    expect(deleteItem.getAttribute('aria-disabled')).toBe('true');
    expect(describedBy(deleteItem)).toContain(PROJECT_CARD_COPY.ingestRefusal);
  });

  it('does not archive or delete when a refused row is chosen', async () => {
    card({ ingestPhase: 'adding' });
    const user = userEvent.setup();
    const menu = await openMenu(user);
    const archiveItem = within(menu).getByRole('menuitem', { name: PROJECT_LIFECYCLE_COPY.archive });
    archiveItem.focus();
    await user.keyboard('{Enter}');
    await user.click(within(menu).getByRole('menuitem', { name: PROJECT_LIFECYCLE_COPY.deleteProject }));
    expect(archive).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('shows why Duplicate is unavailable while another copy is being made', async () => {
    card({ duplicateBusy: true });
    const user = userEvent.setup();
    const menu = await openMenu(user);
    const duplicate = within(menu).getByRole('menuitem', { name: PROJECT_CARD_COPY.duplicateAction });
    expect(duplicate.getAttribute('aria-disabled')).toBe('true');
    expect(describedBy(duplicate)).toContain(PROJECT_CARD_COPY.duplicateRefusal);
    await user.click(duplicate);
    expect(onDuplicate).not.toHaveBeenCalled();
  });

  it('leaves the menu unchanged when nothing is refused', async () => {
    card();
    const user = userEvent.setup();
    const menu = await openMenu(user);
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual([
      PROJECT_CARD_COPY.renameAction, PROJECT_CARD_COPY.duplicateAction, PROJECT_CARD_COPY.colorLabel,
      PROJECT_LIFECYCLE_COPY.archive, PROJECT_LIFECYCLE_COPY.deleteProject,
    ]);
    for (const item of items) {
      expect(item.getAttribute('aria-disabled')).toBeNull();
      expect(item.getAttribute('aria-describedby')).toBeNull();
    }
    expect(document.querySelector('[data-project-card-menu="a"]')?.getAttribute('title')).toBe(PROJECT_CARD_COPY.menuTitle);
  });
});
