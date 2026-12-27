import { afterEach, describe, expect, it, vi } from 'vitest';

import { handleOtherPhotoRequest, type CutThing, type OtherPhotoState } from './otherPhoto.worker';

function filledRgba(width: number, height: number, rgba: readonly [number, number, number, number]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let at = 0; at < data.length; at += 4) {
    data[at] = rgba[0];
    data[at + 1] = rgba[1];
    data[at + 2] = rgba[2];
    data[at + 3] = rgba[3];
  }
  return data;
}

describe('otherPhoto.worker', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('copies an ImageBitmap into RAM on open and closes it, so clearing the bitmap later cannot blank cut()', async () => {
    const width = 24, height = 24;
    let backing = filledRgba(width, height, [180, 90, 40, 255]);
    const close = vi.fn(() => { backing = new Uint8Array(width * height * 4); });

    class FakeImageBitmap {
      readonly width = width;
      readonly height = height;
      close = close;
    }

    class FakeOffscreenCanvas {
      width: number;
      height: number;
      private pixels: Uint8ClampedArray;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        this.pixels = new Uint8ClampedArray(w * h * 4);
      }
      getContext() {
        return {
          imageSmoothingQuality: 'high',
          clearRect: () => { this.pixels.fill(0); },
          putImageData: (image: { data: Uint8ClampedArray }) => { this.pixels.set(image.data); },
          drawImage: (_source: unknown, sx: number, sy: number, sw: number, sh: number) => {
            for (let row = 0; row < sh; row += 1) {
              const from = ((sy + row) * width + sx) * 4;
              this.pixels.set(backing.subarray(from, from + sw * 4), row * sw * 4);
            }
          },
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(this.pixels.slice(0, w * h * 4)),
          }),
        };
      }
    }

    vi.stubGlobal('ImageBitmap', FakeImageBitmap);
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);

    const state: OtherPhotoState = { photo: null };
    const bitmap = new FakeImageBitmap() as unknown as ImageBitmap;
    await handleOtherPhotoRequest({ id: 1, kind: 'open', photo: bitmap }, state);
    // The bitmap was read and closed immediately during open; its backing is now all zeros.
    expect(close).toHaveBeenCalledTimes(1);
    expect(backing.every((value) => value === 0)).toBe(true);

    const mark = new Float32Array(width * height);
    for (let y = 6; y < 18; y += 1) for (let x = 6; x < 18; x += 1) mark[y * width + x] = 1;
    const cut = await handleOtherPhotoRequest({ id: 2, kind: 'cut', mark, width, height }, state) as CutThing | null;
    expect(cut).not.toBeNull();
    let opaque = 0;
    for (let at = 0; at < cut!.mask.length; at += 1) {
      if (cut!.mask[at]! > 0.5 && cut!.data[at * 4 + 3]! === 255) opaque += 1;
    }
    expect(opaque).toBeGreaterThan(50);
  });

  it('returns null from cut() when the held pixels are all transparent', async () => {
    const width = 20, height = 20;
    const state: OtherPhotoState = { photo: null };
    await handleOtherPhotoRequest({ id: 1, kind: 'open', photo: { width, height, data: new Uint8Array(width * height * 4) } }, state);
    const mark = new Float32Array(width * height);
    for (let y = 5; y < 15; y += 1) for (let x = 5; x < 15; x += 1) mark[y * width + x] = 1;
    const cut = await handleOtherPhotoRequest({ id: 2, kind: 'cut', mark, width, height }, state);
    expect(cut).toBeNull();
  });
});
