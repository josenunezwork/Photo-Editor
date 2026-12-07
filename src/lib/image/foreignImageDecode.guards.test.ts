/**
 * Release and refusal behaviour of the HEIC decoder, against a stand-in for libheif that records
 * what was freed. The real library is exercised in `foreignImageDecode.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeImage { id: number; primary: boolean; premultiplied?: boolean; width: number; height: number; stride?: number; pixels: number[] }

const state = vi.hoisted(() => ({
  instances: 0,
  images: [] as FakeImage[],
  decodeThrows: null as unknown,
  decodeResultCode: 0,
  heapBytes: 1024,
  log: [] as string[],
}));

vi.mock('libheif-js/libheif-wasm/libheif-bundle.mjs', () => ({
  default: () => {
    state.instances += 1;
    const interleaved = { name: 'interleaved' };
    class HeifDecoder {
      decoder: unknown = null;
      decode() {
        this.decoder = { context: true };
        return state.images.map(image => ({
          handle: { id: image.id } as { id: number } | null,
          get_width: () => image.width,
          get_height: () => image.height,
          is_primary: () => image.primary,
          is_premultiplied_alpha: () => image.premultiplied === true,
          free() { this.handle = null; state.log.push(`handle-free:${String(image.id)}`); },
        }));
      }
    }
    return {
      HeifDecoder,
      get HEAPU8() { return { byteLength: state.heapBytes }; },
      heif_colorspace: { heif_colorspace_RGB: 1 },
      heif_chroma: { heif_chroma_interleaved_RGBA: 2 },
      heif_channel: { heif_channel_interleaved: interleaved },
      heif_js_decode_image2(handle: { id: number }) {
        if (state.decodeThrows) throw state.decodeThrows;
        if (state.decodeResultCode) return { code: state.decodeResultCode, message: 'failed' };
        const image = state.images.find(each => each.id === handle.id)!;
        const stride = image.stride ?? image.width * 4;
        const data = new Uint8Array(stride * image.height).fill(99);
        for (let y = 0; y < image.height; y += 1) data.set(image.pixels.slice(y * image.width * 4, (y + 1) * image.width * 4), y * stride);
        return { image: { decoded: image.id }, channels: [{ id: interleaved, stride, width: image.width, height: image.height, data }] };
      },
      heif_image_release(image: { decoded: number }) { state.log.push(`image-release:${String(image.decoded)}`); },
      heif_context_free() { state.log.push('context-free'); },
    };
  },
}));

const { decodeHeic, ForeignImageDecodeError } = await import('./foreignImageDecode');

const pixel = (value: number, alpha = 255) => [value, value, value, alpha];
const BYTES = new Uint8Array(32);

describe('HEIC decoder guards', () => {
  beforeEach(() => {
    state.images = [{ id: 1, primary: true, width: 1, height: 1, pixels: pixel(10) }];
    state.decodeThrows = null;
    state.decodeResultCode = 0;
    state.heapBytes = 1024;
    state.log = [];
  });

  it('decodes the primary image, not the first one in the file', async () => {
    state.images = [
      { id: 1, primary: false, width: 1, height: 1, pixels: pixel(10) },
      { id: 2, primary: true, width: 2, height: 1, pixels: [...pixel(20), ...pixel(30)] },
    ];
    const image = await decodeHeic(BYTES);
    expect([image.width, image.height, [...image.data]]).toEqual([2, 1, [20, 20, 20, 255, 30, 30, 30, 255]]);
  });

  it('releases every handle, the decoded image and the context after a decode', async () => {
    state.images.push({ id: 2, primary: false, width: 1, height: 1, pixels: pixel(0) });
    await decodeHeic(BYTES);
    expect(state.log.sort()).toEqual(['context-free', 'handle-free:1', 'handle-free:2', 'image-release:1']);
  });

  it('refuses plainly, and still releases, when libheif reports a decode error', async () => {
    state.decodeResultCode = 7;
    await expect(decodeHeic(BYTES)).rejects.toBeInstanceOf(ForeignImageDecodeError);
    expect(state.log.sort()).toEqual(['context-free', 'handle-free:1']);
  });

  it('refuses instead of waiting forever when the decoder throws, then starts a fresh instance', async () => {
    state.decodeThrows = new Error('RuntimeError: memory access out of bounds');
    const outcome = await Promise.race([
      decodeHeic(BYTES).then(() => 'opened', (error: unknown) => error),
      new Promise(resolve => setTimeout(() => { resolve('never settled'); }, 500)),
    ]);
    expect(outcome).toBeInstanceOf(ForeignImageDecodeError);
    expect(state.log).toContain('context-free');
    state.decodeThrows = null;
    const before = state.instances;
    await decodeHeic(BYTES);
    expect(state.instances).toBe(before + 1);
  });

  it('refuses a file with no image and frees the context', async () => {
    state.images = [];
    await expect(decodeHeic(BYTES)).rejects.toThrow(/no image/);
    expect(state.log).toEqual(['context-free']);
  });

  it('copies rows out of a padded stride', async () => {
    state.images = [{ id: 1, primary: true, width: 1, height: 2, stride: 16, pixels: [...pixel(40), ...pixel(50)] }];
    expect([...(await decodeHeic(BYTES)).data]).toEqual([40, 40, 40, 255, 50, 50, 50, 255]);
  });

  it('returns straight alpha for a premultiplied image', async () => {
    state.images = [{ id: 1, primary: true, premultiplied: true, width: 2, height: 1, pixels: [100, 50, 0, 128, 0, 0, 0, 0] }];
    expect([...(await decodeHeic(BYTES)).data]).toEqual([199, 100, 0, 128, 0, 0, 0, 0]);
  });

  it('keeps a small instance for the next file and drops one whose heap a large photo has grown', async () => {
    await decodeHeic(BYTES);
    const kept = state.instances;
    await decodeHeic(BYTES);
    expect(state.instances).toBe(kept);
    state.heapBytes = 512 * 1024 * 1024;
    await decodeHeic(BYTES);
    expect(state.instances).toBe(kept);
    state.heapBytes = 1024;
    await decodeHeic(BYTES);
    expect(state.instances).toBe(kept + 1);
  });
});
