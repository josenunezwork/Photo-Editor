import type { AiMade } from '@/lib/aiMadeType';
import { FOLDER_EXPORT_LOCK, folderNameKey, writeFolderFile } from '@/lib/export/folderConflictWriter';
import { exportMetadataXmp, fileMetadata } from '@/lib/export/metadata';
import { encodePhotoPdf } from '@/lib/export/pdf';
import { srgbIccProfile } from '@/lib/export/srgbProfile';

import type { ConvertedPhoto } from './convertPhotos.worker';

export interface NamedFile { readonly name: string; readonly blob: Blob }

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

/** Writes the files beside whatever the folder holds; a name that is taken gets a number. Returns how many were written. */
export async function saveToFolder(
  directory: FileSystemDirectoryHandle, files: readonly NamedFile[], signal: AbortSignal, onSaved: (count: number) => void,
): Promise<number> {
  const current = () => !signal.aborted;
  const names = new Set<string>();
  const plannedNames = new Set(files.map((file) => folderNameKey(file.name)));
  return navigator.locks.request(FOLDER_EXPORT_LOCK, async () => {
    let saved = 0;
    for (const { name, blob } of files) {
      const { status } = await writeFolderFile(directory, new File([blob], name, { type: blob.type }), name, { policy: 'keep-both', current, names, plannedNames });
      if (status === 'stopped') break;
      saved += 1;
      onSaved(saved);
    }
    return saved;
  });
}
