import { describe, expect, it } from 'vitest';

import {
  createPerfAccumulator,
  formatBenchmark,
  formatBenchmarkDetail,
  formatBenchmarkSummaryText,
  formatFps,
  formatMs,
  pushPerfSample,
  recordCompositeMode,
  summarizePerf,
} from './perfStats';

describe('perf accumulator', () => {
  it('summarizes an empty accumulator as zeros', () => {
    const stats = summarizePerf(createPerfAccumulator());
    expect(stats).toEqual({
      samples: 0,
      lastMs: 0,
      avgMs: 0,
      minMs: 0,
      maxMs: 0,
      fps: 0,
      fullComposites: 0,
      incrementalComposites: 0,
    });
  });

  it('accumulates composite-mode counters independently of frame samples', () => {
    const acc = createPerfAccumulator(4);
    recordCompositeMode(acc, 'full');
    recordCompositeMode(acc, 'incremental');
    recordCompositeMode(acc, 'incremental');

    const empty = summarizePerf(acc);
    expect(empty.samples).toBe(0);
    expect(empty.fullComposites).toBe(1);
    expect(empty.incrementalComposites).toBe(2);

    pushPerfSample(acc, 16);
    const withSamples = summarizePerf(acc);
    expect(withSamples.samples).toBe(1);
    expect(withSamples.fullComposites).toBe(1);
    expect(withSamples.incrementalComposites).toBe(2);
  });

  it('starts composite counters at zero on a fresh accumulator', () => {
    const acc = createPerfAccumulator(2);
    expect(acc.fullComposites).toBe(0);
    expect(acc.incrementalComposites).toBe(0);
  });

  it('computes average, min, max, last, and fps over the window', () => {
    const acc = createPerfAccumulator(8);
    [10, 20, 30].forEach((ms) => pushPerfSample(acc, ms));
    const stats = summarizePerf(acc);
    expect(stats.samples).toBe(3);
    expect(stats.avgMs).toBeCloseTo(20, 5);
    expect(stats.minMs).toBe(10);
    expect(stats.maxMs).toBe(30);
    expect(stats.lastMs).toBe(30);
    expect(stats.fps).toBeCloseTo(50, 5); // 1000 / 20ms
  });

  it('keeps only the most recent samples once capacity is exceeded', () => {
    const acc = createPerfAccumulator(3);
    [100, 100, 100, 10, 10, 10].forEach((ms) => pushPerfSample(acc, ms));
    const stats = summarizePerf(acc);
    expect(stats.samples).toBe(3);
    expect(stats.avgMs).toBeCloseTo(10, 5);
    expect(stats.maxMs).toBe(10);
  });

  it('ignores negative and non-finite samples', () => {
    const acc = createPerfAccumulator(4);
    pushPerfSample(acc, 16);
    pushPerfSample(acc, -5);
    pushPerfSample(acc, Number.NaN);
    pushPerfSample(acc, Number.POSITIVE_INFINITY);
    const stats = summarizePerf(acc);
    expect(stats.samples).toBe(1);
    expect(stats.avgMs).toBe(16);
  });
});

describe('perf formatting', () => {
  it('formats milliseconds with adaptive precision', () => {
    expect(formatMs(2.345)).toBe('2.3');
    expect(formatMs(150.7)).toBe('151');
    expect(formatMs(Number.NaN)).toBe('—');
  });

  it('formats fps and guards zero/negative', () => {
    expect(formatFps(59.6)).toBe('60');
    expect(formatFps(0)).toBe('—');
  });

  it('formats a benchmark result line', () => {
    expect(
      formatBenchmark({ iterations: 60, totalMs: 300, avgMs: 5, fps: 200, width: 1600, height: 1000, layerCount: 7 }),
    ).toBe('1600×1000 · 7 layers · 5.0 ms/frame · 200 fps');
    expect(
      formatBenchmark({ iterations: 60, totalMs: 300, avgMs: 5, fps: 200, width: 512, height: 512, layerCount: 1 }),
    ).toBe('512×512 · 1 layer · 5.0 ms/frame · 200 fps');
  });

  it('formats benchmark measurement detail', () => {
    expect(
      formatBenchmarkDetail({ iterations: 60, totalMs: 300, avgMs: 5, fps: 200, width: 1600, height: 1000, layerCount: 7 }),
    ).toBe('60 frames · 300 ms total');
    expect(
      formatBenchmarkDetail({ iterations: 1, totalMs: 5.4, avgMs: 5.4, fps: 185, width: 512, height: 512, layerCount: 1 }),
    ).toBe('1 frame · 5.4 ms total');
  });

  it('formats a copyable benchmark summary block', () => {
    expect(
      formatBenchmarkSummaryText({ iterations: 60, totalMs: 300, avgMs: 5, fps: 200, width: 1600, height: 1000, layerCount: 7 }),
    ).toBe([
      'Performance benchmark',
      '1600×1000 · 7 layers · 5.0 ms/frame · 200 fps',
      '60 frames · 300 ms total',
    ].join('\n'));
  });
});
