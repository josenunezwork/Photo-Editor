import { beforeEach, describe, expect, it } from 'vitest';

import type { AgentReviewInboxRowV1 } from './agentReviewInbox';
import {
  publishAgentReviewInboxRows,
  readAgentReviewInboxRows,
} from './agentReviewInboxChannel';

function row(
  key: string,
  source: AgentReviewInboxRowV1['source'],
): AgentReviewInboxRowV1 {
  return {
    key,
    source,
    waitingOn: source === 'assignment' ? 'assignment' : 'job-review',
    subject: key,
    since: 1,
    consequence:
      source === 'assignment'
        ? 'work-stays-parked'
        : 'job-stays-in-attention',
    destination:
      source === 'assignment'
        ? { kind: 'assignment', assignmentId: key }
        : { kind: 'automation-jobs-attention' },
  };
}

beforeEach(() => {
  publishAgentReviewInboxRows('run-decision', []);
  publishAgentReviewInboxRows('run-repair', []);
  publishAgentReviewInboxRows('assignment', []);
  publishAgentReviewInboxRows('job', []);
});

describe('agentReviewInboxChannel', () => {
  it('replaces a source slice instead of doubling a repeated publication', () => {
    publishAgentReviewInboxRows('job', [row('job:one', 'job')]);
    publishAgentReviewInboxRows('job', [row('job:one', 'job')]);

    expect(readAgentReviewInboxRows().map((item) => item.key)).toEqual([
      'job:one',
    ]);
  });

  it("publishing 'job' does not clear 'assignment'", () => {
    publishAgentReviewInboxRows('assignment', [
      row('assignment:one', 'assignment'),
    ]);
    publishAgentReviewInboxRows('job', [row('job:one', 'job')]);

    expect(readAgentReviewInboxRows().map((item) => item.key)).toEqual([
      'assignment:one',
      'job:one',
    ]);
  });

  it('clears only the source that publishes an empty slice', () => {
    publishAgentReviewInboxRows('assignment', [
      row('assignment:one', 'assignment'),
    ]);
    publishAgentReviewInboxRows('job', [row('job:one', 'job')]);
    publishAgentReviewInboxRows('job', []);

    expect(readAgentReviewInboxRows().map((item) => item.key)).toEqual([
      'assignment:one',
    ]);
  });

  it('returns the same array reference when no publish occurs', () => {
    publishAgentReviewInboxRows('job', [row('job:one', 'job')]);

    const first = readAgentReviewInboxRows();
    const second = readAgentReviewInboxRows();

    expect(second).toBe(first);
  });

  it('owns an immutable snapshot instead of retaining producer aliases', () => {
    const destination = {
      kind: 'assignment' as const,
      assignmentId: 'assignment:one',
    };
    const mutableRow = {
      key: 'assignment:one',
      source: 'assignment' as const,
      waitingOn: 'assignment' as const,
      subject: 'Original subject',
      since: 1,
      consequence: 'work-stays-parked' as const,
      destination,
    } satisfies AgentReviewInboxRowV1;
    const mutableRows: AgentReviewInboxRowV1[] = [mutableRow];

    publishAgentReviewInboxRows('assignment', mutableRows);
    const snapshot = readAgentReviewInboxRows();
    mutableRow.subject = 'Mutated subject';
    destination.assignmentId = 'assignment:mutated';
    mutableRows.push(row('assignment:two', 'assignment'));
    publishAgentReviewInboxRows('job', []);

    expect(readAgentReviewInboxRows()).not.toBe(snapshot);
    expect(readAgentReviewInboxRows()).toEqual([
      expect.objectContaining({
        key: 'assignment:one',
        subject: 'Original subject',
        destination: {
          kind: 'assignment',
          assignmentId: 'assignment:one',
        },
      }),
    ]);
    expect(Object.isFrozen(readAgentReviewInboxRows())).toBe(true);
  });
});
