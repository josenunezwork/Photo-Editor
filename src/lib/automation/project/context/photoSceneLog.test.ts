import { describe, expect, it } from 'vitest';
import { cpuBudgetMs, measureBestCpuMs } from '@/test/cpuBudget';
import type { PhotoSceneV1 } from './contextTypes';
import {
  MAX_SCENE_LOG_BYTES, MAX_SCENE_LOG_JOBS, photoSceneLogKey, readReleasedScenes, recordReleasedScene, UNREADABLE_SCENE_LOG,
} from './photoSceneLog';
import { photoSceneClass } from './photoSceneClass';

const DARK: PhotoSceneV1 = { backdrop: 'plain-dark', lighting: 'dim' };
const LIGHT: PhotoSceneV1 = { backdrop: 'plain-light', lighting: 'even' };

function memoryStorage() {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
  return { map, storage: () => storage };
}

describe('photoSceneLog', () => {
  it('records, replaces a resumed ordinal and reads back in ordinal order', () => {
    const { storage } = memoryStorage();
    expect(recordReleasedScene('p', 'look', 'job-1', { ordinal: 4, scene: DARK }, 10, storage)).toBe(true);
    expect(recordReleasedScene('p', 'look', 'job-1', { ordinal: 1, scene: LIGHT }, 11, storage)).toBe(true);
    expect(recordReleasedScene('p', 'look', 'job-1', { ordinal: 4, scene: LIGHT }, 12, storage)).toBe(true);
    expect(readReleasedScenes('p', 'look', 'job-1', storage)).toEqual({ jobId: 'job-1', updatedAt: 12,
      entries: [{ ordinal: 1, scene: LIGHT }, { ordinal: 4, scene: LIGHT }] });
    expect(readReleasedScenes('p', 'other-look', 'job-1', storage)).toBeNull();
    expect(recordReleasedScene('p', 'look', 'job-1', { ordinal: 2, scene: { backdrop: 'x', lighting: 'dim' } as never }, 13, storage)).toBe(false);
    expect(recordReleasedScene('p', 'look', 'job-1', { ordinal: 2, scene: DARK }, 13, () => { throw new Error('no storage'); })).toBe(false);
  });

  it('keeps each job at or under 8 KB, refusing further photos', () => {
    const { map, storage } = memoryStorage();
    let accepted = 0;
    for (let i = 0; i < 1000; i++) if (recordReleasedScene('p', 'look', 'job-1', { ordinal: i, scene: DARK }, 10, storage)) accepted++;
    expect(accepted).toBeGreaterThan(250);
    expect(accepted).toBeLessThan(1000);
    expect(map.get(photoSceneLogKey('p', 'look', 'job-1'))!.length).toBeLessThanOrEqual(MAX_SCENE_LOG_BYTES);
    expect(readReleasedScenes('p', 'look', 'job-1', storage)).toMatchObject({ entries: { length: accepted } });
    // The first photos stay; a resumed ordinal still replaces.
    expect(recordReleasedScene('p', 'look', 'job-1', { ordinal: 0, scene: LIGHT }, 11, storage)).toBe(true);
  });

  it('holds at most 20 jobs per project and Look, refusing further ones, and never touches another Look or project', () => {
    const { map, storage } = memoryStorage();
    recordReleasedScene('p', 'look-b', 'job-x', { ordinal: 0, scene: DARK }, 1, storage);
    recordReleasedScene('q', 'look', 'job-x', { ordinal: 0, scene: DARK }, 1, storage);
    for (let j = 0; j < MAX_SCENE_LOG_JOBS + 5; j++) {
      expect(recordReleasedScene('p', 'look', `job-${j}`, { ordinal: 0, scene: DARK }, 100 + j, storage))
        .toBe(j < MAX_SCENE_LOG_JOBS);
    }
    const kept = [...map.keys()].filter(k => k.includes('"look"') && k.includes('["p"'));
    expect(kept).toHaveLength(MAX_SCENE_LOG_JOBS);
    expect(readReleasedScenes('p', 'look', 'job-0', storage)).not.toBeNull();
    expect(readReleasedScenes('p', 'look', `job-${MAX_SCENE_LOG_JOBS + 4}`, storage)).toBeNull();
    expect(readReleasedScenes('p', 'look-b', 'job-x', storage)).not.toBeNull();
    expect(readReleasedScenes('q', 'look', 'job-x', storage)).not.toBeNull();
  });

  it('break and restore: a corrupt or other-version value is reported unreadable, never thrown on, and kept until it is removed', () => {
    const { map, storage } = memoryStorage();
    const key = photoSceneLogKey('p', 'look', 'job-1');
    for (const bad of ['{not json', JSON.stringify({ version: 2, jobId: 'job-1', updatedAt: 1, entries: [] }),
      JSON.stringify({ version: 1, jobId: 'job-1', updatedAt: 1, entries: [[0, 'plain-dark', 'dusk']] }),
      JSON.stringify({ version: 1, jobId: 'job-1', updatedAt: 1, entries: [[0, 'plain-dark', 'dim'], [0, 'plain-dark', 'dim']] }),
      JSON.stringify({ version: 1, jobId: 'job-2', updatedAt: 1, entries: [] }), 'null']) {
      map.set(key, bad);
      expect(() => readReleasedScenes('p', 'look', 'job-1', storage)).not.toThrow();
      // Distinguishable from a missing log (review round 2), so the reader can report it instead of dropping it.
      expect(readReleasedScenes('p', 'look', 'job-1', storage)).toBe(UNREADABLE_SCENE_LOG);
      expect(recordReleasedScene('p', 'look', 'job-1', { ordinal: 3, scene: DARK }, 5, storage)).toBe(false);
      expect(map.get(key)).toBe(bad);
    }
    // Once the value is gone (the owner's call), the job logs again.
    map.delete(key);
    expect(recordReleasedScene('p', 'look', 'job-1', { ordinal: 3, scene: DARK }, 5, storage)).toBe(true);
    expect(readReleasedScenes('p', 'look', 'job-1', storage)).toEqual({ jobId: 'job-1', updatedAt: 5, entries: [{ ordinal: 3, scene: DARK }] });
  });
});

describe('photoSceneLog never deletes or overwrites a stored value on its own (review round 1)', () => {
  const fill = (storage: ReturnType<typeof memoryStorage>['storage']) => {
    for (let j = 0; j < MAX_SCENE_LOG_JOBS; j++) {
      expect(recordReleasedScene('p', 'look', `job-${j}`, { ordinal: 0, scene: DARK }, 100 + j, storage)).toBe(true);
    }
  };

  it('does not delete earlier stored job records without a request: a new job past the cap is refused', () => {
    const { map, storage } = memoryStorage();
    fill(storage);
    const before = new Map(map);
    expect(recordReleasedScene('p', 'look', 'job-new', { ordinal: 0, scene: DARK }, 500, storage)).toBe(false);
    expect(map).toEqual(before);
    expect(map.has(photoSceneLogKey('p', 'look', 'job-0'))).toBe(true);
    // A job already logged still takes further photos at the cap.
    expect(recordReleasedScene('p', 'look', 'job-0', { ordinal: 1, scene: LIGHT }, 501, storage)).toBe(true);
  });

  it('keeps earlier records if the new record write fails', () => {
    const { map, storage } = memoryStorage();
    fill(storage);
    const before = new Map(map);
    const failing = () => ({ ...storage(), setItem: () => { throw new Error('quota'); },
      key: storage().key, get length() { return storage().length; } });
    expect(recordReleasedScene('p', 'look', 'job-new', { ordinal: 0, scene: DARK }, 500, failing)).toBe(false);
    expect(map).toEqual(before);
  });

  it('does not silently replace a corrupt saved record when appending fails', () => {
    const { map, storage } = memoryStorage();
    const key = photoSceneLogKey('p', 'look', 'job-1');
    for (const bad of ['{not json', JSON.stringify({ version: 2, jobId: 'job-1', updatedAt: 1, entries: [] }), 'null']) {
      map.set(key, bad);
      expect(recordReleasedScene('p', 'look', 'job-1', { ordinal: 3, scene: DARK }, 5, storage)).toBe(false);
      expect(map.get(key)).toBe(bad);
    }
  });
});

describe('photoSceneClass speed on a released photo', () => {
  it('takes under 5 ms at 12 MP', () => {
    const width = 4000; const height = 3000;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < rgba.length; i += 4) { rgba[i] = (i >> 2) & 255; rgba[i + 1] = 40; rgba[i + 2] = 30; rgba[i + 3] = 255; }
    const best = measureBestCpuMs(() => {
      for (let r = 0; r < 20; r++) photoSceneClass(rgba, width, height);
    }, { runs: 3, warmup: 1 }) / 20;
    console.info(`photoSceneClass 12 MP best ${best.toFixed(3)} ms CPU per call`);
    expect(best).toBeLessThan(cpuBudgetMs(5));
  });
});
