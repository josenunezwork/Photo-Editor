import { afterEach, describe, expect, it, vi } from 'vitest';

import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';

const decodable = vi.hoisted(() => ({ file: null as File | null }));
vi.mock('./foreignImageFormat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./foreignImageFormat')>()),
  toBrowserDecodableImageFile: async () => decodable.file,
}));

import { openImageFile } from './open';

afterEach(() => vi.unstubAllGlobals());

describe('openImageFile with a converted original', () => {
  it('closes the decoded bitmap when the original file provenance read rejects', async () => {
    const closed = vi.fn();
    class FakeBitmap { width = 1; height = 1; close = closed; }
    vi.stubGlobal('ImageBitmap', FakeBitmap);
    const png = encodeRgba8Png({ width: 1, height: 1, data: new Uint8ClampedArray([1, 2, 3, 255]) });
    const converted = new File([uint8ArrayToArrayBuffer(png)], 'photo.png', { type: 'image/png' });
    decodable.file = converted;
    const picked = new File([new Uint8Array([1])], 'photo.heic', { type: 'image/heic' });
    vi.spyOn(picked, 'arrayBuffer').mockRejectedValue(new Error('original unreadable'));

    await expect(openImageFile(picked, {
      probe: { file: picked, width: 1, height: 1, source: { width: 1, height: 1 } },
      decodeSurface: async () => ({ bitmap: new FakeBitmap() as unknown as ImageBitmap }),
    })).rejects.toThrow('original unreadable');
    expect(closed).toHaveBeenCalledTimes(1);
  });
});
