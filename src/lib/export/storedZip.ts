import { strToU8, ZipPassThrough } from 'fflate';

const MAX_16 = 0xffff;
const MAX_32 = 0xffffffff;
const READ_CHUNK_BYTES = 1024 * 1024;
const UTF8_WITH_DESCRIPTOR = 0x0808;

export interface StoredZipSink {
  write: (chunk: Uint8Array<ArrayBuffer>) => Promise<void>;
  rewind: (offset: number) => Promise<void>;
  /**
   * Optional zero-copy Blob sink. When present, entry payload bytes are still read in 1 MiB slices
   * to compute the incremental CRC-32, then the original Blob is handed over directly without
   * copying all payload bytes into JS memory.
   */
  writeBlob?: (blob: Blob) => Promise<void>;
}

export type StoredZipFence = () => boolean | Promise<boolean>;

export interface StoredZipErrors {
  readonly writeFailed: string;
  readonly fileNameTooLong: string;
}

const DEFAULT_ZIP_ERRORS: StoredZipErrors = Object.freeze({
  writeFailed: 'Could not finish writing the ZIP archive.',
  fileNameTooLong: 'A file name is too long for a ZIP archive.',
});

interface ZipEntry {
  name: Uint8Array;
  offset: number;
  size: number;
  crc: number;
  written: number;
}

/** Now, as a ZIP writes it: the local date above the local time, which counts in steps of two seconds. */
function zipNow(): number {
  const now = new Date();
  const date = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  return date * 0x10000 + ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1));
}

function record(length: number, signature: number) {
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, signature, true);
  return { bytes, view };
}

function zip64Extra(values: readonly number[]): Uint8Array {
  if (!values.length) return new Uint8Array(0);
  const bytes = new Uint8Array(4 + values.length * 8);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 1, true);
  view.setUint16(2, values.length * 8, true);
  values.forEach((value, index) => view.setBigUint64(4 + index * 8, BigInt(value), true));
  return bytes;
}

function localHeader({ name, size, written }: ZipEntry): Uint8Array<ArrayBuffer> {
  const large = size >= MAX_32;
  const extra = zip64Extra(large ? [size, size] : []);
  const { bytes, view } = record(30 + name.length + extra.length, 0x04034b50);
  view.setUint16(4, large ? 45 : 20, true);
  view.setUint16(6, UTF8_WITH_DESCRIPTOR, true);
  view.setUint32(10, written, true);
  view.setUint32(18, large ? MAX_32 : 0, true);
  view.setUint32(22, large ? MAX_32 : 0, true);
  view.setUint16(26, name.length, true);
  view.setUint16(28, extra.length, true);
  bytes.set(name, 30);
  bytes.set(extra, 30 + name.length);
  return bytes;
}

function dataDescriptor({ crc, size }: ZipEntry): Uint8Array<ArrayBuffer> {
  const large = size >= MAX_32;
  const { bytes, view } = record(large ? 24 : 16, 0x08074b50);
  view.setUint32(4, crc, true);
  if (large) {
    view.setBigUint64(8, BigInt(size), true);
    view.setBigUint64(16, BigInt(size), true);
  } else {
    view.setUint32(8, size, true);
    view.setUint32(12, size, true);
  }
  return bytes;
}

function centralHeader({ name, offset, size, crc, written }: ZipEntry): Uint8Array<ArrayBuffer> {
  const large = size >= MAX_32;
  const far = offset >= MAX_32;
  const extra = zip64Extra([...(large ? [size, size] : []), ...(far ? [offset] : [])]);
  const { bytes, view } = record(46 + name.length + extra.length, 0x02014b50);
  view.setUint16(4, 45, true);
  view.setUint16(6, large || far ? 45 : 20, true);
  view.setUint16(8, UTF8_WITH_DESCRIPTOR, true);
  view.setUint32(12, written, true);
  view.setUint32(16, crc, true);
  view.setUint32(20, Math.min(size, MAX_32), true);
  view.setUint32(24, Math.min(size, MAX_32), true);
  view.setUint16(28, name.length, true);
  view.setUint16(30, extra.length, true);
  view.setUint32(42, Math.min(offset, MAX_32), true);
  bytes.set(name, 46);
  bytes.set(extra, 46 + name.length);
  return bytes;
}

async function writeEnd(sink: StoredZipSink, count: number, offset: number, size: number) {
  if (count >= MAX_16 || offset >= MAX_32 || size >= MAX_32) {
    const end = record(56, 0x06064b50);
    end.view.setBigUint64(4, 44n, true);
    end.view.setUint16(12, 45, true);
    end.view.setUint16(14, 45, true);
    end.view.setBigUint64(24, BigInt(count), true);
    end.view.setBigUint64(32, BigInt(count), true);
    end.view.setBigUint64(40, BigInt(size), true);
    end.view.setBigUint64(48, BigInt(offset), true);
    await sink.write(end.bytes);
    const locator = record(20, 0x07064b50);
    locator.view.setBigUint64(8, BigInt(offset + size), true);
    locator.view.setUint32(16, 1, true);
    await sink.write(locator.bytes);
  }
  const { bytes, view } = record(22, 0x06054b50);
  view.setUint16(8, Math.min(count, MAX_16), true);
  view.setUint16(10, Math.min(count, MAX_16), true);
  view.setUint32(12, Math.min(size, MAX_32), true);
  view.setUint32(16, Math.min(offset, MAX_32), true);
  await sink.write(bytes);
}

/** fflate supplies incremental CRCs. Writing the ZIP records here allows ZIP64 and entry rollback. */
export function createStoredZip(sink: StoredZipSink, errors: StoredZipErrors = DEFAULT_ZIP_ERRORS) {
  const entries: ZipEntry[] = [];
  let offset = 0;
  let damaged = false;
  return {
    async add(name: string, blob: Blob, current: StoredZipFence): Promise<boolean> {
      if (!await current()) return false;
      if (damaged) throw new Error(errors.writeFailed);
      const entry: ZipEntry = { name: strToU8(name), size: blob.size, offset, crc: 0, written: zipNow() };
      if (entry.name.length > MAX_16) throw new Error(errors.fileNameTooLong);
      const checksum = new ZipPassThrough(name);
      checksum.ondata = () => {};
      const header = localHeader(entry);
      let accepted = false;
      try {
        await sink.write(header);
        // Wait for sink/cancellation between 1 MiB slices. Completed entries retain only their directory metadata.
        for (let start = 0; start < blob.size; start += READ_CHUNK_BYTES) {
          if (!await current()) return false;
          const chunk = new Uint8Array(await blob.slice(start, start + READ_CHUNK_BYTES).arrayBuffer());
          if (!await current()) return false;
          checksum.push(chunk);
          if (!sink.writeBlob) await sink.write(chunk);
        }
        if (sink.writeBlob) await sink.writeBlob(blob);
        checksum.push(new Uint8Array(0), true);
        entry.crc = checksum.crc;
        const descriptor = dataDescriptor(entry);
        await sink.write(descriptor);
        if (!await current()) return false;
        offset += header.length + entry.size + descriptor.length;
        entries.push(entry);
        accepted = true;
        return true;
      } finally {
        if (!accepted) {
          try {
            await sink.rewind(entry.offset);
          } catch {
            damaged = true;
          }
        }
      }
    },
    async finish() {
      if (damaged) throw new Error(errors.writeFailed);
      let centralSize = 0;
      for (const entry of entries) {
        const header = centralHeader(entry);
        await sink.write(header);
        centralSize += header.length;
      }
      await writeEnd(sink, entries.length, offset, centralSize);
    },
  };
}

/**
 * Builds a ZIP64-capable stored ZIP Blob referencing each entry Blob directly without copying all
 * payloads into a contiguous ArrayBuffer. Supports cooperative cancellation between 1 MiB slices.
 */
export async function buildStoredZipBlob(
  entries: readonly { readonly name: string; readonly blob: Blob }[],
  options: {
    readonly isLive?: StoredZipFence;
    readonly onProgress?: (done: number, total: number) => void;
  } = {},
): Promise<Blob> {
  const parts: BlobPart[] = [];
  const partLengths: number[] = [];
  let totalBytes = 0;
  const sink: StoredZipSink = {
    write: async (chunk) => {
      parts.push(chunk);
      partLengths.push(chunk.byteLength);
      totalBytes += chunk.byteLength;
    },
    writeBlob: async (blob) => {
      parts.push(blob);
      partLengths.push(blob.size);
      totalBytes += blob.size;
    },
    rewind: async (targetOffset) => {
      while (parts.length > 0 && totalBytes > targetOffset) {
        parts.pop();
        totalBytes -= partLengths.pop() ?? 0;
      }
    },
  };
  const live = options.isLive ?? (() => true);
  const zip = createStoredZip(sink);
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!;
    const ok = await zip.add(entry.name, entry.blob, live);
    if (!ok) throw new DOMException('Aborted', 'AbortError');
    options.onProgress?.(index + 1, entries.length);
  }
  if (!await live()) throw new DOMException('Aborted', 'AbortError');
  await zip.finish();
  return new Blob(parts, { type: 'application/zip' });
}
