// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { ProjectGridTile, type ProjectGridTileHost, type ProjectGridTileProps } from './ProjectGridTile';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

afterEach(cleanup);

const base: LibraryDocumentRef = { id: 'p1', title: 'Photo one.png', width: 8, height: 6, layerCount: 1, thumbnail: null,
  addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-p1' } };

async function openMenu(photo: LibraryDocumentRef, targets = 1) {
  const host = { current: { menuTargets: vi.fn(() => targets), flagFromMenu: vi.fn() } as unknown as ProjectGridTileHost };
  const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
  const view = render(<ProjectGridTile host={host as ProjectGridTileProps['host']} photo={photo} projectId="project" pane={pane as ProjectGridTileProps['pane']}
    selected={targets > 1} searchHit={false} tabStop working={false} selectionMode={false} square={false} thumbnailHeight={120}
    triageReason={undefined} preview={null} edited={false} edits={null} lookState="none" detailsOpen={false} details={null} />);
  await userEvent.setup().pointer({ target: view.container.querySelector('[data-project-doc-tile]')!, keys: '[MouseRight]' });
  await screen.findAllByRole('menuitem');
}
const row = (name: string) => screen.getByRole('menuitem', { name: new RegExp('^' + name) });

it('reads the photo flag and rating when the menu opens', async () => {
  await openMenu({ ...base, flag: 'pick', rating: 4 });
  expect(row(COPY.menu.pick).querySelector('[data-menu-mark="on"]')).not.toBeNull();
  expect(row(COPY.menu.rating).textContent).toContain(COPY.menu.ratingNow(4));
});

it('disables Clear Flag on an unflagged photo', async () => {
  await openMenu(base);
  expect(row(COPY.menu.clearFlag).hasAttribute('data-disabled')).toBe(true);
});

it('passes no marks for a multi-photo selection', async () => {
  await openMenu({ ...base, flag: 'pick', rating: 4 }, 3);
  expect(document.querySelectorAll('[data-menu-mark="on"]').length).toBe(0);
  expect(row(COPY.menu.clearFlag).hasAttribute('data-disabled')).toBe(false);
  expect(row(COPY.menu.rating).textContent).toBe(COPY.menu.rating);
});
