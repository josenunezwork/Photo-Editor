import { describe, expect, it, vi } from 'vitest';

import { openAgentReviewInboxDestination } from './agentReviewInboxNavigation';

describe('openAgentReviewInboxDestination', () => {
  it('opens Agent Run before asking the guarded hub to close', () => {
    const calls: string[] = [];

    openAgentReviewInboxDestination(
      { kind: 'agent-run-decision' },
      () => calls.push('openWorkspace'),
      () => calls.push('openJobsAttention'),
      () => calls.push('leaveHub'),
    );

    expect(calls).toEqual(['openWorkspace', 'leaveHub']);
  });

  it('routes an Assignment reference to Agent Run without acting on it', () => {
    const calls: string[] = [];

    openAgentReviewInboxDestination(
      { kind: 'assignment', assignmentId: 'assignment-one' },
      () => calls.push('openWorkspace'),
      () => calls.push('openJobsAttention'),
      () => calls.push('leaveHub'),
    );

    expect(calls).toEqual(['openWorkspace', 'leaveHub']);
  });

  it('opens Jobs attention and never opens Agent Run for a Jobs row', () => {
    const openWorkspace = vi.fn();
    const openJobsAttention = vi.fn();
    const leaveHub = vi.fn();

    openAgentReviewInboxDestination(
      { kind: 'automation-jobs-attention' },
      openWorkspace,
      openJobsAttention,
      leaveHub,
    );

    expect(openJobsAttention).toHaveBeenCalledOnce();
    expect(openWorkspace).not.toHaveBeenCalled();
    expect(leaveHub).toHaveBeenCalledOnce();
    expect(openJobsAttention.mock.invocationCallOrder[0]).toBeLessThan(
      leaveHub.mock.invocationCallOrder[0]!,
    );
  });
});
