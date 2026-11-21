import { compositeWholePhotoFullBuffer, downsampleWholePhotoRgba } from './wholePhotoScale';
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
    const staged = await preparePixels({ kind: 'collectionEncodePng', width: 2, height: 2, rgba });
    expect(await preparePixels({ kind: 'collectionDecodePng', bytes: staged })).toEqual(encoded);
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
  it('locates same-paint recolor residue without flagging neutral hardware or protected paint', async () => {
    const width = 48, height = 48;
    const paint = [202, 171, 128, 255], blue = [30, 60, 108, 255], hardware = [122, 120, 120, 255];
    const sourceBytes = new Uint8Array(width * height * 4);
    const done = sourceBytes.slice(), incomplete = sourceBytes.slice();
    const maskBytes = sourceBytes.slice().fill(255);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = (y * width + x) * 4;
        const silver = x >= 15 && x < 22 && y >= 17 && y < 31;
        const protectedPaint = x >= 29 && x < 34 && y >= 18 && y < 23;
        sourceBytes.set(silver ? hardware : paint, at);
        done.set(silver ? hardware : blue, at);
        incomplete.set(silver ? hardware : protectedPaint ? paint : blue, at);
        if (protectedPaint) maskBytes[at + 3] = 0;
      }
    }
    const source = encodeGeneralImagePixels(width, height, sourceBytes)!;
    const mask = encodeGeneralImagePixels(width, height, maskBytes)!;
    const measure = (bytes: Uint8Array, permission: typeof mask | null) => preparePixels({
      kind: 'measure', source, candidate: encodeGeneralImagePixels(width, height, bytes)!,
      mask: permission, baseline: source, comparisonMask: null, inspectRecolor: true,
    });
    expect((await measure(done, null)).recolorResidue).toBeNull();
    expect((await measure(incomplete, mask)).recolorResidue).toBeNull();
    expect((await measure(incomplete, null)).recolorResidue).toEqual({ x: 24, y: 8, width: 16, height: 16 });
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

it('renders a bounded native-detail lighting preview with the same pixels as Keep', async () => {
  const width = 32, height = 24;
  const original = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4, fine = (x + y) % 2 ? 20 : -20;
    original.set([100 + fine, 120 - fine, 140 + fine, 255], i);
  }
  const source = downsampleWholePhotoRgba(original, width, height, 8, 6);
  const after = source.slice();
  for (let i = 0; i < after.length; i += 4) after[i] = after[i]! + 20;
  const candidate = encodeGeneralImagePixels(8, 6, after)!;
  const rect = { x: 3, y: 4, width: 8, height: 6 };
  const local = new Uint8Array(rect.width * rect.height * 4);
  for (let y = 0; y < rect.height; y++) local.set(original.subarray(((rect.y + y) * width + rect.x) * 4, ((rect.y + y) * width + rect.x + rect.width) * 4), y * rect.width * 4);
  const png = await preparePixels({ kind: 'nativeScaled', original: local, source, candidate, documentWidth: width, documentHeight: height, rect });
  const preview = await decodeRgba8Png(png!);
  const kept = compositeWholePhotoFullBuffer(original, source, after, width, height, 8, 6)!;
  expect(kept.bounds).toEqual({ x: 0, y: 0, width, height });
  for (let y = 0; y < rect.height; y++) expect(preview.data.subarray(y * rect.width * 4, (y + 1) * rect.width * 4)).toEqual(kept.rgba.subarray(((rect.y + y) * width + rect.x) * 4, ((rect.y + y) * width + rect.x + rect.width) * 4));
});
