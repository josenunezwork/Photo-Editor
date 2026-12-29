import { exportNameKey } from '@/lib/library/batchExportNames';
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

/** A file that is already in the folder, as it was when it was looked at. */
export interface FileInFolder { readonly name: string; readonly handle: FileSystemFileHandle; readonly file: File }

/** Whether a file found under `found.name` may be written over by the one planned as `plannedName` (`mayReplaceFile`). */
export type ReplaceCheck = (found: FileInFolder, plannedName: string) => Promise<boolean>;

interface FolderWriteFacts {
  /** Fence: false means the export was cancelled or superseded; the writer stops without committing. */
  readonly current: () => boolean | Promise<boolean>;
  /** NFC lower-case keys of names known to exist in the folder; the writer adds every name it creates. */
  readonly names: Set<string>;
  /** NFC lower-case keys of names this export plans to write; de-collided names never take them. */
  readonly plannedNames: ReadonlySet<string>;
}

/** Replacing needs the check: no caller can write over a file without saying whose it is. */
export type FolderWriteOptions = FolderWriteFacts & (
  | { readonly policy: Exclude<BatchExportConflictPolicy, 'replace'> }
  | { readonly policy: 'replace'; readonly mayReplace: ReplaceCheck });

const MAX_NAME_BYTES = 255;
const UTF8_ENCODER = new TextEncoder();
// C0 controls, DEL and C1 controls.
// eslint-disable-next-line no-control-regex -- control characters are exactly what this rejects.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/u;

function utf8ByteLength(value: string): number {
  return UTF8_ENCODER.encode(value).length;
}

/** Trims `value` on Unicode code-point boundaries so its UTF-8 encoding fits within `maxBytes`. */
function trimUtf8Bytes(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  if (utf8ByteLength(value) <= maxBytes) return value;
  let bytes = 0;
  let end = 0;
  for (const char of value) {
    const charBytes = utf8ByteLength(char);
    if (bytes + charBytes > maxBytes) break;
    bytes += charBytes;
    end += char.length;
  }
  return value.slice(0, end);
}

/** Keeps de-collided `${stem} (${suffix})${extension}` within MAX_NAME_BYTES on UTF-8 boundaries. */
function keepBothCandidateName(plannedName: string, stem: string, extension: string, suffix: number): string {
  const tag = ` (${suffix.toString()})`;
  const maxStemBytes = MAX_NAME_BYTES - utf8ByteLength(tag) - utf8ByteLength(extension);
  if (maxStemBytes >= 0) {
    return `${trimUtf8Bytes(stem, maxStemBytes)}${tag}${extension}`;
  }
  return `${trimUtf8Bytes(plannedName, MAX_NAME_BYTES - utf8ByteLength(tag))}${tag}`;
}

/** The planners' own key, so a planned name and a name found in the folder compare the same way. */
export const folderNameKey = exportNameKey;

/** A single path segment the File System Access API can create without leaving the chosen folder. */
export function isValidFolderFileName(name: string): boolean {
  if (name.length === 0 || name === '.' || name === '..') return false;
  if (name.includes('/') || name.includes('\\')) return false;
  if (CONTROL_CHARACTER.test(name)) return false;
  return utf8ByteLength(name) <= MAX_NAME_BYTES;
}

// A variable, so the `mode` field the DOM typings may lack passes as in delivery.
const EXCLUSIVE_WRITABLE = { mode: 'exclusive', keepExistingData: false };

const errorNamed = (error: unknown, name: string) => error instanceof DOMException && error.name === name;

type SlotState = 'missing' | 'empty' | 'occupied';

async function inspectSlot(
  directory: FileSystemDirectoryHandle,
  name: string,
  checkEmpty: boolean,
): Promise<SlotState> {
  try {
    const handle = await directory.getFileHandle(name);
    if (checkEmpty && typeof handle.getFile === 'function' && (await handle.getFile()).size === 0) {
      return 'empty';
    }
    return 'occupied';
  } catch (error) {
    if (errorNamed(error, 'NotFoundError')) return 'missing';
    if (errorNamed(error, 'TypeMismatchError')) return 'occupied';
    throw error;
  }
}

async function occupied(directory: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  return (await inspectSlot(directory, name, false)) !== 'missing';
}

type NamedWrite = 'written' | 'taken' | 'stopped';

/**
 * Removes the entry this call created when its write did not commit, so Stop or a failed write
 * leaves no 0-byte file for the next export to step around. Only an entry that is still empty is
 * removed: bytes there belong to another writer.
 */
async function discardEmptyPlaceholder(
  directory: FileSystemDirectoryHandle,
  handle: FileSystemFileHandle,
  name: string,
  names: Set<string>,
): Promise<void> {
  try {
    if ((await handle.getFile()).size !== 0) return;
    await directory.removeEntry(name);
    names.delete(folderNameKey(name));
  } catch {
    // The placeholder stays; the write's own outcome is what the caller reports.
  }
}

/** Writes through an exclusive writable that is committed only while the fence holds and `mayCommit` agrees. */
async function commitWhileCurrent(
  handle: FileSystemFileHandle,
  file: File,
  name: string,
  current: FolderWriteOptions['current'],
  mayCommit: () => Promise<boolean> = async () => true,
): Promise<NamedWrite> {
  if (!handle.createWritable) throw new FolderConflictWriteError('write-unavailable', name);
  // The writable stages into a swap file; the entry keeps its bytes until close() commits.
  const writer = await handle.createWritable(EXCLUSIVE_WRITABLE);
  let closed = false;
  try {
    if (!await current()) return 'stopped';
    await writer.write(file);
    if (!await current()) return 'stopped';
    if (!await mayCommit()) return 'taken';
    if (!await current()) return 'stopped';
    await writer.close();
    closed = true;
    return 'written';
  } finally {
    if (!closed) await writer.abort?.().catch(() => {});
  }
}

/**
 * Creates `name` only if it is still empty after the create call, then commits the bytes while the
 * fence holds. Returns 'taken' when another writer got there. The caller has just seen the name free.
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
  const stillEmpty = async () => (await handle.getFile()).size === 0;
  const write = async (): Promise<NamedWrite> => {
    if (!await current()) return 'stopped';
    // The create call can return a file placed here since the lookup.
    if (!await stillEmpty()) return 'taken';
    if (!await current()) return 'stopped';
    return commitWhileCurrent(handle, file, name, current, stillEmpty);
  };
  let outcome: NamedWrite | 'failed' = 'failed';
  try {
    outcome = await write();
    return outcome;
  } finally {
    if (outcome !== 'written') await discardEmptyPlaceholder(directory, handle, name, names);
  }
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
    const isPlanned = name === plannedName;
    if (isPlanned || (!names.has(key) && !plannedNames.has(key))) {
      // Only the planned name reuses a 0-byte placeholder left when a tab closed mid-write;
      // de-collided names ("name (2)") never write into an existing file, empty or not.
      const slot = await inspectSlot(directory, name, isPlanned);
      if (slot === 'empty' || (slot === 'missing' && !names.has(key))) {
        const outcome = await writeIfEmpty(directory, file, name, options);
        if (outcome === 'written') return { status: 'written', name };
        if (outcome === 'stopped') return { status: 'stopped' };
      }
    }
    name = keepBothCandidateName(plannedName, stem, extension, suffix);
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
  const key = folderNameKey(plannedName);
  // A 0-byte file at the exact planned name is a placeholder left by a closed tab;
  // a missing entry whose key is already in `names` means a case or normalization variant exists.
  const slot = await inspectSlot(directory, plannedName, true);
  if (slot === 'occupied' || (slot === 'missing' && options.names.has(key))) {
    return { status: 'skipped-existing', name: plannedName };
  }
  const outcome = await writeIfEmpty(directory, file, plannedName, options);
  if (outcome === 'written') return { status: 'written', name: plannedName };
  if (outcome === 'stopped') return { status: 'stopped' };
  return { status: 'skipped-existing', name: plannedName };
}

/** The file under `name`, null when the name is free. A file that cannot be read has no `file`. */
async function lookAt(directory: FileSystemDirectoryHandle, name: string): Promise<{ handle: FileSystemFileHandle; file: File | null } | null> {
  try {
    const handle = await directory.getFileHandle(name);
    return { handle, file: await handle.getFile().catch(() => null) };
  } catch (error) {
    if (errorNamed(error, 'NotFoundError')) return null;
    throw error;
  }
}

/**
 * Takes the planned name, or the first numbered one, that is free or holds a file `mayReplace` agrees to. Any other
 * file stays as it is and the new one goes beside it.
 */
async function writeReplace(
  directory: FileSystemDirectoryHandle,
  file: File,
  plannedName: string,
  options: FolderWriteOptions & { readonly policy: 'replace' },
): Promise<FolderWriteResult> {
  const { current, names, plannedNames, mayReplace } = options;
  const dot = plannedName.lastIndexOf('.');
  const stem = dot >= 0 ? plannedName.slice(0, dot) : plannedName;
  const extension = dot >= 0 ? plannedName.slice(dot) : '';
  let name = plannedName;
  for (let suffix = 2; await current(); suffix++) {
    if (name === plannedName || !plannedNames.has(folderNameKey(name))) {
      let outcome: NamedWrite = 'taken';
      try {
        const found = await lookAt(directory, name);
        if (!found) outcome = await writeIfEmpty(directory, file, name, options);
        else if (found.file && await mayReplace({ name, handle: found.handle, file: found.file }, plannedName)) {
          const { size, lastModified } = found.file;
          outcome = await commitWhileCurrent(found.handle, file, name, current, async () => {
            const now = await found.handle.getFile();
            return now.size === size && now.lastModified === lastModified;
          });
        }
      } catch (error) {
        if (!errorNamed(error, 'TypeMismatchError')) throw error;
        if (name === plannedName) throw new FolderConflictWriteError('target-is-directory', plannedName);
      }
      if (outcome === 'written') {
        names.add(folderNameKey(name));
        return { status: 'written', name };
      }
      if (outcome === 'stopped') return { status: 'stopped' };
    }
    name = keepBothCandidateName(plannedName, stem, extension, suffix);
  }
  return { status: 'stopped' };
}

/**
 * Writes one export file into a picked folder under the chosen conflict policy.
 * `keep-both` takes the first free name among `name`, `name (2)`, ...; `skip` leaves an existing
 * file alone; `replace` overwrites only a file `mayReplace` agrees to. The caller holds FOLDER_EXPORT_LOCK.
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
