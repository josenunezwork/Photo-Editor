import { File as NodeFile } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';

import { createStoredZip } from '@/lib/export/storedZip';
import { openZipReader } from '@/lib/project/projectArchiveZip';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';

const ZIP_ERRORS = { writeFailed: COPY.zipWriteFailed, fileNameTooLong: COPY.zipFileNameTooLong };

const LIMITS = {
  maxCompressedBytes: 64 * 1024 * 1024,
  maxEntries: 1_000,
  maxEntryExpandedBytes: 16 * 1024 * 1024,
  maxTotalExpandedBytes: 64 * 1024 * 1024,
} as const;

/** In-memory sink supporting append + truncate/seek rewind, mirroring OPFS FileSystemWritableFileStream. */
function memoryZipSink(options: { failRewind?: boolean } = {}) {
  let buffer = new Uint8Array(0);
  let cursor = 0;
  let rewinds = 0;
  return {
    sink: {
      write: async (chunk: Uint8Array<ArrayBuffer>) => {
        const end = cursor + chunk.byteLength;
        if (end > buffer.byteLength) {
          const grown = new Uint8Array(end);
          grown.set(buffer);
          buffer = grown;
        }
        buffer.set(chunk, cursor);
        cursor = end;
      },
      rewind: async (offset: number) => {
        rewinds += 1;
        if (options.failRewind) throw new Error('disk rewind failed');
        buffer = buffer.slice(0, offset);
        cursor = offset;
      },
    },
    blob: () => new Blob([buffer.slice(0, cursor)], { type: 'application/zip' }),
    rewinds: () => rewinds,
  };
}

const nodeBlob = (bytes: Uint8Array<ArrayBuffer> | string, name = 'entry') =>
  new NodeFile([bytes], name) as unknown as Blob;

describe('createStoredZip edge cases', () => {
  it('writes a valid empty ZIP when zero entries are added', async () => {
    const out = memoryZipSink();
    const zip = createStoredZip(out.sink, ZIP_ERRORS);
    await zip.finish();

    const reader = await openZipReader(out.blob(), 'export archive', LIMITS);
    expect(reader.entries.size).toBe(0);
  });

  it('round-trips a zero-byte entry and UTF-8/emoji subfolder entry names with exact bytes and CRCs', async () => {
    const out = memoryZipSink();
    const zip = createStoredZip(out.sink, ZIP_ERRORS);
    const emojiName = 'Café_商品/📸 photo (2).jpg';
    const payload = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);

    await expect(zip.add('empty.txt', nodeBlob(new Uint8Array(0)), () => true)).resolves.toBe(true);
    await expect(zip.add(emojiName, nodeBlob(payload), () => true)).resolves.toBe(true);
    await zip.finish();

    const reader = await openZipReader(out.blob(), 'export archive', LIMITS);
    expect([...reader.entries.keys()]).toEqual(['empty.txt', emojiName]);
    expect(await reader.read('empty.txt')).toEqual(new Uint8Array(0));
    expect(await reader.read(emojiName)).toEqual(payload);
  });

  it('streams multi-chunk entries (> 1 MiB) and verifies integrity through openZipReader', async () => {
    const out = memoryZipSink();
    const zip = createStoredZip(out.sink, ZIP_ERRORS);
    const large = new Uint8Array(1_200_000);
    for (let i = 0; i < large.length; i += 1) large[i] = (i * 31 + 7) & 0xff;

    await expect(zip.add('large.bin', nodeBlob(large), () => true)).resolves.toBe(true);
    await zip.finish();

    const reader = await openZipReader(out.blob(), 'export archive', LIMITS);
    const extracted = await reader.read('large.bin');
    expect(extracted?.byteLength).toBe(large.byteLength);
    expect(extracted?.[0]).toBe(large[0]);
    expect(extracted?.[1_048_576]).toBe(large[1_048_576]);
    expect(extracted?.[large.length - 1]).toBe(large[large.length - 1]);
  });

  it('rolls back a partial multi-chunk entry on mid-stream Stop so finish() keeps earlier entries valid', async () => {
    const out = memoryZipSink();
    const zip = createStoredZip(out.sink, ZIP_ERRORS);
    const first = new Uint8Array([1, 2, 3, 4, 5]);
    await expect(zip.add('first.jpg', nodeBlob(first), () => true)).resolves.toBe(true);

    // Stop after the first 1 MiB chunk of the second entry has been written.
    const second = new Uint8Array(1_500_000).fill(0xab);
    let checks = 0;
    const fence = () => {
      checks += 1;
      // Call 1: entry start; Call 2: chunk 0 before read; Call 3: chunk 0 after read; Call 4: chunk 1 before read -> stop!
      return checks <= 3;
    };
    await expect(zip.add('second.jpg', nodeBlob(second), fence)).resolves.toBe(false);
    expect(out.rewinds()).toBe(1);

    await zip.finish();
    const reader = await openZipReader(out.blob(), 'export archive', LIMITS);
    expect([...reader.entries.keys()]).toEqual(['first.jpg']);
    expect(await reader.read('first.jpg')).toEqual(first);
  });

  it('marks the archive damaged when rollback rewind fails and refuses further adds or finish', async () => {
    const out = memoryZipSink({ failRewind: true });
    const zip = createStoredZip(out.sink, ZIP_ERRORS);
    let checks = 0;
    const stoppedMidEntry = () => {
      checks += 1;
      return checks <= 1; // passes entry start, stops on first chunk -> triggers rewind
    };
    await expect(zip.add('partial.jpg', nodeBlob(new Uint8Array(16)), stoppedMidEntry)).resolves.toBe(false);
    await expect(zip.add('next.jpg', nodeBlob(new Uint8Array(4)), () => true)).rejects.toThrow(COPY.zipWriteFailed);
    await expect(zip.finish()).rejects.toThrow(COPY.zipWriteFailed);
  });

  it('rejects an entry whose UTF-8 encoded name exceeds 65,535 bytes', async () => {
    const out = memoryZipSink();
    const zip = createStoredZip(out.sink, ZIP_ERRORS);
    // 22,000 CJK chars = 66,000 UTF-8 bytes (> 0xffff) even though .length is 22,000.
    const overLimit = `${'商'.repeat(22_000)}.jpg`;
    expect(overLimit.length).toBeLessThan(0xffff);
    await expect(zip.add(overLimit, nodeBlob(new Uint8Array(1)), () => true)).rejects.toThrow(COPY.zipFileNameTooLong);
  });

  it('dates a file with the local time it was written, in both of its headers', async () => {
    vi.setSystemTime(new Date(2026, 11, 25, 14, 43, 12));
    const out = memoryZipSink();
    const zip = createStoredZip(out.sink, ZIP_ERRORS);
    await zip.add('photo.webp', nodeBlob('x'), () => true);
    await zip.finish();
    vi.useRealTimers();

    const bytes = new DataView(await out.blob().arrayBuffer());
    const written = (((46 << 9) | (12 << 5) | 25) * 0x10000) + ((14 << 11) | (43 << 5) | 6);
    // The local header, the 10-letter name, one byte, and its 16-byte descriptor stand before the directory.
    expect([bytes.getUint32(10, true), bytes.getUint32(57 + 12, true)]).toEqual([written, written]);
  });
});
