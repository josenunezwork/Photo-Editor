// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useLibraryStore } from '@/state/libraryStore';
import { describe, expect, it, vi } from 'vitest';
import { installProjectDetailHarness, project, renderDetail, versionedDocument } from './ProjectDetail.interactions.harness';
import { writeProjectGridView } from './projectGridViewState';
import { EMPTY_PROJECT_PHOTO_QUERY } from './projectPhotoQueryModel';
import { projectPhotoQueryEmptyMessage } from './projectPhotoActiveFilters';
import { PROJECT_PHOTO_QUERY_COPY } from './projectPhotoQueryCopy';
import { PROJECT_CARD_COPY } from './projectCardCopy';
import { PROJECT_FOOTER_COPY } from './projectDetailCopy';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { PROJECT_METHODS_COPY } from './project-methods-lazy/projectMethodsCopy';

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null),
  estimateBrowserStorage: vi.fn(async () => null),
}));

vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  supportsFileSystemAccess: vi.fn(() => false),
  supportsDirectoryPicker: vi.fn(() => false),
  getHandleFromDataTransferItem: vi.fn(),
}));

vi.mock('@/lib/library/bulkIngest', () => ({
  isIngestableFileName: (name: string) => name.endsWith('.png'),
  ingestFilesToProject: vi.fn(async () => ({ added: 1, skipped: [], total: 1, stopped: false })),
  ingestSummaryToast: vi.fn(() => 'Added one file.'),
}));

installProjectDetailHarness();

describe('project page copy found in the desktop tour', () => {
  it('names an empty project plainly instead of counting zero documents', () => {
    expect(PROJECT_CARD_COPY.itemCount(0, false)).toBe('No photos yet');
    expect(PROJECT_CARD_COPY.cardMeta(0, false, 'just now')).toBe('No photos yet · Edited just now');
    expect(PROJECT_FOOTER_COPY.count(0, false)).toBe('No photos yet');
    expect(PROJECT_CARD_COPY.itemCount(2, true)).toBe('2 photos');
  });

  it('says what the search found nothing for, in the project’s own noun', () => {
    expect(projectPhotoQueryEmptyMessage({ ...EMPTY_PROJECT_PHOTO_QUERY, title: ' zzz ' }, true)).toBe('No photos match “zzz”.');
    expect(projectPhotoQueryEmptyMessage({ ...EMPTY_PROJECT_PHOTO_QUERY, flag: 'pick' }, true)).toBe('No photos match this filter: Picks.');
    expect(projectPhotoQueryEmptyMessage({ ...EMPTY_PROJECT_PHOTO_QUERY, title: 'zzz', flag: 'pick' }, false)).toBe('No documents match these filters together: “zzz”, Picks.');
  });

  it('closes Quick Look with Close, and ends the sample count as its own sentence', () => {
    expect(PROJECT_GRID_COPY.quickLookClose).toBe('Close');
    expect(`${PROJECT_METHODS_COPY.sampleCount(0)} ${PROJECT_METHODS_COPY.sampleMinimum}`)
      .toBe('0 samples chosen. Choose at least 3 different photos.');
  });
});

describe('a search that matches nothing', () => {
  it('shows the empty message without an empty export bar', async () => {
    const shown = project('project-1', [versionedDocument(), { ...versionedDocument(), id: 'ref-2', title: 'Second photo' }]);
    useLibraryStore.setState({ projects: [shown] });
    writeProjectGridView('project-1', { query: { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'zzz' } });
    renderDetail(shown);
    const empty = await screen.findByText(/match/, { selector: '[data-doc-filter-empty] p' });
    expect(empty.textContent).toMatch(/match “zzz”\.$/);
    // A calm centred block, the shape the page's other empty states have, not a line in a well.
    expect(empty.parentElement?.className).toContain('items-center');
    expect(empty.parentElement?.className).not.toContain('bg-input');
    expect(document.querySelector('[data-doc-batch-bar]')).toBeNull();
    expect(screen.getAllByRole('button', { name: PROJECT_PHOTO_QUERY_COPY.clear })).toHaveLength(1);
    expect(document.querySelector('[data-doc-filter-empty] button')?.textContent).toBe(PROJECT_PHOTO_QUERY_COPY.clear);
  });

  it('names the filter that hides the photos and clears only that one', async () => {
    const shown = project('project-1', [{ ...versionedDocument(), title: 'Port', flag: 'reject' as const }, { ...versionedDocument(), id: 'ref-2', title: 'Port two' }]);
    useLibraryStore.setState({ projects: [shown] });
    writeProjectGridView('project-1', { query: { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'Port', flag: 'pick' } });
    renderDetail(shown);
    await waitFor(() => expect(document.querySelector('[data-project-photo-hiding]')?.textContent).toMatch(/^The Picks filter hides 2 (?:photo|document)s\.$/));
    fireEvent.click(document.querySelector('[data-project-photo-clear-hiding]')!);
    await waitFor(() => expect(document.querySelector('[data-doc-filter-empty]')).toBeNull());
    expect(document.querySelector<HTMLInputElement>('[data-project-photo-title]')!.value).toBe('Port');
    expect(document.querySelector('[data-project-photo-active-filters]')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-project-photo-title]'));
  });

  it('keeps the export bar while the filter still shows photos', async () => {
    const shown = project('project-1', [versionedDocument(), { ...versionedDocument(), id: 'ref-2', title: 'Second photo' }]);
    useLibraryStore.setState({ projects: [shown] });
    writeProjectGridView('project-1', { query: { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'Port' } });
    renderDetail(shown);
    await screen.findAllByRole('button', { name: PROJECT_PHOTO_QUERY_COPY.clear });
    const bar = document.querySelector<HTMLElement>('[data-doc-batch-bar]')!;
    expect(bar).not.toBeNull();
    // Export alone is a button on the page, not a filled bar with one button at its end.
    expect(bar.querySelectorAll('button')).toHaveLength(1);
    expect(bar.dataset.docBatchBar).toBe('lone');
    expect(bar.className).not.toContain('bg-input');
  });
});
