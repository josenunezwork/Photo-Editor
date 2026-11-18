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

import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';

import { ArchiveLimitError, assertArchiveCompressedSize, type ArchiveLimits } from '@/lib/platform/archiveLimits';

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
const ZIP64_END_SIGNATURE = 0x06064b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_EXTRA_TAG = 0x0001;
const UTF8_NAME_FLAG = 0x0800;
const ENCRYPTED_FLAG = 0x0001;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;
const END_RECORD_BYTES = 22;
const ZIP64_END_RECORD_BYTES = 56;
const ZIP64_LOCATOR_BYTES = 20;
const MAX_COMMENT_BYTES = 0xffff;
/** 1980-01-01 00:00 in DOS format: entries carry no device clock time. */
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
/** Parts this large are folded into the running Blob so their bytes can leave the heap. */
const FOLD_BYTES = 32 * 1024 * 1024;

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
    const method = compressed ? METHOD_DEFLATE : METHOD_STORE;
    const compressedSize = compressed ? compressed.byteLength : entry.bytes.byteLength;

    const header = new Uint8Array(30 + nameBytes.byteLength);
    const view = new DataView(header.buffer);
    view.setUint32(0, LOCAL_HEADER_SIGNATURE, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, UTF8_NAME_FLAG, true);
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
      view.setUint32(0, CENTRAL_HEADER_SIGNATURE, true);
      view.setUint16(4, 45, true);
      view.setUint16(6, offsetNeedsZip64 ? 45 : 20, true);
      view.setUint16(8, UTF8_NAME_FLAG, true);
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

    const end = new Uint8Array(END_RECORD_BYTES);
    const view = new DataView(end.buffer);
    view.setUint32(0, END_SIGNATURE, true);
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

/** A ZIP opened for reading one entry at a time. */
export interface ZipReader {
  readonly entries: ReadonlyMap<string, ZipDirectoryEntry>;
  /** Inflates one entry, or `null` when the archive has no entry of that name. */
  read: (name: string, maxBytes?: number) => Promise<Uint8Array | null>;
}

/**
 * Reads a ZIP's central directory from the end of `source` and checks it
 * against the limits before any entry is inflated. Entries are inflated only
 * when asked for, each checked against its declared size and CRC.
 */
export async function openZipReader(source: Blob, label: string, limits: ArchiveLimits): Promise<ZipReader> {
  assertArchiveCompressedSize(source.size, label, limits);
  const damaged = () => new Error(`This ${label} is damaged or is not a ZIP archive.`);

  const tailLength = Math.min(source.size, END_RECORD_BYTES + MAX_COMMENT_BYTES + ZIP64_LOCATOR_BYTES);
  const tailStart = source.size - tailLength;
  const tail = await readSlice(source, tailStart, tailLength);
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let endAt = -1;
  for (let at = tail.byteLength - END_RECORD_BYTES; at >= 0; at -= 1) {
    if (tailView.getUint32(at, true) === END_SIGNATURE) {
      endAt = at;
      break;
    }
  }
  if (endAt < 0) throw damaged();

  let count = tailView.getUint16(endAt + 10, true);
  let directorySize = tailView.getUint32(endAt + 12, true);
  let directoryOffset = tailView.getUint32(endAt + 16, true);
  const locatorAt = endAt - ZIP64_LOCATOR_BYTES;
  if (locatorAt >= 0 && tailView.getUint32(locatorAt, true) === ZIP64_LOCATOR_SIGNATURE) {
    const zip64EndOffset = getUint64(tailView, locatorAt + 8);
    if (zip64EndOffset + ZIP64_END_RECORD_BYTES > source.size) throw damaged();
    const record = await readSlice(source, zip64EndOffset, ZIP64_END_RECORD_BYTES);
    const view = new DataView(record.buffer, record.byteOffset, record.byteLength);
    if (view.getUint32(0, true) !== ZIP64_END_SIGNATURE) throw damaged();
    count = getUint64(view, 32);
    directorySize = getUint64(view, 40);
    directoryOffset = getUint64(view, 48);
  }

  if (count > limits.maxEntries) {
    throw new ArchiveLimitError({ actual: count, code: 'entry-count-limit', label, limit: limits.maxEntries });
  }
  if (directoryOffset + directorySize > source.size || directorySize < count * 46) throw damaged();

  const directory = await readSlice(source, directoryOffset, directorySize);
  const entries = new Map<string, ZipDirectoryEntry>();
  try {
    readDirectory(directory, count, directoryOffset, entries, label, limits, damaged);
  } catch (error) {
    // A field that points outside the directory is a damaged file, not a crash.
    if (error instanceof RangeError) throw damaged();
    throw error;
  }

  const read = async (name: string, maxBytes?: number): Promise<Uint8Array | null> => {
    const entry = entries.get(name);
    if (!entry) return null;
    if (maxBytes !== undefined && entry.size > maxBytes) {
      throw new ArchiveLimitError({ actual: entry.size, code: 'entry-expanded-limit', entryName: name, label, limit: maxBytes });
    }
    const local = await readSlice(source, entry.offset, 30);
    if (local.byteLength < 30) throw damaged();
    const localView = new DataView(local.buffer, local.byteOffset, local.byteLength);
    if (localView.getUint32(0, true) !== LOCAL_HEADER_SIGNATURE) throw damaged();
    const dataStart = entry.offset + 30 + localView.getUint16(26, true) + localView.getUint16(28, true);
    // A local header may not stretch its data into the next entry's bytes.
    if (dataStart + entry.compressedSize > entry.end) throw damaged();
    const data = await readSlice(source, dataStart, entry.compressedSize);
    let bytes = data;
    if (entry.method !== METHOD_STORE) {
      try {
        bytes = inflateBounded(data, entry.size);
      } catch {
        throw damaged();
      }
    }
    if (bytes.byteLength !== entry.size || crc32(bytes) !== entry.crc) throw damaged();
    return bytes;
  };

  return { entries, read };
}

function readDirectory(
  directory: Uint8Array,
  count: number,
  directoryOffset: number,
  entries: Map<string, ZipDirectoryEntry>,
  label: string,
  limits: ArchiveLimits,
  damaged: () => Error,
): void {
  const view = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
  let declaredExpanded = 0;
  let at = 0;

  for (let index = 0; index < count; index += 1) {
    if (at + 46 > directory.byteLength || view.getUint32(at, true) !== CENTRAL_HEADER_SIGNATURE) throw damaged();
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
    const name = strFromU8(directory.subarray(nameStart, extraStart), (flags & UTF8_NAME_FLAG) === 0);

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
          const value = getUint64(view, fieldAt);
          fieldAt += 8;
          return value;
        };
        if (size === U32_MAX) size = take();
        if (compressedSize === U32_MAX) compressedSize = take();
        if (offset === U32_MAX) offset = take();
      }
      extraAt += 4 + fieldLength;
    }

    if ((flags & ENCRYPTED_FLAG) !== 0) throw new Error(`This ${label} holds an encrypted entry, which is not supported.`);
    if (method !== METHOD_STORE && method !== METHOD_DEFLATE) {
      throw new Error(`This ${label} uses a compression method that is not supported.`);
    }
    if (entries.has(name)) throw new Error(`This ${label} contains the entry ${JSON.stringify(name)} twice.`);
    if (size > limits.maxEntryExpandedBytes) {
      throw new ArchiveLimitError({
        actual: size,
        code: 'entry-expanded-limit',
        entryName: name,
        label,
        limit: limits.maxEntryExpandedBytes,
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
    if (entry.offset + 30 + entry.compressedSize > nextOffset) throw damaged();
    entry.end = nextOffset;
  }
}

/**
 * Inflates into a buffer one byte longer than the declared size. fflate's
 * fixed-output mode never grows that buffer, so a stream that inflates to far
 * more than it declares costs no extra memory; the spare byte is how an
 * over-long stream is told apart from an exact one.
 */
function inflateBounded(data: Uint8Array, size: number): Uint8Array {
  const out = inflateSync(data, { out: new Uint8Array(size + 1) });
  if (out.byteLength !== size) throw new Error('Inflated length does not match the declared size.');
  return out;
}

async function readSlice(source: Blob, start: number, length: number): Promise<Uint8Array> {
  return new Uint8Array(await source.slice(start, start + length).arrayBuffer());
}

function setUint64(view: DataView, at: number, value: number): void {
  view.setUint32(at, value >>> 0, true);
  view.setUint32(at + 4, Math.floor(value / 0x1_0000_0000), true);
}

function getUint64(view: DataView, at: number): number {
  const value = view.getUint32(at + 4, true) * 0x1_0000_0000 + view.getUint32(at, true);
  if (!Number.isSafeInteger(value)) throw new Error('This archive declares a size too large to read.');
  return value;
}
