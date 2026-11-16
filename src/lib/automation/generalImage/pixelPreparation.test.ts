import { measureGeneralImagePartialApplication } from './partialApplicationDiagnostics';
import { describe, expect, it } from 'vitest';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { digestGeneralImagePixelBytes } from './pixelDigest';
import { preparePixels } from './pixelPreparation';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, decodeGeneralImagePixels, encodeGeneralImagePixels, measureGeneralImageCandidate, measureGeneralImageVerifiedFacts } from './pixels';

const rgba = new Uint8Array([200, 100, 37, 0, 1, 2, 3, 1, 50, 60, 70, 128, 80, 90, 100, 255]);
describe('off-thread pixel preparation math', () => {
  it('preserves every straight-alpha byte through encode, PNG and hashing', async () => {
    const encoded = await preparePixels({ kind: 'encode', width: 2, height: 2, rgba });
    expect(encoded).toEqual(encodeGeneralImagePixels(2, 2, rgba));
    const pixels = encodeGeneralImagePixels(2, 2, rgba)!;
    const png = await preparePixels({ kind: 'png', width: 2, height: 2, rgba });
    expect((await decodeRgba8Png(png as Uint8Array)).data).toEqual(rgba);
    expect(await preparePixels({ kind: 'digest', pixels })).toBe(await digestGeneralImagePixelBytes(rgba));
    expect(decodeGeneralImagePixels(pixels)).toEqual(rgba);
  });
  it('keeps preview/crop bytes and original-permission measurements identical', async () => {
    const source = encodeGeneralImagePixels(2, 2, rgba)!;
    const next = rgba.slice(); next[4] = 5;
    const candidate = encodeGeneralImagePixels(2, 2, next)!;
    const mask = encodeGeneralImagePixels(2, 2, new Uint8Array(16))!;
    const rect = { x: 1, y: 0, width: 1, height: 2 };
    expect(await preparePixels({ kind: 'partial', source, candidate, effectiveMask: mask, protectionMask: mask })).toEqual(measureGeneralImagePartialApplication({ source, candidate, effectiveMask: mask, protectionMask: mask }));
    expect(await preparePixels({ kind: 'preview', pixels: source, assetId: 'source', role: 'source' })).toEqual(await createGeneralImagePreview(source, 'source', 'source'));
    expect(await preparePixels({ kind: 'preview', pixels: source, assetId: 'source', role: 'source', rect })).toEqual(await createGeneralImagePreviewCrop(source, 'source', 'source', rect));
    expect(await preparePixels({ kind: 'measure', source, candidate, mask, baseline: source, comparisonMask: null })).toEqual({ measurement: measureGeneralImageCandidate(source, candidate, null), verifiedFacts: measureGeneralImageVerifiedFacts(source, candidate, mask) });
  });
});
