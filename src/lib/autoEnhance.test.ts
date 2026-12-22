import { describe, expect, it, afterEach } from 'vitest';
import { defaultLevelsMap } from '@/engine/ops/registry';
import type { LevelsChannelState, LevelsMap } from '@/model/AdjustmentNode';
import { emptyHistogramData, type HistogramData } from '@/model/Histogram';
import { autoColorMap, autoContrastMap, autoLevelsMap, autoWhiteBalanceGains } from './autoEnhance';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

function applyLevelsChannel(x: number, ch: LevelsChannelState): number {
  const scaled = (x - ch.lowInput) / Math.max(1e-6, ch.highInput - ch.lowInput);
  const clamped = ch.clampInput ? Math.min(1, Math.max(0, scaled)) : scaled;
  const gammaOut = clamped <= 0 ? 0 : Math.pow(clamped, 1 / ch.gamma);
  const mapped = ch.lowOutput + gammaOut * (ch.highOutput - ch.lowOutput);
  return ch.clampOutput ? Math.min(1, Math.max(0, mapped)) : mapped;
}

/** Previous stretch formula before degenerate single-value histograms returned identity. */
function legacyChannelStretch(bins: Uint32Array, total: number, clip: number, neutralizeMid: boolean): LevelsChannelState {
  const n = bins.length;
  const threshold = total * clip;
  let lowIdx = 0;
  let acc = 0;
  for (let i = 0; i < n; i += 1) {
    acc += bins[i] ?? 0;
    if (acc > threshold) { lowIdx = i; break; }
  }
  let highIdx = n - 1;
  acc = 0;
  for (let i = n - 1; i >= 0; i -= 1) {
    acc += bins[i] ?? 0;
    if (acc > threshold) { highIdx = i; break; }
  }
  const clipLow = lowIdx / (n - 1);
  const clipHigh = highIdx / (n - 1);
  const rawHigh = Math.max(clipLow + 0.01, clipHigh);
  const highInput = Math.min(1, rawHigh);
  const lowInput = rawHigh > 1 ? Math.max(0, highInput - 0.01) : clipLow;
  let gamma = 1;
  if (neutralizeMid && total > 0) {
    let sum = 0;
    for (let i = 0; i < n; i += 1) sum += (bins[i] ?? 0) * (i / (n - 1));
    const mean = sum / total;
    const norm = Math.min(0.95, Math.max(0.05, (mean - lowInput) / Math.max(1e-4, highInput - lowInput)));
    gamma = Math.min(4, Math.max(0.25, Math.log(0.5) / Math.log(norm)));
  }
  return { lowInput, highInput, gamma, lowOutput: 0, highOutput: 1, clampInput: true, clampOutput: true };
}

function legacyAutoMaps(h: HistogramData, clip = 0.004): { levels: LevelsMap; color: LevelsMap; contrast: LevelsMap } {
  const levels = defaultLevelsMap();
  levels.red = legacyChannelStretch(h.red, h.sampleCount, clip, false);
  levels.green = legacyChannelStretch(h.green, h.sampleCount, clip, false);
  levels.blue = legacyChannelStretch(h.blue, h.sampleCount, clip, false);
  const color = defaultLevelsMap();
  color.red = legacyChannelStretch(h.red, h.sampleCount, clip, true);
  color.green = legacyChannelStretch(h.green, h.sampleCount, clip, true);
  color.blue = legacyChannelStretch(h.blue, h.sampleCount, clip, true);
  const contrast = defaultLevelsMap();
  contrast.value = legacyChannelStretch(h.luminance, h.sampleCount, clip, false);
  return { levels, color, contrast };
}

function noiseHistogram(seed: number, pixels = 4096): HistogramData {
  const h = emptyHistogramData(256);
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state & 255;
  };
  for (let i = 0; i < pixels; i += 1) {
    const r = Math.min(255, Math.max(0, 30 + ((next() * 190) >> 8)));
    const g = Math.min(255, Math.max(0, 20 + ((next() * 210) >> 8)));
    const b = Math.min(255, Math.max(0, 40 + ((next() * 175) >> 8)));
    const lum = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    h.red[r] = (h.red[r] ?? 0) + 1;
    h.green[g] = (h.green[g] ?? 0) + 1;
    h.blue[b] = (h.blue[b] ?? 0) + 1;
    h.luminance[lum] = (h.luminance[lum] ?? 0) + 1;
  }
  h.sampleCount = pixels;
  return h;
}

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

/** Synthetic image: a grey ramp over [0.05, 0.95] with a per-channel power cast (exponent < 1 lifts a channel). */
function castImage(exponents: [number, number, number], pixels = 4096): { rgb: Float64Array; base: Float64Array } {
  const rgb = new Float64Array(pixels * 3);
  const base = new Float64Array(pixels);
  for (let i = 0; i < pixels; i += 1) {
    const t = 0.05 + (0.9 * i) / (pixels - 1);
    base[i] = t;
    for (let c = 0; c < 3; c += 1) rgb[i * 3 + c] = Math.round(Math.pow(t, exponents[c] ?? 1) * 255) / 255;
  }
  return { rgb, base };
}

function histogramOf(rgb: Float64Array): HistogramData {
  const h = emptyHistogramData(256);
  const pixels = rgb.length / 3;
  for (let i = 0; i < pixels; i += 1) {
    const [r, g, b] = [0, 1, 2].map((c) => Math.round((rgb[i * 3 + c] ?? 0) * 255)) as [number, number, number];
    const lum = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    h.red[r] = (h.red[r] ?? 0) + 1;
    h.green[g] = (h.green[g] ?? 0) + 1;
    h.blue[b] = (h.blue[b] ?? 0) + 1;
    h.luminance[lum] = (h.luminance[lum] ?? 0) + 1;
  }
  h.sampleCount = pixels;
  return h;
}

/** Mean of (max channel - min channel) over the midtone pixels (base grey in [0.3, 0.7]). */
function midtoneCast(rgb: Float64Array, base: Float64Array): number {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < base.length; i += 1) {
    const t = base[i] ?? 0;
    if (t < 0.3 || t > 0.7) continue;
    const r = rgb[i * 3] ?? 0;
    const g = rgb[i * 3 + 1] ?? 0;
    const b = rgb[i * 3 + 2] ?? 0;
    sum += Math.max(r, g, b) - Math.min(r, g, b);
    count += 1;
  }
  return sum / count;
}

function applyAutoColor(rgb: Float64Array): Float64Array {
  const map = autoColorMap(histogramOf(rgb));
  const channels = [map.red, map.green, map.blue];
  return rgb.map((v, i) => applyLevelsChannel(v, channels[i % 3] ?? map.red));
}

describe('autoColorMap neutralizes colour casts (GIMP levels gray-point gamma)', () => {
  it('maps a dark-skewed channel mean up to the midpoint and a bright-skewed one down', () => {
    const { rgb } = castImage([0.6, 1, 1.8]);
    const h = histogramOf(rgb);
    const map = autoColorMap(h, 0.001);
    expect(map.red.gamma).toBeLessThan(1);
    expect(map.blue.gamma).toBeGreaterThan(1);
    const mean = (bins: Uint32Array) => bins.reduce((acc, n, i) => acc + n * (i / 255), 0) / h.sampleCount;
    expect(applyLevelsChannel(mean(h.red), map.red)).toBeCloseTo(0.5, 2);
    expect(applyLevelsChannel(mean(h.blue), map.blue)).toBeCloseTo(0.5, 2);
  });

  it.each([
    ['warm (tungsten)', [0.6, 0.9, 1.8]],
    ['cool (shade)', [1.6, 1.05, 0.7]],
  ] as const)('shrinks the midtone channel spread on a %s cast', (_name, exponents) => {
    const { rgb, base } = castImage([...exponents]);
    const before = midtoneCast(rgb, base);
    const after = midtoneCast(applyAutoColor(rgb), base);
    expect(before).toBeGreaterThan(0.1);
    expect(after).toBeLessThan(before * 0.5);
  });

  it('keeps a neutral grey image neutral', () => {
    const { rgb, base } = castImage([1, 1, 1]);
    const out = applyAutoColor(rgb);
    expect(midtoneCast(out, base)).toBeLessThan(1e-9);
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

function rampHistogram(
  red: [number, number],
  green: [number, number],
  blue: [number, number],
  pixels = 2048,
): HistogramData {
  const h = emptyHistogramData(256);
  for (let i = 0; i < pixels; i += 1) {
    const t = pixels > 1 ? i / (pixels - 1) : 0;
    const r = Math.round(red[0] + t * (red[1] - red[0]));
    const g = Math.round(green[0] + t * (green[1] - green[0]));
    const b = Math.round(blue[0] + t * (blue[1] - blue[0]));
    const lum = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    h.red[r] = (h.red[r] ?? 0) + 1;
    h.green[g] = (h.green[g] ?? 0) + 1;
    h.blue[b] = (h.blue[b] ?? 0) + 1;
    h.luminance[lum] = (h.luminance[lum] ?? 0) + 1;
  }
  h.sampleCount = pixels;
  return h;
}

describe('flat histograms vs ordinary ramps and noise', () => {
  it.each([0, 128, 250, 255])('leaves a solid flat photo (every pixel %i) unchanged across Auto Levels, Color, and Contrast', (value) => {
    const h = emptyHistogramData(256);
    h.red[value] = 500;
    h.green[value] = 500;
    h.blue[value] = 500;
    h.luminance[value] = 500;
    h.sampleCount = 500;
    const x = value / 255;

    const levels = autoLevelsMap(h);
    const color = autoColorMap(h);
    const contrast = autoContrastMap(h);

    for (const ch of [levels.red, levels.green, levels.blue, color.red, color.green, color.blue, contrast.value]) {
      expect(ch).toEqual({ lowInput: 0, highInput: 1, gamma: 1, lowOutput: 0, highOutput: 1, clampInput: true, clampOutput: true });
      expect(applyLevelsChannel(x, ch)).toBeCloseTo(x, 6);
    }
  });

  it('produces identical results to the previous stretch math on ordinary ramps and noise', () => {
    const cases: HistogramData[] = [
      rampHistogram([0, 255], [0, 255], [0, 255]),
      rampHistogram([24, 210], [40, 230], [12, 190]),
      rampHistogram([0, 48], [10, 80], [5, 64]),
      rampHistogram([240, 255], [245, 255], [235, 254]),
      rampHistogram([253, 255], [253, 255], [253, 255]),
      noiseHistogram(42),
      noiseHistogram(1337),
    ];

    for (const h of cases) {
      const legacy = legacyAutoMaps(h);
      expect(autoLevelsMap(h)).toEqual(legacy.levels);
      // Auto Color keeps the legacy stretch; only its midtone gamma is the reciprocal (the old ratio was inverted).
      const color = autoColorMap(h);
      for (const channel of ['red', 'green', 'blue'] as const) {
        expect({ ...color[channel], gamma: 0 }).toEqual({ ...legacy.color[channel], gamma: 0 });
        expect(color[channel].gamma).toBeCloseTo(1 / legacy.color[channel].gamma, 12);
      }
      expect(autoContrastMap(h)).toEqual(legacy.contrast);
    }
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

describe('autoEnhance.adjustEdgeCases', () => {
  function solidHistogram(r: number, g: number, b: number, pixels = 100): HistogramData {
    const h = emptyHistogramData(256);
    const lum = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    h.red[r] = pixels;
    h.green[g] = pixels;
    h.blue[b] = pixels;
    h.luminance[lum] = pixels;
    h.sampleCount = pixels;
    h.max = pixels;
    return h;
  }

  function levelsChannelOutOfRange(map: LevelsMap, channel: 'value' | 'red' | 'green' | 'blue'): boolean {
    const ch = map[channel];
    return ch.lowInput < 0 || ch.lowInput > 1 || ch.highInput < 0 || ch.highInput > 1 || ch.lowInput >= ch.highInput;
  }

  afterEach(() => {
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().setDocument(null);
  });

  describe('autoEnhance extreme histograms and store workflows', () => {
    it('Defect: autoLevelsMap on a pure-white histogram produces highInput > 1 (1.01) instead of staying within [0, 1]', () => {
      // src/lib/autoEnhance.ts:50 computes `Math.max(lowInput + 0.01, clipHigh)` without clamping
      // `highInput` to <= 1 or pulling `lowInput` down, so all-255 white produces lowInput=1,
      // highInput=1.01 — outside the [0, 1] Levels range and mapping white (1.0) to black (0.0)
      // via `(1.0 - 1.0) / (1.01 - 1.0) = 0`.
      const white = solidHistogram(255, 255, 255, 500);
      const levels = autoLevelsMap(white);
      expect(levelsChannelOutOfRange(levels, 'red')).toBe(false);
      expect(levelsChannelOutOfRange(levels, 'green')).toBe(false);
      expect(levelsChannelOutOfRange(levels, 'blue')).toBe(false);
      for (const ch of [levels.red, levels.green, levels.blue]) {
        expect((1 - ch.lowInput) / (ch.highInput - ch.lowInput)).toBeCloseTo(1, 5);
      }
    });

    it('Defect: autoColorMap and autoContrastMap on near-white/pure-white histograms produce highInput > 1', () => {
      // Same unclamped `lowInput + 0.01` in src/lib/autoEnhance.ts:50 hits bin 254 (0.996 + 0.01 = 1.006)
      // and bin 255 (1.01) across autoColorMap and autoContrastMap.
      const nearWhite = solidHistogram(254, 255, 254, 400);
      const color = autoColorMap(nearWhite);
      const contrast = autoContrastMap(nearWhite);
      expect(color.red.highInput).toBeLessThanOrEqual(1);
      expect(color.green.highInput).toBeLessThanOrEqual(1);
      expect(contrast.value.highInput).toBeLessThanOrEqual(1);
      expect(levelsChannelOutOfRange(color, 'red')).toBe(false);
      expect(levelsChannelOutOfRange(color, 'green')).toBe(false);
      expect(levelsChannelOutOfRange(contrast, 'value')).toBe(false);
    });

    it('keeps solid-black, single-pixel, and extreme-clip histograms finite and within [0, 1]', () => {
      const black = solidHistogram(0, 0, 0, 1);
      for (const map of [autoLevelsMap(black, 0), autoColorMap(black, 0), autoContrastMap(black, 0.5)]) {
        for (const ch of [map.value, map.red, map.green, map.blue]) {
          expect(Number.isFinite(ch.lowInput)).toBe(true);
          expect(Number.isFinite(ch.highInput)).toBe(true);
          expect(Number.isFinite(ch.gamma)).toBe(true);
          expect(ch.lowInput).toBeGreaterThanOrEqual(0);
          expect(ch.highInput).toBeLessThanOrEqual(1);
          expect(ch.highInput).toBeGreaterThan(ch.lowInput);
        }
      }

      const wbBlack = autoWhiteBalanceGains(black);
      expect(wbBlack).toEqual({ rr: 1, gg: 1, bb: 1 });
    });

    it('applies a second Auto adjustment after a first and undoes each independently', () => {
      const store = useEditorStore.getState();
      store.newDocument(64, 64, 'white');
      store.clearHistory();
      const midHistogram = solidHistogram(140, 120, 90, 200);
      store.setResourceBridge({
        captureHistogram: () => midHistogram,
      } as unknown as LayerResourceBridge);

      store.applyAutoLevels();
      store.applyAutoWhiteBalance();

      const activeEffects = () => useEditorStore.getState().document!.layers[0]!.effects;
      expect(activeEffects().map(node => node.type)).toEqual(['levels', 'channel-mixer']);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(2);

      store.undo();
      expect(activeEffects().map(node => node.type)).toEqual(['levels']);

      store.undo();
      expect(activeEffects()).toHaveLength(0);
    });
  });
});
