import { describe, expect, it } from 'vitest';
import {
  largestDifference,
  measureResult,
  ProjectMethodResultMetrics,
  rankResults,
  RESULT_MEASURE_LONG_EDGE,
  scaleForMeasure,
  type ResultPixels,
} from './projectMethodResultDifference';

const EDGE = 640;
const toLinear = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const toSrgb = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));

interface Plant {
  readonly bg?: readonly [number, number, number];
  readonly left?: number;
  readonly top?: number;
  readonly width?: number;
  readonly height?: number;
  readonly shadow?: number;
  readonly jitter?: number;
}

/** A red product on a plain backdrop with a grey contact shadow under it, `EDGE` px square. */
function syntheticResult({ bg = [255, 255, 255], left = 0.3, top = 0.25, width = 0.4, height = 0.45, shadow = 0.25, jitter = 0 }: Plant = {}): ResultPixels {
  const rgba = new Uint8Array(EDGE * EDGE * 4);
  for (let i = 0; i < EDGE * EDGE; i++) rgba.set([bg[0], bg[1], bg[2], 255], i * 4);
  const x0 = Math.round(left * EDGE) + jitter;
  const y0 = Math.round(top * EDGE) + jitter;
  const x1 = x0 + Math.round(width * EDGE);
  const y1 = y0 + Math.round(height * EDGE);
  const shade = bg.map(c => toSrgb(toLinear(c) * (1 - shadow)));
  for (let y = y1; y < y1 + Math.round(0.03 * EDGE); y++) {
    for (let x = x0 + 8; x < x1 - 8; x++) rgba.set([shade[0]!, shade[1]!, shade[2]!, 255], (y * EDGE + x) * 4);
  }
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgba.set([200, 40, 40, 255], (y * EDGE + x) * 4);
  return { width: EDGE, height: EDGE, rgba };
}

const jitterOf = (i: number) => (i % 5) - 2;
const OUTLIERS = new Map<number, Plant>([
  [13, { bg: [238, 236, 230] }],
  [29, { left: 0.38 }],
  [44, { height: 0.51 }],
  [58, { shadow: 0.5 }],
]);

function syntheticSet(planted: boolean) {
  return Array.from({ length: 60 }, (_, i) => {
    const plant = planted ? OUTLIERS.get(i) ?? {} : {};
    return { key: i, metrics: measureResult(`r${i}`, syntheticResult({ ...plant, jitter: jitterOf(i) })) };
  });
}

describe('scaleForMeasure', () => {
  it('area-averages to the measure edge and passes small rasters through', () => {
    const big = scaleForMeasure({ width: 1280, height: 640, rgba: new Uint8Array(1280 * 640 * 4).fill(200) });
    expect([big.width, big.height]).toEqual([RESULT_MEASURE_LONG_EDGE, 256]);
    expect(big.data[0]).toBe(200);
    const small = { width: 100, height: 50, rgba: new Uint8Array(100 * 50 * 4) };
    expect(scaleForMeasure(small).data).toBe(small.rgba);
  });
});

describe('rankResults on a 60-result set', () => {
  const planted = syntheticSet(true);
  const ranking = rankResults(planted);

  it('ranks the four planted outliers first and names each planted metric', () => {
    expect(ranking.ranked).toBe(true);
    expect(ranking.comparable).toBe(60);
    expect(ranking.flagged).toBe(4);
    expect(new Set(ranking.order.slice(0, 4))).toEqual(new Set(OUTLIERS.keys()));
    expect(ranking.results.get(13)!.reason).toEqual({ kind: 'backdrop', direction: 'darker' });
    expect(ranking.results.get(29)!.reason).toEqual({ kind: 'horizontal-margin', direction: 'right' });
    expect(ranking.results.get(44)!.reason).toEqual({ kind: 'ground-line', direction: 'lower' });
    expect(ranking.results.get(58)!.reason).toEqual({ kind: 'shadow-strength', direction: 'heavier' });
    // The planted backdrop is about 6 ΔE00 off white.
    const backdrop = ranking.results.get(13)!.flags.find(flag => flag.metric === 'backdrop-de00')!;
    expect(backdrop.value).toBeGreaterThan(4);
    expect(backdrop.value).toBeLessThan(8);
    // Every other row keeps its order after the flagged ones.
    expect(ranking.order.slice(4)).toEqual(planted.map(row => row.key).filter(key => !OUTLIERS.has(key)));
    // Before: a person looks through tile 59 to reach all four; after: 4 tiles.
    const reach = (order: readonly number[]) => Math.max(...[...OUTLIERS.keys()].map(key => order.indexOf(key))) + 1;
    expect(reach(planted.map(row => row.key))).toBe(59);
    expect(reach(ranking.order)).toBe(4);
  });

  it('flags nothing on the same set with no planted outlier', () => {
    const clean = rankResults(syntheticSet(false));
    expect(clean.ranked).toBe(true);
    expect(clean.flagged).toBe(0);
    expect(clean.order).toEqual(Array.from({ length: 60 }, (_, i) => i));
  });
});

describe('rows that cannot be compared', () => {
  it('returns null for a transparent frame, a busy backdrop or no product, and never flags them', () => {
    const transparent = syntheticResult();
    for (let i = 3; i < transparent.rgba.length; i += 4) transparent.rgba[i] = 0;
    expect(measureResult('t', transparent)).toBeNull();
    const busy = syntheticResult();
    for (let i = 0; i < busy.rgba.length; i += 4) { const v = (i * 7919) % 255; busy.rgba.set([v, 255 - v, v, 255], i); }
    expect(measureResult('b', busy)).toBeNull();
    const empty = { width: 64, height: 64, rgba: new Uint8Array(64 * 64 * 4).fill(255) };
    expect(measureResult('e', empty)).toBeNull();

    const rows = [
      ...Array.from({ length: 5 }, (_, i) => ({ key: `ok${i}`, metrics: measureResult(`ok${i}`, syntheticResult({ jitter: jitterOf(i) })) })),
      { key: 'transparent', metrics: null },
      { key: 'pending', metrics: undefined },
    ];
    const ranking = rankResults(rows);
    expect(ranking).toMatchObject({ ranked: true, measured: 6, comparable: 5, unreadable: 1, flagged: 0 });
    expect(ranking.results.has('transparent')).toBe(false);
    expect(ranking.order).toEqual(rows.map(row => row.key));
  });

  it('does not rank fewer than three comparable rows', () => {
    const rows = [
      { key: 'a', metrics: measureResult('a', syntheticResult()) },
      { key: 'b', metrics: measureResult('b', syntheticResult({ bg: [200, 200, 200] })) },
      { key: 'c', metrics: null },
    ];
    expect(rankResults(rows)).toMatchObject({ ranked: false, order: ['a', 'b', 'c'], flagged: 0 });
  });
});

describe('largestDifference', () => {
  const flag = (metric: Parameters<typeof largestDifference>[0][number]['metric'], value: number, median: number, limit = 0.03) => ({ metric, value, median, limit });
  it('calls both sides wider a smaller product and names direction for each metric', () => {
    expect(largestDifference([flag('margin-left', 0.4, 0.3), flag('margin-right', 0.4, 0.3)])).toEqual({ kind: 'horizontal-margin', direction: 'smaller' });
    expect(largestDifference([flag('margin-top', 0.2, 0.3)])).toEqual({ kind: 'vertical-margin', direction: 'higher' });
    expect(largestDifference([flag('shadow-opacity', 0.1, 0.4, 0.1)])).toEqual({ kind: 'shadow-strength', direction: 'lighter' });
    expect(largestDifference([flag('shadow-softness', 0.2, 0.01, 0.05)])).toEqual({ kind: 'shadow-softness', direction: 'softer' });
    expect(largestDifference([flag('shadow-direction', 170, 0, 25)])).toEqual({ kind: 'shadow-direction' });
    expect(largestDifference([])).toBeNull();
  });
});

describe('ProjectMethodResultMetrics', () => {
  it('keys on the candidate digest, so a new candidate is measured again', () => {
    const metrics = new ProjectMethodResultMetrics();
    const row = { ordinal: 0, documentRefId: 'a', candidateDigest: 'd1' };
    expect(metrics.needs(row)).toBe(true);
    expect(metrics.fill(row, syntheticResult())).toBe(true);
    expect(metrics.get(row)?.subjectBox).toBeTruthy();
    expect(metrics.fill(row, syntheticResult())).toBe(false);
    expect(metrics.needs({ ...row, candidateDigest: 'd2' })).toBe(true);
    expect(metrics.needs({ ordinal: 1, documentRefId: 'b' })).toBe(false);
    metrics.fill({ ordinal: 2, documentRefId: 'c', candidateDigest: 'x' }, null);
    expect(metrics.get({ ordinal: 2, documentRefId: 'c', candidateDigest: 'x' })).toBeNull();
  });
});
