/**
 * Agent Assignment — the durable unit above a run (ADR 0058).
 *
 * An Assignment is a named, local-only record of *a project the operator
 * handed to the agent*: a brief, its bounds, and an ordered chain of segment
 * references, where each segment is one ordinary Agent Run. It exists so a
 * multi-session piece of delegated work has an addressable object with a name
 * and a history — and for no other reason.
 *
 * ## An Assignment carries NO execution authority (ADR 0058 decision 2)
 * The schema states this as a type-level property the way the interactive-run
 * checkpoint does (`interactiveRunCheckpoint.ts` `reload.executionAuthority`):
 * a literal `executionAuthority: 'none'` member, enforced on parse, so the
 * shape cannot express a grant. An Assignment stores no proposal, no preview
 * grant, no session allowlist, no approved plan, and no reusable digest of
 * anything but itself. Starting segment N+1 goes through exactly the same
 * preflight, exact-preview, policy, and human-review path as segment 1.
 *
 * ## What a segment reference is NOT
 * A segment holds a locally minted id, two timestamps, an optional witnessed
 * run key, and a closed-grammar terminal status code. No receipt, no journal,
 * no goal text, no provider material — and a stored `runKey` is correlation
 * with run history, never a live run or an authority token.
 *
 * ## Storage posture
 * The brief and title are LOCAL-ONLY, operator-authored text persisted by
 * `agentAssignmentStore.ts` under a `gimpshop:`-prefixed `localStorage` key
 * (ADR 0058 decision 4). See that module's header for the enforceable
 * never-uploaded / never-exported / deletable list.
 */
import {
  canonicalStableJson,
  digestCanonicalJson,
  readDenseDataArray,
  readExactDataRecord,
  type CanonicalJsonBudget,
} from '@/lib/automation/core/index';
import {
  AGENT_RUN_ID_PATTERN,
  AGENT_RUN_STATUS_CODE_PATTERN,
  safeAgentRunGoalTextV1,
} from '@/lib/automation/agent/agentRunProtocol';

export const AGENT_ASSIGNMENT_VERSION = 'agent-assignment-v1' as const;

export const MAX_AGENT_ASSIGNMENT_TITLE_CHARS = 120;
/**
 * Written out literally because the composer cap lives in the eager boot-path
 * mailbox (`agentWorkspaceGoalDraft.ts`, which may not be imported from the
 * on-demand agent graph and vice versa). `agentAssignmentRecord.test.ts` pins
 * this constant equal to `AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP`.
 */
export const MAX_AGENT_ASSIGNMENT_BRIEF_CHARS = 2_000;
export const MAX_AGENT_ASSIGNMENT_CLAUSES = 8;
export const MAX_AGENT_ASSIGNMENT_CLAUSE_CHARS = 200;
export const MAX_AGENT_ASSIGNMENT_SEGMENTS = 32;
/** Canonical-JSON byte bound per record. Oversized is rejected, never truncated. */
export const MAX_AGENT_ASSIGNMENT_RECORD_BYTES = 16 * 1_024;

/** Terminal status written when a pending segment's end was never observed. */
export const AGENT_ASSIGNMENT_SEGMENT_UNWITNESSED_STATUS = 'segment-unwitnessed' as const;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const AGENT_ASSIGNMENT_ID_PATTERN = new RegExp(`^assignment-${UUID}$`);
export const AGENT_ASSIGNMENT_SEGMENT_ID_PATTERN = new RegExp(`^segment-${UUID}$`);

const HASH = /^[a-f0-9]{64}$/;
const MAX_TIME_MS = 8.64e15; // ECMAScript maximum Date time value.

export type AgentAssignmentLifecycleV1 = 'draft' | 'active' | 'parked' | 'closed';

/**
 * Correlation only, deliberately narrower than `AutomationJobTarget`. A scope
 * reference is not a source binding: it carries no attachment, no handle, no
 * witness, and grants nothing.
 */
export type AgentAssignmentScopeV1 =
  | Readonly<{ readonly kind: 'active-document' }>
  | Readonly<{ readonly kind: 'project'; readonly projectId: string }>;

export interface AgentAssignmentSegmentV1 {
  readonly segmentId: string;
  readonly startedAt: number;
  /** `null` while pending; a closed segment always carries a terminal status. */
  readonly endedAt: number | null;
  /** The workspace's run key, when witnessed. Correlation only, never authority. */
  readonly runKey: string | null;
  /** Closed status-code grammar; `null` while pending. */
  readonly terminalStatus: string | null;
}

export interface AgentAssignmentRecordV1 {
  readonly version: typeof AGENT_ASSIGNMENT_VERSION;
  readonly id: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** LOCAL-ONLY, operator-authored. */
  readonly title: string;
  /** LOCAL-ONLY, operator-authored goal text. Frozen once a segment exists. */
  readonly brief: string;
  readonly constraints: readonly string[];
  readonly successChecks: readonly string[];
  /** Frozen once a segment exists. */
  readonly scope: AgentAssignmentScopeV1;
  readonly lifecycle: AgentAssignmentLifecycleV1;
  readonly segments: readonly AgentAssignmentSegmentV1[];
  /** A parsed Assignment is a container and can never grant execution. */
  readonly executionAuthority: 'none';
  readonly recordDigest: string;
}

const RECORD_KEYS = Object.freeze([
  'version', 'id', 'createdAt', 'updatedAt', 'title', 'brief', 'constraints',
  'successChecks', 'scope', 'lifecycle', 'segments', 'executionAuthority', 'recordDigest',
]);
const RECORD_WITHOUT_DIGEST_KEYS = Object.freeze(RECORD_KEYS.slice(0, -1));
const SEGMENT_KEYS = Object.freeze(['segmentId', 'startedAt', 'endedAt', 'runKey', 'terminalStatus']);
const SCOPE_ACTIVE_DOCUMENT_KEYS = Object.freeze(['kind']);
const SCOPE_PROJECT_KEYS = Object.freeze(['kind', 'projectId']);
const LIFECYCLES = Object.freeze<AgentAssignmentLifecycleV1[]>(['draft', 'active', 'parked', 'closed']);

const ASSIGNMENT_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 5,
  maxNodes: 256,
  maxStringCodeUnits: 4_096,
  maxUtf8Bytes: MAX_AGENT_ASSIGNMENT_RECORD_BYTES,
});

type ParsedAssignmentBody = Omit<AgentAssignmentRecordV1, 'recordDigest'>;

function freeze<T>(value: T): T {
  return Object.freeze(value);
}

function integer(value: unknown, minimum: number, maximum: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum
    ? value
    : null;
}

function clauseList(value: unknown): readonly string[] | null {
  const raw = readDenseDataArray(value, MAX_AGENT_ASSIGNMENT_CLAUSES);
  if (!raw) return null;
  const clauses: string[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const clause = safeAgentRunGoalTextV1(raw[index], 1, MAX_AGENT_ASSIGNMENT_CLAUSE_CHARS);
    if (clause === null) return null;
    clauses.push(clause);
  }
  return freeze(clauses);
}

function parseScope(value: unknown): AgentAssignmentScopeV1 | null {
  const record = readExactDataRecord(value, { required: SCOPE_ACTIVE_DOCUMENT_KEYS, optional: ['projectId'] });
  if (!record) return null;
  if (record.kind === 'active-document') {
    return readExactDataRecord(value, { required: SCOPE_ACTIVE_DOCUMENT_KEYS })
      ? freeze({ kind: 'active-document' as const })
      : null;
  }
  if (record.kind === 'project') {
    if (!readExactDataRecord(value, { required: SCOPE_PROJECT_KEYS })) return null;
    const projectId = record.projectId;
    if (typeof projectId !== 'string' || !AGENT_RUN_ID_PATTERN.test(projectId)) return null;
    return freeze({ kind: 'project' as const, projectId });
  }
  return null;
}

function parseSegment(value: unknown): AgentAssignmentSegmentV1 | null {
  const record = readExactDataRecord(value, { required: SEGMENT_KEYS });
  if (!record) return null;
  const segmentId = typeof record.segmentId === 'string' && AGENT_ASSIGNMENT_SEGMENT_ID_PATTERN.test(record.segmentId)
    ? record.segmentId
    : null;
  const startedAt = integer(record.startedAt, 0, MAX_TIME_MS);
  if (segmentId === null || startedAt === null) return null;
  const endedAt = record.endedAt === null ? null : integer(record.endedAt, startedAt, MAX_TIME_MS);
  if (endedAt === null && record.endedAt !== null) return null;
  const runKey = record.runKey === null
    ? null
    : typeof record.runKey === 'string' && AGENT_RUN_ID_PATTERN.test(record.runKey)
      ? record.runKey
      : undefined;
  if (runKey === undefined) return null;
  const terminalStatus = record.terminalStatus === null
    ? null
    : typeof record.terminalStatus === 'string' && AGENT_RUN_STATUS_CODE_PATTERN.test(record.terminalStatus)
      ? record.terminalStatus
      : undefined;
  if (terminalStatus === undefined) return null;
  // Pending means "we have not seen how this run ends": nothing terminal may
  // be attached yet. A closed segment must say how it ended.
  if (endedAt === null && (terminalStatus !== null || runKey !== null)) return null;
  if (endedAt !== null && terminalStatus === null) return null;
  return freeze({ segmentId, startedAt, endedAt, runKey, terminalStatus });
}

async function assignmentDigest(body: ParsedAssignmentBody): Promise<string> {
  return digestCanonicalJson(body, ASSIGNMENT_BUDGET, { domain: 'gimpshop/agent-assignment/v1' });
}

function parseAssignmentBody(value: unknown): ParsedAssignmentBody | null {
  const record = readExactDataRecord(value, { required: RECORD_WITHOUT_DIGEST_KEYS });
  if (!record) return null;
  if (record.version !== AGENT_ASSIGNMENT_VERSION) return null;
  const id = typeof record.id === 'string' && AGENT_ASSIGNMENT_ID_PATTERN.test(record.id) ? record.id : null;
  const createdAt = integer(record.createdAt, 0, MAX_TIME_MS);
  if (id === null || createdAt === null) return null;
  const updatedAt = integer(record.updatedAt, createdAt, MAX_TIME_MS);
  const title = safeAgentRunGoalTextV1(record.title, 1, MAX_AGENT_ASSIGNMENT_TITLE_CHARS);
  const brief = safeAgentRunGoalTextV1(record.brief, 1, MAX_AGENT_ASSIGNMENT_BRIEF_CHARS);
  const constraints = clauseList(record.constraints);
  const successChecks = clauseList(record.successChecks);
  const scope = parseScope(record.scope);
  const lifecycle = typeof record.lifecycle === 'string'
    && (LIFECYCLES as readonly string[]).includes(record.lifecycle)
    ? (record.lifecycle as AgentAssignmentLifecycleV1)
    : null;
  if (updatedAt === null || title === null || brief === null || constraints === null
    || successChecks === null || scope === null || lifecycle === null) return null;
  // The authority literal, enforced rather than merely typed (ADR 0058
  // decision 2). Any other value means the record is not an Assignment. The
  // narrowed value flows into the body below so this guard is the single
  // point of refusal — the digest seal alone must never be what stands
  // between a tampered `executionAuthority` and a parsed record.
  const executionAuthority = record.executionAuthority;
  if (executionAuthority !== 'none') return null;
  const rawSegments = readDenseDataArray(record.segments, MAX_AGENT_ASSIGNMENT_SEGMENTS);
  if (!rawSegments) return null;
  const segments: AgentAssignmentSegmentV1[] = [];
  const seenSegmentIds = new Set<string>();
  for (let index = 0; index < rawSegments.length; index += 1) {
    const segment = parseSegment(rawSegments[index]);
    if (!segment || seenSegmentIds.has(segment.segmentId)) return null;
    // At most one pending segment, and it must be last (the checkpoint
    // journal's uncertainty-is-terminal discipline, transposed).
    if (segment.endedAt === null && index !== rawSegments.length - 1) return null;
    seenSegmentIds.add(segment.segmentId);
    segments.push(segment);
  }
  const pending = segments.length > 0 && segments[segments.length - 1]!.endedAt === null;
  // A pending segment is a run believed live in the workspace; only an
  // `active` Assignment may claim one. A draft has never started a segment.
  if (pending && lifecycle !== 'active') return null;
  if (lifecycle === 'draft' && segments.length !== 0) return null;
  const body: ParsedAssignmentBody = freeze({
    version: AGENT_ASSIGNMENT_VERSION,
    id,
    createdAt,
    updatedAt,
    title,
    brief,
    constraints,
    successChecks,
    scope,
    lifecycle,
    segments: freeze(segments),
    executionAuthority,
  });
  try {
    canonicalStableJson(body, ASSIGNMENT_BUDGET);
  } catch {
    return null;
  }
  return body;
}

/** Parses and integrity-checks an untrusted persisted Assignment. */
export async function parseAgentAssignmentRecordV1(value: unknown): Promise<AgentAssignmentRecordV1 | null> {
  try {
    const input = readExactDataRecord(value, { required: RECORD_KEYS });
    if (!input) return null;
    const bodyInput: Record<string, unknown> = {};
    for (let index = 0; index < RECORD_WITHOUT_DIGEST_KEYS.length; index += 1) {
      const key = RECORD_WITHOUT_DIGEST_KEYS[index]!;
      bodyInput[key] = input[key];
    }
    const body = parseAssignmentBody(bodyInput);
    const claimedDigest = typeof input.recordDigest === 'string' && HASH.test(input.recordDigest)
      ? input.recordDigest
      : null;
    if (!body || !claimedDigest || await assignmentDigest(body) !== claimedDigest) return null;
    return freeze({ ...body, recordDigest: claimedDigest });
  } catch {
    return null;
  }
}

/** Canonical storage bytes for one record. */
export function serializeAgentAssignmentRecordV1(record: AgentAssignmentRecordV1): string {
  return canonicalStableJson(record, ASSIGNMENT_BUDGET);
}

export type AgentAssignmentBuildResultV1 =
  | Readonly<{ readonly ok: true; readonly record: AgentAssignmentRecordV1 }>
  | Readonly<{
      readonly ok: false;
      readonly code: 'invalid-input' | 'record-oversized' | 'segment-limit' | 'lifecycle-terminal' | 'segment-not-pending';
    }>;

function buildFailure(code: Extract<AgentAssignmentBuildResultV1, { ok: false }>['code']): AgentAssignmentBuildResultV1 {
  return freeze({ ok: false as const, code });
}

async function sealBody(candidate: Record<string, unknown>): Promise<AgentAssignmentBuildResultV1> {
  const body = parseAssignmentBody(candidate);
  if (!body) {
    // Distinguish the one non-shape failure a well-formed caller can hit: a
    // record whose operator text alone exceeds the canonical byte budget.
    try {
      canonicalStableJson(candidate, ASSIGNMENT_BUDGET);
    } catch {
      return buildFailure('record-oversized');
    }
    return buildFailure('invalid-input');
  }
  const record = freeze({ ...body, recordDigest: await assignmentDigest(body) });
  return freeze({ ok: true as const, record });
}

function mintUuid(): string {
  return globalThis.crypto.randomUUID();
}

export interface CreateAgentAssignmentInputV1 {
  readonly title: string;
  readonly brief: string;
  readonly constraints: readonly string[];
  readonly successChecks: readonly string[];
  readonly scope: AgentAssignmentScopeV1;
}

/** Builds a fresh `draft` Assignment with no segments. */
export async function createAgentAssignmentRecordV1(
  input: CreateAgentAssignmentInputV1,
  options: Readonly<{ readonly now: number; readonly id?: string }>,
): Promise<AgentAssignmentBuildResultV1> {
  return sealBody({
    version: AGENT_ASSIGNMENT_VERSION,
    id: options.id ?? `assignment-${mintUuid()}`,
    createdAt: options.now,
    updatedAt: options.now,
    title: input.title,
    brief: input.brief,
    constraints: input.constraints,
    successChecks: input.successChecks,
    scope: input.scope,
    lifecycle: 'draft',
    segments: [],
    executionAuthority: 'none',
  });
}

function segmentAsPlain(segment: AgentAssignmentSegmentV1): Record<string, unknown> {
  return {
    segmentId: segment.segmentId,
    startedAt: segment.startedAt,
    endedAt: segment.endedAt,
    runKey: segment.runKey,
    terminalStatus: segment.terminalStatus,
  };
}

function recordAsPlain(record: AgentAssignmentRecordV1): Record<string, unknown> {
  return {
    version: record.version,
    id: record.id,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    title: record.title,
    brief: record.brief,
    constraints: [...record.constraints],
    successChecks: [...record.successChecks],
    scope: record.scope.kind === 'project'
      ? { kind: 'project', projectId: record.scope.projectId }
      : { kind: 'active-document' },
    lifecycle: record.lifecycle,
    segments: record.segments.map(segmentAsPlain),
    executionAuthority: 'none',
  };
}

/**
 * Sweeps a stale pending segment closed as `segment-unwitnessed` — honest
 * bookkeeping for "the tab closed and we never saw how it ended". Never
 * invents a success or a failure.
 */
function sweptSegments(record: AgentAssignmentRecordV1, now: number): Record<string, unknown>[] {
  return record.segments.map((segment) => {
    if (segment.endedAt !== null) return segmentAsPlain(segment);
    return {
      ...segmentAsPlain(segment),
      endedAt: Math.max(now, segment.startedAt),
      terminalStatus: AGENT_ASSIGNMENT_SEGMENT_UNWITNESSED_STATUS,
    };
  });
}

/**
 * Appends a new pending segment and activates the Assignment. A prior pending
 * segment is first swept closed as `segment-unwitnessed`.
 */
export async function appendPendingAgentAssignmentSegmentV1(
  record: AgentAssignmentRecordV1,
  options: Readonly<{ readonly now: number; readonly segmentId?: string }>,
): Promise<AgentAssignmentBuildResultV1> {
  if (record.lifecycle === 'closed') return buildFailure('lifecycle-terminal');
  if (record.segments.length >= MAX_AGENT_ASSIGNMENT_SEGMENTS) return buildFailure('segment-limit');
  const segments = sweptSegments(record, options.now);
  segments.push({
    segmentId: options.segmentId ?? `segment-${mintUuid()}`,
    startedAt: options.now,
    endedAt: null,
    runKey: null,
    terminalStatus: null,
  });
  return sealBody({
    ...recordAsPlain(record),
    lifecycle: 'active',
    segments,
    updatedAt: Math.max(options.now, record.updatedAt),
  });
}

/** Closes the pending segment with a witnessed outcome. Lifecycle is unchanged. */
export async function closePendingAgentAssignmentSegmentV1(
  record: AgentAssignmentRecordV1,
  input: Readonly<{
    readonly segmentId: string;
    readonly runKey: string | null;
    readonly terminalStatus: string;
    readonly endedAt: number;
  }>,
): Promise<AgentAssignmentBuildResultV1> {
  const last = record.segments[record.segments.length - 1];
  if (!last || last.endedAt !== null || last.segmentId !== input.segmentId) {
    return buildFailure('segment-not-pending');
  }
  const segments = record.segments.map(segmentAsPlain);
  segments[segments.length - 1] = {
    segmentId: last.segmentId,
    startedAt: last.startedAt,
    endedAt: input.endedAt,
    runKey: input.runKey,
    terminalStatus: input.terminalStatus,
  };
  return sealBody({
    ...recordAsPlain(record),
    segments,
    updatedAt: Math.max(input.endedAt, record.updatedAt),
  });
}

/**
 * The lifecycle table (ADR 0058; `closed` is terminal on purpose — a
 * reopenable terminal state would make segment accounting non-monotonic).
 * Re-delegating a closed Assignment creates a new one.
 */
export function canAgentAssignmentLifecycleTransitionV1(
  from: AgentAssignmentLifecycleV1,
  to: AgentAssignmentLifecycleV1,
): boolean {
  switch (from) {
    case 'draft': return to === 'active' || to === 'closed';
    case 'active': return to === 'parked' || to === 'closed';
    case 'parked': return to === 'active' || to === 'closed';
    case 'closed': return false;
  }
}

/**
 * Applies an operator lifecycle gesture. Leaving `active` sweeps a pending
 * segment closed as `segment-unwitnessed` so the record never claims a live
 * run it cannot see.
 */
export async function setAgentAssignmentLifecycleV1(
  record: AgentAssignmentRecordV1,
  options: Readonly<{ readonly lifecycle: AgentAssignmentLifecycleV1; readonly now: number }>,
): Promise<AgentAssignmentBuildResultV1> {
  if (!canAgentAssignmentLifecycleTransitionV1(record.lifecycle, options.lifecycle)) {
    return buildFailure(record.lifecycle === 'closed' ? 'lifecycle-terminal' : 'invalid-input');
  }
  return sealBody({
    ...recordAsPlain(record),
    lifecycle: options.lifecycle,
    segments: options.lifecycle === 'active'
      ? record.segments.map(segmentAsPlain)
      : sweptSegments(record, options.now),
    updatedAt: Math.max(options.now, record.updatedAt),
  });
}

function sameScope(a: AgentAssignmentScopeV1, b: AgentAssignmentScopeV1): boolean {
  if (a.kind === 'active-document') return b.kind === 'active-document';
  return b.kind === 'project' && a.projectId === b.projectId;
}

/**
 * Validates that `next` is a legal successor of `prior`. Both must already be
 * parsed records; this checks only the cross-version invariants:
 *
 * - identity (`id`, `createdAt`, `version`) never changes and `updatedAt`
 *   never goes backwards;
 * - the lifecycle moves by the transition table or not at all;
 * - `brief` and `scope` are frozen once a segment exists — an Assignment whose
 *   brief changes mid-chain would turn its earlier segments into evidence for
 *   a different task;
 * - segments are append-only: every prior `segmentId` is preserved at its
 *   index, a closed prior segment is byte-identical, and a prior pending
 *   segment may only close (its `segmentId` and `startedAt` never change).
 */
export function validateAgentAssignmentUpdateV1(
  prior: AgentAssignmentRecordV1,
  next: AgentAssignmentRecordV1,
): 'ok' | 'invalid-transition' {
  if (next.version !== prior.version || next.id !== prior.id || next.createdAt !== prior.createdAt) {
    return 'invalid-transition';
  }
  if (next.updatedAt < prior.updatedAt) return 'invalid-transition';
  if (next.lifecycle !== prior.lifecycle
    && !canAgentAssignmentLifecycleTransitionV1(prior.lifecycle, next.lifecycle)) {
    return 'invalid-transition';
  }
  if (prior.segments.length > 0 && (next.brief !== prior.brief || !sameScope(next.scope, prior.scope))) {
    return 'invalid-transition';
  }
  if (next.segments.length < prior.segments.length) return 'invalid-transition';
  for (let index = 0; index < prior.segments.length; index += 1) {
    const before = prior.segments[index]!;
    const after = next.segments[index]!;
    if (after.segmentId !== before.segmentId || after.startedAt !== before.startedAt) {
      return 'invalid-transition';
    }
    if (before.endedAt !== null && (after.endedAt !== before.endedAt
      || after.runKey !== before.runKey || after.terminalStatus !== before.terminalStatus)) {
      return 'invalid-transition';
    }
  }
  return 'ok';
}
