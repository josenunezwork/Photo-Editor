import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  computeCompressedPayloadChecksum,
  computeRecoveryResourceHash,
  decodeRecoveryPixelResource,
  encodeRecoveryPixelResource,
} from './recoveryResourceCodec';
import { IndexedDbTileStore, type StoredRecoveryResourceRecord } from './tileStore';

function record(pixels: Uint8Array, width: number, height: number, legacyChecksum: boolean): StoredRecoveryResourceRecord {
  const encoded = encodeRecoveryPixelResource({ kind: 'rgba8', width, height, pixels });
  const bytes = encoded.compressed!;
  return {
    contentHash: encoded.contentHash, format: encoded.format, width, height,
    rawByteLength: encoded.rawByteLength, byteLength: encoded.byteLength, compression: encoded.compression,
    compressedChecksum: legacyChecksum ? computeCompressedPayloadChecksum(bytes) : encoded.compressedChecksum,
    data: new Blob([new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength)]),
    savedAt: 1,
  };
}

describe('tile store resource reads without a main-thread byte-wise checksum', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  });

  it('reads old rows (real FNV) and new rows (sentinel) and decodes both', async () => {
    const width = 512;
    const height = 512;
    const noisy = new Uint8Array(width * height * 4);
    let s = 7;
    for (let i = 0; i < noisy.length; i += 1) { s = (Math.imul(s, 1664525) + 1013904223) | 0; noisy[i] = s >>> 24; }
    const smooth = new Uint8Array(width * height * 4).fill(9);
    const store = new IndexedDbTileStore({ databaseName: 'recovery-checksum-tests' });
    const rows = [record(smooth, width, height, true), record(noisy, width, height, false)];
    const expectedPixels = [smooth, noisy];
    for (const row of rows) await store.putResource(row);

    for (let i = 0; i < rows.length; i += 1) {
      const loaded = await store.loadRecoveryResource(rows[i]!.contentHash);
      expect(loaded).not.toBe('missing');
      expect(loaded).not.toBeNull();
      const loadedRecord = loaded as Exclude<typeof loaded, 'missing' | null>;
      expect(decodeRecoveryPixelResource(loadedRecord)!.data).toEqual(expectedPixels[i]);
      expect(computeRecoveryResourceHash('rgba8', width, height, expectedPixels[i]!)).toBe(rows[i]!.contentHash);
    }
    // loadRecoveryResource must not run the byte-wise checksum itself: a row whose stored checksum disagrees
    // still loads (decode verifies contentHash over the raw bytes), and a damaged payload is refused at decode.
    const odd = { ...record(smooth, width, height, true), compressedChecksum: 123 };
    await store.putResource(odd);
    const oddLoaded = await store.loadRecoveryResource(odd.contentHash);
    expect(oddLoaded).not.toBeNull();
    expect(oddLoaded).not.toBe('missing');
    const damaged = (oddLoaded as { compressed: Uint8Array }).compressed.slice();
    damaged[damaged.length >> 1]! ^= 0xff;
    expect(decodeRecoveryPixelResource({ ...(oddLoaded as Exclude<typeof oddLoaded, 'missing' | null>), compressed: damaged })).toBeNull();
  });
});
