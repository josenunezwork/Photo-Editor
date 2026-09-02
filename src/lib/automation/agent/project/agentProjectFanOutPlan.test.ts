import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { digestCanonicalJson } from '@/lib/automation/core/index';
import {
  createAgentAssignmentRecordV1,
  setAgentAssignmentLifecycleV1,
  type AgentAssignmentRecordV1,
} from '@/lib/automation/agent/delegation/agentAssignmentRecord';
import { AGENT_AUTHORITY_PROFILES } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import {
  AGENT_PROJECT_FANOUT_PROFILE_ID_V1,
  AGENT_PROJECT_FANOUT_VERSION,
  MAX_AGENT_PROJECT_FANOUT_PLAN_BYTES,
  MAX_AGENT_PROJECT_FANOUT_RECORD_BYTES,
  MAX_AGENT_PROJECT_FANOUT_TARGETS,
  agentProjectFanOutAssignmentProblemV1,
  agentProjectFanOutProjectProblemV1,
  createAgentProjectFanOutPlanV1,
  isAgentProjectFanOutBriefMailboxStableV1,
  parseAgentProjectFanOutPlanV1,
  serializeAgentProjectFanOutPlanV1,
  type AgentProjectFanOutPlanV1,
} from './agentProjectFanOutPlan';

const ASSIGNMENT_ID = 'assignment-00000000-0000-4000-8000-000000000017';
const NOW = 1_775_000_000_000;

function documentRef(id: string): LibraryDocumentRef {
  return {
    id,
    title: `Photo ${id}`,
    width: 100,
    height: 80,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}`, fidelity: 'editable' },
    addedAt: NOW - 10,
  };
}

function project(ids: readonly string[] = ['doc-a', 'doc-b', 'doc-c']): LibraryProject {
  return {
    id: 'project-portraits',
    name: 'Portraits',
    createdAt: NOW - 100,
    updatedAt: NOW - 50,
    documents: ids.map(documentRef),
  };
}

async function assignment(
  options: Readonly<{
    readonly brief?: string;
    readonly projectId?: string;
    readonly lifecycle?: 'draft' | 'closed';
  }> = {},
): Promise<AgentAssignmentRecordV1> {
  const built = await createAgentAssignmentRecordV1({
    title: 'Portrait pass',
    brief: options.brief ?? 'Retouch each portrait consistently',
    constraints: [],
    successChecks: [],
    scope: { kind: 'project', projectId: options.projectId ?? 'project-portraits' },
  }, { now: NOW, id: ASSIGNMENT_ID });
  if (!built.ok) throw new Error(built.code);
  if (options.lifecycle !== 'closed') return built.record;
  const closed = await setAgentAssignmentLifecycleV1(built.record, { lifecycle: 'closed', now: NOW + 1 });
  if (!closed.ok) throw new Error(closed.code);
  return closed.record;
}

async function planFixture(): Promise<AgentProjectFanOutPlanV1> {
  const built = await createAgentProjectFanOutPlanV1({
    assignment: await assignment(),
    project: project(),
    documentRefIds: ['doc-a', 'doc-c'],
  }, { createdAt: NOW + 2 });
  if (!built.ok) throw new Error(built.code);
  return built.plan;
}

async function resealPlanBody(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  return {
    ...body,
    planDigest: await digestCanonicalJson(body, {
      maxDepth: 3,
      maxNodes: 96,
      maxStringCodeUnits: 4_096,
      maxUtf8Bytes: MAX_AGENT_PROJECT_FANOUT_PLAN_BYTES,
    }, { domain: 'gimpshop/agent-project-fanout/v1' }),
  };
}

describe('agent project fan-out plan', () => {
  it('cross-locks the traversal literal to ADR 0060’s canonical profile without production authority imports', () => {
    expect(AGENT_PROJECT_FANOUT_PROFILE_ID_V1).toBe('project-review-l');
    expect(MAX_AGENT_PROJECT_FANOUT_TARGETS).toBe(24);
    expect(MAX_AGENT_PROJECT_FANOUT_PLAN_BYTES).toBe(16 * 1_024);
    expect(MAX_AGENT_PROJECT_FANOUT_RECORD_BYTES).toBe(32 * 1_024);
    expect(AGENT_AUTHORITY_PROFILES[AGENT_PROJECT_FANOUT_PROFILE_ID_V1]).toEqual({
      version: 'agent-authority-profile-v1',
      id: 'project-review-l',
      surface: 'agent-run',
      maxTargets: 24,
      maxMutationsPerTarget: 4,
      proofRule: 'each-target-review',
    });
    expect(AGENT_AUTHORITY_PROFILES['project-l']).toEqual({
      version: 'agent-authority-profile-v1',
      id: 'project-l',
      surface: 'project-batch',
      maxTargets: 1_000,
      maxMutationsPerTarget: 16,
      maxMilestoneTargets: 25,
      proofRule: 'canary-target-milestones',
    });
  });

  it('builds a bounded ordered plan that stores no brief and round-trips exactly', async () => {
    const plan = await planFixture();
    expect(plan).toMatchObject({
      version: AGENT_PROJECT_FANOUT_VERSION,
      profileId: 'project-review-l',
      assignmentId: ASSIGNMENT_ID,
      projectId: 'project-portraits',
      documentRefIds: ['doc-a', 'doc-c'],
      authority: 'none',
    });
    expect(Object.prototype.hasOwnProperty.call(plan, 'brief')).toBe(false);
    expect(plan.assignmentRecordDigest).toHaveLength(64);
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan.documentRefIds)).toBe(true);
    await expect(parseAgentProjectFanOutPlanV1(JSON.parse(serializeAgentProjectFanOutPlanV1(plan)))).resolves.toEqual(plan);
  });

  it('rejects exact-key drift and a tampered digest', async () => {
    const plan = await planFixture();
    await expect(parseAgentProjectFanOutPlanV1({ ...plan, extra: true })).resolves.toBeNull();
    await expect(parseAgentProjectFanOutPlanV1({ ...plan, projectUpdatedAt: plan.projectUpdatedAt + 1 })).resolves.toBeNull();
    await expect(parseAgentProjectFanOutPlanV1({ ...plan, planDigest: '0'.repeat(64) })).resolves.toBeNull();
  });

  it('rejects a re-sealed authority value other than none', async () => {
    const plan = await planFixture();
    const { planDigest: _digest, ...body } = plan;
    const tampered = await resealPlanBody({ ...body, authority: 'granted' });
    await expect(parseAgentProjectFanOutPlanV1(tampered)).resolves.toBeNull();
  });

  it('rejects duplicate, empty, out-of-order, and over-bound target sets', async () => {
    const sourceAssignment = await assignment();
    const sourceProject = project(Array.from({ length: 25 }, (_, index) => `doc-${index}`));
    for (const ids of [[], ['doc-a', 'doc-a'], ['doc-c', 'doc-a']]) {
      const result = await createAgentProjectFanOutPlanV1({
        assignment: sourceAssignment,
        project: project(),
        documentRefIds: ids,
      }, { createdAt: NOW });
      expect(result).toMatchObject({ ok: false, code: 'invalid-targets' });
    }
    const overBound = await createAgentProjectFanOutPlanV1({
      assignment: sourceAssignment,
      project: sourceProject,
      documentRefIds: sourceProject.documents.map((entry) => entry.id),
    }, { createdAt: NOW });
    expect(overBound).toMatchObject({ ok: false, code: 'invalid-targets' });
  });

  it('requires a live project-scoped Assignment and a mailbox-stable brief', async () => {
    await expect(createAgentProjectFanOutPlanV1({
      assignment: await assignment({ lifecycle: 'closed' }),
      project: project(),
      documentRefIds: ['doc-a'],
    }, { createdAt: NOW })).resolves.toMatchObject({ ok: false, code: 'assignment-closed' });
    await expect(createAgentProjectFanOutPlanV1({
      assignment: await assignment({ projectId: 'project-other' }),
      project: project(),
      documentRefIds: ['doc-a'],
    }, { createdAt: NOW })).resolves.toMatchObject({ ok: false, code: 'assignment-scope-mismatch' });
    await expect(createAgentProjectFanOutPlanV1({
      assignment: await assignment({ brief: ' Retouch each portrait consistently ' }),
      project: project(),
      documentRefIds: ['doc-a'],
    }, { createdAt: NOW })).resolves.toMatchObject({ ok: false, code: 'assignment-brief-unstable' });
  });

  it('pins Assignment currentness without treating its digest as authority', async () => {
    const plan = await planFixture();
    const original = await assignment();
    expect(await agentProjectFanOutAssignmentProblemV1(plan, original)).toBeNull();
    expect(await agentProjectFanOutAssignmentProblemV1(plan, await assignment({ brief: 'A changed brief' })))
      .toBe('assignment-changed');
    expect(await agentProjectFanOutAssignmentProblemV1(plan, await assignment({ lifecycle: 'closed' })))
      .toBe('assignment-closed');
    expect(await agentProjectFanOutAssignmentProblemV1(plan, null)).toBe('assignment-missing');
  });

  it('detects project deletion, revision drift, removal, and reordering', async () => {
    const plan = await planFixture();
    expect(agentProjectFanOutProjectProblemV1(plan, project())).toBeNull();
    expect(agentProjectFanOutProjectProblemV1(plan, null)).toBe('project-missing');
    expect(agentProjectFanOutProjectProblemV1(plan, { ...project(), updatedAt: NOW }))
      .toBe('project-changed');
    expect(agentProjectFanOutProjectProblemV1(plan, project(['doc-a', 'doc-b'])))
      .toBe('project-targets-changed');
    expect(agentProjectFanOutProjectProblemV1(plan, project(['doc-c', 'doc-a', 'doc-b'])))
      .toBe('project-targets-changed');
  });

  it('models the real mailbox transform as an exact byte-stability predicate', () => {
    expect(isAgentProjectFanOutBriefMailboxStableV1('Retouch this portrait')).toBe(true);
    expect(isAgentProjectFanOutBriefMailboxStableV1(' Retouch this portrait')).toBe(false);
    expect(isAgentProjectFanOutBriefMailboxStableV1('Retouch this portrait ')).toBe(false);
    expect(isAgentProjectFanOutBriefMailboxStableV1('   ')).toBe(false);
  });
});
