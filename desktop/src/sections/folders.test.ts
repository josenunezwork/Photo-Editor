// The `folders` section against real temporary folders (real symlinks, a real recursive watch) and,
// for the storm cases, a scripted watcher with fake timers. Electron is mocked. Nothing outside
// os.tmpdir() is touched, and no reply ever carries an absolute path.

import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, watch as fsWatch, writeFileSync } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const openedPaths: string[] = [];
const fsFaults = { linkCode: null as string | null, afterOpen: null as ((path: string) => void) | null };
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  const open = (async (...args: Parameters<typeof real.open>) => {
    openedPaths.push(String(args[0]));
    const handle = await real.open(...args);
    fsFaults.afterOpen?.(String(args[0]));
    return handle;
  }) as typeof real.open;
  const link = (async (...args: Parameters<typeof real.link>) => {
    if (fsFaults.linkCode !== null) throw Object.assign(new Error('no links'), { code: fsFaults.linkCode });
    return real.link(...args);
  }) as typeof real.link;
  return { ...real, default: { ...real, open, link }, open, link };
});
vi.mock('electron', () => ({ dialog: { showOpenDialog: vi.fn() }, shell: { showItemInFolder: vi.fn() } }));

import { createGrantStore, FolderError, GRANTS_FILE_NAME, type GrantStore } from '../folderGrants';
import { createRoute, type AppWindowLike, type InvokeEventLike } from '../ipcRouter';
import {
  createFoldersSection,
  ensureParents,
  foldersSmoke,
  listEntries,
  listEntriesReport,
  openForRead,
  readInside,
  relativeWatchName,
  WATCH_MAX_NAMES_PER_EVENT,
  WATCH_WINDOW_MS,
  writeInside,
  type FoldersDeps,
  type FoldersSection,
  type WatchFactory,
} from './folders';

let base = '';
let root = '';
let store: GrantStore;

beforeEach(() => {
  base = realpathSync(mkdtempSync(nodePath.join(tmpdir(), 'gimpshop-folders-test-')));
  if (/hold-?out|held-?out/iu.test(base)) throw new Error('refused path');
  root = nodePath.join(base, 'photos');
  mkdirSync(nodePath.join(base, 'userData'));
  mkdirSync(nodePath.join(base, 'home'));
  mkdirSync(root);
  store = createGrantStore({
    userDataPath: nodePath.join(base, 'userData'),
    homeDir: nodePath.join(base, 'home'),
    engineDataPath: nodePath.join(base, 'home', 'engine'),
  });
});

afterEach(() => {
  vi.useRealTimers();
  if (base.startsWith(realpathSync(tmpdir()))) rmSync(base, { recursive: true, force: true });
});

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    return error instanceof FolderError ? error.desktopCode : 'uncoded';
  }
}

async function grantRecord() {
  return store.get((await store.add(root)).id);
}

function makeSection(overrides: Partial<FoldersDeps> = {}): { section: FoldersSection; emitted: Array<{ grantId: string; paths: readonly string[] }>; window: AppWindowLike & { closeHandlers: Array<() => void> } } {
  const emitted: Array<{ grantId: string; paths: readonly string[] }> = [];
  const closeHandlers: Array<() => void> = [];
  const window = {
    webContents: { mainFrame: { url: '' }, send: () => undefined, isDestroyed: () => false },
    isDestroyed: () => false,
    isMinimized: () => false,
    restore: () => undefined,
    show: () => undefined,
    focus: () => undefined,
    once: (_event: string, fn: () => void) => { closeHandlers.push(fn); },
    closeHandlers,
  };
  const section = createFoldersSection({
    store,
    showOpenDialog: async () => ({ canceled: false, filePaths: [root] }),
    showItemInFolder: () => undefined,
    watch: (path, onName) => {
      return fsWatch(path, { recursive: true, encoding: 'utf8', persistent: false }, (_t, name) => onName(typeof name === 'string' ? name : null));
    },
    maxReadBytes: 1024,
    emit: (_event, payload) => { emitted.push(payload as { grantId: string; paths: readonly string[] }); },
    getWindow: () => window,
    ...overrides,
  });
  return { section, emitted, window };
}

describe('entries', () => {
  it('walks breadth first within the depth and file caps, never following symlinks', async () => {
    mkdirSync(nodePath.join(root, 'a', 'b', 'c'), { recursive: true });
    writeFileSync(nodePath.join(root, 'top.jpg'), '1234');
    writeFileSync(nodePath.join(root, 'a', 'one.jpg'), '1');
    writeFileSync(nodePath.join(root, 'a', 'b', 'two.jpg'), '1');
    writeFileSync(nodePath.join(root, 'a', 'b', 'c', 'three.jpg'), '1');
    mkdirSync(nodePath.join(base, 'outside'));
    writeFileSync(nodePath.join(base, 'outside', 'secret.jpg'), 's');
    symlinkSync(nodePath.join(base, 'outside'), nodePath.join(root, 'linkdir'));
    symlinkSync(nodePath.join(base, 'outside', 'secret.jpg'), nodePath.join(root, 'link.jpg'));
    const grant = await grantRecord();

    const depth0 = await listEntries(grant, 0, 100);
    expect(depth0.map(entry => entry.path)).toEqual(['a', 'top.jpg']);
    expect(depth0[1]).toMatchObject({ kind: 'file', size: 4 });
    const depth1 = await listEntries(grant, 1, 100);
    expect(depth1.map(entry => entry.path)).toEqual(['a', 'top.jpg', 'a/b', 'a/one.jpg']);
    const all = await listEntries(grant, 6, 100);
    expect(all.map(entry => entry.path)).toContain('a/b/c/three.jpg');
    expect(all.some(entry => entry.path.includes('link') || entry.path.includes('secret'))).toBe(false);
    expect(await listEntries(grant, 6, 3)).toHaveLength(3);
  });

  it('lists an excluded subfolder as itself but never walks or counts what is inside it, keeping siblings', async () => {
    mkdirSync(nodePath.join(root, 'GIMPshop output', 'nested'), { recursive: true });
    mkdirSync(nodePath.join(root, 'GIMPshop output old'));
    for (let i = 0; i < 6; i += 1) writeFileSync(nodePath.join(root, `in-${i}.jpg`), 'i');
    for (let i = 0; i < 6; i += 1) writeFileSync(nodePath.join(root, 'GIMPshop output', `out-${i}.png`), 'o');
    writeFileSync(nodePath.join(root, 'GIMPshop output', 'nested', 'deep.png'), 'd');
    writeFileSync(nodePath.join(root, 'GIMPshop output old', 'keep.jpg'), 'k');
    const grant = await grantRecord();

    // Without exclude, the cap of 10 is saturated by root entries plus output subfolder entries.
    expect(await listEntries(grant, 3, 10)).toHaveLength(10);

    const readdirSpy = vi.spyOn(nodeFs, 'readdir');
    try {
      const listed = await listEntries(grant, 3, 10, 'GIMPshop output');
      const paths = listed.map(entry => entry.path);
      // 6 inputs + the excluded folder itself + sibling folder + 1 file in it = 9 entries (below cap of 10).
      expect(paths).toHaveLength(9);
      expect(listed).toContainEqual(expect.objectContaining({ path: 'GIMPshop output', kind: 'folder' }));
      expect(paths).toContain('GIMPshop output old');
      expect(paths).toContain('GIMPshop output old/keep.jpg');
      expect(paths.some(path => path.startsWith('GIMPshop output/'))).toBe(false);
      // The excluded subfolder itself is never passed to readdir.
      const readDirs = readdirSpy.mock.calls.map(args => String(args[0]));
      expect(readDirs.some(dir => dir.endsWith(`${nodePath.sep}GIMPshop output`))).toBe(false);
    } finally {
      readdirSpy.mockRestore();
    }
    // Only the exact path is excluded: a nested folder of the same name, or one differing in case, is walked.
    expect(await listEntries(grant, 3, 10, 'gimpshop output')).toHaveLength(10);
    expect(await listEntries(grant, 3, 10, 'nested/GIMPshop output')).toHaveLength(10);
  });

  it('answers denied for an unreadable root folder instead of 0 files', async () => {
    writeFileSync(nodePath.join(root, 'photo.jpg'), 'p');
    const grant = await grantRecord();
    const { section, window } = makeSection();
    const route = createRoute({ getWindow: () => window, sections: { names: ['window', 'folders'], sections: new Map([['folders', section]]) } });
    const frame = { url: 'gimpshop://app/index.html', parent: null };
    (window.webContents as { mainFrame: unknown }).mainFrame = frame;
    const event: InvokeEventLike = { sender: window.webContents, senderFrame: frame };

    chmodSync(root, 0o000);
    try {
      expect(await codeOf(listEntriesReport(grant, 2, 100))).toBe('denied');
      expect(await route('folders.entries', event, { grantId: grant.id, maxDepth: 2, maxFiles: 100 })).toEqual({ ok: false, code: 'denied' });
      expect(await route('folders.entries', event, { grantId: grant.id, maxDepth: 2, maxFiles: 100, report: true })).toEqual({ ok: false, code: 'denied' });
    } finally {
      chmodSync(root, 0o700);
    }
    // Restored permissions list the photo again.
    expect(await route('folders.entries', event, { grantId: grant.id, maxDepth: 2, maxFiles: 100, report: true }))
      .toEqual({ ok: true, value: { entries: [expect.objectContaining({ path: 'photo.jpg', kind: 'file' })], unreadableFolders: 0, truncated: false } });
  });

  it('counts unreadable subfolders below the root and reports exact vs cut at maxFiles', async () => {
    mkdirSync(nodePath.join(root, 'locked'));
    mkdirSync(nodePath.join(root, 'open'));
    writeFileSync(nodePath.join(root, 'locked', 'hidden.jpg'), 'h');
    writeFileSync(nodePath.join(root, 'open', 'visible.jpg'), 'v');
    writeFileSync(nodePath.join(root, 'top.jpg'), 't');
    const grant = await grantRecord();
    const { section, window } = makeSection();
    const route = createRoute({ getWindow: () => window, sections: { names: ['window', 'folders'], sections: new Map([['folders', section]]) } });
    const frame = { url: 'gimpshop://app/index.html', parent: null };
    (window.webContents as { mainFrame: unknown }).mainFrame = frame;
    const event: InvokeEventLike = { sender: window.webContents, senderFrame: frame };

    chmodSync(nodePath.join(root, 'locked'), 0o000);
    try {
      // 4 entries total: locked, open, top.jpg, open/visible.jpg.
      const exact = await route('folders.entries', event, { grantId: grant.id, maxDepth: 2, maxFiles: 4, report: true });
      expect(exact).toEqual({
        ok: true,
        value: {
          entries: [
            expect.objectContaining({ path: 'locked', kind: 'folder' }),
            expect.objectContaining({ path: 'open', kind: 'folder' }),
            expect.objectContaining({ path: 'top.jpg', kind: 'file' }),
            expect.objectContaining({ path: 'open/visible.jpg', kind: 'file' }),
          ],
          unreadableFolders: 1,
          truncated: false,
        },
      });
      // Cap of 3 leaves open/visible.jpg unseen -> truncated: true.
      const cut = await route('folders.entries', event, { grantId: grant.id, maxDepth: 2, maxFiles: 3, report: true });
      expect(cut).toEqual({
        ok: true,
        value: {
          entries: [
            expect.objectContaining({ path: 'locked', kind: 'folder' }),
            expect.objectContaining({ path: 'open', kind: 'folder' }),
            expect.objectContaining({ path: 'top.jpg', kind: 'file' }),
          ],
          unreadableFolders: 1,
          truncated: true,
        },
      });
    } finally {
      chmodSync(nodePath.join(root, 'locked'), 0o700);
    }
    // Symlinks and excluded folder contents never falsely mark the walk truncated at an exact cap.
    mkdirSync(nodePath.join(root, 'GIMPshop output'));
    writeFileSync(nodePath.join(root, 'GIMPshop output', 'done.jpg'), 'd');
    symlinkSync(nodePath.join(root, 'top.jpg'), nodePath.join(root, 'alias.jpg'));
    // Root has: GIMPshop output (excluded), locked, open, top.jpg + locked/hidden.jpg + open/visible.jpg = 6 entries.
    const exactWithExclude = await listEntriesReport(grant, 2, 6, 'GIMPshop output');
    expect(exactWithExclude.entries).toHaveLength(6);
    expect(exactWithExclude.truncated).toBe(false);
    expect(exactWithExclude.unreadableFolders).toBe(0);
  });

  it('reports a damaged linked-folders list instead of answering no linked folders', async () => {
    const grantsFile = nodePath.join(base, 'userData', GRANTS_FILE_NAME);
    writeFileSync(grantsFile, '{"version":1,"grants":[{"id":"broken"');
    const damagedStore = createGrantStore({
      userDataPath: nodePath.join(base, 'userData'),
      homeDir: nodePath.join(base, 'home'),
      engineDataPath: nodePath.join(base, 'home', 'engine'),
    });
    const { section, window } = makeSection({ store: damagedStore });
    const route = createRoute({ getWindow: () => window, sections: { names: ['window', 'folders'], sections: new Map([['folders', section]]) } });
    const frame = { url: 'gimpshop://app/index.html', parent: null };
    (window.webContents as { mainFrame: unknown }).mainFrame = frame;
    const event: InvokeEventLike = { sender: window.webContents, senderFrame: frame };

    expect(await route('folders.grants', event, {})).toEqual({ ok: false, code: 'damaged' });
    expect(await route('folders.entries', event, { grantId: 'a'.repeat(32), maxDepth: 2, maxFiles: 10, report: true }))
      .toEqual({ ok: false, code: 'damaged' });
    // Picking a folder moves the damaged file aside and restores a valid grants list.
    const picked = await route('folders.pick', event, {}) as { ok: true; value: { id: string; name: string } };
    expect(picked.ok).toBe(true);
    expect(await route('folders.grants', event, {})).toEqual({ ok: true, value: [picked.value] });
    expect(readdirSync(nodePath.join(base, 'userData')).some(name => name.startsWith(`${GRANTS_FILE_NAME}.corrupt-`))).toBe(true);
  });
});

describe('read', () => {
  it('reads inside, refuses over the cap, a symlink and an escape', async () => {
    writeFileSync(nodePath.join(root, 'small.txt'), 'hello');
    writeFileSync(nodePath.join(root, 'big.bin'), Buffer.alloc(2048));
    writeFileSync(nodePath.join(base, 'secret.txt'), 'secret');
    symlinkSync(nodePath.join(base, 'secret.txt'), nodePath.join(root, 'link.txt'));
    const grant = await grantRecord();
    expect(Buffer.from(await readInside(grant, 'small.txt', 1024)).toString()).toBe('hello');
    expect(await codeOf(readInside(grant, 'big.bin', 1024))).toBe('too-large');
    expect(await codeOf(readInside(grant, 'link.txt', 1024))).toBe('denied');
    expect(await codeOf(readInside(grant, '../secret.txt', 1024))).toBe('bad-request');
    expect(await codeOf(readInside(grant, 'missing.txt', 1024))).toBe('not-found');
  });

  it('opens with O_NOFOLLOW: a symlink swapped in after the check is refused at open', async () => {
    writeFileSync(nodePath.join(base, 'secret.txt'), 'secret');
    const swapped = nodePath.join(root, 'swapped.txt');
    symlinkSync(nodePath.join(base, 'secret.txt'), swapped);
    expect(await codeOf(openForRead(swapped))).toBe('denied');
    writeFileSync(nodePath.join(root, 'plain.txt'), 'p');
    const handle = await openForRead(nodePath.join(root, 'plain.txt'));
    await handle.close();
  });
});

describe('special files (fix round 1)', () => {
  function makeFifo(path: string): void {
    execFileSync('mkfifo', [path]);
  }
  async function settlesWithin<T>(promise: Promise<T>, ms: number): Promise<string> {
    const timeout = new Promise<string>(resolve => setTimeout(() => resolve('hung'), ms));
    return Promise.race([codeOf(promise), timeout]);
  }

  it('refuses a FIFO leaf for read and reveal instead of blocking in open()', async () => {
    makeFifo(nodePath.join(root, 'pipe'));
    const grant = await grantRecord();
    expect(await settlesWithin(readInside(grant, 'pipe', 1024), 1500)).toBe('bad-request');
    expect(await codeOf(writeInside(grant, 'pipe', new Uint8Array([1]), { replace: true }))).toBe('bad-request');
    const { section } = makeSection();
    const id = (await store.list())[0]!.id;
    expect(await codeOf(Promise.resolve(section.handlers['folders.reveal']!({ grantId: id, path: 'pipe' })))).toBe('bad-request');
  });

  it('openForRead never blocks on a FIFO swapped in after the check', async () => {
    const fifo = nodePath.join(root, 'late-pipe');
    makeFifo(fifo);
    const opened = openForRead(fifo).then(async (handle) => { await handle.close(); });
    expect(await settlesWithin(opened, 1500)).not.toBe('hung');
  });
});

describe('write', () => {
  it('is exclusive by default and refuses outside the root', async () => {
    const grant = await grantRecord();
    await writeInside(grant, 'out.jpg', new Uint8Array([1, 2, 3]));
    expect([...readFileSync(nodePath.join(root, 'out.jpg'))]).toEqual([1, 2, 3]);
    expect(await codeOf(writeInside(grant, 'out.jpg', new Uint8Array([9])))).toBe('exists');
    expect([...readFileSync(nodePath.join(root, 'out.jpg'))]).toEqual([1, 2, 3]);
    expect(await codeOf(writeInside(grant, '../escape.jpg', new Uint8Array([9])))).toBe('bad-request');
    mkdirSync(nodePath.join(base, 'elsewhere'));
    symlinkSync(nodePath.join(base, 'elsewhere'), nodePath.join(root, 'linkdir'));
    expect(await codeOf(writeInside(grant, 'linkdir/escape.jpg', new Uint8Array([9])))).toBe('denied');
    symlinkSync(nodePath.join(base, 'elsewhere', 'target.jpg'), nodePath.join(root, 'dangling.jpg'));
    expect(await codeOf(writeInside(grant, 'dangling.jpg', new Uint8Array([9]), { replace: true }))).toBe('denied');
    expect(readdirSync(nodePath.join(base, 'elsewhere'))).toEqual([]);
    expect(await codeOf(writeInside(grant, 'no-such-folder/a.jpg', new Uint8Array([9])))).toBe('not-found');
  });

  it('a failed exclusive write leaves nothing under the name, so a retry succeeds', async () => {
    const grant = await grantRecord();
    const probe = await nodeFs.open(nodePath.join(base, 'probe'), 'w');
    const proto = Object.getPrototypeOf(probe) as { write: (...args: unknown[]) => Promise<unknown> };
    await probe.close();
    const original = proto.write;
    const spy = vi.spyOn(proto, 'write').mockImplementation(async function (this: nodeFs.FileHandle, ...args: unknown[]) {
      await original.call(this, (args[0] as Uint8Array).subarray(0, 4), 0, 4);
      throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
    });
    try {
      expect(await codeOf(writeInside(grant, 'export.jpg', new Uint8Array(1000).fill(7)))).toBe('failed');
    } finally {
      spy.mockRestore();
    }
    expect(readdirSync(root)).toEqual([]);
    await writeInside(grant, 'export.jpg', new Uint8Array([1, 2]));
    expect([...readFileSync(nodePath.join(root, 'export.jpg'))]).toEqual([1, 2]);
    expect(readdirSync(root)).toEqual(['export.jpg']);
  });

  it('on a volume without hard links, writes exclusively under the name and removes a failed part', async () => {
    const grant = await grantRecord();
    fsFaults.linkCode = 'ENOTSUP';
    try {
      await writeInside(grant, 'a.jpg', new Uint8Array([1, 2, 3]));
      expect([...readFileSync(nodePath.join(root, 'a.jpg'))]).toEqual([1, 2, 3]);
      expect(await codeOf(writeInside(grant, 'a.jpg', new Uint8Array([9])))).toBe('exists');
      const probe = await nodeFs.open(nodePath.join(base, 'probe2'), 'w');
      const proto = Object.getPrototypeOf(probe) as { write: (...args: unknown[]) => Promise<unknown> };
      await probe.close();
      const original = proto.write;
      let calls = 0;
      // The temp write succeeds; the direct write under the name fails after 4 bytes.
      const spy = vi.spyOn(proto, 'write').mockImplementation(async function (this: nodeFs.FileHandle, ...args: unknown[]) {
        calls += 1;
        if (calls === 1) return original.apply(this, args);
        await original.call(this, (args[0] as Uint8Array).subarray(0, 4), 0, 4);
        throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
      });
      try {
        expect(await codeOf(writeInside(grant, 'b.jpg', new Uint8Array(1000)))).toBe('failed');
      } finally {
        spy.mockRestore();
      }
      expect(readdirSync(root)).toEqual(['a.jpg']);
    } finally {
      fsFaults.linkCode = null;
    }
  });

  it('temp names stay within 255 UTF-8 bytes and never split a character (byte-limited volumes)', async () => {
    // APFS counts characters, so the overflow shows only on byte-limited volumes (ext4/SMB, many
    // FUSE mounts); assert on the names opened instead of on this Mac's filesystem.
    const grant = await grantRecord();
    const leaves = [`${'日'.repeat(80)}.jpg`, `${'a'.repeat(199)}😀😀.jpg`];
    for (const leaf of leaves) writeFileSync(nodePath.join(root, leaf), 'old');
    openedPaths.length = 0;
    for (const leaf of leaves) await writeInside(grant, leaf, new Uint8Array([5]), { replace: true });
    await writeInside(grant, `${'é'.repeat(120)}.png`, new Uint8Array([6]));
    const temps = openedPaths.map(path => nodePath.basename(path)).filter(name => name.endsWith('.gimpshop-tmp'));
    expect(temps.length).toBeGreaterThanOrEqual(2);
    for (const name of temps) {
      expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
      expect(/[\uD800-\uDFFF]/u.test(name)).toBe(false); // no lone surrogate (UTF-8 encodes it as U+FFFD)
    }
    for (const leaf of leaves) expect([...readFileSync(nodePath.join(root, leaf))]).toEqual([5]);
    expect(readdirSync(root).filter(name => name.endsWith('.gimpshop-tmp'))).toEqual([]);
  });

  it('replace writes a temp file and renames it: old or new, never a part, no temp left', async () => {
    const grant = await grantRecord();
    writeFileSync(nodePath.join(root, 'r.jpg'), 'old');
    const reads: string[] = [];
    const big = new Uint8Array(4 * 1024 * 1024).fill(110);
    const writing = writeInside(grant, 'r.jpg', big, { replace: true });
    for (let i = 0; i < 20; i += 1) reads.push(await nodeFs.readFile(nodePath.join(root, 'r.jpg'), 'latin1'));
    await writing;
    for (const text of reads) expect(text === 'old' || text.length === big.byteLength).toBe(true);
    expect(readFileSync(nodePath.join(root, 'r.jpg')).byteLength).toBe(big.byteLength);
    expect(readdirSync(root)).toEqual(['r.jpg']);
  });
});

/** The inode of a file, which each replacing write changes; 0 while it is missing. */
function inodeOf(path: string): number {
  return statSync(path, { throwIfNoEntry: false })?.ino ?? 0;
}

async function fileEventsDelivered(): Promise<boolean> {
  const probe = mkdtempSync(nodePath.join(base, 'probe-'));
  return new Promise<boolean>((resolve) => {
    const watcher = fsWatch(probe, { persistent: false }, () => { watcher.close(); resolve(true); });
    setTimeout(() => writeFileSync(nodePath.join(probe, 'p'), 'p'), 50);
    setTimeout(() => { watcher.close(); resolve(false); }, 1000);
  });
}

describe('watch', () => {
  function scripted(): { factory: WatchFactory; fire: (name: string | null) => void; closed: () => number } {
    let listener: ((name: string | null) => void) | null = null;
    let closes = 0;
    return {
      factory: (_root, onName) => { listener = onName; return { close: () => { closes += 1; }, on: () => undefined }; },
      fire: name => listener?.(name),
      closed: () => closes,
    };
  }

  it('debounces a 5,000-write storm into few events of at most 500 relative names', async () => {
    vi.useFakeTimers();
    const watcher = scripted();
    const { section, emitted } = makeSection({ watch: watcher.factory });
    const grant = await store.add(root);
    await section.handlers['folders.watch']!({ grantId: grant.id });
    for (let i = 0; i < 5000; i += 1) watcher.fire(`export/photo-${i}.jpg`);
    watcher.fire(null);
    watcher.fire('../escape.jpg');
    expect(emitted).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(WATCH_WINDOW_MS);
    expect(emitted).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(WATCH_WINDOW_MS * 20);
    expect(emitted).toHaveLength(10);
    const names = emitted.flatMap(event => event.paths);
    expect(new Set(names).size).toBe(5000);
    for (const event of emitted) {
      expect(event.grantId).toBe(grant.id);
      expect(event.paths.length).toBeLessThanOrEqual(WATCH_MAX_NAMES_PER_EVENT);
    }
    expect(names.every(name => !name.startsWith('/') && !name.includes('..'))).toBe(true);
    // The same names again within one window coalesce.
    watcher.fire('a.jpg');
    watcher.fire('a.jpg');
    await vi.advanceTimersByTimeAsync(WATCH_WINDOW_MS);
    expect(emitted.at(-1)?.paths).toEqual(['a.jpg']);
  });

  it('closes on unwatch, on forget, when the window closes and when its page is gone; a second watch is a no-op', async () => {
    const watcher = scripted();
    const { section, window } = makeSection({ watch: watcher.factory });
    const grant = await store.add(root);
    await section.handlers['folders.watch']!({ grantId: grant.id });
    await section.handlers['folders.watch']!({ grantId: grant.id });
    expect(section.watching()).toEqual([grant.id]);
    await section.handlers['folders.unwatch']!({ grantId: grant.id });
    expect(section.watching()).toEqual([]);
    expect(watcher.closed()).toBe(1);
    await section.handlers['folders.watch']!({ grantId: grant.id });
    for (const handler of window.closeHandlers) handler();
    expect(section.watching()).toEqual([]);
    expect(watcher.closed()).toBe(2);
    await section.handlers['folders.watch']!({ grantId: grant.id });
    section.pageGone?.();
    expect(watcher.closed()).toBe(3);
    await section.handlers['folders.watch']!({ grantId: grant.id });
    await section.handlers['folders.forget']!({ grantId: grant.id });
    expect(section.watching()).toEqual([]);
  });

  it('keeps the app alive between watch and unwatch, names the grant (never its path), and not after stop', async () => {
    const watcher = scripted();
    const { section } = makeSection({ watch: watcher.factory });
    const grant = await store.add(root);
    expect(section.keepsAppAlive?.()).toBeNull();
    expect(section.watchedFolderName?.()).toBeNull();
    await section.handlers['folders.watch']!({ grantId: grant.id });
    expect(section.keepsAppAlive?.()).toBe('watch');
    expect(section.watchedFolderName?.()).toBe(grant.name);
    expect(section.watchedFolderName?.()).not.toContain('/');
    await section.handlers['folders.unwatch']!({ grantId: grant.id });
    expect(section.keepsAppAlive?.()).toBeNull();
    await section.handlers['folders.watch']!({ grantId: grant.id });
    expect(section.keepsAppAlive?.()).toBe('watch');
    await section.stop?.();
    expect(section.keepsAppAlive?.()).toBeNull();
  });

  it('reports real changes as relative names', async (context) => {
    // Some sandboxes deliver no file events at all; the real watch is then proven by the Electron smoke.
    if (!(await fileEventsDelivered())) context.skip();
    const { section } = makeSection();
    const grant = await store.add(root);
    mkdirSync(nodePath.join(root, 'sub'));
    const seen = new Promise<readonly string[]>((resolve) => {
      const off = section.onEmit((_id, paths) => { if (paths.some(path => path.endsWith('new.jpg'))) { off(); resolve(paths); } });
    });
    await section.handlers['folders.watch']!({ grantId: grant.id });
    await new Promise(resolve => setTimeout(resolve, 150));
    writeFileSync(nodePath.join(root, 'sub', 'new.jpg'), 'n');
    const paths = await seen;
    expect(paths).toContain('sub/new.jpg');
    expect(paths.every(path => !path.includes(base))).toBe(true);
    await section.stop?.();
    expect(section.watching()).toEqual([]);
  }, 10_000);

  it('drops names the contract would refuse', () => {
    expect(relativeWatchName('a/b.jpg')).toBe('a/b.jpg');
    expect(relativeWatchName('../x')).toBeNull();
    expect(relativeWatchName('')).toBeNull();
    expect(relativeWatchName(null)).toBeNull();
  });
});

describe('the section through the IPC router', () => {
  it('answers every channel with codes only and never an absolute path', async () => {
    const shown: string[] = [];
    const { section, window } = makeSection({ showItemInFolder: path => { shown.push(path); } });
    writeFileSync(nodePath.join(root, 'a.txt'), 'a');
    const route = createRoute({ getWindow: () => window, sections: { names: ['window', 'folders'], sections: new Map([['folders', section]]) } });
    const frame = { url: 'gimpshop://app/index.html', parent: null };
    (window.webContents as { mainFrame: unknown }).mainFrame = frame;
    const event: InvokeEventLike = { sender: window.webContents, senderFrame: frame };
    const replies: unknown[] = [];
    const call = async (channel: string, payload: unknown): Promise<unknown> => {
      const reply = await route(channel, event, payload);
      replies.push(reply);
      return reply;
    };

    const picked = await call('folders.pick', {}) as { ok: true; value: { id: string; name: string } };
    expect(picked).toEqual({ ok: true, value: { id: picked.value.id, name: 'photos' } });
    const grantId = picked.value.id;
    await call('folders.grants', {});
    await call('folders.entries', { grantId, maxDepth: 2, maxFiles: 10 });
    mkdirSync(nodePath.join(root, 'GIMPshop output'));
    writeFileSync(nodePath.join(root, 'GIMPshop output', 'done.png'), 'd');
    expect(await call('folders.entries', { grantId, maxDepth: 2, maxFiles: 10, exclude: 'GIMPshop output' }))
      .toEqual({ ok: true, value: [
        expect.objectContaining({ path: 'GIMPshop output', kind: 'folder' }),
        expect.objectContaining({ path: 'a.txt', kind: 'file' }),
      ] });
    expect(await call('folders.entries', { grantId, maxDepth: 2, maxFiles: 10, exclude: '../escape' }))
      .toEqual({ ok: false, code: 'bad-request' });
    expect(await call('folders.read', { grantId, path: 'a.txt' })).toMatchObject({ ok: true });
    expect(await call('folders.read', { grantId, path: '../userData/folder-grants.json' })).toEqual({ ok: false, code: 'bad-request' });
    expect(await call('folders.write', { grantId, path: 'b.txt', bytes: new Uint8Array([1]) })).toEqual({ ok: true, value: null });
    expect(await call('folders.write', { grantId, path: 'b.txt', bytes: new Uint8Array([1]) })).toEqual({ ok: false, code: 'exists' });
    expect(await call('folders.read', { grantId: '0'.repeat(32), path: 'a.txt' })).toEqual({ ok: false, code: 'not-found' });
    expect(await call('folders.reveal', { grantId, path: 'a.txt' })).toEqual({ ok: true, value: null });
    expect(await call('folders.reveal', { grantId })).toEqual({ ok: true, value: null });
    expect(shown).toEqual([nodePath.join(root, 'a.txt'), root]);
    await call('folders.watch', { grantId });
    await call('folders.unwatch', { grantId });
    expect(await call('folders.forget', { grantId })).toEqual({ ok: true, value: null });
    expect(readFileSync(nodePath.join(root, 'a.txt'), 'utf8')).toBe('a');
    expect(await call('folders.grants', {})).toEqual({ ok: true, value: [] });

    const text = JSON.stringify(replies, (_key, value: unknown) => (value instanceof Uint8Array ? [...value] : value));
    expect(text).not.toContain(base);
    expect(text).not.toContain(tmpdir());
  });

  it('pick answers cancelled when the dialog is dismissed and denied for a refused root', async () => {
    const cancelled = makeSection({ showOpenDialog: async () => ({ canceled: true, filePaths: [] }) }).section;
    expect(await codeOf(Promise.resolve(cancelled.handlers['folders.pick']!({})))).toBe('cancelled');
    const refused = makeSection({ showOpenDialog: async () => ({ canceled: false, filePaths: [nodePath.join(base, 'userData')] }) }).section;
    expect(await codeOf(Promise.resolve(refused.handlers['folders.pick']!({})))).toBe('denied');
  });

  it('runs the smoke checks green', async () => {
    // A polling stand-in for fs.watch, so the check runs where file events are not delivered.
    const pollingWatch: WatchFactory = (path, onName) => {
      const known = new Set(readdirSync(path));
      const timer = setInterval(() => {
        for (const name of readdirSync(path)) if (!known.has(name)) { known.add(name); onName(name); }
      }, 20);
      return { close: () => clearInterval(timer), on: () => undefined };
    };
    const { section } = makeSection({ watch: pollingWatch });
    const checks = await foldersSmoke(section, store);
    expect(checks).toEqual({ grant: true, read: true, 'refuses-parent': true, watch: true, forget: true });
  }, 10_000);

  it('the smoke still sees a change when the watch starts late, and fails when no event ever comes', async () => {
    // Like macOS: what is written before the watch really starts is never reported.
    const lateWatch: WatchFactory = (path, onName) => {
      let known: number | null = null;
      const changed = (): number => inodeOf(nodePath.join(path, 'b.txt'));
      const start = setTimeout(() => { known = changed(); }, 500);
      const timer = setInterval(() => {
        if (known !== null && changed() !== known) { known = changed(); onName('b.txt'); }
      }, 20);
      return { close: () => { clearTimeout(start); clearInterval(timer); }, on: () => undefined };
    };
    expect((await foldersSmoke(makeSection({ watch: lateWatch }).section, store)).watch).toBe(true);
    const silent: WatchFactory = () => ({ close: () => undefined, on: () => undefined });
    expect(await foldersSmoke(makeSection({ watch: silent }).section, store, 600))
      .toEqual({ grant: true, read: true, 'refuses-parent': true, watch: false, forget: true });
  }, 10_000);
});

describe('replace and gone through the section', () => {
  function routed(overrides: Partial<FoldersDeps> = {}) {
    const { section, window } = makeSection(overrides);
    const route = createRoute({ getWindow: () => window, sections: { names: ['window', 'folders'], sections: new Map([['folders', section]]) } });
    const frame = { url: 'gimpshop://app/index.html', parent: null };
    (window.webContents as { mainFrame: unknown }).mainFrame = frame;
    const event: InvokeEventLike = { sender: window.webContents, senderFrame: frame };
    const replies: unknown[] = [];
    const call = async (channel: string, payload: unknown): Promise<unknown> => {
      const reply = await route(channel, event, payload);
      replies.push(reply);
      return reply;
    };
    const noAbsolutePaths = (): void => {
      const text = JSON.stringify(replies, (_key, value: unknown) => (value instanceof Uint8Array ? [...value] : value));
      expect(text).not.toContain(base);
      expect(text).not.toContain(tmpdir());
    };
    return { call, noAbsolutePaths };
  }

  it('replace: true overwrites the earlier output atomically; anything else is refused', async () => {
    const { call, noAbsolutePaths } = routed();
    const grantId = (await store.add(root)).id;
    expect(await call('folders.write', { grantId, path: 'out.jpg', bytes: new Uint8Array([1]) })).toEqual({ ok: true, value: null });
    expect(await call('folders.write', { grantId, path: 'out.jpg', bytes: new Uint8Array([2]) })).toEqual({ ok: false, code: 'exists' });
    for (const replace of [false, 'true', 1, null]) {
      expect(await call('folders.write', { grantId, path: 'out.jpg', bytes: new Uint8Array([3]), replace })).toEqual({ ok: false, code: 'bad-request' });
    }
    expect([...readFileSync(nodePath.join(root, 'out.jpg'))]).toEqual([1]);
    expect(await call('folders.write', { grantId, path: 'out.jpg', bytes: new Uint8Array([4, 5]), replace: true })).toEqual({ ok: true, value: null });
    expect([...readFileSync(nodePath.join(root, 'out.jpg'))]).toEqual([4, 5]);
    // A new name with replace is simply created.
    expect(await call('folders.write', { grantId, path: 'fresh.jpg', bytes: new Uint8Array([6]), replace: true })).toEqual({ ok: true, value: null });
    expect(readdirSync(root).sort()).toEqual(['fresh.jpg', 'out.jpg']);
    noAbsolutePaths();
  });

  it('replace never follows a symlink leaf, never leaves the root, and a failed replace keeps the old file', async () => {
    const { call, noAbsolutePaths } = routed();
    const grantId = (await store.add(root)).id;
    mkdirSync(nodePath.join(base, 'elsewhere'));
    writeFileSync(nodePath.join(base, 'elsewhere', 'target.jpg'), 'outside');
    symlinkSync(nodePath.join(base, 'elsewhere', 'target.jpg'), nodePath.join(root, 'link.jpg'));
    symlinkSync(nodePath.join(base, 'elsewhere'), nodePath.join(root, 'linkdir'));
    expect(await call('folders.write', { grantId, path: 'link.jpg', bytes: new Uint8Array([9]), replace: true })).toEqual({ ok: false, code: 'denied' });
    expect(await call('folders.write', { grantId, path: 'linkdir/target.jpg', bytes: new Uint8Array([9]), replace: true })).toEqual({ ok: false, code: 'denied' });
    expect(await call('folders.write', { grantId, path: '../elsewhere/target.jpg', bytes: new Uint8Array([9]), replace: true })).toEqual({ ok: false, code: 'bad-request' });
    expect(readFileSync(nodePath.join(base, 'elsewhere', 'target.jpg'), 'utf8')).toBe('outside');
    expect(readdirSync(nodePath.join(base, 'elsewhere'))).toEqual(['target.jpg']);

    writeFileSync(nodePath.join(root, 'keep.jpg'), 'old');
    const probe = await nodeFs.open(nodePath.join(base, 'probe-r'), 'w');
    const proto = Object.getPrototypeOf(probe) as { write: (...args: unknown[]) => Promise<unknown> };
    await probe.close();
    const original = proto.write;
    const spy = vi.spyOn(proto, 'write').mockImplementation(async function (this: nodeFs.FileHandle, ...args: unknown[]) {
      await original.call(this, (args[0] as Uint8Array).subarray(0, 4), 0, 4);
      throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
    });
    try {
      expect(await call('folders.write', { grantId, path: 'keep.jpg', bytes: new Uint8Array(1000).fill(7), replace: true })).toEqual({ ok: false, code: 'failed' });
    } finally {
      spy.mockRestore();
    }
    expect(readFileSync(nodePath.join(root, 'keep.jpg'), 'utf8')).toBe('old');
    expect(readdirSync(root).filter(name => name.endsWith('.gimpshop-tmp'))).toEqual([]);
    noAbsolutePaths();
  });

  it('replace refuses a parent swapped for a link after the temp file opened (TOCTOU)', async () => {
    const { call } = routed();
    const grantId = (await store.add(root)).id;
    mkdirSync(nodePath.join(root, 'sub'));
    writeFileSync(nodePath.join(root, 'sub', 'a.jpg'), 'old');
    mkdirSync(nodePath.join(base, 'elsewhere'));
    let swaps = 0;
    fsFaults.afterOpen = (path) => {
      if (!path.endsWith('.gimpshop-tmp') || swaps > 0) return;
      swaps += 1;
      renameSync(nodePath.join(root, 'sub'), nodePath.join(root, 'sub-moved'));
      symlinkSync(nodePath.join(base, 'elsewhere'), nodePath.join(root, 'sub'));
    };
    try {
      expect(await call('folders.write', { grantId, path: 'sub/a.jpg', bytes: new Uint8Array([9]), replace: true })).toEqual({ ok: false, code: 'denied' });
    } finally {
      fsFaults.afterOpen = null;
    }
    expect(swaps).toBe(1);
    expect(readdirSync(nodePath.join(base, 'elsewhere'))).toEqual([]);
    expect(readFileSync(nodePath.join(root, 'sub-moved', 'a.jpg'), 'utf8')).toBe('old');
  });

  it('answers gone after the granted folder is moved or deleted, and never re-creates it', async () => {
    const shown: string[] = [];
    const { call, noAbsolutePaths } = routed({ showItemInFolder: path => { shown.push(path); } });
    writeFileSync(nodePath.join(root, 'a.txt'), 'a');
    const grantId = (await store.add(root)).id;
    // A missing file in a live folder is still not-found, and an unknown grant id too.
    expect(await call('folders.read', { grantId, path: 'missing.txt' })).toEqual({ ok: false, code: 'not-found' });
    expect(await call('folders.read', { grantId: '0'.repeat(32), path: 'a.txt' })).toEqual({ ok: false, code: 'not-found' });

    renameSync(root, nodePath.join(base, 'photos-moved'));
    const gone = { ok: false, code: 'gone' };
    expect(await call('folders.entries', { grantId, maxDepth: 2, maxFiles: 10 })).toEqual(gone);
    expect(await call('folders.read', { grantId, path: 'a.txt' })).toEqual(gone);
    expect(await call('folders.write', { grantId, path: 'b.txt', bytes: new Uint8Array([1]) })).toEqual(gone);
    expect(await call('folders.write', { grantId, path: 'a.txt', bytes: new Uint8Array([1]), replace: true })).toEqual(gone);
    expect(await call('folders.reveal', { grantId })).toEqual(gone);
    expect(await call('folders.reveal', { grantId, path: 'a.txt' })).toEqual(gone);
    expect(await call('folders.watch', { grantId })).toEqual(gone);
    expect(shown).toEqual([]);
    expect(readdirSync(base).includes('photos')).toBe(false);
    expect(readFileSync(nodePath.join(base, 'photos-moved', 'a.txt'), 'utf8')).toBe('a');

    // A file put where the folder was is not the granted folder: still gone.
    writeFileSync(root, 'not a folder');
    expect(await call('folders.read', { grantId, path: 'a.txt' })).toEqual(gone);
    rmSync(root);

    // Unwatch and forget never touch the folder, so a gone grant can still be dropped.
    expect(await call('folders.unwatch', { grantId })).toEqual({ ok: true, value: null });
    expect(await call('folders.forget', { grantId })).toEqual({ ok: true, value: null });
    expect(await call('folders.grants', {})).toEqual({ ok: true, value: [] });
    noAbsolutePaths();
  });

  it('answers gone when the folder vanishes during the call', async () => {
    const { call } = routed();
    mkdirSync(nodePath.join(root, 'sub'));
    const grantId = (await store.add(root)).id;
    fsFaults.afterOpen = (path) => {
      if (path.endsWith('.gimpshop-tmp')) renameSync(root, nodePath.join(base, 'photos-moved'));
    };
    try {
      expect(await call('folders.write', { grantId, path: 'sub/a.jpg', bytes: new Uint8Array([1]), replace: true })).toEqual({ ok: false, code: 'gone' });
    } finally {
      fsFaults.afterOpen = null;
    }
    expect(await call('folders.read', { grantId, path: 'sub/a.jpg' })).toEqual({ ok: false, code: 'gone' });
  });
});

describe('createParents', () => {
  function routedCall() {
    const { section, window } = makeSection();
    const route = createRoute({ getWindow: () => window, sections: { names: ['window', 'folders'], sections: new Map([['folders', section]]) } });
    const frame = { url: 'gimpshop://app/index.html', parent: null };
    (window.webContents as { mainFrame: unknown }).mainFrame = frame;
    const event: InvokeEventLike = { sender: window.webContents, senderFrame: frame };
    return (channel: string, payload: unknown): Promise<unknown> => route(channel, event, payload);
  }

  /** Every name under `base` (the grant root and the folders beside it), symlinks not followed. */
  function tree(): string[] {
    const out: string[] = [];
    const walk = (folder: string, prefix: string): void => {
      for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const relative = `${prefix}${entry.name}`;
        out.push(`${relative}${entry.isDirectory() ? '/' : entry.isSymbolicLink() ? '@' : ''}`);
        if (entry.isDirectory()) walk(nodePath.join(folder, entry.name), `${relative}/`);
      }
    };
    walk(base, '');
    return out;
  }

  it('writes a nested path into new folders with createParents, and refuses it without (today\'s not-found)', async () => {
    const call = routedCall();
    const grantId = (await store.add(root)).id;
    const before = tree();
    expect(await call('folders.write', { grantId, path: 'a/b/c.png', bytes: new Uint8Array([1, 2]) })).toEqual({ ok: false, code: 'not-found' });
    expect(tree()).toEqual(before);
    expect(await call('folders.write', { grantId, path: 'a/b/c.png', bytes: new Uint8Array([1, 2]), createParents: true })).toEqual({ ok: true, value: null });
    expect([...readFileSync(nodePath.join(root, 'a', 'b', 'c.png'))]).toEqual([1, 2]);
    // Existing folders are reused; exclusive still means exclusive.
    expect(await call('folders.write', { grantId, path: 'a/b/d.png', bytes: new Uint8Array([3]), createParents: true })).toEqual({ ok: true, value: null });
    expect(await call('folders.write', { grantId, path: 'a/b/c.png', bytes: new Uint8Array([9]), createParents: true })).toEqual({ ok: false, code: 'exists' });
    expect(readdirSync(nodePath.join(root, 'a', 'b')).sort()).toEqual(['c.png', 'd.png']);
  });

  it('replace and createParents together write into a new folder, then replace there', async () => {
    const call = routedCall();
    const grantId = (await store.add(root)).id;
    expect(await call('folders.write', { grantId, path: 'out/x/r.png', bytes: new Uint8Array([1]), replace: true, createParents: true })).toEqual({ ok: true, value: null });
    expect(await call('folders.write', { grantId, path: 'out/x/r.png', bytes: new Uint8Array([2, 3]), replace: true, createParents: true })).toEqual({ ok: true, value: null });
    expect([...readFileSync(nodePath.join(root, 'out', 'x', 'r.png'))]).toEqual([2, 3]);
    expect(readdirSync(nodePath.join(root, 'out', 'x'))).toEqual(['r.png']);
  });

  it('a symlinked folder inside the grant that points outside it is denied and makes nothing', async () => {
    const call = routedCall();
    const outside = nodePath.join(base, 'outside');
    mkdirSync(outside);
    symlinkSync(outside, nodePath.join(root, 'escape'));
    const grantId = (await store.add(root)).id;
    const before = tree();
    expect(await call('folders.write', { grantId, path: 'escape/new/c.png', bytes: new Uint8Array([1]), createParents: true })).toEqual({ ok: false, code: 'denied' });
    expect(await call('folders.write', { grantId, path: 'escape/c.png', bytes: new Uint8Array([1]), createParents: true })).toEqual({ ok: false, code: 'denied' });
    expect(tree()).toEqual(before);
    expect(readdirSync(outside)).toEqual([]);
  });

  it('a symlinked folder that stays inside the grant is followed, as for a plain write', async () => {
    const call = routedCall();
    mkdirSync(nodePath.join(root, 'real'));
    symlinkSync(nodePath.join(root, 'real'), nodePath.join(root, 'alias'));
    const grantId = (await store.add(root)).id;
    expect(await call('folders.write', { grantId, path: 'alias/n/c.png', bytes: new Uint8Array([4]), createParents: true })).toEqual({ ok: true, value: null });
    expect([...readFileSync(nodePath.join(root, 'real', 'n', 'c.png'))]).toEqual([4]);
  });

  it('a .. component is refused at the parser and in the section, and makes nothing', async () => {
    const call = routedCall();
    const grant = await grantRecord();
    const before = tree();
    expect(await call('folders.write', { grantId: grant.id, path: 'a/../../up/c.png', bytes: new Uint8Array([1]), createParents: true })).toEqual({ ok: false, code: 'bad-request' });
    expect(await codeOf(ensureParents(grant, 'a/../../up/c.png'))).toBe('bad-request');
    expect(await codeOf(ensureParents(grant, '../up/c.png'))).toBe('bad-request');
    expect(await codeOf(ensureParents(grant, '/abs/c.png'))).toBe('bad-request');
    expect(tree()).toEqual(before);
  });

  it('a component that is an existing file is refused and makes nothing', async () => {
    const call = routedCall();
    mkdirSync(nodePath.join(root, 'a'));
    writeFileSync(nodePath.join(root, 'a', 'file'), 'x');
    const grantId = (await store.add(root)).id;
    const before = tree();
    expect(await call('folders.write', { grantId, path: 'a/file/b/c.png', bytes: new Uint8Array([1]), createParents: true })).toEqual({ ok: false, code: 'bad-request' });
    expect(await call('folders.write', { grantId, path: 'a/file/c.png', bytes: new Uint8Array([1]), createParents: true })).toEqual({ ok: false, code: 'bad-request' });
    expect(tree()).toEqual(before);
    expect(readFileSync(nodePath.join(root, 'a', 'file'), 'utf8')).toBe('x');
  });

  it('a dangling symlink as a component is denied and makes nothing', async () => {
    const call = routedCall();
    symlinkSync(nodePath.join(base, 'nowhere'), nodePath.join(root, 'dangling'));
    const grantId = (await store.add(root)).id;
    const before = tree();
    expect(await call('folders.write', { grantId, path: 'dangling/c.png', bytes: new Uint8Array([1]), createParents: true })).toEqual({ ok: false, code: 'denied' });
    expect(tree()).toEqual(before);
  });

  it('createParents is only the literal true', async () => {
    const call = routedCall();
    const grantId = (await store.add(root)).id;
    for (const createParents of [false, 'true', 1, null]) {
      expect(await call('folders.write', { grantId, path: 'n/c.png', bytes: new Uint8Array([1]), createParents })).toEqual({ ok: false, code: 'bad-request' });
    }
    expect(readdirSync(root)).toEqual([]);
  });
});
