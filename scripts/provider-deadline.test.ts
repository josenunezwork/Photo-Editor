import { describe, expect, it, vi } from 'vitest';

import { LIVE_PROVIDER_DEADLINE_MS, ProviderDeadlineError, withProviderDeadline } from './provider-deadline';

describe('withProviderDeadline', () => {
  it('aborts and rejects a never-resolving provider transport at the deadline', async () => {
    vi.useFakeTimers();
    const observedSignals: AbortSignal[] = [];

    try {
      const result = withProviderDeadline(async (signal) => {
        observedSignals.push(signal);
        return new Promise<never>(() => undefined);
      });
      const settled = result.then<unknown, unknown>(
        () => undefined,
        (error: unknown) => error,
      );

      await vi.advanceTimersByTimeAsync(LIVE_PROVIDER_DEADLINE_MS);

      expect(await settled).toBeInstanceOf(ProviderDeadlineError);
      expect(observedSignals).toHaveLength(1);
      expect(observedSignals[0]?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not wait forever when a response body read stalls after transport completion', async () => {
    vi.useFakeTimers();

    try {
      const result = withProviderDeadline(async () => {
        const response = { json: () => new Promise<never>(() => undefined) };
        return response.json();
      });
      const settled = result.then<unknown, unknown>(
        () => undefined,
        (error: unknown) => error,
      );

      await vi.advanceTimersByTimeAsync(LIVE_PROVIDER_DEADLINE_MS);

      expect(await settled).toBeInstanceOf(ProviderDeadlineError);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears its deadline after a successful attempt', async () => {
    vi.useFakeTimers();
    const clearTimeout = vi.spyOn(globalThis, 'clearTimeout');

    try {
      await expect(withProviderDeadline(async () => 'complete')).resolves.toBe('complete');
      expect(clearTimeout).toHaveBeenCalledOnce();
    } finally {
      clearTimeout.mockRestore();
      vi.useRealTimers();
    }
  });
});
