/**
 * File names for exported photos: a title becomes a safe stem, and stems that would collide in a
 * folder get ` (2)`, ` (3)`… Pure: no IndexedDB, canvas or DOM contact.
 */
import type { LibraryDocumentProductMetadata, LibraryDocumentRef } from './types';

/**
 * The key two file names share when a folder would treat them as one file: Unicode-composed and
 * lower-cased. Every planner and writer of export names compares through this one function.
 */
export function exportNameKey(name: string): string {
  return name.normalize('NFC').toLowerCase();
}

const MAX_EXPORT_NAME_BYTES = 255;
const UTF8_ENCODER = new TextEncoder();

/** Characters a file system cannot hold in a file name (POSIX/Windows reserved and control characters). */
const UNSAFE_FILENAME_CHARS = /[\u0000-\u001f\u007f-\u009f\\/:*?"<>|]+/g;
const EDGE_UNSAFE_OR_DOT_SPACE = /^[\u0000-\u001f\u007f-\u009f\\/:*?"<>|.\s]+|[\u0000-\u001f\u007f-\u009f\\/:*?"<>|.\s]+$/g;

function utf8ByteLength(value: string): number {
  return UTF8_ENCODER.encode(value).length;
}

/** Trims `value` on Unicode code-point boundaries so its UTF-8 encoding fits within `maxBytes`. */
function trimUtf8Bytes(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  if (utf8ByteLength(value) <= maxBytes) return value;
  let bytes = 0;
  let end = 0;
  for (const char of value) {
    const charBytes = utf8ByteLength(char);
    if (bytes + charBytes > maxBytes) break;
    bytes += charBytes;
    end += char.length;
  }
  return value.slice(0, end);
}

/**
 * `${stem}${tag}${extension}`, with the file name (after any `Folder/` prefix a ZIP entry carries) trimmed to the
 * 255-byte filesystem limit. A name whose last segment already fits comes back unchanged.
 * Every planner that joins a stem, a tag and an extension goes through here; a planner that joins them itself
 * plans names a folder then refuses.
 */
export function fitExportFileName(stem: string, tag: string, extension: string): string {
  const full = `${stem}${tag}${extension}`;
  if (utf8ByteLength(full.slice(full.lastIndexOf('/') + 1)) <= MAX_EXPORT_NAME_BYTES) return full;
  if (tag.includes('/') || extension.includes('/')) return full;
  const folder = stem.slice(0, stem.lastIndexOf('/') + 1);
  const leaf = stem.slice(folder.length);
  const maxLeafBytes = MAX_EXPORT_NAME_BYTES - utf8ByteLength(tag) - utf8ByteLength(extension);
  if (maxLeafBytes > 0) return `${folder}${trimUtf8Bytes(leaf, maxLeafBytes)}${tag}${extension}`;
  return `${folder}${trimUtf8Bytes(`${leaf}${extension}`, MAX_EXPORT_NAME_BYTES - utf8ByteLength(tag))}${tag}`;
}
/** A trailing `.ext` with at least one letter; an all-digit suffix (`Look 1.5`) is a version and stays. */
const TRAILING_EXTENSION = /\.(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{1,16}$/;
const WINDOWS_RESERVED_STEM = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\s*\..*)?$/i;

/**
 * Sanitize a document title into a safe base filename (no extension). Strips a
 * trailing extension (not an all-digit suffix such as `2.0`), keeps valid filename characters (including hyphens,
 * underscores, and internal spaces) intact, replaces only characters a file
 * system cannot hold with `_`, and falls back to `document` when empty.
 */
export function batchExportBaseName(title: string): string {
  const withoutExtension = title
    .replace(EDGE_UNSAFE_OR_DOT_SPACE, '')
    .replace(TRAILING_EXTENSION, '');
  const sanitized = sanitizeBatchExportStem(withoutExtension);
  if (sanitized.length === 0) return 'document';
  return WINDOWS_RESERVED_STEM.test(sanitized) ? `_${sanitized}` : sanitized;
}

export function sanitizeBatchExportStem(value: string): string {
  return value.replace(EDGE_UNSAFE_OR_DOT_SPACE, '').replace(UNSAFE_FILENAME_CHARS, '_');
}

/** A planned per-document export: its source ref id, title, and unique filename. */
export interface BatchExportPlanEntry {
  id: string;
  title: string;
  fileName: string;
}

/** The minimum a queue entry needs to be named: an id to key it, a title, and optional matched product details. */
export interface NamedExportSubject {
  id: string;
  title: string;
  product?: LibraryDocumentProductMetadata;
}

/**
 * Assigns each subject a unique filename under one extension, preserving input
 * order. Names that would collide (compared case-insensitively, matching how a
 * download folder would silently clobber) receive ` (2)`, ` (3)`… suffixes before
 * the extension. Pure: no IndexedDB, canvas, or DOM contact.
 *
 * Extracted from {@link planProjectExport} rather than copied so the Designer
 * Team's delivery queue (which writes `.pdf` and `.svg` beside `.png`) shares one
 * collision rule with the project batch. Two implementations of "de-collide a
 * filename" is how one of them ends up silently clobbering.
 */
export function decollideExportStems(
  entries: readonly { id: string; title: string; stem: string }[],
  extension: string,
): BatchExportPlanEntry[] {
  const usedKeys = new Set<string>();
  return entries.map((entry) => ({
    id: entry.id,
    title: entry.title,
    fileName: reserveExportFileName(entry.stem || 'document', extension, usedKeys),
  }));
}

/**
 * The one ` (2)`, ` (3)`… rule: returns `stem + extension` or the first numbered variant whose
 * {@link exportNameKey} is not in `usedKeys`, and records the key it returns. A numbered variant
 * must also avoid `reservedKeys` (names planned for other files); the requested name itself may not
 * be refused by them, since those are its own planned name.
 */
export function reserveExportFileName(
  stem: string,
  extension: string,
  usedKeys: Set<string>,
  reservedKeys?: ReadonlySet<string>,
): string {
  const requested = fitExportFileName(stem, '', extension);
  let candidate = requested;
  for (let suffix = 2; ; suffix += 1) {
    const key = exportNameKey(candidate);
    if (!usedKeys.has(key) && (candidate === requested || !reservedKeys?.has(key))) {
      usedKeys.add(key);
      return candidate;
    }
    candidate = fitExportFileName(stem, ` (${suffix.toString()})`, extension);
  }
}

export function planUniqueExportNames(
  subjects: readonly NamedExportSubject[],
  extension: string,
): BatchExportPlanEntry[] {
  return decollideExportStems(
    subjects.map((subject) => ({
      id: subject.id,
      title: subject.title,
      stem: batchExportBaseName(subject.title),
    })),
    extension,
  );
}

/** Assigns each document a unique `.png` filename, preserving input order. */
export function planProjectExport(documents: readonly LibraryDocumentRef[]): BatchExportPlanEntry[] {
  return planUniqueExportNames(documents, '.png');
}
