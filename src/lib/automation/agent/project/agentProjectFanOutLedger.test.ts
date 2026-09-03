import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { digestCanonicalJson } from '@/lib/automation/core/index';
import { createAgentAssignmentRecordV1 } from '@/lib/automation/agent/delegation/agentAssignmentRecord';
import { createAgentProjectFanOutPlanV1, MAX_AGENT_PROJECT_FANOUT_RECORD_BYTES } from './agentProjectFanOutPlan';
import {
  AGENT_PROJECT_FANOUT_ID_PATTERN,
  AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1,
  MAX_AGENT_PROJECT_FANOUT_LEDGER_STRING_CODE_UNITS,
  MAX_AGENT_PROJECT_FANOUT_SKIP_REASON_CHARS,
  acceptAgentProjectFanOutCanaryV1,
  completedAgentProjectFanOutTargetsV1,
  confirmAgentProjectFanOutTargetOpenedV1,
  createAgentProjectFanOutRecordV1,
  fanOutLedgerProblem,
  markAgentProjectFanOutTargetRunningV1,
  markAgentProjectFanOutTargetUncertainV1,
  parseAgentProjectFanOutRecordV1,
  projectFanOutPendingDecisions,
  quarantineAgentProjectFanOutAfterReloadV1,
  recordAgentProjectFanOutTargetOutcomeV1,
  rejectAgentProjectFanOutCanaryV1,
  reserveAgentProjectFanOutTargetV1,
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

function maxLengthId(prefix: string, ordinal: number): string {
  const stem = `${prefix}${ordinal.toString(36).padStart(2, '0')}`;
  return `${stem}${'x'.repeat(96 - stem.length)}`;
}

async function maximumRecordFixture(): Promise<AgentProjectFanOutRecordV1> {
  const projectId = `p${'x'.repeat(95)}`;
  const ids = Array.from({ length: 24 }, (_, ordinal) => maxLengthId('d', ordinal));
  const sourceAssignment = await createAgentAssignmentRecordV1({
    title: 'Maximum fan-out',
    brief: 'Review every accepted target without changing the goal',
    constraints: [],
    successChecks: [],
    scope: { kind: 'project', projectId },
  }, { now: NOW, id: ASSIGNMENT_ID });
  if (!sourceAssignment.ok) throw new Error(sourceAssignment.code);
  const sourceProject: LibraryProject = {
    id: projectId,
    name: 'Maximum fan-out',
    createdAt: NOW - 200,
    updatedAt: NOW - 100,
    documents: ids.map(documentRef),
  };
  const plan = await createAgentProjectFanOutPlanV1({
    assignment: sourceAssignment.record,
    project: sourceProject,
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
    case 'reserved':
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
  const opened = await reserveAndConfirm(record, ordinal, NOW + 10 + ordinal);
  const outcome = await recordAgentProjectFanOutTargetOutcomeV1(opened, {
    ordinal,
    runKey: `run-${ordinal}`,
    terminalStatus: 'finished',
    endedAt: NOW + 20 + ordinal,
  });
  if (!outcome.ok) throw new Error(outcome.code);
  return outcome.record;
}

async function reserveAndConfirm(
  record: AgentProjectFanOutRecordV1,
  ordinal: number,
  openedAt: number,
): Promise<AgentProjectFanOutRecordV1> {
  const reserved = await reserveAgentProjectFanOutTargetV1(record, { ordinal, reservedAt: openedAt - 1 });
  if (!reserved.ok) throw new Error(reserved.code);
  const opened = await confirmAgentProjectFanOutTargetOpenedV1(reserved.record, { ordinal, openedAt });
  if (!opened.ok) throw new Error(opened.code);
  return opened.record;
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
      maxStringCodeUnits: MAX_AGENT_PROJECT_FANOUT_LEDGER_STRING_CODE_UNITS,
      maxUtf8Bytes: MAX_AGENT_PROJECT_FANOUT_RECORD_BYTES,
    }, { domain: 'gimpshop/agent-project-fanout-record/v1' }),
  };
}

async function parsedResealedTransition(
  prior: AgentProjectFanOutRecordV1,
  items: readonly AgentProjectFanOutItemV1[],
  overrides: Readonly<Partial<Pick<AgentProjectFanOutRecordV1, 'canaryDecision' | 'lifecycle'>>> = {},
): Promise<AgentProjectFanOutRecordV1> {
  const { recordDigest: _digest, ...body } = prior;
  const parsed = await parseAgentProjectFanOutRecordV1(await resealRecordBody({
    ...body,
    ...overrides,
    items,
    updatedAt: prior.updatedAt + 1,
  }));
  if (!parsed) throw new Error('Expected a digest-valid fan-out transition fixture.');
  return parsed;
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

  it.each(['open', 'skipped', 'awaiting-review', 'uncertain'] as const)(
    'clause 5 rejects %s activity after a rejected canary',
    async (laterStatus) => {
      const record = await recordFixture(['doc-a', 'doc-b']);
      const malformed = withLedger(record, [
        item(0, 'skipped'), item(1, laterStatus),
      ], { canaryDecision: 'rejected', lifecycle: 'closed' });
      expect(fanOutLedgerProblem(malformed)).toBe(AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1.canaryGate);
      const { recordDigest: _recordDigest, ...body } = malformed;
      await expect(parseAgentProjectFanOutRecordV1(await resealRecordBody(body))).resolves.toBeNull();
    },
  );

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
    const opened = await reserveAndConfirm(await recordFixture(), 0, NOW + 10);
    const uncertain = await markAgentProjectFanOutTargetUncertainV1(opened, { ordinal: 0, updatedAt: NOW + 11 });
    expect(uncertain.ok).toBe(true);
    if (!uncertain.ok) return;
    await expect(reserveAgentProjectFanOutTargetV1(uncertain.record, { ordinal: 0, reservedAt: NOW + 12 }))
      .resolves.toMatchObject({ ok: false, code: 'target-not-current' });
    const skipped = await skipAgentProjectFanOutTargetV1(uncertain.record, {
      ordinal: 0,
      reason: 'snapshot-open-refused',
      endedAt: NOW + 12,
    });
    expect(skipped.ok).toBe(true);
    if (skipped.ok) expect(skipped.record.lifecycle).toBe('closed');
  });

  it('preserves a witnessed run when the operator skips an awaiting-review target', async () => {
    const canaryAccepted = await acceptedCanary(await recordFixture());
    const witnessed = await openAndWitness(canaryAccepted, 1);
    const prior = witnessed.items[1]!;
    const skipped = await skipAgentProjectFanOutTargetV1(witnessed, {
      ordinal: 1,
      reason: 'Result does not meet the project brief',
      endedAt: NOW + 200,
    });
    expect(skipped.ok).toBe(true);
    if (!skipped.ok) return;
    expect(skipped.record.items[1]).toMatchObject({
      status: 'skipped',
      openedAt: prior.openedAt,
      endedAt: NOW + 200,
      runKey: prior.runKey,
      terminalStatus: prior.terminalStatus,
      skipReason: 'Result does not meet the project brief',
    });
    await expect(parseAgentProjectFanOutRecordV1(
      JSON.parse(serializeAgentProjectFanOutRecordV1(skipped.record)),
    )).resolves.toEqual(skipped.record);
  });

  it.each(['reserved', 'open', 'running'] as const)(
    'cold-start reconciliation converts %s to uncertain without advancing',
    async (status) => {
      const record = await recordFixture();
      const reserved = await reserveAgentProjectFanOutTargetV1(record, { ordinal: 0, reservedAt: NOW + 9 });
      if (!reserved.ok) throw new Error(reserved.code);
      let live = reserved.record;
      if (status !== 'reserved') {
        const opened = await confirmAgentProjectFanOutTargetOpenedV1(live, { ordinal: 0, openedAt: NOW + 10 });
        if (!opened.ok) throw new Error(opened.code);
        live = opened.record;
      }
      if (status === 'running') {
        const running = await markAgentProjectFanOutTargetRunningV1(live, { ordinal: 0, updatedAt: NOW + 11 });
        if (!running.ok) throw new Error(running.code);
        live = running.record;
      }
      const reconciled = await quarantineAgentProjectFanOutAfterReloadV1(live, NOW + 12);
      expect(reconciled.ok).toBe(true);
      if (!reconciled.ok) return;
      expect(reconciled.record.items[0]).toMatchObject({
        status: 'uncertain',
        openedAt: status === 'reserved' ? null : NOW + 10,
      });
      expect(completedAgentProjectFanOutTargetsV1(reconciled.record)).toBe(0);
      expect(validateAgentProjectFanOutTransitionV1(live, reconciled.record)).toBe('ok');
    },
  );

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
    const reserved = await reserveAgentProjectFanOutTargetV1(accepted, { ordinal: 1, reservedAt: NOW + 49 });
    expect(reserved.ok).toBe(true);
    if (reserved.ok) expect(validateAgentProjectFanOutTransitionV1(accepted, reserved.record)).toBe('ok');
  });

  it('rejects a re-sealed skipped row that rewrites its witnessed run evidence', async () => {
    const accepted = await acceptedCanary(await recordFixture());
    const witnessed = await openAndWitness(accepted, 1);
    const rewritten = await parsedResealedTransition(witnessed, [
      witnessed.items[0]!,
      {
        ...witnessed.items[1]!,
        status: 'skipped',
        endedAt: witnessed.items[1]!.endedAt! + 1,
        runKey: 'run-rewritten',
        terminalStatus: 'stopped',
        skipReason: 'Result does not meet the project brief',
      },
      ...witnessed.items.slice(2),
    ]);
    expect(fanOutLedgerProblem(rewritten)).toBeNull();
    expect(validateAgentProjectFanOutTransitionV1(witnessed, rewritten)).toBe('invalid-transition');
  });

  it('rejects a re-sealed pending-to-skipped row that invents document-open evidence', async () => {
    const pending = await recordFixture();
    const invented = await parsedResealedTransition(pending, [
      {
        ...pending.items[0]!,
        status: 'skipped',
        openedAt: NOW + 20,
        endedAt: NOW + 21,
        skipReason: 'Document is unavailable',
      },
      ...pending.items.slice(1),
    ], { canaryDecision: 'rejected', lifecycle: 'closed' });
    expect(fanOutLedgerProblem(invented)).toBeNull();
    expect(validateAgentProjectFanOutTransitionV1(pending, invented)).toBe('invalid-transition');
  });

  it('rejects a re-sealed update that skips more than one target at once', async () => {
    const accepted = await acceptedCanary(await recordFixture());
    const skippedTwice = await parsedResealedTransition(accepted, [
      accepted.items[0]!,
      {
        ...accepted.items[1]!, status: 'skipped', endedAt: NOW + 50, skipReason: 'First target unavailable',
      },
      {
        ...accepted.items[2]!, status: 'skipped', endedAt: NOW + 50, skipReason: 'Second target unavailable',
      },
      accepted.items[3]!,
    ]);
    expect(fanOutLedgerProblem(skippedTwice)).toBeNull();
    expect(validateAgentProjectFanOutTransitionV1(accepted, skippedTwice)).toBe('invalid-transition');
  });

  it('rejects a re-sealed update that reviews one target and reserves the next', async () => {
    const accepted = await acceptedCanary(await recordFixture());
    const witnessed = await openAndWitness(accepted, 1);
    const advancedTwice = await parsedResealedTransition(witnessed, [
      witnessed.items[0]!,
      { ...witnessed.items[1]!, status: 'reviewed' },
      { ...witnessed.items[2]!, status: 'reserved' },
      witnessed.items[3]!,
    ]);
    expect(fanOutLedgerProblem(advancedTwice)).toBeNull();
    expect(validateAgentProjectFanOutTransitionV1(witnessed, advancedTwice)).toBe('invalid-transition');
  });

  it('keeps a closed running target immutable against late outcome and quarantine writes', async () => {
    const opened = await reserveAndConfirm(await recordFixture(), 0, NOW + 10);
    const running = await markAgentProjectFanOutTargetRunningV1(opened, { ordinal: 0, updatedAt: NOW + 11 });
    if (!running.ok) throw new Error(running.code);
    const stopped = await stopAgentProjectFanOutV1(running.record, NOW + 12);
    if (!stopped.ok) throw new Error(stopped.code);

    await expect(recordAgentProjectFanOutTargetOutcomeV1(stopped.record, {
      ordinal: 0,
      runKey: 'run-late',
      terminalStatus: 'finished',
      endedAt: NOW + 13,
    })).resolves.toMatchObject({ ok: false, code: 'target-not-current' });
    await expect(quarantineAgentProjectFanOutAfterReloadV1(stopped.record, NOW + 13))
      .resolves.toMatchObject({ ok: false, code: 'target-not-current' });

    const lateOutcome = await parsedResealedTransition(stopped.record, [
      {
        ...stopped.record.items[0]!,
        status: 'awaiting-review',
        endedAt: NOW + 13,
        runKey: 'run-late',
        terminalStatus: 'finished',
      },
      ...stopped.record.items.slice(1),
    ]);
    expect(fanOutLedgerProblem(lateOutcome)).toBeNull();
    expect(validateAgentProjectFanOutTransitionV1(stopped.record, lateOutcome)).toBe('invalid-transition');

    const lateQuarantine = await parsedResealedTransition(stopped.record, [
      { ...stopped.record.items[0]!, status: 'uncertain' },
      ...stopped.record.items.slice(1),
    ]);
    expect(fanOutLedgerProblem(lateQuarantine)).toBeNull();
    expect(validateAgentProjectFanOutTransitionV1(stopped.record, lateQuarantine)).toBe('invalid-transition');
  });

  it('couples a terminal canary row atomically to its decision and stop boundary', async () => {
    const witnessed = await openAndWitness(await recordFixture(), 0);
    const strandedReview = await parsedResealedTransition(witnessed, [
      { ...witnessed.items[0]!, status: 'reviewed' },
      ...witnessed.items.slice(1),
    ]);
    expect(fanOutLedgerProblem(strandedReview)).toBeNull();
    expect(validateAgentProjectFanOutTransitionV1(witnessed, strandedReview)).toBe('invalid-transition');
    const accepted = await acceptAgentProjectFanOutCanaryV1(witnessed, NOW + 30);
    expect(accepted.ok).toBe(true);
    if (accepted.ok) expect(validateAgentProjectFanOutTransitionV1(witnessed, accepted.record)).toBe('ok');

    const pending = await recordFixture();
    const strandedSkip = await parsedResealedTransition(pending, [
      {
        ...pending.items[0]!,
        status: 'skipped',
        endedAt: NOW + 20,
        skipReason: 'Document is unavailable',
      },
      ...pending.items.slice(1),
    ]);
    expect(fanOutLedgerProblem(strandedSkip)).toBeNull();
    expect(validateAgentProjectFanOutTransitionV1(pending, strandedSkip)).toBe('invalid-transition');
    const skipped = await skipAgentProjectFanOutTargetV1(pending, {
      ordinal: 0,
      reason: 'Document is unavailable',
      endedAt: NOW + 20,
    });
    expect(skipped.ok).toBe(true);
    if (skipped.ok) expect(validateAgentProjectFanOutTransitionV1(pending, skipped.record)).toBe('ok');
  });

  it('supports the dormant running-state grammar while keeping it nonterminal', async () => {
    const opened = await reserveAndConfirm(await recordFixture(), 0, NOW + 10);
    const running = await markAgentProjectFanOutTargetRunningV1(opened, { ordinal: 0, updatedAt: NOW + 11 });
    expect(running.ok).toBe(true);
    if (running.ok) {
      expect(running.record.items[0]?.status).toBe('running');
      expect(completedAgentProjectFanOutTargetsV1(running.record)).toBe(0);
    }
  });

  it('retains an honest read-only stop boundary', async () => {
    const opened = await reserveAndConfirm(await recordFixture(), 0, NOW + 10);
    const stopped = await stopAgentProjectFanOutV1(opened, NOW + 11);
    expect(stopped.ok).toBe(true);
    if (!stopped.ok) return;
    expect(stopped.record.lifecycle).toBe('closed');
    expect(stopped.record.items.map((entry) => entry.status)).toEqual(['open', 'pending', 'pending', 'pending']);
  });

  it('completes all 24 reviewed targets at maximum accepted id and witness lengths', async () => {
    let current = await maximumRecordFixture();
    for (let ordinal = 0; ordinal < current.items.length; ordinal += 1) {
      const baseTime = NOW + 100 + ordinal * 4;
      const reserved = await reserveAgentProjectFanOutTargetV1(current, { ordinal, reservedAt: baseTime });
      if (!reserved.ok) throw new Error(`${ordinal}:${reserved.code}`);
      const opened = await confirmAgentProjectFanOutTargetOpenedV1(reserved.record, {
        ordinal,
        openedAt: baseTime + 1,
      });
      if (!opened.ok) throw new Error(`${ordinal}:${opened.code}`);
      const witnessed = await recordAgentProjectFanOutTargetOutcomeV1(opened.record, {
        ordinal,
        runKey: maxLengthId('r', ordinal),
        terminalStatus: 's'.repeat(64),
        endedAt: baseTime + 2,
      });
      if (!witnessed.ok) throw new Error(`${ordinal}:${witnessed.code}`);
      const reviewed = ordinal === 0
        ? await acceptAgentProjectFanOutCanaryV1(witnessed.record, baseTime + 3)
        : await reviewAgentProjectFanOutTargetV1(witnessed.record, { ordinal, reviewedAt: baseTime + 3 });
      if (!reviewed.ok) throw new Error(`${ordinal}:${reviewed.code}`);
      current = reviewed.record;
    }
    const serialized = serializeAgentProjectFanOutRecordV1(current);
    expect(completedAgentProjectFanOutTargetsV1(current)).toBe(24);
    expect(fanOutLedgerProblem(current)).toBeNull();
    expect(new TextEncoder().encode(serialized).byteLength).toBeLessThanOrEqual(MAX_AGENT_PROJECT_FANOUT_RECORD_BYTES);
    await expect(parseAgentProjectFanOutRecordV1(JSON.parse(serialized))).resolves.toEqual(current);
  });

  it('keeps 23 witnessed maximum multibyte skips reachable after a reviewed canary', async () => {
    let current = await maximumRecordFixture();
    const reserved = await reserveAgentProjectFanOutTargetV1(current, { ordinal: 0, reservedAt: NOW + 100 });
    if (!reserved.ok) throw new Error(reserved.code);
    const opened = await confirmAgentProjectFanOutTargetOpenedV1(reserved.record, { ordinal: 0, openedAt: NOW + 101 });
    if (!opened.ok) throw new Error(opened.code);
    const witnessed = await recordAgentProjectFanOutTargetOutcomeV1(opened.record, {
      ordinal: 0,
      runKey: maxLengthId('r', 0),
      terminalStatus: 's'.repeat(64),
      endedAt: NOW + 102,
    });
    if (!witnessed.ok) throw new Error(witnessed.code);
    const accepted = await acceptAgentProjectFanOutCanaryV1(witnessed.record, NOW + 103);
    if (!accepted.ok) throw new Error(accepted.code);
    current = accepted.record;
    for (let ordinal = 1; ordinal < current.items.length; ordinal += 1) {
      const baseTime = NOW + 103 + ordinal * 4;
      const targetReserved = await reserveAgentProjectFanOutTargetV1(current, {
        ordinal,
        reservedAt: baseTime,
      });
      if (!targetReserved.ok) throw new Error(`${ordinal}:${targetReserved.code}`);
      const targetOpened = await confirmAgentProjectFanOutTargetOpenedV1(targetReserved.record, {
        ordinal,
        openedAt: baseTime + 1,
      });
      if (!targetOpened.ok) throw new Error(`${ordinal}:${targetOpened.code}`);
      const targetWitnessed = await recordAgentProjectFanOutTargetOutcomeV1(targetOpened.record, {
        ordinal,
        runKey: maxLengthId('r', ordinal),
        terminalStatus: 's'.repeat(64),
        endedAt: baseTime + 2,
      });
      if (!targetWitnessed.ok) throw new Error(`${ordinal}:${targetWitnessed.code}`);
      const skipped = await skipAgentProjectFanOutTargetV1(targetWitnessed.record, {
        ordinal,
        reason: '世'.repeat(MAX_AGENT_PROJECT_FANOUT_SKIP_REASON_CHARS),
        endedAt: baseTime + 3,
      });
      if (!skipped.ok) throw new Error(`${ordinal}:${skipped.code}`);
      current = skipped.record;
    }
    const serialized = serializeAgentProjectFanOutRecordV1(current);
    expect(completedAgentProjectFanOutTargetsV1(current)).toBe(24);
    expect(fanOutLedgerProblem(current)).toBeNull();
    expect(new TextEncoder().encode(serialized).byteLength).toBeLessThanOrEqual(MAX_AGENT_PROJECT_FANOUT_RECORD_BYTES);
    await expect(parseAgentProjectFanOutRecordV1(JSON.parse(serialized))).resolves.toEqual(current);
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
