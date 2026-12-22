import { waitFor, type waitForOptions } from '@testing-library/react';

/**
 * `waitFor` for a condition that is not on the page: a hook's result, a store, or a counter. Testing Library looks
 * again when the DOM changes and otherwise every 50 ms, so these waits sat idle for up to 50 ms after they held.
 * The deadline is unchanged.
 */
export const waitForHook = <T,>(check: () => T | Promise<T>, options?: waitForOptions): Promise<T> =>
  waitFor(check, { interval: 5, ...options });
