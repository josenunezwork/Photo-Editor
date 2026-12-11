import { ensureReadPermission } from '@/lib/platform/fsAccess';
import type { LibraryDocumentHandleSource, LibraryDocumentSource } from '@/lib/library/types';

/** A project photo's linked original: today only an on-disk file handle. */
export type LinkedSource = LibraryDocumentHandleSource;

/** A caller-owned read check, such as a query-only check for background work. */
export type LinkedReadPermission = (handle: FileSystemFileHandle) => Promise<boolean>;

export interface ReadLinkedFileOptions {
  /** true: query, then ask the person if needed. false: query only, never ask. */
  readonly prompt: boolean;
  /** Replaces the check `prompt` picks. null skips the check (the caller already holds access). */
  readonly permission?: LinkedReadPermission | null;
  /** A File this tab already opened: the check still runs, the file is not read again. */
  readonly opened?: File;
  /** Asked after the check and before the file is read; false stops without reading. */
  readonly stillWanted?: () => boolean;
}

export type LinkedReadResult =
  | { readonly ok: true; readonly file: File }
  /** Not a linked source (a snapshot, or a photo from another device). */
  | { readonly ok: false; readonly reason: 'unavailable' }
  /** The read check refused; the file was not opened. */
  | { readonly ok: false; readonly reason: 'denied' }
  /** `stillWanted` said no after the check; the file was not opened. */
  | { readonly ok: false; readonly reason: 'cancelled' }
  /** Opening the file failed: gone from disk, or this tab lost access. `error` is the original rejection. */
  | { readonly ok: false; readonly reason: 'missing' | 'no-access'; readonly error: DOMException };

const UNREADABLE_NAMES = ['NotFoundError', 'NotAllowedError', 'SecurityError'];

export function isLinkedSource(source: LibraryDocumentSource): source is LinkedSource {
  return source.kind === 'handle';
}

/** The linked file's own name, or null when the photo has no linked original. */
export function linkedSourceName(ref: { readonly source: LibraryDocumentSource }): string | null {
  return isLinkedSource(ref.source) ? ref.source.handle.name : null;
}

async function queryOnly(handle: FileSystemFileHandle): Promise<boolean> {
  return typeof handle.queryPermission !== 'function' || await handle.queryPermission({ mode: 'read' }) === 'granted';
}

/**
 * Reads a linked original. Other failures than the mapped DOMExceptions reject unchanged.
 */
export async function readLinkedFile(source: LibraryDocumentSource, options: ReadLinkedFileOptions): Promise<LinkedReadResult> {
  if (!isLinkedSource(source)) return { ok: false, reason: 'unavailable' };
  const { handle } = source;
  const check = options.permission === undefined ? (options.prompt ? ensureReadPermission : queryOnly) : options.permission;
  if (check && !await check(handle)) return { ok: false, reason: 'denied' };
  if (options.stillWanted && !options.stillWanted()) return { ok: false, reason: 'cancelled' };
  if (options.opened) return { ok: true, file: options.opened };
  try {
    return { ok: true, file: await handle.getFile() };
  } catch (error) {
    if (error instanceof DOMException && UNREADABLE_NAMES.includes(error.name)) {
      return { ok: false, reason: error.name === 'NotFoundError' ? 'missing' : 'no-access', error };
    }
    throw error;
  }
}
