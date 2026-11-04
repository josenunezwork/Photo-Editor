import { afterEach, describe, expect, it } from 'vitest';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { countGeneralImageChangedPixels, createGeneralImageOverlayPreview, createGeneralImagePreview, createGeneralImagePreviewCrop, decodeGeneralImageBytes, decodeGeneralImagePixels, deriveGeneralImageChangeOverlay, deriveGeneralImageOverlay, deriveGeneralImageProtectedOverlay, encodeGeneralImagePixels, formatGeneralImageVerifiedFactsFeedback, measureGeneralImageCandidate, measureGeneralImageVerifiedFacts } from './pixels';

describe('general image pixels', () => {
  it('round trips every alpha value and rejects dimensions and noncanonical wire bytes', () => {
    const bytes = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i += 1) bytes.set([200, 100, 37, i], i * 4);
    const encoded = encodeGeneralImagePixels(256, 1, bytes)!;
    expect(decodeGeneralImagePixels(encoded)).toEqual(bytes);
    expect(encodeGeneralImagePixels(1, 1, bytes)).toBeNull();
    expect(decodeGeneralImagePixels({ width: 1, height: 1, rgbaBase64: '/wAAAB==' })).toBeNull();
    expect(decodeGeneralImagePixels({ width: 999999, height: 999999, rgbaBase64: '' })).toBeNull();
    expect(decodeGeneralImageBytes('/w==', 1)).toEqual(new Uint8Array([255]));
    expect(decodeGeneralImageBytes('/x==', 1)).toBeNull();
    expect(decodeGeneralImageBytes('/w==', 2)).toBeNull();
    expect(decodeGeneralImageBytes('/w==', 4_194_305 * 4)).toBeNull();
  });
  describe.each([['native', false], ['fallback', true]] as const)('%s base64 decoding', (_, fallback) => {
    const native = Object.getOwnPropertyDescriptor(Uint8Array, 'fromBase64'); const toBase64 = Object.getOwnPropertyDescriptor(Uint8Array.prototype, 'toBase64');
    afterEach(() => { if (native) Object.defineProperty(Uint8Array, 'fromBase64', native); if (toBase64) Object.defineProperty(Uint8Array.prototype, 'toBase64', toBase64); });
    const force = () => { if (fallback) { Object.defineProperty(Uint8Array, 'fromBase64', { value: undefined, configurable: true }); Object.defineProperty(Uint8Array.prototype, 'toBase64', { value: undefined, configurable: true }); } };
    it('accepts only canonical, padded wire bytes of the exact length', () => {
      force();
      if (!fallback) expect(typeof (Uint8Array as unknown as { fromBase64?: unknown }).fromBase64).toBe('function');
      const bytes = Uint8Array.from({ length: 1000 }, (_value, index) => (index * 37) & 255);
      expect(decodeGeneralImageBytes(encodeGeneralImagePixels(250, 1, bytes)!.rgbaBase64, 1000)).toEqual(bytes);
      expect(decodeGeneralImageBytes('/w==', 1)).toEqual(new Uint8Array([255]));
      for (const [value, length] of [['/x==', 1], ['QR==', 1], ['/w9=', 2], ['/w8B', 2], ['/w=', 1], ['/w', 1], ['/w= ', 1], [' /w=', 1], ['AAA=', 3], ['/w==', 2], ['/w8B', 3 * 2 ** 21]] as const) expect(decodeGeneralImageBytes(value, length)).toBeNull();
      expect(decodeGeneralImageBytes('/w8=', 2)).toEqual(new Uint8Array([255, 15]));
    });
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
  it('derives only opaque changed pixels and refuses transparent replacements', () => {
    const source = encodeGeneralImagePixels(2, 1, Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 255]))!;
    const opaque = encodeGeneralImagePixels(2, 1, Uint8Array.from([9, 8, 7, 255, 4, 5, 6, 255]))!;
    const overlay = deriveGeneralImageOverlay(source, opaque);
    expect(overlay && decodeGeneralImagePixels(overlay)).toEqual(Uint8Array.from([9, 8, 7, 255, 0, 0, 0, 0]));
    expect(countGeneralImageChangedPixels(source, source)).toBe(0);
    expect(countGeneralImageChangedPixels(source, opaque)).toBe(1);
    expect(deriveGeneralImageOverlay(source, encodeGeneralImagePixels(2, 1, Uint8Array.from([9, 8, 7, 254, 4, 5, 6, 255]))!)).toBeNull();
    expect(deriveGeneralImageOverlay(source, encodeGeneralImagePixels(1, 1, Uint8Array.from([9, 8, 7, 255]))!)).toBeNull();
  });
  it('marks exact changes and protected mask pixels without changing the review inputs', () => {
    const source = encodeGeneralImagePixels(2, 1, Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 255]))!;
    const candidate = encodeGeneralImagePixels(2, 1, Uint8Array.from([9, 2, 3, 255, 4, 5, 6, 255]))!;
    const mask = encodeGeneralImagePixels(2, 1, Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 255]))!;
    expect(decodeGeneralImagePixels(deriveGeneralImageChangeOverlay(source, candidate, [10, 20, 30, 200])!)).toEqual(Uint8Array.from([10, 20, 30, 200, 0, 0, 0, 0]));
    expect(decodeGeneralImagePixels(deriveGeneralImageProtectedOverlay(mask, [40, 50, 60, 190])!)).toEqual(Uint8Array.from([40, 50, 60, 190, 0, 0, 0, 0]));
    expect(decodeGeneralImagePixels(source)).toEqual(Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 255]));
  });
  it('keeps a single marked pixel visible in a block-OR preview', async () => {
    const bytes = new Uint8Array(1024 * 4); bytes.set([250, 1, 2, 255], 1023 * 4);
    const overlay = encodeGeneralImagePixels(1024, 1, bytes)!;
    const preview = await createGeneralImageOverlayPreview(overlay, 'one-change');
    expect(preview.width).toBe(512);
    expect(preview.dataUrl.startsWith('data:image/png;base64,iVBOR')).toBe(true);
    const encoded = Uint8Array.from(atob(preview.dataUrl.slice(preview.dataUrl.indexOf(',') + 1)), character => character.charCodeAt(0));
    expect(Array.from((await decodeRgba8Png(encoded)).data.slice(-4))).toEqual([250, 1, 2, 255]);
  });
  it('computes deterministic verified facts for dimensions, source alpha, and permission mask bytes', () => {
    const source = encodeGeneralImagePixels(2, 1, new Uint8Array([30, 40, 50, 128, 60, 70, 80, 255]))!;
    const preserved = encodeGeneralImagePixels(2, 1, new Uint8Array([30, 40, 50, 128, 90, 70, 80, 255]))!;
    const alphaChanged = encodeGeneralImagePixels(2, 1, new Uint8Array([30, 40, 50, 128, 90, 70, 80, 250]))!;
    const mask = encodeGeneralImagePixels(2, 1, new Uint8Array([0, 0, 0, 0, 0, 0, 0, 255]))!;
    const facts = measureGeneralImageVerifiedFacts(source, preserved, mask)!;
    expect(facts).toEqual({
      dimensionsMatchSource: true,
      sourceWidth: 2,
      sourceHeight: 1,
      candidateWidth: 2,
      candidateHeight: 1,
      totalPixels: 2,
      changedPixels: 1,
      sourceAlphaPreserved: true,
      alphaMismatchPixels: 0,
      maxAlphaDelta: 0,
      permissionMaskPresent: true,
      outsidePermissionPreserved: true,
      outsidePermissionMismatchPixels: 0,
      maxOutsidePermissionDelta: 0,
    });
    expect(formatGeneralImageVerifiedFactsFeedback(facts)).toContain('sourceAlphaPreserved=true');
    expect(measureGeneralImageVerifiedFacts(source, alphaChanged, null)).toMatchObject({
      sourceAlphaPreserved: false,
      alphaMismatchPixels: 1,
      maxAlphaDelta: 5,
      permissionMaskPresent: false,
      outsidePermissionPreserved: null,
    });
    expect(facts).not.toHaveProperty('detailTilesMeasured');
  });
  it('adds fine-detail retention facts when changed textured tiles lose detail', () => {
    const width = 32, height = 16, before = new Uint8Array(width * height * 4), after = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const v = Math.round(128 + 40 * Math.sin(1.4 * x + 0.6 * y)), damped = x < 16 ? Math.round(128 + 0.3 * (v - 128)) : v;
      before.set([v, v, v, 255], (y * width + x) * 4); after.set([damped, damped, damped, 255], (y * width + x) * 4);
    }
    const facts = measureGeneralImageVerifiedFacts(encodeGeneralImagePixels(width, height, before)!, encodeGeneralImagePixels(width, height, after)!, null)!;
    expect(facts).toMatchObject({ detailTilesMeasured: 1, detailLossTiles: 1 });
    expect(facts.detailRetainedPercent).toBeLessThan(20);
    expect(formatGeneralImageVerifiedFactsFeedback(facts)).toMatch(/detailRetainedPercent=\d+ across 1 changed textured tiles \(1 below 60% of source fine detail\)\.$/);
  });
});
