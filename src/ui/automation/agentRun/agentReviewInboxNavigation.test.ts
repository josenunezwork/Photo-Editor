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
      () => calls.push('openJobsCritic'),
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
      () => calls.push('openJobsCritic'),
    );

    expect(calls).toEqual(['openWorkspace', 'leaveHub']);
  });

  it('opens Jobs attention and never opens Agent Run for a Jobs row', () => {
    const openWorkspace = vi.fn();
    const openJobsAttention = vi.fn();
    const leaveHub = vi.fn();

    openAgentReviewInboxDestination(
      { kind: 'automation-jobs-attention', jobId: 'job-7' },
      openWorkspace,
      openJobsAttention,
      leaveHub,
      vi.fn(),
    );

    expect(openJobsAttention).toHaveBeenCalledExactlyOnceWith('job-7');
    expect(openWorkspace).not.toHaveBeenCalled();
    expect(leaveHub).toHaveBeenCalledOnce();
    expect(openJobsAttention.mock.invocationCallOrder[0]).toBeLessThan(
      leaveHub.mock.invocationCallOrder[0]!,
    );
  });

  it('opens the named Jobs record for a pixel-check summary, never Needs Attention', () => {
    const openWorkspace = vi.fn();
    const openJobsAttention = vi.fn();
    const leaveHub = vi.fn();
    const openJobsCritic = vi.fn();

    openAgentReviewInboxDestination(
      { kind: 'automation-jobs-critic', jobId: 'job-7' },
      openWorkspace,
      openJobsAttention,
      leaveHub,
      openJobsCritic,
    );

    expect(openJobsCritic).toHaveBeenCalledExactlyOnceWith('job-7');
    expect(openJobsAttention).not.toHaveBeenCalled();
    expect(openWorkspace).not.toHaveBeenCalled();
    expect(leaveHub).toHaveBeenCalledOnce();
    expect(openJobsCritic.mock.invocationCallOrder[0]).toBeLessThan(
      leaveHub.mock.invocationCallOrder[0]!,
    );
  });
});
