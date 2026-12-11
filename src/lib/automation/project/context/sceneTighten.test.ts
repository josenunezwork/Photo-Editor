import { describe, expect, it } from 'vitest';
import type { PhotoSceneV1 } from './contextTypes';
import {
  MAX_SCENE_LOG_BYTES, MAX_SCENE_LOG_JOBS, photoSceneLogKey, readReleasedScenes, recordReleasedScene, UNREADABLE_SCENE_LOG,
} from './photoSceneLog';
import { photoSceneClass } from './photoSceneClass';
import { DENIED_ADJUSTMENT_REASONS, MIN_FIXES_TO_TIGHTEN } from './projectInference';
import { sceneCheckFirst, scoreSceneTighten, type ReleasedSceneEvent, type SceneTightenJob } from './sceneTighten';

const DARK: PhotoSceneV1 = { backdrop: 'plain-dark', lighting: 'dim' };
const LIGHT: PhotoSceneV1 = { backdrop: 'plain-light', lighting: 'even' };

const ev = (jobId: string, ordinal: number, outcome: ReleasedSceneEvent['outcome'], at: number, scene = DARK): ReleasedSceneEvent =>
  ({ jobId, ordinal, scene, outcome, at });

describe('sceneCheckFirst', () => {
  it('makes a scene check-first after fixes of released photos in two runs, with a why', () => {
    const out = sceneCheckFirst([
      ev('run-1', 0, 'released', 10), ev('run-1', 1, 'fixed-by-hand', 20),
      ev('run-2', 0, 'released', 30), ev('run-2', 3, 'fixed-in-ask', 40), ev('run-2', 4, 'fixed-by-hand', 41),
      ev('run-2', 5, 'released', 30, LIGHT),
    ]);
    expect(out).toEqual([{
      scene: DARK,
      why: { sentence: 'Checked first: you fixed 3 released photos on a dark plain backdrop in dim light in 2 runs.',
        evidence: { outcome: 'fixed-by-hand', reason: 'unknown', photos: 3, runs: 2 } },
    }]);
    expect(MIN_FIXES_TO_TIGHTEN).toBe(2);
  });

  it('never tightens on one fix', () => {
    expect(sceneCheckFirst([ev('run-1', 1, 'fixed-by-hand', 20), ev('run-2', 0, 'released', 5)])).toEqual([]);
  });

  it('never tightens on fixes from one run alone', () => {
    expect(sceneCheckFirst([ev('run-1', 1, 'fixed-by-hand', 20), ev('run-1', 2, 'original', 21), ev('run-1', 3, 'omit', 22)])).toEqual([]);
  });

  it('a later run that left the scene as released cancels it; a later fix brings it back', () => {
    const base = [ev('run-1', 1, 'fixed-by-hand', 20), ev('run-2', 1, 'fixed-in-ask', 40)];
    expect(sceneCheckFirst(base)).toHaveLength(1);
    expect(sceneCheckFirst([...base, ev('run-3', 0, 'released', 50)])).toEqual([]);
    // A tie between a keep and a fix never tightens.
    expect(sceneCheckFirst([...base, ev('run-3', 0, 'released', 40)])).toEqual([]);
    expect(sceneCheckFirst([...base, ev('run-3', 0, 'released', 50), ev('run-3', 1, 'fixed-by-hand', 60)])).toHaveLength(1);
  });

  it('counts a photo fixed twice once and leaves the denied reasons untouched', () => {
    const before = [...DENIED_ADJUSTMENT_REASONS];
    expect(sceneCheckFirst([ev('run-1', 1, 'fixed-by-hand', 20), ev('run-1', 1, 'fixed-in-ask', 21)])).toEqual([]);
    const out = sceneCheckFirst([ev('run-1', 1, 'fixed-by-hand', 20), ev('run-2', 1, 'fixed-by-hand', 30)]);
    expect(out.map(entry => entry.why.evidence)).toEqual([{ outcome: 'fixed-by-hand', reason: 'unknown', photos: 2, runs: 2 }]);
    expect(out.every(entry => !('kind' in entry) && !('override' in entry))).toBe(true);
    expect([...DENIED_ADJUSTMENT_REASONS]).toEqual(before);
  });
});

describe('scoreSceneTighten', () => {
  it('replays four jobs oldest first and scores precision and recall', () => {
    const jobs: SceneTightenJob[] = [
      // Job 1: one dark fix. Nothing earlier, so nothing held.
      { jobId: 'j1', at: 100, events: [ev('j1', 0, 'fixed-by-hand', 150), ev('j1', 1, 'released', 100, LIGHT)] },
      // Job 2: another dark fix (now 2 fixes in 2 runs, but job 2 itself sees only job 1: no hold).
      { jobId: 'j2', at: 200, events: [ev('j2', 0, 'fixed-in-ask', 250), ev('j2', 1, 'released', 200)] },
      // Job 3: dark is check-first from j1+j2: holds 3 dark photos, 2 of them fixed; 1 light fix missed.
      { jobId: 'j3', at: 300, events: [ev('j3', 0, 'fixed-by-hand', 350), ev('j3', 1, 'original', 351), ev('j3', 2, 'released', 300),
        ev('j3', 3, 'fixed-by-hand', 352, LIGHT)] },
      // Job 4 listed out of order on purpose: dark still check-first (j3's newest dark event is a fix): holds 1, fixed.
      { jobId: 'j4', at: 400, events: [ev('j4', 0, 'omit', 450), ev('j4', 1, 'released', 400, LIGHT)] },
    ];
    const score = scoreSceneTighten([jobs[3]!, jobs[0]!, jobs[2]!, jobs[1]!]);
    expect(score.jobs).toEqual([
      { jobId: 'j1', released: 2, fixed: 1, wouldHold: 0, heldAndFixed: 0 },
      { jobId: 'j2', released: 2, fixed: 1, wouldHold: 0, heldAndFixed: 0 },
      { jobId: 'j3', released: 4, fixed: 3, wouldHold: 3, heldAndFixed: 2 },
      { jobId: 'j4', released: 2, fixed: 1, wouldHold: 1, heldAndFixed: 1 },
    ]);
    expect(score.total).toEqual({ released: 10, fixed: 6, wouldHold: 4, heldAndFixed: 3, precision: 0.75, recall: 0.5 });
  });

  it('never counts a job as evidence for itself, nor an earlier job\'s fix made after the job ran', () => {
    // j2's own two fixes would tighten dark if they counted; j1's fix landed after j2 ran.
    const score = scoreSceneTighten([
      { jobId: 'j1', at: 100, events: [ev('j1', 0, 'fixed-by-hand', 500)] },
      { jobId: 'j2', at: 200, events: [ev('j2', 0, 'fixed-by-hand', 250), ev('j2', 1, 'fixed-by-hand', 260)] },
    ]);
    expect(score.jobs.map(job => job.wouldHold)).toEqual([0, 0]);
    expect(score.total.precision).toBeNull();
  });
});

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
    photoSceneClass(rgba, width, height);
    const runs: number[] = [];
    for (let r = 0; r < 20; r++) {
      const start = performance.now();
      photoSceneClass(rgba, width, height);
      runs.push(performance.now() - start);
    }
    runs.sort((a, b) => a - b);
    const median = runs[10]!;
    console.info(`photoSceneClass 12 MP median ${median.toFixed(3)} ms, max ${runs[19]!.toFixed(3)} ms`);
    expect(median).toBeLessThan(5);
  });
});
