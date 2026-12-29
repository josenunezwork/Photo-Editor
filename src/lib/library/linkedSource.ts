import { sha256Blob } from '@/lib/automation/core/digest';
import { photoReplacementEpoch } from '@/lib/library/projectPhotoHead';
import { mimeForName } from '@/lib/platform/desktopFileOpen';
import { askReadPermission } from '@/lib/platform/fsAccess';
import { beginOpening } from '@/lib/platform/openingWait';
import { getPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import type { LibraryDocumentFolderSource, LibraryDocumentHandleSource, LibraryDocumentRef, LibraryDocumentSource, LinkedFileDate, LinkedFileFacts } from '@/lib/library/types';

/** A project photo's linked original held as a browser file handle. */
export type LinkedSource = LibraryDocumentHandleSource;

/** Any linked original on this device: a browser file handle or a desktop folder-grant file. */
export type AnyLinkedSource = LinkedSource | LibraryDocumentFolderSource;

/** A caller-owned read check, such as a query-only check for background work. */
export type LinkedReadPermission = (handle: FileSystemFileHandle) => Promise<boolean>;

export interface ReadLinkedFileOptions {
  /** true: query, then ask the person if needed. false: query only, never ask. */
  readonly prompt: boolean;
  /**
   * The photo this file is read for, when the bytes are written onto it or leave with it: a file that is no longer the
   * one the photo was added from is refused as `replaced`. `'whatever-is-there'` only for a read that shows the file,
   * takes it in as a new photo, or compares the bytes itself.
   */
  readonly mustBe: LibraryDocumentRef | 'whatever-is-there';
  /** Replaces the check `prompt` picks. null skips the check (the caller already holds access). */
  readonly permission?: LinkedReadPermission | null;
  /** A File this tab already opened: the check still runs, the file is not read again. */
  readonly opened?: File;
  /** Asked after the check and before the file is read; false stops without reading. */
  readonly stillWanted?: () => boolean;
}

export type LinkedReadResult =
  | { readonly ok: true; readonly file: File }
  /** Not a linked source (a snapshot, a photo from another device), or a folder file with no host `folders` section (the web). */
  | { readonly ok: false; readonly reason: 'unavailable' }
  /** The read check refused; the file was not opened. */
  | { readonly ok: false; readonly reason: 'denied' }
  /** `stillWanted` said no after the check, or the person cancelled the wait; the file was not opened. */
  | { readonly ok: false; readonly reason: 'cancelled' }
  /** Another file lies under the name now; see `mustBe`. The error's message is for the person. */
  | { readonly ok: false; readonly reason: 'replaced'; readonly error: DOMException }
  /** Opening the file failed: gone from disk, or this tab lost access. `error` is the original rejection. */
  | { readonly ok: false; readonly reason: 'missing' | 'no-access'; readonly error: DOMException };

const UNREADABLE_NAMES = ['NotFoundError', 'NotAllowedError', 'SecurityError'];

/** The name of the error a replaced file gives, for code that must not load this module. */
export const REPLACED_FILE_ERROR = 'LinkedFileReplacedError';
const REPLACED_FILE = 'Its file was replaced after the photo was added. Choose in the project whether it is the same product or another photo.';
const FILE_GONE = 'Another photo lies under the name of its file. Put its own file back to use it.';

/** What the photo's linked file, or the one its saved edit was made from, held when it was added. Undefined when unknown. */
export function linkedFileFacts(ref: LibraryDocumentRef): LinkedFileFacts | undefined {
  const { linkedFile, source, sourceByteHash } = ref;
  if (source.kind === 'handle' || source.kind === 'folder') {
    return sourceByteHash === undefined || linkedFile?.hash === sourceByteHash ? linkedFile : { hash: sourceByteHash };
  }
  // After a Replace the kept link names the file of the photo before it.
  if (!(ref.originalHandle || ref.originalFolder) || photoReplacementEpoch(ref) !== 0) return undefined;
  // A look's Keep on an older record left the hash with the original it archived.
  const hash = ref.versions?.find(version => version.sourceByteHash !== undefined)?.sourceByteHash;
  return linkedFile ?? (hash === undefined ? undefined : { hash });
}

/**
 * True for the rare photo without an edit whose record holds nothing of its file (an Undo of an edit once dropped it). Its
 * file is read as it is; the project page and the export name it instead. Once the app noted a size and date, it is refused too.
 */
export const isLinkedFileTakenAsIs = (ref: LibraryDocumentRef): boolean => ref.source.kind !== 'snapshot' && linkedFileFacts(ref) === undefined;

/** What reading a file's bytes said, so that a file whose date alone changed is read once. */
const readBefore = new Map<string, boolean>();
type KnownFile = LinkedFileFacts & { readonly hash: string };
const readKey = ({ hash }: KnownFile, size: number, modified?: number): string => `${hash}:${size.toString()}:${modified?.toString() ?? ''}`;

/** True when this file was compared by its bytes before, or a file of its size was refused where a read has no date. */
export const wasLinkedFileRead = (facts: KnownFile, { size, modified }: LinkedFileDate): boolean =>
  readBefore.has(readKey(facts, size, modified)) || readBefore.has(readKey(facts, size));

/**
 * What size and date say of a photo's file when its bytes were never recorded. A file dated after the photo was added is
 * another one; an older date proves nothing, so such a photo is named before an export (see `isLinkedFileUnproven`).
 */
export function fitsByDate(ref: LibraryDocumentRef, size: number, modified?: number): boolean {
  const facts = linkedFileFacts(ref);
  const { another } = facts ?? {};
  if (another?.size === size && (modified === undefined || another.modified === modified)) return false;
  if (facts?.size !== undefined) return facts.size === size && (modified === undefined || facts.modified === modified);
  return !(modified !== undefined && modified > ref.addedAt && photoReplacementEpoch(ref) === 0);
}

/** True for a photo with a linked file, or a kept one, that nothing on record can tell from another file. */
export function isLinkedFileUnproven(ref: LibraryDocumentRef): boolean {
  const isLinked = isAnyLinkedSource(ref.source) || ((ref.originalHandle || ref.originalFolder) !== undefined && photoReplacementEpoch(ref) === 0);
  return isLinked && linkedFileFacts(ref)?.hash === undefined;
}

/**
 * True when `file` holds the bytes `facts` tells of. Size and date answer first, the bytes are read only when those leave
 * it open. `modified` is the file's own date; a folder read has none.
 */
export async function isSameLinkedFile(facts: KnownFile, file: Blob, modified?: number): Promise<boolean> {
  const { hash, size, modified: known } = facts;
  if (size !== undefined && size !== file.size) return false;
  if (size !== undefined && known !== undefined && known === modified) return true;
  const key = readKey(facts, file.size, modified);
  const said = modified === undefined ? undefined : readBefore.get(key);
  if (said !== undefined) return said;
  const isSame = await sha256Blob(file) === hash;
  if (modified !== undefined || !isSame) readBefore.set(key, isSame);
  return isSame;
}

export function isLinkedSource(source: LibraryDocumentSource): source is LinkedSource {
  return source.kind === 'handle';
}

/** A file in a desktop folder grant; read only through `readLinkedFile`. */
export function isFolderLinkedSource(source: LibraryDocumentSource): source is LibraryDocumentFolderSource {
  return source.kind === 'folder';
}

/** True for either a browser file handle or a desktop folder-grant file (both read via `readLinkedFile`). */
export function isAnyLinkedSource(source: LibraryDocumentSource): source is AnyLinkedSource {
  return source.kind === 'handle' || source.kind === 'folder';
}

/** The browser file handle behind a source, when it has one (a folder file has none). */
export function linkedFileHandle(source: LibraryDocumentSource): FileSystemFileHandle | undefined {
  return source.kind === 'handle' ? source.handle : undefined;
}

/** Both sources name the same file in the same folder grant. */
export function sameFolderFile(left: LibraryDocumentSource, right: LibraryDocumentSource): boolean {
  return left.kind === 'folder' && right.kind === 'folder' && left.grantId === right.grantId && left.path === right.path;
}

function folderFileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** The linked file's own name, or null when the photo has no linked original. */
export function linkedSourceName(ref: { readonly source: LibraryDocumentSource }): string | null {
  if (ref.source.kind === 'folder') return folderFileName(ref.source.path);
  return isLinkedSource(ref.source) ? ref.source.handle.name : null;
}

async function queryOnly(handle: FileSystemFileHandle): Promise<boolean> {
  return typeof handle.queryPermission !== 'function' || await handle.queryPermission({ mode: 'read' }) === 'granted';
}

/** Raised for a folder read the shell refused for a reason other than a gone file or grant. */
export class FolderLinkedReadError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`The linked folder file could not be read (${code}).`);
    this.name = 'FolderLinkedReadError';
    this.code = code;
  }
}

// The shell answers `not-found` both for a deleted file and for a forgotten grant; one
// `grants` call tells them apart. A damaged grants list stays distinct from a missing file.
async function folderGrantKnown(folders: PlatformFoldersSection, grantId: string): Promise<'known' | 'forgotten' | 'damaged'> {
  try {
    const grants = await folders.grants({});
    if (!grants.ok) return grants.code === 'damaged' ? 'damaged' : 'known';
    return grants.value.some(grant => grant.id === grantId) ? 'known' : 'forgotten';
  } catch {
    return 'known';
  }
}

// For a file this tab already opened: the grant must still be listed, and a failed `grants`
// call counts as revoked, so a forgotten folder never keeps feeding bytes already in memory.
async function folderGrantStillListed(folders: PlatformFoldersSection, grantId: string): Promise<boolean> {
  try {
    const grants = await folders.grants({});
    return grants.ok && grants.value.some(grant => grant.id === grantId);
  } catch {
    return false;
  }
}

/**
 * A folder-granted file, read through the host's `folders.read`. No browser permission check
 * applies (the grant is the permission), so `prompt` and `permission` are ignored. With `opened`
 * the grant is checked first (forgotten: `denied`) and the file is not read again; `stillWanted`
 * behaves as for a handle. The File is typed from its extension, as a handle's `getFile()` is.
 * The web has no `folders` section: `unavailable`.
 */
async function readFolderLinkedFile(source: LibraryDocumentFolderSource, options: ReadLinkedFileOptions): Promise<LinkedReadResult> {
  const folders = getPlatformHost().folders;
  if (!folders) return { ok: false, reason: 'unavailable' };
  if (options.opened && !await folderGrantStillListed(folders, source.grantId)) return { ok: false, reason: 'denied' };
  if (options.stillWanted && !options.stillWanted()) return { ok: false, reason: 'cancelled' };
  if (options.opened) return { ok: true, file: options.opened };
  const read = await folders.read({ grantId: source.grantId, path: source.path });
  if (read.ok) {
    const name = folderFileName(source.path);
    return { ok: true, file: new File([read.value as Uint8Array<ArrayBuffer>], name, { type: mimeForName(name) }) };
  }
  if (read.code === 'not-found') {
    const grantState = await folderGrantKnown(folders, source.grantId);
    if (grantState === 'known') {
      return { ok: false, reason: 'missing', error: new DOMException('The linked file is gone from its folder.', 'NotFoundError') };
    }
    return {
      ok: false,
      reason: 'no-access',
      error: new DOMException(
        grantState === 'damaged' ? 'The saved list of linked folders is damaged. Choose the folder again.' : 'The linked folder is no longer granted.',
        'NotAllowedError',
      ),
    };
  }
  if (read.code === 'damaged') {
    return { ok: false, reason: 'no-access', error: new DOMException('The saved list of linked folders is damaged. Choose the folder again.', 'NotAllowedError') };
  }
  if (read.code === 'gone' || read.code === 'denied') {
    return { ok: false, reason: 'no-access', error: new DOMException('The linked folder was moved or refused.', 'NotAllowedError') };
  }
  if (read.code === 'unavailable') return { ok: false, reason: 'unavailable' };
  throw new FolderLinkedReadError(read.code);
}

/**
 * Reads a linked original: the one way to a linked file, so that no caller leaves out whose file it must be.
 * Other failures than the mapped DOMExceptions reject unchanged.
 */
export async function readLinkedFile(source: LibraryDocumentSource, options: ReadLinkedFileOptions): Promise<LinkedReadResult> {
  const read = await readAnyLinkedFile(source, options);
  if (!read.ok || options.mustBe === 'whatever-is-there') return read;
  const error = await replacedFileError(options.mustBe, read.file, source);
  return error ? { ok: false, reason: 'replaced', error } : read;
}

/** Why `file`, read from `source`, may not stand for the photo, or null. For a caller that had to open the file itself. */
export async function replacedFileError(ref: LibraryDocumentRef, file: File, source: LibraryDocumentSource = ref.source): Promise<DOMException | null> {
  const facts = linkedFileFacts(ref);
  const modified = source.kind === 'folder' ? undefined : file.lastModified;
  if (facts?.hash === undefined) {
    if (!isLinkedFileUnproven(ref) || isLinkedFileTakenAsIs(ref)) return null;
    const dated = source.kind === 'folder' ? (await (await import('./linkedFolderDates')).dateInFolder(source))?.modified : modified;
    if (fitsByDate(ref, file.size, dated)) return null;
  } else if (await isSameLinkedFile({ ...facts, hash: facts.hash }, file, modified)) return null;
  return new DOMException(facts?.another ? FILE_GONE : REPLACED_FILE, REPLACED_FILE_ERROR);
}

async function readAnyLinkedFile(source: LibraryDocumentSource, options: ReadLinkedFileOptions): Promise<LinkedReadResult> {
  if (isFolderLinkedSource(source)) return readFolderLinkedFile(source, options);
  if (!isLinkedSource(source)) return { ok: false, reason: 'unavailable' };
  const { handle } = source;
  if (options.permission === undefined && options.prompt) {
    const answer = await askReadPermission(handle);
    if (answer !== 'granted') return { ok: false, reason: answer === 'cancelled' ? 'cancelled' : 'denied' };
  } else {
    const check = options.permission === undefined ? queryOnly : options.permission;
    if (check && !await check(handle)) return { ok: false, reason: 'denied' };
  }
  if (options.stillWanted && !options.stillWanted()) return { ok: false, reason: 'cancelled' };
  if (options.opened) return { ok: true, file: options.opened };
  // A file on a network drive or in the cloud can take for ever. Only a read the person asked for says so.
  const opening = options.prompt ? beginOpening(handle.name, 'reading') : null;
  try {
    return { ok: true, file: opening ? await opening.race(handle.getFile()) : await handle.getFile() };
  } catch (error) {
    if (opening?.signal.aborted) return { ok: false, reason: 'cancelled' };
    if (error instanceof DOMException && UNREADABLE_NAMES.includes(error.name)) {
      return { ok: false, reason: error.name === 'NotFoundError' ? 'missing' : 'no-access', error };
    }
    throw error;
  } finally {
    opening?.end();
  }
}
