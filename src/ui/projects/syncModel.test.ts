import {
  CLOUD_BACKUP_REMOVED_ELSEWHERE,
  SYNC_OFFLINE_MESSAGE,
  SYNC_TIMEOUT_MESSAGE,
  SYNC_UNAVAILABLE_MESSAGE,
} from '@/lib/library/cloudBackupFailure';
import { clockTimeText, exactTimeText } from '@/lib/shell/timeFormat';
import { describe, expect, it } from 'vitest';

import type { LibraryDocumentRef, LibraryProject, LibraryProjectSyncMeta } from '@/lib/library/types';

import {
  backupStoppedText,
  backupTurnedOffText,
  handleSourceDocCount,
  isBackupEnabled,
  retainedCloudCopyState,
  syncBadgeTitle,
  syncStateForProject,
} from './syncModel';

describe('retainedCloudCopyState', () => {
  it('uses typed state before legacy deletion failure text', () => {
    const project = makeProject({
      sync: makeSync({
        enabled: false,
        remoteCopyState: 'absent',
        lastError: 'Cloud copy deletion failed: offline',
      }),
    });

    expect(retainedCloudCopyState(project, true)).toBe('absent');
  });

  it('recognises legacy deletion failure only for exact current-account disabled authority', () => {
    const legacy = makeProject({
      sync: makeSync({ enabled: false, lastError: 'Cloud copy deletion failed: offline' }),
    });
    const nearMatch = makeProject({
      sync: makeSync({ enabled: false, lastError: 'Cloud deletion failed: offline' }),
    });

    expect(retainedCloudCopyState(legacy, true)).toBe('delete-pending');
    expect(retainedCloudCopyState(legacy, false)).toBeUndefined();
    expect(retainedCloudCopyState(nearMatch, true)).toBeUndefined();
  });
});

function makeSync(overrides: Partial<LibraryProjectSyncMeta> = {}): LibraryProjectSyncMeta {
  return {
    enabled: true,
    syncedAt: null,
    remoteRev: null,
    lastError: null,
    replacedRemoteAt: null,
    ...overrides,
  };
}

function makeProject(overrides: Partial<LibraryProject> = {}): LibraryProject {
  return {
    id: 'p1',
    name: 'Project',
    createdAt: 1_000,
    updatedAt: 2_000,
    documents: [],
    ...overrides,
  };
}

function makeRef(overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id: 'ref-1',
    title: 'Doc',
    width: 10,
    height: 10,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
    addedAt: 0,
    ...overrides,
  };
}

describe('isBackupEnabled', () => {
  it('is false for a never-backed-up project', () => {
    expect(isBackupEnabled(makeProject(), false)).toBe(false);
    expect(isBackupEnabled(makeProject({ sync: makeSync({ enabled: false, syncedAt: null }) }), false)).toBe(false);
  });

  it('is true only for a joined account-bound consent', () => {
    expect(isBackupEnabled(makeProject({ sync: makeSync({ enabled: true }) }), true)).toBe(true);
    expect(isBackupEnabled(makeProject({ sync: makeSync({ enabled: false, syncedAt: 1_000 }) }), false)).toBe(false);
  });
});

describe('syncStateForProject', () => {
  it('returns local when there is no sync meta', () => {
    expect(syncStateForProject(makeProject(), undefined, false)).toBe('local');
    expect(syncStateForProject(makeProject(), null, false)).toBe('local');
  });

  it('prioritises a busy label above everything else', () => {
    const project = makeProject({
      sync: makeSync({ syncedAt: 5, lastError: 'boom', replacedRemoteAt: 9 }),
    });
    expect(syncStateForProject(project, 'Backing up 2 of 5…', true)).toBe('syncing');
  });

  it('reports error above conflict and synced', () => {
    const project = makeProject({
      sync: makeSync({ syncedAt: 5, lastError: 'boom', replacedRemoteAt: 9 }),
    });
    expect(syncStateForProject(project, undefined, true)).toBe('error');
  });

  it('reports conflict above synced', () => {
    const project = makeProject({ sync: makeSync({ syncedAt: 5, replacedRemoteAt: 9 }) });
    expect(syncStateForProject(project, undefined, true)).toBe('conflict');
  });

  it('reports synced when enabled and pushed at least once', () => {
    expect(syncStateForProject(makeProject({ sync: makeSync({ syncedAt: 5 }) }), undefined, true)).toBe('synced');
  });

  it('falls back to local when enabled but never pushed', () => {
    expect(syncStateForProject(makeProject({ sync: makeSync({ syncedAt: null }) }), undefined, true)).toBe('local');
  });
});

describe('syncBadgeTitle', () => {
  it('surfaces the persisted lastError verbatim in the error state', () => {
    const project = makeProject({ sync: makeSync({ lastError: 'Upload failed: 507 Insufficient Storage' }) });
    expect(syncBadgeTitle('error', project, 'Not backed up')).toContain('Upload failed: 507 Insufficient Storage');
  });

  it('falls back to the label when the error state has no recorded lastError', () => {
    expect(syncBadgeTitle('error', makeProject({ sync: makeSync({ lastError: null }) }), 'Backup error')).toBe(
      'Backup error',
    );
    expect(syncBadgeTitle('error', makeProject({ sync: makeSync({ lastError: '' }) }), 'Backup error')).toBe(
      'Backup error',
    );
  });

  it('returns the label for non-error states even when a stale lastError lingers', () => {
    const project = makeProject({ sync: makeSync({ lastError: 'old failure' }) });
    expect(syncBadgeTitle('synced', project, 'Backed up · 1 min ago')).toBe('Backed up · 1 min ago');
    expect(syncBadgeTitle('local', makeProject(), 'Local only')).toBe('Local only');
  });

  it('gives the exact time of the last backup', () => {
    const syncedAt = new Date(2026, 11, 3, 15, 40).getTime();
    expect(syncBadgeTitle('synced', makeProject({ sync: makeSync({ syncedAt }) }), 'Backed up · Dec 3')).toBe(`Backed up · ${exactTimeText(syncedAt)}`);
  });
});

describe('backupStoppedText and backupTurnedOffText', () => {
  it('says no connection only where the browser is sure of it, and since when', () => {
    const syncedAt = new Date(2026, 11, 25, 14, 20).getTime();
    const now = new Date(2026, 11, 25, 15, 0).getTime();
    const unreachable = 'the backup service could not be reached';
    for (const [lastError, reason] of [[SYNC_OFFLINE_MESSAGE, 'no connection'], [SYNC_UNAVAILABLE_MESSAGE, unreachable], [SYNC_TIMEOUT_MESSAGE, unreachable]]) {
      expect(backupStoppedText(makeSync({ syncedAt, lastError }), now)).toBe(`Not backed up since ${clockTimeText(syncedAt)}: ${reason}.`);
      expect(backupStoppedText(makeSync({ syncedAt: null, lastError }), now)).toBe(`Not backed up yet: ${reason}.`);
    }
  });

  it('shows the deleted-on-another-device notice only for the matching account', () => {
    const removed = makeSync({ enabled: false, lastError: CLOUD_BACKUP_REMOVED_ELSEWHERE });
    expect(backupTurnedOffText(removed, true)).toContain('deleted on another device');
    expect(backupTurnedOffText(removed, false)).toBeNull();
  });
});

describe('handleSourceDocCount', () => {
  it('counts only handle-source documents', () => {
    const project = makeProject({
      documents: [
        makeRef({ id: 'a', source: { kind: 'handle', handle: {} as FileSystemFileHandle } }),
        makeRef({ id: 'b', source: { kind: 'snapshot', tileDocumentId: 't' } }),
        makeRef({ id: 'c', source: { kind: 'handle', handle: {} as FileSystemFileHandle } }),
        makeRef({ id: 'd', source: { kind: 'placeholder', reason: 'remote-pending' } }),
      ],
    });
    expect(handleSourceDocCount(project)).toBe(2);
  });

  it('counts folder-linked photos, which sync also never uploads', () => {
    const project = makeProject({
      documents: [
        makeRef({ id: 'f', source: { kind: 'folder', grantId: 'fedcba9876543210fedcba9876543210', path: 'a.jpg' } }),
        makeRef({ id: 's', source: { kind: 'snapshot', tileDocumentId: 't' } }),
      ],
    });
    expect(handleSourceDocCount(project)).toBe(1);
  });

  it('is zero for an empty project', () => {
    expect(handleSourceDocCount(makeProject())).toBe(0);
  });
});
