// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { recordProjectExportReceipt, type ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryProject } from '@/lib/library/types';
import { installPlatformHost, webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { openProjectHub } from '@/lib/shell/projectHub';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';

import { PROJECT_EXPORT_ACTIVITY_COPY as EXPORT_COPY } from './projectExportActivityCopy';
import { RecentsSection } from './RecentsSection';
import { RECENTS_SECTION_COPY } from './recentsSectionCopy';

vi.mock('@/lib/shell/projectHub', () => ({ openProjectHub: vi.fn() }));

const project = (id: string, name: string, createdAt: number): LibraryProject => ({ id, name, createdAt, updatedAt: createdAt, documents: [] });
const receipt = (overrides: Partial<ProjectExportReceipt>): ProjectExportReceipt => ({
  id: 'r-1', projectId: 'p-live', projectCreatedAt: 1, at: Date.now() - 60_000, delivery: 'zip',
  total: 3, requested: 3, failed: 0, unrequested: 0, outcome: 'completed', ...overrides,
});

function renderRecents(recentPreview: Parameters<typeof RecentsSection>[0]['recentPreview'] = []) {
  const onOpenRecent = vi.fn();
  const onOpenFilePicker = vi.fn();
  render(<TooltipProvider><RecentsSection onOpenFilePicker={onOpenFilePicker} onOpenRecent={onOpenRecent}
    recentAssets={{}} recentPreview={recentPreview} /></TooltipProvider>);
  return { onOpenRecent, onOpenFilePicker };
}

const desktopHost = Object.freeze({
  ...webPlatformHost,
  memory: Object.freeze({ limits: () => Promise.resolve({ totalBytes: 1, jsHeapBytes: 1 }) }),
}) as unknown as PlatformHost;

beforeEach(() => {
  localStorage.clear();
  vi.mocked(openProjectHub).mockClear();
});
afterEach(() => {
  cleanup();
  installPlatformHost(webPlatformHost);
});

it('opens only a live project from its receipt and does nothing else', () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  useLibraryStore.setState({ projects: [project('p-live', 'Catalogue', 1), project('p-reused', 'New Shelf', 99)] });
  const projects = useLibraryStore.getState().projects;
  recordProjectExportReceipt(receipt({ id: 'r-live', at: Date.now() - 1_000 }));
  recordProjectExportReceipt(receipt({ id: 'r-missing', projectId: 'p-gone', at: Date.now() - 2_000 }));
  recordProjectExportReceipt(receipt({ id: 'r-reused', projectId: 'p-reused', projectCreatedAt: 5, at: Date.now() - 3_000 }));
  const { onOpenRecent, onOpenFilePicker } = renderRecents();

  const buttons = screen.getAllByRole('button', { name: /^Open .+ · / });
  expect(buttons).toHaveLength(1);
  expect(screen.getByRole('heading', { name: EXPORT_COPY.heading })).toBeTruthy();
  // The row shows a rounded time; the exact one is on hover.
  expect(screen.getAllByText('Just now').every(time => /\d/.test(time.title))).toBe(true);
  expect(screen.getAllByText(EXPORT_COPY.unavailableProject)).toHaveLength(2);
  expect(screen.queryByText('New Shelf')).toBeNull();
  fireEvent.click(buttons[0]!);
  expect(openProjectHub).toHaveBeenCalledExactlyOnceWith({ section: 'projects', projectId: 'p-live' });
  expect(onOpenRecent).not.toHaveBeenCalled();
  expect(onOpenFilePicker).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(useLibraryStore.getState().projects).toBe(projects);
  fetchSpy.mockRestore();
});

it('shows exports below the empty state and below existing file recents, and updates in the same tab', () => {
  useLibraryStore.setState({ projects: [project('p-live', 'Catalogue', 1)] });
  renderRecents();
  expect(screen.queryByText(EXPORT_COPY.heading)).toBeNull();
  act(() => { recordProjectExportReceipt(receipt({ total: 300, requested: 3, unrequested: 297 })); });
  const heading = screen.getByText(EXPORT_COPY.heading);
  const empty = document.querySelector('[data-recents-empty="true"]')!;
  expect(heading.compareDocumentPosition(empty) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  expect(screen.getByText('ZIP sent to Downloads · 3 of 300 photos')).toBeTruthy();
  expect(screen.getByText('297 photos not exported')).toBeTruthy();
  expect(screen.queryByText(/requested · 300 photos|Exported/)).toBeNull();
  cleanup();

  renderRecents([{ id: 'f', name: 'Shop.jpg', kind: 'image', timestamp: 1 }]);
  const exportsHeading = screen.getByText(EXPORT_COPY.heading);
  const filesHeading = screen.getByText(RECENTS_SECTION_COPY.activityHeading);
  expect(exportsHeading.compareDocumentPosition(filesHeading) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  const grid = document.querySelector('[data-recents-grid="true"]')!;
  expect(grid.compareDocumentPosition(exportsHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(exportsHeading.closest('section')!.className).toContain('mt-8');
  expect(screen.getByRole('button', { name: 'Choose Shop.jpg again' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Pick / })).toBeNull();
});

it('uses desktop export and recents wording on desktop without browser phrases', () => {
  installPlatformHost(desktopHost);
  useLibraryStore.setState({ projects: [project('p-live', 'Catalogue', 1)] });
  recordProjectExportReceipt(receipt({ id: 'r-zip', delivery: 'zip', total: 4, requested: 4, at: Date.now() - 1_000 }));
  recordProjectExportReceipt(receipt({ id: 'r-dl', delivery: 'downloads', total: 4, requested: 2, failed: 2, at: Date.now() - 2_000 }));

  renderRecents([{ id: 'p', name: 'Shop.gimpshop', kind: 'project', timestamp: 1 }]);

  expect(screen.getByText('Exports saved on this Mac')).toBeTruthy();
  expect(screen.getByText('Saved ZIP · 4 photos')).toBeTruthy();
  expect(screen.getByText('Saved to Downloads · 2 of 4 photos')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Open Catalogue · Saved ZIP · 4 photos' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Open Shop.gimpshop' })).toBeTruthy();
  expect(screen.queryByText(/requested|file picker|Choose .* again|Pick /i)).toBeNull();
});

it('treats a soft-deleted project receipt as unavailable with no navigation button', () => {
  const deleted: LibraryProject = { ...project('p-deleted', 'Old Catalogue', 1), deletedAt: 20 };
  useLibraryStore.setState({ projects: [deleted] });
  recordProjectExportReceipt(receipt({ id: 'r-deleted', projectId: 'p-deleted', projectCreatedAt: 1 }));

  renderRecents();

  const row = document.querySelector<HTMLElement>('[data-export-receipt="r-deleted"]')!;
  expect(row.textContent).toContain(EXPORT_COPY.unavailableProject);
  expect(row.textContent).not.toContain('Old Catalogue');
  expect(row.querySelector('button')).toBeNull();
  fireEvent.click(row);
  expect(openProjectHub).not.toHaveBeenCalled();
});

it('labels an archived project receipt as archived and keeps navigation working', () => {
  const archived: LibraryProject = { ...project('p-archived', 'Winter Archive', 1), archivedAt: 20 };
  useLibraryStore.setState({ projects: [archived] });
  recordProjectExportReceipt(receipt({ id: 'r-archived', projectId: 'p-archived', projectCreatedAt: 1 }));

  renderRecents();

  const row = document.querySelector<HTMLElement>('[data-export-receipt="r-archived"]')!;
  expect(row.textContent).toContain('Winter Archive');
  expect(row.textContent).toContain(`· ${EXPORT_COPY.archived}`);
  const button = screen.getByRole('button', { name: /Open Winter Archive · Archived · / });
  fireEvent.click(button);
  expect(openProjectHub).toHaveBeenCalledExactlyOnceWith({ section: 'projects', projectId: 'p-archived' });
});

it('caps export receipts at 6 initially and toggles all 12 on demand', () => {
  useLibraryStore.setState({ projects: [project('p-live', 'Catalogue', 1)] });
  const now = Date.now();
  for (let index = 0; index < 12; index += 1) {
    recordProjectExportReceipt(receipt({ id: `r-${index.toString()}`, at: now - (12 - index) * 1_000 }));
  }

  renderRecents();

  expect(document.querySelectorAll('[data-export-receipt]')).toHaveLength(6);
  const expand = screen.getByRole('button', { name: EXPORT_COPY.showAll(12) });
  expect(expand.getAttribute('aria-expanded')).toBe('false');

  fireEvent.click(expand);
  expect(document.querySelectorAll('[data-export-receipt]')).toHaveLength(12);
  const collapse = screen.getByRole('button', { name: EXPORT_COPY.showFewer });
  expect(collapse.getAttribute('aria-expanded')).toBe('true');

  fireEvent.click(collapse);
  expect(document.querySelectorAll('[data-export-receipt]')).toHaveLength(6);
  expect(screen.getByRole('button', { name: EXPORT_COPY.showAll(12) })).toBeTruthy();
});
