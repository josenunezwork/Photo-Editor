// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useLibraryStore } from '@/state/libraryStore';
import { installProjectDetailHarness, project, renderDetail, versionedDocument } from './ProjectDetail.interactions.harness';
import { PROJECT_PHOTO_QUERY_COPY as COPY } from './projectPhotoQueryCopy';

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

const tiles = () => [...document.querySelectorAll('[data-project-doc-tile]')].map(tile => tile.getAttribute('data-project-doc-tile'));

it('searches by words in any order, goes to the first match with Enter, and offers what a filter hides', async () => {
  const photos = [['a', 'chair red'], ['b', 'chair blue'], ['c', 'table']].map(([id, title]) => ({ ...versionedDocument(), id: id!, title: title! }));
  const shown = project('project-1', photos);
  useLibraryStore.setState({ projects: [shown] });
  renderDetail(shown);
  const field = await screen.findByRole<HTMLInputElement>('textbox', { name: COPY.titleLabel });
  fireEvent.change(field, { target: { value: 'red chair' } });
  await waitFor(() => expect(tiles()).toEqual(['a']));
  expect(document.querySelector('[data-project-photo-count]')?.textContent).toBe('1 of 3 shown');
  field.focus();
  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(() => expect(document.activeElement?.getAttribute('data-project-photo-target')).toBe('a'));

  fireEvent.click(screen.getByRole('button', { name: COPY.filters }));
  fireEvent.click(screen.getByRole('button', { name: `${COPY.picks} 0` }));
  // A second filter, so no single one is to blame and the name search is what brings the photo back.
  fireEvent.click(screen.getByRole('button', { name: `${COPY.fourStars} 0` }));
  expect(tiles()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: COPY.showHiddenMatches(1) }));
  await waitFor(() => expect(tiles()).toEqual(['a']));
  expect(field.value).toBe('red chair');
  expect(document.activeElement).toBe(field);
});
