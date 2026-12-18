import { describe, expect, it } from 'vitest';

import {
  MAX_GROUP_MEMBERS,
  approvalStillHolds,
  approveGroup,
  groupFactsDigest,
  type GroupApprovalRefusal,
  type GroupEngineApproval,
  type GroupEngineFactsV1,
} from './groupApproval';

function members(count: number): GroupEngineFactsV1['members'] {
  return Array.from({ length: count }, (_, index) => ({ refId: `ref-${String(index).padStart(3, '0')}`, headKey: `head-${index}` }));
}

function facts(overrides: Partial<GroupEngineFactsV1> = {}): GroupEngineFactsV1 {
  return {
    projectId: 'project-1',
    jobId: 'job-1',
    words: 'remove the price sticker',
    members: members(12),
    recipients: 'Image service',
    sharePreviews: true,
    wholePhotos: true,
    limitMicros: 1_400_000,
    consentKey: 'consent-key-1',
    ...overrides,
  };
}

async function approved(base: GroupEngineFactsV1 = facts()): Promise<GroupEngineApproval> {
  const result = await approveGroup(base, 1000);
  if (!result.ok) throw new Error(`refused: ${result.refusal}`);
  return result.approval;
}

const NONE: ReadonlySet<string> = new Set();

describe('groupFactsDigest', () => {
  it('does not depend on member order', async () => {
    const base = facts();
    expect(await groupFactsDigest({ ...base, members: [...base.members].reverse() })).toBe(await groupFactsDigest(base));
  });

  const base = facts();
  const changes: ReadonlyArray<readonly [string, GroupEngineFactsV1]> = [
    ['a member refId', { ...base, members: base.members.map((member, index) => (index === 3 ? { ...member, refId: 'ref-other' } : member)) }],
    ['a member headKey', { ...base, members: base.members.map((member, index) => (index === 3 ? { ...member, headKey: 'head-moved' } : member)) }],
    ['an added member', { ...base, members: [...base.members, { refId: 'ref-new', headKey: 'head-new' }] }],
    ['a removed member', { ...base, members: base.members.slice(1) }],
    ['recipients', { ...base, recipients: 'Another service' }],
    ['sharePreviews', { ...base, sharePreviews: false }],
    ['wholePhotos', { ...base, wholePhotos: false }],
    ['limitMicros', { ...base, limitMicros: 1_399_999 }],
    ['consentKey', { ...base, consentKey: 'consent-key-2' }],
    ['words', { ...base, words: 'remove the price stickers' }],
  ];
  it.each(changes)('changes when %s changes', async (_label, changed) => {
    expect(await groupFactsDigest(changed)).not.toBe(await groupFactsDigest(base));
  });

  it('digests a full group of 256-code-unit ids', async () => {
    const long = (prefix: string, index: number) => `${prefix}${String(index).padStart(3, '0')}`.padEnd(256, 'x');
    const full = facts({ members: Array.from({ length: MAX_GROUP_MEMBERS }, (_, index) => ({ refId: long('r', index), headKey: long('h', index) })) });
    expect(full.members[0]!.refId).toHaveLength(256);
    const result = await approveGroup(full, 1);
    expect(result.ok).toBe(true);
  });
});

describe('approveGroup', () => {
  it('approves as the person, tied to the digest of the facts', async () => {
    const base = facts();
    const approval = await approved(base);
    expect(approval.by).toBe('person');
    expect(approval.at).toBe(1000);
    expect(approval.digest).toBe(await groupFactsDigest(base));
    expect(approveGroup.length).toBe(2);
  });

  const refusals: ReadonlyArray<readonly [GroupApprovalRefusal, GroupEngineFactsV1]> = [
    ['no-members', facts({ members: [] })],
    ['too-many-members', facts({ members: members(MAX_GROUP_MEMBERS + 1) })],
    ['duplicate-member', facts({ members: [...members(3), { refId: 'ref-001', headKey: 'head-other' }] })],
    ['no-recipient', facts({ recipients: '  ' })],
    ['no-limit', facts({ limitMicros: 0 })],
    ['no-consent-key', facts({ consentKey: '' })],
    ['no-words', facts({ words: ' ' })],
  ];
  it.each(refusals)('refuses %s', async (refusal, value) => {
    expect(await approveGroup(value, 1)).toEqual({ ok: false, refusal });
  });

  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])('refuses a limit of %s', async limitMicros => {
    expect(await approveGroup(facts({ limitMicros }), 1)).toEqual({ ok: false, refusal: 'no-limit' });
  });

  it('accepts exactly MAX_GROUP_MEMBERS', async () => {
    expect((await approveGroup(facts({ members: members(MAX_GROUP_MEMBERS) }), 1)).ok).toBe(true);
  });
});

describe('approvalStillHolds', () => {
  it('holds for the same facts in any member order', async () => {
    const base = facts();
    const approval = await approved(base);
    expect(await approvalStillHolds(approval, { ...base, members: [...base.members].reverse() }, NONE)).toEqual({ ok: true });
  });

  it('refuses a changed member', async () => {
    const base = facts();
    const approval = await approved(base);
    const now = { ...base, members: base.members.map((member, index) => (index === 5 ? { ...member, headKey: 'head-edited' } : member)) };
    expect(await approvalStillHolds(approval, now, NONE)).toEqual({ ok: false, why: 'members-changed' });
  });

  it('refuses a changed receiver', async () => {
    const base = facts();
    expect(await approvalStillHolds(await approved(base), { ...base, recipients: 'Another service' }, NONE)).toEqual({ ok: false, why: 'recipients-changed' });
  });

  it('refuses a changed limit, lower included', async () => {
    const base = facts();
    const approval = await approved(base);
    expect(await approvalStillHolds(approval, { ...base, limitMicros: base.limitMicros - 1 }, NONE)).toEqual({ ok: false, why: 'limit-changed' });
    expect(await approvalStillHolds(approval, { ...base, limitMicros: base.limitMicros + 1 }, NONE)).toEqual({ ok: false, why: 'limit-changed' });
  });

  it('refuses a changed "what is sent"', async () => {
    const base = facts();
    const approval = await approved(base);
    expect(await approvalStillHolds(approval, { ...base, wholePhotos: false }, NONE)).toEqual({ ok: false, why: 'sent-changed' });
    expect(await approvalStillHolds(approval, { ...base, sharePreviews: false }, NONE)).toEqual({ ok: false, why: 'sent-changed' });
  });

  it('refuses a photo added after approval (13 now, 12 approved) and a photo taken out', async () => {
    const base = facts();
    const approval = await approved(base);
    expect(await approvalStillHolds(approval, { ...base, members: members(13) }, NONE)).toEqual({ ok: false, why: 'members-changed' });
    expect(await approvalStillHolds(approval, { ...base, members: members(11) }, NONE)).toEqual({ ok: false, why: 'members-changed' });
  });

  it('lets a settled member change its head, but not an unsettled one', async () => {
    const base = facts();
    const approval = await approved(base);
    const moved = { ...base, members: base.members.map((member, index) => (index === 0 ? { ...member, headKey: 'head-kept' } : member)) };
    expect(await approvalStillHolds(approval, moved, new Set(['ref-000']))).toEqual({ ok: true });
    expect(await approvalStillHolds(approval, moved, new Set(['ref-001']))).toEqual({ ok: false, why: 'members-changed' });
  });

  it('refuses a repeated member in the current facts', async () => {
    const base = facts();
    const approval = await approved(base);
    expect(await approvalStillHolds(approval, { ...base, members: [...base.members, base.members[0]!] }, NONE)).toEqual({ ok: false, why: 'members-changed' });
  });

  it('names the run, words and connection', async () => {
    const base = facts();
    const approval = await approved(base);
    expect(await approvalStillHolds(approval, { ...base, jobId: 'job-2' }, NONE)).toEqual({ ok: false, why: 'run-changed' });
    expect(await approvalStillHolds(approval, { ...base, projectId: 'project-2' }, NONE)).toEqual({ ok: false, why: 'run-changed' });
    expect(await approvalStillHolds(approval, { ...base, words: 'something else' }, NONE)).toEqual({ ok: false, why: 'words-changed' });
    expect(await approvalStillHolds(approval, { ...base, consentKey: 'consent-key-2' }, NONE)).toEqual({ ok: false, why: 'connection-changed' });
  });

  it('names the first difference in the fixed order', async () => {
    const base = facts();
    const approval = await approved(base);
    const everything = { ...base, words: 'other', members: members(13), recipients: 'x', wholePhotos: false, limitMicros: 1, consentKey: 'k' };
    expect(await approvalStillHolds(approval, everything, NONE)).toEqual({ ok: false, why: 'words-changed' });
    expect(await approvalStillHolds(approval, { ...everything, words: base.words }, NONE)).toEqual({ ok: false, why: 'members-changed' });
    expect(await approvalStillHolds(approval, { ...everything, words: base.words, members: base.members }, NONE)).toEqual({ ok: false, why: 'recipients-changed' });
    expect(await approvalStillHolds(approval, { ...base, wholePhotos: false, limitMicros: 1, consentKey: 'k' }, NONE)).toEqual({ ok: false, why: 'sent-changed' });
    expect(await approvalStillHolds(approval, { ...base, limitMicros: 1, consentKey: 'k' }, NONE)).toEqual({ ok: false, why: 'limit-changed' });
  });

  it('refuses an approval whose digest does not match its facts', async () => {
    const base = facts();
    const approval = await approved(base);
    expect(await approvalStillHolds({ ...approval, digest: '0'.repeat(64) }, base, NONE)).toEqual({ ok: false, why: 'run-changed' });
  });
});
