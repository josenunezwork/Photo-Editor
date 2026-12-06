import type { BatchExportConflictPolicy } from '@/lib/library/batchExportSettings';

/**
 * Lock name that serializes folder lookups and writes across app tabs. The caller holds it around
 * `writeFolderFile`; delivery shares the same string so both paths exclude each other.
 */
export const FOLDER_EXPORT_LOCK = 'gimpshop-batch-export-folder';

export type FolderConflictWriteErrorCode = 'invalid-name' | 'target-is-directory' | 'write-unavailable';

/** A refusal the caller maps to its own copy; nothing has been written when it is thrown. */
export class FolderConflictWriteError extends Error {
  readonly code: FolderConflictWriteErrorCode;
  readonly fileName: string;

  constructor(code: FolderConflictWriteErrorCode, fileName: string) {
    super(`Folder export refused (${code}): ${JSON.stringify(fileName)}`);
    this.name = 'FolderConflictWriteError';
    this.code = code;
    this.fileName = fileName;
  }
}

export type FolderWriteResult =
  | { readonly status: 'written'; readonly name: string }
  | { readonly status: 'skipped-existing'; readonly name: string }
  | { readonly status: 'stopped' };

export interface FolderWriteOptions {
  readonly policy: BatchExportConflictPolicy;
  /** Fence: false means the export was cancelled or superseded; the writer stops without committing. */
  readonly current: () => boolean | Promise<boolean>;
  /** NFC lower-case keys of names known to exist in the folder; the writer adds every name it creates. */
  readonly names: Set<string>;
  /** NFC lower-case keys of names this export plans to write; de-collided names never take them. */
  readonly plannedNames: ReadonlySet<string>;
}

const MAX_NAME_BYTES = 255;
// C0 controls, DEL and C1 controls.
// eslint-disable-next-line no-control-regex -- control characters are exactly what this rejects.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/u;

export const folderNameKey = (name: string) => name.normalize('NFC').toLowerCase();

/** A single path segment the File System Access API can create without leaving the chosen folder. */
export function isValidFolderFileName(name: string): boolean {
  if (name.length === 0 || name === '.' || name === '..') return false;
  if (name.includes('/') || name.includes('\\')) return false;
  if (CONTROL_CHARACTER.test(name)) return false;
  return new TextEncoder().encode(name).length <= MAX_NAME_BYTES;
}

// A variable, so the `mode` field the DOM typings may lack passes as in delivery.
const EXCLUSIVE_WRITABLE = { mode: 'exclusive', keepExistingData: false };

const errorNamed = (error: unknown, name: string) => error instanceof DOMException && error.name === name;

async function occupied(directory: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await directory.getFileHandle(name);
    return true;
  } catch (error) {
    if (errorNamed(error, 'NotFoundError')) return false;
    if (errorNamed(error, 'TypeMismatchError')) return true;
    throw error;
  }
}

type NamedWrite = 'written' | 'taken' | 'stopped';

/**
 * Creates `name` only if it is still empty after the create call, then writes through an exclusive
 * writable that is committed only while the fence holds. Returns 'taken' when another writer got there.
 */
async function writeIfEmpty(
  directory: FileSystemDirectoryHandle,
  file: File,
  name: string,
  { current, names }: FolderWriteOptions,
): Promise<NamedWrite> {
  if (!await current()) return 'stopped';
  const handle = await directory.getFileHandle(name, { create: true });
  names.add(folderNameKey(name));
  if (!await current()) return 'stopped';
  // The create call can return a file placed here since the lookup.
  const emptyFile = await handle.getFile();
  if (emptyFile.size === 0 && await current()) {
    if (!handle.createWritable) throw new FolderConflictWriteError('write-unavailable', name);
    const writer = await handle.createWritable(EXCLUSIVE_WRITABLE);
    let closed = false;
    try {
      if (!await current()) return 'stopped';
      await writer.write(file);
      if (!await current()) return 'stopped';
      const checkEmpty = await handle.getFile();
      if (checkEmpty.size === 0 && await current()) {
        await writer.close();
        closed = true;
        return 'written';
      }
    } finally {
      if (!closed) await writer.abort?.().catch(() => {});
    }
  }
  return 'taken';
}

async function writeKeepBoth(
  directory: FileSystemDirectoryHandle,
  file: File,
  plannedName: string,
  options: FolderWriteOptions,
): Promise<FolderWriteResult> {
  const { current, names, plannedNames } = options;
  const dot = plannedName.lastIndexOf('.');
  const stem = dot >= 0 ? plannedName.slice(0, dot) : plannedName;
  const extension = dot >= 0 ? plannedName.slice(dot) : '';
  let name = plannedName;
  for (let suffix = 2; await current(); suffix++) {
    const key = folderNameKey(name);
    if (!names.has(key) && (name === plannedName || !plannedNames.has(key)) && !await occupied(directory, name)) {
      const outcome = await writeIfEmpty(directory, file, name, options);
      if (outcome === 'written') return { status: 'written', name };
      if (outcome === 'stopped') return { status: 'stopped' };
    }
    name = `${stem} (${suffix})${extension}`;
  }
  return { status: 'stopped' };
}

async function writeSkip(
  directory: FileSystemDirectoryHandle,
  file: File,
  plannedName: string,
  options: FolderWriteOptions,
): Promise<FolderWriteResult> {
  if (!await options.current()) return { status: 'stopped' };
  if (options.names.has(folderNameKey(plannedName)) || await occupied(directory, plannedName)) {
    return { status: 'skipped-existing', name: plannedName };
  }
  const outcome = await writeIfEmpty(directory, file, plannedName, options);
  if (outcome === 'written') return { status: 'written', name: plannedName };
  if (outcome === 'stopped') return { status: 'stopped' };
  return { status: 'skipped-existing', name: plannedName };
}

/** Writes only the exact planned name. Never removes an entry and never falls back to another name. */
async function writeReplace(
  directory: FileSystemDirectoryHandle,
  file: File,
  plannedName: string,
  { current, names }: FolderWriteOptions,
): Promise<FolderWriteResult> {
  if (!await current()) return { status: 'stopped' };
  let handle: FileSystemFileHandle;
  try {
    handle = await directory.getFileHandle(plannedName, { create: true });
  } catch (error) {
    if (errorNamed(error, 'TypeMismatchError')) throw new FolderConflictWriteError('target-is-directory', plannedName);
    throw error;
  }
  names.add(folderNameKey(plannedName));
  if (!await current()) return { status: 'stopped' };
  if (!handle.createWritable) throw new FolderConflictWriteError('write-unavailable', plannedName);
  // The writable stages into a swap file; the old bytes stay until close() commits.
  const writer = await handle.createWritable(EXCLUSIVE_WRITABLE);
  let closed = false;
  try {
    if (!await current()) return { status: 'stopped' };
    await writer.write(file);
    if (!await current()) return { status: 'stopped' };
    await writer.close();
    closed = true;
    return { status: 'written', name: plannedName };
  } finally {
    if (!closed) await writer.abort?.().catch(() => {});
  }
}

/**
 * Writes one export file into a picked folder under the chosen conflict policy.
 * `keep-both` takes the first free name among `name`, `name (2)`, ...; `skip` leaves an existing
 * file alone; `replace` overwrites only the exact planned name. The caller holds FOLDER_EXPORT_LOCK.
 */
export async function writeFolderFile(
  directory: FileSystemDirectoryHandle,
  file: File,
  plannedName: string,
  options: FolderWriteOptions,
): Promise<FolderWriteResult> {
  if (!isValidFolderFileName(plannedName)) throw new FolderConflictWriteError('invalid-name', plannedName);
  switch (options.policy) {
    case 'keep-both': return writeKeepBoth(directory, file, plannedName, options);
    case 'skip': return writeSkip(directory, file, plannedName, options);
    case 'replace': return writeReplace(directory, file, plannedName, options);
  }
}
