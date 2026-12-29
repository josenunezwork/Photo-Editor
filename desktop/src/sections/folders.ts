// The `folders` section: file access limited to folders the person chose in main's own dialog.
//
// - `pick`: `dialog.showOpenDialog` (openDirectory), parented to the app window; makes or reuses a grant.
// - `grants`, `forget` (drops the grant only, never files; works on a `gone` grant too).
// - `entries`: an `lstat` walk that never follows symlinks, within the depth and file caps.
// - `read`: size-capped, opened with `O_NOFOLLOW | O_NONBLOCK`; FIFOs, sockets and devices are refused.
// - `write`: always via an exclusive temp file beside the target, published with `link` (never overwrites;
//   `exists`) or, with the request's `replace: true`, `rename`. A failed write never leaves a part under
//   the name. With `createParents: true` the path's missing folders are made first, inside the grant
//   only (`ensureParents`). There is no delete.
// - A grant whose folder was moved, deleted or replaced answers `gone` (not `not-found`, which stays for a
//   missing file or an unknown grant id) on every channel that reaches the folder, so the UI can offer
//   "pick the folder again". The root is never re-created.
// - `reveal`: `shell.showItemInFolder` after the containment check.
// - `watch`/`unwatch`: recursive `fs.watch`, a 250 ms window, at most 500 relative names per event,
//   sent only to the app window, all closed when the window closes, its page reloads or crashes, or the app stops.
//
// Absolute paths never cross IPC and never reach a log or an error: every refusal is a coded
// `FolderError`. Residual TOCTOU risk: a process running as the same user, with write access inside
// the folder, can still swap a parent folder between the post-open check and the write; that process
// could write there directly anyway. No automation, agent or MCP tool reaches this section (kept rule 3):
// the renderer reaches it only through the bridge, and the seam check forbids feature imports of it.

import { constants as fsConstants, watch as fsWatch } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { dialog, shell } from 'electron';

import {
  DESKTOP_MAX_TRANSFER_BYTES,
  isSafeRelativePath,
  type DesktopFolderEntriesReport,
  type DesktopFolderEntry,
  type DesktopFolderGrant,
} from '../../../src/lib/platform/host/desktopBridgeContract';
import {
  createGrantStore,
  FolderError,
  liveRoot,
  parentUnchanged,
  resolveInside,
  type FolderGrantRecord,
  type GrantStore,
  type ResolvedPath,
} from '../folderGrants';
import type { AppWindowLike, DesktopSection, SectionContext } from '../ipcRouter';

export const WATCH_WINDOW_MS = 250;
export const WATCH_MAX_NAMES_PER_EVENT = 500;
/** Names held between events; beyond this a storm's extra names are dropped (the renderer rescans). */
export const WATCH_MAX_PENDING = 5000;

export interface WatcherLike {
  close(): void;
  on(event: 'error', listener: () => void): unknown;
}
export type WatchFactory = (root: string, onName: (name: string | null) => void) => WatcherLike;

export interface FoldersDeps {
  readonly store: GrantStore;
  readonly showOpenDialog: (window: AppWindowLike) => Promise<{ canceled: boolean; filePaths: string[] }>;
  readonly showItemInFolder: (absolute: string) => void;
  readonly watch: WatchFactory;
  readonly maxReadBytes: number;
  readonly emit: SectionContext['emit'];
  readonly getWindow: SectionContext['getWindow'];
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (timer: unknown) => void;
}

const nodeWatch: WatchFactory = (root, onName) => {
  const watcher = fsWatch(root, { recursive: true, encoding: 'utf8', persistent: false }, (_type, name) => {
    onName(typeof name === 'string' ? name : null);
  });
  return watcher;
};

/** A name from the watcher as a contract-safe relative POSIX path, or null. */
export function relativeWatchName(name: string | null): string | null {
  if (name === null || name.length === 0) return null;
  const posix = name.split(nodePath.sep).join('/');
  return isSafeRelativePath(posix) ? posix : null;
}

// --- File operations (exported for tests) -----------------------------------------------------

const isPermissionError = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'EACCES' || code === 'EPERM';
};

/**
 * Breadth-first `lstat` walk inside `grant`, never following symlinks. A permission refusal on the
 * granted folder itself throws `denied` rather than returning an empty listing; unreadable subfolders
 * below it are counted in `unreadableFolders`, and hitting `maxFiles` with at least one more valid
 * entry left unseen sets `truncated: true`.
 */
export async function listEntriesReport(
  grant: FolderGrantRecord,
  maxDepth: number,
  maxFiles: number,
  exclude?: string,
): Promise<DesktopFolderEntriesReport> {
  const root = await liveRoot(grant);
  const entries: DesktopFolderEntry[] = [];
  let unreadableFolders = 0;
  let truncated = false;
  // Breadth first, so a cap keeps the shallow entries. Depth 0 = the root's own children.
  let level: string[] = [''];
  for (let depth = 0; depth <= maxDepth && level.length > 0 && !truncated; depth += 1) {
    const next: string[] = [];
    for (const folder of level) {
      let names: string[];
      try {
        names = (await nodeFs.readdir(folder === '' ? root : nodePath.join(root, ...folder.split('/')))).sort();
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (folder === '') {
          if (code === 'EACCES' || code === 'EPERM') throw new FolderError('denied');
          if (code === 'ENOENT' || code === 'ENOTDIR') throw new FolderError('not-found');
          throw new FolderError('failed');
        }
        // A subfolder that vanished mid-walk is gone, not unreadable; permission refusals and read errors count.
        if (code !== 'ENOENT') unreadableFolders += 1;
        continue;
      }
      for (const name of names) {
        const relative = folder === '' ? name : `${folder}/${name}`;
        if (!isSafeRelativePath(relative)) continue;
        let stat;
        try {
          stat = await nodeFs.lstat(nodePath.join(root, ...relative.split('/')));
        } catch {
          continue;
        }
        // lstat: a symlink is a symlink, never its target; it is not listed and never walked.
        if (stat.isSymbolicLink()) continue;
        const kind = stat.isDirectory() ? 'folder' : stat.isFile() ? 'file' : null;
        if (kind === null) continue;
        if (entries.length >= maxFiles) {
          truncated = true;
          break;
        }
        entries.push({ path: relative, kind, size: kind === 'file' ? stat.size : 0, modified: Math.max(0, Math.floor(stat.mtimeMs)) });
        // The excluded path is listed as itself (so a caller can still see it exists) but never walked,
        // so nothing inside it is read or counted.
        if (kind === 'folder' && relative !== exclude) next.push(relative);
      }
      if (truncated) break;
    }
    level = next;
  }
  return { entries, unreadableFolders, truncated };
}

export async function listEntries(
  grant: FolderGrantRecord,
  maxDepth: number,
  maxFiles: number,
  exclude?: string,
): Promise<DesktopFolderEntry[]> {
  return [...(await listEntriesReport(grant, maxDepth, maxFiles, exclude)).entries];
}

/**
 * Opens a leaf for reading with `O_NOFOLLOW`: a symlink swapped in after the check is `denied`.
 * `O_NONBLOCK`: a FIFO swapped in after the check opens at once (and fails the `isFile` check) instead
 * of pinning a threadpool thread in `open()`. It changes nothing for a regular file.
 */
export async function openForRead(absolute: string): Promise<nodeFs.FileHandle> {
  try {
    return await nodeFs.open(absolute, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new FolderError(code === 'ELOOP' || code === 'EACCES' || code === 'EPERM' ? 'denied' : code === 'ENOENT' ? 'not-found' : 'failed');
  }
}

export async function readInside(grant: FolderGrantRecord, relative: string, maxBytes: number): Promise<Uint8Array> {
  const resolved = await resolveInside(grant, relative);
  const handle = await openForRead(resolved.absolute);
  try {
    if (!(await parentUnchanged(resolved))) throw new FolderError('denied');
    const stat = await handle.stat();
    if (!stat.isFile()) throw new FolderError('bad-request');
    if (stat.size > maxBytes) throw new FolderError('too-large');
    const bytes = new Uint8Array(stat.size);
    let offset = 0;
    while (offset < bytes.byteLength) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.byteLength - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return offset === bytes.byteLength ? bytes : bytes.slice(0, offset);
  } finally {
    await handle.close();
  }
}

const EXCLUSIVE_FLAGS = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW;

/** Writes every byte and syncs; any failure is a coded `failed` (ENOSPC, EIO: never a raw error). */
async function writeAll(handle: nodeFs.FileHandle, bytes: Uint8Array): Promise<void> {
  try {
    let offset = 0;
    while (offset < bytes.byteLength) {
      const { bytesWritten } = await handle.write(bytes, offset, bytes.byteLength - offset);
      offset += bytesWritten;
    }
    await handle.sync();
  } catch {
    throw new FolderError('failed');
  }
}

/** Longest prefix of `leaf` within `maxBytes` UTF-8 bytes, cut on a code point boundary. */
export function leafPrefix(leaf: string, maxBytes: number): string {
  let out = '';
  let bytes = 0;
  for (const char of leaf) {
    const size = Buffer.byteLength(char);
    if (bytes + size > maxBytes) break;
    out += char;
    bytes += size;
  }
  return out;
}

/**
 * The temp name beside a target: at most 1 + 100 + 1 + 8 + 13 = 123 UTF-8 bytes, so it fits NAME_MAX on
 * byte-limited volumes (ext4, SMB) as well as on APFS, whatever the leaf.
 */
export function tempNameFor(leaf: string): string {
  return `.${leafPrefix(leaf, 100)}.${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}.gimpshop-tmp`;
}

/** Writes `bytes` to a new exclusive temp file in the parent; returns its path. Removes it on failure. */
async function writeTemp(resolved: ResolvedPath, bytes: Uint8Array): Promise<string> {
  const temp = nodePath.join(resolved.parentReal, tempNameFor(nodePath.basename(resolved.absolute)));
  let handle: nodeFs.FileHandle;
  try {
    handle = await nodeFs.open(temp, EXCLUSIVE_FLAGS, 0o644);
  } catch {
    throw new FolderError('failed');
  }
  try {
    try {
      await writeAll(handle, bytes);
    } finally {
      await handle.close();
    }
  } catch (error) {
    await nodeFs.unlink(temp).catch(() => undefined);
    throw error;
  }
  return temp;
}

const NO_HARD_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EMLINK']);

/**
 * Writes `bytes` inside the grant. Every write goes to an exclusive temp file beside the target first, so
 * a failure or crash mid-write never leaves a part under the requested name (the contract has no delete,
 * and an exclusive retry would be refused `exists`). Exclusive by default: the temp file is published
 * with `link`, which never overwrites (`exists` when the name is taken). With `replace`, it is renamed
 * over, so a reader sees the old file or the new one, never a part. The parent folder must exist. There
 * is no delete.
 */
export async function writeInside(
  grant: FolderGrantRecord,
  relative: string,
  bytes: Uint8Array,
  options: { readonly replace?: boolean } = {},
): Promise<void> {
  const resolved = await resolveInside(grant, relative, { allowMissing: true });
  if (options.replace !== true && resolved.exists) throw new FolderError('exists');
  const temp = await writeTemp(resolved, bytes);
  let published = false;
  try {
    if (!(await parentUnchanged(resolved))) throw new FolderError('denied');
    if (options.replace !== true) {
      try {
        // link() never replaces and never follows a symlink at the target: EEXIST for any taken name.
        await nodeFs.link(temp, resolved.absolute);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? '';
        if (code === 'EEXIST') throw new FolderError('exists');
        if (!NO_HARD_LINKS.has(code)) throw new FolderError(code === 'ENOENT' ? 'not-found' : 'failed');
      }
      // A volume without hard links (exFAT, some network shares): the bytes are already on disk in the
      // temp file; copy them under the name with an exclusive create, and remove that file if it fails.
      await writeExclusiveDirect(resolved, bytes);
      return;
    }
    // A symlink put at the target since the check is refused, not replaced (rename would swap the link
    // itself, never write through it, but the person asked for that file, not a link).
    try {
      if ((await nodeFs.lstat(resolved.absolute)).isSymbolicLink()) throw new FolderError('denied');
    } catch (error) {
      if (error instanceof FolderError) throw error;
    }
    try {
      await nodeFs.rename(temp, resolved.absolute);
    } catch {
      throw new FolderError('failed');
    }
    published = true;
  } finally {
    // Only our own temp file, made exclusively above, is ever removed (after link it is a second name).
    if (!published) await nodeFs.unlink(temp).catch(() => undefined);
  }
}

/** Exclusive create at the name itself; on a write failure removes the file it just created. */
async function writeExclusiveDirect(resolved: ResolvedPath, bytes: Uint8Array): Promise<void> {
  let handle: nodeFs.FileHandle;
  try {
    handle = await nodeFs.open(resolved.absolute, EXCLUSIVE_FLAGS, 0o644);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new FolderError(code === 'EEXIST' ? 'exists' : code === 'ELOOP' ? 'denied' : code === 'ENOENT' ? 'not-found' : 'failed');
  }
  let ok = false;
  try {
    // Checked before any byte is written: a swapped parent leaves at most an empty file there.
    if (!(await parentUnchanged(resolved))) throw new FolderError('denied');
    await writeAll(handle, bytes);
    ok = true;
  } finally {
    await handle.close();
    // Ours (O_EXCL) and the parent is unchanged: remove the part so a retry is not answered `exists`.
    if (!ok && (await parentUnchanged(resolved))) await nodeFs.unlink(resolved.absolute).catch(() => undefined);
  }
}

/** True when `child` is `root` or inside it (both real, absolute paths). */
function insideOrEqual(child: string, root: string): boolean {
  if (child === root) return true;
  return child.startsWith(root.endsWith(nodePath.sep) ? root : root + nodePath.sep);
}

/**
 * Makes the missing folders of `relative`'s parent inside the grant, for `folders.write` with
 * `createParents: true`. Two phases, so a refused path makes nothing: first every existing component is
 * checked (its realpath must be a folder inside the root: a symlinked folder pointing outside is
 * `denied`, a component that is a file or anything else is `bad-request`); only then is the missing tail
 * made, one non-recursive `mkdir` at a time, each new folder checked to be a real folder whose parent
 * still resolves where it did. Folders it made are left if the write later fails (there is no delete).
 */
export async function ensureParents(grant: FolderGrantRecord, relative: string): Promise<void> {
  if (!isSafeRelativePath(relative)) throw new FolderError('bad-request');
  const root = await liveRoot(grant);
  const folders = relative.split('/').slice(0, -1);
  let current = root;
  let index = 0;
  for (; index < folders.length; index += 1) {
    const candidate = nodePath.join(current, folders[index]!);
    let real: string;
    try {
      real = await nodeFs.realpath(candidate);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') throw new FolderError(code === 'ENOTDIR' ? 'bad-request' : 'failed');
      // Missing (or a dangling symlink, refused below before anything is made).
      try {
        if ((await nodeFs.lstat(candidate)).isSymbolicLink()) throw new FolderError('denied');
      } catch (lstatError) {
        if (lstatError instanceof FolderError) throw lstatError;
        if ((lstatError as NodeJS.ErrnoException).code !== 'ENOENT') throw new FolderError('failed');
      }
      break;
    }
    if (!insideOrEqual(real, root)) throw new FolderError('denied');
    let stat;
    try {
      stat = await nodeFs.stat(real);
    } catch {
      throw new FolderError('failed');
    }
    if (!stat.isDirectory()) throw new FolderError('bad-request');
    current = real;
  }
  for (; index < folders.length; index += 1) {
    const parent = current;
    const next = nodePath.join(parent, folders[index]!);
    try {
      await nodeFs.mkdir(next, { mode: 0o755 });
    } catch (error) {
      // EEXIST: made concurrently; accepted only if it is a real folder (checked below).
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw new FolderError('failed');
    }
    let stat;
    let parentNow: string;
    try {
      stat = await nodeFs.lstat(next);
      parentNow = await nodeFs.realpath(parent);
    } catch {
      throw new FolderError('failed');
    }
    if (stat.isSymbolicLink() || parentNow !== parent || !insideOrEqual(parentNow, root)) throw new FolderError('denied');
    if (!stat.isDirectory()) throw new FolderError('bad-request');
    current = next;
  }
}

/** Resolves when the grant's root is still the granted folder; `denied` on permission refusal, otherwise `gone`. */
export async function rootOrGone(grant: FolderGrantRecord): Promise<void> {
  try {
    await liveRoot(grant);
  } catch {
    try {
      await nodeFs.realpath(grant.root);
    } catch (error) {
      if (isPermissionError(error)) throw new FolderError('denied');
    }
    throw new FolderError('gone');
  }
}

// --- The section -----------------------------------------------------------------------------

interface WatchState {
  readonly watcher: WatcherLike;
  /** The grant's own name, for the notice when the window hides; never a path. */
  readonly name: string;
  readonly pending: Set<string>;
  timer: unknown;
}

export interface FoldersSection extends DesktopSection {
  /** Test and smoke hook: called with every event the section emits. */
  onEmit(listener: (grantId: string, paths: readonly string[]) => void): () => void;
  /** Ids being watched now. */
  watching(): readonly string[];
}

export function createFoldersSection(deps: FoldersDeps): FoldersSection {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const watches = new Map<string, WatchState>();
  const listeners = new Set<(grantId: string, paths: readonly string[]) => void>();
  const hookedWindows = new WeakSet<object>();

  const closeWatch = (grantId: string): void => {
    const state = watches.get(grantId);
    if (state === undefined) return;
    watches.delete(grantId);
    if (state.timer !== null) clearTimer(state.timer);
    try {
      state.watcher.close();
    } catch {
      // Already closed.
    }
  };
  const closeAll = (): void => { for (const id of [...watches.keys()]) closeWatch(id); };

  const flush = (grantId: string): void => {
    const state = watches.get(grantId);
    if (state === undefined) return;
    state.timer = null;
    const paths: string[] = [];
    for (const name of state.pending) {
      if (paths.length >= WATCH_MAX_NAMES_PER_EVENT) break;
      paths.push(name);
    }
    for (const name of paths) state.pending.delete(name);
    if (paths.length > 0) {
      deps.emit('folders.changed', { grantId, paths });
      for (const listener of listeners) listener(grantId, paths);
    }
    if (state.pending.size > 0) state.timer = setTimer(() => flush(grantId), WATCH_WINDOW_MS);
  };

  const hookWindowClose = (): void => {
    const window = deps.getWindow() as (AppWindowLike & { once?: (event: string, fn: () => void) => unknown }) | null;
    if (window === null || typeof window.once !== 'function' || hookedWindows.has(window)) return;
    hookedWindows.add(window);
    window.once('closed', closeAll);
  };

  const grantFor = async (id: string): Promise<FolderGrantRecord> => {
    try {
      return await deps.store.get(id);
    } catch (error) {
      if (error instanceof FolderError && error.desktopCode === 'not-found' && await deps.store.damaged?.()) {
        throw new FolderError('damaged');
      }
      throw error;
    }
  };

  /**
   * Runs `op` on a known grant. A root that no longer resolves to the granted folder, before the op or
   * after it fails (the folder vanished mid-call, which the op sees as `not-found` or `denied`), becomes
   * `gone`. An unknown grant id stays `not-found`. Only reads the root's state; never re-creates it.
   */
  const onGrant = async <T>(id: string, op: (grant: FolderGrantRecord) => Promise<T>): Promise<T> => {
    const grant = await grantFor(id);
    await rootOrGone(grant);
    try {
      return await op(grant);
    } catch (error) {
      if (error instanceof FolderError) await rootOrGone(grant);
      throw error;
    }
  };

  const section: FoldersSection = {
    handlers: {
      'folders.pick': async (): Promise<DesktopFolderGrant> => {
        const window = deps.getWindow();
        if (window === null || window.isDestroyed()) throw new FolderError('unavailable');
        const result = await deps.showOpenDialog(window);
        const chosen = result.filePaths[0];
        if (result.canceled || chosen === undefined) throw new FolderError('cancelled');
        return deps.store.add(chosen);
      },
      'folders.grants': async () => {
        const grants = await deps.store.list();
        if (await deps.store.damaged?.()) throw new FolderError('damaged');
        return grants;
      },
      'folders.entries': request => onGrant(request.grantId, async (grant) => {
        const report = await listEntriesReport(grant, request.maxDepth, request.maxFiles, request.exclude);
        return request.report === true ? report : report.entries;
      }),
      'folders.read': request => onGrant(request.grantId, grant => readInside(grant, request.path, deps.maxReadBytes)),
      'folders.write': request => onGrant(request.grantId, async (grant) => {
        if (request.createParents === true) await ensureParents(grant, request.path);
        await writeInside(grant, request.path, request.bytes, request.replace === true ? { replace: true } : {});
        return null;
      }),
      'folders.reveal': request => onGrant(request.grantId, async (grant) => {
        const absolute = request.path === undefined ? await liveRoot(grant) : (await resolveInside(grant, request.path)).absolute;
        deps.showItemInFolder(absolute);
        return null;
      }),
      'folders.watch': async (request) => {
        const { root, name } = await onGrant(request.grantId, async grant => ({ root: await liveRoot(grant), name: grant.name }));
        if (watches.has(request.grantId)) return null;
        hookWindowClose();
        const grantId = request.grantId;
        let watcher: WatcherLike;
        try {
          watcher = deps.watch(root, (name) => {
            const state = watches.get(grantId);
            const relative = relativeWatchName(name);
            if (state === undefined || relative === null) return;
            if (state.pending.size < WATCH_MAX_PENDING) state.pending.add(relative);
            if (state.timer === null) state.timer = setTimer(() => flush(grantId), WATCH_WINDOW_MS);
          });
        } catch (error) {
          throw new FolderError(isPermissionError(error) ? 'denied' : 'failed');
        }
        watcher.on('error', () => closeWatch(grantId));
        watches.set(grantId, { watcher, name, pending: new Set(), timer: null });
        return null;
      },
      'folders.unwatch': (request) => {
        closeWatch(request.grantId);
        return null;
      },
      'folders.forget': async (request) => {
        closeWatch(request.grantId);
        await deps.store.remove(request.grantId);
        return null;
      },
    },
    stop: closeAll,
    pageGone: closeAll,
    // A watched folder keeps the app alive after its window closes (stayAlive.ts); no power hold is taken.
    keepsAppAlive: () => (watches.size > 0 ? 'watch' : null),
    watchedFolderName: () => watches.values().next().value?.name ?? null,
    onEmit(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    watching: () => [...watches.keys()],
  };
  return section;
}

// --- Smoke -----------------------------------------------------------------------------------

/**
 * The whole time the smoke gives a watch to report a change, and the pause between its writes. On a busy Mac file events
 * were measured 3 to 22 s late, and what was written in the first seconds of a watch was never reported. The product
 * does not depend on the event: the hot folder lists the folder once it is watched, again 1.5 s later and every 30 s
 * (hotFolderRun.ts; hotFolder.test.ts, "adds a photo the living watcher never reported").
 */
const SMOKE_WATCH_LIMIT_MS = 60_000;
const SMOKE_WATCH_WRITE_EVERY_MS = 200;

/**
 * A grant on a temp folder, a read, a refused `../`, and a watch event. Cleans up its own folder.
 * The watched file is written again until an event names it; no event within the limit fails the check.
 */
export async function foldersSmoke(section: FoldersSection, store: GrantStore, watchLimitMs = SMOKE_WATCH_LIMIT_MS): Promise<Record<string, boolean>> {
  const checks: Record<string, boolean> = { grant: false, read: false, 'refuses-parent': false, watch: false, forget: false };
  const folder = await nodeFs.mkdtemp(nodePath.join(tmpdir(), 'gimpshop-folders-smoke-'));
  const handlers = section.handlers;
  try {
    await nodeFs.writeFile(nodePath.join(folder, 'a.txt'), 'smoke');
    const grant = await store.add(folder);
    checks.grant = (await store.list()).some(entry => entry.id === grant.id);
    const bytes = await handlers['folders.read']!({ grantId: grant.id, path: 'a.txt' }) as Uint8Array;
    checks.read = Buffer.from(bytes).toString('utf8') === 'smoke';
    checks['refuses-parent'] = await readInside(await store.get(grant.id), '../a.txt', 1024).then(() => false, (error: unknown) => error instanceof FolderError);
    const watchUntil = Date.now() + watchLimitMs;
    let seen = false;
    const off = section.onEmit((id, paths) => { if (id === grant.id && paths.includes('b.txt')) seen = true; });
    await handlers['folders.watch']!({ grantId: grant.id });
    while (!seen && Date.now() < watchUntil) {
      await handlers['folders.write']!({ grantId: grant.id, path: 'b.txt', bytes: new Uint8Array([1]), replace: true });
      await new Promise(resolve => setTimeout(resolve, SMOKE_WATCH_WRITE_EVERY_MS));
    }
    off();
    checks.watch = seen;
    await handlers['folders.forget']!({ grantId: grant.id });
    checks.forget = !(await store.list()).some(entry => entry.id === grant.id) && section.watching().length === 0;
  } catch {
    // The unset checks stay false.
  } finally {
    await nodeFs.rm(folder, { recursive: true, force: true });
  }
  return checks;
}

export function createSection(context: SectionContext): DesktopSection {
  const store = createGrantStore({
    userDataPath: context.userDataPath,
    homeDir: homedir(),
    engineDataPath: nodePath.join(homedir(), 'Library', 'Application Support', 'GIMPshop Web'),
  });
  const section = createFoldersSection({
    store,
    showOpenDialog: async window => dialog.showOpenDialog(window as unknown as Electron.BaseWindow, { properties: ['openDirectory', 'createDirectory'] }),
    showItemInFolder: absolute => shell.showItemInFolder(absolute),
    watch: nodeWatch,
    maxReadBytes: DESKTOP_MAX_TRANSFER_BYTES,
    emit: context.emit,
    getWindow: context.getWindow,
  });
  return { ...section, smoke: () => foldersSmoke(section, store) };
}
