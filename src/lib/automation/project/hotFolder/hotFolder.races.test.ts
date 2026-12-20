import { describe, expect, it, vi } from 'vitest';

import type { DesktopFolderEntry, DesktopReply } from '@/lib/platform/host/desktopBridgeContract';
import {
  createHotFolder,
  hotFolderOutputName,
  type HotFolderConfig,
  type HotFolderDeps,
  type HotFolderRunResult,
} from './hotFolder';
import { HOT_FOLDER_LEDGER_FILE } from './hotFolderLedger';

const GRANT = '0123456789abcdef0123456789abcdef';
const SUB = 'GIMPshop output';

function ok<T>(value: T): DesktopReply<T> {
  return { ok: true, value };
}

function config(): HotFolderConfig {
  return { grantId: GRANT, grantName: 'Studio', projectId: 'proj-1', methodId: 'look-1', outputSubfolder: SUB };
}

class FakeWatchFolder {
  readonly files = new Map<string, { bytes: Uint8Array; modified: number }>();
  hasOutputDir = true;
  watching = false;
  unwatchCalls = 0;
  watchGate: (() => void) | null = null;
  blockNextWatch = false;
  readonly listeners = new Set<(change: { grantId: string; paths: readonly string[] }) => void>();

  addFile(path: string, bytes: Uint8Array, modified = 1_000): void {
    this.files.set(path, { bytes, modified });
  }

  asSection(): HotFolderDeps['folders'] {
    return {
      entries: async () => {
        const list: DesktopFolderEntry[] = [];
        if (this.hasOutputDir) list.push({ path: SUB, kind: 'folder', size: 0, modified: 1_000 });
        for (const [path, info] of this.files) {
          list.push({ path, kind: 'file', size: info.bytes.byteLength, modified: info.modified });
        }
        return ok(list);
      },
      read: async ({ path }) => {
        const info = this.files.get(path);
        return info ? ok(info.bytes) : { ok: false, code: 'not-found' };
      },
      write: async ({ path, bytes, replace }) => {
        if (!this.hasOutputDir && path.startsWith(`${SUB}/`)) return { ok: false, code: 'not-found' };
        if (!replace && this.files.has(path)) return { ok: false, code: 'exists' };
        this.files.set(path, { bytes: new Uint8Array(bytes), modified: 2_000 });
        return ok(null);
      },
      watch: async () => {
        if (this.blockNextWatch) {
          this.blockNextWatch = false;
          await new Promise<void>((resolve) => { this.watchGate = resolve; });
        }
        this.watching = true;
        return ok(null);
      },
      unwatch: async () => {
        this.unwatchCalls += 1;
        this.watching = false;
        return ok(null);
      },
      onChanged: (listener) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
      },
    };
  }
}

describe('hotFolder — real race defects on pause during start / runLook', () => {
  // DEFECT (hotFolder.ts:505-507):
  // When `pause()` runs while `folders.watch({ grantId })` is still awaiting, `pause()` calls
  // `folders.unwatch()` BEFORE `watch()` resolves. When `watch()` resolves `{ ok: true }`, line 507
  // returns early (`if (!running) return;`) without calling `folders.unwatch({ grantId })`,
  // leaking an active OS folder watcher even though the hot folder is paused.
  it.fails('calls folders.unwatch when pause() interrupts an in-flight folders.watch() during start()', async () => {
    const fake = new FakeWatchFolder();
    fake.blockNextWatch = true;
    let scheduled: (() => void) | null = null;
    const hf = createHotFolder(config(), {
      folders: fake.asSection(),
      isIngestable: (name) => name.endsWith('.jpg'),
      addPhoto: async () => ({ kind: 'added', documentId: 'doc-1', head: 'h1' }),
      runLook: async () => 'started',
      photoHead: () => 'h1',
      exportPhoto: async () => null,
      schedule: (run) => { scheduled = run; return () => { scheduled = null; }; },
    });

    const startPromise = hf.start();
    // Wait until `start()` has loaded the ledger and is awaiting `folders.watch()`.
    await vi.waitFor(() => expect(fake.watchGate).not.toBeNull());

    const pausePromise = hf.pause();
    await pausePromise;
    expect(hf.status().kind).toBe('paused');

    // Now the in-flight `folders.watch()` settles as ok.
    fake.watchGate!();
    await startPromise;

    // The hot folder is paused, so it must not leave the OS watcher active.
    expect(fake.watching).toBe(false);
    expect(scheduled).toBeNull();
  });

  // DEFECT (hotFolder.ts:450-455):
  // If `pause()` arrives while `deps.runLook(...)` is awaiting and `runLook` returns `'started'`,
  // line 452 returns immediately (`if (!running) return;`) without marking `submitted: true` or
  // persisting the ledger (unlike `addPhoto` at line 444). On resume, `hotFolder` submits the Look
  // a second time for the same photo and cannot collect a Keep from the first run.
  it.fails('records submitted=true when pause() arrives while runLook() is awaiting and resolves "started"', async () => {
    const fake = new FakeWatchFolder();
    fake.addFile('shoe.jpg', new Uint8Array([1, 2, 3]), 1_000);
    let releaseRunLook: ((result: HotFolderRunResult) => void) | null = null;
    const runLookCalls: string[][] = [];
    const scheduled: Array<() => void> = [];

    const hf = createHotFolder(config(), {
      folders: fake.asSection(),
      isIngestable: (name) => name.endsWith('.jpg'),
      addPhoto: async () => ({ kind: 'added', documentId: 'doc-1', head: 'h1' }),
      runLook: async (ids) => {
        runLookCalls.push([...ids]);
        if (runLookCalls.length === 1) {
          return await new Promise<HotFolderRunResult>((resolve) => { releaseRunLook = resolve; });
        }
        return 'started';
      },
      photoHead: () => 'h1',
      exportPhoto: async () => null,
      schedule: (run) => {
        scheduled.push(run);
        return () => undefined;
      },
    });

    // Pass 1 sees shoe.jpg; pass 2 confirms it stayed put, adds it, and calls runLook.
    await hf.start();
    const pass2 = scheduled.shift()!;
    pass2();
    await vi.waitFor(() => expect(releaseRunLook).not.toBeNull());

    // User pauses while runLook is in flight; runLook finishes and reports `'started'`.
    const pausePromise = hf.pause();
    releaseRunLook!('started');
    await pausePromise;

    // Resume: shoe.jpg was already submitted, so runLook must NOT be called a second time.
    await hf.start();
    while (scheduled.length > 0) {
      scheduled.shift()!();
      await hf.idle();
    }

    expect(runLookCalls).toEqual([['doc-1']]);
    expect(hf.pendingKeptIds().has('doc-1')).toBe(true);
  });
});

describe('hotFolder — uncovered edge cases (output names, damaged ledger, resume after pause)', () => {
  it('validates output subfolder names against unsafe characters, dot-prefixes, and Windows reserved names', () => {
    expect(hotFolderOutputName('GIMPshop output')).toBe('GIMPshop output');
    expect(hotFolderOutputName('  Édits 2026  ')).toBe('Édits 2026');
    expect(hotFolderOutputName('')).toBeNull();
    expect(hotFolderOutputName('   ')).toBeNull();
    expect(hotFolderOutputName('.hidden')).toBeNull();
    expect(hotFolderOutputName('sub/dir')).toBeNull();
    expect(hotFolderOutputName('bad:name')).toBeNull();
    expect(hotFolderOutputName('trailing.')).toBeNull();
    expect(hotFolderOutputName('CON')).toBeNull();
    expect(hotFolderOutputName('aux.txt')).toBeNull();
    expect(hotFolderOutputName('lpt1')).toBeNull();
  });

  it('pauses with ledger-damaged without overwriting a corrupt ledger or importing files', async () => {
    const fake = new FakeWatchFolder();
    const corrupt = new TextEncoder().encode('{not valid json');
    fake.addFile(`${SUB}/${HOT_FOLDER_LEDGER_FILE}`, corrupt, 1_000);
    fake.addFile('fresh.jpg', new Uint8Array([9, 8, 7]), 1_000);
    const addPhoto = vi.fn();

    const hf = createHotFolder(config(), {
      folders: fake.asSection(),
      isIngestable: (name) => name.endsWith('.jpg'),
      addPhoto,
      runLook: async () => 'started',
      photoHead: () => null,
      exportPhoto: async () => null,
      schedule: () => () => undefined,
    });

    await hf.start();

    expect(hf.status()).toMatchObject({ kind: 'paused', reason: 'ledger-damaged' });
    expect(addPhoto).not.toHaveBeenCalled();
    // Corrupt ledger bytes remain untouched on disk.
    expect(fake.files.get(`${SUB}/${HOT_FOLDER_LEDGER_FILE}`)?.bytes).toEqual(corrupt);
  });

  it('picks up newly arrived files after pause and resume without re-importing earlier files', async () => {
    const fake = new FakeWatchFolder();
    fake.addFile('first.jpg', new Uint8Array([1, 2, 3]), 1_000);
    const addedNames: string[] = [];
    const scheduled: Array<() => void> = [];

    const hf = createHotFolder(config(), {
      folders: fake.asSection(),
      isIngestable: (name) => name.endsWith('.jpg'),
      addPhoto: async (file) => {
        addedNames.push(file.name);
        return { kind: 'added', documentId: `doc-${addedNames.length}`, head: 'h1' };
      },
      runLook: async () => 'started',
      photoHead: () => 'h1',
      exportPhoto: async () => null,
      schedule: (run) => {
        scheduled.push(run);
        return () => undefined;
      },
    });

    await hf.start();
    scheduled.shift()!();
    await hf.idle();
    expect(addedNames).toEqual(['first.jpg']);

    await hf.pause();
    expect(hf.status().kind).toBe('paused');

    // Second file arrives while paused.
    fake.addFile('second.jpg', new Uint8Array([4, 5, 6]), 2_000);
    scheduled.length = 0;
    await hf.start();
    scheduled.shift()!();
    await hf.idle();

    expect(addedNames).toEqual(['first.jpg', 'second.jpg']);
  });
});
