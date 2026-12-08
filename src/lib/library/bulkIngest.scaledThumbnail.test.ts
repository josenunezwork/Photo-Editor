import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readHandleMeta } from './bulkIngestRead';

/**
 * A linked JPEG's 256 px thumbnail comes from a reduced decode (the browser decoder asked for the
 * thumbnail size), not from decoding every pixel of the photo and resizing.
 */

const openImageFile = vi.hoisted(() => vi.fn());
const probe = vi.hoisted(() => vi.fn());
vi.mock('@/lib/image/open', () => ({ openImageFile }));
vi.mock('@/lib/image/fastHeaderProbe', () => ({ probeImageDimensionsFast: probe }));

interface DecoderInit { data: unknown; desiredWidth: number; desiredHeight: number }

let decoded: { init: DecoderInit; pixels: number }[];
let frameSize: { width: number; height: number };
let resized: { width: number; height: number; quality: string }[];
let frameOrientation: { rotation?: number; flip?: boolean };

function installBrowser(): void {
  decoded = [];
  resized = [];
  vi.stubGlobal('ImageDecoder', class {
    constructor(readonly init: DecoderInit) {}
    async decode() {
      decoded.push({ init: this.init, pixels: frameSize.width * frameSize.height });
      return { image: { displayWidth: frameSize.width, displayHeight: frameSize.height, ...frameOrientation, close: () => undefined } };
    }
    close() { return undefined; }
  });
  vi.stubGlobal('createImageBitmap', async (_source: unknown, options: { resizeWidth: number; resizeHeight: number; resizeQuality: string }) => {
    resized.push({ width: options.resizeWidth, height: options.resizeHeight, quality: options.resizeQuality });
    return { width: options.resizeWidth, height: options.resizeHeight, close: () => undefined };
  });
  vi.stubGlobal('document', {
    createElement: () => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: () => undefined,
          getImageData: () => ({ data: new Uint8ClampedArray(canvas.width * canvas.height * 4).fill(200) }),
        }),
      };
      return canvas;
    },
  });
}

const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const photo = (bytes = JPEG, name = 'photo.jpg') => new File([new Uint8Array(bytes)], name, { type: 'image/jpeg' });

beforeEach(() => {
  installBrowser();
  frameSize = { width: 724, height: 1086 };
  frameOrientation = { rotation: 180, flip: true };
  probe.mockResolvedValue({ width: 5792, height: 8688 });
  openImageFile.mockResolvedValue({
    bitmap: {}, pixels: { width: 170, height: 256, data: new Uint8Array(170 * 256 * 4) },
    width: 170, height: 256, originalWidth: 5792, originalHeight: 8688,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('linked JPEG thumbnails', () => {
  it('decode about 60x fewer pixels than the photo has, at the thumbnail fit', async () => {
    const meta = await readHandleMeta(photo(), 'raster');

    expect(openImageFile).not.toHaveBeenCalled();
    expect(decoded).toHaveLength(1);
    expect(decoded[0]!.init).toMatchObject({ desiredWidth: 170, desiredHeight: 256 });
    // The file is streamed to the decoder, not read whole into memory first.
    expect(decoded[0]!.init.data).toBeInstanceOf(ReadableStream);
    expect(decoded[0]!.pixels).toBeLessThan((5792 * 8688) / 50);
    expect(resized).toEqual([{ width: 170, height: 256, quality: 'high' }]);
    expect(meta).toMatchObject({ width: 5792, height: 8688, layerCount: 1 });
    expect(meta.thumbnailSource).toMatchObject({ width: 170, height: 256 });
  });

  it('fall back to the full decode when the browser has no image decoder', async () => {
    vi.stubGlobal('ImageDecoder', undefined);
    await readHandleMeta(photo(), 'raster');
    expect(openImageFile).toHaveBeenCalledOnce();
  });

  it('fall back for a file that is not a JPEG, whatever its name', async () => {
    await readHandleMeta(photo([0x89, 0x50, 0x4e, 0x47]), 'raster');
    expect(decoded).toHaveLength(0);
    expect(openImageFile).toHaveBeenCalledOnce();
  });

  it('fall back when the header size cannot be read or the photo is already small', async () => {
    probe.mockResolvedValueOnce(null);
    await readHandleMeta(photo(), 'raster');
    probe.mockResolvedValueOnce({ width: 200, height: 150 });
    await readHandleMeta(photo(), 'raster');
    expect(decoded).toHaveLength(0);
    expect(openImageFile).toHaveBeenCalledTimes(2);
  });

  it('fall back when the decoded frame is not the probed shape', async () => {
    frameSize = { width: 1086, height: 724 };
    await readHandleMeta(photo(), 'raster');
    expect(openImageFile).toHaveBeenCalledOnce();
  });

  it('fall back when the decoder fails', async () => {
    vi.stubGlobal('ImageDecoder', class { constructor() { throw new Error('unsupported'); } });
    await readHandleMeta(photo(), 'raster');
    expect(openImageFile).toHaveBeenCalledOnce();
  });

  it('fall back when the frame does not say how it is oriented', async () => {
    frameOrientation = {};
    await readHandleMeta(photo(), 'raster');
    expect(openImageFile).toHaveBeenCalledOnce();
  });
});
