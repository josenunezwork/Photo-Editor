import { afterEach, describe, expect, it } from 'vitest';

import {
  runningHotFolder,
  type HotFolderConfig,
  type HotFolderDeps,
} from '@/lib/automation/project/hotFolder/hotFolder';
import { createHotFolder, switchOffHotFolder, switchOnHotFolder } from '@/lib/automation/project/hotFolder/hotFolderRun';
import type { DesktopEventTable } from './host/desktopBridgeContract';
import { type PlatformFoldersSection } from './host/platformHost';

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
    projectDeleted: () => false,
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
});

describe('watched folder watch lifecycle races', () => {
  // Defect: src/lib/automation/project/hotFolder/hotFolder.ts:498-499 returns without calling folders.unwatch
  // when pause() ran while folders.watch() was still pending, leaking the active host watch.
  it('unwatches the host folder when createHotFolder.pause() runs while folders.watch() is still pending', async () => {
    const watchEntered = deferred<void>();
    const watchGate = deferred<{ ok: true; value: null }>();
    const { folders, unwatched } = makeFakeFolders({
      watch: () => {
        watchEntered.resolve();
        return watchGate.promise;
      },
    });
    const hot = createHotFolder(hotFolderConfig('proj-hot'), hotFolderDeps(folders));

    const startPromise = hot.start();
    await watchEntered.promise;
    const pausePromise = hot.pause();
    await pausePromise;
    const unwatchedBeforeWatchResolved = unwatched.length;

    watchGate.resolve({ ok: true, value: null });
    await startPromise;

    // Because watch() succeeded AFTER pause() called stopWatching(), unwatch must run after watch resolves.
    expect(unwatched.length).toBeGreaterThan(unwatchedBeforeWatchResolved);
  });

  // Defect: src/lib/automation/project/hotFolder/hotFolder.ts:615-628 has no generation guard across the
  // pause() await, so switchOffHotFolder during switchOnHotFolder still registers and starts the new folder.
  it('does not revive a stopped hot folder when switchOffHotFolder runs while switchOnHotFolder awaits previous pause', async () => {
    const unwatchEntered = deferred<void>();
    const unwatchGate = deferred<{ ok: true; value: null }>();
    let unwatchCalls = 0;
    const { folders } = makeFakeFolders({
      unwatch: () => {
        unwatchCalls += 1;
        if (unwatchCalls === 1) {
          unwatchEntered.resolve();
          return unwatchGate.promise;
        }
        return Promise.resolve({ ok: true as const, value: null });
      },
    });

    await switchOnHotFolder(hotFolderConfig('proj-race'), hotFolderDeps(folders));
    expect(runningHotFolder('proj-race')?.status().kind).toBe('watching');

    // Start replacing the hot folder (awaits previous folder's pause -> unwatchGate).
    const switchOn = switchOnHotFolder(
      { ...hotFolderConfig('proj-race'), outputSubfolder: 'New output' },
      hotFolderDeps(folders),
    );
    await unwatchEntered.promise;
    // User clicks Stop while switchOnHotFolder is still awaiting the previous folder's pause.
    const switchOff = switchOffHotFolder('proj-race');

    unwatchGate.resolve({ ok: true, value: null });
    await Promise.all([switchOn, switchOff]);

    expect(runningHotFolder('proj-race')).toBeNull();
  });
});
