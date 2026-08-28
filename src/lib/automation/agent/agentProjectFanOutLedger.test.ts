import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { digestCanonicalJson } from '@/lib/automation/core/index';
import { createAgentAssignmentRecordV1 } from './agentAssignmentRecord';
import { createAgentProjectFanOutPlanV1, MAX_AGENT_PROJECT_FANOUT_RECORD_BYTES } from './agentProjectFanOutPlan';
import {
  AGENT_PROJECT_FANOUT_ID_PATTERN,
  AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1,
  acceptAgentProjectFanOutCanaryV1,
  completedAgentProjectFanOutTargetsV1,
  createAgentProjectFanOutRecordV1,
  fanOutLedgerProblem,
  markAgentProjectFanOutTargetOpenV1,
  markAgentProjectFanOutTargetRunningV1,
  markAgentProjectFanOutTargetUncertainV1,
  parseAgentProjectFanOutRecordV1,
  projectFanOutPendingDecisions,
  recordAgentProjectFanOutTargetOutcomeV1,
  rejectAgentProjectFanOutCanaryV1,
  reviewAgentProjectFanOutTargetV1,
  serializeAgentProjectFanOutRecordV1,
  skipAgentProjectFanOutTargetV1,
  stopAgentProjectFanOutV1,
  validateAgentProjectFanOutTransitionV1,
  type AgentProjectFanOutItemV1,
  type AgentProjectFanOutRecordV1,
} from './agentProjectFanOutLedger';

const NOW = 1_775_100_000_000;
const ASSIGNMENT_ID = 'assignment-00000000-0000-4000-8000-000000000117';
const FANOUT_ID = 'fanout-00000000-0000-4000-8000-000000000017';

function documentRef(id: string): LibraryDocumentRef {
  return {
    id,
    title: id,
    width: 120,
    height: 90,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    addedAt: NOW - 20,
  };
}

function project(ids: readonly string[]): LibraryProject {
  return {
    id: 'project-fanout',
    name: 'Fan-out',
    createdAt: NOW - 200,
    updatedAt: NOW - 100,
    documents: ids.map(documentRef),
  };
}

async function recordFixture(ids: readonly string[] = ['doc-a', 'doc-b', 'doc-c', 'doc-d']): Promise<AgentProjectFanOutRecordV1> {
  const assignment = await createAgentAssignmentRecordV1({
    title: 'Review project',
    brief: 'Apply the same careful portrait treatment',
    constraints: [],
    successChecks: [],
    scope: { kind: 'project', projectId: 'project-fanout' },
  }, { now: NOW, id: ASSIGNMENT_ID });
  if (!assignment.ok) throw new Error(assignment.code);
  const plan = await createAgentProjectFanOutPlanV1({
    assignment: assignment.record,
    project: project(ids),
    documentRefIds: ids,
  }, { createdAt: NOW + 1 });
  if (!plan.ok) throw new Error(plan.code);
  const record = await createAgentProjectFanOutRecordV1(plan.plan, { now: NOW + 2, id: FANOUT_ID });
  if (!record.ok) throw new Error(record.code);
  return record.record;
}

function item(
  ordinal: number,
  status: AgentProjectFanOutItemV1['status'],
): AgentProjectFanOutItemV1 {
  const base = {
    ordinal,
    documentRefId: `doc-${String.fromCharCode(97 + ordinal)}`,
  };
  switch (status) {
    case 'pending':
      return { ...base, status, openedAt: null, endedAt: null, runKey: null, terminalStatus: null, skipReason: null };
    case 'open':
    case 'running':
    case 'uncertain':
      return { ...base, status, openedAt: NOW + ordinal, endedAt: null, runKey: null, terminalStatus: null, skipReason: null };
    case 'awaiting-review':
    case 'reviewed':
      return {
        ...base,
        status,
        openedAt: NOW + ordinal,
        endedAt: NOW + 100 + ordinal,
        runKey: `run-${ordinal}`,
        terminalStatus: 'finished',
        skipReason: null,
      };
    case 'skipped':
      return {
        ...base,
        status,
        openedAt: NOW + ordinal,
        endedAt: NOW + 100 + ordinal,
        runKey: null,
        terminalStatus: null,
        skipReason: 'operator-skipped',
      };
  }
}

function withLedger(
  record: AgentProjectFanOutRecordV1,
  items: readonly AgentProjectFanOutItemV1[],
  overrides: Partial<Pick<AgentProjectFanOutRecordV1, 'canaryDecision' | 'lifecycle'>> = {},
): AgentProjectFanOutRecordV1 {
  return { ...record, ...overrides, items };
}

async function openAndWitness(
  record: AgentProjectFanOutRecordV1,
  ordinal: number,
): Promise<AgentProjectFanOutRecordV1> {
  const opened = await markAgentProjectFanOutTargetOpenV1(record, { ordinal, openedAt: NOW + 10 + ordinal });
  if (!opened.ok) throw new Error(opened.code);
  const outcome = await recordAgentProjectFanOutTargetOutcomeV1(opened.record, {
    ordinal,
    runKey: `run-${ordinal}`,
    terminalStatus: 'finished',
    endedAt: NOW + 20 + ordinal,
  });
  if (!outcome.ok) throw new Error(outcome.code);
  return outcome.record;
}

async function acceptedCanary(record: AgentProjectFanOutRecordV1): Promise<AgentProjectFanOutRecordV1> {
  const witnessed = await openAndWitness(record, 0);
  const accepted = await acceptAgentProjectFanOutCanaryV1(witnessed, NOW + 30);
  if (!accepted.ok) throw new Error(accepted.code);
  return accepted.record;
}

async function resealRecordBody(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  return {
    ...body,
    recordDigest: await digestCanonicalJson(body, {
      maxDepth: 5,
      maxNodes: 512,
      maxStringCodeUnits: 8_192,
      maxUtf8Bytes: MAX_AGENT_PROJECT_FANOUT_RECORD_BYTES,
    }, { domain: 'gimpshop/agent-project-fanout-record/v1' }),
  };
}

describe('agent project fan-out ledger', () => {
  it('creates an exact sealed record with the bounded fan-out id used by the AX18 projection', async () => {
    const record = await recordFixture(['doc-a']);
    expect(record.id).toBe(FANOUT_ID);
    expect(AGENT_PROJECT_FANOUT_ID_PATTERN.test(record.id)).toBe(true);
    expect(record.authority).toBe('none');
    expect(record.items).toEqual([item(0, 'pending')]);
    expect(fanOutLedgerProblem(record)).toBeNull();
    expect(projectFanOutPendingDecisions(record)).toEqual([]);
    await expect(parseAgentProjectFanOutRecordV1(JSON.parse(serializeAgentProjectFanOutRecordV1(record))))
      .resolves.toEqual(record);
  });

  it('clause 1 rejects item-count and ordinal/document alignment drift', async () => {
    const record = await recordFixture();
    expect(fanOutLedgerProblem(withLedger(record, record.items.slice(0, -1))))
      .toBe(AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1.itemCount);
    const swapped = [...record.items];
    swapped[1] = { ...swapped[1]!, ordinal: 2 };
    expect(fanOutLedgerProblem(withLedger(record, swapped)))
      .toBe(AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1.itemOrder);
  });

  it('clause 2 rejects a non-contiguous terminal prefix', async () => {
    const record = await recordFixture();
    const malformed = withLedger(record, [
      item(0, 'reviewed'), item(1, 'pending'), item(2, 'reviewed'), item(3, 'pending'),
    ], { canaryDecision: 'accepted' });
    expect(fanOutLedgerProblem(malformed))
      .toBe(AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1.terminalPrefix);
  });

  it('clause 2 also rejects activity beyond the cursor after a pending gap', async () => {
    const record = await recordFixture();
    const malformed = withLedger(record, [
      item(0, 'reviewed'), item(1, 'pending'), item(2, 'pending'), item(3, 'open'),
    ], { canaryDecision: 'accepted' });
    expect(fanOutLedgerProblem(malformed))
      .toBe(AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1.pendingSuffix);
  });

  it('clause 3 rejects more than one live target with its load-bearing message', async () => {
    const record = await recordFixture();
    expect(fanOutLedgerProblem(withLedger(record, [
      item(0, 'open'), item(1, 'running'), item(2, 'pending'), item(3, 'pending'),
    ]))).toBe(AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1.multipleLive);
  });

  it('clause 4 rejects more than one uncertain target with its load-bearing message', async () => {
    const record = await recordFixture();
    expect(fanOutLedgerProblem(withLedger(record, [
      item(0, 'uncertain'), item(1, 'uncertain'), item(2, 'pending'), item(3, 'pending'),
    ]))).toBe(AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1.multipleUncertain);
  });

  it('clause 5 rejects activity after the canary before explicit acceptance', async () => {
    const record = await recordFixture();
    const malformed = withLedger(record, [
      item(0, 'reviewed'), item(1, 'open'), item(2, 'pending'), item(3, 'pending'),
    ]);
    expect(fanOutLedgerProblem(malformed)).toBe(AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1.canaryGate);
  });

  it('clause 6 rejects fields that do not match status discipline', async () => {
    const record = await recordFixture();
    const malformed = [...record.items];
    malformed[0] = { ...malformed[0]!, openedAt: NOW };
    expect(fanOutLedgerProblem(withLedger(record, malformed)))
      .toBe(`${AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1.itemFields} Ordinal 0.`);
  });

  it('cannot accept or reject a canary before a reviewable result exists', async () => {
    const record = await recordFixture();
    expect(fanOutLedgerProblem(withLedger(record, record.items, { canaryDecision: 'accepted' })))
      .toBe(AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1.canaryAcceptedEarly);
    expect(fanOutLedgerProblem(withLedger(record, record.items, {
      canaryDecision: 'rejected', lifecycle: 'closed',
    }))).toBe(AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1.canaryRejectedEarly);
    await expect(acceptAgentProjectFanOutCanaryV1(record, NOW + 20))
      .resolves.toMatchObject({ ok: false, code: 'canary-not-reviewable' });
  });

  it('outcome capture alone does not advance; the explicit canary decision does', async () => {
    const record = await recordFixture();
    const witnessed = await openAndWitness(record, 0);
    expect(witnessed.items[0]?.status).toBe('awaiting-review');
    expect(completedAgentProjectFanOutTargetsV1(witnessed)).toBe(0);
    expect(projectFanOutPendingDecisions(witnessed)).toEqual([{
      fanOutId: FANOUT_ID,
      ordinal: 0,
      documentRefId: 'doc-a',
      kind: 'canary-accept',
      openedAt: NOW + 10,
    }]);
    const accepted = await acceptAgentProjectFanOutCanaryV1(witnessed, NOW + 30);
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.record.canaryDecision).toBe('accepted');
    expect(accepted.record.items[0]?.status).toBe('reviewed');
    expect(completedAgentProjectFanOutTargetsV1(accepted.record)).toBe(1);
  });

  it('projects exactly one later target review and advances only after Reviewed', async () => {
    const record = await acceptedCanary(await recordFixture());
    const witnessed = await openAndWitness(record, 1);
    expect(projectFanOutPendingDecisions(witnessed)).toEqual([{
      fanOutId: FANOUT_ID,
      ordinal: 1,
      documentRefId: 'doc-b',
      kind: 'target-review',
      openedAt: NOW + 11,
    }]);
    const reviewed = await reviewAgentProjectFanOutTargetV1(witnessed, { ordinal: 1, reviewedAt: NOW + 40 });
    expect(reviewed.ok).toBe(true);
    if (!reviewed.ok) return;
    expect(completedAgentProjectFanOutTargetsV1(reviewed.record)).toBe(2);
    expect(projectFanOutPendingDecisions(reviewed.record)).toEqual([]);
  });

  it('rejects the canary and closes without authorizing another target', async () => {
    const witnessed = await openAndWitness(await recordFixture(), 0);
    const rejected = await rejectAgentProjectFanOutCanaryV1(witnessed, NOW + 30);
    expect(rejected.ok).toBe(true);
    if (!rejected.ok) return;
    expect(rejected.record).toMatchObject({ canaryDecision: 'rejected', lifecycle: 'closed' });
    expect(rejected.record.items.slice(1).every((entry) => entry.status === 'pending')).toBe(true);
    expect(projectFanOutPendingDecisions(rejected.record)).toEqual([]);
  });

  it('quarantines uncertainty and requires an explicit skip or stop', async () => {
    const opened = await markAgentProjectFanOutTargetOpenV1(await recordFixture(), { ordinal: 0, openedAt: NOW + 10 });
    if (!opened.ok) throw new Error(opened.code);
    const uncertain = await markAgentProjectFanOutTargetUncertainV1(opened.record, { ordinal: 0, updatedAt: NOW + 11 });
    expect(uncertain.ok).toBe(true);
    if (!uncertain.ok) return;
    await expect(markAgentProjectFanOutTargetOpenV1(uncertain.record, { ordinal: 0, openedAt: NOW + 12 }))
      .resolves.toMatchObject({ ok: false, code: 'target-not-current' });
    const skipped = await skipAgentProjectFanOutTargetV1(uncertain.record, {
      ordinal: 0,
      reason: 'snapshot-open-refused',
      endedAt: NOW + 12,
    });
    expect(skipped.ok).toBe(true);
    if (skipped.ok) expect(skipped.record.lifecycle).toBe('closed');
  });

  it('rejects unsafe or untrimmed persisted skip reasons', async () => {
    const record = await recordFixture();
    await expect(skipAgentProjectFanOutTargetV1(record, {
      ordinal: 0, reason: ' needs review ', endedAt: NOW + 10,
    })).resolves.toMatchObject({ ok: false });
    await expect(skipAgentProjectFanOutTargetV1(record, {
      ordinal: 0, reason: 'Bearer abcdefghijklmnopqrstuvwxyz', endedAt: NOW + 10,
    })).resolves.toMatchObject({ ok: false });
  });

  it('keeps terminal rows immutable under the monotonic transition validator', async () => {
    const accepted = await acceptedCanary(await recordFixture());
    const rewritten = withLedger(accepted, [
      { ...accepted.items[0]!, terminalStatus: 'stopped' },
      ...accepted.items.slice(1),
    ]);
    expect(validateAgentProjectFanOutTransitionV1(accepted, rewritten)).toBe('invalid-transition');
    const running = await markAgentProjectFanOutTargetOpenV1(accepted, { ordinal: 1, openedAt: NOW + 50 });
    expect(running.ok).toBe(true);
    if (running.ok) expect(validateAgentProjectFanOutTransitionV1(accepted, running.record)).toBe('ok');
  });

  it('supports the dormant running-state grammar while keeping it nonterminal', async () => {
    const opened = await markAgentProjectFanOutTargetOpenV1(await recordFixture(), { ordinal: 0, openedAt: NOW + 10 });
    if (!opened.ok) throw new Error(opened.code);
    const running = await markAgentProjectFanOutTargetRunningV1(opened.record, { ordinal: 0, updatedAt: NOW + 11 });
    expect(running.ok).toBe(true);
    if (running.ok) {
      expect(running.record.items[0]?.status).toBe('running');
      expect(completedAgentProjectFanOutTargetsV1(running.record)).toBe(0);
    }
  });

  it('retains an honest read-only stop boundary', async () => {
    const opened = await markAgentProjectFanOutTargetOpenV1(await recordFixture(), { ordinal: 0, openedAt: NOW + 10 });
    if (!opened.ok) throw new Error(opened.code);
    const stopped = await stopAgentProjectFanOutV1(opened.record, NOW + 11);
    expect(stopped.ok).toBe(true);
    if (!stopped.ok) return;
    expect(stopped.record.lifecycle).toBe('closed');
    expect(stopped.record.items.map((entry) => entry.status)).toEqual(['open', 'pending', 'pending', 'pending']);
  });

  it('rejects exact-key drift, digest tampering, and a re-sealed authority value other than none', async () => {
    const record = await recordFixture();
    await expect(parseAgentProjectFanOutRecordV1({ ...record, extra: true })).resolves.toBeNull();
    await expect(parseAgentProjectFanOutRecordV1({ ...record, updatedAt: record.updatedAt + 1 })).resolves.toBeNull();
    await expect(parseAgentProjectFanOutRecordV1({ ...record, recordDigest: 'f'.repeat(64) })).resolves.toBeNull();
    const { recordDigest: _digest, ...body } = record;
    await expect(parseAgentProjectFanOutRecordV1(await resealRecordBody({ ...body, authority: 'granted' })))
      .resolves.toBeNull();
  });
});
