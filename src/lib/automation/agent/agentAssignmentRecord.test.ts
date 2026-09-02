import { describe, expect, it } from 'vitest';

import { AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP } from '@/lib/automation/agent/agentWorkspaceGoalDraft';
import { digestCanonicalJson } from '@/lib/automation/core/index';

import {
  AGENT_ASSIGNMENT_ID_PATTERN,
  AGENT_ASSIGNMENT_SEGMENT_ID_PATTERN,
  AGENT_ASSIGNMENT_SEGMENT_UNWITNESSED_STATUS,
  AGENT_ASSIGNMENT_VERSION,
  MAX_AGENT_ASSIGNMENT_BRIEF_CHARS,
  MAX_AGENT_ASSIGNMENT_CLAUSES,
  MAX_AGENT_ASSIGNMENT_CLAUSE_CHARS,
  MAX_AGENT_ASSIGNMENT_RECORD_BYTES,
  MAX_AGENT_ASSIGNMENT_SEGMENTS,
  MAX_AGENT_ASSIGNMENT_TITLE_CHARS,
  appendPendingAgentAssignmentSegmentV1,
  canAgentAssignmentLifecycleTransitionV1,
  closePendingAgentAssignmentSegmentV1,
  createAgentAssignmentRecordV1,
  parseAgentAssignmentRecordV1,
  serializeAgentAssignmentRecordV1,
  setAgentAssignmentLifecycleV1,
  validateAgentAssignmentUpdateV1,
  type AgentAssignmentLifecycleV1,
  type AgentAssignmentRecordV1,
} from './agentAssignmentRecord';

const NOW = 1_756_300_000_000;

async function draftRecord(overrides: Partial<{
  title: string;
  brief: string;
  constraints: readonly string[];
  successChecks: readonly string[];
}> = {}): Promise<AgentAssignmentRecordV1> {
  const built = await createAgentAssignmentRecordV1({
    title: overrides.title ?? 'Catalog spring shoot',
    brief: overrides.brief ?? 'Neutralize the white balance on every hero image and lift the shadows slightly.',
    constraints: overrides.constraints ?? ['Never crop', 'Keep the background layer untouched'],
    successChecks: overrides.successChecks ?? ['Whites read neutral on the gray card'],
    scope: { kind: 'active-document' },
  }, { now: NOW });
  if (!built.ok) throw new Error(`fixture build failed: ${built.code}`);
  return built.record;
}

async function activeRecord(): Promise<AgentAssignmentRecordV1> {
  const draft = await draftRecord();
  const appended = await appendPendingAgentAssignmentSegmentV1(draft, { now: NOW + 1_000 });
  if (!appended.ok) throw new Error(`fixture append failed: ${appended.code}`);
  return appended.record;
}

/** Re-seals a tampered body with a digest that is honest about the tampering. */
async function resealed(record: AgentAssignmentRecordV1, tamper: Record<string, unknown>): Promise<unknown> {
  const body: Record<string, unknown> = { ...record, ...tamper };
  delete body.recordDigest;
  const tamperedBody = body;
  const digest = await digestCanonicalJson(
    tamperedBody,
    { maxDepth: 5, maxNodes: 256, maxStringCodeUnits: 4_096, maxUtf8Bytes: MAX_AGENT_ASSIGNMENT_RECORD_BYTES },
    { domain: 'gimpshop/agent-assignment/v1' },
  );
  return { ...tamperedBody, recordDigest: digest };
}

describe('agentAssignmentRecord bounds', () => {
  // ADR 0058 decision 4 / ADR 0022 mechanism: the caps are literal pins, so
  // raising one is a visible edit against these tests, never a silent widening.
  it('pins the literal caps', () => {
    expect(MAX_AGENT_ASSIGNMENT_TITLE_CHARS).toBe(120);
    expect(MAX_AGENT_ASSIGNMENT_BRIEF_CHARS).toBe(2_000);
    expect(MAX_AGENT_ASSIGNMENT_CLAUSES).toBe(8);
    expect(MAX_AGENT_ASSIGNMENT_CLAUSE_CHARS).toBe(200);
    expect(MAX_AGENT_ASSIGNMENT_SEGMENTS).toBe(32);
    expect(MAX_AGENT_ASSIGNMENT_RECORD_BYTES).toBe(16_384);
  });

  it('keeps the brief cap equal to the goal composer cap', () => {
    expect(MAX_AGENT_ASSIGNMENT_BRIEF_CHARS).toBe(AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP);
  });
});

describe('createAgentAssignmentRecordV1', () => {
  it('builds a parseable draft record with no segments and no authority', async () => {
    const record = await draftRecord();
    expect(record.version).toBe(AGENT_ASSIGNMENT_VERSION);
    expect(record.id).toMatch(AGENT_ASSIGNMENT_ID_PATTERN);
    expect(record.lifecycle).toBe('draft');
    expect(record.segments).toEqual([]);
    expect(record.executionAuthority).toBe('none');
    const reparsed = await parseAgentAssignmentRecordV1(JSON.parse(serializeAgentAssignmentRecordV1(record)));
    expect(reparsed).toEqual(record);
  });

  it('refuses goal text the protocol grammar refuses', async () => {
    const zeroWidth = await createAgentAssignmentRecordV1({
      title: 'ok',
      brief: 'contains a zero-width' + '\u200b' + 'space',
      constraints: [],
      successChecks: [],
      scope: { kind: 'active-document' },
    }, { now: NOW });
    expect(zeroWidth).toEqual({ ok: false, code: 'invalid-input' });
    const overlongTitle = await createAgentAssignmentRecordV1({
      title: 'x'.repeat(MAX_AGENT_ASSIGNMENT_TITLE_CHARS + 1),
      brief: 'fine',
      constraints: [],
      successChecks: [],
      scope: { kind: 'active-document' },
    }, { now: NOW });
    expect(overlongTitle).toEqual({ ok: false, code: 'invalid-input' });
    const ninthClause = await createAgentAssignmentRecordV1({
      title: 'ok',
      brief: 'fine',
      constraints: Array.from({ length: 9 }, (_unused, index) => `clause ${index}`),
      successChecks: [],
      scope: { kind: 'active-document' },
    }, { now: NOW });
    expect(ninthClause).toEqual({ ok: false, code: 'invalid-input' });
  });

  it('rejects an oversized record outright instead of truncating', async () => {
    // Every field is individually legal (brief at the 2,000-char cap in
    // 3-byte UTF-8, both clause lists full at the 200-char cap) but the
    // canonical bytes exceed the 16 KiB record budget.
    const heavy = '世'.repeat(MAX_AGENT_ASSIGNMENT_CLAUSE_CHARS);
    const result = await createAgentAssignmentRecordV1({
      title: 'ok',
      brief: '世'.repeat(MAX_AGENT_ASSIGNMENT_BRIEF_CHARS),
      constraints: Array.from({ length: MAX_AGENT_ASSIGNMENT_CLAUSES }, () => heavy),
      successChecks: Array.from({ length: MAX_AGENT_ASSIGNMENT_CLAUSES }, () => heavy),
      scope: { kind: 'active-document' },
    }, { now: NOW });
    expect(result).toEqual({ ok: false, code: 'record-oversized' });
  });
});

describe('parseAgentAssignmentRecordV1', () => {
  it('refuses a record with one extra own property', async () => {
    const record = await draftRecord();
    const extra = { ...JSON.parse(serializeAgentAssignmentRecordV1(record)) as object, note: 'extra' };
    await expect(parseAgentAssignmentRecordV1(extra)).resolves.toBeNull();
  });

  it('refuses a tampered digest', async () => {
    const record = await draftRecord();
    const tampered = { ...record, recordDigest: 'a'.repeat(64) };
    await expect(parseAgentAssignmentRecordV1(tampered)).resolves.toBeNull();
  });

  it('refuses an out-of-range updatedAt even under an honestly recomputed digest', async () => {
    const record = await draftRecord();
    await expect(parseAgentAssignmentRecordV1(await resealed(record, { updatedAt: -1 })))
      .resolves.toBeNull();
  });

  // Criterion 2 / mutation M1. The reseal makes the digest agree with the
  // tampering, so the ONLY refusal left standing is the authority literal —
  // a parser that accepts any string here returns a record and goes red.
  it("refuses executionAuthority values other than the literal 'none'", async () => {
    const record = await draftRecord();
    await expect(parseAgentAssignmentRecordV1(await resealed(record, { executionAuthority: 'granted' })))
      .resolves.toBeNull();
    await expect(parseAgentAssignmentRecordV1(await resealed(record, { executionAuthority: 'all' })))
      .resolves.toBeNull();
  });

  it('refuses a pending segment at a non-final index', async () => {
    const record = await activeRecord();
    const pending = record.segments[0]!;
    const closed = {
      segmentId: 'segment-00000000-0000-4000-8000-000000000002',
      startedAt: NOW + 2_000,
      endedAt: NOW + 3_000,
      runKey: null,
      terminalStatus: 'finished',
    };
    // Mutation M6 target: the pending segment sits at index 0 of 2.
    await expect(parseAgentAssignmentRecordV1(await resealed(record, { segments: [pending, closed] })))
      .resolves.toBeNull();
  });

  it('refuses two pending segments', async () => {
    const record = await activeRecord();
    const pending = record.segments[0]!;
    const secondPending = { ...pending, segmentId: 'segment-00000000-0000-4000-8000-000000000003' };
    await expect(parseAgentAssignmentRecordV1(await resealed(record, { segments: [pending, secondPending] })))
      .resolves.toBeNull();
  });

  it('refuses a pending segment on a non-active lifecycle and segments on a draft', async () => {
    const record = await activeRecord();
    await expect(parseAgentAssignmentRecordV1(await resealed(record, { lifecycle: 'parked' })))
      .resolves.toBeNull();
    await expect(parseAgentAssignmentRecordV1(await resealed(record, { lifecycle: 'draft' })))
      .resolves.toBeNull();
  });

  it('refuses a closed segment without a terminal status, and terminal data on a pending one', async () => {
    const record = await activeRecord();
    const pending = record.segments[0]!;
    await expect(parseAgentAssignmentRecordV1(await resealed(record, {
      segments: [{ ...pending, endedAt: pending.startedAt + 1, terminalStatus: null }],
    }))).resolves.toBeNull();
    await expect(parseAgentAssignmentRecordV1(await resealed(record, {
      segments: [{ ...pending, terminalStatus: 'finished' }],
    }))).resolves.toBeNull();
  });

  // Mutation M8 target: a 33rd segment must be structurally unreachable, with
  // the count written as a literal so raising the cap cannot pass silently.
  it('refuses a 33rd segment', async () => {
    const record = await draftRecord();
    const segments = Array.from({ length: 33 }, (_unused, index) => ({
      segmentId: `segment-00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      startedAt: NOW + index,
      endedAt: NOW + index + 1,
      runKey: null,
      terminalStatus: 'finished',
    }));
    await expect(parseAgentAssignmentRecordV1(await resealed(record, { lifecycle: 'active', segments })))
      .resolves.toBeNull();
    const thirtyTwo = await parseAgentAssignmentRecordV1(
      await resealed(record, { lifecycle: 'active', segments: segments.slice(0, 32) }),
    );
    expect(thirtyTwo?.segments).toHaveLength(32);
  });
});

describe('segment chain builders', () => {
  it('appends a pending segment and activates the assignment', async () => {
    const record = await activeRecord();
    expect(record.lifecycle).toBe('active');
    expect(record.segments).toHaveLength(1);
    const pending = record.segments[0]!;
    expect(pending.segmentId).toMatch(AGENT_ASSIGNMENT_SEGMENT_ID_PATTERN);
    expect(pending.endedAt).toBeNull();
    expect(pending.runKey).toBeNull();
    expect(pending.terminalStatus).toBeNull();
  });

  it('sweeps a stale pending segment closed as segment-unwitnessed on the next start', async () => {
    const first = await activeRecord();
    const next = await appendPendingAgentAssignmentSegmentV1(first, { now: NOW + 5_000 });
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(next.record.segments).toHaveLength(2);
    const swept = next.record.segments[0]!;
    expect(swept.endedAt).toBe(NOW + 5_000);
    expect(swept.terminalStatus).toBe(AGENT_ASSIGNMENT_SEGMENT_UNWITNESSED_STATUS);
    expect(next.record.segments[1]!.endedAt).toBeNull();
  });

  it('closes the pending segment with a witnessed outcome', async () => {
    const record = await activeRecord();
    const pending = record.segments[0]!;
    const closed = await closePendingAgentAssignmentSegmentV1(record, {
      segmentId: pending.segmentId,
      runKey: 'run-1a2b3c',
      terminalStatus: 'finished',
      endedAt: NOW + 9_000,
    });
    expect(closed.ok).toBe(true);
    if (!closed.ok) return;
    const segment = closed.record.segments[0]!;
    expect(segment.endedAt).toBe(NOW + 9_000);
    expect(segment.runKey).toBe('run-1a2b3c');
    expect(segment.terminalStatus).toBe('finished');
    expect(closed.record.lifecycle).toBe('active');
  });

  it('refuses to close a segment that is not the pending one', async () => {
    const record = await activeRecord();
    const wrongId = await closePendingAgentAssignmentSegmentV1(record, {
      segmentId: 'segment-00000000-0000-4000-8000-00000000dead',
      runKey: null,
      terminalStatus: 'finished',
      endedAt: NOW + 9_000,
    });
    expect(wrongId).toEqual({ ok: false, code: 'segment-not-pending' });
  });

  it('refuses to append to a closed assignment', async () => {
    const draft = await draftRecord();
    const closed = await setAgentAssignmentLifecycleV1(draft, { lifecycle: 'closed', now: NOW + 1 });
    expect(closed.ok).toBe(true);
    if (!closed.ok) return;
    const appended = await appendPendingAgentAssignmentSegmentV1(closed.record, { now: NOW + 2 });
    expect(appended).toEqual({ ok: false, code: 'lifecycle-terminal' });
  });

  it('sweeps the pending segment when the operator parks', async () => {
    const record = await activeRecord();
    const parked = await setAgentAssignmentLifecycleV1(record, { lifecycle: 'parked', now: NOW + 2_000 });
    expect(parked.ok).toBe(true);
    if (!parked.ok) return;
    expect(parked.record.lifecycle).toBe('parked');
    expect(parked.record.segments[0]!.terminalStatus).toBe(AGENT_ASSIGNMENT_SEGMENT_UNWITNESSED_STATUS);
  });
});

describe('lifecycle transition table', () => {
  it('matches the ADR 0058 table exactly, with closed terminal', () => {
    const states: readonly AgentAssignmentLifecycleV1[] = ['draft', 'active', 'parked', 'closed'];
    const allowed = new Set(['draft>active', 'draft>closed', 'active>parked', 'active>closed', 'parked>active', 'parked>closed']);
    for (const from of states) {
      for (const to of states) {
        expect(canAgentAssignmentLifecycleTransitionV1(from, to)).toBe(allowed.has(`${from}>${to}`));
      }
    }
  });
});

describe('validateAgentAssignmentUpdateV1', () => {
  it('accepts a legal append and a legal close', async () => {
    const draft = await draftRecord();
    const appended = await appendPendingAgentAssignmentSegmentV1(draft, { now: NOW + 1_000 });
    if (!appended.ok) throw new Error('append failed');
    const active = appended.record;
    expect(validateAgentAssignmentUpdateV1(draft, active)).toBe('ok');
    const closed = await closePendingAgentAssignmentSegmentV1(active, {
      segmentId: active.segments[0]!.segmentId,
      runKey: null,
      terminalStatus: 'finished',
      endedAt: NOW + 9_000,
    });
    if (!closed.ok) throw new Error('close failed');
    expect(validateAgentAssignmentUpdateV1(active, closed.record)).toBe('ok');
  });

  // Mutation M2 target: rewriting an earlier segmentId must be refused.
  it('refuses a rewritten segment prefix', async () => {
    const active = await activeRecord();
    const closed = await closePendingAgentAssignmentSegmentV1(active, {
      segmentId: active.segments[0]!.segmentId,
      runKey: null,
      terminalStatus: 'finished',
      endedAt: NOW + 9_000,
    });
    if (!closed.ok) throw new Error('close failed');
    const rewritten = await parseAgentAssignmentRecordV1(await resealed(closed.record, {
      segments: [{ ...closed.record.segments[0]!, segmentId: 'segment-00000000-0000-4000-8000-00000000beef' }],
    }));
    if (!rewritten) throw new Error('reseal failed');
    expect(validateAgentAssignmentUpdateV1(closed.record, rewritten)).toBe('invalid-transition');
  });

  it('refuses mutating an already-closed segment and dropping a segment', async () => {
    const active = await activeRecord();
    const closed = await closePendingAgentAssignmentSegmentV1(active, {
      segmentId: active.segments[0]!.segmentId,
      runKey: null,
      terminalStatus: 'finished',
      endedAt: NOW + 9_000,
    });
    if (!closed.ok) throw new Error('close failed');
    const retitledStatus = await parseAgentAssignmentRecordV1(await resealed(closed.record, {
      segments: [{ ...closed.record.segments[0]!, terminalStatus: 'stopped' }],
    }));
    if (!retitledStatus) throw new Error('reseal failed');
    expect(validateAgentAssignmentUpdateV1(closed.record, retitledStatus)).toBe('invalid-transition');
    const dropped = await parseAgentAssignmentRecordV1(await resealed(closed.record, { segments: [] }));
    if (!dropped) throw new Error('reseal failed');
    expect(validateAgentAssignmentUpdateV1(closed.record, dropped)).toBe('invalid-transition');
  });

  // Criterion 7 / mutation M3 target: brief and scope freeze at first segment.
  it('freezes brief and scope once a segment exists', async () => {
    const active = await activeRecord();
    const rebriefed = await parseAgentAssignmentRecordV1(await resealed(active, {
      brief: 'A different task entirely.',
      updatedAt: active.updatedAt + 1,
    }));
    if (!rebriefed) throw new Error('reseal failed');
    expect(validateAgentAssignmentUpdateV1(active, rebriefed)).toBe('invalid-transition');
    const rescoped = await parseAgentAssignmentRecordV1(await resealed(active, {
      scope: { kind: 'project', projectId: 'project-1' },
      updatedAt: active.updatedAt + 1,
    }));
    if (!rescoped) throw new Error('reseal failed');
    expect(validateAgentAssignmentUpdateV1(active, rescoped)).toBe('invalid-transition');
  });

  it('allows editing the brief while still a draft', async () => {
    const draft = await draftRecord();
    const edited = await parseAgentAssignmentRecordV1(await resealed(draft, {
      brief: 'A sharper phrasing of the same task.',
      updatedAt: draft.updatedAt + 1,
    }));
    if (!edited) throw new Error('reseal failed');
    expect(validateAgentAssignmentUpdateV1(draft, edited)).toBe('ok');
  });

  it('refuses identity changes, a reopened terminal state, and a rewound clock', async () => {
    const draft = await draftRecord();
    const closed = await setAgentAssignmentLifecycleV1(draft, { lifecycle: 'closed', now: NOW + 1 });
    if (!closed.ok) throw new Error('close failed');
    const reopened = await parseAgentAssignmentRecordV1(await resealed(closed.record, { lifecycle: 'draft' }));
    if (!reopened) throw new Error('reseal failed');
    expect(validateAgentAssignmentUpdateV1(closed.record, reopened)).toBe('invalid-transition');
    // The clock check in isolation: identical records apart from updatedAt
    // moving backwards.
    const later = await parseAgentAssignmentRecordV1(await resealed(draft, { updatedAt: draft.updatedAt + 5 }));
    if (!later) throw new Error('reseal failed');
    expect(validateAgentAssignmentUpdateV1(draft, later)).toBe('ok');
    expect(validateAgentAssignmentUpdateV1(later, draft)).toBe('invalid-transition');
    const otherIdentity = await draftRecord();
    expect(validateAgentAssignmentUpdateV1(draft, otherIdentity)).toBe('invalid-transition');
  });
});
