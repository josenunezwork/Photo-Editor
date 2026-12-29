import { describe, expect, it } from 'vitest';

import { isIngestableFileName } from '@/lib/library/bulkIngest';

import {
  FolderSourceError,
  grantFolderSource,
  handleFolderSource,
  isFolderGone,
  pickFolderSource,
  type FolderSourceRecord,
} from './folderSource';
import { scanOpenableFilesInDirectory } from './fsAccess';
import { DESKTOP_MAX_DEPTH, DESKTOP_MAX_FILES, type DesktopErrorCode, type DesktopFolderEntriesReport, type DesktopFolderEntry } from './host/desktopBridgeContract';
import type { PlatformFoldersSection } from './host/platformHost';

// --- Fake browser directory -------------------------------------------------------------------

function fileHandle(name: string): FileSystemFileHandle {
  const file = new File([name], name);
  return { kind: 'file', name, getFile: () => Promise.resolve(file) } as unknown as FileSystemFileHandle;
}

function dirHandle(name: string, entries: Array<FileSystemFileHandle | FileSystemDirectoryHandle>): FileSystemDirectoryHandle {
  return {
    kind: 'directory',
    name,
    async *values() {
      for (const entry of entries) yield entry;
    },
  } as unknown as FileSystemDirectoryHandle;
}

function fakeDirectory(): FileSystemDirectoryHandle {
  return dirHandle('shoot', [
    fileHandle('b.jpg'),
    fileHandle('notes.txt'),
    dirHandle('sub', [fileHandle('c.png'), dirHandle('deep', [fileHandle('d.webp')]), fileHandle('readme.md')]),
    fileHandle('a.JPG'),
    dirHandle('other', [fileHandle('e.jpeg')]),
  ]);
}

// --- Fake host folders section ----------------------------------------------------------------

type Reply<T> = { ok: true; value: T } | { ok: false; code: DesktopErrorCode };

interface FakeFolders {
  readonly section: PlatformFoldersSection;
  readonly calls: { entries: unknown[]; read: string[]; watch: number; unwatch: number; reveal: unknown[] };
  emit(grantId: string, paths: string[]): void;
  listeners(): number;
}

function fakeFolders(options: {
  entries?: DesktopFolderEntry[];
  entriesReply?: Reply<readonly DesktopFolderEntry[] | DesktopFolderEntriesReport>;
  readCode?: Record<string, DesktopErrorCode>;
  watchReply?: Promise<Reply<undefined>>;
  revealCode?: DesktopErrorCode;
  pickReply?: Reply<{ id: string; name: string }>;
} = {}): FakeFolders {
  const calls = { entries: [] as unknown[], read: [] as string[], watch: 0, unwatch: 0, reveal: [] as unknown[] };
  const listeners = new Set<(change: { grantId: string; paths: readonly string[] }) => void>();
  const ok = <T>(value: T): Promise<Reply<T>> => Promise.resolve({ ok: true, value });
  const fail = (code: DesktopErrorCode) => Promise.resolve({ ok: false as const, code });
  const section = {
    pick: () => Promise.resolve(options.pickReply ?? { ok: false, code: 'cancelled' }),
    grants: () => ok([]),
    entries: (request: unknown) => {
      calls.entries.push(request);
      return Promise.resolve(options.entriesReply ?? { ok: true, value: options.entries ?? [] });
    },
    read: ({ path }: { grantId: string; path: string }) => {
      calls.read.push(path);
      const code = options.readCode?.[path];
      return code ? fail(code) : ok(new TextEncoder().encode(path));
    },
    write: () => ok(undefined),
    reveal: (request: unknown) => {
      calls.reveal.push(request);
      return options.revealCode ? fail(options.revealCode) : ok(undefined);
    },
    watch: () => {
      calls.watch += 1;
      return options.watchReply ?? ok(undefined);
    },
    unwatch: () => {
      calls.unwatch += 1;
      return ok(undefined);
    },
    forget: () => ok(undefined),
    onChanged: (listener: (change: { grantId: string; paths: readonly string[] }) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as PlatformFoldersSection;
  return {
    section,
    calls,
    emit: (grantId, paths) => { for (const listener of [...listeners]) listener({ grantId, paths }); },
    listeners: () => listeners.size,
  };
}

const GRANT: FolderSourceRecord = { kind: 'grant', grantId: 'a1b2c3', name: 'Shoot' };

function entry(path: string, kind: 'file' | 'folder' = 'file'): DesktopFolderEntry {
  return { path, kind, size: kind === 'file' ? 10 : 0, modified: 1_700_000_000_000 };
}

// Breadth first, as the host lists them.
const LISTED: DesktopFolderEntry[] = [
  entry('a.JPG'),
  entry('b.jpg'),
  entry('notes.txt'),
  entry('other', 'folder'),
  entry('sub', 'folder'),
  entry('other/e.jpeg'),
  entry('sub/c.png'),
  entry('sub/deep', 'folder'),
  entry('sub/readme.md'),
];

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

// --- Handle source ----------------------------------------------------------------------------

describe('handleFolderSource', () => {
  it('gives a folder in the order of its names, its own files before its subfolders’', async () => {
    const directory = dirHandle('mugs', [dirHandle('details', [fileHandle('a.jpg')]), ...['mug 10.jpg', 'mug 2.jpg', 'Mug 1.jpg'].map(fileHandle)]);
    const scan = await handleFolderSource(directory).scan({ accept: isIngestableFileName, maxDepth: 6, maxFiles: 50 });
    expect(scan.entries.map(({ path }) => path)).toEqual(['Mug 1.jpg', 'mug 2.jpg', 'mug 10.jpg', 'details/a.jpg']);
  });

  for (const caps of [{ maxDepth: 6, maxFiles: 5000 }, { maxDepth: 2, maxFiles: 5000 }, { maxDepth: 6, maxFiles: 3 }]) {
    it(`scans exactly as scanOpenableFilesInDirectory (${JSON.stringify(caps)})`, async () => {
      const directory = fakeDirectory();
      const expected = await scanOpenableFilesInDirectory(directory, isIngestableFileName, caps);
      const source = handleFolderSource(directory);
      const actual = await source.scan({ ...caps, accept: isIngestableFileName });
      expect(actual.entries.map(e => [e.path, e.file, e.handle])).toEqual(expected.entries.map(e => [e.path, e.file, e.handle]));
      expect(actual.skippedDirectoriesAtMaxDepth).toBe(expected.skippedDirectoriesAtMaxDepth);
      expect(actual.entries.length).toBeGreaterThan(0);
      expect(actual.entries.map(e => e.path)).not.toContain('notes.txt');
    });
  }
});

// --- Grant source -----------------------------------------------------------------------------

describe('grantFolderSource.scan', () => {
  it('lists to the host cap, filters folders and non-ingestable names, and reads each kept file once', async () => {
    const fake = fakeFolders({ entries: LISTED });
    const progress: number[] = [];
    const scan = await grantFolderSource(fake.section, GRANT).scan({
      maxDepth: 2, maxFiles: 100, accept: isIngestableFileName, onProgress: found => progress.push(found),
    });
    expect(fake.calls.entries).toEqual([{ grantId: GRANT.grantId, maxDepth: 1, maxFiles: DESKTOP_MAX_FILES, report: true }]);
    expect(scan.entries.map(e => e.path)).toEqual(['a.JPG', 'b.jpg', 'other/e.jpeg', 'sub/c.png']);
    expect(fake.calls.read).toEqual(['a.JPG', 'b.jpg', 'other/e.jpeg', 'sub/c.png']);
    expect(scan.entries[2]!.file.name).toBe('e.jpeg');
    expect(scan.entries[2]!.file.lastModified).toBe(1_700_000_000_000);
    expect(await scan.entries[2]!.file.text()).toBe('other/e.jpeg');
    expect(scan.entries.every(e => e.handle === null)).toBe(true);
    // `sub/deep` sits at the last listed level: listed, not entered.
    expect(scan.skippedDirectoriesAtMaxDepth).toBe(1);
    expect(progress).toEqual([0, 1, 2, 3, 4]);
  });

  it('clamps the depth to the host range', async () => {
    const fake = fakeFolders();
    const source = grantFolderSource(fake.section, GRANT);
    await source.scan({ maxDepth: 99, maxFiles: 1, accept: () => true });
    await source.scan({ maxDepth: 0, maxFiles: 1, accept: () => true });
    expect(fake.calls.entries.map(r => (r as { maxDepth: number }).maxDepth)).toEqual([DESKTOP_MAX_DEPTH, 0]);
  });

  it('honours maxFiles: reads stop at the cap', async () => {
    const fake = fakeFolders({ entries: LISTED });
    const scan = await grantFolderSource(fake.section, GRANT).scan({ maxDepth: 6, maxFiles: 2, accept: isIngestableFileName });
    expect(scan.entries.map(e => e.path)).toEqual(['a.JPG', 'b.jpg']);
    expect(fake.calls.read).toHaveLength(2);
  });

  it('reads nothing for maxFiles 0', async () => {
    const fake = fakeFolders({ entries: LISTED });
    const scan = await grantFolderSource(fake.section, GRANT).scan({ maxDepth: 6, maxFiles: 0, accept: () => true });
    expect(scan.entries).toEqual([]);
    expect(fake.calls.entries).toHaveLength(0);
  });

  it('stops on an aborted signal before reading', async () => {
    const fake = fakeFolders({ entries: LISTED });
    const controller = new AbortController();
    controller.abort();
    await expect(grantFolderSource(fake.section, GRANT).scan({
      maxDepth: 6, maxFiles: 100, accept: () => true, signal: controller.signal,
    })).rejects.toThrow();
    expect(fake.calls.read).toHaveLength(0);
  });

  it('stops between reads when the signal aborts mid-scan', async () => {
    const fake = fakeFolders({ entries: LISTED });
    const controller = new AbortController();
    await expect(grantFolderSource(fake.section, GRANT).scan({
      maxDepth: 6, maxFiles: 100, accept: isIngestableFileName, signal: controller.signal,
      onProgress: found => { if (found === 1) controller.abort(); },
    })).rejects.toThrow();
    expect(fake.calls.read).toEqual(['a.JPG']);
  });

  it('maps a gone listing to the typed folder-gone state', async () => {
    const fake = fakeFolders({ entriesReply: { ok: false, code: 'gone' } });
    const error = await grantFolderSource(fake.section, GRANT).scan({ maxDepth: 6, maxFiles: 10, accept: () => true })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FolderSourceError);
    expect((error as FolderSourceError).problem).toBe('folder-gone');
    expect(isFolderGone(error)).toBe(true);
  });

  it('maps a gone read to folder-gone and skips a file deleted since the listing', async () => {
    const skipped = fakeFolders({ entries: LISTED, readCode: { 'b.jpg': 'not-found' } });
    const scan = await grantFolderSource(skipped.section, GRANT).scan({ maxDepth: 6, maxFiles: 10, accept: isIngestableFileName });
    expect(scan.entries.map(e => e.path)).toEqual(['a.JPG', 'other/e.jpeg', 'sub/c.png']);

    const gone = fakeFolders({ entries: LISTED, readCode: { 'b.jpg': 'gone' } });
    const error = await grantFolderSource(gone.section, GRANT).scan({ maxDepth: 6, maxFiles: 10, accept: isIngestableFileName })
      .catch((caught: unknown) => caught);
    expect(isFolderGone(error)).toBe(true);
    expect(gone.calls.read).toEqual(['a.JPG', 'b.jpg']);
  });

  it('maps another listing error to a non-gone problem', async () => {
    const fake = fakeFolders({ entriesReply: { ok: false, code: 'denied' } });
    const error = await grantFolderSource(fake.section, GRANT).scan({ maxDepth: 6, maxFiles: 10, accept: () => true })
      .catch((caught: unknown) => caught);
    expect((error as FolderSourceError).problem).toBe('denied');
    expect(isFolderGone(error)).toBe(false);

    const damaged = fakeFolders({ entriesReply: { ok: false, code: 'damaged' } });
    const damagedError = await grantFolderSource(damaged.section, GRANT).scan({ maxDepth: 6, maxFiles: 10, accept: () => true })
      .catch((caught: unknown) => caught);
    expect((damagedError as FolderSourceError).problem).toBe('damaged');
  });

  it('forwards unreadableFolders and truncated from a report reply', async () => {
    const fake = fakeFolders({ entriesReply: { ok: true, value: { entries: LISTED, unreadableFolders: 2, truncated: true } } });
    const scan = await grantFolderSource(fake.section, GRANT).scan({ maxDepth: 2, maxFiles: 100, accept: isIngestableFileName });
    expect(scan.unreadableDirectories).toBe(2);
    expect(scan.truncated).toBe(true);
    expect(scan.entries.map(e => e.path)).toEqual(['a.JPG', 'b.jpg', 'other/e.jpeg', 'sub/c.png']);
  });
});

describe('grantFolderSource.reveal', () => {
  it('reveals the folder or a path inside it', async () => {
    const fake = fakeFolders();
    const source = grantFolderSource(fake.section, GRANT);
    expect(source.record).toBe(GRANT);
    expect(await source.reveal!()).toBe('revealed');
    expect(await source.reveal!('sub/c.png')).toBe('revealed');
    expect(fake.calls.reveal).toEqual([{ grantId: GRANT.grantId }, { grantId: GRANT.grantId, path: 'sub/c.png' }]);
  });

  it('answers folder-gone for a gone grant', async () => {
    const fake = fakeFolders({ revealCode: 'gone' });
    expect(await grantFolderSource(fake.section, GRANT).reveal!()).toBe('folder-gone');
  });
});

// --- Watch reference count --------------------------------------------------------------------

describe('grantFolderSource.watch', () => {
  it('two subscribers share one host watch and one unwatch, after the last unsubscribe', async () => {
    const fake = fakeFolders();
    const first = grantFolderSource(fake.section, GRANT);
    const second = grantFolderSource(fake.section, { ...GRANT });
    const seenA: string[][] = [];
    const seenB: string[][] = [];
    const offA = first.watch!({ onPaths: paths => seenA.push([...paths]) });
    const offB = second.watch!({ onPaths: paths => seenB.push([...paths]) });
    await flush();
    expect(fake.calls.watch).toBe(1);

    fake.emit(GRANT.grantId, ['new.jpg']);
    fake.emit('ffffff', ['elsewhere.jpg']);
    expect(seenA).toEqual([['new.jpg']]);
    expect(seenB).toEqual([['new.jpg']]);

    offA();
    offA();
    await flush();
    expect(fake.calls.unwatch).toBe(0);
    offB();
    await flush();
    expect(fake.calls.unwatch).toBe(1);
    expect(fake.listeners()).toBe(0);

    fake.emit(GRANT.grantId, ['late.jpg']);
    expect(seenB).toEqual([['new.jpg']]);
  });

  it('a new subscriber after the last unsubscribe starts a fresh watch', async () => {
    const fake = fakeFolders();
    const source = grantFolderSource(fake.section, GRANT);
    source.watch!({ onPaths: () => undefined })();
    await flush();
    const off = source.watch!({ onPaths: () => undefined });
    await flush();
    expect([fake.calls.watch, fake.calls.unwatch]).toEqual([2, 1]);
    off();
    await flush();
    expect(fake.calls.unwatch).toBe(2);
  });

  it('a gone watch tells every subscriber, and a late unsubscribe makes no call', async () => {
    const fake = fakeFolders({ watchReply: Promise.resolve({ ok: false, code: 'gone' }) });
    const source = grantFolderSource(fake.section, GRANT);
    let gone = 0;
    const offA = source.watch!({ onPaths: () => undefined, onGone: () => { gone += 1; } });
    const offB = source.watch!({ onPaths: () => undefined, onGone: () => { gone += 1; } });
    await flush();
    expect(gone).toBe(2);
    expect(fake.listeners()).toBe(0);
    offA();
    offB();
    await flush();
    expect([fake.calls.watch, fake.calls.unwatch]).toEqual([1, 0]);
  });

  it('an unsubscribe before a gone reply resolves makes no unwatch call', async () => {
    let answer!: (reply: Reply<undefined>) => void;
    const fake = fakeFolders({ watchReply: new Promise(resolve => { answer = resolve; }) });
    const off = grantFolderSource(fake.section, GRANT).watch!({ onPaths: () => undefined });
    off();
    answer({ ok: false, code: 'gone' });
    await flush();
    expect([fake.calls.watch, fake.calls.unwatch]).toEqual([1, 0]);
    expect(fake.listeners()).toBe(0);
  });
});

// --- Picking ----------------------------------------------------------------------------------

describe('pickFolderSource', () => {
  it('uses the host grant when the host has folders', async () => {
    const fake = fakeFolders({ pickReply: { ok: true, value: { id: 'abc123', name: 'Shoot' } } });
    let browserPicks = 0;
    const source = await pickFolderSource({ folders: fake.section, pickDirectory: () => { browserPicks += 1; return Promise.resolve(null); } });
    expect(source?.record).toEqual({ kind: 'grant', grantId: 'abc123', name: 'Shoot' });
    expect(browserPicks).toBe(0);
  });

  it('answers null when the host picker is cancelled', async () => {
    const fake = fakeFolders();
    expect(await pickFolderSource({ folders: fake.section, pickDirectory: () => Promise.reject(new Error('unused')) })).toBeNull();
  });

  it('uses the browser picker without host folders', async () => {
    const directory = fakeDirectory();
    const source = await pickFolderSource({ folders: null, pickDirectory: () => Promise.resolve(directory) });
    expect(source).toMatchObject({ name: 'shoot', record: null, watch: null });
    expect(await pickFolderSource({ folders: null, pickDirectory: () => Promise.resolve(null) })).toBeNull();
  });

  it('on the web host, never constructs a grant source', async () => {
    const source = await pickFolderSource({ pickDirectory: () => Promise.resolve(fakeDirectory()) });
    expect(source?.record).toBeNull();
  });
});
