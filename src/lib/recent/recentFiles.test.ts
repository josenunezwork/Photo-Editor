import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearRecentFiles,
  loadRecentFiles,
  recentEntryId,
  rememberRecentFile,
} from './recentFiles';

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
