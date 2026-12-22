import { describe, expect, it } from 'vitest';

import { automationJobsHealth } from './automationJobsHealth';

const clear = { fatalLoadUnavailable: false, mutationUnconfirmed: false, runnerUnavailable: false, runnerStopped: false, snapshotStale: false };

describe('automationJobsHealth', () => {
  it('projects each degraded condition and no condition', () => {
    expect(automationJobsHealth(clear)).toMatchObject({ issues: [], primaryIssue: null, isFatal: false });
    expect(automationJobsHealth({ ...clear, fatalLoadUnavailable: true }).issues).toEqual(['fatal-load']);
    expect(automationJobsHealth({ ...clear, mutationUnconfirmed: true }).issues).toEqual(['mutation-unconfirmed']);
    expect(automationJobsHealth({ ...clear, runnerUnavailable: true }).issues).toEqual(['runner-unavailable']);
    expect(automationJobsHealth({ ...clear, runnerStopped: true }).issues).toEqual(['runner-stopped']);
    expect(automationJobsHealth({ ...clear, snapshotStale: true }).issues).toEqual(['snapshot-stale']);
  });

  it('keeps concurrent issues in operator precedence order', () => {
    expect(automationJobsHealth({ fatalLoadUnavailable: true, mutationUnconfirmed: true, runnerUnavailable: true, runnerStopped: true, snapshotStale: true }).issues)
      .toEqual(['fatal-load', 'mutation-unconfirmed', 'runner-unavailable', 'snapshot-stale']);
    expect(automationJobsHealth({ ...clear, runnerStopped: true, snapshotStale: true }).issues)
      .toEqual(['runner-stopped', 'snapshot-stale']);
  });
});
