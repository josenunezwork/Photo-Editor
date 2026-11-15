import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY, generalImagePhotoWorkStep } from './generalImageCanvasResultCopy';
import {
  GENERAL_IMAGE_EXPECTED_DURATION_STORAGE_KEY,
  formatExpectedEngineDuration,
  readExpectedEngineDurationLabel,
  readExpectedEngineDurations,
  recordCompletedEngineDuration,
  type ExpectedDurationStorage,
} from './generalImageExpectedDuration';

function memoryStorage(initial: Record<string, string> = {}): ExpectedDurationStorage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
  };
}

describe('generalImageExpectedDuration', () => {
  it('reports usually about a minute on the first request before any measured runs exist', () => {
    const storage = memoryStorage();
    expect(readExpectedEngineDurations(storage)).toEqual([]);
    expect(readExpectedEngineDurationLabel(storage)).toBe(COPY.expectedFirstRun);
    expect(COPY.expectedFirstRun).toBe('usually about a minute');
  });

  it('keeps a bounded rolling window of measured durations and formats honest expected times without percentages', () => {
    const storage = memoryStorage();
    for (const ms of [32_000, 38_000, 78_000, 82_000, 86_000, 90_000, 94_000]) {
      recordCompletedEngineDuration(ms, storage);
    }
    const stored = readExpectedEngineDurations(storage);
    expect(stored).toEqual([38_000, 78_000, 82_000, 86_000, 90_000, 94_000]);
    expect(readExpectedEngineDurationLabel(storage)).toBe('usually about 1m 20s');
    expect(readExpectedEngineDurationLabel(storage)).not.toContain('%');

    expect(formatExpectedEngineDuration([28_000, 32_000])).toBe('usually about 30s');
    expect(formatExpectedEngineDuration([58_000, 64_000])).toBe('usually about a minute');
    expect(formatExpectedEngineDuration([118_000, 122_000])).toBe('usually about 2 minutes');
  });

  it('ignores out-of-range or corrupted entries and tolerates storage errors', () => {
    const corrupted = memoryStorage({ [GENERAL_IMAGE_EXPECTED_DURATION_STORAGE_KEY]: '{"not":"an-array"}' });
    expect(readExpectedEngineDurations(corrupted)).toEqual([]);
    expect(recordCompletedEngineDuration(50, corrupted)).toEqual([]);
    expect(recordCompletedEngineDuration(9_999_999, corrupted)).toEqual([]);

    const throwing: ExpectedDurationStorage = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('quota'); },
    };
    expect(readExpectedEngineDurationLabel(throwing)).toBe('usually about a minute');
    expect(recordCompletedEngineDuration(75_000, throwing)).toEqual([75_000]);
  });

  it('maps live engine activity to plain on-photo step words', () => {
    expect(COPY.photoStep).toEqual({
      reading: 'Reading your photo',
      planning: 'Planning',
      painting: 'Painting',
      checking: 'Checking',
    });
    expect(generalImagePhotoWorkStep('planning', null, false)).toBe('reading');
    expect(generalImagePhotoWorkStep('planning', 'region', true)).toBe('reading');
    expect(generalImagePhotoWorkStep('planning', 'propose', true)).toBe('planning');
    expect(generalImagePhotoWorkStep('experimenting', 'image-edit', true)).toBe('painting');
    expect(generalImagePhotoWorkStep('reviewing', 'propose', true)).toBe('checking');
  });
});
