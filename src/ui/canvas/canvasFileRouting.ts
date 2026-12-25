import { hasForeignImageExtension } from '@/lib/image/foreignImageFormat';
import { isSupportedImageFile, isSvgFile } from '@/lib/image/imageFileSupport';
import { isRasterImageFileName } from '@/lib/image/openableImageFile';
import { isGimpshopProjectFile, isOpenRasterFile, sanitizeFileName } from '@/lib/project/projectFileKinds';

/** True for any file this editor can open into a document tab (image or project). */
export function isOpenableFile(file: File): boolean {
  return (
    isProjectArchiveFileCandidate(file)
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
    // `.gimpshoproj` routes to a Library import, not a tab — but it is still an
    // "openable" name so folder scans and drops hand it to `openFileByMode`.
    lower.endsWith(PROJECT_ARCHIVE_EXTENSION)
    || lower.endsWith('.gimpshop')
    || lower.endsWith('.ora')
    || lower.endsWith('.psd')
    || lower.endsWith('.psb')
    // Single images: the shared list (openableImageFile.ts), also used by project import and the CLI.
    || isRasterImageFileName(lower)
    || hasForeignImageExtension(lower)
  );
}

/**
 * `.gimpshoproj` portable-project extension + MIME. Mirrored locally (the
 * canonical `isProjectArchiveFile` lives in `project/projectArchive.ts`) so the
 * dispatch decision costs no static import of the heavy archive codec —
 * projectArchive is a dynamic-import-only chunk (design brief: entry ≤420 kB gzip).
 * ORDERING TRAP: `'x.gimpshoproj'.endsWith('.gimpshop')` is FALSE, so this never
 * collides with `isGimpshopProjectFile`; the archive branch is nonetheless
 * dispatched FIRST (see `openFileByMode`) so no lax sniff could ever shadow it.
 */
const PROJECT_ARCHIVE_EXTENSION = '.gimpshoproj';
const PROJECT_ARCHIVE_MIME_TYPE = 'application/x-gimpshop-project';

export function isProjectArchiveFileCandidate(file: Pick<File, 'name' | 'type'>): boolean {
  return (
    file.name.toLowerCase().endsWith(PROJECT_ARCHIVE_EXTENSION)
    || file.type === PROJECT_ARCHIVE_MIME_TYPE
  );
}

const PHOTOSHOP_MIME_TYPE = 'image/vnd.adobe.photoshop';

export function isPhotoshopFileCandidate(file: Pick<File, 'name' | 'type'>): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith('.psd') || name.endsWith('.psb') || file.type.toLowerCase() === PHOTOSHOP_MIME_TYPE;
}

/** A format made for layers. A TIFF can hold them too, which only its content tells. */
export function isLayeredFormat(file: Pick<File, 'name' | 'type'>): boolean {
  return isGimpshopProjectFile(file) || isOpenRasterFile(file) || isPhotoshopFileCandidate(file);
}

export function normalizeProjectFileName(name: string): string {
  const withoutExtension = name.trim().replace(/(?:\.gimpshop)+$/i, '');
  return sanitizeFileName(withoutExtension) + '.gimpshop';
}
