// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import { LIFECYCLE_SEGMENT_CLASS, ProjectLifecycleList, ProjectLifecycleNavigation, ProjectLifecycleNotice } from './ProjectLifecycleArea';
import { PROJECT_COLOR_HEX } from './projectColor';
import { PROJECT_LIFECYCLE_COPY as COPY } from './projectLifecycleCopy';

afterEach(cleanup);

const photo = (index: number, thumbnail: string | null): LibraryDocumentRef => ({
  id: `doc-${index.toString()}`, title: `Photo ${index.toString()}`, width: 10, height: 10, layerCount: 1,
  thumbnail, source: { kind: 'snapshot', tileDocumentId: `tile-${index.toString()}` }, addedAt: index,
});
// The row shape main writes today: an archived project whose refs carry inline thumbnails (or none).
const archived = (id: string, documents: LibraryDocumentRef[]): LibraryProject =>
  ({ id, name: `Project ${id}`, documents, createdAt: 1, updatedAt: 1, archivedAt: 2 }) as LibraryProject;

it('marks the selected scope with the selected-surface fill, not the control fill it barely differed from', () => {
  render(<ProjectLifecycleNavigation view="archived" onChange={vi.fn()} />);
  const selected = screen.getByRole('button', { name: COPY.archived });
  expect(selected.getAttribute('aria-current')).toBe('page');
  expect(selected.className).toBe(LIFECYCLE_SEGMENT_CLASS);
  expect(LIFECYCLE_SEGMENT_CLASS).toContain('aria-[current=page]:bg-elevated');
  expect(LIFECYCLE_SEGMENT_CLASS).toContain('aria-[current=page]:shadow-[0_1px_2px_rgba(0,0,0,0.2),0_0_0_0.5px_rgba(0,0,0,0.1)]');
  expect(LIFECYCLE_SEGMENT_CLASS).toContain('hover:text-primary');
  expect(LIFECYCLE_SEGMENT_CLASS).not.toMatch(/hover:bg-/);
  expect(LIFECYCLE_SEGMENT_CLASS).not.toContain('--control-fill');
  for (const name of [COPY.active, COPY.deleted]) expect(screen.getByRole('button', { name }).getAttribute('aria-current')).toBeNull();
});

it('explains that deleted projects stay until deleted permanently, without implying a 30-day auto-purge', () => {
  const deletedProject = { id: 'del-1', name: 'Old campaign', documents: [], createdAt: 1, updatedAt: 1, deletedAt: 2 } as LibraryProject;
  useLibraryStore.setState({ projects: [deletedProject] });
  const populated = render(<ProjectLifecycleList view="deleted" />);
  expect(populated.container.textContent).toContain('Deleted projects stay here until you delete them permanently.');
  expect(populated.container.textContent).not.toContain('30 days');
  populated.unmount();

  useLibraryStore.setState({ projects: [] });
  const empty = render(<ProjectLifecycleList view="deleted" />);
  expect(empty.container.textContent).toContain('Deleted projects stay here until you delete them permanently.');
  expect(empty.container.textContent).not.toContain('30 days');
});

it('shows the newest stored thumbnail on an archived row, and the folder glyph when no photo has one', () => {
  useLibraryStore.setState({ projects: [
    archived('with', [photo(1, 'data:image/webp;base64,AA=='), photo(2, 'data:image/webp;base64,AQ=='), photo(3, null)]),
    archived('without', [photo(4, null)]),
  ] });
  const { container } = render(<ProjectLifecycleList view="archived" />);
  const thumbnail = container.querySelector('[data-project-row-thumbnail="with"]');
  expect(thumbnail?.getAttribute('aria-hidden')).toBe('true');
  expect(thumbnail?.querySelector('img')?.getAttribute('src')).toBe('data:image/webp;base64,AQ==');
  expect(container.querySelector('[data-project-row-thumbnail="without"]')).toBeNull();
  expect(container.querySelector('[data-project-row-thumbnail-empty="without"]')?.getAttribute('aria-hidden')).toBe('true');
  expect(container.querySelector('[data-project-row="without"]')?.textContent).toContain('Project without');
  // The thumbnail is not a control: Unarchive stays the row's first button.
  expect(container.querySelector('[data-project-row="with"] button')?.textContent).toBe(COPY.unarchive);
});

it('lists the most recently archived project first and says No photos for an empty one', () => {
  useLibraryStore.setState({ projects: [
    { ...archived('old', []), archivedAt: 10 }, { ...archived('new', []), archivedAt: 30 }, { ...archived('mid', []), archivedAt: 20 },
  ] });
  const { container } = render(<ProjectLifecycleList view="archived" />);
  expect([...container.querySelectorAll('[data-project-row]')].map(row => row.getAttribute('data-project-row'))).toEqual(['new', 'mid', 'old']);
  expect(container.querySelector('[data-project-row-meta="new"]')?.textContent).toMatch(/^No photos · Archived /);
});

it('keeps the scoped Cmd+Z on the archive Undo bar with thumbnailed rows on screen', async () => {
  const archive = vi.fn(async () => {});
  useEditorStore.setState({ hubOpen: true });
  const row = archived('a', [photo(1, 'data:image/webp;base64,AA==')]);
  useLibraryStore.setState({ projects: [row], hubProjectId: null, lastArchivedProjectId: 'a', lastDeletedProjectId: null, archiveProject: archive });
  render(<><ProjectLifecycleNotice /><ProjectLifecycleList view="archived" /></>);
  fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
  await waitFor(() => expect(archive).toHaveBeenCalledWith('a', false));
});

it('shows archived and deleted dates plus the project color dot when set', () => {
  const now = Date.now();
  const threeHoursAgo = now - 3 * 60 * 60 * 1000;
  const twoDaysAgo = now - 2 * 24 * 60 * 60 * 1000;
  useLibraryStore.setState({
    projects: [
      { id: 'arch-colored', name: 'Spring Shoot', documents: [photo(1, null), photo(2, null)], createdAt: 1, updatedAt: 1, archivedAt: threeHoursAgo, colorTag: 'blue' } as LibraryProject,
      { id: 'arch-plain', name: 'Plain Archive', documents: [], createdAt: 1, updatedAt: 1, archivedAt: threeHoursAgo } as LibraryProject,
      { id: 'del-colored', name: 'Winter Draft', documents: [photo(1, null)], createdAt: 1, updatedAt: 1, deletedAt: twoDaysAgo, colorTag: 'red' } as LibraryProject,
    ],
  });

  const archivedView = render(<ProjectLifecycleList view="archived" />);
  const archMeta = archivedView.container.querySelector('[data-project-row-meta="arch-colored"]');
  expect(archMeta?.textContent).toBe(COPY.archivedMeta(2, formatRecentRelativeTime(threeHoursAgo)));
  const archDot = archivedView.container.querySelector('[data-project-row="arch-colored"] [data-project-row-color="blue"]') as HTMLElement | null;
  expect(archDot).not.toBeNull();
  expect(archDot?.getAttribute('role')).toBe('img');
  expect(archDot?.getAttribute('aria-label')).toBe('Color label blue');
  expect(archDot?.style.backgroundColor).toBeTruthy();
  expect(PROJECT_COLOR_HEX.blue).toBeTruthy();
  expect(archivedView.container.querySelector('[data-project-row="arch-plain"] [data-project-row-color]')).toBeNull();
  archivedView.unmount();

  const deletedView = render(<ProjectLifecycleList view="deleted" />);
  const delMeta = deletedView.container.querySelector('[data-project-row-meta="del-colored"]');
  expect(delMeta?.textContent).toBe(COPY.deletedMeta(1, formatRecentRelativeTime(twoDaysAgo)));
  const delDot = deletedView.container.querySelector('[data-project-row="del-colored"] [data-project-row-color="red"]');
  expect(delDot?.getAttribute('aria-label')).toBe('Color label red');
});

it('shows what an archived or deleted project stores on this device, and no figure when a photo has no recorded size', () => {
  const sized = (index: number): LibraryDocumentRef => ({ ...photo(index, null), storageBytes: 5 * 1024 * 1024 });
  useLibraryStore.setState({ projects: [archived('sized', [sized(1), sized(2)]), archived('unknown', [sized(3), photo(4, null)])] });
  const { container } = render(<ProjectLifecycleList view="archived" />);
  expect(container.querySelector('[data-project-row-meta="sized"]')?.textContent).toMatch(/^2 photos · 10(\.0)? MB · Archived /);
  expect(container.querySelector('[data-project-row-meta="unknown"]')?.textContent).toMatch(/^2 photos · Archived /);
});
