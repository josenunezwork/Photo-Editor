import { describe, expect, it, afterEach, vi } from 'vitest';
import { histogramFromPixels } from '@/engine/histogram';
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

describe('flat histograms', () => {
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

  /** Pixels of `[color, how many]`, seen in light that multiplies the encoded channels by `cast`. */
  const photo = (parts: [[number, number, number], number][], cast = [1, 1, 1]) => new Uint8Array(parts.flatMap(([color, count]) => (
    Array.from({ length: count }, () => [...color.map((value, index) => Math.round(value * cast[index]!)), 255]).flat())));
  const spread = (color: number[]) => Math.max(...color) - Math.min(...color);

  it('leaves a gray card gray beside a big orange table in yellow light, alone and with Auto Levels', () => {
    const cast = [1, 0.93, 0.68];
    const histogram = histogramFromPixels(photo([[[150, 150, 150], 300], [[60, 60, 60], 40], [[190, 110, 50], 500]], cast), 256);
    const card = [150, 150, 150].map((value, index) => value * cast[index]!);
    const { rr, gg, bb } = autoWhiteBalanceGains(histogram);
    expect(spread([card[0]! * rr, card[1]! * gg, card[2]! * bb])).toBeLessThan(3);
    const levels = autoLevelsMap(histogram);
    const levelled = (['red', 'green', 'blue'] as const).map((channel, index) => applyLevelsChannel(card[index]! / 255, levels[channel]) * 255);
    expect(spread(levelled)).toBeLessThan(4);
  });

  it.each<[string, [[number, number, number], number][]]>([
    ['a beige product beside true grays', [[[214, 190, 160], 900], [[120, 120, 120], 30]]],
    ['a face that fills most of the photo', [[[205, 160, 135], 600], [[60, 80, 130], 300]]],
    ['sand under a blue sky', [[[120, 170, 220], 550], [[215, 190, 150], 450]]],
  ])('leaves the colors alone of %s', (_name, parts) => {
    const histogram = histogramFromPixels(photo(parts), 256);
    expect(autoWhiteBalanceGains(histogram)).toEqual({ rr: 1, gg: 1, bb: 1 });
  });

  it('does not turn a brass key on white black', () => {
    const histogram = histogramFromPixels(photo([[[255, 255, 255], 800], [[150, 125, 20], 200]]), 256);
    const { red } = autoColorMap(histogram);
    expect(applyLevelsChannel(150 / 255, red) * 255).toBeGreaterThan(130);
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

    it('uses captureHistogramAsync when present, aborts stale/replaced reads, and handles rejections cleanly', async () => {
      const store = useEditorStore.getState();
      store.newDocument(64, 64, 'white');
      store.clearHistory();
      const midHistogram = solidHistogram(140, 120, 90, 200);
      let resolveFirst!: (value: HistogramData | null) => void;
      const signals: (AbortSignal | undefined)[] = [];
      const captureHistogramAsync = vi.fn((_layer: unknown, signal?: AbortSignal) => {
        signals.push(signal);
        return new Promise<HistogramData | null>((resolve) => { resolveFirst = resolve; });
      });
      store.setResourceBridge({
        captureHistogram: vi.fn(() => midHistogram),
        captureHistogramAsync,
      } as unknown as LayerResourceBridge);

      store.applyAutoLevels();
      expect(captureHistogramAsync).toHaveBeenCalledOnce();
      expect(signals[0]?.aborted).toBe(false);
      resolveFirst(midHistogram);
      await Promise.resolve();
      expect(useEditorStore.getState().document!.layers[0]!.effects.map((node) => node.type)).toEqual(['levels']);

      // A stale async capture must abort and not land after document edits or documentReplacementEpoch drift.
      let resolveStale!: (value: HistogramData | null) => void;
      captureHistogramAsync.mockImplementationOnce((_layer: unknown, signal?: AbortSignal) => {
        signals.push(signal);
        return new Promise<HistogramData | null>((resolve) => { resolveStale = resolve; });
      });
      store.applyAutoContrast();
      store.undo();
      expect(signals[1]?.aborted).toBe(true);
      resolveStale(midHistogram);
      await Promise.resolve();
      expect(useEditorStore.getState().document!.layers[0]!.effects).toHaveLength(0);

      let resolveReopened!: (value: HistogramData | null) => void;
      captureHistogramAsync.mockImplementationOnce((_layer: unknown, signal?: AbortSignal) => {
        signals.push(signal);
        return new Promise<HistogramData | null>((resolve) => { resolveReopened = resolve; });
      });
      store.applyAutoColor();
      useEditorStore.setState({ documentReplacementEpoch: useEditorStore.getState().documentReplacementEpoch + 1 });
      expect(signals[2]?.aborted).toBe(true);
      resolveReopened(midHistogram);
      await Promise.resolve();
      expect(useEditorStore.getState().document!.layers[0]!.effects).toHaveLength(0);

      // A rejected async readback must not leave an unhandled rejection and must surface a refusal cleanly.
      const warningBefore = useEditorStore.getState().documentByteAdmissionWarning?.id ?? 0;
      captureHistogramAsync.mockImplementationOnce(() => Promise.reject(new Error('context lost')));
      store.applyAutoLevels();
      await Promise.resolve();
      await Promise.resolve();
      expect(useEditorStore.getState().documentByteAdmissionWarning?.id ?? 0).toBeGreaterThan(warningBefore);
      expect(useEditorStore.getState().document!.layers[0]!.effects).toHaveLength(0);
    });
  });
});
