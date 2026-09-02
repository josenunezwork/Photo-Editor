// Rolling frame-time statistics and benchmark formatting. Kept as pure functions
// over a small ring buffer so the timing logic is unit-tested in Node while the
// Compositor only has to call performance.now() and push samples.

export interface PerfAccumulator {
  samples: Float64Array;
  capacity: number;
  /** Total samples ever pushed (used to know how much of the ring is valid). */
  count: number;
  /** Next write index into the ring buffer. */
  head: number;
  /** Whole-document recomposites executed (cache hits count as neither mode). */
  fullComposites: number;
  /** Tile-scoped region replays executed (ADR 0016 incremental compositing). */
  incrementalComposites: number;
}

export interface PerfStats {
  /** Number of samples in the current window. */
  samples: number;
  lastMs: number;
  avgMs: number;
  minMs: number;
  maxMs: number;
  /** Throughput implied by the average frame time (1000 / avgMs). */
  fps: number;
  /** Whole-document recomposites executed since the accumulator was created. */
  fullComposites: number;
  /** Tile-scoped region replays executed since the accumulator was created (ADR 0016). */
  incrementalComposites: number;
}

export interface BenchmarkResult {
  iterations: number;
  totalMs: number;
  avgMs: number;
  fps: number;
  width: number;
  height: number;
  layerCount: number;
}

export function createPerfAccumulator(capacity = 120): PerfAccumulator {
  const safeCapacity = Math.max(1, Math.floor(capacity));
  return {
    samples: new Float64Array(safeCapacity),
    capacity: safeCapacity,
    count: 0,
    head: 0,
    fullComposites: 0,
    incrementalComposites: 0,
  };
}

export function pushPerfSample(accumulator: PerfAccumulator, ms: number): void {
  if (!Number.isFinite(ms) || ms < 0) {
    return;
  }

  accumulator.samples[accumulator.head] = ms;
  accumulator.head = (accumulator.head + 1) % accumulator.capacity;
  accumulator.count += 1;
}

export type CompositeMode = 'full' | 'incremental';

/** Counts one executed composite by mode. Pure counter; the Compositor feeds it. */
export function recordCompositeMode(accumulator: PerfAccumulator, mode: CompositeMode): void {
  if (mode === 'incremental') {
    accumulator.incrementalComposites += 1;
  } else {
    accumulator.fullComposites += 1;
  }
}

export function summarizePerf(accumulator: PerfAccumulator): PerfStats {
  const window = Math.min(accumulator.count, accumulator.capacity);

  if (window === 0) {
    return {
      samples: 0,
      lastMs: 0,
      avgMs: 0,
      minMs: 0,
      maxMs: 0,
      fps: 0,
      fullComposites: accumulator.fullComposites,
      incrementalComposites: accumulator.incrementalComposites,
    };
  }

  let sum = 0;
  let min = Infinity;
  let max = 0;

  for (let i = 0; i < window; i += 1) {
    const value = accumulator.samples[i];
    sum += value;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }

  const avg = sum / window;
  const lastIndex = (accumulator.head - 1 + accumulator.capacity) % accumulator.capacity;

  return {
    samples: window,
    lastMs: accumulator.samples[lastIndex],
    avgMs: avg,
    minMs: min,
    maxMs: max,
    fps: avg > 0 ? 1000 / avg : 0,
    fullComposites: accumulator.fullComposites,
    incrementalComposites: accumulator.incrementalComposites,
  };
}

export function formatMs(ms: number): string {
  if (!Number.isFinite(ms)) {
    return '—';
  }

  return ms >= 100 ? Math.round(ms).toString() : ms.toFixed(1);
}

export function formatFps(fps: number): string {
  if (!Number.isFinite(fps) || fps <= 0) {
    return '—';
  }

  return Math.round(fps).toString();
}

export function formatBenchmark(result: BenchmarkResult): string {
  return (
    result.width.toString() +
    '×' +
    result.height.toString() +
    ' · ' +
    result.layerCount.toString() +
    (result.layerCount === 1 ? ' layer · ' : ' layers · ') +
    formatMs(result.avgMs) +
    ' ms/frame · ' +
    formatFps(result.fps) +
    ' fps'
  );
}

export function formatBenchmarkDetail(result: BenchmarkResult): string {
  return (
    result.iterations.toString() +
    (result.iterations === 1 ? ' frame · ' : ' frames · ') +
    formatMs(result.totalMs) +
    ' ms total'
  );
}

export function formatBenchmarkSummaryText(result: BenchmarkResult): string {
  return [
    'Performance benchmark',
    formatBenchmark(result),
    formatBenchmarkDetail(result),
  ].join('\n');
}
