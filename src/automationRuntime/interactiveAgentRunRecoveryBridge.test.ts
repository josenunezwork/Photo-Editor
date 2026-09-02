import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  clearInteractiveAgentRunRecoveryBridgeForTests,
  enqueueInteractiveAgentRunRecovery,
  subscribeInteractiveAgentRunRecovery,
} from './interactiveAgentRunRecoveryBridge';

describe('interactive Agent Run recovery bridge', () => {
  afterEach(() => clearInteractiveAgentRunRecoveryBridgeForTests());

  it('delivers a Jobs recovery visit queued before the lazy Agent Run host mounts exactly once', () => {
    enqueueInteractiveAgentRunRecovery({
      jobId: 'interactive-job',
      checkpointDigest: 'a'.repeat(64),
      authorityGranted: false,
    });
    const receive = vi.fn();
    const unsubscribe = subscribeInteractiveAgentRunRecovery(receive);

    expect(receive).toHaveBeenCalledOnce();
    expect(receive).toHaveBeenCalledWith({
      jobId: 'interactive-job',
      checkpointDigest: 'a'.repeat(64),
      authorityGranted: false,
    });
    unsubscribe();
    subscribeInteractiveAgentRunRecovery(vi.fn());
    expect(receive).toHaveBeenCalledOnce();
  });

  it('keeps only the newest unmounted recovery locator and never turns it into authority', () => {
    enqueueInteractiveAgentRunRecovery({ jobId: 'old', checkpointDigest: 'b'.repeat(64), authorityGranted: false });
    enqueueInteractiveAgentRunRecovery({ jobId: 'new', checkpointDigest: 'c'.repeat(64), authorityGranted: false });
    const receive = vi.fn();
    subscribeInteractiveAgentRunRecovery(receive);
    expect(receive).toHaveBeenCalledWith({ jobId: 'new', checkpointDigest: 'c'.repeat(64), authorityGranted: false });
    expect(Object.isFrozen(receive.mock.calls[0]?.[0])).toBe(true);
  });
});
