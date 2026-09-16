import { afterEach, describe, expect, it } from 'vitest';

import type { AgentOutcomeRecordV1 } from '@/lib/automation/agent/review/agentOutcomeRecord';

import {
  addAgentBriefAttachmentV1,
  appendAgentBriefDescriptionToGoalV1,
  clearAgentBriefAttachmentsV1,
  countAgentBriefInsertedDescriptionsV1,
  describeAgentBriefAttachmentV1,
  describeAgentBriefWorkedExampleV1,
  getAgentBriefAttachmentsSnapshotV1,
  setAgentBriefGoalSnapshotV1,
  type AgentBriefAttachmentV1,
} from './agentBriefAttachment';

const OUTCOME: AgentOutcomeRecordV1 = Object.freeze({
  version: 'agent-outcome-record-v1',
  verdict: 'pass',
  assertions: Object.freeze([
    Object.freeze({
      metric: 'luminance-p50',
      comparator: 'increase',
      rangeBp: Object.freeze([500, 1_000] as const),
      beforeBp: 2_000,
      afterBp: 2_750,
      deltaBp: 750,
      ok: true,
      unverifiable: false,
    }),
  ]),
});

function attachment(overrides: Partial<AgentBriefAttachmentV1> = {}): AgentBriefAttachmentV1 {
  return {
    id: 'attachment-0123456789abcdef',
    briefRef: { kind: 'reference-image', ref: 'attachment-0123456789abcdef' },
    source: 'file-drop',
    role: 'style-reference',
    caption: '',
    width: 640,
    height: 480,
    sourceByteLength: 128,
    decodedByteLength: 640 * 480 * 4,
    digest: '0'.repeat(64),
    factsText: 'size=640 × 480 | palette=[#0 #102030 coverageBp=10000]',
    summaryText: 'landscape; medium contrast; cool-leaning; muted colour',
    previewUrl: null,
    ownsPreviewUrl: false,
    ...overrides,
  };
}

afterEach(() => clearAgentBriefAttachmentsV1());

describe('Agent brief attachment descriptions', () => {
  it('uses only a generic role, bounded facts, and the operator caption', () => {
    const description = describeAgentBriefAttachmentV1(
      attachment({ caption: 'Keep the quiet blue shadows.' }),
      2,
    );
    expect(description).toBe(
      'Style reference 2\n' +
        'size=640 × 480 | palette=[#0 #102030 coverageBp=10000]\n' +
        'Operator caption: Keep the quiet blue shadows.',
    );
    expect(description).not.toMatch(/portrait|library-|\/Users\//u);
  });

  it('renders a worked example only from closed outcome values', () => {
    const privateField = ['goal', 'Text'].join('');
    const fixture: AgentOutcomeRecordV1 & Record<string, unknown> = {
      ...OUTCOME,
      [privateField]: 'secret orchid sentence from the earlier run',
    };

    const description = describeAgentBriefWorkedExampleV1(fixture);

    expect(description).toContain('verdict=pass');
    expect(description).toContain('deltaBp=750');
    expect(description).not.toContain('secret orchid sentence');
    expect(description).not.toContain('earlier run');
  });

  it('appends, deduplicates, and refuses over-cap text without truncation', () => {
    const prior = 'Keep every prior byte.  ';
    const description = 'Style reference 1\ncontrast=high';
    const added = appendAgentBriefDescriptionToGoalV1(prior, description);
    expect(added.status).toBe('added');
    expect(added.nextGoal).toBe(`${prior}\n\n${description}`);

    const duplicate = appendAgentBriefDescriptionToGoalV1(
      added.nextGoal,
      description,
    );
    expect(duplicate.status).toBe('duplicate');
    expect(duplicate.nextGoal).toBe(added.nextGoal);

    const full = 'x'.repeat(1_990);
    const refused = appendAgentBriefDescriptionToGoalV1(full, description);
    expect(refused.status).toBe('refused');
    expect(refused.nextGoal).toBe(full);
  });

  it('keeps edited local facts counted until their whole inserted span is removed', () => {
    const prior = 'Keep this opening.';
    setAgentBriefGoalSnapshotV1(prior);
    const added = appendAgentBriefDescriptionToGoalV1(
      prior,
      'Style reference 1\ncontrast=high',
    );
    expect(added.status).toBe('added');
    const edited = added.nextGoal.replace('contrast=high', 'contrast=medium');

    setAgentBriefGoalSnapshotV1(edited);
    expect(countAgentBriefInsertedDescriptionsV1(edited)).toBe(1);

    setAgentBriefGoalSnapshotV1(prior);
    expect(countAgentBriefInsertedDescriptionsV1(prior)).toBe(0);
  });
});

describe('Agent brief attachment session state', () => {
  it('keeps AX5 local-handle refs on accepted image attachments', () => {
    const candidate = attachment();
    expect(addAgentBriefAttachmentV1(candidate)).toMatchObject({ status: 'accepted' });
    expect(getAgentBriefAttachmentsSnapshotV1()).toEqual([
      expect.objectContaining({ briefRef: candidate.briefRef }),
    ]);
  });

  it('refuses a byte-identical local attachment without changing the list', () => {
    const candidate = attachment();
    expect(addAgentBriefAttachmentV1(candidate).status).toBe('accepted');
    const before = getAgentBriefAttachmentsSnapshotV1();
    expect(
      addAgentBriefAttachmentV1(
        attachment({ id: 'attachment-copy', briefRef: { kind: 'reference-image', ref: 'attachment-copy' } }),
      ),
    ).toMatchObject({ status: 'duplicate' });
    expect(getAgentBriefAttachmentsSnapshotV1()).toBe(before);
  });
});
