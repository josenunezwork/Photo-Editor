import { beforeEach, describe, expect, it } from 'vitest';

import type { AgentReviewInboxRowV1 } from './agentReviewInbox';
import {
  publishAgentReviewInboxRows,
  readAgentReviewInboxRows,
  registerAgentReviewInboxSourcePublisher,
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

  it('does not let a stale Assignment disposer clear a newer publisher', () => {
    const first = registerAgentReviewInboxSourcePublisher('assignment', [
      row('assignment:first', 'assignment'),
    ]);
    const second = registerAgentReviewInboxSourcePublisher('assignment', [
      row('assignment:second', 'assignment'),
    ]);

    first.dispose();

    expect(readAgentReviewInboxRows().map((item) => item.key)).toEqual([
      'assignment:second',
    ]);

    second.dispose();
    expect(readAgentReviewInboxRows()).toEqual([]);
  });
});
