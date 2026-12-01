import { encodeLinear } from './color';

export type ToneSamplingPass = 'legacy' | 'stratified' | 'full';

interface Quantile {
  readonly minimum: number;
  readonly max: number;
  readonly percentile?: number;
  readonly differs: (a: number, b: number) => boolean;
  readonly checkCoverage?: boolean;
}

interface QuantileSample {
  readonly count: number;
  at(rank: number): number;
  hasGap(from: number, to: number, differs: Quantile['differs']): boolean;
}

const COMPANION_BUDGET = 8_192;
const HISTOGRAM_BUDGET = 131_072;
const HISTOGRAM_BINS = 8_192;

export function toneLuminanceDiffers(a: number, b: number): boolean {
  // Compare at display-code precision so tiny sampling fluctuations cannot rewrite stable receipts.
  return Math.abs(encodeLinear(a) - encodeLinear(b)) > 3;
}

function hash(value: number): number {
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return (value ^ (value >>> 16)) >>> 0;
}

function visitStrata(width: number, height: number, budget: number, seed: number, visit: (i: number) => void): number {
  const columns = Math.min(width, budget, Math.max(1, Math.round(Math.sqrt(budget * width / height))));
  const rows = Math.min(height, Math.floor(budget / columns));
  for (let row = 0; row < rows; row++) {
    const top = Math.floor(row * height / rows);
    const bottom = Math.floor((row + 1) * height / rows);
    for (let col = 0; col < columns; col++) {
      const left = Math.floor(col * width / columns);
      const right = Math.floor((col + 1) * width / columns);
      // The offsets vary on both axes so translated rows, columns and diagonals cannot all share one stride phase.
      const cell = seed + (row * columns + col) * 2;
      const x = left + hash(cell) % (right - left);
      const y = top + hash(cell + 1) % (bottom - top);
      visit(y * width + x);
    }
  }
  return rows * columns;
}

function sortedSample(values: number[]): QuantileSample {
  values.sort((a, b) => a - b);
  return {
    count: values.length,
    at: rank => values[rank]!,
    hasGap(from, to, differs) {
      for (let rank = from + 1; rank <= to; rank++) {
        if (differs(values[rank - 1]!, values[rank]!)) return true;
      }
      return false;
    },
  };
}

class QuantileHistogram implements QuantileSample {
  count = 0;
  private readonly bins = new Uint32Array(HISTOGRAM_BINS + 1);
  private readonly low = new Float64Array(HISTOGRAM_BINS + 1);
  private readonly high = new Float64Array(HISTOGRAM_BINS + 1);

  constructor(private readonly max: number) {}

  add(value: number): void {
    const bin = Math.min(HISTOGRAM_BINS, Math.floor(value * HISTOGRAM_BINS / this.max));
    if (this.bins[bin] === 0) {
      this.low[bin] = this.high[bin] = value;
    } else {
      this.low[bin] = Math.min(this.low[bin]!, value);
      this.high[bin] = Math.max(this.high[bin]!, value);
    }
    this.bins[bin]++;
    this.count++;
  }

  at(rank: number): number {
    for (let bin = 0; bin < this.bins.length; bin++) {
      const count = this.bins[bin]!;
      if (rank < count) {
        // Keep single-value bins exact, including the two sides of a median between distinct materials.
        const low = this.low[bin]!;
        return count === 1 ? low : low + (this.high[bin]! - low) * rank / (count - 1);
      }
      rank -= count;
    }
    return 0;
  }

  hasGap(from: number, to: number, differs: Quantile['differs']): boolean {
    let nextRank = 0;
    let previousHigh = 0;
    for (let bin = 0; bin < this.bins.length && nextRank <= to; bin++) {
      const count = this.bins[bin]!;
      if (count === 0) continue;
      if (nextRank > from && differs(previousHigh, this.low[bin]!)) return true;
      nextRank += count;
      previousHigh = this.high[bin]!;
    }
    return false;
  }
}

function rankOf(count: number, percentile: number): number {
  return Math.max(0, Math.ceil(count * percentile) - 1);
}

function nearestRank(sample: QuantileSample, percentile: number): number {
  return sample.at(rankOf(sample.count, percentile));
}

function quantile(sample: QuantileSample, spec: Quantile, minimum: number): number | null {
  if (sample.count < minimum) return null;
  if (spec.percentile !== undefined) return nearestRank(sample, spec.percentile);
  return (sample.at(Math.floor((sample.count - 1) / 2)) + sample.at(Math.floor(sample.count / 2))) / 2;
}

function crossesGap(sample: QuantileSample, spec: Quantile, minimum: number): boolean {
  if (sample.count < minimum) return false;
  const percentile = spec.percentile ?? 0.5;
  // A matte can leave only a fraction of the companion observations eligible for this statistic.
  const rankUncertainty = 3 * Math.sqrt(percentile * (1 - percentile) / sample.count);
  const margin = Math.max(spec.percentile === undefined ? 0.02 : 0.004, rankUncertainty);
  return sample.hasGap(rankOf(sample.count, Math.max(0, percentile - margin)),
    rankOf(sample.count, Math.min(1, percentile + margin)), spec.differs);
}

/** A reader skips an ineligible pixel or fills all metric slots, using NaN for ineligible statistics. */
export function measureToneQuantiles(
  width: number,
  height: number,
  stride: number,
  specs: readonly Quantile[],
  read: (i: number, values: Float64Array) => boolean,
) {
  const pixels = width * height;
  const values = new Float64Array(specs.length);
  const readInto = (add: (metric: number, value: number) => void) => (i: number) => {
    if (!read(i, values)) return;
    for (let metric = 0; metric < values.length; metric++) {
      const value = values[metric]!;
      if (!Number.isNaN(value)) add(metric, value);
    }
  };
  const legacyValues = specs.map(() => [] as number[]);
  const visitLegacy = readInto((metric, value) => legacyValues[metric]!.push(value));
  for (let i = 0; i < pixels; i += stride) visitLegacy(i);
  const legacy = legacyValues.map(sortedSample);
  const legacyVisited = Math.ceil(pixels / stride);
  // Minimums describe eligible coverage on the legacy grid. Denser passes need proportionally more observations.
  const minimumFor = (spec: Quantile, visited: number) => visited === legacyVisited
    ? spec.minimum : Math.ceil(spec.minimum * visited / legacyVisited);
  const result = (samples: readonly QuantileSample[], visited: number, pass: ToneSamplingPass) => ({
    values: specs.map((spec, metric) => quantile(samples[metric]!, spec, minimumFor(spec, visited))),
    counts: samples.map(sample => sample.count),
    visited,
    pass,
  });
  const fast = result(legacy, legacyVisited, 'legacy');
  if (stride === 1) return fast;

  const coverageDiffers = (metric: number, coverage: number) => (
    specs[metric]!.checkCoverage && Math.abs(legacy[metric]!.count / fast.visited - coverage) > 0.08
  );
  const confirmed = (samples: readonly QuantileSample[], visited: number, pass: ToneSamplingPass) => {
    const alternate = result(samples, visited, pass);
    const changesEvidence = specs.some((spec, metric) => {
      const original = fast.values[metric] ?? null;
      const updated = alternate.values[metric] ?? null;
      return coverageDiffers(metric, samples[metric]!.count / visited)
        || (original == null || updated == null ? original !== updated : spec.differs(original, updated));
    });
    return changesEvidence ? alternate : fast;
  };

  const probeValues = specs.map(() => [] as number[]);
  const probed = visitStrata(width, height, COMPANION_BUDGET, 0x51a7, readInto((metric, value) => probeValues[metric]!.push(value)));
  const probeSupports = (spec: Quantile, count: number) => count >= Math.max(2, minimumFor(spec, probed));
  const disagrees = specs.some((spec, metric) => {
    const probe = sortedSample(probeValues[metric]!);
    const count = probe.count;
    const original = fast.values[metric];
    const newCoverage = count / probed;
    if (coverageDiffers(metric, newCoverage)) return true;
    if (count === 0) return original != null;
    if (original == null) return probeSupports(spec, count);
    return spec.differs(original, quantile(probe, spec, 1)!) || crossesGap(probe, spec, 1);
  });
  if (!disagrees) return fast;

  const histograms = specs.map(spec => new QuantileHistogram(spec.max));
  const visit = readInto((metric, value) => histograms[metric]!.add(value));
  const sampled = visitStrata(width, height, HISTOGRAM_BUDGET, 0x8d17, visit);
  const needsFull = specs.some((spec, metric) => {
    const histogram = histograms[metric]!;
    const minimum = minimumFor(spec, sampled);
    if (histogram.count >= minimum) return crossesGap(histogram, spec, minimum);
    // A shortfall needs a tie-break only when another pass found enough evidence for this metric.
    return fast.values[metric] != null || probeSupports(spec, probeValues[metric]!.length);
  });
  if (!needsFull) return confirmed(histograms, sampled, 'stratified');

  const full = specs.map(spec => new QuantileHistogram(spec.max));
  const visitFull = readInto((metric, value) => full[metric]!.add(value));
  for (let i = 0; i < pixels; i++) visitFull(i);
  return confirmed(full, pixels, 'full');
}
