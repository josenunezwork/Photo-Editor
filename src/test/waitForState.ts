import { vi } from 'vitest';

/**
 * `vi.waitFor` that looks every 10 ms rather than every 50, for files that wait after each of many requests and spent
 * most of their time between looks. The deadline is unchanged. It sees short-lived states a slower look sleeps
 * through, so wait for the state a test needs next instead of reading it once afterwards.
 */
export const waitForState: typeof vi.waitFor = (check, options) =>
  vi.waitFor(check, { interval: 10, ...(typeof options === 'number' ? { timeout: options } : options) });
