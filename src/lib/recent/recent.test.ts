import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearRecentFiles,
  filterRecentFiles,
  loadRecentFiles,
  recentEntryId,
  recentFileKindLabel,
  recentFilePickAgainMeta,
  recentFilesClearSummary,
  recentFilesEmptyState,
  recentFilesOverviewMeta,
  rememberRecentFile,
  type RecentFileEntry,
} from './recent';

const mixedEntries: RecentFileEntry[] = [
  { id: recentEntryId('portrait.gimpshop', 'project'), name: 'portrait.gimpshop', kind: 'project', timestamp: 30 },
  { id: recentEntryId('portrait.png', 'image'), name: 'portrait.png', kind: 'image', timestamp: 20 },
  { id: recentEntryId('final.webp', 'export'), name: 'final.webp', kind: 'export', timestamp: 10 },
  { id: recentEntryId('reference.jpg', 'image'), name: 'reference.jpg', kind: 'image', timestamp: 5 },
];

const RECENT_FILES_KEY = 'gimpshop.recentFiles.v1';

describe('recentEntryId', () => {
  it('derives a deterministic id from kind and name', () => {
    expect(recentEntryId('portrait.png', 'image')).toBe('image:portrait.png');
    expect(recentEntryId('portrait.png', 'project')).toBe('project:portrait.png');
    expect(recentEntryId('portrait.png', 'image')).toBe(recentEntryId('portrait.png', 'image'));
  });
});

describe('recent-file persistence', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  beforeEach(() => {
    // recent.ts reads `window.localStorage`; bridge it to the in-memory storage
    // the test setup reinstalls on `globalThis` before each test.
    (globalThis as { window?: unknown }).window = globalThis;
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it('migrates legacy v1 entries by assigning deterministic ids in place', () => {
    // Legacy payload persisted before ids existed: name/kind/timestamp only.
    globalThis.localStorage.setItem(
      RECENT_FILES_KEY,
      JSON.stringify([
        { name: 'portrait.gimpshop', kind: 'project', timestamp: 30 },
        { name: 'reference.jpg', kind: 'image', timestamp: 5 },
      ]),
    );

    expect(loadRecentFiles()).toEqual([
      { id: 'project:portrait.gimpshop', name: 'portrait.gimpshop', kind: 'project', timestamp: 30 },
      { id: 'image:reference.jpg', name: 'reference.jpg', kind: 'image', timestamp: 5 },
    ]);
  });

  it('collapses duplicate (name, kind) entries on load, keeping the newest-listed one', () => {
    globalThis.localStorage.setItem(
      RECENT_FILES_KEY,
      JSON.stringify([
        { name: 'a.png', kind: 'image', timestamp: 30 },
        { name: 'b.png', kind: 'image', timestamp: 20 },
        { name: 'a.png', kind: 'image', timestamp: 10 },
      ]),
    );

    expect(loadRecentFiles().map((entry) => entry.id)).toEqual(['image:a.png', 'image:b.png']);
  });

  it('keeps a stable id when the same file is re-remembered', () => {
    const first = rememberRecentFile({ name: 'portrait.png', kind: 'image' });
    const firstId = first[0].id;

    const second = rememberRecentFile({ name: 'portrait.png', kind: 'image' });

    // Dedupe on (name, kind) collapses to a single entry with the same id.
    expect(second).toHaveLength(1);
    expect(second[0].id).toBe(firstId);
    expect(second[0].id).toBe('image:portrait.png');
  });

  it('trims the oldest entries once the 12-item cap is exceeded', () => {
    for (let index = 0; index < 15; index += 1) {
      rememberRecentFile({ name: 'file-' + index.toString() + '.png', kind: 'image' });
    }

    const stored = loadRecentFiles();

    expect(stored).toHaveLength(12);
    // Newest first; the three oldest (file-0..file-2) were trimmed.
    expect(stored[0].name).toBe('file-14.png');
    expect(stored[stored.length - 1].name).toBe('file-3.png');
    expect(stored.some((entry) => entry.name === 'file-0.png')).toBe(false);
  });

  it('clears the persisted recent list', () => {
    rememberRecentFile({ name: 'portrait.png', kind: 'image' });
    expect(loadRecentFiles()).toHaveLength(1);

    expect(clearRecentFiles()).toBe(true);
    expect(loadRecentFiles()).toEqual([]);
  });

  it('reports failure and retains the persisted MRU when localStorage rejects removal', () => {
    rememberRecentFile({ name: 'still-recent.png', kind: 'image' });
    const removeItem = vi.spyOn(globalThis.localStorage, 'removeItem').mockImplementation(() => {
      throw new Error('Storage access denied');
    });

    try {
      expect(clearRecentFiles()).toBe(false);
      expect(loadRecentFiles()).toMatchObject([{ name: 'still-recent.png', kind: 'image' }]);
    } finally {
      removeItem.mockRestore();
    }
  });

  it('keeps the in-memory MRU result when persistent storage rejects the write', () => {
    const setItem = vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('Storage quota exceeded');
    });

    try {
      expect(rememberRecentFile({ name: 'export.png', kind: 'export' })).toMatchObject([
        { id: 'export:export.png', name: 'export.png', kind: 'export' },
      ]);
      expect(setItem).toHaveBeenCalledWith(RECENT_FILES_KEY, expect.any(String));
    } finally {
      setItem.mockRestore();
    }
  });
});

describe('recentFilesClearSummary', () => {
  it('returns null when there is nothing to clear', () => {
    expect(recentFilesClearSummary([])).toBeNull();
  });

  it('describes a single recent image without plural noise', () => {
    const entries: RecentFileEntry[] = [
      { id: recentEntryId('portrait.png', 'image'), name: 'portrait.png', kind: 'image', timestamp: 10 },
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

  it('matches the kind only as a prefix, not any substring', () => {
    expect(filterRecentFiles(mixedEntries, 'port').map((entry) => entry.name)).toEqual([
      'portrait.gimpshop',
      'portrait.png',
    ]);
  });
});

describe('recent file row metadata', () => {
  it('labels remembered file kinds for compact rows', () => {
    expect(recentFileKindLabel('image')).toBe('Image');
    expect(recentFileKindLabel('project')).toBe('Project');
    expect(recentFileKindLabel('export')).toBe('Export');
  });

  it('builds honest choose-again copy for passive browser recent entries', () => {
    expect(
      recentFilePickAgainMeta({
        id: recentEntryId('portrait.gimpshop', 'project'),
        name: 'portrait.gimpshop',
        kind: 'project',
        timestamp: 30,
      }),
    ).toEqual({
      ariaLabel: 'Choose “portrait.gimpshop” again',
      label: 'Choose…',
      tooltip: 'Find “portrait.gimpshop” in your files again',
    });
    expect(
      recentFilePickAgainMeta({
        id: recentEntryId('reference.jpg', 'image'),
        name: 'reference.jpg',
        kind: 'image',
        timestamp: 5,
      }),
    ).toMatchObject({
      ariaLabel: 'Choose “reference.jpg” again',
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
    expect(
      recentFilesOverviewMeta([
        { id: recentEntryId('reference.jpg', 'image'), name: 'reference.jpg', kind: 'image', timestamp: 5 },
      ]),
    ).toEqual({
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
      actionLabel: null,
      body: 'Photos and projects you open, save or export appear here.',
      kind: 'open-file',
      title: 'No recent files yet',
    });
  });

  it('offers search recovery when filtering hides every recent entry', () => {
    expect(recentFilesEmptyState({ hasEntries: true, query: 'posterize' })).toEqual({
      actionLabel: 'Clear search',
      body: 'No recent files match “posterize”. Clear search to return to the full recent-file list.',
      kind: 'clear-search',
      title: 'No matching recent files',
    });
  });

  it('trims the recent-file search query in recovery copy', () => {
    expect(recentFilesEmptyState({ hasEntries: true, query: '  vacation refs  ' })?.body).toBe(
      'No recent files match “vacation refs”. Clear search to return to the full recent-file list.',
    );
  });

  it('does not show an empty state for an ordinary populated list', () => {
    expect(recentFilesEmptyState({ hasEntries: true, query: '   ' })).toBeNull();
  });
});
