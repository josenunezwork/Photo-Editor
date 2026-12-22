import { strFromU8, type Unzipped, type Zippable } from 'fflate';

import { inflateWithin } from '@/lib/platform/boundedInflate';
import { byteSizeAndLimit } from '@/lib/shell/byteFormat';
import { countNoun } from '@/lib/shell/copyFormat';

export const MAX_ARCHIVE_COMPRESSED_BYTES = 512 * 1024 * 1024;
export const MAX_ARCHIVE_ENTRIES = 4_096;
export const MAX_ARCHIVE_ENTRY_EXPANDED_BYTES = 512 * 1024 * 1024;
export const MAX_ARCHIVE_TOTAL_EXPANDED_BYTES = 1024 * 1024 * 1024;

export const ZIP_LOCAL_HEADER_SIGNATURE = 0x04034b50;
export const ZIP_CENTRAL_HEADER_SIGNATURE = 0x02014b50;
export const ZIP_END_SIGNATURE = 0x06054b50;
export const ZIP64_END_SIGNATURE = 0x06064b50;
export const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
export const ZIP64_EXTRA_TAG = 0x0001;
export const ZIP_UTF8_NAME_FLAG = 0x0800;
const ZIP_ENCRYPTED_FLAG = 0x0001;
export const ZIP_METHOD_STORE = 0;
export const ZIP_METHOD_DEFLATE = 8;
const U32_MAX = 0xffffffff;
export const ZIP_END_RECORD_BYTES = 22;
export const ZIP64_END_RECORD_BYTES = 56;
export const ZIP64_LOCATOR_BYTES = 20;
export const ZIP_MAX_COMMENT_BYTES = 0xffff;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/** Standard ZIP CRC-32. */
export function crc32(bytes: Uint8Array, seed = 0): number {
  let crc = (seed ^ U32_MAX) >>> 0;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = CRC_TABLE[(crc ^ bytes[index]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ U32_MAX) >>> 0;
}

/** One entry as the central directory describes it. */
export interface ZipDirectoryEntry {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  offset: number;
  /** Where the next entry (or the central directory) begins; this entry's data must end by then. */
  end: number;
}

export interface ZipEndRecord {
  count: number;
  directorySize: number;
  directoryOffset: number;
  zip64EndOffset: number | null;
}

export function getZipUint64(view: DataView, at: number): number {
  const value = view.getUint32(at + 4, true) * 0x1_0000_0000 + view.getUint32(at, true);
  if (!Number.isSafeInteger(value)) throw new Error('This archive declares a size too large to read.');
  return value;
}

export function findZipEndRecord(tail: Uint8Array, damaged: () => Error): ZipEndRecord {
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  // Prefer the record whose comment runs exactly to the end of the file; when none does (trailing bytes after the
  // archive, or a writer that misstates its comment length), fall back to the last signature, as fflate always did.
  let endAt = -1;
  let lastSignatureAt = -1;
  for (let at = tail.byteLength - ZIP_END_RECORD_BYTES; at >= 0; at -= 1) {
    if (tailView.getUint32(at, true) !== ZIP_END_SIGNATURE) continue;
    if (lastSignatureAt < 0) lastSignatureAt = at;
    if (at + ZIP_END_RECORD_BYTES + tailView.getUint16(at + 20, true) === tail.byteLength) {
      endAt = at;
      break;
    }
  }
  if (endAt < 0) endAt = lastSignatureAt;
  if (endAt < 0) throw damaged();

  const count = tailView.getUint16(endAt + 10, true);
  const directorySize = tailView.getUint32(endAt + 12, true);
  const directoryOffset = tailView.getUint32(endAt + 16, true);
  const locatorAt = endAt - ZIP64_LOCATOR_BYTES;
  const zip64EndOffset = locatorAt >= 0 && tailView.getUint32(locatorAt, true) === ZIP64_LOCATOR_SIGNATURE
    ? getZipUint64(tailView, locatorAt + 8)
    : null;

  return { count, directorySize, directoryOffset, zip64EndOffset };
}

export function parseZip64EndRecord(record: Uint8Array, damaged: () => Error): {
  count: number;
  directorySize: number;
  directoryOffset: number;
} {
  if (record.byteLength < ZIP64_END_RECORD_BYTES) throw damaged();
  const view = new DataView(record.buffer, record.byteOffset, record.byteLength);
  if (view.getUint32(0, true) !== ZIP64_END_SIGNATURE) throw damaged();
  return {
    count: getZipUint64(view, 32),
    directorySize: getZipUint64(view, 40),
    directoryOffset: getZipUint64(view, 48),
  };
}

export function readZipCentralDirectory(
  directory: Uint8Array,
  count: number,
  directoryOffset: number,
  label: string,
  limits: ArchiveLimits,
  damaged: () => Error,
  options: Pick<LimitedUnzipOptions, 'maxEntryExpandedBytes'> = {},
): Map<string, ZipDirectoryEntry> {
  const entries = new Map<string, ZipDirectoryEntry>();
  const view = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
  let declaredExpanded = 0;
  let at = 0;

  for (let index = 0; index < count; index += 1) {
    if (at + 46 > directory.byteLength || view.getUint32(at, true) !== ZIP_CENTRAL_HEADER_SIGNATURE) throw damaged();
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    let compressedSize = view.getUint32(at + 20, true);
    let size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    let offset = view.getUint32(at + 42, true);
    const nameStart = at + 46;
    const extraStart = nameStart + nameLength;
    const next = extraStart + extraLength + commentLength;
    if (next > directory.byteLength) throw damaged();
    const name = strFromU8(directory.subarray(nameStart, extraStart), (flags & ZIP_UTF8_NAME_FLAG) === 0);

    const extraEnd = extraStart + extraLength;
    for (let extraAt = extraStart; extraAt + 4 <= extraEnd;) {
      const tag = view.getUint16(extraAt, true);
      const fieldLength = view.getUint16(extraAt + 2, true);
      if (extraAt + 4 + fieldLength > extraEnd) throw damaged();
      if (tag === ZIP64_EXTRA_TAG) {
        let fieldAt = extraAt + 4;
        const fieldEnd = fieldAt + fieldLength;
        const take = () => {
          if (fieldAt + 8 > fieldEnd) throw damaged();
          const value = getZipUint64(view, fieldAt);
          fieldAt += 8;
          return value;
        };
        if (size === U32_MAX) size = take();
        if (compressedSize === U32_MAX) compressedSize = take();
        if (offset === U32_MAX) offset = take();
      }
      extraAt += 4 + fieldLength;
    }

    if ((flags & ZIP_ENCRYPTED_FLAG) !== 0) throw new Error(`This ${label} holds an encrypted entry, which is not supported.`);
    if (method !== ZIP_METHOD_STORE && method !== ZIP_METHOD_DEFLATE) {
      throw new Error(`This ${label} uses a compression method that is not supported.`);
    }
    // Nothing here writes entries to disk by name, but a name that climbs out of the archive was made for a reader that does.
    if (/^[\\/]|^[a-z]:|(?:^|[\\/])\.\.(?:[\\/]|$)|\0/iu.test(name)) {
      throw new Error(`This ${label} holds an entry whose name points outside the archive, so it was not opened.`);
    }
    if (entries.has(name)) throw new Error(`This ${label} contains the entry ${JSON.stringify(name)} twice.`);
    const entryLimit = resolvedEntryLimit(name, limits.maxEntryExpandedBytes, options);
    if (size > entryLimit) {
      throw new ArchiveLimitError({
        actual: size,
        code: 'entry-expanded-limit',
        entryName: name,
        label,
        limit: entryLimit,
      });
    }
    declaredExpanded += size;
    if (declaredExpanded > limits.maxTotalExpandedBytes) {
      throw new ArchiveLimitError({
        actual: declaredExpanded,
        code: 'total-expanded-limit',
        entryName: name,
        label,
        limit: limits.maxTotalExpandedBytes,
      });
    }
    entries.set(name, { name, method, crc, compressedSize, size, offset, end: directoryOffset });
    at = next;
  }

  // Each entry's bytes must lie wholly before the next entry starts, so many
  // directory records cannot point at one shared stream.
  const ordered = [...entries.values()].sort((a, b) => a.offset - b.offset);
  for (let index = 0; index < ordered.length; index += 1) {
    const entry = ordered[index]!;
    const nextOffset = ordered[index + 1]?.offset ?? directoryOffset;
    const minEnd = entry.offset + 30 + entry.compressedSize;
    if (!Number.isSafeInteger(minEnd) || minEnd > nextOffset) throw damaged();
    entry.end = nextOffset;
  }

  return entries;
}

export function resolveZipLocalDataStart(
  local: Uint8Array,
  entry: ZipDirectoryEntry,
  damaged: () => Error,
): number {
  if (local.byteLength < 30) throw damaged();
  const localView = new DataView(local.buffer, local.byteOffset, local.byteLength);
  if (localView.getUint32(0, true) !== ZIP_LOCAL_HEADER_SIGNATURE) throw damaged();
  const dataStart = entry.offset + 30 + localView.getUint16(26, true) + localView.getUint16(28, true);
  // A local header may not stretch its data into the next entry's bytes.
  if (!Number.isSafeInteger(dataStart + entry.compressedSize) || dataStart + entry.compressedSize > entry.end) {
    throw damaged();
  }
  return dataStart;
}

/**
 * Inflates an entry to exactly the size it declares. A size its packed bytes could never reach is refused before a
 * buffer is made for it, and a stream that runs past the size is dropped there.
 */
export function inflateBounded(data: Uint8Array, size: number): Uint8Array {
  if (size > (data.byteLength + 64) * 1_032) throw new Error('The declared size is larger than the data can hold.');
  const out = inflateWithin(data, size);
  if (out.byteLength !== size) throw new Error('Inflated length does not match the declared size.');
  return out;
}

export function extractZipEntryBytes(
  compressed: Uint8Array,
  entry: ZipDirectoryEntry,
  damaged: () => Error,
  copyStored = false,
): Uint8Array {
  let bytes: Uint8Array;
  if (entry.method === ZIP_METHOD_STORE) {
    if (compressed.byteLength !== entry.size) throw damaged();
    bytes = copyStored ? compressed.slice() : compressed;
  } else {
    try {
      bytes = inflateBounded(compressed, entry.size);
    } catch {
      throw damaged();
    }
  }
  if (bytes.byteLength !== entry.size || crc32(bytes) !== entry.crc) throw damaged();
  return bytes;
}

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

/** One entry a writer is about to pack: its unpacked size, and whether it is stored without compression. */
export interface PlannedArchiveEntry {
  readonly name: string;
  readonly size: number;
  readonly stored: boolean;
}

/** The bytes of a flat `Zippable`, without the per-entry options. */
export function zippableBytes(files: Zippable): Record<string, Uint8Array> {
  return Object.fromEntries(Object.entries(files).map(([name, entry]) => [name, (Array.isArray(entry) ? entry[0] : entry) as Uint8Array]));
}

/** What `assertPlannedArchiveReadable` needs to know about the entries of a flat `Zippable`. */
export function plannedEntries(files: Zippable): PlannedArchiveEntry[] {
  return Object.entries(zippableBytes(files)).map(([name, bytes]) => {
    const entry = files[name]!;
    return { name, size: bytes.byteLength, stored: Array.isArray(entry) && entry[1].level === 0 };
  });
}

/**
 * The writer's side of the reader's limits. Throws the `ArchiveLimitError` that opening the finished archive would
 * throw, from sizes alone, so a writer refuses before it packs anything. The packed size is a lower bound (a
 * compressed entry counts only its headers); `assertArchiveReadable` settles it on the finished bytes.
 */
export function assertPlannedArchiveReadable(
  entries: readonly PlannedArchiveEntry[],
  label: string,
  limits: Partial<ArchiveLimits> = {},
  options: Pick<LimitedUnzipOptions, 'maxEntryExpandedBytes'> = {},
): void {
  const resolved = resolveArchiveLimits(limits);
  if (entries.length > resolved.maxEntries) {
    throw new ArchiveLimitError({ actual: entries.length, code: 'entry-count-limit', label, limit: resolved.maxEntries });
  }
  let packed = ZIP_END_RECORD_BYTES;
  let expanded = 0;
  let largest: PlannedArchiveEntry | null = null;
  for (const entry of entries) {
    const limit = resolvedEntryLimit(entry.name, resolved.maxEntryExpandedBytes, options);
    if (entry.size > limit) {
      throw new ArchiveLimitError({ actual: entry.size, code: 'entry-expanded-limit', entryName: entry.name, label, limit });
    }
    expanded += entry.size;
    // A local header (30) and a directory record (46), each with the name.
    packed += 76 + 2 * entry.name.length + (entry.stored ? entry.size : 0);
    if (!largest || entry.size > largest.size) largest = entry;
  }
  if (expanded > resolved.maxTotalExpandedBytes) {
    throw new ArchiveLimitError({
      actual: expanded, code: 'total-expanded-limit', entryName: largest?.name ?? null, label, limit: resolved.maxTotalExpandedBytes,
    });
  }
  assertArchiveCompressedSize(packed, label, resolved);
}

/** Runs the reader's size and directory checks on a finished archive without unpacking anything. */
export function assertArchiveReadable(
  archive: Uint8Array,
  label: string,
  limits: Partial<ArchiveLimits> = {},
  options: Pick<LimitedUnzipOptions, 'maxEntryExpandedBytes'> = {},
): void {
  limitedUnzipSync(archive, label, limits, { ...options, include: () => false });
}

/**
 * Validates the ZIP central directory up front (rejecting duplicate entry
 * names, overlapping byte ranges, encrypted entries, and unsupported
 * compression methods), inflates only selected entries into bounded buffers,
 * and verifies every entry's CRC-32 checksum.
 */
export function limitedUnzipSync(
  archive: Uint8Array,
  label: string,
  limits: Partial<ArchiveLimits> = {},
  options: LimitedUnzipOptions = {},
): Unzipped {
  const resolved = resolveArchiveLimits(limits);
  assertArchiveCompressedSize(archive.byteLength, label, resolved);
  const damaged = () => new Error(`This ${label} is damaged or is not a ZIP archive.`);

  const tailLength = Math.min(archive.byteLength, ZIP_END_RECORD_BYTES + ZIP_MAX_COMMENT_BYTES + ZIP64_LOCATOR_BYTES);
  const tail = archive.subarray(archive.byteLength - tailLength);
  const endRecord = findZipEndRecord(tail, damaged);
  let { count, directorySize, directoryOffset } = endRecord;

  if (endRecord.zip64EndOffset !== null) {
    if (endRecord.zip64EndOffset + ZIP64_END_RECORD_BYTES > archive.byteLength) throw damaged();
    ({ count, directorySize, directoryOffset } = parseZip64EndRecord(
      archive.subarray(endRecord.zip64EndOffset, endRecord.zip64EndOffset + ZIP64_END_RECORD_BYTES),
      damaged,
    ));
  }

  if (count > resolved.maxEntries) {
    throw new ArchiveLimitError({
      actual: count,
      code: 'entry-count-limit',
      label,
      limit: resolved.maxEntries,
    });
  }
  if (directoryOffset + directorySize > archive.byteLength || directorySize < count * 46) throw damaged();

  let entries: Map<string, ZipDirectoryEntry>;
  try {
    entries = readZipCentralDirectory(
      archive.subarray(directoryOffset, directoryOffset + directorySize),
      count,
      directoryOffset,
      label,
      resolved,
      damaged,
      options,
    );
  } catch (error) {
    if (error instanceof RangeError) throw damaged();
    throw error;
  }

  // Evaluate include() across the full directory before inflating any entry.
  const selected: ZipDirectoryEntry[] = [];
  for (const entry of entries.values()) {
    if (options.include?.(entry.name) ?? true) {
      selected.push(entry);
    }
  }

  const files: Unzipped = {};
  let actualExpandedBytes = 0;

  for (const entry of selected) {
    const local = archive.subarray(entry.offset, entry.offset + 30);
    const dataStart = resolveZipLocalDataStart(local, entry, damaged);
    const compressed = archive.subarray(dataStart, dataStart + entry.compressedSize);
    const bytes = extractZipEntryBytes(compressed, entry, damaged, true);
    const entryLimit = resolvedEntryLimit(entry.name, resolved.maxEntryExpandedBytes, options);

    if (bytes.byteLength > entryLimit) {
      throw new ArchiveLimitError({
        actual: bytes.byteLength,
        code: 'entry-expanded-limit',
        entryName: entry.name,
        label,
        limit: entryLimit,
      });
    }

    actualExpandedBytes += bytes.byteLength;

    if (actualExpandedBytes > resolved.maxTotalExpandedBytes) {
      throw new ArchiveLimitError({
        actual: actualExpandedBytes,
        code: 'total-expanded-limit',
        entryName: entry.name,
        label,
        limit: resolved.maxTotalExpandedBytes,
      });
    }

    Object.defineProperty(files, entry.name, {
      configurable: true,
      enumerable: true,
      value: bytes,
      writable: true,
    });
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
  const [size, sizeLimit] = byteSizeAndLimit(actual, limit);
  if (code === 'compressed-file-limit') {
    return `${label} is ${size}, above the ${sizeLimit} compressed-file limit.`;
  }

  if (code === 'entry-count-limit') {
    return `${label} contains ${countNoun(actual, 'entry', 'entries')}, above the ${limit.toLocaleString('en-US')}-entry limit.`;
  }

  const entry = entryName ? ` entry ${quotedEntryName(entryName)}` : '';

  if (code === 'entry-expanded-limit') {
    return `${label}${entry} expands to ${size}, above the ${sizeLimit} per-entry limit.`;
  }

  return `${label} expands to ${size} in total while reading${entry}, above the ${sizeLimit} total-expanded limit.`;
}

function quotedEntryName(value: string): string {
  const bounded = value.replace(/[\u0000-\u001f\u007f]/g, '\ufffd').slice(0, 160);
  return JSON.stringify(bounded + (value.length > bounded.length ? '\u2026' : ''));
}
