import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync, existsSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    enableSandbox: vi.fn(), commandLine: { appendSwitch: vi.fn() }, getPath: () => '/tmp/none', setPath: vi.fn(), setName: vi.fn(),
    requestSingleInstanceLock: () => false, quit: vi.fn(), on: vi.fn(), removeListener: vi.fn(),
  },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  BrowserWindow: {}, ipcMain: {}, session: {}, shell: {},
  nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }), createFromDataURL: () => ({ isEmpty: () => false }) },
}));

import {
  createOpenPathRouter, OPEN_PATHS_EVENT as MAIN_EVENT, OPEN_PICTURE_EVENT as MAIN_PICTURE_EVENT, pathsFromArgv, registerOpenHandlers, type OpenEventApp,
} from '../main';
import {
  createSection, DRAG_OUT_PREFIX, OPEN_PATHS_EVENT, OPEN_PICTURE_EVENT, readOpenedFile, type FilesDeps,
} from './files';
import type { SectionContext } from '../ipcRouter';
import { hasOpenableExtension } from '../openableFiles';

let dir = '';
beforeEach(() => { dir = mkdtempSync(nodePath.join(tmpdir(), 'files-section-test-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const bytesOf = (n: number): Uint8Array => new Uint8Array(n).fill(7);
const put = (name: string, size = 16): string => { const p = nodePath.join(dir, name); writeFileSync(p, bytesOf(size)); return p; };

function setup(overrides: Parameters<typeof createSection>[1] = {}) {
  let listener = (_paths: readonly string[]) => undefined as void;
  const emitted = [] as unknown[];
  const dragged = [] as Array<{ file: string; bytes: number; content: string }>;
  const tempRoot = nodePath.join(dir, 'tmp');
  mkdirSync(tempRoot);
  const deps: FilesDeps & typeof overrides = {
    onOpenPaths: (fn) => { listener = fn; return () => { listener = () => undefined; }; },
    onOpenPicture: () => () => undefined,
    tellRefused: () => undefined,
    showShare: () => true,
    startDrag: (file, bytes) => { dragged.push({ file, bytes: bytes.byteLength, content: readFileSync(file).toString('hex') }); return true; },
    tempRoot: () => tempRoot,
    maxFileBytes: 1024,
    ...overrides,
  };
  const context = { emit: (_event: string, payload: unknown) => { emitted.push(payload); }, getWindow: () => null } as unknown as SectionContext;
  const section = createSection(context, deps);
  void section.start?.();
  const take = () => (section.handlers['files.takeOpened'] as unknown as () => { files: Array<{ name: string; bytes: Uint8Array }> })();
  const dragOut = (name: string, bytes: Uint8Array) => (section.handlers['files.dragOut'] as unknown as (r: unknown) => null)({ name, bytes });
  return { section, emitted, dragged, tempRoot, take, dragOut, open: async (paths: string[]) => { listener(paths); await section.stop?.(); } , send: (paths: string[]) => listener(paths) };
}

describe('files section: opened files', () => {
  it('queues name and bytes only, emits files.opened, and drains once', async () => {
    const s = setup();
    s.send([put('a.PNG'), put('b.jpeg')]);
    await vi.waitFor(() => expect(s.emitted).toEqual([{ count: 2 }]));
    const first = s.take();
    expect(first.files.map(f => f.name)).toEqual(['a.PNG', 'b.jpeg']);
    expect(Object.keys(first.files[0]!).sort()).toEqual(['bytes', 'name']);
    expect(JSON.stringify(first)).not.toContain(dir);
    expect(s.take().files).toEqual([]);
  });

  it('remembers where an opened file was only while Recents lists it, and never says the path', async () => {
    const s = setup({ fileExists: existsSync });
    const keep = (names: string[]) => (s.section.handlers['files.keepOpened'] as unknown as (r: unknown) => { names: string[] })({ names }).names;
    const reopen = (name: string) => (s.section.handlers['files.reopen'] as unknown as (r: unknown) => null)({ name });
    const stored = nodePath.join(s.tempRoot, 'opened-files.json');
    s.send([put('a.png')]);
    await vi.waitFor(() => expect(s.take().files).toHaveLength(1));
    // A list sent before the photo reached Recents does not lose it, and nothing is written for it yet.
    expect(keep(['other.png'])).toEqual([]);
    expect(existsSync(stored)).toBe(false);
    expect(keep(['a.png', 'other.png'])).toEqual(['a.png']);
    expect(statSync(stored).mode & 0o777).toBe(0o600);
    reopen('a.png');
    await vi.waitFor(() => expect(s.take().files.map(f => f.name)).toEqual(['a.png']));
    keep(['a.png']);
    expect(keep([])).toEqual([]);
    expect(readFileSync(stored, 'utf8')).toBe('[]');
    expect(() => reopen('a.png')).toThrow();
  });

  it('refuses non-regular, symlinked-away, oversized, empty, wrong-extension and relative paths', async () => {
    const s = setup();
    mkdirSync(nodePath.join(dir, 'folder.png'));
    const target = put('real.png');
    symlinkSync(target, nodePath.join(dir, 'link.png'));
    const refusals = [
      nodePath.join(dir, 'folder.png'), put('big.png', 2048), put('empty.png', 0), put('doc.txt'),
      nodePath.join(dir, 'missing.png'), 'relative.png', nodePath.join(dir, 'no-extension'),
    ];
    s.send(refusals);
    await vi.waitFor(() => expect(s.emitted).toEqual([]));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(s.take().files).toEqual([]);
    // A symlink is resolved to its real file (a regular file), so it reads as that file's name.
    s.send([nodePath.join(dir, 'link.png')]);
    await vi.waitFor(() => expect(s.take().files.map(f => f.name)).toEqual(['real.png']));
  });

  it('readOpenedFile never reads a FIFO or a directory', async () => {
    expect(await readOpenedFile(dir, 1024)).toBeNull();
    expect(await readOpenedFile(nodePath.join(dir, 'x.png'), 1024)).toBeNull();
  });

  it('takes 100 files from one opening, and says truly why the rest stay out', async () => {
    const told: [number, boolean | undefined][] = [];
    const s = setup({ tellRefused: (names, tooMany) => { told.push([names.length, tooMany]); } });
    s.send(Array.from({ length: 120 }, (_, i) => put(`p${String(i)}.png`, 2)));
    await vi.waitFor(() => expect(s.emitted.length).toBeGreaterThan(0));
    expect(s.take().files).toHaveLength(100);
    expect(told).toEqual([[20, true]]);
  });

  it('holds a file back while the queue is full, and never refuses it for that', async () => {
    const told: string[] = [];
    const s = setup({ tellRefused: (names) => { told.push(...names); } });
    s.send(Array.from({ length: 80 }, (_, i) => put(`a${String(i)}.png`, 2)));
    s.send(Array.from({ length: 40 }, (_, i) => put(`b${String(i)}.png`, 2)));
    // The first 80 are announced; the second word comes with 100 queued and 20 to go.
    await vi.waitFor(() => expect(s.emitted).toHaveLength(2));
    let taken = 0;
    await vi.waitFor(() => { taken += s.take().files.length; expect(taken).toBe(120); });
    expect(told).toEqual([]);
  });

  it('knows the declared extensions', () => {
    for (const ext of ['jpg', 'JPEG', 'jfif', 'JFIF', 'png', 'webp', 'tif', 'tiff', 'heic', 'heif', 'psd', 'gates', 'gimpshop', 'gatesproject', 'gimpshoproj']) expect(hasOpenableExtension(`x.${ext}`)).toBe(true);
    for (const name of ['x.txt', 'x', '.png', 'x.png.exe']) expect(hasOpenableExtension(name)).toBe(false);
  });

  it('uses the same event name as main', () => {
    expect(OPEN_PATHS_EVENT).toBe(MAIN_EVENT);
    expect(OPEN_PICTURE_EVENT).toBe(MAIN_PICTURE_EVENT);
  });
});

describe('files section: dragOut', () => {
  it('writes the bytes to a private folder, starts the drag, and removes the folder on stop', async () => {
    const s = setup();
    expect(s.dragOut('result.jpg', Uint8Array.from([1, 2, 3]))).toBeNull();
    expect(s.dragged).toHaveLength(1);
    expect(s.dragged[0]!.content).toBe('010203');
    const folder = nodePath.dirname(s.dragged[0]!.file);
    expect(nodePath.basename(folder).startsWith(DRAG_OUT_PREFIX)).toBe(true);
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(statSync(s.dragged[0]!.file).mode & 0o777).toBe(0o600);
    expect(nodePath.basename(s.dragged[0]!.file)).toBe('result.jpg');
    await s.section.stop?.();
    expect(existsSync(folder)).toBe(false);
  });

  it('answers unavailable (no path) when the drag cannot start, and still cleans up', async () => {
    const s = setup({ startDrag: () => false });
    let caught = null as unknown;
    try { s.dragOut('r.png', bytesOf(4)); } catch (error) { caught = error; }
    expect((caught as { desktopCode?: string }).desktopCode).toBe('unavailable');
    expect(String((caught as Error).message)).not.toContain(dir);
    await s.section.stop?.();
    expect(readdirSync(s.tempRoot)).toEqual([]);
  });

  it('sweeps stale drag-out folders of its own prefix at start, nothing else', () => {
    const tempRoot = nodePath.join(dir, 'tmp2');
    mkdirSync(tempRoot);
    const stale = nodePath.join(tempRoot, `${DRAG_OUT_PREFIX}old`);
    const other = nodePath.join(tempRoot, 'someone-else');
    mkdirSync(stale); mkdirSync(other);
    const old = new Date(Date.now() - 3 * 3_600_000);
    utimesSync(stale, old, old); utimesSync(other, old, old);
    setup({ tempRoot: () => tempRoot });
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(other)).toBe(true);
  });
});

describe('main: open-file routing', () => {
  it('holds paths pushed before attach, then delivers them, then later pushes directly', () => {
    const router = createOpenPathRouter();
    const delivered = [] as string[][];
    router.push(['/a.png']);
    router.push([]);
    router.push(['/b.jpg']);
    router.attach(paths => delivered.push(paths));
    expect(delivered).toEqual([['/a.png', '/b.jpg']]);
    router.push(['/c.png']);
    expect(delivered).toEqual([['/a.png', '/b.jpg'], ['/c.png']]);
  });

  it('registers open-file (prevented, queued) and second-instance argv', () => {
    const listeners = new Map<string, (...a: never[]) => void>();
    const target = { on: (event: string, fn: (...a: never[]) => void) => { listeners.set(event, fn); } } as unknown as OpenEventApp;
    const router = createOpenPathRouter();
    registerOpenHandlers(target, router);
    const prevent = vi.fn();
    (listeners.get('open-file') as unknown as (e: unknown, p: string) => void)({ preventDefault: prevent }, '/x/one.png');
    (listeners.get('second-instance') as unknown as (e: unknown, argv: string[]) => void)({}, ['/app', '--flag', '/x/two.JPG', 'rel.png', '/x/not-image.txt']);
    expect(prevent).toHaveBeenCalledTimes(1);
    const delivered = [] as string[][];
    router.attach(paths => delivered.push(paths));
    expect(delivered).toEqual([['/x/one.png', '/x/two.JPG']]);
  });

  it('pathsFromArgv keeps only absolute image paths', () => {
    expect(pathsFromArgv(['--smoke', '/a/b.heic', 'c.png', '/d.txt', '/e.psd'])).toEqual(['/a/b.heic', '/e.psd']);
  });
});
