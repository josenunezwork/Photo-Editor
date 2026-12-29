import { beginFolderReading } from '@/lib/library/photosArriving';
import { scanOpenableFilesInDirectory, type UnreadableDirectoryFile } from '@/lib/platform/fsAccess';

import type { OpenBatchFailure } from './openImportCopy';

/** Sorts one drop: the files that can open, folders read through, and what was left out and why. */
export async function readDroppedFiles(
  files: readonly File[],
  dropHandles: readonly (FileSystemFileHandle | FileSystemDirectoryHandle | null)[],
  hubOpenAtDrop: boolean,
  { isOpenableFile, isOpenableFileName, scanOptions, scanWasTruncated }: {
    readonly isOpenableFile: (file: File) => boolean;
    readonly isOpenableFileName: (name: string) => boolean;
    readonly scanOptions: { readonly maxDepth: number; readonly maxFiles: number };
    readonly scanWasTruncated: (found: number, maxFiles: number) => boolean;
  },
) {
  const hasDirectory = dropHandles.some((handle) => handle?.kind === 'directory');
  const openable: Array<{ file: File; handle: FileSystemFileHandle | null }> = [];
  const unsupported: OpenBatchFailure[] = [];
  const unreadableFiles: UnreadableDirectoryFile[] = [];
  const skippedFolderImages: Array<{ readonly name: string; readonly reason: string }> = [];
  let folderCount = 0;
  let unreadableFolders = 0;
  let looseCount = 0;
  let scanTruncated = false;
  let skippedDirectoriesAtMaxDepth = 0;
  let unreadableDirectories = 0;
  let skippedFolderImageReason: ((name: string) => string | null) | null = null;
  if (hubOpenAtDrop && hasDirectory) {
    ({ skippedFolderImageReason } = await import('@/lib/library/bulkIngestSummary'));
  }

  const appendDroppedFolder = async (handle: FileSystemDirectoryHandle) => {
    folderCount += 1;
    const accept = skippedFolderImageReason
      ? (name: string): boolean => {
        if (isOpenableFileName(name)) return true;
        const reason = skippedFolderImageReason(name);
        if (reason) skippedFolderImages.push({ name, reason });
        return false;
      }
      : isOpenableFileName;
    const scan = await scanOpenableFilesInDirectory(handle, accept, scanOptions).catch(() => null).finally(hubOpenAtDrop ? beginFolderReading() : undefined);
    if (scan === null) {
      unreadableFolders += 1;
      return;
    }
    const { entries } = scan;
    if (scanWasTruncated(entries.length, scanOptions.maxFiles)) scanTruncated = true;
    skippedDirectoriesAtMaxDepth += scan.skippedDirectoriesAtMaxDepth;
    unreadableDirectories += scan.unreadableDirectories;
    unreadableFiles.push(...scan.unreadableFiles);
    for (const entry of entries) openable.push({ file: entry.file, handle: entry.handle });
  };

  if (!hasDirectory) {
    looseCount = files.length;
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index]!;
      const handle = dropHandles[index];
      const fileHandle = handle?.kind === 'file' ? handle : null;
      if (isOpenableFile(file)) openable.push({ file, handle: fileHandle });
      else unsupported.push({ name: file.name, reason: 'unsupported' });
    }
  } else if (dropHandles.length === files.length) {
    for (let index = 0; index < files.length; index += 1) {
      const handle = dropHandles[index] ?? null;
      if (handle?.kind === 'directory') {
        await appendDroppedFolder(handle);
      } else {
        looseCount += 1;
        const file = files[index]!;
        const fileHandle = handle?.kind === 'file' ? handle : null;
        if (isOpenableFile(file)) openable.push({ file, handle: fileHandle });
        else unsupported.push({ name: file.name, reason: 'unsupported' });
      }
    }
  } else {
    let fileIndex = 0;
    for (const handle of dropHandles) {
      if (handle?.kind === 'directory') {
        await appendDroppedFolder(handle);
      } else {
        looseCount += 1;
        const file = files[fileIndex] ?? (handle?.kind === 'file' ? await handle.getFile().catch(() => undefined) : undefined);
        if (files[fileIndex]) fileIndex += 1;
        if (!file) continue;
        const fileHandle = handle?.kind === 'file' ? handle : null;
        if (isOpenableFile(file)) openable.push({ file, handle: fileHandle });
        else unsupported.push({ name: file.name, reason: 'unsupported' });
      }
    }
    for (; fileIndex < files.length; fileIndex += 1) {
      looseCount += 1;
      const file = files[fileIndex]!;
      if (isOpenableFile(file)) openable.push({ file, handle: null });
      else unsupported.push({ name: file.name, reason: 'unsupported' });
    }
  }

  return {
    openable, unsupported, unreadableFiles, skippedFolderImages, folderCount, unreadableFolders, looseCount,
    scanTruncated, skippedDirectoriesAtMaxDepth, unreadableDirectories,
  };
}
