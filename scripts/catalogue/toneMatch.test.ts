import { describe, expect, it } from 'vitest';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import {
  applyToneChannelLutsInPlace,
  buildToneChannelLuts,
  measureProductToneSample,
  planSetToneMatch,
} from './toneMatch';

function makeSyntheticProductScene(options: {
  readonly id: string;
  readonly width?: number;
  readonly height?: number;
  readonly bgRgb: readonly [number, number, number];
  readonly productRgb: readonly [number, number, number];
  readonly highlightRgb?: readonly [number, number, number];
}) {
  const width = options.width ?? 200;
  const height = options.height ?? 200;
  const rgba = new Uint8Array(width * height * 4);
  const subjectAlpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, p = i * 4;
      const inBox = x >= 50 && x < 150 && y >= 40 && y < 160;
      if (inBox) {
        subjectAlpha[i] = 255;
        const isHighlight = options.highlightRgb !== undefined && x >= 90 && x < 110 && y >= 55 && y < 75;
        const src = isHighlight ? options.highlightRgb! : options.productRgb;
        rgba[p] = src[0]; rgba[p + 1] = src[1]; rgba[p + 2] = src[2]; rgba[p + 3] = 255;
      } else {
        rgba[p] = options.bgRgb[0]; rgba[p + 1] = options.bgRgb[1]; rgba[p + 2] = options.bgRgb[2]; rgba[p + 3] = 255;
      }
    }
  }
  const sweep = estimateStudioSweepField({ width, height, data: rgba });
  return { id: options.id, width, height, rgba, subjectAlpha, sweep };
}

describe('catalogue tone: match', () => {
  it('brings underexposed and warm-cast products toward the set median without clipping highlights', () => {
    const refA = makeSyntheticProductScene({
      id: 'ref-a', bgRgb: [232, 232, 232], productRgb: [148, 148, 148], highlightRgb: [252, 253, 254],
    });
    const refB = makeSyntheticProductScene({
      id: 'ref-b', bgRgb: [234, 234, 234], productRgb: [152, 152, 152], highlightRgb: [250, 251, 254],
    });
    const darkWarm = makeSyntheticProductScene({
      id: 'dark-warm', bgRgb: [236, 228, 214], productRgb: [122, 117, 108], highlightRgb: [252, 253, 254],
    });
    const clutteredReject = {
      ...makeSyntheticProductScene({ id: 'reject', bgRgb: [240, 240, 240], productRgb: [30, 30, 30] }),
      includeInSetMedian: false,
    };

    const samples = [refA, refB, darkWarm, clutteredReject].map(measureProductToneSample);
    const plan = planSetToneMatch(samples, { scope: 'whole-set' });
    expect(plan.referenceCount).toBe(3);

    const adj = plan.adjustments.get('dark-warm')!;
    expect(adj.exposureEv).toBeGreaterThan(0.15);
    expect(adj.wbGains[2]).toBeGreaterThan(adj.wbGains[0]);

    const luts = buildToneChannelLuts(adj);
    for (const lut of luts) {
      expect(lut[254]).toBeLessThanOrEqual(254);
      expect(lut[255]).toBe(255);
      for (let code = 1; code < 256; code += 1) {
        expect(lut[code]!).toBeGreaterThanOrEqual(lut[code - 1]!);
      }
    }

    const toned = darkWarm.rgba.slice();
    applyToneChannelLutsInPlace(toned, luts);
    const afterSample = measureProductToneSample({ ...darkWarm, rgba: toned });
    expect(Math.abs(afterSample.subjectLuminance! - plan.targetLuminance!)).toBeLessThan(
      Math.abs(samples[2]!.subjectLuminance! - plan.targetLuminance!),
    );

    // Unclipped highlight patch (`252..254`) must never clip to `255`.
    const hiIdx = (60 * darkWarm.width + 100) * 4;
    expect(toned[hiIdx]).toBeLessThanOrEqual(254);
    expect(toned[hiIdx + 1]).toBeLessThanOrEqual(254);
    expect(toned[hiIdx + 2]).toBeLessThanOrEqual(254);
  });

  it('bounds extreme outliers so black or white products retain their true material tone', () => {
    const mid1 = measureProductToneSample(makeSyntheticProductScene({
      id: 'mid-1', bgRgb: [235, 235, 235], productRgb: [150, 150, 150],
    }));
    const mid2 = measureProductToneSample(makeSyntheticProductScene({
      id: 'mid-2', bgRgb: [235, 235, 235], productRgb: [154, 154, 154],
    }));
    const jetBlack = measureProductToneSample(makeSyntheticProductScene({
      id: 'black', bgRgb: [235, 235, 235], productRgb: [38, 38, 38],
    }));

    const plan = planSetToneMatch([mid1, mid2, jetBlack], { scope: 'whole-set', maxExposureEv: 0.45, maxWbGainDelta: 0.1 });
    expect(plan.adjustments.get('black')!.exposureEv).toBe(0.45);
  });
});
