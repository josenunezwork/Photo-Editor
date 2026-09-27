import { beforeEach, describe, expect, it } from 'vitest';

import type { AgentReviewInboxRowV1 } from './agentReviewInbox';
import {
  automationJobCriticNotificationKeyV1,
  clearAutomationJobCriticNotificationsForTests,
  consumeAutomationJobCriticNotificationsV1,
  noteAutomationJobCriticNotificationV1,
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
        : { kind: 'automation-jobs-attention', jobId: key },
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

describe('CR8 — session-only job-critic notifications', () => {
  beforeEach(() => {
    clearAutomationJobCriticNotificationsForTests();
    publishAgentReviewInboxRows('job', []);
  });

  it('notes one row per job update and never duplicates a noted key', () => {
    noteAutomationJobCriticNotificationV1({ jobId: 'job-7', jobName: 'Campaign', updatedAt: 42 });
    noteAutomationJobCriticNotificationV1({ jobId: 'job-7', jobName: 'Campaign', updatedAt: 42 });
    expect(readAgentReviewInboxRows()).toHaveLength(1);
    expect(readAgentReviewInboxRows()[0]).toMatchObject({
      key: automationJobCriticNotificationKeyV1('job-7', 42),
      source: 'job-critic',
      waitingOn: 'job-critic',
      consequence: 'job-result-unchanged',
      destination: { kind: 'automation-jobs-critic', jobId: 'job-7' },
    });

    noteAutomationJobCriticNotificationV1({ jobId: 'job-7', jobName: 'Campaign', updatedAt: 43 });
    expect(readAgentReviewInboxRows()).toHaveLength(2);
  });

  it('is consumed by opening that job, at every update time, and leaves siblings alone', () => {
    noteAutomationJobCriticNotificationV1({ jobId: 'job-7', jobName: 'Campaign', updatedAt: 42 });
    noteAutomationJobCriticNotificationV1({ jobId: 'job-7', jobName: 'Campaign', updatedAt: 43 });
    noteAutomationJobCriticNotificationV1({ jobId: 'job-8', jobName: 'Reprints', updatedAt: 44 });

    consumeAutomationJobCriticNotificationsV1('job-7');
    expect(readAgentReviewInboxRows().map((entry) => entry.key))
      .toEqual([automationJobCriticNotificationKeyV1('job-8', 44)]);

    // Consuming an unknown job is a no-op, not an erasure.
    consumeAutomationJobCriticNotificationsV1('job-unknown');
    expect(readAgentReviewInboxRows()).toHaveLength(1);
  });

  it('replaces only its own slice and cannot erase a durable Jobs row', () => {
    publishAgentReviewInboxRows('job', [row('job:job-1', 'job')]);
    noteAutomationJobCriticNotificationV1({ jobId: 'job-7', jobName: 'Campaign', updatedAt: 42 });
    expect(readAgentReviewInboxRows().map((entry) => entry.source).sort())
      .toEqual(['job', 'job-critic']);

    consumeAutomationJobCriticNotificationsV1('job-7');
    expect(readAgentReviewInboxRows().map((entry) => entry.source)).toEqual(['job']);
  });

  it('carries no acknowledgement state, so nothing survives a fresh session', () => {
    noteAutomationJobCriticNotificationV1({ jobId: 'job-7', jobName: 'Campaign', updatedAt: 42 });
    const [noted] = readAgentReviewInboxRows();
    expect(Object.keys(noted ?? {}).sort())
      .toEqual(['consequence', 'destination', 'key', 'since', 'source', 'subject', 'waitingOn']);
    // A reload is modelled by a fresh module scope; nothing here reads storage.
    clearAutomationJobCriticNotificationsForTests();
    expect(readAgentReviewInboxRows()).toEqual([]);
  });
});
