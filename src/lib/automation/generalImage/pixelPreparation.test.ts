import { measureGeneralImagePartialApplication } from './partialApplicationDiagnostics';
import { describe, expect, it } from 'vitest';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { generalImageCandidateChangeRects } from './candidateChangeRects';
import { generalImageCriticCoverage } from './criticCoverageKernel';
import { encodeImagePacket } from './binaryTransport';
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
  it('pre-stages source uploads, decodes binary response packets with first-look previews, and runs coverage/scaled PNG off-thread', async () => {
    const w = 32, h = 24;
    const baseBytes = Uint8Array.from({ length: w * h * 4 }, (_, i) => i % 4 === 3 ? 255 : (i * 29 + 7) & 255);
    const editedBytes = baseBytes.slice();
    for (let y = 4; y < 14; y++) for (let x = 6; x < 18; x++) {
      const idx = (y * w + x) * 4;
      editedBytes[idx] = 245; editedBytes[idx + 1] = 80; editedBytes[idx + 2] = 40;
    }
    const staged = await preparePixels({ kind: 'encodeSource', width: w, height: h, rgba: baseBytes });
    expect(staged).not.toBeNull();
    expect(staged!.sha256).toBe(await digestGeneralImagePixelBytes(baseBytes));
    expect(staged!.preview.dataUrl.startsWith('data:image/png;base64,')).toBe(true);

    const candidatePixels = encodeGeneralImagePixels(w, h, editedBytes)!;
    const responsePacket = await encodeImagePacket({ kind: 'candidate', pixels: candidatePixels });
    const decodedPacket = await preparePixels({ kind: 'decodePacket', bytes: responsePacket.bytes });
    expect(decodedPacket.body).toEqual({ kind: 'candidate', pixels: candidatePixels });
    expect(decodedPacket.previews).toHaveLength(1);
    expect(decodedPacket.previews[0]!.dataUrl.startsWith('data:image/png;base64,')).toBe(true);

    const rects = await preparePixels({ kind: 'changeRects', source: staged!.pixels, candidate: candidatePixels, mask: null, k: 3 });
    expect(rects).toEqual(generalImageCandidateChangeRects(staged!.pixels, candidatePixels, null, 3));

    const coverage = await preparePixels({ kind: 'criticCoverage', source: staged!.pixels, candidate: candidatePixels, views: [], regions: [], maxPairs: 4 });
    expect(coverage).toEqual(generalImageCriticCoverage({ source: baseBytes, candidate: editedBytes, width: w, height: h, views: [], subject: null, maxPairs: 4 }));

    const scaled = await preparePixels({
      kind: 'scaled',
      base: null,
      width: 64,
      height: 48,
      source: baseBytes,
      candidate: candidatePixels,
      requestWidth: w,
      requestHeight: h,
      encodePng: true,
    });
    expect(scaled).not.toBeNull();
    expect(scaled!.pngBytes).toBeInstanceOf(Uint8Array);
    const decodedScaledPng = await decodeRgba8Png(scaled!.pngBytes!);
    expect(decodedScaledPng.width).toBe(64);
    expect(decodedScaledPng.height).toBe(48);
    expect(decodedScaledPng.data).toEqual(scaled!.previewRgba);
  });
});
