import { describe, expect, it } from 'vitest';

import type {
  LibraryDocumentRef,
  LibraryDocumentSource,
  LibraryProject,
  LibraryProjectSyncMeta,
} from '@/lib/library/types';

import {
  AUTOMATION_PROJECT_COLOR_TAGS,
  deriveProjectSyncState,
  isProjectColorTag,
  toLibraryDocumentSummary,
  toLibraryProjectSummary,
} from './librarySummaries';

function ref(overrides: Partial<LibraryDocumentRef> & { source: LibraryDocumentSource }): LibraryDocumentRef {
  return {
    id: `ref-${Math.random().toString(36).slice(2)}`,
    title: 'Doc',
    width: 100,
    height: 80,
    layerCount: 2,
    thumbnail: null,
    addedAt: 1_000,
    ...overrides,
  };
}

function project(overrides: Partial<LibraryProject> = {}): LibraryProject {
  return {
    id: 'p1',
    name: 'Project',
    createdAt: 1_000,
    updatedAt: 2_000,
    documents: [],
    ...overrides,
  };
}

function syncMeta(overrides: Partial<LibraryProjectSyncMeta> = {}): LibraryProjectSyncMeta {
  return {
    enabled: false,
    syncedAt: null,
    remoteRev: null,
    lastError: null,
    replacedRemoteAt: null,
    ...overrides,
  };
}

describe('isProjectColorTag', () => {
  it('accepts every one of the eight fixed tags', () => {
    for (const tag of AUTOMATION_PROJECT_COLOR_TAGS) {
      expect(isProjectColorTag(tag)).toBe(true);
    }
    expect(AUTOMATION_PROJECT_COLOR_TAGS).toHaveLength(8);
  });

  it('rejects unknown strings and non-strings', () => {
    expect(isProjectColorTag('teal')).toBe(false);
    expect(isProjectColorTag('')).toBe(false);
    expect(isProjectColorTag(null)).toBe(false);
    expect(isProjectColorTag(undefined)).toBe(false);
    expect(isProjectColorTag(3)).toBe(false);
  });
});

describe('deriveProjectSyncState', () => {
  it('is local when there is no sync meta and no busy label', () => {
    expect(deriveProjectSyncState(undefined, undefined, false)).toBe('local');
  });

  it('prioritizes an active busy label as syncing over everything else', () => {
    expect(deriveProjectSyncState(undefined, 'Backing up 2 of 5…', true)).toBe('syncing');
    expect(deriveProjectSyncState(syncMeta({ lastError: 'boom' }), 'Backing up…', true)).toBe('syncing');
    // An empty label is treated as absent.
    expect(deriveProjectSyncState(undefined, '', false)).toBe('local');
  });

  it('maps lastError to error, then replacedRemoteAt to conflict', () => {
    expect(deriveProjectSyncState(syncMeta({ lastError: 'network' }), undefined, true)).toBe('error');
    expect(deriveProjectSyncState(syncMeta({ replacedRemoteAt: 42 }), undefined, true)).toBe('conflict');
    // error wins over conflict when both are set.
    expect(deriveProjectSyncState(syncMeta({ lastError: 'x', replacedRemoteAt: 42 }), undefined, true)).toBe('error');
  });

  it('uses current-account authority, never legacy persisted enabled metadata', () => {
    const legacySynced = syncMeta({ enabled: true, syncedAt: 999 });
    expect(deriveProjectSyncState(legacySynced, undefined, false)).toBe('local');
    expect(deriveProjectSyncState(syncMeta({ lastError: 'stale account error' }), undefined, false)).toBe('local');
    expect(deriveProjectSyncState(syncMeta({ replacedRemoteAt: 42 }), undefined, false)).toBe('local');
    expect(deriveProjectSyncState(legacySynced, 'Stale account upload…', false)).toBe('local');
    expect(deriveProjectSyncState(legacySynced, undefined, true)).toBe('synced');
    expect(deriveProjectSyncState(syncMeta({ enabled: true, syncedAt: null }), undefined, true)).toBe('local');
  });
});

describe('toLibraryDocumentSummary', () => {
  it('exposes serializable facts and mirrors sourceKind, never leaking handles/pixels', () => {
    const summary = toLibraryDocumentSummary(ref({
      title: 'Sky',
      thumbnail: 'data:image/png;base64,AAAA',
      source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
      lastOpenedAt: 7_777,
      storageBytes: 4_096,
    }));

    expect(summary).toMatchObject({
      title: 'Sky',
      width: 100,
      height: 80,
      layerCount: 2,
      hasThumbnail: true,
      source: 'snapshot',
      sourceKind: 'snapshot',
      lastOpenedAt: 7_777,
      storageBytes: 4_096,
    });
    expect(Object.values(summary)).not.toContain('data:image/png;base64,AAAA');
  });

  it('nulls out missing/non-finite lastOpenedAt and storageBytes', () => {
    const summary = toLibraryDocumentSummary(ref({ source: { kind: 'placeholder', reason: 'remote-pending' } }));

    expect(summary.sourceKind).toBe('placeholder');
    expect(summary.lastOpenedAt).toBeNull();
    expect(summary.storageBytes).toBeNull();
    expect(summary.hasThumbnail).toBe(false);
  });
});

describe('toLibraryProjectSummary', () => {
  it('defaults optional metadata and derives the sync state from the busy label', () => {
    const summary = toLibraryProjectSummary(project(), 'Backing up 1 of 2…', true);

    expect(summary).toMatchObject({
      id: 'p1',
      name: 'Project',
      notes: '',
      colorTag: null,
      lastOpenedAt: null,
      openCount: 0,
      syncState: 'syncing',
      documents: [],
    });
  });

  it('carries populated metadata and maps each document', () => {
    const summary = toLibraryProjectSummary(project({
      notes: 'A note',
      colorTag: 'blue',
      lastOpenedAt: 5_000,
      openCount: 4,
      sync: syncMeta({ enabled: true, syncedAt: 6_000 }),
      documents: [ref({ source: { kind: 'handle', handle: {} as FileSystemFileHandle } })],
    }), undefined, true);

    expect(summary.notes).toBe('A note');
    expect(summary.colorTag).toBe('blue');
    expect(summary.lastOpenedAt).toBe(5_000);
    expect(summary.openCount).toBe(4);
    expect(summary.syncState).toBe('synced');
    expect(summary.documents).toHaveLength(1);
    expect(summary.documents[0]?.sourceKind).toBe('handle');
    // The mapper only reads the source *kind* string — the re-grantable
    // FileSystemFileHandle object is never carried onto the summary.
    expect('handle' in (summary.documents[0] ?? {})).toBe(false);
  });

  it('clamps a negative or non-finite openCount to zero', () => {
    expect(toLibraryProjectSummary(project({ openCount: -3 }), undefined, false).openCount).toBe(0);
    expect(toLibraryProjectSummary(project({ openCount: Number.NaN }), undefined, false).openCount).toBe(0);
  });
});
