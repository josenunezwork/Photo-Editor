import type { Document } from '@/model/Document';

/**
 * The synchronous half of the project file formats: which extension/MIME a
 * `File` claims, and what a saved or exported copy is named.
 *
 * These predicates decide *whether* to reach for a codec, so the shell needs
 * them on the boot path — while `gimpshop.ts` and `openRaster.ts` (the ZIP
 * readers and writers themselves, ~12 kB gzip of fflate-driven parsing) are
 * only ever needed once an open/save/export gesture has already happened, and
 * are loaded with `await import()` at those call sites. Keeping the sniffing
 * and the naming here is what lets the codecs stay off the boot path; both
 * codec modules re-export these names so existing importers are unaffected.
 *
 * Nothing in this file may import a codec module: that would put the bytes
 * back where they were.
 */

export const OPEN_RASTER_MIME_TYPE = 'image/openraster';
/** The type a whole project claims. Kept from the app's first name: it is stored and exchanged, and nobody reads it. */
export const PROJECT_ARCHIVE_MIME = 'application/x-gimpshop-project';

/**
 * The endings of our own files; a new file gets the first. An ending never leaves these lists: a file opens under any
 * of them and is saved back under the one it has. Not from `brand.ts`, because files outlive a name.
 */
export const PROJECT_FILE_EXTENSIONS = ['.gates', '.gimpshop'] as const;
export const PROJECT_ARCHIVE_EXTENSIONS = ['.gatesproject', '.gimpshoproj'] as const;
export const PROJECT_FILE_EXTENSION = PROJECT_FILE_EXTENSIONS[0];
export const PROJECT_ARCHIVE_EXTENSION = PROJECT_ARCHIVE_EXTENSIONS[0];

const endsInOneOf = (name: string, extensions: readonly string[]): boolean => {
  const lower = name.toLowerCase();
  return extensions.some((extension) => lower.endsWith(extension));
};

export const hasProjectFileExtension = (name: string): boolean => endsInOneOf(name, PROJECT_FILE_EXTENSIONS);
export const hasProjectArchiveExtension = (name: string): boolean => endsInOneOf(name, PROJECT_ARCHIVE_EXTENSIONS);

/** The name without our ending, however often it was added. */
export function withoutProjectFileExtension(name: string): string {
  return name.trim().replace(/(?:\.(?:gates|gimpshop))+$/iu, '');
}

export function isGimpshopProjectFile(file: Pick<File, 'name' | 'type'>): boolean {
  return hasProjectFileExtension(file.name) || file.type === 'application/x-gimpshop';
}

export function isProjectArchiveFile(file: Pick<File, 'name' | 'type'>): boolean {
  return hasProjectArchiveExtension(file.name) || file.type === PROJECT_ARCHIVE_MIME;
}

export function isOpenRasterFile(file: Pick<File, 'name' | 'type'>): boolean {
  return file.name.toLowerCase().endsWith('.ora') || file.type === OPEN_RASTER_MIME_TYPE;
}

/** Characters a file system cannot hold in a file name (POSIX/Windows reserved and control characters). */
const UNSAFE_FILENAME_RUN = /[\u0000-\u001f\u007f-\u009f\\/:*?"<>|]+/g;

/** Replaces only what a file system cannot hold; Unicode letters, digits and ordinary punctuation are kept. */
export function sanitizeFileName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return 'Untitled';
  // NUL is always replaced by UNSAFE_FILENAME_RUN, so it marks only replaced runs and leaves user underscores intact.
  const cleaned = trimmed
    .replace(UNSAFE_FILENAME_RUN, '\u0000')
    .replace(/(?:\s*\u0000\s*)+/g, '\u0000')
    .replace(/^\u0000+|\u0000+$/g, '')
    .replace(/\u0000/g, '_')
    .replace(/\s+/g, ' ');
  return cleaned.length > 0 ? cleaned : 'Untitled';
}

/** What this document's first file is called. */
export function projectDownloadName(document: Pick<Document, 'name'>): string {
  return sanitizeFileName(withoutProjectFileExtension(document.name)) + PROJECT_FILE_EXTENSION;
}

/** What Save Project As proposes. It makes a new file, so work opened from an older one gets the ending of today. */
export function projectSaveAsName(savedName: string | null, documentName: string): string {
  return (withoutProjectFileExtension(savedName ?? documentName) || 'Untitled') + PROJECT_FILE_EXTENSION;
}

/** A name somebody typed or a command sent: one of our endings is kept, and any other name gets the first. */
export function normalizeProjectFileName(name: string): string {
  const typed = name.trim().toLowerCase();
  const extension = PROJECT_FILE_EXTENSIONS.find((ending) => typed.endsWith(ending)) ?? PROJECT_FILE_EXTENSION;
  return sanitizeFileName(withoutProjectFileExtension(name)) + extension;
}

export function openRasterDownloadName(document: Pick<Document, 'name'>): string {
  return sanitizeFileName(document.name.trim().replace(/\.ora$/i, '')) + '.ora';
}

export interface ProjectFileNamePreview {
  downloadName: string;
  note: string;
}

export function projectFileNamePreview(fileName: string): ProjectFileNamePreview {
  const downloadName = normalizeProjectFileName(fileName);

  return {
    downloadName,
    note: fileName.trim().length > 0 ? 'Downloads as ' + downloadName : 'Blank names download as ' + downloadName,
  };
}
