// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { useLibraryStore } from '@/state/libraryStore';
import { describe, expect, it, vi } from 'vitest';
import { installProjectDetailHarness, project, renderDetail, versionedDocument } from './ProjectDetail.interactions.harness';
import { writeProjectGridView } from './projectGridViewState';
import { EMPTY_PROJECT_PHOTO_QUERY } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY } from './projectPhotoQueryCopy';
import { PROJECT_CARD_COPY } from './projectCardCopy';
import { PROJECT_FOOTER_COPY } from './projectDetailCopy';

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
});

describe('a search that matches nothing', () => {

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
