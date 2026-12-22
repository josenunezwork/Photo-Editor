// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { ProjectGridTile, projectMenuMarkRoute, type ProjectGridTileHost, type ProjectGridTileProps } from './ProjectGridTile';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

afterEach(cleanup);

const photo: LibraryDocumentRef = { id: 'p1', title: 'Photo one.png', width: 8, height: 6, layerCount: 1, thumbnail: null,
  addedAt: 1, flag: 'pick', source: { kind: 'snapshot', tileDocumentId: 'tile-p1' } };

function renderTile({ working = false, targets = 1 }: { working?: boolean; targets?: number } = {}) {
  const host = {
    current: {
      open: vi.fn(), quickLook: vi.fn(), flagFromMenu: vi.fn(), rateFromMenu: vi.fn(), renameFromMenu: vi.fn(), removeFromMenu: vi.fn(),
      menuTargets: vi.fn(() => targets),
    } as unknown as ProjectGridTileHost,
  };
  const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
  pane.current = null;
  const view = render(<ProjectGridTile host={host as ProjectGridTileProps['host']} photo={photo} projectId="project" pane={pane as ProjectGridTileProps['pane']}
    selected={targets > 1} searchHit={false} tabStop working={working} selectionMode={false} square={false} thumbnailHeight={120}
    triageReason={undefined} preview={null} edited={false} edits={null} lookState="none" detailsOpen={false} details={null} />);
  const tile = view.container.querySelector<HTMLElement>('[data-project-doc-tile]')!;
  return { host: host.current as unknown as Record<string, ReturnType<typeof vi.fn>>, tile, target: view.container.querySelector('[data-project-photo-target]') };
}

const item = (name: string) => screen.findByRole('menuitem', { name: new RegExp('^' + name) });

describe('photo right-click menu on a grid tile', () => {
  it('sends each item to its host action with the photo', async () => {
    const user = userEvent.setup();
    const { host, tile, target } = renderTile();
    const open = async () => user.pointer({ target: tile, keys: '[MouseRight]' });
    await open(); await user.click(await item(COPY.menu.open));
    expect(host.open).toHaveBeenCalledWith(photo, target);
    await open(); await user.click(await item(COPY.quickLook));
    await waitFor(() => expect(host.quickLook).toHaveBeenCalledExactlyOnceWith(photo));
    await open(); await user.click(await item(COPY.menu.pick));
    expect(host.flagFromMenu).toHaveBeenLastCalledWith(photo, 'pick');
    await open(); await user.click(await item(COPY.menu.reject));
    expect(host.flagFromMenu).toHaveBeenLastCalledWith(photo, 'reject');
    await open(); await user.click(await item(COPY.menu.clearFlag));
    expect(host.flagFromMenu).toHaveBeenLastCalledWith(photo, null);
    await open(); await user.click(await item(COPY.menu.rating)); fireEvent.click(await item(COPY.menu.stars(4)));
    expect(host.rateFromMenu).toHaveBeenLastCalledWith(photo, 4);
    await open(); await user.click(await item(COPY.renameMenuOne));
    expect(host.renameFromMenu).toHaveBeenCalledWith(photo);
    await open(); await user.click(await item(COPY.menu.remove));
    expect(host.removeFromMenu).toHaveBeenCalledWith(photo, target);
  });

  it('says Photos when the photo belongs to a multi-photo selection', async () => {
    const user = userEvent.setup();
    const { host, tile } = renderTile({ targets: 3 });
    await user.pointer({ target: tile, keys: '[MouseRight]' });
    expect(await item(COPY.renameMenu)).toBeTruthy();
    expect(await item(COPY.menu.remove)).toBeTruthy();
    expect(host.menuTargets).toHaveBeenCalledWith(photo);
  });

  it('opens no menu while the project is working', async () => {
    const user = userEvent.setup();
    const { host, tile } = renderTile({ working: true });
    await user.pointer({ target: tile, keys: '[MouseRight]' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(host.menuTargets).not.toHaveBeenCalled();
  });
});

describe('projectMenuMarkRoute', () => {
  it('marks the whole selection when the photo is in it', () => {
    expect(projectMenuMarkRoute(true, 'pick')).toBe('selection');
    expect(projectMenuMarkRoute(true, null)).toBe('selection');
    expect(projectMenuMarkRoute(true, 3)).toBe('selection');
  });
  it('marks only the photo otherwise, through the batch path for a clear', () => {
    expect(projectMenuMarkRoute(false, 'reject')).toBe('photo');
    expect(projectMenuMarkRoute(false, 5)).toBe('photo');
    expect(projectMenuMarkRoute(false, null)).toBe('photo-batch');
  });
});
