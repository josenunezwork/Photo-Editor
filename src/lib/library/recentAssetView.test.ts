import { describe, expect, it } from 'vitest';

import type { RecentFileEntry } from '@/lib/recent/recent';
import { shortDateText } from '@/lib/shell/timeFormat';

import {
  recentLibraryHandle,
  recentLibraryPhoto,
  formatRecentExactTime,
  formatRecentRelativeTime,
  formatRecentWhen,
  recentAssetHasHandle,
  recentAssetThumbnail,
} from './recentAssetView';
import type { RecentAsset } from './types';

const NOW = 1_700_000_000_000;

function entry(overrides: Partial<RecentFileEntry> = {}): RecentFileEntry {
  return {
    id: 'image:cat.png',
    name: 'cat.png',
    kind: 'image',
    timestamp: NOW,
    ...overrides,
  };
}

describe('formatRecentWhen', () => {
  const DAY = 24 * 60 * 60_000;
  const at = new Date(2026, 11, 15, 12).getTime();

  it('never counts weeks: a project card and a recent file both turn to the date after a week', () => {
    expect(formatRecentRelativeTime(at - 3 * 60 * 60_000, at)).toBe('3 hr ago');
    expect(formatRecentRelativeTime(at - 21 * DAY, at)).toBe(shortDateText(at - 21 * DAY, at));
    expect(formatRecentWhen(at - 21 * DAY, at)).toBe(formatRecentRelativeTime(at - 21 * DAY, at));
  });

  it('shows a dash rather than throwing on a time no date can hold', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 1e20, -1e20]) {
      expect(formatRecentWhen(bad, at)).toBe('—');
      expect(formatRecentExactTime(bad)).toBeNull();
    }
  });
});

describe('recentAssetThumbnail', () => {
  it('returns the cached thumbnail when present', () => {
    const assets: Record<string, RecentAsset> = {
      'image:cat.png': { id: 'image:cat.png', thumbnail: 'data:image/png;base64,AAA', updatedAt: NOW },
    };
    expect(recentAssetThumbnail(assets, entry())).toBe('data:image/png;base64,AAA');
  });

  it('returns undefined when the entry has no side-table record or no thumbnail', () => {
    expect(recentAssetThumbnail({}, entry())).toBeUndefined();
    const assets: Record<string, RecentAsset> = {
      'image:cat.png': { id: 'image:cat.png', updatedAt: NOW },
    };
    expect(recentAssetThumbnail(assets, entry())).toBeUndefined();
  });
});

describe('recentAssetHasHandle', () => {
  it('is true only when a handle is cached', () => {
    const withHandle: Record<string, RecentAsset> = {
      'image:cat.png': { id: 'image:cat.png', handle: {} as FileSystemFileHandle, updatedAt: NOW },
    };
    expect(recentAssetHasHandle(withHandle, entry())).toBe(true);
    expect(recentAssetHasHandle({}, entry())).toBe(false);
    const withoutHandle: Record<string, RecentAsset> = {
      'image:cat.png': { id: 'image:cat.png', updatedAt: NOW },
    };
    expect(recentAssetHasHandle(withoutHandle, entry())).toBe(false);
  });
});

it('reuses a unique Library handle for an older recent entry without a side-table handle', () => {
  const handle = { name: 'cat.png' } as FileSystemFileHandle;
  const project = { id: 'p', documents: [{ title: 'cat', source: { kind: 'handle', handle } }] } as unknown as import('./types').LibraryProject;
  expect(recentLibraryHandle(entry(), [project])).toBe(handle);
  expect(recentLibraryHandle(entry({ kind: 'export' }), [project])).toBeUndefined();
  expect(recentLibraryHandle(entry(), [project, { ...project, id: 'other' }])).toBeUndefined();
  expect(recentLibraryHandle(entry(), [{ ...project, documents: [{ ...project.documents[0], source: { kind: 'snapshot', tileDocumentId: 'edit' }, originalHandle: handle }] }])).toBe(handle);
});

it('names the project and thumbnail of the one Library photo an entry reopens, and of no other', () => {
  const handle = { name: 'cat.png' } as FileSystemFileHandle;
  const project = {
    id: 'p', name: 'Shelf', documents: [{ title: 'cat', thumbnail: 'data:image/png;base64,LIB', source: { kind: 'handle', handle } }],
  } as unknown as import('./types').LibraryProject;
  expect(recentLibraryPhoto(entry(), [project])).toEqual({ projectName: 'Shelf', thumbnail: 'data:image/png;base64,LIB' });
  expect(recentLibraryPhoto(entry(), [project, { ...project, id: 'other' }])).toBeUndefined();
  expect(recentLibraryPhoto(entry({ kind: 'export' }), [project])).toBeUndefined();
  expect(recentLibraryPhoto(entry(), [{ ...project, deletedAt: 5 }])?.projectName).toBeUndefined();
  const snapshotOnly = { ...project, documents: [{ ...project.documents[0], title: 'cat.png', source: { kind: 'snapshot', tileDocumentId: 't' } }] } as typeof project;
  expect(recentLibraryPhoto(entry(), [snapshotOnly])).toBeUndefined();
});
