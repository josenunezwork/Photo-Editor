import { hasForeignImageExtension } from '@/lib/image/foreignImageFormat';
import { isSupportedImageFile, isSvgFile } from '@/lib/image/imageFileSupport';
import { isRasterImageFileName } from '@/lib/image/openableImageFile';
import { hasProjectArchiveExtension, hasProjectFileExtension, isGimpshopProjectFile, isOpenRasterFile, isProjectArchiveFile } from '@/lib/project/projectFileKinds';

export { isProjectArchiveFile as isProjectArchiveFileCandidate, normalizeProjectFileName } from '@/lib/project/projectFileKinds';

/** True for any file this editor can open into a document tab (image or project). */
export function isOpenableFile(file: File): boolean {
  return (
    isProjectArchiveFile(file)
    || isGimpshopProjectFile(file)
    || isOpenRasterFile(file)
    || isPhotoshopFileCandidate(file)
    || isSupportedImageFile(file)
    || isSvgFile(file)
  );
}

/** Name-only variant for directory enumeration, where only the entry name is known. */
export function isOpenableFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    // A whole project routes to a Library import, not a tab — but it is still an
    // "openable" name so folder scans and drops hand it to `openFileByMode`.
    hasProjectArchiveExtension(lower)
    || hasProjectFileExtension(lower)
    || lower.endsWith('.ora')
    || lower.endsWith('.psd')
    || lower.endsWith('.psb')
    // Single images: the shared list (openableImageFile.ts), also used by project import and the CLI.
    || isRasterImageFileName(lower)
    || hasForeignImageExtension(lower)
  );
}

const PHOTOSHOP_MIME_TYPE = 'image/vnd.adobe.photoshop';

export function isPhotoshopFileCandidate(file: Pick<File, 'name' | 'type'>): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith('.psd') || name.endsWith('.psb') || file.type.toLowerCase() === PHOTOSHOP_MIME_TYPE;
}
