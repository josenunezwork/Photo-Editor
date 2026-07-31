import { unzipSync, type Unzipped } from 'fflate';

import { formatBytes } from '@/lib/dimensions';

export const MAX_ARCHIVE_COMPRESSED_BYTES = 512 * 1024 * 1024;
export const MAX_ARCHIVE_ENTRIES = 4_096;
export const MAX_ARCHIVE_ENTRY_EXPANDED_BYTES = 512 * 1024 * 1024;
export const MAX_ARCHIVE_TOTAL_EXPANDED_BYTES = 1024 * 1024 * 1024;

export interface ArchiveLimits {
  maxCompressedBytes: number;
  maxEntries: number;
  maxEntryExpandedBytes: number;
  maxTotalExpandedBytes: number;
}

export interface LimitedUnzipOptions {
  /** Selects entries to inflate while still validating the complete directory. */
  include?: (entryName: string) => boolean;
  /** Optional stricter pre-inflate ceiling for a known entry. */
  maxEntryExpandedBytes?: (entryName: string) => number | undefined;
}

export const DEFAULT_ARCHIVE_LIMITS: Readonly<ArchiveLimits> = Object.freeze({
  maxCompressedBytes: MAX_ARCHIVE_COMPRESSED_BYTES,
  maxEntries: MAX_ARCHIVE_ENTRIES,
  maxEntryExpandedBytes: MAX_ARCHIVE_ENTRY_EXPANDED_BYTES,
  maxTotalExpandedBytes: MAX_ARCHIVE_TOTAL_EXPANDED_BYTES,
});

export type ArchiveLimitCode =
  | 'compressed-file-limit'
  | 'entry-count-limit'
  | 'entry-expanded-limit'
  | 'total-expanded-limit';

export class ArchiveLimitError extends Error {
  readonly actual: number;
  readonly code: ArchiveLimitCode;
  readonly entryName: string | null;
  readonly limit: number;

  constructor({
    actual,
    code,
    entryName = null,
    label,
    limit,
  }: {
    actual: number;
    code: ArchiveLimitCode;
    entryName?: string | null;
    label: string;
    limit: number;
  }) {
    super(archiveLimitMessage({ actual, code, entryName, label, limit }));
    this.name = 'ArchiveLimitError';
    this.actual = actual;
    this.code = code;
    this.entryName = entryName;
    this.limit = limit;
  }
}

/**
 * Rejects an oversized File before callers allocate its complete ArrayBuffer.
 * The byte array is checked again by limitedUnzipSync because test seams and
 * non-File callers may not expose trustworthy size metadata.
 */
export function assertArchiveCompressedSize(
  byteLength: number,
  label: string,
  limits: Partial<ArchiveLimits> = {},
): void {
  const resolved = resolveArchiveLimits(limits);

  if (!Number.isFinite(byteLength) || byteLength < 0) {
    throw new Error(`${label} byte length must be a non-negative finite number.`);
  }

  if (byteLength > resolved.maxCompressedBytes) {
    throw new ArchiveLimitError({
      actual: byteLength,
      code: 'compressed-file-limit',
      label,
      limit: resolved.maxCompressedBytes,
    });
  }
}

/**
 * Bounds every allocation fflate makes from ZIP central-directory metadata.
 * The post-pass repeats the byte checks against actual returned arrays as
 * defense in depth for alternate/changed decoder behavior.
 */
export function limitedUnzipSync(
  archive: Uint8Array,
  label: string,
  limits: Partial<ArchiveLimits> = {},
  options: LimitedUnzipOptions = {},
): Unzipped {
  const resolved = resolveArchiveLimits(limits);
  assertArchiveCompressedSize(archive.byteLength, label, resolved);
  let entryCount = 0;
  let declaredExpandedBytes = 0;
  const files = unzipSync(archive, {
    filter: (entry) => {
      entryCount += 1;

      if (entryCount > resolved.maxEntries) {
        throw new ArchiveLimitError({
          actual: entryCount,
          code: 'entry-count-limit',
          label,
          limit: resolved.maxEntries,
        });
      }

      const entryLimit = resolvedEntryLimit(entry.name, resolved.maxEntryExpandedBytes, options);

      if (entry.originalSize > entryLimit) {
        throw new ArchiveLimitError({
          actual: entry.originalSize,
          code: 'entry-expanded-limit',
          entryName: entry.name,
          label,
          limit: entryLimit,
        });
      }

      declaredExpandedBytes += entry.originalSize;

      if (declaredExpandedBytes > resolved.maxTotalExpandedBytes) {
        throw new ArchiveLimitError({
          actual: declaredExpandedBytes,
          code: 'total-expanded-limit',
          entryName: entry.name,
          label,
          limit: resolved.maxTotalExpandedBytes,
        });
      }

      return options.include?.(entry.name) ?? true;
    },
  });
  let actualExpandedBytes = 0;

  for (const [entryName, bytes] of Object.entries(files)) {
    const entryLimit = resolvedEntryLimit(entryName, resolved.maxEntryExpandedBytes, options);

    if (bytes.byteLength > entryLimit) {
      throw new ArchiveLimitError({
        actual: bytes.byteLength,
        code: 'entry-expanded-limit',
        entryName,
        label,
        limit: entryLimit,
      });
    }

    actualExpandedBytes += bytes.byteLength;

    if (actualExpandedBytes > resolved.maxTotalExpandedBytes) {
      throw new ArchiveLimitError({
        actual: actualExpandedBytes,
        code: 'total-expanded-limit',
        entryName,
        label,
        limit: resolved.maxTotalExpandedBytes,
      });
    }
  }

  return files;
}

function resolvedEntryLimit(
  entryName: string,
  archiveLimit: number,
  options: LimitedUnzipOptions,
): number {
  const requested = options.maxEntryExpandedBytes?.(entryName);

  if (requested === undefined) {
    return archiveLimit;
  }

  return Math.min(archiveLimit, positiveSafeLimit(requested, archiveLimit, `Expanded limit for ${entryName}`));
}

/** Resolves and validates overrides for producers that must honor parser limits. */
export function resolveArchiveLimits(overrides: Partial<ArchiveLimits> = {}): ArchiveLimits {
  return {
    maxCompressedBytes: positiveSafeLimit(
      overrides.maxCompressedBytes,
      DEFAULT_ARCHIVE_LIMITS.maxCompressedBytes,
      'Compressed archive byte limit',
    ),
    maxEntries: positiveSafeLimit(overrides.maxEntries, DEFAULT_ARCHIVE_LIMITS.maxEntries, 'Archive entry limit'),
    maxEntryExpandedBytes: positiveSafeLimit(
      overrides.maxEntryExpandedBytes,
      DEFAULT_ARCHIVE_LIMITS.maxEntryExpandedBytes,
      'Expanded archive entry byte limit',
    ),
    maxTotalExpandedBytes: positiveSafeLimit(
      overrides.maxTotalExpandedBytes,
      DEFAULT_ARCHIVE_LIMITS.maxTotalExpandedBytes,
      'Total expanded archive byte limit',
    ),
  };
}

function positiveSafeLimit(value: number | undefined, fallback: number, label: string): number {
  const resolved = value ?? fallback;

  if (!Number.isSafeInteger(resolved) || resolved < 1) {
    throw new Error(`${label} must be a positive safe integer.`);
  }

  return resolved;
}

function archiveLimitMessage({
  actual,
  code,
  entryName,
  label,
  limit,
}: {
  actual: number;
  code: ArchiveLimitCode;
  entryName: string | null;
  label: string;
  limit: number;
}): string {
  if (code === 'compressed-file-limit') {
    return `${label} is ${formatBytes(actual)}, above the ${formatBytes(limit)} compressed-file limit.`;
  }

  if (code === 'entry-count-limit') {
    return `${label} contains ${actual.toString()} entries, above the ${limit.toString()}-entry limit.`;
  }

  const entry = entryName ? ` entry ${quotedEntryName(entryName)}` : '';

  if (code === 'entry-expanded-limit') {
    return `${label}${entry} expands to ${formatBytes(actual)}, above the ${formatBytes(limit)} per-entry limit.`;
  }

  return `${label} expands to ${formatBytes(actual)} in total while reading${entry}, above the ${formatBytes(limit)} total-expanded limit.`;
}

function quotedEntryName(value: string): string {
  const bounded = value.replace(/[\u0000-\u001f\u007f]/g, '\ufffd').slice(0, 160);
  return JSON.stringify(bounded + (value.length > bounded.length ? '\u2026' : ''));
}
