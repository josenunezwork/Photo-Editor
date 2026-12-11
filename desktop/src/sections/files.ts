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
//
// A refusal never carries a path or an error text: an unreadable, oversized, special or unsupported file
// is skipped, and the queue and the reply stay within the contract's counts and byte cap.

import { constants as fsConstants, mkdtempSync, rmSync, writeFileSync, readdirSync, statSync, realpathSync } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { app, nativeImage } from 'electron';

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

function realDeps(context: SectionContext): FilesDeps {
  return {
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

export function createSection(context: SectionContext, injected?: Partial<FilesDeps>): DesktopSection {
  const deps: FilesDeps = { ...realDeps(context), ...injected };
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
      unsubscribe = deps.onOpenPaths((paths) => { chain = chain.then(() => accept(paths)).catch(() => undefined); });
    },
    stop: async () => {
      unsubscribe?.();
      unsubscribe = null;
      await chain;
      removeFolders();
    },
  };
}
