import { describe, expect, it } from 'vitest';

import { automationJobsHealth } from './automationJobsHealth';
import { automationJobsHealthBody, automationJobsRunnerUnavailableBody } from './automationJobsHealthCopy';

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

  it('uses fixed safe copy without diagnostic input', () => {
    expect(automationJobsHealthBody('mutation-unconfirmed')).toBe('Could not confirm the last change. Check the saved entry before trying again.');
    expect(automationJobsHealthBody('snapshot-stale')).toBe('Could not refresh activity. You’re seeing the last saved status.');
    expect(automationJobsHealthBody('runner-stopped')).toBe('Work stopped unexpectedly. Queued recipes are saved on this device. This tab will retry while it stays open.');
    expect(automationJobsRunnerUnavailableBody('web-locks-rejected')).not.toContain('diagnostic input');
  });
});
