import { describe, expect, it } from 'vitest';

import {
  MAX_AGENT_REVIEW_INBOX_ROWS,
  agentReviewInboxAgeLabel,
  agentReviewInboxConsequenceBody,
  agentReviewInboxProjection,
  agentReviewInboxWaitingOnLabel,
  type AgentReviewInboxConsequenceV1,
  type AgentReviewInboxRowV1,
} from './agentReviewInbox';

const NOW = 1_756_300_000_000;

function row(
  key: string,
  since: number,
  overrides: Partial<AgentReviewInboxRowV1> = {},
): AgentReviewInboxRowV1 {
  return {
    key,
    source: 'job',
    waitingOn: 'job-review',
    subject: `Subject ${key}`,
    since,
    consequence: 'job-stays-in-attention',
    destination: { kind: 'automation-jobs-attention' },
    ...overrides,
  };
}

describe('agentReviewInboxProjection', () => {
  it('sorts oldest-first regardless of publication order', () => {
    const projected = agentReviewInboxProjection(
      [row('job:newest', NOW - 1_000), row('job:oldest', NOW - 9_000)],
      NOW,
    );

    expect(projected.rows.map((item) => item.key)).toEqual([
      'job:oldest',
      'job:newest',
    ]);
  });

  it('uses the key as a deterministic tiebreak for equal timestamps', () => {
    const projected = agentReviewInboxProjection(
      [row('job:zulu', NOW - 5_000), row('job:alpha', NOW - 5_000)],
      NOW,
    );

    expect(projected.rows.map((item) => item.key)).toEqual([
      'job:alpha',
      'job:zulu',
    ]);
  });

  it('dedupes by key with the last publication winning', () => {
    const projected = agentReviewInboxProjection(
      [
        row('job:one', NOW - 8_000, { subject: 'Old subject' }),
        row('job:one', NOW - 2_000, { subject: 'Current subject' }),
      ],
      NOW,
    );

    expect(projected.rows).toHaveLength(1);
    expect(projected.rows[0]).toMatchObject({
      key: 'job:one',
      since: NOW - 2_000,
      subject: 'Current subject',
    });
  });

  it('caps the visible rows and reports every overflow item', () => {
    const published = Array.from(
      { length: MAX_AGENT_REVIEW_INBOX_ROWS + 3 },
      (_, index) => row(`job:${String(index).padStart(2, '0')}`, NOW - index),
    );

    const projected = agentReviewInboxProjection(published, NOW);

    expect(projected.rows).toHaveLength(MAX_AGENT_REVIEW_INBOX_ROWS);
    expect(projected.overflow).toBe(3);
  });

  it('clamps future timestamps to now', () => {
    const projected = agentReviewInboxProjection(
      [row('job:future', NOW + 60_000)],
      NOW,
    );

    expect(projected.rows[0]?.since).toBe(NOW);
    expect(agentReviewInboxAgeLabel(projected.rows[0]!.since, NOW)).toBe(
      'Just now',
    );
  });

  it('preserves the four row facts and the destination', () => {
    const published = row('assignment:one', NOW - 2_000, {
      source: 'assignment',
      waitingOn: 'assignment',
      subject: 'Spring campaign',
      consequence: 'work-stays-parked',
      destination: { kind: 'assignment', assignmentId: 'assignment-one' },
    });

    expect(agentReviewInboxProjection([published], NOW).rows[0]).toEqual(
      published,
    );
  });
});

describe('agentReviewInbox copy', () => {
  it('maps each consequence code to distinct operator prose', () => {
    const consequences: readonly AgentReviewInboxConsequenceV1[] = [
      'blocks-next-run',
      'edit-stays-applied',
      'work-stays-parked',
      'job-stays-in-attention',
    ];
    const bodies = consequences.map(agentReviewInboxConsequenceBody);

    expect(new Set(bodies).size).toBe(consequences.length);
    expect(bodies.every((body) => body.endsWith('.'))).toBe(true);
  });

  it('keeps waiting-on labels in one closed copy map', () => {
    expect(agentReviewInboxWaitingOnLabel('run-decision')).toBe(
      'Run decision',
    );
    expect(agentReviewInboxWaitingOnLabel('repair-offer')).toBe(
      'Repair offer',
    );
    expect(agentReviewInboxWaitingOnLabel('assignment')).toBe('Assignment');
    expect(agentReviewInboxWaitingOnLabel('job-review')).toBe('Job review');
  });

  it('formats bounded elapsed ages without exposing a timestamp', () => {
    expect(agentReviewInboxAgeLabel(NOW, NOW)).toBe('Just now');
    expect(agentReviewInboxAgeLabel(NOW - 10 * 60_000, NOW)).toBe('10m ago');
    expect(agentReviewInboxAgeLabel(NOW - 3 * 60 * 60_000, NOW)).toBe(
      '3h ago',
    );
    expect(agentReviewInboxAgeLabel(NOW - 4 * 24 * 60 * 60_000, NOW)).toBe(
      '4d ago',
    );
  });
});
