import { afterEach, describe, expect, it, vi } from 'vitest';

import { pixelsToLibraryThumbnail } from './thumbnailSizing';

/**
 * Counts the full-size pixel copies a stored-snapshot import makes before its thumbnail: the decoded
 * composite is read back once, and neither the read-back nor the thumbnail source copies it again.
 */

const openImageFile = vi.hoisted(() => vi.fn());
vi.mock('@/lib/image/open', () => ({ openImageFile }));

class FakeImageData {
  constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
}

function fakeDocument(readBack?: FakeImageData) {
  const drawn: FakeImageData[] = [];
  const document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage: () => undefined,
        putImageData: (image: FakeImageData) => drawn.push(image),
        getImageData: () => readBack,
      }),
      toDataURL: () => 'data:image/webp;base64,UklGRg==',
    }),
  };
  return { document, drawn };
}

afterEach(() => {
  vi.unstubAllGlobals();
  openImageFile.mockReset();
});

describe('snapshot import pixel copies', () => {
  it('draws the thumbnail source from the composite without copying it', () => {
    const { document, drawn } = fakeDocument();
    vi.stubGlobal('document', document);
    vi.stubGlobal('ImageData', FakeImageData);
    const data = new Uint8Array(64 * 32 * 4).fill(255);

    expect(pixelsToLibraryThumbnail({ width: 64, height: 32, data })).toBe('data:image/webp;base64,UklGRg==');

    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.data.buffer).toBe(data.buffer);
    expect(drawn[0]!.data.byteLength).toBe(data.byteLength);
  });

  it('views a sub-array composite at its own offset', () => {
    const { document, drawn } = fakeDocument();
    vi.stubGlobal('document', document);
    vi.stubGlobal('ImageData', FakeImageData);
    const backing = new Uint8Array(16 + 4 * 4 * 4).fill(255);
    const data = backing.subarray(16);

    pixelsToLibraryThumbnail({ width: 4, height: 4, data });

    expect(drawn[0]!.data.buffer).toBe(backing.buffer);
    expect(drawn[0]!.data.byteOffset).toBe(16);
    expect(Array.from(drawn[0]!.data)).toEqual(Array.from(data));
  });

  it('keeps the read-back composite instead of copying it', async () => {
    const readBack = new FakeImageData(new Uint8ClampedArray(8 * 6 * 4).map((_, index) => index % 251), 8, 6);
    const { document } = fakeDocument(readBack);
    vi.stubGlobal('document', document);
    openImageFile.mockResolvedValue({ bitmap: {}, width: 8, height: 6, originalWidth: 8, originalHeight: 6 });
    const { readSnapshot } = await import('./bulkIngestRead');

    const snap = await readSnapshot(new File([new Uint8Array(4)], 'photo.jpg', { type: 'image/jpeg' }), 'raster');

    expect(snap.composite?.data.buffer).toBe(readBack.data.buffer);
    expect(Array.from(snap.composite!.data)).toEqual(Array.from(readBack.data));
  });
});
