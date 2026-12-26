import { FOREIGN_IMAGE_EXTENSIONS, hasForeignImageExtension } from '@/lib/image/foreignImageFormat';
import { isSupportedImageFile } from '@/lib/image/imageFileSupport';
import { isRasterImageFileName, RASTER_IMAGE_EXTENSIONS } from '@/lib/image/openableImageFile';
import { PROJECT_DIRECTORY_SCAN_MAX_DEPTH } from '@/lib/platform/fsAccess';
import { readDroppedFiles } from '@/ui/canvas/hooks/readDroppedFiles';
import type { DroppedPhotos } from '@/ui/dialogs/convertPhotosState';

import { CONVERT_PHOTOS_COPY as COPY } from './convertPhotosCopy';

export const PHOTO_FILES = [...RASTER_IMAGE_EXTENSIONS, ...FOREIGN_IMAGE_EXTENSIONS].join(',');

/** What was found, and a line about whatever was left out. */
export interface ReadPhotos { readonly photos: readonly File[]; readonly note: string }

export function readChosenPhotos(files: readonly File[]): ReadPhotos {
  const others = files.filter((file) => !isSupportedImageFile(file));
  return { photos: files.filter(isSupportedImageFile), note: others.length > 0 ? COPY.leftOut(others.map((file) => file.name)) : '' };
}

const FOLDER_SCAN = { maxDepth: PROJECT_DIRECTORY_SCAN_MAX_DEPTH, maxFiles: 5_000 };

/** Folders are read through. */
export async function readDroppedPhotoFiles({ files, handles }: DroppedPhotos): Promise<ReadPhotos> {
  const found = await readDroppedFiles(files, await handles, false, {
    isOpenableFile: isSupportedImageFile, isOpenableFileName: (name) => isRasterImageFileName(name) || hasForeignImageExtension(name),
    scanOptions: FOLDER_SCAN, scanWasTruncated: (count, most) => count >= most,
  });
  const leftOut = [...found.unsupported, ...found.unreadableFiles].map((file) => file.name);
  const folders = found.unreadableFolders + found.unreadableDirectories + found.skippedDirectoriesAtMaxDepth;
  const notes = [
    leftOut.length > 0 ? COPY.leftOut(leftOut) : '',
    folders > 0 ? COPY.foldersNotRead(folders) : '',
    found.scanTruncated ? COPY.folderCut(FOLDER_SCAN.maxFiles) : '',
  ].filter(Boolean);
  return {
    photos: found.openable.map((entry) => entry.file),
    note: notes.length > 0 ? notes.join(' ') : found.openable.length === 0 && found.folderCount > 0 ? COPY.emptyFolder : '',
  };
}
