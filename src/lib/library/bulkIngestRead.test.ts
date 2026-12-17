import { afterEach, describe, expect, it, vi } from 'vitest';

import { readHandleMeta, readSnapshot } from './bulkIngestRead';

/**
 * The layered-TIFF probe is an extra on the flat raster path: a file whose first bytes cannot be read
 * (jsdom's Blob has no `arrayBuffer`) still ingests as one flat layer, through both the linked
 * (handle) and the stored (snapshot) readers.
 */

const openImageFile = vi.hoisted(() => vi.fn());
vi.mock('@/lib/image/open', () => ({ openImageFile }));

const pixels = { width: 2, height: 1, data: new Uint8Array(8).fill(200) };

/** A File whose slices cannot be read as bytes, and that counts the signature reads that reach it. */
function unreadableFile(name: string) {
  const file = new File([new Uint8Array([0x49, 0x49, 0x2a, 0x00])], name, { type: 'image/tiff' });
  let signatureReads = 0;
  Object.defineProperty(file, 'slice', {
    value: (start?: number, end?: number) => {
      if (start === 0 && end === 4) signatureReads += 1;
      return { arrayBuffer: () => Promise.reject(new TypeError('arrayBuffer is not a function')) };
    },
  });
  return { file, signatureReads: () => signatureReads };
}

afterEach(() => openImageFile.mockReset());

describe('raster ingest when the TIFF signature cannot be read', () => {
  it('links the file as one flat layer', async () => {
    openImageFile.mockResolvedValue({ bitmap: {}, pixels, width: 2, height: 1, originalWidth: 40, originalHeight: 20 });
    const probe = unreadableFile('poster.tif');

    const meta = await readHandleMeta(probe.file, 'raster');

    expect(probe.signatureReads()).toBe(1);
    expect(meta).toMatchObject({ title: 'poster', width: 40, height: 20, layerCount: 1 });
    expect(meta.thumbnailSource).toBe(pixels);
  });

  it('stores the file as one flat layer', async () => {
    openImageFile.mockResolvedValue({ bitmap: {}, pixels, width: 2, height: 1, originalWidth: 2, originalHeight: 1 });
    const probe = unreadableFile('poster.tif');

    const snap = await readSnapshot(probe.file, 'raster');

    expect(probe.signatureReads()).toBe(1);
    expect(snap.document.layers).toHaveLength(1);
    expect(snap.composite).toBe(pixels);
  });

  it('still fails the row when the flat decode itself fails', async () => {
    openImageFile.mockRejectedValue(new Error('decode failed'));
    await expect(readHandleMeta(unreadableFile('broken.tif').file, 'raster')).rejects.toThrow('decode failed');
  });
});
