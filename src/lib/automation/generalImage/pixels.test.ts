import { describe, expect, it } from 'vitest';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, decodeGeneralImagePixels, encodeGeneralImagePixels, measureGeneralImageCandidate } from './pixels';

describe('general image pixels', () => {
  it('round trips every alpha value and rejects dimensions and noncanonical wire bytes', () => {
    const bytes = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i += 1) bytes.set([200, 100, 37, i], i * 4);
    const encoded = encodeGeneralImagePixels(256, 1, bytes)!;
    expect(decodeGeneralImagePixels(encoded)).toEqual(bytes);
    expect(encodeGeneralImagePixels(1, 1, bytes)).toBeNull();
    expect(decodeGeneralImagePixels({ width: 1, height: 1, rgbaBase64: '/wAAAB==' })).toBeNull();
    expect(decodeGeneralImagePixels({ width: 999999, height: 999999, rgbaBase64: '' })).toBeNull();
  });
  it('measures protected RGB including fully transparent source pixels', () => {
    const source = encodeGeneralImagePixels(2, 1, new Uint8Array([30, 40, 50, 0, 60, 70, 80, 255]))!;
    const candidate = encodeGeneralImagePixels(2, 1, new Uint8Array([31, 40, 50, 0, 90, 70, 80, 255]))!;
    const mask = encodeGeneralImagePixels(2, 1, new Uint8Array([255, 255, 255, 0, 0, 0, 0, 1]))!;
    expect(measureGeneralImageCandidate(source, candidate, mask)).toEqual({ changedPixels: 2, totalPixels: 2, meanAbsoluteDelta: 31 / 8, maxOutsideMaskDelta: 1, opaquePixels: 1 });
    expect(measureGeneralImageCandidate(source, candidate, null)?.maxOutsideMaskDelta).toBeNull();
  });
  it('creates a bounded PNG preview without touching publication bytes', async () => {
    const source = encodeGeneralImagePixels(1024, 2, new Uint8Array(8192).fill(37))!;
    const preview = await createGeneralImagePreview(source, 'source', 'source');
    expect(preview.width).toBe(512);
    expect(preview.height).toBe(1);
    expect(preview.dataUrl.startsWith('data:image/png;base64,iVBOR')).toBe(true);
    expect(source.width).toBe(1024);
  });
  it('creates an exact straight-alpha inspection crop with coordinate metadata', async () => {
    const source = encodeGeneralImagePixels(3, 2, Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]))!;
    const preview = await createGeneralImagePreviewCrop(source, 'source', 'source', { x: 1, y: 0, width: 2, height: 2 });
    expect(preview.crop).toEqual({ x: 1, y: 0, width: 2, height: 2, sourceWidth: 3, sourceHeight: 2 });
    expect(preview.width).toBe(2);
    await expect(createGeneralImagePreviewCrop(source, 'source', 'source', { x: 2, y: 0, width: 2, height: 1 })).rejects.toThrow('Invalid inspection crop');
  });
});
