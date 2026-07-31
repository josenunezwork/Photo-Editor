import { describe, expect, it, vi } from 'vitest';

import {
  AGENT_RUN_DISPATCH_CANCELLED,
  AGENT_RUN_DISPATCH_MIN_INTERVAL_MS,
  waitForAgentRunDispatchSlot,
} from './agentRunBudget';

describe('agentRunBudget', () => {
  it('rejects an already-aborted dispatch without creating a timer', async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      controller.abort();
      await expect(waitForAgentRunDispatchSlot(0, controller.signal)).rejects.toThrow(AGENT_RUN_DISPATCH_CANCELLED);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not wait when the named dispatch interval has already elapsed', async () => {
    await expect(waitForAgentRunDispatchSlot(10, new AbortController().signal, () => 10 + AGENT_RUN_DISPATCH_MIN_INTERVAL_MS)).resolves.toBeUndefined();
  });
});
