import { vi } from 'vitest';
import { waitForState } from './waitForState';

/**
 * Fifteen-second ceiling for waits that depend on async rendering, workers or timers under heavy CPU load.
 * Costs nothing when the condition already holds because each wait resolves on the first passing check.
 */
export const LOAD_WAIT_MS = 15_000;

/** `vi.waitFor` with a 15 s ceiling and Vitest's usual polling step. */
export const waitForUnderLoad: typeof vi.waitFor = (check, options) =>
  vi.waitFor(check, { timeout: LOAD_WAIT_MS, ...(typeof options === 'number' ? { timeout: options } : options) });

/** `waitForState` with a 15 s ceiling for loaded runs. */
export const waitForStateUnderLoad: typeof vi.waitFor = (check, options) =>
  waitForState(check, { timeout: LOAD_WAIT_MS, ...(typeof options === 'number' ? { timeout: options } : options) });
