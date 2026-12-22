/**
 * A ZIP writer and random-access reader sized for whole photo projects.
 *
 * fflate's own ZIP helpers hold every entry in memory at once and cannot write
 * ZIP64, so a project of thousands of photos would not fit. The writer here
 * folds finished entries into a Blob as it goes (the browser keeps large Blobs
 * outside the JavaScript heap), and the reader looks up the central directory
 * from the end of a Blob and inflates one entry at a time, so memory stays
 * bounded by the largest single entry rather than the whole archive. Deflate
 * itself still comes from fflate.
 *
 * ZIP64 records are written only when an offset, size or count needs them, so
 * small archives stay readable by the older fflate-based reader.
 */

import { deflateSync, strToU8 } from 'fflate';

import {
  ArchiveLimitError,
  assertArchiveCompressedSize,
  crc32,
  extractZipEntryBytes,
  findZipEndRecord,
  parseZip64EndRecord,
  readZipCentralDirectory,
  resolveZipLocalDataStart,
  ZIP64_END_RECORD_BYTES,
  ZIP64_END_SIGNATURE,
  ZIP64_EXTRA_TAG,
  ZIP64_LOCATOR_BYTES,
  ZIP64_LOCATOR_SIGNATURE,
  ZIP_CENTRAL_HEADER_SIGNATURE,
  ZIP_END_RECORD_BYTES,
  ZIP_END_SIGNATURE,
  ZIP_LOCAL_HEADER_SIGNATURE,
  ZIP_MAX_COMMENT_BYTES,
  ZIP_METHOD_DEFLATE,
  ZIP_METHOD_STORE,
  ZIP_UTF8_NAME_FLAG,
  type ArchiveLimits,
  type ZipDirectoryEntry,
} from '@/lib/platform/archiveLimits';

export { crc32, type ZipDirectoryEntry } from '@/lib/platform/archiveLimits';

const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;
/** 1980-01-01 00:00 in DOS format: entries carry no device clock time. */
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
/** Parts this large are folded into the running Blob so their bytes can leave the heap. */
const FOLD_BYTES = 32 * 1024 * 1024;

interface CentralRecord {
  name: Uint8Array;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  offset: number;
}

export interface StreamingZipWriterOptions {
  label: string;
  limits: ArchiveLimits;
  /** Writes ZIP64 records even when nothing needs them, so tests can prove that path. */
  forceZip64?: boolean;
}

export interface ZipEntryInput {
  /** The entry's bytes. */
  bytes: Uint8Array;
  /** Deflate the entry; leave false for photos and archives that are already compressed. */
  deflate?: boolean;
}

/**
 * Appends entries one at a time and returns the finished archive as a Blob.
 * Every entry is checked against the archive limits before it is written, and
 * the archive's running size against the compressed-size limit, so a writer
 * never produces a file its own reader would refuse.
 */
export class StreamingZipWriter {
  private readonly options: StreamingZipWriterOptions;
  private readonly central: CentralRecord[] = [];
  private readonly names = new Set<string>();
  private folded: Blob = new Blob([]);
  private parts: BlobPart[] = [];
  private partBytes = 0;
  private offset = 0;
  private expandedBytes = 0;
  private finished = false;

  constructor(options: StreamingZipWriterOptions) {
    this.options = options;
  }

  /** Entries written so far. */
  get entryCount(): number {
    return this.central.length;
  }

  /**
   * Throws the limit error a new entry of `size` bytes would hit, without
   * writing it. `reserve` counts entries the caller still has to add.
   */
  assertRoom(name: string, size: number, reserve = 0): void {
    const { label, limits } = this.options;
    const entryCount = this.central.length + 1 + reserve;
    if (entryCount > limits.maxEntries) {
      throw new ArchiveLimitError({ actual: entryCount, code: 'entry-count-limit', label, limit: limits.maxEntries });
    }
    if (size > limits.maxEntryExpandedBytes || size >= U32_MAX) {
      throw new ArchiveLimitError({
        actual: size,
        code: 'entry-expanded-limit',
        entryName: name,
        label,
        limit: Math.min(limits.maxEntryExpandedBytes, U32_MAX - 1),
      });
    }
    const nextExpanded = this.expandedBytes + size;
    if (nextExpanded > limits.maxTotalExpandedBytes) {
      throw new ArchiveLimitError({
        actual: nextExpanded,
        code: 'total-expanded-limit',
        entryName: name,
        label,
        limit: limits.maxTotalExpandedBytes,
      });
    }
  }

  add(name: string, entry: ZipEntryInput, reserve = 0): void {
    if (this.finished) throw new Error('This archive is already finished.');
    if (this.names.has(name)) throw new Error(`This archive already has an entry named ${JSON.stringify(name)}.`);
    this.assertRoom(name, entry.bytes.byteLength, reserve);

    const nameBytes = strToU8(name);
    const crc = crc32(entry.bytes);
    const compressed = entry.deflate ? deflateSync(entry.bytes, { level: 6 }) : null;
    const method = compressed ? ZIP_METHOD_DEFLATE : ZIP_METHOD_STORE;
    const compressedSize = compressed ? compressed.byteLength : entry.bytes.byteLength;

    const header = new Uint8Array(30 + nameBytes.byteLength);
    const view = new DataView(header.buffer);
    view.setUint32(0, ZIP_LOCAL_HEADER_SIGNATURE, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, ZIP_UTF8_NAME_FLAG, true);
    view.setUint16(8, method, true);
    view.setUint16(10, 0, true);
    view.setUint16(12, DOS_DATE, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, compressedSize, true);
    view.setUint32(22, entry.bytes.byteLength, true);
    view.setUint16(26, nameBytes.byteLength, true);
    view.setUint16(28, 0, true);
    header.set(nameBytes, 30);

    this.growTo(this.offset + header.byteLength + compressedSize);
    this.central.push({ name: nameBytes, method, crc, compressedSize, size: entry.bytes.byteLength, offset: this.offset });
    this.names.add(name);
    this.expandedBytes += entry.bytes.byteLength;
    this.push(header);
    this.push(compressed ?? entry.bytes);
  }

  /** Writes the central directory and returns the archive. */
  finish(type = 'application/zip'): Blob {
    if (this.finished) throw new Error('This archive is already finished.');
    this.finished = true;
    const directoryOffset = this.offset;
    const force = this.options.forceZip64 === true;

    for (const record of this.central) {
      const offsetNeedsZip64 = force || record.offset >= U32_MAX;
      const extra = offsetNeedsZip64 ? 12 : 0;
      const header = new Uint8Array(46 + record.name.byteLength + extra);
      const view = new DataView(header.buffer);
      view.setUint32(0, ZIP_CENTRAL_HEADER_SIGNATURE, true);
      view.setUint16(4, 45, true);
      view.setUint16(6, offsetNeedsZip64 ? 45 : 20, true);
      view.setUint16(8, ZIP_UTF8_NAME_FLAG, true);
      view.setUint16(10, record.method, true);
      view.setUint16(12, 0, true);
      view.setUint16(14, DOS_DATE, true);
      view.setUint32(16, record.crc, true);
      view.setUint32(20, record.compressedSize, true);
      view.setUint32(24, record.size, true);
      view.setUint16(28, record.name.byteLength, true);
      view.setUint16(30, extra, true);
      view.setUint32(42, offsetNeedsZip64 ? U32_MAX : record.offset, true);
      header.set(record.name, 46);
      if (offsetNeedsZip64) {
        const at = 46 + record.name.byteLength;
        view.setUint16(at, ZIP64_EXTRA_TAG, true);
        view.setUint16(at + 2, 8, true);
        setUint64(view, at + 4, record.offset);
      }
      this.growTo(this.offset + header.byteLength);
      this.push(header);
    }

    const directorySize = this.offset - directoryOffset;
    const count = this.central.length;
    const zip64 = force || count >= U16_MAX || directorySize >= U32_MAX || directoryOffset >= U32_MAX;

    if (zip64) {
      const zip64EndOffset = this.offset;
      const record = new Uint8Array(ZIP64_END_RECORD_BYTES + ZIP64_LOCATOR_BYTES);
      const view = new DataView(record.buffer);
      view.setUint32(0, ZIP64_END_SIGNATURE, true);
      setUint64(view, 4, ZIP64_END_RECORD_BYTES - 12);
      view.setUint16(12, 45, true);
      view.setUint16(14, 45, true);
      setUint64(view, 24, count);
      setUint64(view, 32, count);
      setUint64(view, 40, directorySize);
      setUint64(view, 48, directoryOffset);
      view.setUint32(56, ZIP64_LOCATOR_SIGNATURE, true);
      setUint64(view, 64, zip64EndOffset);
      view.setUint32(72, 1, true);
      this.growTo(this.offset + record.byteLength);
      this.push(record);
    }

    const end = new Uint8Array(ZIP_END_RECORD_BYTES);
    const view = new DataView(end.buffer);
    view.setUint32(0, ZIP_END_SIGNATURE, true);
    view.setUint16(8, zip64 ? U16_MAX : count, true);
    view.setUint16(10, zip64 ? U16_MAX : count, true);
    view.setUint32(12, zip64 ? U32_MAX : directorySize, true);
    view.setUint32(16, zip64 ? U32_MAX : directoryOffset, true);
    this.growTo(this.offset + end.byteLength);
    this.push(end);

    const archive = new Blob([this.folded, ...this.parts], { type });
    this.parts = [];
    this.folded = new Blob([]);
    return archive;
  }

  private growTo(nextOffset: number): void {
    assertArchiveCompressedSize(nextOffset, this.options.label, this.options.limits);
  }

  private push(part: Uint8Array): void {
    this.parts.push(part as Uint8Array<ArrayBuffer>);
    this.offset += part.byteLength;
    this.partBytes += part.byteLength;
    if (this.partBytes >= FOLD_BYTES) {
      this.folded = new Blob([this.folded, ...this.parts]);
      this.parts = [];
      this.partBytes = 0;
    }
  }
}

/** A ZIP opened for reading one entry at a time. */
export interface ZipReader {
  readonly entries: ReadonlyMap<string, ZipDirectoryEntry>;
  /** Inflates one entry, or `null` when the archive has no entry of that name. */
  read: (name: string, maxBytes?: number) => Promise<Uint8Array | null>;
  /** One entry's bytes as they lie in the file (still compressed if it is), without reading them. */
  packed: (name: string) => Promise<Blob | null>;
}

/**
 * Reads a ZIP's central directory from the end of `source` and checks it
 * against the limits before any entry is inflated. Entries are inflated only
 * when asked for, each checked against its declared size and CRC.
 */
export async function openZipReader(
  source: Blob,
  label: string,
  limits: ArchiveLimits,
  /** Refuses a longer central directory before it is read into memory. */
  maxDirectoryBytes = Number.POSITIVE_INFINITY,
): Promise<ZipReader> {
  assertArchiveCompressedSize(source.size, label, limits);
  const damaged = () => new Error(`This ${label} is damaged or is not a ZIP archive.`);

  const tailLength = Math.min(source.size, ZIP_END_RECORD_BYTES + ZIP_MAX_COMMENT_BYTES + ZIP64_LOCATOR_BYTES);
  const tailStart = source.size - tailLength;
  const tail = await readSlice(source, tailStart, tailLength);
  const endRecord = findZipEndRecord(tail, damaged);
  let { count, directorySize, directoryOffset } = endRecord;

  if (endRecord.zip64EndOffset !== null) {
    if (endRecord.zip64EndOffset + ZIP64_END_RECORD_BYTES > source.size) throw damaged();
    const record = await readSlice(source, endRecord.zip64EndOffset, ZIP64_END_RECORD_BYTES);
    ({ count, directorySize, directoryOffset } = parseZip64EndRecord(record, damaged));
  }

  if (count > limits.maxEntries) {
    throw new ArchiveLimitError({ actual: count, code: 'entry-count-limit', label, limit: limits.maxEntries });
  }
  if (directoryOffset + directorySize > source.size || directorySize < count * 46 || directorySize > maxDirectoryBytes) throw damaged();

  const directory = await readSlice(source, directoryOffset, directorySize);
  let entries: Map<string, ZipDirectoryEntry>;
  try {
    entries = readZipCentralDirectory(directory, count, directoryOffset, label, limits, damaged);
  } catch (error) {
    // A field that points outside the directory is a damaged file, not a crash.
    if (error instanceof RangeError) throw damaged();
    throw error;
  }

  const locate = async (entry: ZipDirectoryEntry): Promise<Blob> => {
    const local = await readSlice(source, entry.offset, 30);
    const dataStart = resolveZipLocalDataStart(local, entry, damaged);
    return source.slice(dataStart, dataStart + entry.compressedSize);
  };

  const read = async (name: string, maxBytes?: number): Promise<Uint8Array | null> => {
    const entry = entries.get(name);
    if (!entry) return null;
    if (maxBytes !== undefined && entry.size > maxBytes) {
      throw new ArchiveLimitError({ actual: entry.size, code: 'entry-expanded-limit', entryName: name, label, limit: maxBytes });
    }
    const data = new Uint8Array(await (await locate(entry)).arrayBuffer());
    return extractZipEntryBytes(data, entry, damaged);
  };

  const packed = async (name: string): Promise<Blob | null> => {
    const entry = entries.get(name);
    return entry ? locate(entry) : null;
  };

  return { entries, read, packed };
}

async function readSlice(source: Blob, start: number, length: number): Promise<Uint8Array> {
  return new Uint8Array(await source.slice(start, start + length).arrayBuffer());
}

function setUint64(view: DataView, at: number, value: number): void {
  view.setUint32(at, value >>> 0, true);
  view.setUint32(at + 4, Math.floor(value / 0x1_0000_0000), true);
}
