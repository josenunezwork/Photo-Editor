import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { frameSubjectOnBackground, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { studioSweepCutout } from './plainBackgroundCutout';
import {
  inspectEncodedContainerSrgb,
  measureSourceObjectEnvelope,
  qualifyEncodedProductImage,
} from './qualification';

function encodeAndRedecodeJpeg(rgba: Uint8Array, width: number, height: number, quality = 95) {
  const raw = jpeg.encode({ width, height, data: rgba }, quality);
  const bytes = new Uint8Array(raw.data.buffer, raw.data.byteOffset, raw.data.byteLength);
  const decoded = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
  return {
    bytes,
    decoded: { width: decoded.width, height: decoded.height, rgba: decoded.data },
  };
}

function createSyntheticClearBottleOnSweep() {
  const width = 260, height = 360;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const bg = Math.round(238 - 18 * (y / height) - 8 * Math.abs(x / width - 0.5));
      rgba[p] = bg; rgba[p + 1] = bg; rgba[p + 2] = bg + 1; rgba[p + 3] = 255;

      const inCap = x >= 112 && x < 148 && y >= 24 && y < 62;
      const inNeck = x >= 115 && x < 145 && y >= 62 && y < 105;
      const inBody = x >= 78 && x < 182 && y >= 105 && y < 328;
      const inLabel = x >= 88 && x < 172 && y >= 158 && y < 232;

      if (inCap) {
        rgba[p] = 190; rgba[p + 1] = 28; rgba[p + 2] = 34;
      } else if (inLabel) {
        rgba[p] = 200; rgba[p + 1] = 32; rgba[p + 2] = 38;
      } else if (inNeck) {
        const rim = x <= 118 || x >= 141;
        const v = rim ? bg - 26 : bg - 3;
        rgba[p] = v; rgba[p + 1] = v; rgba[p + 2] = v + 1;
      } else if (inBody) {
        const rim = x <= 82 || x >= 177 || y <= 109 || y >= 318;
        const v = rim ? bg - 28 : bg - 2;
        rgba[p] = v; rgba[p + 1] = v; rgba[p + 2] = v + 1;
      }
    }
  }
  return { width, height, data: rgba };
}

describe('post-encoding product qualification', () => {
  it('fails a shared JPEG block even when the authored ink and product quantize to identical bytes', () => {
    const width = 64, height = 64;
    const plain = new Uint8Array(width * height * 4).fill(255);
    const branded = plain.slice();
    branded.set([50, 50, 50, 255], 0);
    const unmarked = encodeAndRedecodeJpeg(plain, width, height);
    const marked = encodeAndRedecodeJpeg(branded, width, height);
    const ink = new Uint8Array(33 * 4);
    ink.set([50, 50, 50, 255], 0);
    ink.set([255, 255, 255, 1], 32 * 4);
    const canvasAlpha = new Float32Array(width * height);
    const reference = {
      region: { x: 0, y: 0, width: 24, height: 16 },
      unmarked: new Uint8Array(24 * 16 * 4),
      marked: new Uint8Array(24 * 16 * 4),
      nativeChangedPixels: 1,
      nativeInk: { placement: { x: 0, y: 0, width: 33, height: 1 }, raster: { width: 33, height: 1, data: ink } },
    };
    for (let y = 0; y < 16; y++) {
      const offset = y * width * 4;
      reference.unmarked.set(unmarked.decoded.rgba.subarray(offset, offset + 24 * 4), y * 24 * 4);
      reference.marked.set(marked.decoded.rgba.subarray(offset, offset + 24 * 4), y * 24 * 4);
    }
    const qualify = () => qualifyEncodedProductImage({
      encodedBytes: marked.bytes, expectedFormat: 'jpeg', decoded: marked.decoded, expectedSize: { width, height },
      backgroundRgb: [255, 255, 255], targetFill: 0.6, canvasAlpha, segmentationStatus: 'ok', sourceBorderContact: 0,
      markReference: reference,
    }).checks.find(check => check.check === 'mark-product');
    canvasAlpha[7 * width + 39] = 0.01;
    expect(qualify()).toMatchObject({ passed: false, value: 0, detail: 'logo ink shares an 8 × 8 JPEG block with the product' });
    canvasAlpha[7 * width + 39] = 0;
    canvasAlpha[7 * width + 40] = 0.01;
    expect(qualify()).toMatchObject({ passed: true, value: 0 });
    console.log('markInkOverlapsProduct JPEG reached=2 triggered=1 adversarialRejected=1 encodedBlockProductSpillPx=0');
  });

  it.each([
    { location: 'clean', changed: 0, background: true },
    { location: 'transparent hole', changed: 1_500, background: false },
    { location: 'native backdrop inside the hole', changed: 0, background: false },
    { location: 'padded perimeter', changed: 1, background: true },
    { location: 'same-colour product edge', changed: 1, background: true },
    { location: 'approved ink', changed: 1, background: true },
  ])('qualifies a reopened PNG with $location', ({ location, changed, background }) => {
    const width = 400, height = 400;
    const rgba = new Uint8Array(width * height * 4).fill(255);
    const alpha = new Float32Array(width * height);
    for (let y = 80; y < 320; y++) {
      for (let x = 100; x < 300; x++) {
        const i = y * width + x;
        alpha[i] = 1;
        rgba.set([60, 60, 60, 255], i * 4);
      }
    }
    const dirtyHole = (pixels: Uint8Array) => {
      for (let y = 6; y < 16; y++) {
        for (let x = 12; x < 162; x++) pixels.set([174, 174, 174, 255], (y * width + x) * 4);
      }
    };
    if (location === 'native backdrop inside the hole') dirtyHole(rgba);
    const marked = rgba.slice();
    let nativeChangedPixels = 0;
    for (let y = 2; y < 46; y++) {
      for (let x = 4; x < 176; x++) {
        if (x === 4 || x === 175 || y === 2 || y === 45) {
          marked.set(y === 2 ? [175, 175, 175, 255] : [60, 60, 60, 255], (y * width + x) * 4);
          nativeChangedPixels++;
        }
      }
    }
    const output = marked.slice();
    if (location === 'transparent hole') dirtyHole(output);
    if (location === 'padded perimeter') output[2 * 4] = 240;
    if (location === 'same-colour product edge') output[(80 * width + 100) * 4] = 61;
    if (location === 'approved ink') output[(2 * width + 4) * 4] = 255;
    const encodedBytes = encodeRgba8Png({ width, height, data: output });
    const reopened = PNG.sync.read(Buffer.from(encodedBytes));
    const result = qualifyEncodedProductImage({
      encodedBytes, expectedFormat: 'png',
      decoded: { width: reopened.width, height: reopened.height, rgba: reopened.data },
      expectedSize: { width, height }, backgroundRgb: [255, 255, 255], targetFill: 0.6,
      canvasAlpha: alpha, segmentationStatus: 'ok', sourceBorderContact: 0,
      markReference: { region: { x: 0, y: 0, width, height }, unmarked: rgba, marked, nativeChangedPixels },
    });
    expect(result.verdict).toBe(changed === 0 && background ? 'pass' : 'held');
    expect(result.checks.find(check => check.check === 'mark')).toMatchObject({
      passed: changed === 0, value: changed,
      detail: `native=${nativeChangedPixels},encoded=${nativeChangedPixels},checked=160000,mismatched=${changed}`,
    });
    expect(result.checks.find(check => check.check === 'background')?.passed).toBe(background);
  });

  it('passes a clean whole-bottle studio render after JPEG encoding and re-decoding', () => {
    const source = createSyntheticClearBottleOnSweep();
    const envelope = measureSourceObjectEnvelope(source);
    expect(envelope).not.toBeNull();

    const cutout = studioSweepCutout(source)!;
    expect(cutout).not.toBeNull();
    const framed = frameSubjectOnBackground({
      width: source.width,
      height: source.height,
      rgba: source.data,
      subjectAlpha: cutout.alpha,
      sweep: cutout.sweep,
      targetSize: { width: 400, height: 400 },
      targetFill: 0.85,
    });
    const { bytes, decoded } = encodeAndRedecodeJpeg(framed.rgba, framed.width, framed.height, 95);

    let cutoutCount = 0;
    for (let i = 0; i < cutout.alpha.length; i += 1) if (cutout.alpha[i]! >= 128) cutoutCount += 1;
    const srcBounds = wholeProductBounds(cutout.alpha, source)!;

    const result = qualifyEncodedProductImage({
      encodedBytes: bytes,
      expectedFormat: 'jpeg',
      decoded,
      expectedSize: { width: 400, height: 400 },
      backgroundRgb: [255, 255, 255],
      targetFill: 0.85,
      canvasAlpha: framed.alpha,
      shadowFootprint: framed.shadowFootprint,
      segmentationStatus: 'ok',
      sourceBorderContact: 0,
      sourceCutoutCoverage: cutoutCount / cutout.alpha.length,
      sourceCutoutNormBbox: {
        x: srcBounds.x / source.width,
        y: srcBounds.y / source.height,
        width: srcBounds.width / source.width,
        height: srcBounds.height / source.height,
      },
      sourceEnvelope: envelope,
    });

    expect(result.verdict).toBe('pass');
    expect(result.reasons).toEqual([]);
  });

  it('catches the synthetic label-only bottle failure even when 85% fill and pure white pass', () => {
    const source = createSyntheticClearBottleOnSweep();
    const envelope = measureSourceObjectEnvelope(source);
    expect(envelope).not.toBeNull();

    // Simulate a broken cutout that kept only the bottle's printed label and dropped the glass body.
    const labelOnlyAlpha = new Uint8Array(source.width * source.height);
    let labelPixels = 0;
    for (let y = 158; y < 232; y += 1) {
      for (let x = 88; x < 172; x += 1) {
        labelOnlyAlpha[y * source.width + x] = 255;
        labelPixels += 1;
      }
    }

    const framedLabel = frameSubjectOnBackground({
      width: source.width,
      height: source.height,
      rgba: source.data,
      subjectAlpha: labelOnlyAlpha,
      targetSize: { width: 400, height: 400 },
      targetFill: 0.85,
      shadow: 'none',
    });
    const { bytes, decoded } = encodeAndRedecodeJpeg(framedLabel.rgba, framedLabel.width, framedLabel.height, 95);
    const labelBounds = wholeProductBounds(labelOnlyAlpha, source)!;

    const result = qualifyEncodedProductImage({
      encodedBytes: bytes,
      expectedFormat: 'jpeg',
      decoded,
      expectedSize: { width: 400, height: 400 },
      backgroundRgb: [255, 255, 255],
      targetFill: 0.85,
      canvasAlpha: framedLabel.alpha,
      shadowFootprint: framedLabel.shadowFootprint,
      segmentationStatus: 'ok',
      sourceBorderContact: 0,
      sourceCutoutCoverage: labelPixels / labelOnlyAlpha.length,
      sourceCutoutNormBbox: {
        x: labelBounds.x / source.width,
        y: labelBounds.y / source.height,
        width: labelBounds.width / source.width,
        height: labelBounds.height / source.height,
      },
      sourceEnvelope: envelope,
    });

    // Background purity and 85% framing pass numerically, while coverage catches the missing bottle.
    expect(result.checks.find(c => c.check === 'background')?.passed).toBe(true);
    expect(result.checks.find(c => c.check === 'framing')?.passed).toBe(true);
    expect(result.checks.find(c => c.check === 'coverage')?.passed).toBe(false);
    expect(result.metrics.cutoutToSourceRatio!).toBeLessThan(0.3);
    expect(result.verdict).toBe('held');
    expect(result.reasons[0]).toContain('coverage(');
  });

  it('catches post-render bleaching when an encoded JPEG loses container walls relative to its cutout', () => {
    const source = createSyntheticClearBottleOnSweep();
    const cutout = studioSweepCutout(source)!;
    const framed = frameSubjectOnBackground({
      width: source.width,
      height: source.height,
      rgba: source.data,
      subjectAlpha: cutout.alpha,
      sweep: cutout.sweep,
      targetSize: { width: 400, height: 400 },
      targetFill: 0.85,
      shadow: 'none',
    });

    // Bleach everything except the red label in the output pixels before JPEG encoding.
    const bleached = framed.rgba.slice();
    for (let i = 0; i < framed.width * framed.height; i += 1) {
      const p = i * 4;
      const isRed = bleached[p]! - bleached[p + 1]! > 60;
      if (!isRed) {
        bleached[p] = 255; bleached[p + 1] = 255; bleached[p + 2] = 255;
      }
    }
    const { bytes, decoded } = encodeAndRedecodeJpeg(bleached, framed.width, framed.height, 95);

    const result = qualifyEncodedProductImage({
      encodedBytes: bytes,
      expectedFormat: 'jpeg',
      decoded,
      expectedSize: { width: 400, height: 400 },
      backgroundRgb: [255, 255, 255],
      targetFill: 0.85,
      canvasAlpha: framed.alpha,
      segmentationStatus: 'ok',
      sourceBorderContact: 0,
    });

    expect(result.checks.find(c => c.check === 'coverage')?.passed).toBe(false);
    expect(result.metrics.encodedToCutoutRatio).toBeLessThan(0.5);
    expect(result.verdict).toBe('held');
  });

  it('holds images with coloured edge halos, dirty borders, cropped source edges, or CMYK headers', () => {
    const source = createSyntheticClearBottleOnSweep();
    const cutout = studioSweepCutout(source)!;
    const framed = frameSubjectOnBackground({
      width: source.width,
      height: source.height,
      rgba: source.data,
      subjectAlpha: cutout.alpha,
      sweep: cutout.sweep,
      targetSize: { width: 320, height: 320 },
      targetFill: 0.85,
      shadow: 'none',
    });

    // Inject a cyan halo ring 3 px outside the matte and a grey border smudge.
    const dirty = framed.rgba.slice();
    for (let y = 2; y < 318; y += 1) {
      for (let x = 2; x < 318; x += 1) {
        const i = y * 320 + x;
        if (framed.alpha[i]! === 0 && x >= 3 && x < 317 && framed.alpha[i - 3]! > 0.5) {
          dirty[i * 4] = 205; dirty[i * 4 + 1] = 240; dirty[i * 4 + 2] = 248;
        }
      }
    }
    for (let x = 0; x < 320; x += 1) {
      for (let y = 0; y < 8; y += 1) {
        const p = (y * 320 + x) * 4;
        dirty[p] = 242; dirty[p + 1] = 242; dirty[p + 2] = 242;
      }
    }
    const { bytes, decoded } = encodeAndRedecodeJpeg(dirty, 320, 320, 95);
    const held = qualifyEncodedProductImage({
      encodedBytes: bytes,
      expectedFormat: 'jpeg',
      decoded,
      expectedSize: { width: 320, height: 320 },
      backgroundRgb: [255, 255, 255],
      targetFill: 0.85,
      canvasAlpha: framed.alpha,
      segmentationStatus: 'ok',
      sourceBorderContact: 0.14,
    });

    expect(held.verdict).toBe('held');
    expect(held.checks.find(c => c.check === 'background')?.passed).toBe(false);
    expect(held.checks.find(c => c.check === 'halo')?.passed).toBe(false);
    expect(held.checks.find(c => c.check === 'framing')?.passed).toBe(false);

    // 4-component SOF0 JPEG header must fail srgb container check.
    const fakeCmyk = new Uint8Array([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x14, 0x08, 0x00, 0x10, 0x00, 0x10, 0x04,
      0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00, 0x04, 0x11, 0x00, 0xff, 0xd9,
    ]);
    expect(inspectEncodedContainerSrgb(fakeCmyk, 'jpeg').ok).toBe(false);
  });

  it('separates marketplace-card and strict-native tiers and holds Class H and hardware violations', () => {
    const source = createSyntheticClearBottleOnSweep();
    const envelope = measureSourceObjectEnvelope(source);
    expect(envelope).not.toBeNull();
    const cutout = studioSweepCutout(source)!;
    const framed = frameSubjectOnBackground({
      width: source.width,
      height: source.height,
      rgba: source.data,
      subjectAlpha: cutout.alpha,
      sweep: cutout.sweep,
      targetSize: { width: 400, height: 400 },
      targetFill: 0.85,
    });
    const { bytes, decoded } = encodeAndRedecodeJpeg(framed.rgba, framed.width, framed.height, 95);
    let cutoutCount = 0;
    for (let i = 0; i < cutout.alpha.length; i += 1) if (cutout.alpha[i]! >= 128) cutoutCount += 1;
    const srcBounds = wholeProductBounds(cutout.alpha, source)!;
    const baseInput = {
      encodedBytes: bytes,
      expectedFormat: 'jpeg' as const,
      decoded,
      expectedSize: { width: 400, height: 400 },
      backgroundRgb: [255, 255, 255] as const,
      targetFill: 0.85,
      canvasAlpha: framed.alpha,
      shadowFootprint: framed.shadowFootprint,
      segmentationStatus: 'ok' as const,
      sourceBorderContact: 0,
      sourceCutoutCoverage: cutoutCount / cutout.alpha.length,
      sourceCutoutNormBbox: {
        x: srcBounds.x / source.width,
        y: srcBounds.y / source.height,
        width: srcBounds.width / source.width,
        height: srcBounds.height / source.height,
      },
      sourceEnvelope: envelope,
    };

    // 1. Clean native-scale Class P retouch passes both marketplace-card and strict-native.
    const bothPass = qualifyEncodedProductImage({
      ...baseInput,
      sourceSize: { width: 1000, height: 1000 },
      feasibility: { feasibilityClass: 'plausible-surface' },
      hardwareAudit: { admitted: true, inventedHardwareCount: 0, duplicatedHardwareCount: 0, erasedHardwareCount: 0, latticeMissingCount: 0 },
      patchMetrics: {
        seamStepP90: 1.4, seamStepP95: 2.2, oldOnlyDeltaE00P90: 1.6, oldOnlyDeltaE00P95: 2.0,
        footprintCorrelation: 0.05, grainRatioError: 0.08, residualGhostPixels: 0,
        subjectDeltaE00P95: 1.2, subjectCornerPxError: 0.6,
        outsideAuthorizedMaxDelta: 0, protectedMaxDelta: 0, alphaMaxDelta: 0,
      },
    });
    expect(bothPass.verdict).toBe('pass');
    expect(bothPass.tierVerdicts).toEqual({ marketplaceCard: 'pass', strictNative: 'pass' });
    expect(bothPass.feasibilityStatus).toBe('auto-ready');
    expect(bothPass.strictNativeReasons).toEqual([]);

    // 2. Marketplace-card acceptable retouch (mild seam/grain/enlargement) ships on card tier while holding strict-native.
    const cardOnly = qualifyEncodedProductImage({
      ...baseInput,
      sourceSize: { width: 250, height: 250 }, // 1.60x enlargement: <= 2.0x card, > 1.25x strictNative
      feasibility: { feasibilityClass: 'plausible-surface' },
      patchMetrics: {
        seamStepP90: 2.8, seamStepP95: 4.1, oldOnlyDeltaE00P90: 3.1, oldOnlyDeltaE00P95: 3.6,
        footprintCorrelation: 0.12, grainRatioError: 0.25, residualGhostPixels: 8,
        outsideAuthorizedMaxDelta: 0, protectedMaxDelta: 0, alphaMaxDelta: 0,
      },
    });
    expect(cardOnly.verdict).toBe('pass');
    expect(cardOnly.tierVerdicts).toEqual({ marketplaceCard: 'pass', strictNative: 'held' });
    expect(cardOnly.feasibilityStatus).toBe('auto-ready');
    expect(cardOnly.strictNativeReasons.join(' ')).toContain('enlargement');
    expect(cardOnly.strictNativeReasons.join(' ')).toContain('seamP90=2.80');
    expect(cardOnly.strictNativeReasons.join(' ')).toContain('grainErr=0.250');

    // 3. Hardware violations (0131 invented handle, 0473 duplicate 2P) hold both tiers even on clean studio outputs.
    const fakeHandle0131 = qualifyEncodedProductImage({
      ...baseInput,
      sourceSize: { width: 1000, height: 1000 },
      feasibility: { feasibilityClass: 'evidence-recoverable' },
      hardwareAudit: { admitted: false, inventedHardwareCount: 1, reason: '0131-invented-horizontal-handle' },
    });
    const duplicatePlate0473 = qualifyEncodedProductImage({
      ...baseInput,
      sourceSize: { width: 1000, height: 1000 },
      feasibility: { feasibilityClass: 'evidence-recoverable' },
      hardwareAudit: { admitted: false, duplicatedHardwareCount: 1, reason: '0473-duplicate-2P-plate' },
    });
    for (const hw of [fakeHandle0131, duplicatePlate0473]) {
      expect(hw.verdict).toBe('held');
      expect(hw.tierVerdicts).toEqual({ marketplaceCard: 'held', strictNative: 'held' });
      expect(hw.feasibilityStatus).toBe('review-touchup');
      expect(hw.checks.find(c => c.check === 'hardware')?.passed).toBe(false);
    }

    // 4. Write-scope leak and promo ghost cloud fail zero-tolerance invariants in both tiers.
    const writeLeak = qualifyEncodedProductImage({
      ...baseInput,
      patchMetrics: { outsideAuthorizedMaxDelta: 2, residualGhostPixels: 40, footprintCorrelation: 0.31 },
    });
    expect(writeLeak.verdict).toBe('held');
    expect(writeLeak.tierVerdicts).toEqual({ marketplaceCard: 'held', strictNative: 'held' });
    expect(writeLeak.feasibilityStatus).toBe('review-touchup');
    expect(writeLeak.checks.find(c => c.check === 'patch')?.passed).toBe(false);

    // 5. Class H clean-source fixtures (H06 tiny 320px upscale, badge-22 opaque sticker, SKU-017 mismatch).
    const h06Upscale = qualifyEncodedProductImage({
      ...baseInput,
      sourceSize: { width: 120, height: 120 }, // 3.33x enlargement with sourceLongest < 400 px
    });
    const badge22Opaque = qualifyEncodedProductImage({
      ...baseInput,
      sourceSize: { width: 1000, height: 1000 },
      feasibility: {
        feasibilityClass: 'needs-clean-source',
        reasonCode: 'opaque-occlusion-unique-keypad',
        occlusionBox: { x: 80, y: 120, width: 120, height: 96 },
      },
    });
    const sku017Mismatch = qualifyEncodedProductImage({
      ...baseInput,
      sourceSize: { width: 1000, height: 1000 },
      feasibility: { feasibilityClass: 'needs-clean-source', reasonCode: 'title-photo-mismatch' },
    });
    for (const classH of [h06Upscale, badge22Opaque, sku017Mismatch]) {
      expect(classH.verdict).toBe('held');
      expect(classH.tierVerdicts).toEqual({ marketplaceCard: 'held', strictNative: 'held' });
      expect(classH.feasibilityStatus).toBe('needs-clean-source');
    }

    const cases = [bothPass, cardOnly, fakeHandle0131, duplicatePlate0473, writeLeak, h06Upscale, badge22Opaque, sku017Mismatch];
    const marketplacePass = cases.filter(c => c.tierVerdicts.marketplaceCard === 'pass').length;
    const strictNativePass = cases.filter(c => c.tierVerdicts.strictNative === 'pass').length;
    const hardwareRejected = cases.filter(c => c.checks.some(chk => chk.check === 'hardware' && !chk.passed)).length;
    const classHRejected = cases.filter(c => c.feasibilityStatus === 'needs-clean-source' && c.verdict === 'held').length;
    expect({ reached: cases.length, marketplacePass, strictNativePass, hardwareRejected, classHRejected }).toEqual({
      reached: 8, marketplacePass: 2, strictNativePass: 1, hardwareRejected: 2, classHRejected: 3,
    });
    console.log(`twoTierQualification reached=${cases.length} marketplacePass=${marketplacePass} strictNativePass=${strictNativePass} hardwareRejected=${hardwareRejected} classHRejected=${classHRejected}`);
  });
});
