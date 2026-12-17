// A folder a person picked, read the same way whether the browser handed over a directory handle
// or the host shell handed over a folder grant (desktop folder-sources plan, §3). Nothing here
// stores anything: the caller decides what to keep. Scans read one file at a time, check the
// caller's signal before each read and stop at the caller's `maxFiles`; nothing reads a whole
// folder at once. Automation is never handed the host's `folders` section (ADR 0255, kept rule 3),
// so no automation module imports this one.

import { pickDirectory, scanOpenableFilesInDirectory } from './fsAccess';
import type { DesktopErrorCode, DesktopEventTable } from './host/desktopBridgeContract';
import { getPlatformHost, type PlatformFoldersSection } from './host/platformHost';

/** What a caller may store to find a granted folder again; web sources have none. */
export type FolderSourceRecord = { readonly kind: 'grant'; readonly grantId: string; readonly name: string };

export interface FolderSourceEntry {
  /** Slash-joined path relative to the picked folder, as the handle scan reports it. */
  readonly path: string;
  /** Read now: ingest needs the bytes for metadata and a thumbnail. */
  readonly file: File;
  /** The browser's handle; null for a granted folder. */
  readonly handle: FileSystemFileHandle | null;
}

export interface FolderSourceScanOptions {
  /** Levels to descend; 1 = direct children only (the handle scan's count). */
  readonly maxDepth: number;
  /** Most matching files read and returned. */
  readonly maxFiles: number;
  readonly signal?: AbortSignal;
  /** Reports the number of matching files read so far. */
  readonly onProgress?: (found: number) => void;
  /** Called with a file's own name (no folders); false skips it unread. */
  readonly accept: (name: string) => boolean;
}

export interface FolderSourceScan {
  readonly entries: FolderSourceEntry[];
  /** Subfolders listed at the depth limit and not entered. */
  readonly skippedDirectoriesAtMaxDepth: number;
}

/**
 * Why a granted folder could not be used. `folder-gone`: the folder was moved, deleted or
 * replaced since it was picked, so the person must pick it again.
 */
export type FolderSourceProblem = 'folder-gone' | 'unavailable' | 'denied' | 'failed';

export class FolderSourceError extends Error {
  readonly problem: FolderSourceProblem;
  constructor(problem: FolderSourceProblem) {
    super(problem === 'folder-gone' ? 'The folder was moved or deleted.' : `The folder could not be read (${problem}).`);
    this.name = 'FolderSourceError';
    this.problem = problem;
  }
}

export function isFolderGone(error: unknown): boolean {
  return error instanceof FolderSourceError && error.problem === 'folder-gone';
}

export interface FolderSourceWatchHandlers {
  /** Names that changed inside the folder: additions, deletions or renames. */
  readonly onPaths: (paths: readonly string[]) => void;
  /** The folder went away; the subscription is already over and its unsubscribe does nothing. */
  readonly onGone?: () => void;
}

export interface FolderSource {
  readonly name: string;
  /** null for a browser handle: nothing new is stored for it. */
  readonly record: FolderSourceRecord | null;
  scan(options: FolderSourceScanOptions): Promise<FolderSourceScan>;
  /** Shows the folder, or a path inside it, in the system file browser. null for a browser handle. */
  readonly reveal: ((path?: string) => Promise<'revealed' | FolderSourceProblem>) | null;
  /** Subscribes to changes; returns the unsubscribe. null for a browser handle. */
  readonly watch: ((handlers: FolderSourceWatchHandlers) => () => void) | null;
}

// The contract's caps (`DESKTOP_MAX_DEPTH`, `DESKTOP_MAX_FILES`); feature code may import its types only.
const GRANT_MAX_DEPTH = 6;
const GRANT_MAX_LISTED = 5000;

function problemFor(code: DesktopErrorCode): FolderSourceProblem {
  if (code === 'gone') return 'folder-gone';
  if (code === 'unavailable' || code === 'denied') return code;
  return 'failed';
}

function baseName(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? path : path.slice(slash + 1);
}

/** A browser directory handle, scanned exactly as the folder import scans it today. */
export function handleFolderSource(directory: FileSystemDirectoryHandle): FolderSource {
  return {
    name: directory.name,
    record: null,
    reveal: null,
    watch: null,
    async scan({ maxDepth, maxFiles, signal, onProgress, accept }) {
      const scan = await scanOpenableFilesInDirectory(directory, accept, {
        maxDepth,
        maxFiles,
        ...(signal ? { signal } : {}),
        ...(onProgress ? { onProgress } : {}),
      });
      return {
        entries: scan.entries.map(entry => ({ path: entry.path, file: entry.file, handle: entry.handle })),
        skippedDirectoriesAtMaxDepth: scan.skippedDirectoriesAtMaxDepth,
      };
    },
  };
}

// --- Reference-counted watches ----------------------------------------------------------------

interface WatchState {
  readonly subscribers: Set<FolderSourceWatchHandlers>;
  readonly offChanged: () => void;
  /** Resolves true when the host watch is on; false when it never started. */
  readonly started: Promise<boolean>;
}

// Per section, so a replaced host (and every test's fake) starts clean. Two projects can share one
// grant (the same folder twice returns the same id), so one host watch serves every subscriber.
const watchesBySection = new WeakMap<PlatformFoldersSection, Map<string, WatchState>>();

function watchesOf(folders: PlatformFoldersSection): Map<string, WatchState> {
  let watches = watchesBySection.get(folders);
  if (!watches) {
    watches = new Map();
    watchesBySection.set(folders, watches);
  }
  return watches;
}

function subscribe(folders: PlatformFoldersSection, grantId: string, handlers: FolderSourceWatchHandlers): () => void {
  const watches = watchesOf(folders);
  let state = watches.get(grantId);
  if (!state) {
    const subscribers = new Set<FolderSourceWatchHandlers>();
    const stopListening = folders.onChanged((change: DesktopEventTable['folders.changed']) => {
      if (change.grantId !== grantId) return;
      for (const subscriber of [...subscribers]) subscriber.onPaths(change.paths);
    });
    let listening = true;
    const offChanged = () => {
      if (!listening) return;
      listening = false;
      stopListening();
    };
    const ended = (gone: boolean) => {
      if (watches.get(grantId) === created) watches.delete(grantId);
      offChanged();
      const left = [...subscribers];
      subscribers.clear();
      if (gone) for (const subscriber of left) subscriber.onGone?.();
    };
    const started = folders.watch({ grantId }).then(
      reply => {
        if (reply.ok) return true;
        ended(reply.code === 'gone');
        return false;
      },
      () => {
        ended(false);
        return false;
      },
    );
    const created: WatchState = { subscribers, offChanged, started };
    state = created;
    watches.set(grantId, created);
  }
  const current = state;
  current.subscribers.add(handlers);
  let subscribed = true;
  return () => {
    if (!subscribed) return;
    subscribed = false;
    // Already ended (gone or never started): nothing to stop.
    if (!current.subscribers.delete(handlers) || current.subscribers.size > 0) return;
    if (watches.get(grantId) === current) watches.delete(grantId);
    current.offChanged();
    void current.started.then(on => {
      if (on) void folders.unwatch({ grantId }).catch(() => undefined);
    });
  };
}

/** A folder the host shell granted, read through its `folders` section by grant id and relative path. */
export function grantFolderSource(folders: PlatformFoldersSection, grant: FolderSourceRecord): FolderSource {
  const { grantId } = grant;
  return {
    name: grant.name,
    record: grant,
    async reveal(path?: string) {
      try {
        const reply = await folders.reveal(path === undefined ? { grantId } : { grantId, path });
        return reply.ok ? 'revealed' : problemFor(reply.code);
      } catch {
        return 'failed';
      }
    },
    watch: handlers => subscribe(folders, grantId, handlers),
    async scan({ maxDepth, maxFiles, signal, onProgress, accept }) {
      signal?.throwIfAborted();
      const entries: FolderSourceEntry[] = [];
      if (maxFiles <= 0) return { entries, skippedDirectoriesAtMaxDepth: 0 };
      // The host counts 0 = the folder's own children; the handle scan counts 1.
      const hostDepth = Math.min(GRANT_MAX_DEPTH, Math.max(0, Math.floor(maxDepth) - 1));
      // The host's cap counts folders and every name, so list to its cap and cut after filtering.
      const listed = await folders.entries({ grantId, maxDepth: hostDepth, maxFiles: GRANT_MAX_LISTED });
      if (!listed.ok) throw new FolderSourceError(problemFor(listed.code));
      onProgress?.(0);
      let skippedDirectoriesAtMaxDepth = 0;
      for (const entry of listed.value) {
        if (entry.kind === 'folder') {
          // The host lists the last level's folders but does not enter them.
          if (entry.path.split('/').length - 1 === hostDepth) skippedDirectoriesAtMaxDepth += 1;
          continue;
        }
        if (entries.length >= maxFiles) continue;
        const name = baseName(entry.path);
        if (!accept(name)) continue;
        signal?.throwIfAborted();
        const read = await folders.read({ grantId, path: entry.path });
        signal?.throwIfAborted();
        if (!read.ok) {
          // Deleted or grown past the transfer cap since the listing: skip it, as a vanished file.
          if (read.code === 'not-found' || read.code === 'too-large') continue;
          throw new FolderSourceError(problemFor(read.code));
        }
        entries.push({
          path: entry.path,
          file: new File([read.value as Uint8Array<ArrayBuffer>], name, { lastModified: entry.modified }),
          handle: null,
        });
        onProgress?.(entries.length);
      }
      return { entries, skippedDirectoriesAtMaxDepth };
    },
  };
}

/**
 * Asks the person for a folder: the host's own picker when it has a `folders` section, the
 * browser's directory picker otherwise. null when cancelled or when neither is available.
 */
export async function pickFolderSource(
  deps: {
    readonly folders?: PlatformFoldersSection | null;
    readonly pickDirectory?: () => Promise<FileSystemDirectoryHandle | null>;
  } = {},
): Promise<FolderSource | null> {
  const folders = deps.folders !== undefined ? deps.folders : getPlatformHost().folders;
  if (folders) {
    const reply = await folders.pick({});
    if (!reply.ok) {
      if (reply.code === 'cancelled') return null;
      throw new FolderSourceError(problemFor(reply.code));
    }
    return grantFolderSource(folders, { kind: 'grant', grantId: reply.value.id, name: reply.value.name });
  }
  const directory = await (deps.pickDirectory ?? (() => pickDirectory()))();
  return directory ? handleFolderSource(directory) : null;
}
