import { describe, expect, it } from 'vitest';

import {
  filterRecentFiles,
  recentFileKindLabel,
  recentFilePickAgainMeta,
  recentFilesClearSummary,
  recentFilesEmptyState,
  recentFilesOverviewMeta,
  type RecentFileEntry,
} from './recent';

const mixedEntries: RecentFileEntry[] = [
  { name: 'portrait.gimpshop', kind: 'project', timestamp: 30 },
  { name: 'portrait.png', kind: 'image', timestamp: 20 },
  { name: 'final.webp', kind: 'export', timestamp: 10 },
  { name: 'reference.jpg', kind: 'image', timestamp: 5 },
];

describe('recentFilesClearSummary', () => {
  it('returns null when there is nothing to clear', () => {
    expect(recentFilesClearSummary([])).toBeNull();
  });

  it('describes a single recent image without plural noise', () => {
    const entries: RecentFileEntry[] = [
      { name: 'portrait.png', kind: 'image', timestamp: 10 },
    ];

    expect(recentFilesClearSummary(entries)).toEqual({
      body: 'Clear 1 recent item (1 image)? This only removes the Open Recent list; it does not delete files from disk or change the current document.',
      confirmLabel: 'Clear Recent',
      exportCount: 0,
      imageCount: 1,
      projectCount: 0,
      title: 'Clear Recent Files',
      totalCount: 1,
    });
  });

  it('summarizes mixed recent item kinds', () => {
    expect(recentFilesClearSummary(mixedEntries)).toEqual({
      body: 'Clear 4 recent items (2 images, 1 project, and 1 export)? This only removes the Open Recent list; it does not delete files from disk or change the current document.',
      confirmLabel: 'Clear Recent',
      exportCount: 1,
      imageCount: 2,
      projectCount: 1,
      title: 'Clear Recent Files',
      totalCount: 4,
    });
  });
});

describe('filterRecentFiles', () => {
  it('returns a defensive copy for blank searches', () => {
    const filtered = filterRecentFiles(mixedEntries, '  ');

    expect(filtered).toEqual(mixedEntries);
    expect(filtered).not.toBe(mixedEntries);
  });

  it('filters recent files by name or kind', () => {
    expect(filterRecentFiles(mixedEntries, 'portrait').map((entry) => entry.name)).toEqual([
      'portrait.gimpshop',
      'portrait.png',
    ]);
    expect(filterRecentFiles(mixedEntries, 'PROJECT').map((entry) => entry.name)).toEqual(['portrait.gimpshop']);
    expect(filterRecentFiles(mixedEntries, 'export').map((entry) => entry.name)).toEqual(['final.webp']);
  });
});

describe('recent file row metadata', () => {
  it('labels remembered file kinds for compact rows', () => {
    expect(recentFileKindLabel('image')).toBe('Image');
    expect(recentFileKindLabel('project')).toBe('Project');
    expect(recentFileKindLabel('export')).toBe('Export');
  });

  it('builds honest pick-again copy for passive browser recent entries', () => {
    expect(recentFilePickAgainMeta({ name: 'portrait.gimpshop', kind: 'project', timestamp: 30 })).toEqual({
      ariaLabel: 'Pick project portrait.gimpshop again',
      label: 'Pick',
      tooltip: 'Open the file picker to select portrait.gimpshop again',
    });
    expect(recentFilePickAgainMeta({ name: 'reference.jpg', kind: 'image', timestamp: 5 })).toMatchObject({
      ariaLabel: 'Pick image reference.jpg again',
    });
  });
});

describe('recentFilesOverviewMeta', () => {
  it('returns null for an empty recent list', () => {
    expect(recentFilesOverviewMeta([])).toBeNull();
  });

  it('summarizes total count, kind mix, and newest item', () => {
    expect(recentFilesOverviewMeta(mixedEntries)).toEqual({
      ariaLabel: '4 recent items remembered (2 images, 1 project, and 1 export). Newest: portrait.gimpshop.',
      countLabel: '4 recent items',
      kindBreakdown: '2 images, 1 project, and 1 export',
      newestLabel: 'Newest: portrait.gimpshop',
      tooltip: '4 recent items remembered (2 images, 1 project, and 1 export). Newest: portrait.gimpshop.',
    });
  });

  it('handles singular kind labels without noisy pluralization', () => {
    expect(recentFilesOverviewMeta([{ name: 'reference.jpg', kind: 'image', timestamp: 5 }])).toEqual({
      ariaLabel: '1 recent item remembered (1 image). Newest: reference.jpg.',
      countLabel: '1 recent item',
      kindBreakdown: '1 image',
      newestLabel: 'Newest: reference.jpg',
      tooltip: '1 recent item remembered (1 image). Newest: reference.jpg.',
    });
  });
});

describe('recentFilesEmptyState', () => {
  it('offers opening a file when there are no recent entries', () => {
    expect(recentFilesEmptyState({ hasEntries: false, query: '' })).toEqual({
      actionLabel: 'Open file',
      body: 'Open an image or project and it will appear here for quicker re-picking.',
      kind: 'open-file',
      title: 'No recent files yet',
    });
  });

  it('offers search recovery when filtering hides every recent entry', () => {
    expect(recentFilesEmptyState({ hasEntries: true, query: 'posterize' })).toEqual({
      actionLabel: 'Clear search',
      body: 'No recent files match "posterize". Clear search to return to the full recent-file list.',
      kind: 'clear-search',
      title: 'No matching recent files',
    });
  });

  it('trims the recent-file search query in recovery copy', () => {
    expect(recentFilesEmptyState({ hasEntries: true, query: '  vacation refs  ' })?.body).toBe(
      'No recent files match "vacation refs". Clear search to return to the full recent-file list.',
    );
  });

  it('does not show an empty state for an ordinary populated list', () => {
    expect(recentFilesEmptyState({ hasEntries: true, query: '   ' })).toBeNull();
  });
});
