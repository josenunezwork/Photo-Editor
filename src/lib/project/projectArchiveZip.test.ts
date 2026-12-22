import { constants, deflateRawSync } from 'node:zlib';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { DEFAULT_ARCHIVE_LIMITS, type ArchiveLimits } from '@/lib/platform/archiveLimits';

import { crc32, openZipReader, StreamingZipWriter } from './projectArchiveZip';

const LIMITS: ArchiveLimits = { ...DEFAULT_ARCHIVE_LIMITS };
const CENTRAL = 0x02014b50;

const open = (bytes: Uint8Array, limits: ArchiveLimits = LIMITS) =>
  openZipReader(new Blob([bytes.slice().buffer as ArrayBuffer]), 'test archive', limits);

/** Byte offsets of every central-directory record, in order. */
function centralRecords(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found: number[] = [];
  for (let at = 0; at + 4 <= bytes.byteLength; at += 1) {
    if (view.getUint32(at, true) === CENTRAL) found.push(at);
  }
  return found;
}

async function written(entries: Record<string, Uint8Array>, options: { deflate?: boolean; forceZip64?: boolean } = {}) {
  const writer = new StreamingZipWriter({ label: 'test archive', limits: LIMITS, ...(options.forceZip64 ? { forceZip64: true } : {}) });
  for (const [name, bytes] of Object.entries(entries)) writer.add(name, { bytes, deflate: options.deflate ?? false });
  return new Uint8Array(await writer.finish().arrayBuffer());
}

describe('StreamingZipWriter + openZipReader', () => {
  it('round-trips stored and deflated entries that fflate also reads', async () => {
    const bytes = await written({ 'a.txt': strToU8('hello'), 'b/c.bin': new Uint8Array([1, 2, 3]) }, { deflate: true });
    const reader = await open(bytes);

    expect(strFromU8((await reader.read('a.txt'))!)).toBe('hello');
    expect(Array.from((await reader.read('b/c.bin'))!)).toEqual([1, 2, 3]);
    expect(await reader.read('missing')).toBeNull();
    expect(Object.keys(unzipSync(bytes)).sort()).toEqual(['a.txt', 'b/c.bin']);
  });

  it('reads a ZIP written by fflate', async () => {
    const reader = await open(zipSync({ 'x.txt': strToU8('legacy') }, { level: 6 }));
    expect(strFromU8((await reader.read('x.txt'))!)).toBe('legacy');
  });

  it('computes the standard CRC-32', () => {
    expect(crc32(strToU8('123456789'))).toBe(0xcbf43926);
  });
});

describe('openZipReader refuses hostile archives', () => {
  it('keeps memory bounded when an entry inflates far past its declared size', async () => {
    const real = 64 * 1024 * 1024;
    const bomb = zipSync({ 'manifest.json': new Uint8Array(real) }, { level: 9 });
    const record = centralRecords(bomb)[0]!;
    // The directory claims 16 bytes; the stream holds 64 MiB of zeros.
    new DataView(bomb.buffer).setUint32(record + 24, 16, true);
    expect(bomb.byteLength).toBeLessThan(512 * 1024);

    const reader = await open(bomb);
    const before = process.memoryUsage().arrayBuffers;
    await expect(reader.read('manifest.json')).rejects.toThrow(/damaged/i);
    const grown = process.memoryUsage().arrayBuffers - before;

    expect(grown).toBeLessThan(8 * 1024 * 1024);
  });

  it('stops at the declared size instead of unpacking gigabytes behind it', async () => {
    const block = deflateRawSync(Buffer.alloc(1 << 24), { finishFlush: constants.Z_SYNC_FLUSH });
    const packed = new Uint8Array(Buffer.concat([...Array<Buffer>(192).fill(block), Buffer.from([3, 0])]));
    const bytes = await written({ 'manifest.json': packed });
    // Mark the stored 3 MB as deflated, holding 16 bytes; it holds 3 GB.
    new DataView(bytes.buffer).setUint16(centralRecords(bytes)[0]! + 10, 8, true);
    new DataView(bytes.buffer).setUint32(centralRecords(bytes)[0]! + 24, 16, true);
    const reader = await open(bytes);
    const from = performance.now();
    await expect(reader.read('manifest.json')).rejects.toThrow(/damaged/i);
    expect(performance.now() - from).toBeLessThan(5_000);
  });

  it('refuses an entry named to land outside the archive, and takes names that only look odd', async () => {
    for (const name of ['../../evil', 'files/../../evil', '..\\evil', '/etc/evil', 'C:\\evil']) {
      await expect(open(await written({ [name]: strToU8('x') }))).rejects.toThrow(/points outside the archive/);
    }
    expect((await open(await written({ 'files/a..b.png': strToU8('x'), 'files/...': strToU8('x') }))).entries.size).toBe(2);
  });

  it('refuses an entry that inflates to fewer bytes than it declares', async () => {
    const bytes = zipSync({ 'a.bin': new Uint8Array(100) }, { level: 6 });
    new DataView(bytes.buffer).setUint32(centralRecords(bytes)[0]! + 24, 101, true);

    await expect((await open(bytes)).read('a.bin')).rejects.toThrow(/damaged/i);
  });

  it('refuses directory entries whose byte ranges overlap', async () => {
    const bytes = await written({ 'a.bin': new Uint8Array(64).fill(1), 'b.bin': new Uint8Array(64).fill(2) });
    const [, second] = centralRecords(bytes);
    // Point the second record at the first entry's stream.
    new DataView(bytes.buffer).setUint32(second! + 42, 0, true);

    await expect(open(bytes)).rejects.toThrow(/damaged/i);
  });

  it('refuses a local header that stretches its data into the next entry', async () => {
    const bytes = await written({ 'a.bin': new Uint8Array(64).fill(1), 'b.bin': new Uint8Array(64).fill(2) });
    // A larger local extra length would move a.bin's data start into b.bin.
    new DataView(bytes.buffer).setUint16(28, 40, true);

    await expect((await open(bytes)).read('a.bin')).rejects.toThrow(/damaged/i);
  });

  it('refuses a ZIP64 extra field that runs past the extra region', async () => {
    const bytes = await written({ 'a.bin': new Uint8Array([1, 2, 3]) }, { forceZip64: true });
    const record = centralRecords(bytes)[0]!;
    const view = new DataView(bytes.buffer);
    const extraAt = record + 46 + view.getUint16(record + 28, true);
    expect(view.getUint16(extraAt, true)).toBe(0x0001);
    view.setUint16(extraAt + 2, 200, true);

    await expect(open(bytes)).rejects.toThrow(/damaged/i);
  });

  it('refuses checksum damage', async () => {
    const bytes = await written({ 'a.bin': new Uint8Array([5, 5, 5, 5]) });
    bytes[30 + 'a.bin'.length] = 6;

    await expect((await open(bytes)).read('a.bin')).rejects.toThrow(/damaged/i);
  });

  it('refuses duplicate entry names', async () => {
    const bytes = await written({ 'a.bin': new Uint8Array([1]), 'b.bin': new Uint8Array([2]) });
    const [, second] = centralRecords(bytes);
    bytes.set(strToU8('a.bin'), second! + 46);

    await expect(open(bytes)).rejects.toThrow(/contains the entry "a\.bin" twice/);
  });
});
