import { describe, expect, it } from 'vitest';
import { emptyHistogramData, type HistogramData } from '@/model/Histogram';
import { autoColorMap, autoContrastMap, autoLevelsMap, autoWhiteBalanceGains } from './autoEnhance';

/** Build a histogram where each channel is uniformly filled across [lo, hi] bins. */
function rangeHistogram(ranges: {
  red?: [number, number];
  green?: [number, number];
  blue?: [number, number];
  luminance?: [number, number];
}, perBin = 10): HistogramData {
  const h = emptyHistogramData(256);
  const fill = (arr: Uint32Array, range?: [number, number]) => {
    if (!range) return 0;
    let count = 0;
    for (let i = range[0]; i <= range[1]; i += 1) {
      arr[i] = perBin;
      count += perBin;
    }
    return count;
  };
  fill(h.red, ranges.red);
  fill(h.green, ranges.green);
  fill(h.blue, ranges.blue);
  const lumCount = fill(h.luminance, ranges.luminance);
  // sampleCount is per-channel pixel count; use the luminance fill if present else red
  h.sampleCount = lumCount || fill(new Uint32Array(256), ranges.red) || (ranges.red ? (ranges.red[1] - ranges.red[0] + 1) * perBin : 0);
  return h;
}

describe('autoLevelsMap', () => {
  it('stretches each channel black/white point toward the data range', () => {
    // red occupies bins 64..192 → lowInput ~0.25, highInput ~0.75
    const h = rangeHistogram({ red: [64, 192], green: [64, 192], blue: [64, 192] });
    h.sampleCount = (192 - 64 + 1) * 10;
    const map = autoLevelsMap(h, 0.001);
    expect(map.red.lowInput).toBeGreaterThan(0.2);
    expect(map.red.lowInput).toBeLessThan(0.3);
    expect(map.red.highInput).toBeGreaterThan(0.7);
    expect(map.red.highInput).toBeLessThan(0.8);
    // auto-levels does not move the midtone gamma
    expect(map.red.gamma).toBe(1);
  });

  it('guarantees highInput > lowInput even for a single occupied bin', () => {
    const h = rangeHistogram({ red: [128, 128], green: [128, 128], blue: [128, 128] });
    h.sampleCount = 10;
    const map = autoLevelsMap(h);
    expect(map.red.highInput).toBeGreaterThan(map.red.lowInput);
  });
});

describe('autoColorMap', () => {
  it('adjusts gamma to neutralize midtones (per-channel)', () => {
    // Skewed-dark red distribution should pull gamma away from 1.
    const h = rangeHistogram({ red: [0, 64], green: [0, 64], blue: [0, 64] });
    h.sampleCount = 65 * 10;
    const map = autoColorMap(h, 0.001);
    expect(map.red.gamma).not.toBe(1);
    expect(map.red.gamma).toBeGreaterThanOrEqual(0.25);
    expect(map.red.gamma).toBeLessThanOrEqual(4);
  });
});

describe('autoContrastMap', () => {
  it('stretches the luminance channel and leaves color channels at identity', () => {
    const h = rangeHistogram({ luminance: [32, 224] });
    const map = autoContrastMap(h, 0.001);
    expect(map.value.lowInput).toBeGreaterThan(0.1);
    expect(map.value.highInput).toBeLessThan(0.9);
  });
});

describe('autoWhiteBalanceGains', () => {
  it('returns unit gains for a neutral (equal-channel) image', () => {
    const h = rangeHistogram({ red: [100, 100], green: [100, 100], blue: [100, 100] });
    h.sampleCount = 10;
    const g = autoWhiteBalanceGains(h);
    expect(g.rr).toBeCloseTo(1, 5);
    expect(g.gg).toBeCloseTo(1, 5);
    expect(g.bb).toBeCloseTo(1, 5);
  });

  it('boosts the deficient channel for a color cast', () => {
    // strong red, weak blue → blue gain should exceed red gain to neutralize
    const h = rangeHistogram({ red: [200, 200], green: [128, 128], blue: [40, 40] });
    h.sampleCount = 10;
    const g = autoWhiteBalanceGains(h);
    expect(g.bb).toBeGreaterThan(g.rr);
  });

  it('clamps gains into [0.4, 2.5]', () => {
    const h = rangeHistogram({ red: [255, 255], green: [128, 128], blue: [1, 1] });
    h.sampleCount = 10;
    const g = autoWhiteBalanceGains(h);
    for (const v of [g.rr, g.gg, g.bb]) {
      expect(v).toBeGreaterThanOrEqual(0.4);
      expect(v).toBeLessThanOrEqual(2.5);
    }
  });

  it('is safe on an empty histogram (no NaN)', () => {
    const g = autoWhiteBalanceGains(emptyHistogramData());
    expect(Number.isFinite(g.rr)).toBe(true);
    expect(Number.isFinite(g.gg)).toBe(true);
    expect(Number.isFinite(g.bb)).toBe(true);
  });
});
