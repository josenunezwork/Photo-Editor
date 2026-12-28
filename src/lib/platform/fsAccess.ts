// Thin, feature-detected wrapper around the File System Access API
// (https://developer.mozilla.org/docs/Web/API/File_System_API). Chromium-only
// today, so every caller must gate its UI on supportsFileSystemAccess() /
// supportsDirectoryPicker() and branch to a fallback (multi-file <input>,
// drag-drop) when they return false — Safari/Firefox never break. Kept separate,
// typed via src/types/fs-access.d.ts, and window/handle injectable so the whole
// flow (unsupported → null, depth/count caps, permission ordering) can be
// unit-tested in the Node vitest env. Mirrors the eyeDropper.ts idiom.

import { beginOpening } from './openingWait';

/** A file selected via the picker, paired with its re-openable handle. */
export interface PickedFile {
  file: File;
  handle: FileSystemFileHandle;
}

/** One openable entry discovered while enumerating a picked directory. */
export interface OpenableFile {
  file: File;
  handle: FileSystemFileHandle;
  /** Slash-joined path relative to the scanned directory, e.g. "sub/pic.png". */
  path: string;
}

/** Options for a bounded, optionally cancellable directory scan. */
export interface DirectoryScanOptions {
  /** Levels to descend; 1 = direct children only. Default 2. */
  maxDepth?: number;
  /** Hard ceiling on files collected. Default 200. */
  maxFiles?: number;
  signal?: AbortSignal;
  /** Reports the number of matching files read. The total is unknown while walking. */
  onProgress?: (found: number) => void;
}

/**
 * Levels {@link listOpenableFilesInDirectory} descends by default.
 *
 * Exported alongside {@link DIRECTORY_SCAN_MAX_FILES} so the components that
 * pick a folder state the same bound the walk enforces, instead of repeating the
 * literals — three of them did, and every folder tooltip in the product promised
 * "every image" while the walk stopped here.
 */
export const DIRECTORY_SCAN_MAX_DEPTH = 2;

/** Depth cap for scans that import into a Library project. */
export const PROJECT_DIRECTORY_SCAN_MAX_DEPTH = 6;

/** Default file cap used when scanning a folder to open editor tabs. */
export const DIRECTORY_SCAN_MAX_FILES = 200;

const DEFAULT_MAX_DEPTH = DIRECTORY_SCAN_MAX_DEPTH;
const DEFAULT_MAX_FILES = DIRECTORY_SCAN_MAX_FILES;
const DIRECTORY_SCAN_SLICE_ENTRIES = 64;

/** The subset of `window` we touch — structural so tests can inject a fake. */
interface FsAccessWindow {
  showOpenFilePicker?: (
    options?: OpenFilePickerOptions,
  ) => Promise<FileSystemFileHandle[]>;
  showDirectoryPicker?: (
    options?: DirectoryPickerOptions,
  ) => Promise<FileSystemDirectoryHandle>;
  showSaveFilePicker?: (
    options?: SaveFilePickerOptions,
  ) => Promise<FileSystemFileHandle>;
}

function resolveWindow(win?: FsAccessWindow): FsAccessWindow | null {
  if (win) {
    return win;
  }

  return typeof window === 'undefined'
    ? null
    : (window as unknown as FsAccessWindow);
}

/** True when the user simply dismissed a picker (Esc / cancel), not a real error. */
export function isFsAccessAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/** True when showOpenFilePicker exists — i.e. lossless file open with handles. */
export function supportsFileSystemAccess(win?: FsAccessWindow): boolean {
  const target = resolveWindow(win);

  return Boolean(target && typeof target.showOpenFilePicker === 'function');
}

/** True when showDirectoryPicker exists — i.e. real folder import. */
export function supportsDirectoryPicker(win?: FsAccessWindow): boolean {
  const target = resolveWindow(win);

  return Boolean(target && typeof target.showDirectoryPicker === 'function');
}

/** True when showSaveFilePicker exists: a first save can go to a file the person chooses. */
export function supportsSaveFilePicker(win?: FsAccessWindow): boolean {
  const target = resolveWindow(win);

  return Boolean(target && typeof target.showSaveFilePicker === 'function');
}

/** True when the browser wants a fresh click or key press before it opens a picker. */
export function isFsAccessGestureRefusal(error: unknown): boolean {
  return error instanceof Error && error.name === 'SecurityError';
}

/**
 * Open the native Save dialog and resolve to the chosen file, or `null` when
 * the API is unavailable OR the user cancels. Non-cancel errors propagate.
 *
 * The browser itself empties an existing file the moment it is chosen, so have
 * the bytes ready before calling: nothing that can fail may sit in between.
 */
export async function pickSaveFile(
  suggestedName: string,
  acceptTypes?: FilePickerAcceptType[],
  win?: FsAccessWindow,
): Promise<FileSystemFileHandle | null> {
  const target = resolveWindow(win);

  if (!target || typeof target.showSaveFilePicker !== 'function') {
    return null;
  }

  try {
    return await target.showSaveFilePicker({
      suggestedName,
      excludeAcceptAllOption: Boolean(acceptTypes?.length),
      types: acceptTypes && acceptTypes.length > 0 ? acceptTypes : undefined,
    });
  } catch (error) {
    if (isFsAccessAbort(error)) {
      return null;
    }

    throw error;
  }
}

/**
 * Open the native single-file picker and resolve to the file plus its
 * re-openable handle, or `null` when the API is unavailable OR the user
 * cancels (both mean "no selection" to callers). Non-cancel errors propagate.
 */
export async function pickOpenFile(
  acceptTypes?: FilePickerAcceptType[],
  win?: FsAccessWindow,
): Promise<PickedFile | null> {
  const target = resolveWindow(win);

  if (!target || typeof target.showOpenFilePicker !== 'function') {
    return null;
  }

  try {
    const [handle] = await target.showOpenFilePicker({
      multiple: false,
      excludeAcceptAllOption: false,
      types: acceptTypes && acceptTypes.length > 0 ? acceptTypes : undefined,
    });

    if (!handle) {
      return null;
    }

    const file = await handle.getFile();

    return { file, handle };
  } catch (error) {
    if (isFsAccessAbort(error)) {
      return null;
    }

    throw error;
  }
}

/**
 * Open the native multi-file picker and resolve to every picked file paired
 * with its re-openable handle, or `null` when the API is unavailable OR the user
 * cancels. Mirrors {@link pickOpenFile} but `multiple: true` — the IMP9 bulk
 * ingest path captures a handle per file so Chromium drops/picks store cheap
 * `{ kind: 'handle' }` refs instead of spending the tile budget. Non-cancel
 * errors propagate.
 */
export async function pickOpenFiles(
  acceptTypes?: FilePickerAcceptType[],
  win?: FsAccessWindow,
): Promise<PickedFile[] | null> {
  const target = resolveWindow(win);

  if (!target || typeof target.showOpenFilePicker !== 'function') {
    return null;
  }

  try {
    const handles = await target.showOpenFilePicker({
      multiple: true,
      excludeAcceptAllOption: false,
      types: acceptTypes && acceptTypes.length > 0 ? acceptTypes : undefined,
    });

    const picked: PickedFile[] = [];

    for (const handle of handles) {
      const opening = beginOpening(handle.name, 'reading');
      try {
        picked.push({ file: await opening.race(handle.getFile()), handle });
      } finally {
        opening.end();
      }
    }

    return picked;
  } catch (error) {
    if (isFsAccessAbort(error)) {
      return null;
    }

    throw error;
  }
}

/**
 * Open the native directory picker and resolve to the directory handle, or
 * `null` when unavailable OR cancelled. Non-cancel errors propagate.
 */
export async function pickDirectory(
  win?: FsAccessWindow,
  mode: 'read' | 'readwrite' = 'read',
): Promise<FileSystemDirectoryHandle | null> {
  const target = resolveWindow(win);

  if (!target || typeof target.showDirectoryPicker !== 'function') {
    return null;
  }

  try {
    return await target.showDirectoryPicker({ mode });
  } catch (error) {
    if (isFsAccessAbort(error)) {
      return null;
    }

    throw error;
  }
}

/**
 * List matching files from a bounded directory scan. Call the scanner directly
 * when the caller needs to report skipped subfolders.
 */
export async function listOpenableFilesInDirectory(
  directory: FileSystemDirectoryHandle,
  isOpenable: (fileName: string) => boolean,
  options: DirectoryScanOptions = {},
): Promise<OpenableFile[]> {
  const { entries } = await scanOpenableFilesInDirectory(directory, isOpenable, options);
  return entries;
}

export interface UnreadableDirectoryFile {
  readonly name: string;
  readonly path: string;
  readonly error: unknown;
}

export interface DirectoryScanResult {
  entries: OpenableFile[];
  /** Subfolders encountered but not entered at the depth limit. */
  skippedDirectoriesAtMaxDepth: number;
  /** Files whose metadata or contents could not be read (`entry.getFile()` threw). */
  unreadableFiles: readonly UnreadableDirectoryFile[];
  /** Subfolders whose contents could not be listed (`dir.values()` threw). */
  unreadableDirectories: number;
}

/** Enumerate matching files within the file and depth caps, starting at depth one. */
export async function scanOpenableFilesInDirectory(
  directory: FileSystemDirectoryHandle,
  isOpenable: (fileName: string) => boolean,
  options: DirectoryScanOptions = {},
): Promise<DirectoryScanResult> {
  const maxDepth = Math.max(1, options.maxDepth ?? DEFAULT_MAX_DEPTH);
  const maxFiles = Math.max(0, options.maxFiles ?? DEFAULT_MAX_FILES);
  const { onProgress, signal } = options;
  const collected: OpenableFile[] = [];
  const unreadableFiles: UnreadableDirectoryFile[] = [];
  let skippedDirectoriesAtMaxDepth = 0;
  let unreadableDirectories = 0;

  signal?.throwIfAborted();
  if (maxFiles === 0 || typeof directory.values !== 'function') {
    return { entries: collected, skippedDirectoriesAtMaxDepth, unreadableFiles, unreadableDirectories };
  }

  let sliceEntries = 0;
  let reported = 0;
  const reportProgress = () => {
    if (!onProgress || signal?.aborted || collected.length === reported) return;
    reported = collected.length;
    onProgress(reported);
  };

  const visit = async (
    dir: FileSystemDirectoryHandle,
    depth: number,
    prefix: string,
  ): Promise<void> => {
    for await (const entry of dir.values()) {
      signal?.throwIfAborted();
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;

      if (entry.kind === 'file') {
        if (isOpenable(entry.name)) {
          try {
            const file = await entry.getFile();
            signal?.throwIfAborted();
            collected.push({ file, handle: entry, path });
          } catch (error) {
            if (signal?.aborted) throw error;
            unreadableFiles.push({ name: entry.name, path, error });
          }
        }
      } else if (entry.kind === 'directory') {
        if (depth < maxDepth) {
          try {
            await visit(entry, depth + 1, path);
          } catch (error) {
            if (signal?.aborted) throw error;
            unreadableDirectories += 1;
          }
        } else {
          skippedDirectoriesAtMaxDepth += 1;
        }
      }

      if (collected.length >= maxFiles) return;
      sliceEntries += 1;
      if (sliceEntries >= DIRECTORY_SCAN_SLICE_ENTRIES && (onProgress || signal)) {
        sliceEntries = 0;
        // Promise continuations alone can starve paint and input when reads resolve immediately.
        // Count all entries so a folder with few matching images still gives Stop a turn.
        reportProgress();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        signal?.throwIfAborted();
      }
    }
  };

  onProgress?.(0);
  signal?.throwIfAborted();
  await visit(directory, 1, '');
  reportProgress();
  signal?.throwIfAborted();
  // A disk lists a folder in an order of its own ("mug 1, mug 6, mug 5"). A folder's own files come before its subfolders'.
  const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const folderOf = ({ path }: OpenableFile) => path.slice(0, path.lastIndexOf('/') + 1);
  collected.sort((a, b) => names.compare(folderOf(a), folderOf(b)) || names.compare(a.file.name, b.file.name));

  return { entries: collected, skippedDirectoriesAtMaxDepth, unreadableFiles, unreadableDirectories };
}

/**
 * Ensure read permission for a (possibly persisted) handle: query first, and
 * only prompt via requestPermission when not already granted. Resolves `true`
 * when read access is available. When the permission API is absent it resolves
 * `true` so callers can still attempt getFile() and surface any real error.
 */
export async function ensureReadPermission(
  handle: FileSystemHandle,
): Promise<boolean> {
  return await askPermission(handle, 'read') === 'granted';
}

/** `cancelled`: the person stopped waiting for the browser's question. Nobody refused, so nothing should say so. */
export type PermissionAnswer = 'granted' | 'refused' | 'cancelled';

/** `ensureReadPermission` for a caller that must tell a refusal from a Cancel. */
export function askReadPermission(handle: FileSystemHandle): Promise<PermissionAnswer> {
  return askPermission(handle, 'read');
}

/** Request write permission for an already user-captured file handle. */
export async function ensureReadWritePermission(
  handle: FileSystemFileHandle,
): Promise<boolean> {
  return await askPermission(handle, 'readwrite') === 'granted';
}

async function askPermission(
  handle: FileSystemHandle,
  mode: 'read' | 'readwrite',
): Promise<PermissionAnswer> {
  const query = handle.queryPermission;

  if (typeof query !== 'function') {
    return 'granted';
  }

  const descriptor: FileSystemHandlePermissionDescriptor = { mode };
  const current = await query.call(handle, descriptor);

  if (current === 'granted') {
    return 'granted';
  }

  const request = handle.requestPermission;

  if (typeof request !== 'function') {
    return 'refused';
  }

  // The browser's question can stay open for ever, so the app says what it waits for and offers a way out.
  const opening = beginOpening(handle.name, mode === 'read' ? 'asking-read' : 'asking-write');
  try {
    return await opening.race(request.call(handle, descriptor)) === 'granted' ? 'granted' : 'refused';
  } catch (error) {
    if (opening.signal.aborted) return 'cancelled';
    throw error;
  } finally {
    opening.end();
  }
}

/**
 * Write a complete archive to an already-authorized file handle. A resolved
 * return means the stream `close()` resolved; callers still fence the exact
 * captured tab/document before moving their savepoint.
 */
export async function writeFileHandle(handle: FileSystemFileHandle, bytes: Uint8Array): Promise<void> {
  const createWritable = handle.createWritable;

  if (typeof createWritable !== 'function') {
    throw new Error('This browser cannot write back to the opened file.');
  }

  let writable: FileSystemWritableFileStream;
  try {
    writable = await createWritable.call(handle);
  } catch (error) {
    throw new FileHandleWriteError('create-writable', error);
  }
  try {
    // Copy into an ordinary ArrayBuffer. `Uint8Array` may be backed by a
    // SharedArrayBuffer in the type system, which the File System API correctly
    // does not accept as a write payload.
    try {
      await writable.write(new Uint8Array(bytes).buffer);
    } catch (error) {
      throw new FileHandleWriteError('write', error);
    }
    try {
      await writable.close();
    } catch (error) {
      throw new FileHandleWriteError('close', error);
    }
  } catch (error) {
    try {
      await writable.abort?.(error);
    } catch {
      // Preserve the initial write/close failure as the actionable signal.
    }
    throw error;
  }
}

/** A write stage is intentionally public so UI recovery copy can be precise. */
export class FileHandleWriteError extends Error {
  constructor(
    readonly stage: 'create-writable' | 'write' | 'close',
    readonly cause: unknown,
  ) {
    super(`File System Access ${stage} failed: ${cause instanceof Error ? cause.message : 'unknown error'}`);
    this.name = 'FileHandleWriteError';
  }
}

/**
 * Extract a File System Access handle from a drag-drop DataTransferItem, or
 * `null` when the API is unavailable or the item is not an entry. Never throws.
 */
export async function getHandleFromDataTransferItem(
  item: DataTransferItem,
): Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null> {
  const getHandle = item.getAsFileSystemHandle;

  if (typeof getHandle !== 'function') {
    return null;
  }

  try {
    const handle = await getHandle.call(item);

    return handle ?? null;
  } catch {
    return null;
  }
}
