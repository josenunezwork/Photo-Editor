export interface CpuMeasureOptions {
  /** Number of measured runs; the minimum CPU time is returned. Defaults to 3. */
  readonly runs?: number;
  /** Unmeasured warmup runs executed before timing. Defaults to 1. */
  readonly warmup?: number;
}

/**
 * Measures one synchronous single-threaded call's process CPU time (user + system, in ms),
 * excluding OS scheduling pauses and idle wall-clock time on loaded machines.
 */
export function measureCpuMs<T>(fn: () => T): { readonly cpuMs: number; readonly result: T } {
  const start = process.cpuUsage();
  const result = fn();
  const used = process.cpuUsage(start);
  return { cpuMs: (used.user + used.system) / 1000, result };
}

/**
 * Best-of-N synchronous single-threaded process CPU time in milliseconds.
 * Runs `warmup` unmeasured calls followed by `runs` timed calls and returns the minimum CPU time.
 */
export function measureBestCpuMs(fn: () => unknown, options: CpuMeasureOptions = {}): number {
  const runs = Math.max(1, Math.floor(options.runs ?? 3));
  const warmup = Math.max(0, Math.floor(options.warmup ?? 1));
  for (let i = 0; i < warmup; i += 1) fn();
  let best = Infinity;
  for (let i = 0; i < runs; i += 1) {
    const start = process.cpuUsage();
    fn();
    const used = process.cpuUsage(start);
    const ms = (used.user + used.system) / 1000;
    if (ms < best) best = ms;
  }
  return best;
}

/** Returns the local CPU budget or a scaled ceiling on slower hosted CI runners. */
export function cpuBudgetMs(localMs: number, ciScale = 1.6): number {
  return process.env.CI ? localMs * ciScale : localMs;
}
