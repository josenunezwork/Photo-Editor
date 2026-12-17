// The `files` section: pictures the person opens with the app from Finder, and a result dragged out to
// Finder.
//
// - Opened files: main hands this section absolute paths (`open-file`, or the argv of a second launch)
//   through an `app` event. Each path is resolved with `realpath`, must be a regular file with an image
//   extension, and is read once, size-capped, from an `O_NONBLOCK` descriptor whose `fstat` is checked
//   again. Only `{name, bytes}` is kept, in a queue the renderer drains with `files.takeOpened`; a
//   `files.opened {count}` event says there is something to take. The renderer never sees a path, and
//   opening a file grants nothing else: no folder grant, no watch, no sibling read.
// - `dragOut`: the person's own export bytes go to a private `mkdtemp` folder (mode 0700, a random name,
//   the file mode 0600) and `webContents.startDrag` starts the native drag. The folder is removed when
//   the app quits (and stale ones from a crashed run are swept at start). Nothing leaves the device.
// - `reveal`: "Show in Finder" after a save. Saves are browser-style downloads that main's download
//   policy (windowPolicy.ts) places in Downloads, so this section listens to the session's
//   `will-download` too and records each download's save path when it completes. The renderer names a
//   file by its name only; main reveals the newest recorded path with that name, waiting a moment for a
//   download of that name still in progress, and answers `not-found` for anything else. A path from
//   the renderer is never accepted, and the list holds only this run's completed downloads.
//
// A refusal never carries a path or an error text: an unreadable, oversized, special or unsupported file
// is skipped, and the queue and the reply stay within the contract's counts and byte cap.

import { constants as fsConstants, mkdtempSync, rmSync, writeFileSync, readdirSync, statSync, realpathSync } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { app, nativeImage, session, shell } from 'electron';

import {
  DESKTOP_MAX_OPENED_FILES,
  DESKTOP_MAX_TRANSFER_BYTES,
  isSafeFileName,
  type DesktopNamedFile,
} from '../../../src/lib/platform/host/desktopBridgeContract';
import { DesktopSectionError, type DesktopSection, type SectionContext } from '../ipcRouter';

/** The `app` event main emits with an array of absolute paths (kept equal to main.ts's constant by a test). */
export const OPEN_PATHS_EVENT = 'gimpshop-open-paths';

/** Extensions the packaged app declares and this section accepts, lower case, no dot. */
export const OPENABLE_EXTENSIONS: readonly string[] = Object.freeze(['jpg', 'jpeg', 'png', 'webp', 'tif', 'tiff', 'heic', 'heif', 'psd']);

/** Most bytes one opened file may have. */
export const MAX_OPENED_FILE_BYTES = DESKTOP_MAX_TRANSFER_BYTES;

/** The prefix of every drag-out folder (the stale-folder sweep touches only this prefix). */
export const DRAG_OUT_PREFIX = 'gimpshop-dragout-';
const STALE_DRAG_OUT_MS = 60 * 60_000;

export interface FilesDeps {
  /** Subscribes to the paths main hands over; returns an unsubscribe. */
  readonly onOpenPaths: (listener: (paths: readonly string[]) => void) => () => void;
  /** Starts the native drag of one file; false when the window cannot start it. */
  readonly startDrag: (file: string, bytes: Uint8Array) => boolean;
  /** The folder drag-out folders are made in. */
  readonly tempRoot: () => string;
  readonly maxFileBytes: number;
}

/** Most completed downloads remembered for `files.reveal`; the oldest drops out first. */
export const MAX_REMEMBERED_SAVES = 64;
/** How long `files.reveal` waits for a download of that name that is still in progress. */
export const REVEAL_WAIT_MS = 15_000;

/** The part of Electron's `DownloadItem` the reveal list reads. */
export interface RevealDownloadItem {
  getFilename(): string;
  getSavePath(): string;
  once(event: 'done', listener: (event: unknown, state: string) => void): unknown;
}

export interface RevealDeps {
  /** Subscribes to every download the app's session starts; returns an unsubscribe. */
  readonly onDownload: (listener: (item: RevealDownloadItem) => void) => () => void;
  readonly showItemInFolder: (absolute: string) => void;
  readonly fileExists: (absolute: string) => boolean;
  readonly revealWaitMs: number;
}

interface SavedDownload { readonly name: string; readonly path: string }

/**
 * The downloads this run saved, for `files.reveal`. Only main adds to it (from `will-download`), and a
 * lookup by name answers one of those recorded paths or null; a renderer-supplied path never enters.
 */
export function createSavedDownloads(deps: Pick<RevealDeps, 'fileExists' | 'revealWaitMs'>) {
  const saved: SavedDownload[] = [];
  const pending = new Map<string, Set<() => void>>();
  let pendingCount = new Map<string, number>();

  const settle = (name: string): void => {
    const count = (pendingCount.get(name) ?? 1) - 1;
    if (count > 0) pendingCount.set(name, count); else pendingCount.delete(name);
    const waiters = pending.get(name);
    if (waiters !== undefined && count <= 0) {
      pending.delete(name);
      for (const wake of waiters) wake();
    }
  };

  const track = (item: RevealDownloadItem): void => {
    let name: string;
    try { name = item.getFilename(); } catch { return; }
    if (typeof name !== 'string' || name === '') return;
    pendingCount.set(name, (pendingCount.get(name) ?? 0) + 1);
    item.once('done', (_event, state) => {
      try {
        if (state === 'completed') {
          const path = item.getSavePath();
          if (typeof path === 'string' && nodePath.isAbsolute(path)) {
            for (const label of new Set([name, nodePath.basename(path)])) saved.push({ name: label, path });
            while (saved.length > MAX_REMEMBERED_SAVES) saved.shift();
          }
        }
      } catch { /* An item that cannot answer its path is not remembered. */ }
      settle(name);
    });
  };

  const newest = (name: string): string | null => {
    for (let index = saved.length - 1; index >= 0; index -= 1) {
      const entry = saved[index]!;
      if (entry.name === name) return deps.fileExists(entry.path) ? entry.path : null;
    }
    return null;
  };

  /** The recorded path for `name`, waiting up to `revealWaitMs` for one still downloading; else null. */
  const find = async (name: string): Promise<string | null> => {
    if ((pendingCount.get(name) ?? 0) > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => { waiters.delete(wake); resolve(); }, deps.revealWaitMs);
        const wake = () => { clearTimeout(timer); resolve(); };
        const waiters = pending.get(name) ?? new Set<() => void>();
        waiters.add(wake);
        pending.set(name, waiters);
      });
    }
    return newest(name);
  };

  const clear = (): void => {
    saved.length = 0;
    for (const waiters of pending.values()) for (const wake of waiters) wake();
    pending.clear();
    pendingCount = new Map();
  };

  return { track, find, clear };
}

export function hasOpenableExtension(name: string): boolean {
  const dot = name.lastIndexOf('.');
  return dot > 0 && OPENABLE_EXTENSIONS.includes(name.slice(dot + 1).toLowerCase());
}

/** Reads one path the OS handed over: a regular, image-named, size-capped file, else null. Never throws. */
export async function readOpenedFile(path: string, maxBytes: number): Promise<DesktopNamedFile | null> {
  if (typeof path !== 'string' || !nodePath.isAbsolute(path)) return null;
  let handle = null as Awaited<ReturnType<typeof nodeFs.open>> | null;
  try {
    const real = await nodeFs.realpath(path);
    const name = nodePath.basename(real);
    if (!hasOpenableExtension(name) || !isSafeFileName(name)) return null;
    if (!(await nodeFs.lstat(real)).isFile()) return null;
    handle = await nodeFs.open(real, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > maxBytes) return null;
    const bytes = new Uint8Array(stat.size);
    let read = 0;
    while (read < bytes.length) {
      const { bytesRead } = await handle.read(bytes, read, bytes.length - read, read);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    return read === bytes.length ? { name, bytes } : null;
  } catch {
    return null;
  } finally {
    try { await handle?.close(); } catch { /* Already closed. */ }
  }
}

// A 1x1 transparent PNG: the drag icon when the bytes are not a picture Electron can decode.
const FALLBACK_ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function realDeps(context: SectionContext): FilesDeps & RevealDeps {
  return {
    onDownload: (listener) => {
      const appSession = (session as Partial<typeof session> | undefined)?.defaultSession;
      if (appSession === undefined || appSession === null) return () => undefined;
      const wrapped = (_event: unknown, item: RevealDownloadItem) => { listener(item); };
      appSession.on('will-download', wrapped as never);
      return () => { appSession.removeListener('will-download', wrapped as never); };
    },
    showItemInFolder: absolute => shell.showItemInFolder(absolute),
    fileExists: (absolute) => { try { return statSync(absolute).isFile(); } catch { return false; } },
    revealWaitMs: REVEAL_WAIT_MS,
    onOpenPaths: (listener) => {
      const wrapped = (paths: unknown) => { if (Array.isArray(paths)) listener(paths.filter((p): p is string => typeof p === 'string')); };
      app.on(OPEN_PATHS_EVENT as never, wrapped as never);
      return () => { app.removeListener(OPEN_PATHS_EVENT as never, wrapped as never); };
    },
    startDrag: (file, bytes) => {
      const window = context.getWindow() as unknown as { webContents?: { startDrag?: (item: { file: string; icon: unknown }) => void } } | null;
      if (typeof window?.webContents?.startDrag !== 'function') return false;
      let icon = nativeImage.createFromBuffer(Buffer.from(bytes));
      if (icon.isEmpty()) icon = nativeImage.createFromDataURL(FALLBACK_ICON);
      else icon = icon.resize({ width: 64 });
      window.webContents.startDrag({ file, icon });
      return true;
    },
    tempRoot: () => tmpdir(),
    maxFileBytes: MAX_OPENED_FILE_BYTES,
  };
}

export function createSection(context: SectionContext, injected?: Partial<FilesDeps & RevealDeps>): DesktopSection {
  const deps: FilesDeps & RevealDeps = { ...realDeps(context), ...injected };
  const savedDownloads = createSavedDownloads(deps);
  let stopDownloads = null as (() => void) | null;
  const queue: DesktopNamedFile[] = [];
  let queuedBytes = 0;
  const dragFolders = new Set<string>();
  let unsubscribe = null as (() => void) | null;
  let chain = Promise.resolve();

  const accept = async (paths: readonly string[]): Promise<void> => {
    let added = 0;
    for (const path of paths.slice(0, DESKTOP_MAX_OPENED_FILES)) {
      if (queue.length >= DESKTOP_MAX_OPENED_FILES) break;
      const file = await readOpenedFile(path, deps.maxFileBytes);
      if (file === null || queuedBytes + file.bytes.byteLength > DESKTOP_MAX_TRANSFER_BYTES) continue;
      queue.push(file);
      queuedBytes += file.bytes.byteLength;
      added += 1;
    }
    if (added > 0) context.emit('files.opened', { count: Math.min(queue.length, DESKTOP_MAX_OPENED_FILES) });
  };

  const removeFolders = (): void => {
    for (const folder of dragFolders) {
      try { rmSync(folder, { recursive: true, force: true }); } catch { /* A leftover private temp folder. */ }
    }
    dragFolders.clear();
  };

  const sweepStale = (): void => {
    try {
      const root = deps.tempRoot();
      for (const name of readdirSync(root)) {
        if (!name.startsWith(DRAG_OUT_PREFIX)) continue;
        const path = nodePath.join(root, name);
        if (Date.now() - statSync(path).mtimeMs > STALE_DRAG_OUT_MS) rmSync(path, { recursive: true, force: true });
      }
    } catch { /* A sweep that fails leaves a few files in the temp folder. */ }
  };

  return {
    handlers: {
      'files.takeOpened': () => {
        const files: DesktopNamedFile[] = [];
        let total = 0;
        while (queue.length > 0 && files.length < DESKTOP_MAX_OPENED_FILES) {
          const next = queue[0]!;
          if (total + next.bytes.byteLength > DESKTOP_MAX_TRANSFER_BYTES) break;
          queue.shift();
          queuedBytes -= next.bytes.byteLength;
          total += next.bytes.byteLength;
          files.push(next);
        }
        return { files };
      },
      'files.reveal': async ({ name }) => {
        const path = await savedDownloads.find(name);
        if (path === null) throw new DesktopSectionError('not-found');
        try {
          deps.showItemInFolder(path);
        } catch {
          throw new DesktopSectionError('unavailable');
        }
        return null;
      },
      'files.dragOut': ({ name, bytes }) => {
        let folder = null as string | null;
        try {
          folder = mkdtempSync(nodePath.join(deps.tempRoot(), DRAG_OUT_PREFIX));
          dragFolders.add(folder);
          const file = nodePath.join(folder, name);
          writeFileSync(file, bytes, { mode: 0o600, flag: 'wx' });
          if (!deps.startDrag(realpathSync(file), bytes)) throw new DesktopSectionError('unavailable');
          return null;
        } catch (error) {
          if (error instanceof DesktopSectionError) throw error;
          throw new DesktopSectionError('unavailable');
        }
      },
    },
    start: () => {
      sweepStale();
      try { stopDownloads = deps.onDownload(item => { savedDownloads.track(item); }); } catch { stopDownloads = null; }
      unsubscribe = deps.onOpenPaths((paths) => { chain = chain.then(() => accept(paths)).catch(() => undefined); });
    },
    stop: async () => {
      unsubscribe?.();
      unsubscribe = null;
      stopDownloads?.();
      stopDownloads = null;
      savedDownloads.clear();
      await chain;
      removeFolders();
    },
  };
}
