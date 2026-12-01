import { describe, expect, it } from 'vitest';
import { measureToneQuantiles } from './toneSampling';

const width = 1024, height = 512, stride = 8;
const pixels = width * height;
const sampledReads = pixels / stride + 8_192 + 131_072;
const differs = (a: number, b: number) => Math.abs(a - b) > 0.1;
const sparseMetric = { minimum: 48, max: 1, differs };

describe('tone measurement evidence density', () => {
  it.each([
    { rows: 8, expected: null },
    { rows: 96, expected: null },
    { rows: 200, expected: 0.5 },
  ])('only admits qualifying coverage from $rows rows without a full scan', ({ rows, expected }) => {
    let reads = 0;
    const result = measureToneQuantiles(width, height, stride, [
      { minimum: 1, max: 1, percentile: 0.99, differs }, sparseMetric,
    ], (i, values) => {
      reads++;
      const x = i % width, y = Math.floor(i / width);
      values[0] = i % 16 === 15 ? 1 : 0.25;
      values[1] = x >= 301 && x < 304 && y >= 190 && y < 190 + rows ? 0.5 : NaN;
      return true;
    });
    expect(result.pass).toBe('stratified');
    expect(result.values).toEqual([1, expected]);
    expect(reads).toBe(sampledReads);
  });

  it.each([
    { rows: 127, expected: null },
    { rows: 128, expected: 0.5 },
  ])('uses full-frame coverage at the minimum boundary ($rows rows)', ({ rows, expected }) => {
    let reads = 0;
    const result = measureToneQuantiles(width, height, stride, [
      { minimum: 32, max: 1, differs }, sparseMetric,
    ], (i, values) => {
      reads++;
      const x = i % width, y = Math.floor(i / width);
      values[0] = x % 2 === 0 ? 0.25 : 0.75;
      values[1] = x >= 301 && x < 304 && y >= 190 && y < 190 + rows ? 0.5 : NaN;
      return true;
    });
    expect(result.pass).toBe('full');
    expect(result.values).toEqual([0.5, expected]);
    expect(result.counts[1]).toBe(3 * rows);
    expect(reads).toBe(sampledReads + pixels);
  });
});
