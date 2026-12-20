import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createHotFolder,
  runningHotFolder,
  switchOffHotFolder,
  switchOnHotFolder,
  type HotFolderConfig,
  type HotFolderDeps,
} from '@/lib/automation/project/hotFolder/hotFolder';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { FolderSourceError, grantFolderSource, isFolderGone } from './folderSource';
import type { DesktopErrorCode, DesktopEventTable } from './host/desktopBridgeContract';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from './host/platformHost';

const GRANT_ID = '0123456789abcdef0123456789abcdef';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function makeFakeFolders(overrides: Partial<PlatformFoldersSection> = {}) {
  const listeners = new Set<(event: DesktopEventTable['folders.changed']) => void>();
  const unwatched: string[] = [];
  const watched: string[] = [];
  const folders: PlatformFoldersSection = {
    pick: async () => ({ ok: false as const, code: 'cancelled' as const }),
    grants: async () => ({ ok: true as const, value: [{ id: GRANT_ID, name: 'Studio' }] }),
    forget: async () => ({ ok: true as const, value: null }),
    entries: async () => ({ ok: true as const, value: [] }),
    read: async () => ({ ok: false as const, code: 'not-found' as const }),
    write: async () => ({ ok: true as const, value: null }),
    reveal: async () => ({ ok: true as const, value: null }),
    watch: async ({ grantId }) => { watched.push(grantId); return { ok: true as const, value: null }; },
    unwatch: async ({ grantId }) => { unwatched.push(grantId); return { ok: true as const, value: null }; },
    onChanged: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    ...overrides,
  };
  return {
    folders,
    watched,
    unwatched,
    emitChanged: (grantId: string, paths: readonly string[]) => {
      for (const listener of [...listeners]) listener({ grantId, paths });
    },
  };
}

function hotFolderConfig(projectId = 'proj-hot'): HotFolderConfig {
  return {
    grantId: GRANT_ID,
    grantName: 'Studio',
    projectId,
    methodId: 'look-1',
    outputSubfolder: 'GIMPshop output',
  };
}

function hotFolderDeps(folders: PlatformFoldersSection): HotFolderDeps {
  return {
    folders,
    isIngestable: (name) => name.toLowerCase().endsWith('.jpg'),
    addPhoto: async () => ({ kind: 'added', documentId: 'doc-1', head: 'h1' }),
    runLook: async () => 'started',
    photoHead: () => 'h1',
    exportPhoto: async () => null,
    schedule: () => () => undefined,
  };
}

afterEach(async () => {
  await switchOffHotFolder('proj-hot');
  await switchOffHotFolder('proj-race');
  installPlatformHost(webPlatformHost);
});

describe('linked folder disappearance and watch lifecycle races', () => {
  // Defect: src/lib/platform/folderSource.ts:185-187 calls folders.unwatch({ grantId }) when an unsubscribed
  // pending watch resolves without checking whether a newer subscription is active in watches.
  it.fails('does not unwatch a newly re-subscribed folder watch when an earlier pending subscription unsubscribes', async () => {
    const firstWatch = deferred<{ ok: true; value: null }>();
    const secondWatch = deferred<{ ok: true; value: null }>();
    let watchCalls = 0;
    const { folders, unwatched } = makeFakeFolders({
      watch: () => {
        watchCalls += 1;
        return watchCalls === 1 ? firstWatch.promise : secondWatch.promise;
      },
    });
    const source = grantFolderSource(folders, { kind: 'grant', grantId: GRANT_ID, name: 'Studio' });

    const stopFirst = source.watch!({ onPaths: vi.fn() });
    // First subscriber leaves before its host watch resolves (e.g. rapid navigation or remount).
    stopFirst();
    // Second subscriber immediately watches the same grantId.
    const stopSecond = source.watch!({ onPaths: vi.fn() });

    firstWatch.resolve({ ok: true, value: null });
    secondWatch.resolve({ ok: true, value: null });
    await Promise.resolve();
    await Promise.resolve();

    // The stale first subscription must not call unwatch while the second subscription is active.
    expect(unwatched).toEqual([]);
    stopSecond();
  });

  // Defect: src/lib/automation/project/hotFolder/hotFolder.ts:501-502 returns without calling folders.unwatch
  // when pause() ran while folders.watch() was still pending, leaking the active host watch.
  it.fails('unwatches the host folder when createHotFolder.pause() runs while folders.watch() is still pending', async () => {
    const watchGate = deferred<{ ok: true; value: null }>();
    const { folders, unwatched } = makeFakeFolders({
      watch: () => watchGate.promise,
    });
    const hot = createHotFolder(hotFolderConfig('proj-hot'), hotFolderDeps(folders));

    const startPromise = hot.start();
    // Wait until start() has loaded the ledger and entered folders.watch().
    await new Promise((resolve) => setTimeout(resolve, 0));
    const pausePromise = hot.pause();

    watchGate.resolve({ ok: true, value: null });
    await Promise.all([startPromise, pausePromise]);

    // Because watch() succeeded AFTER pause() called stopWatching(), unwatch must run after watch resolves.
    expect(unwatched).toHaveLength(2);
  });

  // Defect: src/lib/automation/project/hotFolder/hotFolder.ts:615-628 has no generation guard across the
  // pause() await, so switchOffHotFolder during switchOnHotFolder still registers and starts the new folder.
  it.fails('does not revive a stopped hot folder when switchOffHotFolder runs while switchOnHotFolder awaits previous pause', async () => {
    const unwatchGate = deferred<{ ok: true; value: null }>();
    let unwatchCalls = 0;
    const { folders } = makeFakeFolders({
      unwatch: () => {
        unwatchCalls += 1;
        return unwatchCalls === 1 ? unwatchGate.promise : Promise.resolve({ ok: true as const, value: null });
      },
    });

    await switchOnHotFolder(hotFolderConfig('proj-race'), hotFolderDeps(folders));
    expect(runningHotFolder('proj-race')?.status().kind).toBe('watching');

    // Start replacing the hot folder (awaits previous folder's pause -> unwatchGate).
    const switchOn = switchOnHotFolder(
      { ...hotFolderConfig('proj-race'), outputSubfolder: 'New output' },
      hotFolderDeps(folders),
    );
    // User clicks Stop while switchOnHotFolder is still awaiting the previous folder's pause.
    const switchOff = switchOffHotFolder('proj-race');

    unwatchGate.resolve({ ok: true, value: null });
    await Promise.all([switchOn, switchOff]);

    expect(runningHotFolder('proj-race')).toBeNull();
  });

  it('throws FolderSourceError("folder-gone") when a granted folder disappears mid-scan', async () => {
    let reads = 0;
    const { folders } = makeFakeFolders({
      entries: async () => ({
        ok: true as const,
        value: [
          { kind: 'file' as const, path: 'a.jpg', size: 3, modified: 1 },
          { kind: 'file' as const, path: 'b.jpg', size: 3, modified: 1 },
        ],
      }),
      read: async () => {
        reads += 1;
        return reads === 1
          ? { ok: true as const, value: new Uint8Array([1, 2, 3]) }
          : { ok: false as const, code: 'gone' as DesktopErrorCode };
      },
    });
    const source = grantFolderSource(folders, { kind: 'grant', grantId: GRANT_ID, name: 'Studio' });

    const error = await source.scan({ maxDepth: 1, maxFiles: 10, accept: () => true }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(FolderSourceError);
    expect(isFolderGone(error)).toBe(true);
  });

  it('notifies every subscriber via onGone when a watched folder disappears on watch start', async () => {
    const watchGate = deferred<{ ok: false; code: 'gone' }>();
    const { folders } = makeFakeFolders({
      watch: () => watchGate.promise,
    });
    const source = grantFolderSource(folders, { kind: 'grant', grantId: GRANT_ID, name: 'Studio' });
    const onGoneA = vi.fn();
    const onGoneB = vi.fn();
    const stopA = source.watch!({ onPaths: vi.fn(), onGone: onGoneA });
    const stopB = source.watch!({ onPaths: vi.fn(), onGone: onGoneB });

    watchGate.resolve({ ok: false, code: 'gone' });
    await Promise.resolve();
    await Promise.resolve();

    expect(onGoneA).toHaveBeenCalledTimes(1);
    expect(onGoneB).toHaveBeenCalledTimes(1);
    // Unsubscribing after gone is a safe no-op.
    stopA();
    stopB();
  });

  it('pauses a running hot folder with reason "gone" when its linked folder disappears mid-pass', async () => {
    let entriesCalls = 0;
    let scheduledRun = null as (() => void) | null;
    const { folders, unwatched } = makeFakeFolders({
      entries: async () => {
        entriesCalls += 1;
        return entriesCalls === 1
          ? { ok: true as const, value: [] }
          : { ok: false as const, code: 'gone' as const };
      },
    });
    const hot = createHotFolder(hotFolderConfig('proj-hot'), {
      ...hotFolderDeps(folders),
      schedule: (run) => {
        scheduledRun = run;
        return () => { if (scheduledRun === run) scheduledRun = null; };
      },
    });

    await hot.start();
    expect(hot.status().kind).toBe('watching');

    // Run the next scheduled pass after the linked folder disappears from disk.
    scheduledRun?.();
    await hot.idle();
    expect(hot.status()).toMatchObject({ kind: 'paused', reason: 'gone' });
    expect(unwatched).toEqual([GRANT_ID]);
  });

  it('maps disappeared linked folder reads consistently in readLinkedFile', async () => {
    const { folders } = makeFakeFolders({
      read: async () => ({ ok: false as const, code: 'gone' as const }),
    });
    installPlatformHost({ ...webPlatformHost, folders });

    const result = await readLinkedFile(
      { kind: 'folder', grantId: GRANT_ID, path: 'gone.jpg' },
      { prompt: true },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('no-access');
    }
  });
});
