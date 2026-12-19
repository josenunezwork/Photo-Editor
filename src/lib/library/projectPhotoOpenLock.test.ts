// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  acquireOpeningProjectPhotoPresence,
  isProjectPhotoOpenInThisTab,
  projectPhotoLockKey,
  syncOpenProjectPhotoLocks,
  withProjectPhotoWrite,
} from './projectPhotoOpenLock';

/**
 * Minimal multi-client Web Locks simulator matching browser FIFO queue and
 * per-clientId `locks.query()` semantics so one test can drive two tabs cleanly.
 */
class MultiTabLockManager {
  private readonly held = new Map<string, { mode: 'exclusive' | 'shared'; holders: Set<{ clientId: string; id: number }> }>();
  private readonly queues = new Map<string, Array<{
    clientId: string;
    mode: 'exclusive' | 'shared';
    run: () => void;
  }>>();
  private seq = 0;

  forClient(clientId: string) {
    return {
      request: async <T,>(
        name: string,
        optionsOrCallback: LockOptions | ((lock: Lock | null) => Promise<T> | T),
        maybeCallback?: (lock: Lock | null) => Promise<T> | T,
      ): Promise<T> => {
        const opts: LockOptions = typeof optionsOrCallback === 'function' ? {} : optionsOrCallback;
        const cb = (typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback)!;
        const mode: 'exclusive' | 'shared' = opts.mode ?? 'exclusive';

        const canGrant = (): boolean => {
          const entry = this.held.get(name);
          if (!entry || entry.holders.size === 0) return true;
          return mode === 'shared' && entry.mode === 'shared' && (this.queues.get(name)?.length ?? 0) === 0;
        };

        const grant = async (): Promise<T> => {
          const token = { clientId, id: ++this.seq };
          let entry = this.held.get(name);
          if (!entry) {
            entry = { mode, holders: new Set() };
            this.held.set(name, entry);
          }
          entry.mode = mode;
          entry.holders.add(token);
          try {
            return await cb({ name, mode } as Lock);
          } finally {
            entry.holders.delete(token);
            if (entry.holders.size === 0) this.held.delete(name);
            this.drain(name);
          }
        };

        if (opts.ifAvailable) {
          if (!canGrant()) return cb(null);
          return grant();
        }

        if (canGrant()) return grant();
        return new Promise<T>((resolve, reject) => {
          const queue = this.queues.get(name) ?? [];
          queue.push({
            clientId,
            mode,
            run: () => { void grant().then(resolve, reject); },
          });
          this.queues.set(name, queue);
        });
      },
      query: async () => {
        const held: Array<{ name: string; mode: 'exclusive' | 'shared'; clientId: string }> = [];
        for (const [name, entry] of this.held) {
          for (const holder of entry.holders) {
            held.push({ name, mode: entry.mode, clientId: holder.clientId });
          }
        }
        return { held, pending: [] };
      },
    };
  }

  private drain(name: string): void {
    const queue = this.queues.get(name);
    while (queue && queue.length > 0) {
      const head = queue[0]!;
      const entry = this.held.get(name);
      if (!entry || entry.holders.size === 0) {
        queue.shift();
        head.run();
        if (head.mode === 'exclusive') return;
      } else if (entry.mode === 'shared' && head.mode === 'shared') {
        queue.shift();
        head.run();
      } else {
        return;
      }
    }
    if (queue && queue.length === 0) this.queues.delete(name);
  }
}

async function flushLocks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  syncOpenProjectPhotoLocks(new Set());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('projectPhotoOpenLock (two tabs on one document)', () => {
  it('refuses a peer tab write while this tab holds the open lock, but allows the same tab to write', async () => {
    const manager = new MultiTabLockManager();
    const tabALocks = manager.forClient('tab-a');
    const tabBLocks = manager.forClient('tab-b');

    vi.stubGlobal('navigator', { locks: tabALocks });
    syncOpenProjectPhotoLocks(new Set([projectPhotoLockKey('proj-1', 'photo-1')]));
    await flushLocks();
    expect(isProjectPhotoOpenInThisTab('proj-1', 'photo-1')).toBe(true);

    // Same tab (clientId 'tab-a') is allowed to commit its own write.
    const ownWrite = vi.fn(async () => 'own-ok');
    expect(await withProjectPhotoWrite('proj-1', 'photo-1', ownWrite)).toBe('own-ok');
    expect(ownWrite).toHaveBeenCalledTimes(1);

    // Peer tab (clientId 'tab-b') is refused with 'open-in-other-tab' and never executes run().
    vi.stubGlobal('navigator', { locks: tabBLocks });
    const peerWrite = vi.fn(async () => 'peer-ok');
    expect(await withProjectPhotoWrite('proj-1', 'photo-1', peerWrite)).toBe('open-in-other-tab');
    expect(peerWrite).not.toHaveBeenCalled();

    // Once tab A closes the photo, tab B's write succeeds.
    vi.stubGlobal('navigator', { locks: tabALocks });
    syncOpenProjectPhotoLocks(new Set());
    await flushLocks();
    expect(isProjectPhotoOpenInThisTab('proj-1', 'photo-1')).toBe(false);

    vi.stubGlobal('navigator', { locks: tabBLocks });
    expect(await withProjectPhotoWrite('proj-1', 'photo-1', peerWrite)).toBe('peer-ok');
    expect(peerWrite).toHaveBeenCalledTimes(1);
  });

  it('refuses a concurrent writer immediately with editor-busy until the first writer finishes', async () => {
    const manager = new MultiTabLockManager();
    const tabALocks = manager.forClient('tab-a');
    const tabBLocks = manager.forClient('tab-b');

    let releaseWrite = null as (() => void) | null;
    const writeGate = new Promise<void>((resolve) => { releaseWrite = resolve; });
    let enteredWrite = null as (() => void) | null;
    const insideWrite = new Promise<void>((resolve) => { enteredWrite = resolve; });

    vi.stubGlobal('navigator', { locks: tabALocks });
    const firstWrite = withProjectPhotoWrite('proj-1', 'photo-1', async () => {
      enteredWrite?.();
      await writeGate;
      return 'first-committed';
    });
    await insideWrite;

    vi.stubGlobal('navigator', { locks: tabBLocks });
    const secondRun = vi.fn(async () => 'second-committed');
    expect(await withProjectPhotoWrite('proj-1', 'photo-1', secondRun)).toBe('editor-busy');
    expect(secondRun).not.toHaveBeenCalled();

    releaseWrite?.();
    await expect(firstWrite).resolves.toBe('first-committed');

    expect(await withProjectPhotoWrite('proj-1', 'photo-1', secondRun)).toBe('second-committed');
    expect(secondRun).toHaveBeenCalledTimes(1);
  });

  it('hands off opening presence to synced open-tab locks with zero gap and ref-counts overlapping opens', async () => {
    const manager = new MultiTabLockManager();
    const tabALocks = manager.forClient('tab-a');
    const tabBLocks = manager.forClient('tab-b');
    const key = projectPhotoLockKey('proj-1', 'photo-1');

    vi.stubGlobal('navigator', { locks: tabALocks });
    const releaseFirst = await acquireOpeningProjectPhotoPresence('proj-1', 'photo-1');
    const releaseSecond = await acquireOpeningProjectPhotoPresence('proj-1', 'photo-1');
    try {
      expect(isProjectPhotoOpenInThisTab('proj-1', 'photo-1')).toBe(true);

      // Calling the first release twice is idempotent and leaves the second opener holding presence.
      releaseFirst();
      releaseFirst();
      expect(isProjectPhotoOpenInThisTab('proj-1', 'photo-1')).toBe(true);

      vi.stubGlobal('navigator', { locks: tabBLocks });
      const peerWrite = vi.fn(async () => 'peer-ok');
      expect(await withProjectPhotoWrite('proj-1', 'photo-1', peerWrite)).toBe('open-in-other-tab');

      // Tab A links the opened tab before releasing the last opening token: no gap in protection.
      vi.stubGlobal('navigator', { locks: tabALocks });
      syncOpenProjectPhotoLocks(new Set([key]));
      releaseSecond();
      await flushLocks();
      expect(isProjectPhotoOpenInThisTab('proj-1', 'photo-1')).toBe(true);

      vi.stubGlobal('navigator', { locks: tabBLocks });
      expect(await withProjectPhotoWrite('proj-1', 'photo-1', peerWrite)).toBe('open-in-other-tab');
      expect(peerWrite).not.toHaveBeenCalled();

      // Closing the linked tab drops the shared lock so the peer can now write.
      vi.stubGlobal('navigator', { locks: tabALocks });
      syncOpenProjectPhotoLocks(new Set());
      await flushLocks();

      vi.stubGlobal('navigator', { locks: tabBLocks });
      expect(await withProjectPhotoWrite('proj-1', 'photo-1', peerWrite)).toBe('peer-ok');
      expect(peerWrite).toHaveBeenCalledTimes(1);
    } finally {
      releaseFirst();
      releaseSecond();
    }
  });

  it('releases only the closed photo lock when multiple photos are open in one tab', async () => {
    const manager = new MultiTabLockManager();
    const tabALocks = manager.forClient('tab-a');
    const tabBLocks = manager.forClient('tab-b');
    const key1 = projectPhotoLockKey('proj-1', 'photo-1');
    const key2 = projectPhotoLockKey('proj-1', 'photo-2');

    vi.stubGlobal('navigator', { locks: tabALocks });
    syncOpenProjectPhotoLocks(new Set([key1, key2]));
    await flushLocks();

    // Close photo-1 while keeping photo-2 open.
    syncOpenProjectPhotoLocks(new Set([key2]));
    await flushLocks();

    vi.stubGlobal('navigator', { locks: tabBLocks });
    expect(await withProjectPhotoWrite('proj-1', 'photo-1', async () => 'p1-ok')).toBe('p1-ok');
    expect(await withProjectPhotoWrite('proj-1', 'photo-2', async () => 'p2-ok')).toBe('open-in-other-tab');
  });
});
