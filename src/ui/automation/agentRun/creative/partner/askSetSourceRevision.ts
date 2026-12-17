import { sameFolderFile } from '@/lib/library/linkedSource';
import type { LibraryDocumentSource } from '@/lib/library/types';

/** What Ask set remembers of a linked photo it read: the ref's source, the File and its sha256. */
export interface AskSetLinkedRead {
  readonly source: LibraryDocumentSource;
  readonly file: Pick<File, 'size' | 'lastModified'>;
  readonly sha256: string | null;
}

/**
 * True when a fresh read of a linked photo is the same file Ask set captured. A folder photo's File is
 * built at read time, so its `lastModified` is the read time: it is compared by grant and path, byte
 * length and sha256 instead. Every other source keeps the size, lastModified and sha256 comparison.
 */
export function askSetLinkedReadUnchanged(captured: AskSetLinkedRead, live: AskSetLinkedRead): boolean {
  if (captured.source.kind === 'folder') {
    return sameFolderFile(captured.source, live.source)
      && live.file.size === captured.file.size && live.sha256 !== null && live.sha256 === captured.sha256;
  }
  return live.file.size === captured.file.size && live.file.lastModified === captured.file.lastModified
    && live.sha256 === captured.sha256;
}

/** Whether `askSetLinkedFileStamp` needs the file's sha256 for this source. */
export function askSetStampNeedsDigest(source: LibraryDocumentSource): boolean {
  return source.kind === 'folder';
}

/**
 * The cache and Keep stamp for a linked photo. A folder photo uses its byte length and sha256 (its
 * `lastModified` changes on every read); every other source keeps name, size and lastModified.
 */
export function askSetLinkedFileStamp(
  projectId: string,
  refId: string,
  source: LibraryDocumentSource,
  file: Pick<File, 'name' | 'size' | 'lastModified'>,
  sha256: string | null,
): string {
  if (source.kind === 'folder') return `file:${projectId}:${refId}:${file.name}:${file.size}:sha256:${sha256 ?? ''}`;
  return `file:${projectId}:${refId}:${file.name}:${file.size}:${file.lastModified}`;
}
