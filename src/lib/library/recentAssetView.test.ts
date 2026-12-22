import { describe, expect, it } from 'vitest';

import type { RecentFileEntry } from '@/lib/recent/recent';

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

describe('formatRecentRelativeTime', () => {
  it('returns an em dash for non-finite timestamps', () => {
    expect(formatRecentRelativeTime(Number.NaN, NOW)).toBe('—');
    expect(formatRecentRelativeTime(Number.POSITIVE_INFINITY, NOW)).toBe('—');
  });

  it('reports sub-minute ages as "Just now"', () => {
    expect(formatRecentRelativeTime(NOW - 5_000, NOW)).toBe('Just now');
    expect(formatRecentRelativeTime(NOW, NOW)).toBe('Just now');
  });

  it('clamps future timestamps to "Just now" rather than going negative', () => {
    expect(formatRecentRelativeTime(NOW + 10_000, NOW)).toBe('Just now');
  });

  it('singularizes and pluralizes each unit', () => {
    expect(formatRecentRelativeTime(NOW - 60_000, NOW)).toBe('1 minute ago');
    expect(formatRecentRelativeTime(NOW - 5 * 60_000, NOW)).toBe('5 minutes ago');
    expect(formatRecentRelativeTime(NOW - 60 * 60_000, NOW)).toBe('1 hour ago');
    expect(formatRecentRelativeTime(NOW - 3 * 60 * 60_000, NOW)).toBe('3 hours ago');
    expect(formatRecentRelativeTime(NOW - 24 * 60 * 60_000, NOW)).toBe('1 day ago');
    expect(formatRecentRelativeTime(NOW - 2 * 24 * 60 * 60_000, NOW)).toBe('2 days ago');
    expect(formatRecentRelativeTime(NOW - 7 * 24 * 60 * 60_000, NOW)).toBe('1 week ago');
    expect(formatRecentRelativeTime(NOW - 21 * 24 * 60 * 60_000, NOW)).toBe('3 weeks ago');
  });
});

describe('formatRecentWhen', () => {
  const DAY = 24 * 60 * 60_000;
  const at = new Date(2026, 11, 15, 12).getTime();
  const dated = (timestamp: number, year: boolean) => new Intl.DateTimeFormat(undefined, {
    month: 'short', day: 'numeric', ...(year ? { year: 'numeric' as const } : {}),
  }).format(new Date(timestamp));

  it('stays relative for four weeks, then shows the date instead of counting weeks', () => {
    expect(formatRecentWhen(at - 2 * DAY, at)).toBe('2 days ago');
    expect(formatRecentWhen(at - 27 * DAY, at)).toBe('3 weeks ago');
    expect(formatRecentWhen(at - 42 * DAY, at)).toBe(dated(at - 42 * DAY, false));
    expect(formatRecentWhen(at - 400 * DAY, at)).toBe(dated(at - 400 * DAY, true));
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
