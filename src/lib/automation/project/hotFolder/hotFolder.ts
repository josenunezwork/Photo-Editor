// A hot folder: a folder a person granted on desktop and switched on for one project and one saved
// Look (Method). While it is on, each new photo dropped into the folder is added to the project and
// run through the Look by the existing run entry; when a result is kept, it is written into the
// hot folder's output subfolder. Writes happen only inside that subfolder; originals are never moved,
// replaced or deleted. Only a person's click in the project page switches it on (docs/adr/0268-draft-a-watched-hot-folder-on-desktop.md):
// nothing in automation, Ask or MCP imports this module, and a test holds that. The only importers are
// the project page panel and the watch runtime, which writes kept results while the panel is closed.
//
// This module knows nothing about React, the library or the Method code: the caller passes them in
// as `HotFolderDeps`, so tests drive it with fakes.

import type { PlatformFoldersSection } from '@/lib/platform/host/platformHost';

export interface HotFolderConfig {
  readonly grantId: string;
  /** The folder's display name, for the panel only. */
  readonly grantName: string;
  readonly projectId: string;
  readonly methodId: string;
  /** A single folder name inside the granted folder. */
  readonly outputSubfolder: string;
}

/**
 * `ledger-damaged`: the saved ledger could not be understood; it is left untouched and nothing runs.
 * `project-deleted`: the project went to Recently deleted (or for good). Restoring it resumes nothing: only `start()` does.
 */
export type HotFolderPauseReason = 'person' | 'project-deleted' | 'gone' | 'denied' | 'grants-damaged' | 'too-many' | 'no-output-folder' | 'ledger-damaged' | 'failed';

export type HotFolderStatus =
  | { readonly kind: 'off' }
  | {
    readonly kind: 'watching' | 'paused';
    readonly reason?: HotFolderPauseReason;
    /** With `ledger-damaged`: the name of the file that could not be understood. */
    readonly record?: string;
    readonly queued: number;
    readonly done: number;
    /** Could not be read or added: not in the project. */
    readonly failed: number;
    /** In the project, but the Look failed to start on it. */
    readonly notStarted: number;
    /** Photos no other number counts: they left the project before their result was saved. One brought back is counted again. */
    readonly removed: number;
    /** Added to the project, Look not started yet (for example a look not allowed to start by itself). */
    readonly waiting: number;
    /** Changed files waiting for the person's answer before they are read. */
    readonly asking: number;
    /** Records in the saved ledger that could not be read: their files are left alone. Absent when there are none. */
    readonly unreadable?: number;
    /** Kept results the last try could not save in the output subfolder; tried again on each change and check. Absent when there are none. */
    readonly unsaved?: number;
    /** Subfolders below the watched folder whose contents could not be listed. Absent when there are none. */
    readonly unreadableFolders?: number;
  };

/** What adding one photo to the project gave. */
export type HotFolderAddResult =
  | { readonly kind: 'added'; readonly documentId: string; readonly head: string }
  /**
   * The same photo is already in the project, untouched (for example added just before the app closed,
   * before the ledger was saved): it is queued for the Look like a new one. A caller that cannot say
   * which project photo it is returns `failed`.
   */
  | { readonly kind: 'already-in-project'; readonly documentId: string; readonly head: string }
  | { readonly kind: 'failed' };

/**
 * `busy`: tried again a debounce later. `not-turned-on`: the Look may not start by itself; the photos
 * wait, queued and not submitted, until the folder changes, its next regular check, `recheck()` or a Resume.
 * `alreadyRun`: the same, but the person ran the Look on these ones by hand, so their kept results are written.
 */
export type HotFolderRunResult = 'started' | 'busy' | 'not-turned-on' | 'failed' | { readonly alreadyRun: readonly string[] };

/** A file already in the project that came back under the same name with a new size or modified time. */
export interface HotFolderReshotFile {
  readonly path: string;
  readonly size: number;
  readonly modified: number;
  /** The project photo the earlier file became. */
  readonly documentId: string;
}

/**
 * `ask`: not read and not recorded; counted in `asking` and asked again on the next pass.
 * `replace`: the bytes replace the earlier photo, which keeps its output file name.
 * `add`: a new photo, whose result never writes over the earlier photo's output file.
 */
export type HotFolderReshotAnswer = 'ask' | 'replace' | 'add';

/** One kept result written into the output subfolder. */
export interface HotFolderWritten {
  /** The original's relative path in the watched folder. */
  readonly path: string;
  readonly documentId: string;
  /** The written file's relative path. */
  readonly output: string;
  /** The photo's head when its kept result was exported, so a batch listener can tell a photo kept again since. */
  readonly head?: string;
}

export interface HotFolderDeps {
  readonly folders: Pick<PlatformFoldersSection, 'entries' | 'read' | 'write' | 'watch' | 'unwatch' | 'onChanged'>;
  isIngestable(name: string): boolean;
  /** With the config's project id, says whose record in the output subfolder is this project's. */
  readonly projectCreatedAt: number;
  /**
   * True while the project is in Recently deleted or gone. Nothing is then read, added, run or written, the ledger
   * included. Asked at every step, so it must be cheap.
   */
  projectDeleted(): boolean;
  /** Adds the photo to the project through the existing import path. */
  addPhoto(file: File): Promise<HotFolderAddResult>;
  /**
   * Starts the Look on these project photos through the existing run entry. `busy`: try again later. Getting many photos
   * ready takes a while: `watching` turns false on a pause, and nothing may be submitted after that.
   */
  runLook(documentIds: readonly string[], watching: () => boolean): Promise<HotFolderRunResult>;
  /** The photo's current head; `null` when it is no longer in the project. Asked for every photo at each status, so it must be cheap. */
  photoHead(documentId: string): string | null;
  /** The heads of the versions the photo still has beside its current one, in the form `photoHead` gives them. */
  earlierHeads(documentId: string): readonly string[];
  /** When the photo's current version took the place of the one before, as a Keep does and Undo takes back; null without one. */
  newVersionAt(documentId: string): number | null;
  /** Those of these photos on which the person kept a result of the Look, or their own edit in its place; null when that cannot be read. Only they are written. */
  keptPhotos(documentIds: readonly string[]): Promise<ReadonlySet<string> | null>;
  /** The kept result as a file to write, or null when it cannot be read. */
  exportPhoto(documentId: string): Promise<File | null>;
  /** Whether a project uses this file of the output subfolder as an original; then it is never replaced. */
  isOriginal(path: string, file: File): Promise<boolean>;
  /** Asked before a re-shot file is read. Without it a re-shot file is added as a new photo that takes the earlier output name. */
  reshot?(file: HotFolderReshotFile): HotFolderReshotAnswer | Promise<HotFolderReshotAnswer>;
  /** Puts a re-shot file's bytes into the earlier photo. Without it a `replace` answer is treated as `ask`. */
  replacePhoto?(documentId: string, file: File): Promise<HotFolderAddResult>;
  /** Called after each kept result is written when `onWrittenBatch` is not provided. A listener that throws is ignored. */
  onWritten?(written: HotFolderWritten): void;
  /**
   * Called with the kept results written in a collect pass: at its end, and every {@link HOT_FOLDER_WRITTEN_FLUSH_MS}
   * during a long one. A listener that throws is ignored.
   */
  onWrittenBatch?(written: readonly HotFolderWritten[]): void;
  onStatus?(status: HotFolderStatus): void;
  now?(): number;
  /** Runs `run` after `ms`; returns a cancel. Defaults to setTimeout. */
  schedule?(run: () => void, ms: number): () => void;
  /** The same for the regular check of a quiet folder. Defaults to setTimeout. */
  scheduleCheck?(run: () => void, ms: number): () => void;
}

export interface HotFolder {
  readonly config: HotFolderConfig;
  start(): Promise<void>;
  /** Stops watching; the ledger stays on disk and in memory. */
  pause(): Promise<void>;
  /** Writes any newly kept results; call when the project changes. */
  collectKept(): Promise<void>;
  /** Looks at the folder again on the next tick; during a pass it runs after that pass. */
  recheck(): void;
  /** Project photos whose Look was started: the next Keep of each is written, also when an earlier one was. */
  pendingKeptIds(): ReadonlySet<string>;
  /**
   * Runs `run` (a move that changes these photos without a Keep, such as undoing a Replace) with their writes held,
   * then re-bases each one on its head now, so only a later Keep is written.
   */
  holdWhile<T>(documentIds: readonly string[], run: () => Promise<T>): Promise<T>;
  status(): HotFolderStatus;
  /** Resolves once no pass is running or scheduled to run immediately (tests). */
  idle(): Promise<void>;
}

export type Pending = { readonly size: number; readonly modified: number };

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// ── Running hot folders ────────────────────────────────────────────────────────────────────────
// One per project, kept outside React so it keeps working when the project page is closed.

export const active = new Map<string, HotFolder>();
export const listeners = new Set<() => void>();
export function runningHotFolder(projectId: string): HotFolder | null {
  return active.get(projectId) ?? null;
}

/** Every hot folder switched on this session, watching or paused. */
export function runningHotFolders(): readonly HotFolder[] {
  return [...active.values()];
}

export function subscribeHotFolders(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

