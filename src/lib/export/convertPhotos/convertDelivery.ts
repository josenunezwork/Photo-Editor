import type { AiMade } from '@/lib/aiMadeType';
import { FOLDER_EXPORT_LOCK, folderNameKey, writeFolderFile } from '@/lib/export/folderConflictWriter';
import { exportMetadataXmp, fileMetadata } from '@/lib/export/metadata';
import { encodePhotoPdf } from '@/lib/export/pdf';
import { srgbIccProfile } from '@/lib/export/srgbProfile';
import { isFsAccessAbort } from '@/lib/platform/fsAccess';

import type { ConvertedPhoto } from './convertPhotos.worker';

export interface NamedFile { readonly name: string; readonly blob: Blob }

export interface FolderSaveResult {
  readonly saved: number;
  readonly failed: number;
  readonly stopped: boolean;
}

type PdfPhoto = Pick<ConvertedPhoto, 'file' | 'width' | 'height' | 'aiMade'>;

/** Every page has the long side of a letter, so photos of any size make one even document that prints. */
const PDF_LONG_SIDE_INCHES = 11;

/** One PDF with a page for each photo. */
export function photosPdf(photos: readonly PdfPhoto[]): Promise<Blob> {
  const marks = photos.map((photo) => photo.aiMade);
  const aiMade: AiMade | undefined = marks.every((mark) => mark === 'all') ? 'all' : marks.some(Boolean) ? 'part' : undefined;
  const says = aiMade && fileMetadata(undefined, aiMade);
  return encodePhotoPdf(photos.map(({ file, width, height }) => ({
    kind: 'jpeg', data: file, width, height, resolution: Math.max(width, height) / PDF_LONG_SIDE_INCHES,
  })), { colorProfile: srgbIccProfile(), xmp: says ? new TextEncoder().encode(exportMetadataXmp(says)) : null });
}

/** Stop retrying a read-only folder after this many consecutive permission failures with nothing written. */
const FOLDER_PERMISSION_BAIL_AFTER = 3;

function isPermissionDenied(error: unknown): boolean {
  return error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
}

async function folderRefusesWritePermission(directory: FileSystemDirectoryHandle): Promise<boolean> {
  const query = (directory as FileSystemDirectoryHandle & {
    queryPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  }).queryPermission;
  if (typeof query !== 'function') return false;
  try {
    return (await query.call(directory, { mode: 'readwrite' })) === 'denied';
  } catch {
    return false;
  }
}

/**
 * Writes the files beside whatever the folder holds; a name that is taken gets a number.
 * A write refusal on one file does not stop the rest from being tried and written, while a
 * read-only folder stops early instead of failing silently across every photo.
 */
export async function saveToFolder(
  directory: FileSystemDirectoryHandle, files: readonly NamedFile[], signal: AbortSignal, onSaved: (count: number) => void,
): Promise<FolderSaveResult> {
  const current = () => !signal.aborted;
  const names = new Set<string>();
  const plannedNames = new Set(files.map((file) => folderNameKey(file.name)));
  return navigator.locks.request(FOLDER_EXPORT_LOCK, async () => {
    let saved = 0;
    let failed = 0;
    let stopped = false;
    let initialPermDenied = 0;
    for (let index = 0; index < files.length; index += 1) {
      const { name, blob } = files[index]!;
      if (signal.aborted) { stopped = true; break; }
      try {
        const { status } = await writeFolderFile(directory, new File([blob], name, { type: blob.type }), name, { policy: 'keep-both', current, names, plannedNames });
        if (status === 'stopped') { stopped = true; break; }
        saved += 1;
        initialPermDenied = 0;
        onSaved(saved);
      } catch (error) {
        if (signal.aborted || isFsAccessAbort(error)) { stopped = true; break; }
        failed += 1;
        if (saved === 0 && isPermissionDenied(error)) {
          initialPermDenied += 1;
          if (initialPermDenied >= FOLDER_PERMISSION_BAIL_AFTER || await folderRefusesWritePermission(directory)) {
            failed += files.length - 1 - index;
            break;
          }
        }
      }
    }
    return { saved, failed, stopped };
  });
}
