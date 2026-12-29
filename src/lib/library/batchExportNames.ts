/**
 * File names for exported photos: a title becomes a safe stem, and stems that would collide in a
 * folder get ` (2)`, ` (3)`… Pure: no IndexedDB, canvas or DOM contact.
 */
import { fitExportFileName } from '@/lib/export/fitExportFileName';

import type { LibraryDocumentProductMetadata, LibraryDocumentRef } from './types';

/**
 * The key two file names share when a folder would treat them as one file: Unicode-composed and
 * lower-cased. Every planner and writer of export names compares through this one function.
 */
export function exportNameKey(name: string): string {
  return name.normalize('NFC').toLowerCase();
}

/** Characters a file system cannot hold in a file name (POSIX/Windows reserved and control characters). */
const UNSAFE_FILENAME_CHARS = /[\u0000-\u001f\u007f-\u009f\\/:*?"<>|]+/g;
const EDGE_UNSAFE_OR_DOT_SPACE = /^[\u0000-\u001f\u007f-\u009f\\/:*?"<>|.\s]+|[\u0000-\u001f\u007f-\u009f\\/:*?"<>|.\s]+$/g;

/**
 * The ending of a file, by the kinds that are opened or made here. Only these: a title often has its ending taken off
 * already, and what is left of `lamp.black` and `lamp.white` tells the two apart.
 */
const TRAILING_EXTENSION = /\.(?:jpe?g|jpe|jfif|png|webp|gif|bmp|tiff?|avif|jxl|hei[cf]|hif|psd|psb|ora|xcf|gates|gimpshop|dng|nef|nrw|arw|cr[23]|raf|orf|rw2|pef|srw|svg|pdf|mp4|m4v|mov|webm|zip|gz)$/i;
const WINDOWS_RESERVED_STEM = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\s*\..*)?$/i;

/**
 * Sanitize a document title into a safe base filename (no extension). Strips a
 * file ending (not what else follows a dot, such as `2.0` or `lamp.black`), keeps valid filename characters (including hyphens,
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
  /** When the photo was added; see {@link decollideExportStems}. */
  addedAt?: number;
}

/**
 * Assigns each subject a unique filename under one extension, preserving input
 * order. Names that would collide (compared case-insensitively, matching how a
 * download folder would silently clobber) receive ` (2)`, ` (3)`… suffixes before
 * the extension. The photo that was added first keeps the plain name wherever it stands in the list: a shop knows it
 * by that name. Pure: no IndexedDB, canvas, or DOM contact.
 *
 * Extracted from {@link planProjectExport} rather than copied so the Designer
 * Team's delivery queue (which writes `.pdf` and `.svg` beside `.png`) shares one
 * collision rule with the project batch. Two implementations of "de-collide a
 * filename" is how one of them ends up silently clobbering.
 */
export function decollideExportStems(
  entries: readonly { id: string; title: string; stem: string; keep?: string; after?: string; addedAt?: number }[],
  extension: string,
): BatchExportPlanEntry[] {
  const usedKeys = new Set<string>();
  const planned = entries.map((entry, index) => ({ entry, index, fileName: '' }));
  for (const item of [...planned].sort((a, b) => (a.entry.addedAt ?? 0) - (b.entry.addedAt ?? 0) || a.index - b.index)) {
    const { after, keep, stem } = item.entry;
    item.fileName = keep || after
      ? reserveExportFileName(stem, extension, usedKeys, undefined, keep, after)
      : reserveExportFileName(stem || 'document', extension, usedKeys);
  }
  return planned.map(({ entry: { id, title }, fileName }) => ({ id, title, fileName }));
}

/**
 * The one ` (2)`, ` (3)`… rule: returns `stem + extension` or the first numbered variant whose
 * {@link exportNameKey} is not in `usedKeys`, and records the key it returns. A numbered variant
 * must also avoid `reservedKeys` (names planned for other files); the requested name itself may not
 * be refused by them, since those are its own planned name. `keep` and `after` follow `stem` as in
 * {@link fitExportFileName}; the collision mark goes after them.
 */
export function reserveExportFileName(
  stem: string,
  extension: string,
  usedKeys: Set<string>,
  reservedKeys?: ReadonlySet<string>,
  keep = '',
  after = '',
): string {
  const requested = fitExportFileName(stem, '', extension, keep, after);
  let candidate = requested;
  for (let suffix = 2; ; suffix += 1) {
    const key = exportNameKey(candidate);
    if (!usedKeys.has(key) && (candidate === requested || !reservedKeys?.has(key))) {
      usedKeys.add(key);
      return candidate;
    }
    candidate = fitExportFileName(stem, ` (${suffix.toString()})`, extension, keep, after);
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
      addedAt: subject.addedAt,
    })),
    extension,
  );
}

/** Assigns each document a unique `.png` filename, preserving input order. */
export function planProjectExport(documents: readonly LibraryDocumentRef[]): BatchExportPlanEntry[] {
  return planUniqueExportNames(documents, '.png');
}
