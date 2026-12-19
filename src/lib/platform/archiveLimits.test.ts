import { deflateSync, strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  ArchiveLimitError,
  assertArchiveCompressedSize,
  crc32,
  limitedUnzipSync,
} from './archiveLimits';

const CENTRAL = 0x02014b50;

function centralRecords(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found: number[] = [];
  for (let at = 0; at + 4 <= bytes.byteLength; at += 1) {
    if (view.getUint32(at, true) === CENTRAL) found.push(at);
  }
  return found;
}

/** Builds a streaming ZIP using bit-3 data descriptors (as written by Krita/GIMP for .ora). */
function buildDataDescriptorZip(entries: Array<{ name: string; bytes: Uint8Array; deflate?: boolean }>): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = strToU8(entry.name);
    const crc = crc32(entry.bytes);
    const compressed = entry.deflate ? deflateSync(entry.bytes, { level: 6 }) : entry.bytes;
    const method = entry.deflate ? 8 : 0;
    const flags = 0x0800 | 0x0008; // UTF-8 + data descriptor

    const local = new Uint8Array(30 + nameBytes.byteLength);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
    // CRC, compressedSize, size are zero in the local header when bit 3 is set.
    lv.setUint16(26, nameBytes.byteLength, true);
    local.set(nameBytes, 30);

    const descriptor = new Uint8Array(16);
    const dv = new DataView(descriptor.buffer);
    dv.setUint32(0, 0x08074b50, true);
    dv.setUint32(4, crc, true);
    dv.setUint32(8, compressed.byteLength, true);
    dv.setUint32(12, entry.bytes.byteLength, true);

    const cd = new Uint8Array(46 + nameBytes.byteLength);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, CENTRAL, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, compressed.byteLength, true);
    cv.setUint32(24, entry.bytes.byteLength, true);
    cv.setUint16(28, nameBytes.byteLength, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    parts.push(local, compressed, descriptor);
    central.push(cd);
    offset += local.byteLength + compressed.byteLength + descriptor.byteLength;
  }

  const directoryOffset = offset;
  const directorySize = central.reduce((sum, part) => sum + part.byteLength, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, directorySize, true);
  ev.setUint32(16, directoryOffset, true);

  const all = [...parts, ...central, eocd];
  const out = new Uint8Array(all.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of all) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

describe('limitedUnzipSync', () => {
  it('preserves ordinary ZIP entries within every ceiling', () => {
    const archive = zipSync({
      'manifest.json': strToU8('{"ok":true}'),
      'layers/base.bin': new Uint8Array([1, 2, 3, 4]),
    });
    const files = limitedUnzipSync(archive, 'Test archive', {
      maxCompressedBytes: archive.byteLength,
      maxEntries: 2,
      maxEntryExpandedBytes: 16,
      maxTotalExpandedBytes: 32,
    });

    expect(files['manifest.json']).toEqual(strToU8('{"ok":true}'));
    expect(files['layers/base.bin']).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it('rejects the compressed file before decompression', () => {
    expect(() => assertArchiveCompressedSize(11, 'Test archive', { maxCompressedBytes: 10 })).toThrowError(
      expect.objectContaining<Partial<ArchiveLimitError>>({
        actual: 11,
        code: 'compressed-file-limit',
        limit: 10,
      }),
    );
  });

  it('rejects excess central-directory entries before expanding them', () => {
    const archive = zipSync({ a: new Uint8Array(), b: new Uint8Array(), c: new Uint8Array() });

    expect(() => limitedUnzipSync(archive, 'Test archive', { maxEntries: 2 })).toThrowError(
      expect.objectContaining<Partial<ArchiveLimitError>>({
        actual: 3,
        code: 'entry-count-limit',
        limit: 2,
      }),
    );
  });

  it('rejects an oversized expanded entry before fflate allocates it', () => {
    const archive = zipSync({ 'large.bin': new Uint8Array(9) });

    expect(() => limitedUnzipSync(archive, 'Test archive', { maxEntryExpandedBytes: 8 })).toThrowError(
      expect.objectContaining<Partial<ArchiveLimitError>>({
        actual: 9,
        code: 'entry-expanded-limit',
        entryName: 'large.bin',
        limit: 8,
      }),
    );
  });

  it('rejects excessive aggregate expanded bytes before allocation', () => {
    const archive = zipSync({ a: new Uint8Array(5), b: new Uint8Array(4) });

    expect(() => limitedUnzipSync(archive, 'Test archive', { maxTotalExpandedBytes: 8 })).toThrowError(
      expect.objectContaining<Partial<ArchiveLimitError>>({
        actual: 9,
        code: 'total-expanded-limit',
        entryName: 'b',
        limit: 8,
      }),
    );
  });

  it('can inspect one entry while applying a stricter named-entry ceiling', () => {
    const archive = zipSync({
      'manifest.json': strToU8('{"ok":true}'),
      'profiles/source.icc': new Uint8Array(9),
    });

    expect(() => limitedUnzipSync(archive, 'Test archive', { maxEntryExpandedBytes: 32 }, {
      include: (name) => name === 'manifest.json',
      maxEntryExpandedBytes: (name) => name === 'profiles/source.icc' ? 8 : undefined,
    })).toThrowError(expect.objectContaining<Partial<ArchiveLimitError>>({
      actual: 9,
      code: 'entry-expanded-limit',
      entryName: 'profiles/source.icc',
      limit: 8,
    }));
  });

  it('rejects invalid byte lengths and every invalid caller-supplied ceiling', () => {
    expect(() => assertArchiveCompressedSize(Number.NaN, 'Test archive')).toThrow(/non-negative finite number/);
    expect(() => assertArchiveCompressedSize(-1, 'Test archive')).toThrow(/non-negative finite number/);

    for (const [limit, value] of [
      ['Compressed archive byte limit', 0],
      ['Archive entry limit', 1.5],
      ['Expanded archive entry byte limit', Number.POSITIVE_INFINITY],
      ['Total expanded archive byte limit', Number.MAX_SAFE_INTEGER + 1],
    ] as const) {
      const limits = limit === 'Compressed archive byte limit'
        ? { maxCompressedBytes: value }
        : limit === 'Archive entry limit'
          ? { maxEntries: value }
          : limit === 'Expanded archive entry byte limit'
            ? { maxEntryExpandedBytes: value }
            : { maxTotalExpandedBytes: value };

      expect(() => assertArchiveCompressedSize(0, 'Test archive', limits)).toThrow(`${limit} must be a positive safe integer.`);
    }
  });

  it('rejects an invalid named-entry override before decompression', () => {
    const archive = zipSync({ 'profile.icc': new Uint8Array([1]) });

    expect(() => limitedUnzipSync(archive, 'Test archive', {}, {
      maxEntryExpandedBytes: () => 0,
    })).toThrow('Expanded limit for profile.icc must be a positive safe integer.');
  });

  it('uses the tighter of the archive and named-entry ceilings', () => {
    const archive = zipSync({ 'profile.icc': new Uint8Array(5) });

    expect(() => limitedUnzipSync(archive, 'Test archive', { maxEntryExpandedBytes: 4 }, {
      maxEntryExpandedBytes: () => 20,
    })).toThrowError(expect.objectContaining<Partial<ArchiveLimitError>>({
      actual: 5,
      code: 'entry-expanded-limit',
      limit: 4,
    }));
  });

  it('sanitizes and bounds untrusted entry names in limit messages', () => {
    const hostileName = `bad\u0000name-${'x'.repeat(200)}`;
    const error = new ArchiveLimitError({
      actual: 9,
      code: 'entry-expanded-limit',
      entryName: hostileName,
      label: 'Test archive',
      limit: 8,
    });
    const total = new ArchiveLimitError({
      actual: 9,
      code: 'total-expanded-limit',
      label: 'Test archive',
      limit: 8,
    });

    expect(error.message).toContain('bad�name-');
    expect(error.message).toContain('…');
    expect(error.message).not.toContain('\u0000');
    expect(total.message).toMatch(/^Test archive expands to .+ in total while reading, above the .+ total-expanded limit\.$/);
    expect(total.message).not.toContain(' entry ');
  });

  it('rejects duplicate central-directory entry names', () => {
    const archive = zipSync({
      'manifest.json': strToU8('{"a":1}'),
      'manifest.jsoX': strToU8('{"a":2}'),
    });
    const [, second] = centralRecords(archive);
    archive.set(strToU8('manifest.json'), second! + 46);

    expect(() => limitedUnzipSync(archive, 'Test archive')).toThrow(/contains the entry "manifest\.json" twice/);
  });

  it('rejects overlapping entry byte ranges pointing at a shared compressed stream', () => {
    const archive = zipSync({
      'a.bin': [new Uint8Array(64).fill(1), { level: 0 }],
      'b.bin': [new Uint8Array(64).fill(2), { level: 0 }],
    });
    const [, second] = centralRecords(archive);
    new DataView(archive.buffer).setUint32(second! + 42, 0, true);

    expect(() => limitedUnzipSync(archive, 'Test archive')).toThrow(/damaged/i);
  });

  it('rejects a DEFLATE stream that expands past its declared size without excess allocation', () => {
    const bomb = zipSync({ 'manifest.json': new Uint8Array(64 * 1024 * 1024) }, { level: 9 });
    const [first] = centralRecords(bomb);
    new DataView(bomb.buffer).setUint32(first! + 24, 16, true);
    expect(bomb.byteLength).toBeLessThan(512 * 1024);

    const before = process.memoryUsage().arrayBuffers;
    expect(() => limitedUnzipSync(bomb, 'Test archive')).toThrow(/damaged/i);
    const grown = process.memoryUsage().arrayBuffers - before;
    expect(grown).toBeLessThan(8 * 1024 * 1024);
  });

  it('rejects entries with a corrupted CRC-32 checksum', () => {
    const archive = zipSync({ 'manifest.json': strToU8('{"ok":true}') });
    const [first] = centralRecords(archive);
    const view = new DataView(archive.buffer);
    view.setUint32(first! + 16, (view.getUint32(first! + 16, true) ^ 1) >>> 0, true);

    expect(() => limitedUnzipSync(archive, 'Test archive')).toThrow(/damaged/i);
  });

  it('reads a ZIP followed by trailing bytes, as fflate did', () => {
    const archive = zipSync({ 'manifest.json': strToU8('{"ok":true}') });
    const padded = new Uint8Array(archive.byteLength + 7);
    padded.set(archive);

    expect(limitedUnzipSync(padded, 'Test archive')['manifest.json']).toEqual(strToU8('{"ok":true}'));
  });

  it('reads a central directory listed out of file order', () => {
    const archive = zipSync({ 'a.bin': new Uint8Array([1, 2, 3]), 'b.bin': strToU8('second entry') });
    const [first, second] = centralRecords(archive);
    const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
    const end = archive.byteLength - 22;
    const swapped = archive.slice();
    swapped.set(archive.subarray(second!, end), first!);
    swapped.set(archive.subarray(first!, second!), first! + end - second!);
    expect(view.getUint32(end, true)).toBe(0x06054b50);

    const files = limitedUnzipSync(swapped, 'Test archive');
    expect(Object.keys(files)).toEqual(['b.bin', 'a.bin']);
    expect(files['a.bin']).toEqual(new Uint8Array([1, 2, 3]));
    expect(files['b.bin']).toEqual(strToU8('second entry'));
  });

  it('reads standard streaming ZIPs with bit-3 data descriptors cleanly', () => {
    const archive = buildDataDescriptorZip([
      { name: 'mimetype', bytes: strToU8('image/openraster'), deflate: false },
      { name: 'stack.xml', bytes: strToU8('<image version="0.0.6" w="10" h="10"><stack /></image>'), deflate: true },
    ]);

    const files = limitedUnzipSync(archive, 'Test archive');
    expect(files.mimetype).toEqual(strToU8('image/openraster'));
    expect(files['stack.xml']).toEqual(strToU8('<image version="0.0.6" w="10" h="10"><stack /></image>'));
  });

  it('reads well-formed ZIP64 archives with stored, deflated, and directory entries cleanly', () => {
    const entries = [
      { name: 'data/', bytes: new Uint8Array(0), deflate: false },
      { name: 'data/stored.bin', bytes: new Uint8Array([10, 20, 30, 40]), deflate: false },
      { name: 'stack.xml', bytes: strToU8('<image version="0.0.6" w="4" h="4"><stack /></image>'), deflate: true },
    ];
    const parts: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;

    const setUint64 = (view: DataView, at: number, value: number) => {
      view.setUint32(at, value >>> 0, true);
      view.setUint32(at + 4, Math.floor(value / 0x1_0000_0000), true);
    };

    for (const entry of entries) {
      const nameBytes = strToU8(entry.name);
      const crc = crc32(entry.bytes);
      const compressed = entry.deflate ? deflateSync(entry.bytes, { level: 6 }) : entry.bytes;
      const method = entry.deflate ? 8 : 0;

      const local = new Uint8Array(30 + nameBytes.byteLength);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 45, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, method, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, compressed.byteLength, true);
      lv.setUint32(22, entry.bytes.byteLength, true);
      lv.setUint16(26, nameBytes.byteLength, true);
      local.set(nameBytes, 30);

      // Put size, compressedSize, and offset into the ZIP64 extra field (tag 0x0001).
      const extraLen = 4 + 24;
      const cd = new Uint8Array(46 + nameBytes.byteLength + extraLen);
      const cv = new DataView(cd.buffer);
      cv.setUint32(0, CENTRAL, true);
      cv.setUint16(4, 45, true);
      cv.setUint16(6, 45, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, method, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, 0xffffffff, true);
      cv.setUint32(24, 0xffffffff, true);
      cv.setUint16(28, nameBytes.byteLength, true);
      cv.setUint16(30, extraLen, true);
      cv.setUint32(42, 0xffffffff, true);
      cd.set(nameBytes, 46);
      const extraAt = 46 + nameBytes.byteLength;
      cv.setUint16(extraAt, 0x0001, true);
      cv.setUint16(extraAt + 2, 24, true);
      setUint64(cv, extraAt + 4, entry.bytes.byteLength);
      setUint64(cv, extraAt + 12, compressed.byteLength);
      setUint64(cv, extraAt + 20, offset);

      parts.push(local, compressed);
      central.push(cd);
      offset += local.byteLength + compressed.byteLength;
    }

    const directoryOffset = offset;
    const directorySize = central.reduce((sum, part) => sum + part.byteLength, 0);
    const zip64EndOffset = directoryOffset + directorySize;
    const zip64 = new Uint8Array(56 + 20);
    const zv = new DataView(zip64.buffer);
    zv.setUint32(0, 0x06064b50, true);
    setUint64(zv, 4, 44);
    zv.setUint16(12, 45, true);
    zv.setUint16(14, 45, true);
    setUint64(zv, 24, entries.length);
    setUint64(zv, 32, entries.length);
    setUint64(zv, 40, directorySize);
    setUint64(zv, 48, directoryOffset);
    zv.setUint32(56, 0x07064b50, true);
    setUint64(zv, 64, zip64EndOffset);
    zv.setUint32(72, 1, true);

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, 0xffff, true);
    ev.setUint16(10, 0xffff, true);
    ev.setUint32(12, 0xffffffff, true);
    ev.setUint32(16, 0xffffffff, true);

    const all = [...parts, ...central, zip64, eocd];
    const archive = new Uint8Array(all.reduce((sum, part) => sum + part.byteLength, 0));
    let at = 0;
    for (const part of all) {
      archive.set(part, at);
      at += part.byteLength;
    }

    const files = limitedUnzipSync(archive, 'Test archive');
    expect(files['data/']).toEqual(new Uint8Array(0));
    expect(files['data/stored.bin']).toEqual(new Uint8Array([10, 20, 30, 40]));
    expect(files['stack.xml']).toEqual(strToU8('<image version="0.0.6" w="4" h="4"><stack /></image>'));
  });
});
