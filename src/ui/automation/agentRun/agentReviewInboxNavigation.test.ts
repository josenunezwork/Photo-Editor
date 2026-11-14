import { describe, expect, it, vi } from 'vitest';

import { openAgentReviewInboxDestination } from './agentReviewInboxNavigation';

describe('openAgentReviewInboxDestination', () => {
  it.each([{ kind: 'agent-run-decision' } as const, { kind: 'assignment', assignmentId: 'one' } as const])('ignores retired destinations', (destination) => {
    const attention = vi.fn(); const leave = vi.fn(); const critic = vi.fn();
    openAgentReviewInboxDestination(destination, attention, leave, critic);
    expect(attention).not.toHaveBeenCalled(); expect(leave).not.toHaveBeenCalled(); expect(critic).not.toHaveBeenCalled();
  });

  it('opens Jobs attention and never opens Agent Run for a Jobs row', () => {
    const openJobsAttention = vi.fn();
    const leaveHub = vi.fn();

    openAgentReviewInboxDestination(
      { kind: 'automation-jobs-attention', jobId: 'job-7' },
      openJobsAttention,
      leaveHub,
      vi.fn(),
    );

    expect(openJobsAttention).toHaveBeenCalledExactlyOnceWith('job-7');
    expect(leaveHub).toHaveBeenCalledOnce();
    expect(openJobsAttention.mock.invocationCallOrder[0]).toBeLessThan(
      leaveHub.mock.invocationCallOrder[0]!,
    );
  });

  it('opens the named Jobs record for a pixel-check summary, never Needs Attention', () => {
    const openJobsAttention = vi.fn();
    const leaveHub = vi.fn();
    const openJobsCritic = vi.fn();

    openAgentReviewInboxDestination(
      { kind: 'automation-jobs-critic', jobId: 'job-7' },
      openJobsAttention,
      leaveHub,
      openJobsCritic,
    );

    expect(openJobsCritic).toHaveBeenCalledExactlyOnceWith('job-7');
    expect(openJobsAttention).not.toHaveBeenCalled();
    expect(leaveHub).toHaveBeenCalledOnce();
    expect(openJobsCritic.mock.invocationCallOrder[0]).toBeLessThan(
      leaveHub.mock.invocationCallOrder[0]!,
    );
  });
});
