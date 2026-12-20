import { afterEach, describe, expect, it } from 'vitest';

import { autoColorMap, autoContrastMap, autoLevelsMap, autoWhiteBalanceGains } from '@/lib/autoEnhance';
import { emptyHistogramData, type HistogramData } from '@/model/Histogram';
import type { LevelsMap } from '@/model/AdjustmentNode';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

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
