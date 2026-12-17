import { describe, expect, it } from 'vitest';
import { applyVitestTune, parseVitestTune, vitestTunedPoolOptions } from './vitestTune.mjs';

const config = { test: { poolOptions: { forks: { minForks: 1, maxForks: 3, isolate: true }, threads: { minThreads: 6, maxThreads: 6, isolate: true } } } };

describe('vitestTune', () => {
  it('returns today\'s config object untouched when the env var is off', () => {
    for (const env of [{}, { GATE_VITEST_TUNE: '' }, { GATE_VITEST_TUNE: '  ' }]) {
      expect(vitestTunedPoolOptions(env)).toBeNull();
      expect(applyVitestTune(config, env)).toBe(config);
    }
  });
  it('overrides only the named counts and keeps isolate', () => {
    const tuned = applyVitestTune(config, { GATE_VITEST_TUNE: 'sourceWorkers=8' });
    expect(tuned.test.poolOptions.threads).toEqual({ minThreads: 8, maxThreads: 8, isolate: true });
    expect(tuned.test.poolOptions.forks).toEqual(config.test.poolOptions.forks);
    const both = applyVitestTune(config, { GATE_VITEST_TUNE: 'sourceWorkers=4,browserForks=2' });
    expect(both.test.poolOptions.forks).toEqual({ minForks: 1, maxForks: 2, isolate: true });
    expect(config.test.poolOptions.threads.maxThreads).toBe(6);
  });
  it('refuses malformed or out-of-range values', () => {
    for (const bad of ['pool=threads', 'sourceWorkers=0', 'sourceWorkers=99', 'sourceWorkers=x', 'sourceWorkers=2=3']) {
      expect(() => parseVitestTune(bad)).toThrow(/GATE_VITEST_TUNE/);
    }
  });
});
