// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECTS_SECTION_COPY } from './projectsSectionCopy';
import { RecentsSection } from './RecentsSection';
import { RECENTS_SECTION_COPY as COPY } from './recentsSectionCopy';

const desktopHost = Object.freeze({
  ...webPlatformHost,
  memory: Object.freeze({ limits: () => Promise.resolve({ totalBytes: 1, jsHeapBytes: 1 }) }),
}) as unknown as PlatformHost;

afterEach(() => {
  cleanup();
  installPlatformHost(webPlatformHost);
  useLibraryStore.setState({ projects: [] });
});

it('shows the action for each recent file before the user hovers or opens it', () => {
  const source = { id: 'source', name: 'Shop.jpg', kind: 'image', timestamp: 1 } as const;
  const download = { id: 'download', name: 'Shop.gimpshop', kind: 'project', timestamp: 2 } as const;
  const onOpenRecent = vi.fn();
  const { container } = render(<TooltipProvider><RecentsSection recentPreview={[download, source]}
    recentAssets={{ source: { id: 'source', handle: { name: source.name } as FileSystemFileHandle, updatedAt: 1 } }}
    onOpenRecent={onOpenRecent} onOpenFilePicker={vi.fn()} /></TooltipProvider>);

  const choose = screen.getByRole('button', { name: 'Choose Shop.gimpshop again' });
  const chooseCard = container.querySelector<HTMLButtonElement>('[data-recent-card="download"]')!;
  const reopen = screen.getByRole('button', { name: COPY.reopenLabel(source.name) });
  // One button per card: the card itself is the pick-again control and its meta line says so.
  expect(choose).toBe(chooseCard);
  expect(container.querySelectorAll('[data-recents-grid="true"] button')).toHaveLength(2);
  expect(chooseCard.querySelector('[data-recent-card-note]')?.textContent).toBe(COPY.pickAgainNote);
  expect(reopen.textContent).not.toContain('Choose again');
  expect(screen.queryByText('Choose File Again…')).toBeNull();
  expect(screen.queryByText(/Cards marked/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Pick / })).toBeNull();
  expect(screen.queryByText(/Pick |picked again/)).toBeNull();
  fireEvent.click(choose);
  fireEvent.click(reopen);
  expect(onOpenRecent.mock.calls).toEqual([[download], [source]]);
});

it('matches the Projects card grid, neutral thumbnail mat, radius, and sentence-case metadata line', () => {
  const sixHoursAgo = Date.now() - 6 * 60 * 60 * 1000;
  const entry = { id: 'photo', name: 'Portrait.jpg', kind: 'image', timestamp: sixHoursAgo } as const;
  const { container } = render(
    <TooltipProvider>
      <RecentsSection
        onOpenFilePicker={vi.fn()}
        onOpenRecent={vi.fn()}
        recentAssets={{ photo: { id: 'photo', thumbnail: 'data:image/png;base64,AAAA', updatedAt: sixHoursAgo } }}
        recentPreview={[entry]}
      />
    </TooltipProvider>,
  );

  const grid = container.querySelector<HTMLElement>('[data-recents-grid="true"]')!;
  expect(grid.className).toContain('gap-x-6');
  expect(grid.className).toContain('gap-y-8');
  expect(grid.style.gridTemplateColumns).toBe('repeat(auto-fill, minmax(224px, 1fr))');

  const card = container.querySelector<HTMLButtonElement>('[data-recent-card="photo"]')!;
  expect(card.className).not.toContain('bg-panel');

  const frame = container.querySelector<HTMLElement>('[data-recent-card-cover-frame]')!;
  expect(frame.className).toContain('aspect-[4/3]');
  expect(frame.className).toContain('rounded-floating');
  expect(frame.className).toContain('bg-inset');
  expect(frame.className).not.toContain('bg-panel');
  expect(frame.className).toContain('items-center');
  expect(frame.className).toContain('justify-center');

  const image = frame.querySelector('img')!;
  expect(image.className).toContain('object-contain');

  const meta = container.querySelector<HTMLElement>('[data-recent-card-meta="photo"]')!;
  expect(meta.textContent).toBe('6 hr ago');
  expect(meta.className).not.toContain('uppercase');
  // What a click asks for has its own line, so a narrow card never cuts it off or leaves a trailing dot.
  expect(meta.nextElementSibling?.textContent).toBe(COPY.pickAgainNote);
});

it('says open rather than pick in the unavailable-folder tooltip copy', () => {
  expect(PROJECTS_SECTION_COPY.importFolderUnavailable).toBe(
    'This browser can’t open a folder. Create a project and choose Add Photos to import files.',
  );
  expect(PROJECTS_SECTION_COPY.importFolderUnavailable).not.toMatch(/\bpick\b/i);
});

it('uses the shared empty state with one primary that opens the photo picker', () => {
  const onOpenFilePicker = vi.fn();
  const { container } = render(<TooltipProvider><RecentsSection recentPreview={[]} recentAssets={{}}
    onOpenRecent={vi.fn()} onOpenFilePicker={onOpenFilePicker} /></TooltipProvider>);
  expect(screen.getByRole('heading', { name: COPY.emptyTitle })).toBeTruthy();
  expect(container.querySelector('[data-recents-empty] :not(button).border')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.startAction }));
  expect(onOpenFilePicker).toHaveBeenCalledTimes(1);
});

it('leads back to Projects from an empty Recents only when there are projects', () => {
  const onOpenProjects = vi.fn();
  const view = () => <TooltipProvider><RecentsSection recentPreview={[]} recentAssets={{}} onOpenRecent={vi.fn()} onOpenFilePicker={vi.fn()} onOpenProjects={onOpenProjects} /></TooltipProvider>;
  const before = useLibraryStore.getState().projects;
  useLibraryStore.setState({ projects: [] });
  const { rerender } = render(view());
  expect(screen.queryByRole('button', { name: COPY.projectsAction })).toBeNull();
  act(() => useLibraryStore.setState({ projects: [{ id: 'p', name: 'Shoes', createdAt: 1, updatedAt: 1, documents: [] }] }));
  rerender(view());
  fireEvent.click(screen.getByRole('button', { name: COPY.projectsAction }));
  expect(onOpenProjects).toHaveBeenCalledOnce();
  act(() => useLibraryStore.setState({ projects: before }));
});

it('drops the file-picker hint and labels saved project files Open on desktop', () => {
  installPlatformHost(desktopHost);
  const source = { id: 'source', name: 'Shop.jpg', kind: 'image', timestamp: 1 } as const;
  const savedProject = { id: 'saved', name: 'Shop.gimpshop', kind: 'project', timestamp: 2 } as const;
  const onOpenRecent = vi.fn();
  render(<TooltipProvider><RecentsSection recentPreview={[savedProject, source]}
    recentAssets={{ source: { id: 'source', handle: { name: source.name } as FileSystemFileHandle, updatedAt: 1 } }}
    onOpenRecent={onOpenRecent} onOpenFilePicker={vi.fn()} /></TooltipProvider>);

  const open = screen.getByRole('button', { name: 'Open Shop.gimpshop' });
  const reopen = screen.getByRole('button', { name: COPY.reopenLabel(source.name) });
  expect(screen.queryByText(/file picker/i)).toBeNull();
  expect(screen.queryByText(/Choose File Again|Choose file again|Pick file again/i)).toBeNull();
  fireEvent.click(open);
  fireEvent.click(reopen);
  expect(onOpenRecent.mock.calls).toEqual([[savedProject], [source]]);
});

it('navigates recent cards as one Tab stop with Arrow keys, Home, and End', async () => {
  const entries = Array.from({ length: 6 }, (_, index) => ({
    id: `recent-${index}`,
    name: `Photo-${index}.jpg`,
    kind: 'image' as const,
    timestamp: 100 - index,
  }));
  const { container } = render(
    <TooltipProvider>
      <RecentsSection
        onOpenFilePicker={vi.fn()}
        onOpenRecent={vi.fn()}
        recentAssets={{}}
        recentPreview={entries}
      />
    </TooltipProvider>,
  );

  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-recents-grid="true"] button[data-recent-card]'));
  expect(buttons).toHaveLength(6);
  expect(container.querySelectorAll('[data-recents-grid="true"] button')).toHaveLength(6);
  expect(buttons.map((button) => button.tabIndex)).toEqual([0, -1, -1, -1, -1, -1]);

  const user = userEvent.setup();
  buttons[0]!.focus();

  await user.keyboard('{ArrowRight}');
  expect(document.activeElement).toBe(buttons[1]);
  expect(buttons.map((button) => button.tabIndex)).toEqual([-1, 0, -1, -1, -1, -1]);

  // Default desktop grid is 4 columns: index 1 + 4 -> index 5.
  await user.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(buttons[5]);

  await user.keyboard('{ArrowUp}');
  expect(document.activeElement).toBe(buttons[1]);

  await user.keyboard('{End}');
  expect(document.activeElement).toBe(buttons[5]);

  await user.keyboard('{Home}');
  expect(document.activeElement).toBe(buttons[0]);
});

it('names the kind only of a file that is not a photo', () => {
  const at = Date.now() - 6 * 60 * 60 * 1000;
  const entries = [{ id: 'p', name: 'Shop.gimpshop', kind: 'project', timestamp: at }, { id: 'e', name: 'Shop.png', kind: 'export', timestamp: at }] as const;
  const { container } = render(<TooltipProvider><RecentsSection onOpenFilePicker={vi.fn()} onOpenRecent={vi.fn()} recentAssets={{}} recentPreview={[...entries]} /></TooltipProvider>);
  expect([...container.querySelectorAll('[data-recent-card-meta]')].map(node => node.textContent)).toEqual(['Project · 6 hr ago', 'Export · 6 hr ago']);
});

it('says which project a card reopens from, and stays silent when the card has its own file', () => {
  const handle = { name: 'Shop.jpg' } as FileSystemFileHandle;
  useLibraryStore.setState({ projects: [{ id: 'p', name: 'Shelf', createdAt: 1, updatedAt: 1, documents: [{
    id: 'd', title: 'Shop', width: 1, height: 1, layerCount: 1, thumbnail: 'data:image/png;base64,LIB', addedAt: 1, source: { kind: 'handle', handle },
  }] }] });
  const entry = { id: 'image:Shop.jpg', name: 'Shop.jpg', kind: 'image', timestamp: 1 } as const;
  const view = (recentAssets: Parameters<typeof RecentsSection>[0]['recentAssets']) => (
    <TooltipProvider><RecentsSection onOpenFilePicker={vi.fn()} onOpenRecent={vi.fn()} recentAssets={recentAssets} recentPreview={[entry]} /></TooltipProvider>
  );
  const { container, rerender } = render(view({}));
  expect(container.querySelector('[data-recent-card-note]')?.textContent).toBe('From Shelf');
  expect(container.querySelector('[data-recent-card-cover-frame] img')?.getAttribute('src')).toBe('data:image/png;base64,LIB');

  rerender(view({ [entry.id]: { id: entry.id, handle, updatedAt: 1 } }));
  expect(container.querySelector('[data-recent-card-note]')).toBeNull();
  expect(container.querySelector('[data-recent-card-cover-frame] img')).toBeNull();
});

it('answers a hover with the whole file name and the exact time, not the action again', async () => {
  const entry = { id: 'photo', name: 'a-very-long-photo-name.jpg', kind: 'image', timestamp: Date.UTC(2026, 5, 4, 12) } as const;
  const { container } = render(<TooltipProvider><RecentsSection onOpenFilePicker={vi.fn()} onOpenRecent={vi.fn()}
    recentAssets={{}} recentPreview={[entry]} /></TooltipProvider>);
  const card = container.querySelector<HTMLButtonElement>('[data-recent-card="photo"]')!;
  expect(card.querySelector('[title]')).toBeNull();
  fireEvent.focus(card);
  const tooltip = await screen.findByRole('tooltip');
  expect(tooltip.textContent).toContain(entry.name);
  expect(tooltip.textContent).toContain('2026');
  expect(tooltip.textContent).not.toMatch(/Choose|Reopen/);
});

it('lists the files, and tells a screen reader when each was opened and what a click asks for', () => {
  const entry = { id: 'photo', name: 'Portrait.jpg', kind: 'image', timestamp: Date.now() - 6 * 60 * 60 * 1000 } as const;
  render(<TooltipProvider><RecentsSection onOpenFilePicker={vi.fn()} onOpenRecent={vi.fn()} recentAssets={{}} recentPreview={[entry]} /></TooltipProvider>);
  const list = screen.getByRole('list', { name: COPY.activityHeading });
  const card = within(within(list).getByRole('listitem')).getByRole('button', { name: COPY.pickAgainLabel(entry.name) });
  // The card's name replaces the words drawn inside it, so they have to come back as its description.
  const words = card.getAttribute('aria-describedby')!.split(' ').map(id => document.getElementById(id)?.textContent);
  expect(words).toEqual(['6 hr ago', COPY.pickAgainNote]);
});
