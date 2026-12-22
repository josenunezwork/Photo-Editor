import { Inflate } from 'fflate';

import {
  ArchiveLimitError,
  crc32,
  MAX_ARCHIVE_ENTRIES,
  MAX_ARCHIVE_ENTRY_EXPANDED_BYTES,
  MAX_ARCHIVE_TOTAL_EXPANDED_BYTES,
  ZIP_METHOD_STORE,
  type ZipDirectoryEntry,
} from '@/lib/platform/archiveLimits';
import { openZipReader } from './projectArchiveZip';

/**
 * Reads a file the normal open refused for its size, one entry at a time from the Blob, so nothing is ever held whole.
 * Only the oversized open uses it. The normal readers keep `limitedUnzipSync` and its limits.
 *
 * What it relaxes is honest bulk: a large file, or stored pictures that add up. What unpacking may ADD to the bytes on
 * disk stays under the normal limits, so a small file that unpacks to a large one is refused here too.
 */

/** ZIP's own 32-bit ceiling. The writers never wrote ZIP64 for these files, so no larger one was ever whole. */
export const MAX_OVERSIZED_FILE_BYTES = 0xffff_ffff;
/** 4,096 entries with long names fit many times over; a longer directory is a lie, and it is read whole. */
const MAX_DIRECTORY_BYTES = 16 * 1024 * 1024;
const STORED_READ_BYTES = 1024 * 1024;
/** Deflate expands at most about 1,032:1, so one read of this size inflates to at most about 64 MB. */
const DEFLATED_READ_BYTES = 64 * 1024;
/**
 * A deflate stream that takes in this much and gives nothing out has ended, or never will. fflate keeps and recopies all
 * such input, so gigabytes of it would freeze the page.
 */
export const MAX_IDLE_DEFLATE_BYTES = 256 * 1024;
/** Inflated parts this large are folded into a Blob, which the browser keeps outside the JavaScript heap. */
const FOLD_BYTES = 32 * 1024 * 1024;

export interface OversizedArchive {
  readonly entries: ReadonlyMap<string, ZipDirectoryEntry>;
  readonly damaged: () => Error;
  /** One whole entry of at most `maxBytes`, checked against its size and CRC. `null` when there is none. */
  read: (name: string, maxBytes: number) => Promise<Uint8Array | null>;
  /** The first `length` bytes of an entry (fewer if it is shorter). Not covered by the CRC check. */
  readHead: (name: string, length: number) => Promise<Uint8Array>;
  /** An entry's unpacked bytes in order. Throws at the end, or sooner, when its size or CRC does not match. */
  chunks: (name: string) => AsyncGenerator<Uint8Array>;
  /** An entry as a Blob, checked against its size and CRC first. */
  blob: (name: string, type: string) => Promise<Blob>;
}

export async function openOversizedArchive(file: Blob, label: string): Promise<OversizedArchive> {
  const damaged = () => new Error(`This ${label} is damaged or is not a ZIP archive.`);
  const zip = await openZipReader(file, label, {
    maxCompressedBytes: MAX_OVERSIZED_FILE_BYTES,
    maxEntries: MAX_ARCHIVE_ENTRIES,
    maxEntryExpandedBytes: file.size + MAX_ARCHIVE_ENTRY_EXPANDED_BYTES,
    maxTotalExpandedBytes: file.size + MAX_ARCHIVE_TOTAL_EXPANDED_BYTES,
  }, MAX_DIRECTORY_BYTES);

  let growth = 0;
  for (const entry of zip.entries.values()) {
    if (entry.method === ZIP_METHOD_STORE && entry.size !== entry.compressedSize) throw damaged();
    // Deflate adds at most an eighth to what it cannot shrink. Checked here because `read` holds the packed bytes whole.
    if (entry.compressedSize > entry.size + entry.size / 8 + 1024) throw damaged();
    const added = Math.max(0, entry.size - entry.compressedSize);
    growth += added;
    if (added > MAX_ARCHIVE_ENTRY_EXPANDED_BYTES) {
      throw new ArchiveLimitError({ actual: entry.size, code: 'entry-expanded-limit', entryName: entry.name, label, limit: MAX_ARCHIVE_ENTRY_EXPANDED_BYTES });
    }
    if (growth > MAX_ARCHIVE_TOTAL_EXPANDED_BYTES) {
      throw new ArchiveLimitError({ actual: growth, code: 'total-expanded-limit', entryName: entry.name, label, limit: MAX_ARCHIVE_TOTAL_EXPANDED_BYTES });
    }
  }

  async function* chunks(name: string): AsyncGenerator<Uint8Array> {
    const entry = zip.entries.get(name);
    const packed = await zip.packed(name);
    if (!entry || !packed) throw damaged();
    let crc = 0;
    let size = 0;
    for await (const chunk of entry.method === ZIP_METHOD_STORE ? stored(packed) : inflated(packed, entry.size, damaged)) {
      size += chunk.byteLength;
      if (size > entry.size) throw damaged();
      crc = crc32(chunk, crc);
      yield chunk;
    }
    if (size !== entry.size || crc !== entry.crc) throw damaged();
  }

  const readHead = async (name: string, length: number): Promise<Uint8Array> => {
    const head = new Uint8Array(Math.min(length, zip.entries.get(name)?.size ?? 0));
    let at = 0;
    if (head.byteLength === 0) return head;
    for await (const chunk of chunks(name)) {
      const part = chunk.subarray(0, head.byteLength - at);
      head.set(part, at);
      at += part.byteLength;
      if (at === head.byteLength) return head;
    }
    throw damaged();
  };

  const blob = async (name: string, type: string): Promise<Blob> => {
    if (zip.entries.get(name)?.method === ZIP_METHOD_STORE) {
      const source = chunks(name);
      while (!(await source.next()).done) { /* the CRC is checked over the bytes the Blob will hand out */ }
      return (await zip.packed(name))!.slice(0, undefined, type);
    }
    let folded = new Blob([], { type });
    let parts: BlobPart[] = [];
    let held = 0;
    for await (const chunk of chunks(name)) {
      parts.push(chunk as Uint8Array<ArrayBuffer>);
      held += chunk.byteLength;
      if (held < FOLD_BYTES) continue;
      folded = new Blob([folded, ...parts], { type });
      parts = [];
      held = 0;
    }
    return new Blob([folded, ...parts], { type });
  };

  return { entries: zip.entries, damaged, read: zip.read, readHead, chunks, blob };
}

async function* slices(packed: Blob, length: number): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < packed.size; at += length) {
    yield new Uint8Array(await packed.slice(at, Math.min(packed.size, at + length)).arrayBuffer());
  }
}

const stored = (packed: Blob): AsyncGenerator<Uint8Array> => slices(packed, STORED_READ_BYTES);

async function* inflated(packed: Blob, declaredSize: number, damaged: () => Error): AsyncGenerator<Uint8Array> {
  let out: Uint8Array[] = [];
  let size = 0;
  const inflate = new Inflate((chunk) => {
    size += chunk.byteLength;
    // Thrown out of `push`, so a stream longer than it declares stops within one read.
    if (size > declaredSize) throw damaged();
    if (chunk.byteLength > 0) out.push(chunk);
  });
  let fed = 0;
  let idle = 0;
  for await (const slice of slices(packed, DEFLATED_READ_BYTES)) {
    fed += slice.byteLength;
    try {
      inflate.push(slice, fed === packed.size);
    } catch {
      throw damaged();
    }
    const ready = out;
    out = [];
    idle = ready.length > 0 ? 0 : idle + slice.byteLength;
    if (idle > MAX_IDLE_DEFLATE_BYTES) throw damaged();
    yield* ready;
  }
}
