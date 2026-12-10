import { describe, expect, it } from 'vitest';
import { addExportPaceSample, exportPace, type ExportPaceSample } from './projectBatchExportPace';

/** Feeds one sample per photo, each photo taking `ms(index)` milliseconds. */
function feed(count: number, ms: (index: number) => number, start: ExportPaceSample[] = [{ at: 0, processed: 0 }]): ExportPaceSample[] {
  let samples = start;
  let at = samples.at(-1)!.at;
  let processed = samples.at(-1)!.processed;
  for (let index = 0; index < count; index++) {
    at += ms(index);
    processed += 1;
    samples = addExportPaceSample(samples, at, processed);
  }
  return samples;
}

describe('exportPace', () => {
  it('is null before three photos and five seconds have passed', () => {
    expect(exportPace([{ at: 0, processed: 0 }], 300)).toBeNull();
    expect(exportPace(feed(2, () => 10_000), 300)).toBeNull();
    expect(exportPace(feed(10, () => 100), 300)).toBeNull();
    expect(exportPace(feed(3, () => 2_000), 300)).not.toBeNull();
  });

  it('gives the right rate and minutes left at a steady pace', () => {
    // 40 a minute is one every 1.5 s; 288 left at that rate is 432 s, about 7 min.
    const pace = exportPace(feed(12, () => 1_500), 300)!;
    expect(Math.round(pace.perMinute)).toBe(40);
    expect(pace.secondsLeft).toBeCloseTo(432, 5);
  });

  it('moves less than 2x after one slow photo in a steady run', () => {
    const steady = feed(30, () => 1_000);
    const before = exportPace(steady, 300)!;
    const after = exportPace(feed(1, () => 10_000, steady), 300)!;
    expect(after.secondsLeft / before.secondsLeft).toBeLessThan(2);
    expect(after.secondsLeft).toBeGreaterThan(before.secondsLeft);
  });

  it('keeps the start and a bounded window of samples', () => {
    const samples = feed(200, () => 1_000);
    expect(samples[0]).toEqual({ at: 0, processed: 0 });
    expect(samples.length).toBeLessThanOrEqual(23);
  });

  it('ignores readings that do not rise or go back in time, and never returns a negative time', () => {
    const samples = feed(5, () => 2_000);
    expect(addExportPaceSample(samples, 99_000, 5)).toEqual(samples);
    expect(addExportPaceSample(samples, 1, 6)).toEqual(samples);
    expect(exportPace(samples, 2)!.secondsLeft).toBe(0);
  });
});
