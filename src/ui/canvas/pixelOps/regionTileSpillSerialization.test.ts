import { deflateSync, inflateSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';

import type { RegionTileCodec } from './regionTileCodec';
import type { RetainedTileEntry } from './regionTileHistory';
import {
  deserializeRetainedTilePair,
  rawSpillStorageSkipsCompression,
  serializeRetainedTilePair,
  spillBlobNeedsCodec,
} from './regionTileSpillSerialization';

const realCodec: RegionTileCodec = { deflateSync, inflateSync };

function makeRawEntry(
  storage: RawTextureTileSnapshot['storage'],
  data: RawTextureTileSnapshot['data'],
  width: number,
  height: number,
  role: RawTextureTileSnapshot['role'] = 'resource-color',
): RetainedTileEntry {
  return {
    kind: 'raw',
    tile: { role, storage, x: 4, y: 8, width, height, glY: 16, data },
  };
}

/** Builds a legacy main-shaped GUS1 record where raw half/float tiles were deflated (encodingCode = 1). */
function buildLegacyDeflatedGus1Blob(
  before: readonly RetainedTileEntry[],
  after: readonly RetainedTileEntry[],
): Uint8Array {
  const roles: readonly RawTextureTileSnapshot['role'][] = ['resource-color', 'resource-mask', 'selection-mask'];
  const storages: readonly RawTextureTileSnapshot['storage'][] = [
    'rgba16f-float32',
    'rgba8',
    'r16f-half',
    'r8',
    'rgba16f-half',
  ];
  const entries = [...before, ...after].map((entry) => {
    if (entry.kind !== 'raw') {
      throw new Error('Legacy builder expects raw entries.');
    }
    const rawView = new Uint8Array(entry.tile.data.buffer, entry.tile.data.byteOffset, entry.tile.data.byteLength);
    const compressed = deflateSync(rawView, { level: 1 });
    return {
      kindCode: 0,
      roleCode: Math.max(0, roles.indexOf(entry.tile.role)),
      storageCode: Math.max(0, storages.indexOf(entry.tile.storage)),
      encodingCode: 1,
      x: entry.tile.x,
      y: entry.tile.y,
      width: entry.tile.width,
      height: entry.tile.height,
      glY: entry.tile.glY,
      payload: compressed,
    };
  });

  const totalBytes = 12 + entries.reduce((sum, item) => sum + 28 + item.payload.byteLength, 0);
  const buffer = new ArrayBuffer(totalBytes);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  bytes[0] = 0x47;
  bytes[1] = 0x55;
  bytes[2] = 0x53;
  bytes[3] = 0x31;
  view.setUint32(4, before.length, true);
  view.setUint32(8, after.length, true);

  let offset = 12;
  for (const item of entries) {
    bytes[offset] = item.kindCode;
    bytes[offset + 1] = item.roleCode;
    bytes[offset + 2] = item.storageCode;
    bytes[offset + 3] = item.encodingCode;
    view.setInt32(offset + 4, item.x, true);
    view.setInt32(offset + 8, item.y, true);
    view.setUint32(offset + 12, item.width, true);
    view.setUint32(offset + 16, item.height, true);
    view.setInt32(offset + 20, item.glY, true);
    view.setUint32(offset + 24, item.payload.byteLength, true);
    bytes.set(item.payload, offset + 28);
    offset += 28 + item.payload.byteLength;
  }
  return bytes;
}

describe('regionTileSpillSerialization', () => {
  it('writes rgba16f-half and rgba16f-float32 raw (encodingCode 0) without calling deflateSync and deserializes zero-copy views', () => {
    expect(rawSpillStorageSkipsCompression('rgba16f-half')).toBe(true);
    expect(rawSpillStorageSkipsCompression('rgba16f-float32')).toBe(true);
    expect(rawSpillStorageSkipsCompression('rgba8')).toBe(false);
    expect(rawSpillStorageSkipsCompression('r8')).toBe(false);
    expect(rawSpillStorageSkipsCompression('r16f-half')).toBe(false);

    const halfWords = new Uint16Array([0x3c00, 0x0001, 0x7bff, 0x8000, 0x1234, 0xabcd, 0x3555, 0x3c00]);
    const floatValues = new Float32Array([0.125, -0.5, 1.25, 1.0, 0.75, 0.0, 42.5, 1.0]);
    const before = [makeRawEntry('rgba16f-half', halfWords, 2, 1)];
    const after = [makeRawEntry('rgba16f-float32', floatValues, 2, 1)];

    const spyCodec: RegionTileCodec = {
      deflateSync: vi.fn(() => {
        throw new Error('deflateSync must not run for half/float32 tiles');
      }),
      inflateSync: vi.fn(() => {
        throw new Error('inflateSync must not run for raw tiles');
      }),
    };

    const blob = serializeRetainedTilePair(before, after, spyCodec);
    expect(spyCodec.deflateSync).not.toHaveBeenCalled();
    // Both entry headers have encodingCode === 0.
    expect(blob[12 + 3]).toBe(0);
    expect(blob[12 + 28 + halfWords.byteLength + 3]).toBe(0);
    expect(spillBlobNeedsCodec(blob)).toBe(false);

    const decoded = deserializeRetainedTilePair(blob, null);
    expect(decoded).not.toBeNull();
    expect(decoded!.before).toHaveLength(1);
    expect(decoded!.after).toHaveLength(1);

    const decHalf = decoded!.before[0]!;
    const decFloat = decoded!.after[0]!;
    expect(decHalf.kind).toBe('raw');
    expect(decFloat.kind).toBe('raw');
    if (decHalf.kind !== 'raw' || decFloat.kind !== 'raw') return;

    // Zero-copy typed views directly over blob.buffer when aligned.
    expect(decHalf.tile.data).toBeInstanceOf(Uint16Array);
    expect(decHalf.tile.data.buffer).toBe(blob.buffer);
    expect(Array.from(decHalf.tile.data)).toEqual(Array.from(halfWords));

    expect(decFloat.tile.data).toBeInstanceOf(Float32Array);
    expect(decFloat.tile.data.buffer).toBe(blob.buffer);
    expect(Array.from(decFloat.tile.data)).toEqual(Array.from(floatValues));
  });

  it('hydrates legacy main-shaped deflated GUS1 records (encodingCode 1) bit-identically and reuses exact inflate buffers', () => {
    const halfWords = new Uint16Array(64);
    for (let i = 0; i < halfWords.length; i += 1) {
      halfWords[i] = (i & 3) === 3 ? 0x3c00 : 0x3800 + (i % 7);
    }
    const floatValues = new Float32Array(64);
    for (let i = 0; i < floatValues.length; i += 1) {
      floatValues[i] = (i % 4) * 0.25;
    }

    const before = [makeRawEntry('rgba16f-half', halfWords, 4, 4)];
    const after = [makeRawEntry('rgba16f-float32', floatValues, 4, 4)];
    const legacyBlob = buildLegacyDeflatedGus1Blob(before, after);

    expect(legacyBlob[12 + 3]).toBe(1);
    expect(spillBlobNeedsCodec(legacyBlob)).toBe(true);
    // Fails closed if caller omits codec for an encodingCode 1 blob.
    expect(deserializeRetainedTilePair(legacyBlob, null)).toBeNull();

    const exactBuffers: ArrayBufferLike[] = [];
    const exactTrackingCodec: RegionTileCodec = {
      deflateSync,
      inflateSync: (input) => {
        const inflated = inflateSync(input);
        exactBuffers.push(inflated.buffer);
        return inflated;
      },
    };

    const decoded = deserializeRetainedTilePair(legacyBlob, exactTrackingCodec);
    expect(decoded).not.toBeNull();
    const decHalf = decoded!.before[0]!;
    const decFloat = decoded!.after[0]!;
    expect(decHalf.kind).toBe('raw');
    expect(decFloat.kind).toBe('raw');
    if (decHalf.kind !== 'raw' || decFloat.kind !== 'raw') return;

    expect(decHalf.tile.data).toBeInstanceOf(Uint16Array);
    expect(Array.from(decHalf.tile.data)).toEqual(Array.from(halfWords));
    expect(decHalf.tile.data.buffer).toBe(exactBuffers[0]);

    expect(decFloat.tile.data).toBeInstanceOf(Float32Array);
    expect(Array.from(decFloat.tile.data)).toEqual(Array.from(floatValues));
    expect(decFloat.tile.data.buffer).toBe(exactBuffers[1]);
  });

  it('slices non-exact inflateSync subviews instead of pinning oversized slab buffers', () => {
    const halfWords = new Uint16Array([0x3c00, 0x3800, 0x3400, 0x3c00]);
    const legacyBlob = buildLegacyDeflatedGus1Blob(
      [makeRawEntry('rgba16f-half', halfWords, 1, 1)],
      [],
    );

    const oversizedSlab = new Uint8Array(4096);
    const subviewCodec: RegionTileCodec = {
      deflateSync,
      inflateSync: (input) => {
        const inflated = inflateSync(input);
        oversizedSlab.set(inflated, 13);
        return oversizedSlab.subarray(13, 13 + inflated.byteLength);
      },
    };

    const decoded = deserializeRetainedTilePair(legacyBlob, subviewCodec);
    expect(decoded).not.toBeNull();
    const entry = decoded!.before[0]!;
    expect(entry.kind).toBe('raw');
    if (entry.kind !== 'raw') return;
    expect(entry.tile.data).toBeInstanceOf(Uint16Array);
    expect(entry.tile.data.buffer).not.toBe(oversizedSlab.buffer);
    expect(entry.tile.data.byteOffset).toBe(0);
    expect(Array.from(entry.tile.data)).toEqual(Array.from(halfWords));
  });

  it('handles unaligned encodingCode 0 payloads with one aligned slice instead of throwing RangeError', () => {
    const halfWords = new Uint16Array([0x1234, 0x5678, 0x9abc, 0xdef0]);
    const floatValues = new Float32Array([0.1, 0.2, 0.3, 1.0]);
    const blob = serializeRetainedTilePair(
      [makeRawEntry('rgba16f-half', halfWords, 1, 1)],
      [makeRawEntry('rgba16f-float32', floatValues, 1, 1)],
      null,
    );

    // Shift the entire blob to odd byteOffset = 1 (misaligned for both Uint16Array and Float32Array).
    const shifted1 = new Uint8Array(blob.byteLength + 1);
    shifted1.set(blob, 1);
    const oddView = shifted1.subarray(1);
    const decodedOdd = deserializeRetainedTilePair(oddView, null);
    expect(decodedOdd).not.toBeNull();
    const oddHalf = decodedOdd!.before[0]!;
    const oddFloat = decodedOdd!.after[0]!;
    expect(oddHalf.kind === 'raw' && oddFloat.kind === 'raw').toBe(true);
    if (oddHalf.kind !== 'raw' || oddFloat.kind !== 'raw') return;
    expect(oddHalf.tile.data.buffer).not.toBe(oddView.buffer);
    expect(oddFloat.tile.data.buffer).not.toBe(oddView.buffer);
    expect(Array.from(oddHalf.tile.data)).toEqual(Array.from(halfWords));
    expect(Array.from(oddFloat.tile.data)).toEqual(Array.from(floatValues));

    // Shift by 2: aligned for Uint16Array (zero-copy) but misaligned for Float32Array (one aligned slice).
    const shifted2 = new Uint8Array(blob.byteLength + 2);
    shifted2.set(blob, 2);
    const offset2View = shifted2.subarray(2);
    const decoded2 = deserializeRetainedTilePair(offset2View, null);
    expect(decoded2).not.toBeNull();
    const half2 = decoded2!.before[0]!;
    const float2 = decoded2!.after[0]!;
    if (half2.kind !== 'raw' || float2.kind !== 'raw') return;
    expect(half2.tile.data.buffer).toBe(offset2View.buffer);
    expect(float2.tile.data.buffer).not.toBe(offset2View.buffer);
    expect(Array.from(half2.tile.data)).toEqual(Array.from(halfWords));
    expect(Array.from(float2.tile.data)).toEqual(Array.from(floatValues));

    // Preceding odd-length r8 tile misaligns the following raw float32 tile inside a 0-offset blob.
    const oddR8 = makeRawEntry('r8', new Uint8Array([11, 22, 33]), 3, 1, 'selection-mask');
    const mixedBlob = serializeRetainedTilePair([oddR8], [makeRawEntry('rgba16f-float32', floatValues, 1, 1)], null);
    const decodedMixed = deserializeRetainedTilePair(mixedBlob, null);
    expect(decodedMixed).not.toBeNull();
    const mixedFloat = decodedMixed!.after[0]!;
    if (mixedFloat.kind !== 'raw') return;
    expect(mixedFloat.tile.data.buffer).not.toBe(mixedBlob.buffer);
    expect(Array.from(mixedFloat.tile.data)).toEqual(Array.from(floatValues));
  });

  it('keeps zlib compression for sparse rgba8/r8/r16f-half raw tiles and reports codec need for deflated masks', () => {
    const sparseRgba8 = new Uint8Array(64 * 64 * 4).fill(255);
    const blob = serializeRetainedTilePair(
      [makeRawEntry('rgba8', sparseRgba8, 64, 64)],
      [],
      realCodec,
    );
    expect(blob[12 + 3]).toBe(1);
    expect(blob.byteLength).toBeLessThan(sparseRgba8.byteLength / 4);
    expect(spillBlobNeedsCodec(blob)).toBe(true);

    const decoded = deserializeRetainedTilePair(blob, realCodec);
    expect(decoded).not.toBeNull();
    const entry = decoded!.before[0]!;
    if (entry.kind !== 'raw') return;
    expect(Array.from(entry.tile.data)).toEqual(Array.from(sparseRgba8));

    const deflatedMask: RetainedTileEntry = {
      kind: 'compressed-mask',
      role: 'resource-mask',
      storage: 'rgba8',
      x: 0,
      y: 0,
      width: 4,
      height: 4,
      glY: 0,
      encoding: 'mask8-deflate',
      payload: deflateSync(new Uint8Array(16).fill(255), { level: 1 }),
    };
    const rawMask: RetainedTileEntry = {
      kind: 'compressed-mask',
      role: 'resource-mask',
      storage: 'rgba8',
      x: 0,
      y: 0,
      width: 4,
      height: 4,
      glY: 0,
      encoding: 'mask8-raw',
      payload: new Uint8Array(16).fill(128),
    };
    expect(spillBlobNeedsCodec(serializeRetainedTilePair([deflatedMask], [], null))).toBe(true);
    expect(spillBlobNeedsCodec(serializeRetainedTilePair([rawMask], [], null))).toBe(false);
  });

  it('fails closed (returns null) on corrupt encoding codes, misaligned byte lengths, and bad zlib payloads', () => {
    const valid = serializeRetainedTilePair(
      [makeRawEntry('rgba16f-half', new Uint16Array([1, 2, 3, 4]), 1, 1)],
      [],
      null,
    );

    // Unknown encodingCode on kindCode 0.
    const badEncoding = valid.slice();
    badEncoding[12 + 3] = 9;
    expect(deserializeRetainedTilePair(badEncoding, realCodec)).toBeNull();

    // Corrupt zlib bytes with encodingCode = 1.
    const badZlib = valid.slice();
    badZlib[12 + 3] = 1;
    expect(deserializeRetainedTilePair(badZlib, realCodec)).toBeNull();

    // Odd payloadLength for rgba16f-half (must be multiple of 2).
    const oddLen = valid.slice(0, valid.byteLength - 1);
    new DataView(oddLen.buffer).setUint32(12 + 24, 7, true);
    expect(deserializeRetainedTilePair(oddLen, realCodec)).toBeNull();
  });
});

describe('flat half/float tiles keep compressing on spill', () => {
  it.each([
    ['rgba16f-half', () => new Uint16Array(256 * 256 * 4)],
    ['rgba16f-float32', () => new Float32Array(256 * 256 * 4)],
  ] as const)('spills a zero %s tile compactly and round-trips it', (storage, make) => {
    const data = make();
    const entry = makeRawEntry(storage, data, 256, 256);
    const blob = serializeRetainedTilePair([entry], [entry], realCodec);
    expect(blob.byteLength).toBeLessThan(8192);
    expect(spillBlobNeedsCodec(blob)).toBe(true);
    const decoded = deserializeRetainedTilePair(blob, realCodec)!;
    const tile = (decoded.before[0] as { tile: RawTextureTileSnapshot }).tile;
    expect(tile.data.byteLength).toBe(data.byteLength);
    expect(Array.from(tile.data as Uint16Array).every((v) => v === 0)).toBe(true);
  });
});

describe('flat coloured half/float tiles keep compressing on spill', () => {
  const half = (r: number, g: number, b: number, a: number) => {
    const d = new Uint16Array(256 * 256 * 4);
    for (let i = 0; i < d.length; i += 4) { d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a; }
    return d;
  };
  const float = (r: number, g: number, b: number, a: number) => {
    const d = new Float32Array(256 * 256 * 4);
    for (let i = 0; i < d.length; i += 4) { d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a; }
    return d;
  };
  const colours: ReadonlyArray<readonly [string, readonly [number, number, number, number], readonly [number, number, number, number]]> = [
    ['opaque black', [0, 0, 0, 0x3c00], [0, 0, 0, 1]],
    ['opaque grey', [0x3800, 0x3800, 0x3800, 0x3c00], [0.5, 0.5, 0.5, 1]],
    ['opaque white', [0x3c00, 0x3c00, 0x3c00, 0x3c00], [1, 1, 1, 1]],
    ['saturated red', [0x3c00, 0, 0, 0x3c00], [1, 0, 0, 1]],
    ['transparent', [0, 0, 0, 0], [0, 0, 0, 0]],
  ];
  it.each(colours)('spills flat %s compactly in both formats and round-trips', (_name, h, f) => {
    for (const [storage, data] of [
      ['rgba16f-half', half(...h)],
      ['rgba16f-float32', float(...f)],
    ] as const) {
      const entry = makeRawEntry(storage, data, 256, 256);
      const blob = serializeRetainedTilePair([entry], [entry], realCodec);
      expect(blob.byteLength).toBeLessThan(16384);
      expect(spillBlobNeedsCodec(blob)).toBe(true);
      const decoded = deserializeRetainedTilePair(blob, realCodec)!;
      const tile = (decoded.before[0] as { tile: RawTextureTileSnapshot }).tile;
      expect(Array.from(tile.data as Uint16Array)).toEqual(Array.from(data as Uint16Array));
    }
  });

  it('keeps a tile with one differing pixel raw', () => {
    const data = half(0, 0, 0, 0x3c00);
    data[4 * 100 + 1] = 5;
    const entry = makeRawEntry('rgba16f-half', data, 256, 256);
    expect(serializeRetainedTilePair([entry], [entry], realCodec).byteLength).toBeGreaterThan(data.byteLength);
  });
});
