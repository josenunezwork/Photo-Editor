// The `folders` section against real temporary folders (real symlinks, a real recursive watch) and,
// for the storm cases, a scripted watcher with fake timers. Electron is mocked. Nothing outside
// os.tmpdir() is touched, and no reply ever carries an absolute path.

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, watch as fsWatch, writeFileSync } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ dialog: { showOpenDialog: vi.fn() }, shell: { showItemInFolder: vi.fn() } }));

import { createGrantStore, FolderError, type GrantStore } from '../folderGrants';
import { createRoute, type AppWindowLike, type InvokeEventLike } from '../ipcRouter';
import {
  createFoldersSection,
  foldersSmoke,
  listEntries,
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
    webContents: { mainFrame: {}, send: () => undefined, isDestroyed: () => false },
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

  it('closes on unwatch, on forget and when the window closes; a second watch is a no-op', async () => {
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
    await section.handlers['folders.forget']!({ grantId: grant.id });
    expect(section.watching()).toEqual([]);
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
});
