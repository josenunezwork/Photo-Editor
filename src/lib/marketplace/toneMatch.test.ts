import { describe, expect, it } from 'vitest';
import { estimateStudioSweepField } from './plainBackgroundCutout';
import {
  applyToneChannelLutsInPlace,
  buildToneChannelLuts,
  measureProductToneSample,
  planSetToneMatch,
  toneAdjustmentToShaderControls,
} from './toneMatch';

function makeSyntheticScene(options: {
  readonly id: string;
  readonly width?: number;
  readonly height?: number;
  readonly bgRgb: readonly [number, number, number];
  readonly fgRgb: readonly [number, number, number];
  readonly highlightRgb?: readonly [number, number, number];
  readonly withMask?: boolean;
}) {
  const width = options.width ?? 160;
  const height = options.height ?? 160;
  const rgba = new Uint8Array(width * height * 4);
  const subjectAlpha = options.withMask === false ? null : new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, p = i * 4;
      const inBox = x >= 40 && x < 120 && y >= 32 && y < 128;
      if (inBox) {
        if (subjectAlpha) subjectAlpha[i] = 255;
        const isHighlight = options.highlightRgb !== undefined && x >= 72 && x < 88 && y >= 48 && y < 64;
        const src = isHighlight ? options.highlightRgb! : options.fgRgb;
        rgba[p] = src[0]; rgba[p + 1] = src[1]; rgba[p + 2] = src[2]; rgba[p + 3] = 255;
      } else {
        rgba[p] = options.bgRgb[0]; rgba[p + 1] = options.bgRgb[1]; rgba[p + 2] = options.bgRgb[2]; rgba[p + 3] = 255;
      }
    }
  }
  const sweep = subjectAlpha ? estimateStudioSweepField({ width, height, data: rgba }) : null;
  return { id: options.id, width, height, rgba, subjectAlpha, sweep };
}

describe('shared set tone matching', () => {
  it('matches exposure and neutral point across foreground subjects without clipping highlights', () => {
    const refA = makeSyntheticScene({ id: 'a', bgRgb: [232, 232, 232], fgRgb: [148, 148, 148], highlightRgb: [252, 253, 254] });
    const refB = makeSyntheticScene({ id: 'b', bgRgb: [234, 234, 234], fgRgb: [152, 152, 152], highlightRgb: [250, 251, 254] });
    const darkWarm = makeSyntheticScene({ id: 'dark-warm', bgRgb: [236, 228, 214], fgRgb: [122, 117, 108], highlightRgb: [252, 253, 254] });

    const samples = [refA, refB, darkWarm].map(measureProductToneSample);
    const plan = planSetToneMatch(samples);
    const adj = plan.adjustments.get('dark-warm')!;
    expect(adj.exposureEv).toBeGreaterThan(0.15);
    expect(adj.wbGains[2]).toBeGreaterThan(adj.wbGains[0]);

    const luts = buildToneChannelLuts(adj);
    const toned = darkWarm.rgba.slice();
    applyToneChannelLutsInPlace(toned, luts);
    const hiIdx = (54 * darkWarm.width + 80) * 4;
    expect(toned[hiIdx]).toBeLessThanOrEqual(254);
    expect(toned[hiIdx + 1]).toBeLessThanOrEqual(254);
    expect(toned[hiIdx + 2]).toBeLessThanOrEqual(254);
  });

  it('supports brightness-only whole-frame matching and maps adjustments to non-destructive shader controls', () => {
    const bright = measureProductToneSample(makeSyntheticScene({ id: 'bright', bgRgb: [160, 145, 130], fgRgb: [165, 150, 135], withMask: false }));
    const mid = measureProductToneSample(makeSyntheticScene({ id: 'mid', bgRgb: [155, 145, 135], fgRgb: [160, 150, 140], withMask: false }));
    const dim = measureProductToneSample(makeSyntheticScene({ id: 'dim', bgRgb: [110, 100, 90], fgRgb: [115, 105, 95], withMask: false }));

    const brightnessOnly = planSetToneMatch([bright, mid, dim], { matchWhiteBalance: false });
    const dimAdj = brightnessOnly.adjustments.get('dim')!;
    expect(dimAdj.exposureEv).toBeGreaterThan(0.2);
    expect(dimAdj.wbGains).toEqual([1, 1, 1]);

    const controls = toneAdjustmentToShaderControls({ exposureEv: 0.32, wbGains: [1.06, 1.0, 0.94] });
    expect(controls.exposureMilliEv).toBe(320);
    expect(controls.temperaturePermille).toBeGreaterThan(70);
    expect(Math.abs(controls.tintPermille)).toBeLessThan(20);
  });
});
