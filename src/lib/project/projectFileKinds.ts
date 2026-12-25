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
export const PROJECT_ARCHIVE_EXTENSION = '.gimpshoproj';

export function isGimpshopProjectFile(file: Pick<File, 'name' | 'type'>): boolean {
  return file.name.toLowerCase().endsWith('.gimpshop') || file.type === 'application/x-gimpshop';
}

export function isOpenRasterFile(file: Pick<File, 'name' | 'type'>): boolean {
  return file.name.toLowerCase().endsWith('.ora') || file.type === OPEN_RASTER_MIME_TYPE;
}

/** Characters a file system cannot hold in a file name (POSIX/Windows reserved and control characters). */
const UNSAFE_FILENAME_CHAR = /[\u0000-\u001f\u007f\\/:*?"<>|]/g;

/** Replaces only what a file system cannot hold; Unicode letters, digits and ordinary punctuation are kept. */
export function sanitizeFileName(name: string): string {
  const cleaned = name.trim().replace(UNSAFE_FILENAME_CHAR, '_').replace(/\s+/g, ' ');
  return cleaned.length > 0 ? cleaned : 'Untitled';
}

export function projectDownloadName(document: Document): string {
  return projectFileNamePreview(document.name).downloadName;
}

export function openRasterDownloadName(document: Pick<Document, 'name'>): string {
  return sanitizeFileName(document.name.trim().replace(/\.ora$/i, '')) + '.ora';
}

export interface ProjectFileNamePreview {
  downloadName: string;
  note: string;
}

export function projectFileNamePreview(fileName: string): ProjectFileNamePreview {
  const trimmed = fileName.trim();
  const withoutExtension = trimmed.replace(/(?:\.gimpshop)+$/i, '');
  const downloadName = sanitizeFileName(withoutExtension) + '.gimpshop';

  return {
    downloadName,
    note: trimmed.length > 0 ? 'Downloads as ' + downloadName : 'Blank names download as ' + downloadName,
  };
}
