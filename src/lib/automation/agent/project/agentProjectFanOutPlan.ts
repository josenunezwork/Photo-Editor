/**
 * AX17 — the zero-authority plan for per-document interactive project review.
 *
 * The plan is traversal metadata, never consent. It names the confirmed
 * ADR 0060 policy description (`project-review-l`), pins one local Assignment
 * and one exact project revision, and carries only ordered document-reference
 * ids. The operator-authored brief remains in the Assignment and is re-read
 * before every target; its record digest prevents the goal or scope changing
 * underneath a traversal.
 *
 * Nothing here starts a run, opens a document, serializes a target list to a
 * provider, or grants authority. `authority: 'none'` is enforced on parse.
 */
import type { LibraryProject } from '@/lib/library/types';
import {
  canonicalStableJson,
  digestCanonicalJson,
  readDenseDataArray,
  readExactDataRecord,
  type CanonicalJsonBudget,
} from '@/lib/automation/core/index';
import {
  AGENT_ASSIGNMENT_ID_PATTERN,
  MAX_AGENT_ASSIGNMENT_BRIEF_CHARS,
  parseAgentAssignmentRecordV1,
  type AgentAssignmentRecordV1,
} from '@/lib/automation/agent/delegation/agentAssignmentRecord';
import { AGENT_RUN_ID_PATTERN } from '@/lib/automation/agent/agentRunProtocol';

export const AGENT_PROJECT_FANOUT_VERSION = 'agent-project-fanout-v1' as const;
export const AGENT_PROJECT_FANOUT_PROFILE_ID_V1 = 'project-review-l' as const;
export const MAX_AGENT_PROJECT_FANOUT_TARGETS = 24;
export const MAX_AGENT_PROJECT_FANOUT_PLAN_BYTES = 16 * 1_024;
export const MAX_AGENT_PROJECT_FANOUT_RECORD_BYTES = 32 * 1_024;

const HASH = /^[a-f0-9]{64}$/;
const MAX_TIME_MS = 8.64e15;

export interface AgentProjectFanOutPlanV1 {
  readonly version: typeof AGENT_PROJECT_FANOUT_VERSION;
  /** Wire-only policy description. It is not consent or a grant. */
  readonly profileId: typeof AGENT_PROJECT_FANOUT_PROFILE_ID_V1;
  readonly assignmentId: string;
  /** Correlation/currentness only; never accepted as authority. */
  readonly assignmentRecordDigest: string;
  readonly projectId: string;
  readonly projectUpdatedAt: number;
  readonly documentRefIds: readonly string[];
  readonly createdAt: number;
  /** A parsed fan-out plan can never grant execution. */
  readonly authority: 'none';
  readonly planDigest: string;
}

const PLAN_KEYS = Object.freeze([
  'version',
  'profileId',
  'assignmentId',
  'assignmentRecordDigest',
  'projectId',
  'projectUpdatedAt',
  'documentRefIds',
  'createdAt',
  'authority',
  'planDigest',
]);
const PLAN_WITHOUT_DIGEST_KEYS = Object.freeze(PLAN_KEYS.slice(0, -1));

const PLAN_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 3,
  maxNodes: 96,
  maxStringCodeUnits: 4_096,
  maxUtf8Bytes: MAX_AGENT_PROJECT_FANOUT_PLAN_BYTES,
});

type AgentProjectFanOutPlanBodyV1 = Omit<AgentProjectFanOutPlanV1, 'planDigest'>;

function freeze<T>(value: T): T {
  return Object.freeze(value);
}

function safeInteger(value: unknown, minimum: number, maximum: number): number | null {
  return typeof value === 'number'
    && Number.isSafeInteger(value)
    && value >= minimum
    && value <= maximum
    ? value
    : null;
}

function safeId(value: unknown): string | null {
  return typeof value === 'string' && AGENT_RUN_ID_PATTERN.test(value) ? value : null;
}

function parseDocumentRefIds(value: unknown): readonly string[] | null {
  const raw = readDenseDataArray(value, MAX_AGENT_PROJECT_FANOUT_TARGETS);
  if (!raw || raw.length === 0) return null;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const id = safeId(raw[index]);
    if (id === null || seen.has(id)) return null;
    seen.add(id);
    ids.push(id);
  }
  return freeze(ids);
}

/** The real eager mailbox's trim/slice transform must be byte-stable. */
export function isAgentProjectFanOutBriefMailboxStableV1(brief: string): boolean {
  return brief.length > 0
    && brief.length <= MAX_AGENT_ASSIGNMENT_BRIEF_CHARS
    && brief === brief.trim().slice(0, MAX_AGENT_ASSIGNMENT_BRIEF_CHARS);
}

function isOrderPreservingSubset(candidate: readonly string[], orderedProjectIds: readonly string[]): boolean {
  let cursor = 0;
  for (let index = 0; index < orderedProjectIds.length && cursor < candidate.length; index += 1) {
    if (orderedProjectIds[index] === candidate[cursor]) cursor += 1;
  }
  return cursor === candidate.length;
}

export type AgentProjectFanOutProjectProblemV1 =
  | 'project-missing'
  | 'project-changed'
  | 'project-targets-changed';

/** Project-currency check transposed without importing the Jobs coordinator. */
export function agentProjectFanOutProjectProblemV1(
  plan: Pick<AgentProjectFanOutPlanV1, 'projectId' | 'projectUpdatedAt' | 'documentRefIds'>,
  project: LibraryProject | null,
): AgentProjectFanOutProjectProblemV1 | null {
  if (!project || project.id !== plan.projectId) return 'project-missing';
  if (project.updatedAt !== plan.projectUpdatedAt) return 'project-changed';
  const orderedIds = project.documents.map((documentRef) => documentRef.id);
  return isOrderPreservingSubset(plan.documentRefIds, orderedIds) ? null : 'project-targets-changed';
}

export type AgentProjectFanOutAssignmentProblemV1 =
  | 'assignment-missing'
  | 'assignment-closed'
  | 'assignment-changed'
  | 'assignment-scope-mismatch'
  | 'assignment-brief-unstable';

/** Re-checks the source Assignment before every target opens. */
export async function agentProjectFanOutAssignmentProblemV1(
  plan: Pick<AgentProjectFanOutPlanV1, 'assignmentId' | 'assignmentRecordDigest' | 'projectId'>,
  assignment: AgentAssignmentRecordV1 | null,
): Promise<AgentProjectFanOutAssignmentProblemV1 | null> {
  if (!assignment) return 'assignment-missing';
  const parsed = await parseAgentAssignmentRecordV1(assignment);
  if (!parsed || parsed.id !== plan.assignmentId) return 'assignment-missing';
  if (parsed.lifecycle === 'closed') return 'assignment-closed';
  if (parsed.recordDigest !== plan.assignmentRecordDigest) return 'assignment-changed';
  if (parsed.scope.kind !== 'project' || parsed.scope.projectId !== plan.projectId) {
    return 'assignment-scope-mismatch';
  }
  return isAgentProjectFanOutBriefMailboxStableV1(parsed.brief)
    ? null
    : 'assignment-brief-unstable';
}

function parsePlanBody(value: unknown): AgentProjectFanOutPlanBodyV1 | null {
  const record = readExactDataRecord(value, { required: PLAN_WITHOUT_DIGEST_KEYS });
  if (!record
    || record.version !== AGENT_PROJECT_FANOUT_VERSION
    || record.profileId !== AGENT_PROJECT_FANOUT_PROFILE_ID_V1) return null;
  const authority = record.authority;
  if (authority !== 'none') return null;
  const assignmentId = typeof record.assignmentId === 'string'
    && AGENT_ASSIGNMENT_ID_PATTERN.test(record.assignmentId)
    ? record.assignmentId
    : null;
  const assignmentRecordDigest = typeof record.assignmentRecordDigest === 'string'
    && HASH.test(record.assignmentRecordDigest)
    ? record.assignmentRecordDigest
    : null;
  const projectId = safeId(record.projectId);
  const projectUpdatedAt = safeInteger(record.projectUpdatedAt, 0, MAX_TIME_MS);
  const documentRefIds = parseDocumentRefIds(record.documentRefIds);
  const createdAt = safeInteger(record.createdAt, 0, MAX_TIME_MS);
  if (!assignmentId || !assignmentRecordDigest || !projectId
    || projectUpdatedAt === null || !documentRefIds || createdAt === null) return null;
  const body = freeze({
    version: AGENT_PROJECT_FANOUT_VERSION,
    profileId: AGENT_PROJECT_FANOUT_PROFILE_ID_V1,
    assignmentId,
    assignmentRecordDigest,
    projectId,
    projectUpdatedAt,
    documentRefIds,
    createdAt,
    authority: authority as 'none',
  });
  try {
    canonicalStableJson(body, PLAN_BUDGET);
  } catch {
    return null;
  }
  return body;
}

async function planDigest(body: AgentProjectFanOutPlanBodyV1): Promise<string> {
  return digestCanonicalJson(body, PLAN_BUDGET, { domain: 'gimpshop/agent-project-fanout/v1' });
}

/** Strict exact-key, digest-checked decode of persisted traversal metadata. */
export async function parseAgentProjectFanOutPlanV1(value: unknown): Promise<AgentProjectFanOutPlanV1 | null> {
  try {
    const record = readExactDataRecord(value, { required: PLAN_KEYS });
    if (!record) return null;
    const bodyInput: Record<string, unknown> = {};
    for (const key of PLAN_WITHOUT_DIGEST_KEYS) bodyInput[key] = record[key];
    const body = parsePlanBody(bodyInput);
    const claimedDigest = typeof record.planDigest === 'string' && HASH.test(record.planDigest)
      ? record.planDigest
      : null;
    if (!body || !claimedDigest || await planDigest(body) !== claimedDigest) return null;
    return freeze({ ...body, planDigest: claimedDigest });
  } catch {
    return null;
  }
}

export function serializeAgentProjectFanOutPlanV1(plan: AgentProjectFanOutPlanV1): string {
  return canonicalStableJson(plan, PLAN_BUDGET);
}

export type CreateAgentProjectFanOutPlanResultV1 =
  | Readonly<{ readonly ok: true; readonly plan: AgentProjectFanOutPlanV1 }>
  | Readonly<{
      readonly ok: false;
      readonly code:
        | 'invalid-assignment'
        | 'assignment-closed'
        | 'assignment-scope-mismatch'
        | 'assignment-brief-unstable'
        | 'invalid-project'
        | 'invalid-targets'
        | 'record-oversized';
    }>;

function failure(code: Extract<CreateAgentProjectFanOutPlanResultV1, { ok: false }>['code']): CreateAgentProjectFanOutPlanResultV1 {
  return freeze({ ok: false as const, code });
}

export async function createAgentProjectFanOutPlanV1(
  input: Readonly<{
    readonly assignment: AgentAssignmentRecordV1;
    readonly project: LibraryProject;
    readonly documentRefIds: readonly string[];
  }>,
  options: Readonly<{ readonly createdAt: number }>,
): Promise<CreateAgentProjectFanOutPlanResultV1> {
  const assignment = await parseAgentAssignmentRecordV1(input.assignment);
  if (!assignment) return failure('invalid-assignment');
  if (assignment.lifecycle === 'closed') return failure('assignment-closed');
  if (assignment.scope.kind !== 'project' || assignment.scope.projectId !== input.project.id) {
    return failure('assignment-scope-mismatch');
  }
  if (!isAgentProjectFanOutBriefMailboxStableV1(assignment.brief)) {
    return failure('assignment-brief-unstable');
  }
  const candidateIds = parseDocumentRefIds(input.documentRefIds);
  const projectUpdatedAt = safeInteger(input.project.updatedAt, 0, MAX_TIME_MS);
  const createdAt = safeInteger(options.createdAt, 0, MAX_TIME_MS);
  if (!safeId(input.project.id) || projectUpdatedAt === null || createdAt === null) {
    return failure('invalid-project');
  }
  if (!candidateIds || agentProjectFanOutProjectProblemV1({
    projectId: input.project.id,
    projectUpdatedAt,
    documentRefIds: candidateIds,
  }, input.project) !== null) return failure('invalid-targets');
  const body = parsePlanBody({
    version: AGENT_PROJECT_FANOUT_VERSION,
    profileId: AGENT_PROJECT_FANOUT_PROFILE_ID_V1,
    assignmentId: assignment.id,
    assignmentRecordDigest: assignment.recordDigest,
    projectId: input.project.id,
    projectUpdatedAt,
    documentRefIds: candidateIds,
    createdAt,
    authority: 'none',
  });
  if (!body) {
    try {
      canonicalStableJson(input, PLAN_BUDGET);
    } catch {
      return failure('record-oversized');
    }
    return failure('invalid-targets');
  }
  const plan = freeze({ ...body, planDigest: await planDigest(body) });
  return freeze({ ok: true as const, plan });
}
