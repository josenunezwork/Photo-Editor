import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png, encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import {
  createGeneralImageOverlayPreview,
  createGeneralImagePreview,
  createGeneralImagePreviewCrop,
  encodeGeneralImagePixels,
  encodeGeneralImagePng,
  renderGeneralImagePreviewCropFromBytes,
  renderGeneralImagePreviewFromBytes,
} from './pixels';
import { GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT, GENERAL_IMAGE_PREVIEW_DATA_URL_LIMIT } from './types';

vi.mock('@/lib/export/pngWriter', async importOriginal => {
  const original = await importOriginal<typeof import('@/lib/export/pngWriter')>();
  return { ...original, encodeRgba8Png: vi.fn(original.encodeRgba8Png), encodeRgba8PngFastBytes: vi.fn(original.encodeRgba8PngFastBytes) };
});
beforeEach(() => vi.clearAllMocks());

/** Deterministic synthetic photo-like pixels: gradients, a hard-edged block, straight alpha with RGB under alpha 0. */
function synthetic(width: number, height: number, seed = 7): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  let state = seed;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    state = (state * 1103515245 + 12345) >>> 0;
    const o = (y * width + x) * 4;
    const block = x > width / 3 && x < width / 2 && y > height / 4 && y < height / 2;
    data[o] = block ? 240 : (x * 255 / width + (state & 7)) & 255;
    data[o + 1] = block ? 12 : (y * 255 / height) & 255;
    data[o + 2] = (x ^ y) & 255;
    data[o + 3] = x % 37 === 0 ? 0 : y % 11 === 0 ? 128 : 255;
  }
  return data;
}
function noise(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  let state = 99;
  for (let i = 0; i < data.length; i += 1) { state = (state * 1664525 + 1013904223) >>> 0; data[i] = state >>> 24; }
  return data;
}
const pngOf = (dataUrl: string) => new Uint8Array(Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64'));
const fastCalls = () => vi.mocked(encodeRgba8PngFastBytes).mock.calls.length;
const slowCalls = () => vi.mocked(encodeRgba8Png).mock.calls.length;

describe('model-bound previews use the fast PNG path', () => {
  it('renderGeneralImagePreviewFromBytes encodes fast and decodes to the same pixels as the level-6 encoder', async () => {
    const [w, h] = [900, 600];
    const rgba = synthetic(w, h);
    const preview = renderGeneralImagePreviewFromBytes(w, h, rgba, 'source', 'source');
    expect(fastCalls()).toBe(1);
    expect(slowCalls()).toBe(0);
    const scaled = vi.mocked(encodeRgba8PngFastBytes).mock.calls[0]![0];
    expect(pngOf(preview.dataUrl)).toEqual(encodeRgba8PngFastBytes(scaled));
    const before = await decodeRgba8Png(encodeRgba8Png(scaled));
    const after = await decodeRgba8Png(pngOf(preview.dataUrl));
    expect([after.width, after.height]).toEqual([preview.width, preview.height]);
    expect(after.data).toEqual(before.data);
  });

  it('createGeneralImagePreview (plain and critic overview), crops and overlay previews all encode fast', async () => {
    const [w, h] = [1400, 900];
    const rgba = synthetic(w, h, 3);
    const pixels = encodeGeneralImagePixels(w, h, rgba)!;
    const t0 = performance.now();
    const plain = await createGeneralImagePreview(pixels, 'source', 'source');
    const overview = await createGeneralImagePreview(pixels, 'source', 'source', true);
    const crop = await createGeneralImagePreviewCrop(pixels, 'source', 'source', { x: 100, y: 80, width: 200, height: 150 }, 2);
    const direct = renderGeneralImagePreviewCropFromBytes(w, h, rgba, 'source', 'source', { x: 0, y: 0, width: 64, height: 64 });
    const overlay = await createGeneralImageOverlayPreview(pixels, 'overlay');
    const ms = performance.now() - t0;
    expect(fastCalls()).toBe(5);
    expect(slowCalls()).toBe(0);
    console.info(`[fastpreview] 5 previews via encodeRgba8PngFastBytes, encodeRgba8Png calls 0, ${ms.toFixed(0)} ms`);
    for (const [index, preview] of [plain, overview, crop, direct, overlay].entries()) {
      const decoded = await decodeRgba8Png(pngOf(preview.dataUrl));
      const input = vi.mocked(encodeRgba8PngFastBytes).mock.calls[index]![0];
      expect([input.width, input.height]).toEqual([preview.width, preview.height]);
      expect(decoded.data).toEqual((await decodeRgba8Png(encodeRgba8Png(input))).data);
    }
    expect(overview.width).toBe(1024);
    expect(plain.width).toBe(512);
  });

  it('worst-case noise previews stay under the preview data URL limits', async () => {
    const small = renderGeneralImagePreviewFromBytes(512, 512, noise(512, 512), 'source', 'source');
    expect(small.dataUrl.length).toBeLessThanOrEqual(GENERAL_IMAGE_PREVIEW_DATA_URL_LIMIT);
    const crop = renderGeneralImagePreviewCropFromBytes(256, 256, noise(256, 256), 'source', 'source', { x: 0, y: 0, width: 256, height: 256 }, 2);
    expect(crop.dataUrl.length).toBeLessThanOrEqual(GENERAL_IMAGE_PREVIEW_DATA_URL_LIMIT);
    const big = renderGeneralImagePreviewFromBytes(1024, 1024, noise(1024, 1024), 'source', 'source', 1024);
    expect(big.dataUrl.length).toBeLessThanOrEqual(GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT);
  });
});

describe('kept and exported PNG bytes are unchanged', () => {
  it('encodeGeneralImagePng keeps the level-6 adaptive encoder byte for byte', async () => {
    const [w, h] = [320, 240];
    const rgba = synthetic(w, h, 11);
    const png = await encodeGeneralImagePng(w, h, rgba);
    expect(slowCalls()).toBe(1);
    expect(fastCalls()).toBe(0);
    const { encodeRgba8Png: real } = await vi.importActual<typeof import('@/lib/export/pngWriter')>('@/lib/export/pngWriter');
    expect(png).toEqual(real({ width: w, height: h, data: rgba }));
  });
});
