/**
 * Opt-in pool tuning for vitest.parallel.config.ts.
 * GATE_VITEST_TUNE unset or empty returns null: the config keeps today's options byte for byte.
 * Set it to `sourceWorkers=<n>,browserForks=<n>` (either key optional) to override the worker counts the
 * qualified wrapper chose. Counts are bounded (1-16); anything else throws instead of silently falling back.
 */
const KEYS = new Set(['sourceWorkers', 'browserForks']);

export function parseVitestTune(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const parsed = {};
  for (const part of String(value).split(',')) {
    const [key, raw, extra] = part.trim().split('=');
    if (!KEYS.has(key) || extra !== undefined || !/^\d+$/.test(raw ?? '')) throw new Error(`GATE_VITEST_TUNE: bad entry "${part}".`);
    const n = Number(raw);
    if (n < 1 || n > 16) throw new Error(`GATE_VITEST_TUNE: ${key} must be 1-16.`);
    parsed[key] = n;
  }
  return parsed;
}

/** Returns a poolOptions object to merge over the wrapper's, or null when tuning is off. */
export function vitestTunedPoolOptions(env = process.env) {
  const tune = parseVitestTune(env.GATE_VITEST_TUNE);
  if (!tune) return null;
  return {
    ...(tune.sourceWorkers ? { threads: { minThreads: tune.sourceWorkers, maxThreads: tune.sourceWorkers } } : {}),
    ...(tune.browserForks ? { forks: { minForks: 1, maxForks: tune.browserForks } } : {}),
  };
}

/** Merges tuned options into a vitest config; returns the config untouched (same object) when off. */
export function applyVitestTune(config, env = process.env) {
  const tuned = vitestTunedPoolOptions(env);
  if (!tuned) return config;
  const pool = config.test?.poolOptions ?? {};
  return { ...config, test: { ...config.test, poolOptions: {
    ...pool,
    ...(tuned.threads ? { threads: { ...pool.threads, ...tuned.threads } } : {}),
    ...(tuned.forks ? { forks: { ...pool.forks, ...tuned.forks } } : {}),
  } } };
}
