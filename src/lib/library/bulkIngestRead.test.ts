import { initializeCanvas, writePsdUint8Array } from 'ag-psd';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readHandleMeta, readSnapshot } from './bulkIngestRead';
import { classifyError, INGEST_SKIP_REASONS } from './bulkIngestSummary';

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

describe('oversized PSD, PSB, and ORA files are rejected before reading bytes into RAM', () => {
  const OVERSIZED_BYTES = 600 * 1024 * 1024;

  function mockOversizedFile(name: string) {
    const arrayBuffer = vi.fn(() => {
      throw new Error('arrayBuffer must not be called for an oversized file');
    });
    const file = { arrayBuffer, name, size: OVERSIZED_BYTES, type: '' } as unknown as File;
    return { arrayBuffer, file };
  }

  it.each([
    ['huge.psd', 'photoshop'],
    ['huge.psb', 'photoshop'],
    ['huge.ora', 'openraster'],
  ] as const)('rejects %s before arrayBuffer() on both handle and snapshot paths and classifies it honestly', async (name, kind) => {
    for (const reader of [readHandleMeta, readSnapshot] as const) {
      const { arrayBuffer, file } = mockOversizedFile(name);
      let thrown: unknown = null;
      try {
        await reader(file, kind);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).not.toBeNull();
      expect(arrayBuffer).not.toHaveBeenCalled();
      expect(classifyError(thrown)).toBe(INGEST_SKIP_REASONS.exceedsImportLimit);
    }
  });

  it('reads linked PSD dimensions, exact layer count, and composite thumbnail via the lightweight handle summary', async () => {
    initializeCanvas(
      () => { throw new Error('Unexpected canvas request in PSD summary test.'); },
      (width, height) => ({
        colorSpace: 'srgb',
        data: new Uint8ClampedArray(width * height * 4),
        height,
        width,
      } as ImageData),
    );
    const makePixels = (width: number, height: number, fill: number) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = fill;
        data[i + 1] = fill;
        data[i + 2] = fill;
        data[i + 3] = 255;
      }
      return { width, height, data };
    };
    const bytes = writePsdUint8Array({
      width: 6,
      height: 4,
      imageData: makePixels(6, 4, 180),
      children: [
        { name: 'Base', top: 0, left: 0, bottom: 4, right: 6, imageData: makePixels(6, 4, 40) },
        {
          name: 'Group',
          opened: true,
          children: [
            { name: 'Accent', top: 0, left: 0, bottom: 4, right: 6, imageData: makePixels(6, 4, 90) },
          ],
        },
      ],
    });
    const file = new File([bytes as Uint8Array<ArrayBuffer>], 'layered.psd', { type: 'image/vnd.adobe.photoshop' });

    const meta = await readHandleMeta(file, 'photoshop');

    expect(meta.title).toBe('layered');
    expect(meta.width).toBe(6);
    expect(meta.height).toBe(4);
    expect(meta.layerCount).toBe(3);
    expect(meta.thumbnailSource).toMatchObject({ width: 6, height: 4 });
    expect(meta.thumbnailSource?.data[0]).toBe(180);
  });
});
