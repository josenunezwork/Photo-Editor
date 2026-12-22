export interface CpuMeasureOptions {
  /** Number of measured runs; the minimum CPU time is returned. Defaults to 3. */
  readonly runs?: number;
  /** Unmeasured warmup runs executed before timing. Defaults to 1. */
  readonly warmup?: number;
}

/**
 * CPU of the calling thread only. `process.cpuUsage()` sums every thread of the process, so under the threads pool
 * (several source workers per process) a neighbour's work would be charged to the measured call. Node before 22.19/23.9
 * has no per-thread reading and falls back to the process total.
 */
function cpuReading(previous?: NodeJS.CpuUsage): NodeJS.CpuUsage {
  const read = (process as { threadCpuUsage?: (previous?: NodeJS.CpuUsage) => NodeJS.CpuUsage }).threadCpuUsage;
  return typeof read === 'function' ? read.call(process, previous) : process.cpuUsage(previous);
}

/**
 * Measures one synchronous single-threaded call's process CPU time (user + system, in ms),
 * excluding OS scheduling pauses and idle wall-clock time on loaded machines.
 */
export function measureCpuMs<T>(fn: () => T): { readonly cpuMs: number; readonly result: T } {
  const start = cpuReading();
  const result = fn();
  const used = cpuReading(start);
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
    const start = cpuReading();
    fn();
    const used = cpuReading(start);
    const ms = (used.user + used.system) / 1000;
    if (ms < best) best = ms;
  }
  return best;
}

/**
 * Returns the local CPU budget or a scaled ceiling on slower hosted CI runners. The nightly coverage run sets
 * TEST_CPU_BUDGET_SCALE, because V8's block counters make tight pixel loops two to three times slower there; the
 * budgets themselves are held by CI's uninstrumented shards. Do not raise a budget to make the coverage run pass.
 */
export function cpuBudgetMs(localMs: number, ciScale = 1.6): number {
  const instrumented = Number(process.env.TEST_CPU_BUDGET_SCALE) || 1;
  return (process.env.CI ? localMs * ciScale : localMs) * Math.max(1, instrumented);
}
