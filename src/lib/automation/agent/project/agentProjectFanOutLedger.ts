/**
 * AX17 — durable, canary-first per-target review ledger.
 *
 * The ledger is local metadata with literal `authority: 'none'`. A witnessed
 * Agent Run outcome lands in `awaiting-review`; only a separate human decision
 * moves the row to terminal `reviewed`. That separation is load-bearing:
 * bookkeeping can never silently replace ADR 0060's per-target review.
 */
import {
  canonicalStableJson,
  digestCanonicalJson,
  readDenseDataArray,
  readExactDataRecord,
  type CanonicalJsonBudget,
} from '@/lib/automation/core/index';
import { inspectPortableStringSafety } from '@/lib/automation/core/planningGoalSafety';
import { AGENT_RUN_ID_PATTERN, AGENT_RUN_STATUS_CODE_PATTERN, safeAgentRunGoalTextV1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_PROJECT_FANOUT_VERSION,
  MAX_AGENT_PROJECT_FANOUT_RECORD_BYTES,
  parseAgentProjectFanOutPlanV1,
  type AgentProjectFanOutPlanV1,
} from './agentProjectFanOutPlan';

export const MAX_AGENT_PROJECT_FANOUT_SKIP_REASON_CHARS = 200;
export const MAX_AGENT_PROJECT_FANOUT_LEDGER_STRING_CODE_UNITS = 16 * 1_024;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const AGENT_PROJECT_FANOUT_ID_PATTERN = new RegExp(`^fanout-${UUID}$`);
const HASH = /^[a-f0-9]{64}$/;
const MAX_TIME_MS = 8.64e15;

export type AgentProjectFanOutItemStatusV1 =
  | 'pending'
  | 'reserved'
  | 'open'
  | 'running'
  | 'awaiting-review'
  | 'reviewed'
  | 'skipped'
  | 'uncertain';

export interface AgentProjectFanOutItemV1 {
  readonly ordinal: number;
  readonly documentRefId: string;
  readonly status: AgentProjectFanOutItemStatusV1;
  readonly openedAt: number | null;
  readonly endedAt: number | null;
  readonly runKey: string | null;
  readonly terminalStatus: string | null;
  readonly skipReason: string | null;
}

export type AgentProjectFanOutCanaryDecisionV1 = 'pending' | 'accepted' | 'rejected';
export type AgentProjectFanOutLifecycleV1 = 'active' | 'parked' | 'closed';

export interface AgentProjectFanOutRecordV1 {
  readonly version: typeof AGENT_PROJECT_FANOUT_VERSION;
  readonly id: string;
  readonly plan: AgentProjectFanOutPlanV1;
  readonly canaryDecision: AgentProjectFanOutCanaryDecisionV1;
  readonly lifecycle: AgentProjectFanOutLifecycleV1;
  readonly items: readonly AgentProjectFanOutItemV1[];
  readonly updatedAt: number;
  /** A parsed ledger is metadata only and can never grant execution. */
  readonly authority: 'none';
  readonly recordDigest: string;
}

const ITEM_KEYS = Object.freeze([
  'ordinal', 'documentRefId', 'status', 'openedAt', 'endedAt', 'runKey', 'terminalStatus', 'skipReason',
]);
const RECORD_KEYS = Object.freeze([
  'version', 'id', 'plan', 'canaryDecision', 'lifecycle', 'items', 'updatedAt', 'authority', 'recordDigest',
]);
const RECORD_WITHOUT_DIGEST_KEYS = Object.freeze(RECORD_KEYS.slice(0, -1));
const ITEM_STATUSES = Object.freeze<AgentProjectFanOutItemStatusV1[]>([
  'pending', 'reserved', 'open', 'running', 'awaiting-review', 'reviewed', 'skipped', 'uncertain',
]);
const CANARY_DECISIONS = Object.freeze<AgentProjectFanOutCanaryDecisionV1[]>([
  'pending', 'accepted', 'rejected',
]);
const LIFECYCLES = Object.freeze<AgentProjectFanOutLifecycleV1[]>(['active', 'parked', 'closed']);
const TERMINAL_STATUSES = new Set<AgentProjectFanOutItemStatusV1>(['reviewed', 'skipped']);
const LIVE_STATUSES = new Set<AgentProjectFanOutItemStatusV1>([
  'reserved', 'open', 'running', 'awaiting-review',
]);

const LEDGER_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 5,
  maxNodes: 512,
  maxStringCodeUnits: MAX_AGENT_PROJECT_FANOUT_LEDGER_STRING_CODE_UNITS,
  maxUtf8Bytes: MAX_AGENT_PROJECT_FANOUT_RECORD_BYTES,
});

type AgentProjectFanOutRecordBodyV1 = Omit<AgentProjectFanOutRecordV1, 'recordDigest'>;

export const AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1 = Object.freeze({
  itemCount: 'Fan-out item count does not match the plan.',
  itemOrder: 'Fan-out item ordinal or document reference does not match the plan.',
  itemFields: 'Fan-out item fields do not match the item status.',
  multipleLive: 'Fan-out ledger has more than one live target.',
  livePosition: 'Fan-out live target is not at the first incomplete ordinal.',
  multipleUncertain: 'Fan-out ledger has more than one uncertain target.',
  uncertainPosition: 'Fan-out uncertain target is not at the first incomplete ordinal.',
  terminalPrefix: 'Fan-out terminal prefix is not contiguous.',
  pendingSuffix: 'Fan-out has activity after the first incomplete ordinal.',
  canaryGate: 'Fan-out activity after the canary requires explicit canary acceptance.',
  canaryAcceptedEarly: 'The canary cannot be accepted before its result is explicitly reviewed.',
  canaryRejectedEarly: 'The canary cannot be rejected before a reviewable result exists.',
  rejectedLifecycle: 'A rejected canary requires a closed fan-out.',
} as const);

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

function safeTime(value: unknown, minimum = 0): number | null {
  return safeInteger(value, minimum, MAX_TIME_MS);
}

function safeSkipReason(value: unknown): string | null {
  const reason = safeAgentRunGoalTextV1(value, 1, MAX_AGENT_PROJECT_FANOUT_SKIP_REASON_CHARS);
  if (reason === null || reason !== reason.trim()) return null;
  return inspectPortableStringSafety(reason, MAX_AGENT_PROJECT_FANOUT_SKIP_REASON_CHARS).safe
    ? reason
    : null;
}

function parseNullableTime(value: unknown, minimum = 0): number | null | undefined {
  if (value === null) return null;
  const parsed = safeTime(value, minimum);
  return parsed === null ? undefined : parsed;
}

function parseNullableId(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === 'string' && AGENT_RUN_ID_PATTERN.test(value) ? value : undefined;
}

function parseNullableStatusCode(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === 'string' && AGENT_RUN_STATUS_CODE_PATTERN.test(value) ? value : undefined;
}

function parseItem(value: unknown): AgentProjectFanOutItemV1 | null {
  const record = readExactDataRecord(value, { required: ITEM_KEYS });
  if (!record) return null;
  const ordinal = safeInteger(record.ordinal, 0, 23);
  const documentRefId = typeof record.documentRefId === 'string' && AGENT_RUN_ID_PATTERN.test(record.documentRefId)
    ? record.documentRefId
    : null;
  const status = typeof record.status === 'string'
    && (ITEM_STATUSES as readonly string[]).includes(record.status)
    ? record.status as AgentProjectFanOutItemStatusV1
    : null;
  const openedAt = parseNullableTime(record.openedAt);
  const endedAt = parseNullableTime(record.endedAt, typeof openedAt === 'number' ? openedAt : 0);
  const runKey = parseNullableId(record.runKey);
  const terminalStatus = parseNullableStatusCode(record.terminalStatus);
  const skipReason = record.skipReason === null ? null : safeSkipReason(record.skipReason) ?? undefined;
  if (ordinal === null || documentRefId === null || status === null
    || openedAt === undefined || endedAt === undefined || runKey === undefined
    || terminalStatus === undefined || skipReason === undefined) return null;
  return freeze({ ordinal, documentRefId, status, openedAt, endedAt, runKey, terminalStatus, skipReason });
}

function itemFieldsAreValid(item: AgentProjectFanOutItemV1): boolean {
  switch (item.status) {
    case 'pending':
    case 'reserved':
      return item.openedAt === null && item.endedAt === null && item.runKey === null
        && item.terminalStatus === null && item.skipReason === null;
    case 'open':
    case 'running':
      return item.openedAt !== null && item.endedAt === null && item.runKey === null
        && item.terminalStatus === null && item.skipReason === null;
    case 'uncertain':
      return item.endedAt === null && item.runKey === null
        && item.terminalStatus === null && item.skipReason === null;
    case 'awaiting-review':
    case 'reviewed':
      return item.openedAt !== null && item.endedAt !== null && item.runKey !== null
        && item.terminalStatus !== null && item.skipReason === null;
    case 'skipped': {
      const hasNoRunWitness = item.runKey === null && item.terminalStatus === null;
      const hasCompleteRunWitness = item.openedAt !== null
        && item.runKey !== null
        && item.terminalStatus !== null;
      return item.endedAt !== null && item.skipReason !== null
        && (hasNoRunWitness || hasCompleteRunWitness);
    }
  }
}

export function isAgentProjectFanOutTerminalStatusV1(status: AgentProjectFanOutItemStatusV1): boolean {
  return TERMINAL_STATUSES.has(status);
}

export function completedAgentProjectFanOutTargetsV1(record: AgentProjectFanOutRecordV1): number {
  return record.items.filter((item) => isAgentProjectFanOutTerminalStatusV1(item.status)).length;
}

/** Returns a specific reconciliation problem; `null` means the ledger is safe. */
export function fanOutLedgerProblem(record: AgentProjectFanOutRecordV1): string | null {
  const problems = AGENT_PROJECT_FANOUT_LEDGER_PROBLEMS_V1;
  if (record.items.length !== record.plan.documentRefIds.length) return problems.itemCount;
  for (let index = 0; index < record.items.length; index += 1) {
    const item = record.items[index]!;
    if (item.ordinal !== index || item.documentRefId !== record.plan.documentRefIds[index]) {
      return problems.itemOrder;
    }
    if (!itemFieldsAreValid(item)) return `${problems.itemFields} Ordinal ${index}.`;
  }
  const completed = completedAgentProjectFanOutTargetsV1(record);
  const live = record.items.filter((item) => LIVE_STATUSES.has(item.status));
  if (live.length > 1) return problems.multipleLive;
  const uncertain = record.items.filter((item) => item.status === 'uncertain');
  if (uncertain.length > 1) return problems.multipleUncertain;
  for (let index = 0; index < completed; index += 1) {
    if (!isAgentProjectFanOutTerminalStatusV1(record.items[index]!.status)) return problems.terminalPrefix;
  }
  for (let index = completed + 1; index < record.items.length; index += 1) {
    if (record.items[index]!.status !== 'pending') return problems.pendingSuffix;
  }
  if (live.length === 1 && live[0]!.ordinal !== completed) return problems.livePosition;
  if (uncertain.length === 1 && uncertain[0]!.ordinal !== completed) return problems.uncertainPosition;
  if (record.canaryDecision !== 'accepted'
    && record.items.some((item) => item.ordinal > 0 && item.status !== 'pending')) return problems.canaryGate;
  if (record.canaryDecision === 'accepted' && record.items[0]?.status !== 'reviewed') {
    return problems.canaryAcceptedEarly;
  }
  if (record.canaryDecision === 'rejected'
    && record.items[0]?.status !== 'awaiting-review'
    && record.items[0]?.status !== 'skipped') return problems.canaryRejectedEarly;
  if (record.canaryDecision === 'rejected' && record.lifecycle !== 'closed') return problems.rejectedLifecycle;
  return null;
}

function itemAsPlain(item: AgentProjectFanOutItemV1): Record<string, unknown> {
  return {
    ordinal: item.ordinal,
    documentRefId: item.documentRefId,
    status: item.status,
    openedAt: item.openedAt,
    endedAt: item.endedAt,
    runKey: item.runKey,
    terminalStatus: item.terminalStatus,
    skipReason: item.skipReason,
  };
}

function recordAsPlain(record: AgentProjectFanOutRecordV1): Record<string, unknown> {
  return {
    version: record.version,
    id: record.id,
    plan: record.plan,
    canaryDecision: record.canaryDecision,
    lifecycle: record.lifecycle,
    items: record.items.map(itemAsPlain),
    updatedAt: record.updatedAt,
    authority: record.authority,
  };
}

async function parseRecordBody(value: unknown): Promise<AgentProjectFanOutRecordBodyV1 | null> {
  const record = readExactDataRecord(value, { required: RECORD_WITHOUT_DIGEST_KEYS });
  if (!record || record.version !== AGENT_PROJECT_FANOUT_VERSION) return null;
  const authority = record.authority;
  if (authority !== 'none') return null;
  const id = typeof record.id === 'string' && AGENT_PROJECT_FANOUT_ID_PATTERN.test(record.id) ? record.id : null;
  const plan = await parseAgentProjectFanOutPlanV1(record.plan);
  const canaryDecision = typeof record.canaryDecision === 'string'
    && (CANARY_DECISIONS as readonly string[]).includes(record.canaryDecision)
    ? record.canaryDecision as AgentProjectFanOutCanaryDecisionV1
    : null;
  const lifecycle = typeof record.lifecycle === 'string'
    && (LIFECYCLES as readonly string[]).includes(record.lifecycle)
    ? record.lifecycle as AgentProjectFanOutLifecycleV1
    : null;
  const rawItems = plan ? readDenseDataArray(record.items, plan.documentRefIds.length) : null;
  const updatedAt = safeTime(record.updatedAt, plan?.createdAt ?? 0);
  if (!id || !plan || !canaryDecision || !lifecycle || !rawItems || updatedAt === null) return null;
  const items: AgentProjectFanOutItemV1[] = [];
  for (const rawItem of rawItems) {
    const item = parseItem(rawItem);
    if (!item) return null;
    items.push(item);
  }
  const body = freeze({
    version: AGENT_PROJECT_FANOUT_VERSION,
    id,
    plan,
    canaryDecision,
    lifecycle,
    items: freeze(items),
    updatedAt,
    authority: authority as 'none',
  });
  const candidate = { ...body, recordDigest: '' } as AgentProjectFanOutRecordV1;
  if (fanOutLedgerProblem(candidate) !== null) return null;
  try {
    canonicalStableJson(body, LEDGER_BUDGET);
  } catch {
    return null;
  }
  return body;
}

async function recordDigest(body: AgentProjectFanOutRecordBodyV1): Promise<string> {
  return digestCanonicalJson(body, LEDGER_BUDGET, { domain: 'gimpshop/agent-project-fanout-record/v1' });
}

export async function parseAgentProjectFanOutRecordV1(value: unknown): Promise<AgentProjectFanOutRecordV1 | null> {
  try {
    const record = readExactDataRecord(value, { required: RECORD_KEYS });
    if (!record) return null;
    const bodyInput: Record<string, unknown> = {};
    for (const key of RECORD_WITHOUT_DIGEST_KEYS) bodyInput[key] = record[key];
    const body = await parseRecordBody(bodyInput);
    const claimedDigest = typeof record.recordDigest === 'string' && HASH.test(record.recordDigest)
      ? record.recordDigest
      : null;
    if (!body || !claimedDigest || await recordDigest(body) !== claimedDigest) return null;
    return freeze({ ...body, recordDigest: claimedDigest });
  } catch {
    return null;
  }
}

export function serializeAgentProjectFanOutRecordV1(record: AgentProjectFanOutRecordV1): string {
  return canonicalStableJson(record, LEDGER_BUDGET);
}

export type AgentProjectFanOutRecordBuildResultV1 =
  | Readonly<{ readonly ok: true; readonly record: AgentProjectFanOutRecordV1 }>
  | Readonly<{
      readonly ok: false;
      readonly code:
        | 'invalid-input'
        | 'record-oversized'
        | 'ledger-unsafe'
        | 'invalid-transition'
        | 'target-not-current'
        | 'canary-not-reviewable';
      readonly problem?: string;
    }>;

function failure(
  code: Extract<AgentProjectFanOutRecordBuildResultV1, { ok: false }>['code'],
  problem?: string,
): AgentProjectFanOutRecordBuildResultV1 {
  return freeze({ ok: false as const, code, ...(problem ? { problem } : {}) });
}

async function sealCandidate(candidate: Record<string, unknown>): Promise<AgentProjectFanOutRecordBuildResultV1> {
  const body = await parseRecordBody(candidate);
  if (!body) {
    try {
      canonicalStableJson(candidate, LEDGER_BUDGET);
    } catch {
      return failure('record-oversized');
    }
    return failure('ledger-unsafe');
  }
  const record = freeze({ ...body, recordDigest: await recordDigest(body) });
  return freeze({ ok: true as const, record });
}

function mintUuid(): string {
  return globalThis.crypto.randomUUID();
}

export async function createAgentProjectFanOutRecordV1(
  planInput: AgentProjectFanOutPlanV1,
  options: Readonly<{ readonly now: number; readonly id?: string }>,
): Promise<AgentProjectFanOutRecordBuildResultV1> {
  const plan = await parseAgentProjectFanOutPlanV1(planInput);
  if (!plan) return failure('invalid-input');
  return sealCandidate({
    version: AGENT_PROJECT_FANOUT_VERSION,
    id: options.id ?? `fanout-${mintUuid()}`,
    plan,
    canaryDecision: 'pending',
    lifecycle: 'active',
    items: plan.documentRefIds.map((documentRefId, ordinal) => ({
      ordinal,
      documentRefId,
      status: 'pending',
      openedAt: null,
      endedAt: null,
      runKey: null,
      terminalStatus: null,
      skipReason: null,
    })),
    updatedAt: options.now,
    authority: 'none',
  });
}

function currentOrdinal(record: AgentProjectFanOutRecordV1): number {
  return completedAgentProjectFanOutTargetsV1(record);
}

function replaceItem(
  record: AgentProjectFanOutRecordV1,
  ordinal: number,
  replacement: Record<string, unknown>,
  updatedAt: number,
  extras: Readonly<Partial<Pick<AgentProjectFanOutRecordV1, 'canaryDecision' | 'lifecycle'>>> = {},
): Promise<AgentProjectFanOutRecordBuildResultV1> {
  const items = record.items.map((item) => itemAsPlain(item));
  items[ordinal] = replacement;
  return sealCandidate({ ...recordAsPlain(record), ...extras, items, updatedAt: Math.max(updatedAt, record.updatedAt) });
}

function targetAtCursor(record: AgentProjectFanOutRecordV1, ordinal: number): AgentProjectFanOutItemV1 | null {
  return ordinal === currentOrdinal(record) ? record.items[ordinal] ?? null : null;
}

export async function reserveAgentProjectFanOutTargetV1(
  record: AgentProjectFanOutRecordV1,
  input: Readonly<{ readonly ordinal: number; readonly reservedAt: number }>,
): Promise<AgentProjectFanOutRecordBuildResultV1> {
  const item = targetAtCursor(record, input.ordinal);
  if (record.lifecycle !== 'active' || !item || item.status !== 'pending') return failure('target-not-current');
  if (input.ordinal > 0 && record.canaryDecision !== 'accepted') return failure('invalid-transition');
  return replaceItem(record, input.ordinal, {
    ...itemAsPlain(item),
    status: 'reserved',
  }, input.reservedAt);
}

/** Records a confirmed document-open result after the durable reservation. */
export async function confirmAgentProjectFanOutTargetOpenedV1(
  record: AgentProjectFanOutRecordV1,
  input: Readonly<{ readonly ordinal: number; readonly openedAt: number }>,
): Promise<AgentProjectFanOutRecordBuildResultV1> {
  const item = targetAtCursor(record, input.ordinal);
  if (record.lifecycle !== 'active' || !item || item.status !== 'reserved') return failure('target-not-current');
  return replaceItem(record, input.ordinal, {
    ...itemAsPlain(item),
    status: 'open',
    openedAt: input.openedAt,
  }, input.openedAt);
}

export async function markAgentProjectFanOutTargetRunningV1(
  record: AgentProjectFanOutRecordV1,
  input: Readonly<{ readonly ordinal: number; readonly updatedAt: number }>,
): Promise<AgentProjectFanOutRecordBuildResultV1> {
  const item = targetAtCursor(record, input.ordinal);
  if (record.lifecycle !== 'active' || !item || item.status !== 'open') return failure('target-not-current');
  return replaceItem(record, input.ordinal, { ...itemAsPlain(item), status: 'running' }, input.updatedAt);
}

export async function recordAgentProjectFanOutTargetOutcomeV1(
  record: AgentProjectFanOutRecordV1,
  input: Readonly<{
    readonly ordinal: number;
    readonly runKey: string;
    readonly terminalStatus: string;
    readonly endedAt: number;
  }>,
): Promise<AgentProjectFanOutRecordBuildResultV1> {
  const item = targetAtCursor(record, input.ordinal);
  if (record.lifecycle !== 'active'
    || !item
    || (item.status !== 'open' && item.status !== 'running')) return failure('target-not-current');
  return replaceItem(record, input.ordinal, {
    ...itemAsPlain(item),
    status: 'awaiting-review',
    endedAt: input.endedAt,
    runKey: input.runKey,
    terminalStatus: input.terminalStatus,
  }, input.endedAt);
}

export async function markAgentProjectFanOutTargetUncertainV1(
  record: AgentProjectFanOutRecordV1,
  input: Readonly<{ readonly ordinal: number; readonly updatedAt: number }>,
): Promise<AgentProjectFanOutRecordBuildResultV1> {
  const item = targetAtCursor(record, input.ordinal);
  if (record.lifecycle !== 'active'
    || !item
    || (item.status !== 'reserved' && item.status !== 'open' && item.status !== 'running')) {
    return failure('target-not-current');
  }
  return replaceItem(record, input.ordinal, { ...itemAsPlain(item), status: 'uncertain' }, input.updatedAt);
}

/**
 * Cold-start-only reconciliation. A new controller cannot know whether a
 * reserved/open/running side effect completed, so it narrows the row to the
 * existing operator-resolved uncertainty posture without replaying anything.
 */
export async function quarantineAgentProjectFanOutAfterReloadV1(
  record: AgentProjectFanOutRecordV1,
  updatedAt: number,
): Promise<AgentProjectFanOutRecordBuildResultV1> {
  const item = targetAtCursor(record, currentOrdinal(record));
  if (record.lifecycle !== 'active'
    || !item
    || (item.status !== 'reserved' && item.status !== 'open' && item.status !== 'running')) {
    return failure('target-not-current');
  }
  return replaceItem(record, item.ordinal, { ...itemAsPlain(item), status: 'uncertain' }, updatedAt);
}

export async function acceptAgentProjectFanOutCanaryV1(
  record: AgentProjectFanOutRecordV1,
  reviewedAt: number,
): Promise<AgentProjectFanOutRecordBuildResultV1> {
  const item = record.items[0];
  if (record.lifecycle !== 'active'
    || record.canaryDecision !== 'pending'
    || !item
    || item.status !== 'awaiting-review') {
    return failure('canary-not-reviewable');
  }
  return replaceItem(record, 0, { ...itemAsPlain(item), status: 'reviewed' }, reviewedAt, {
    canaryDecision: 'accepted',
  });
}

export async function rejectAgentProjectFanOutCanaryV1(
  record: AgentProjectFanOutRecordV1,
  rejectedAt: number,
): Promise<AgentProjectFanOutRecordBuildResultV1> {
  const item = record.items[0];
  if (record.lifecycle !== 'active'
    || record.canaryDecision !== 'pending'
    || !item
    || item.status !== 'awaiting-review') {
    return failure('canary-not-reviewable');
  }
  return replaceItem(record, 0, { ...itemAsPlain(item) }, rejectedAt, {
    canaryDecision: 'rejected',
    lifecycle: 'closed',
  });
}

export async function reviewAgentProjectFanOutTargetV1(
  record: AgentProjectFanOutRecordV1,
  input: Readonly<{ readonly ordinal: number; readonly reviewedAt: number }>,
): Promise<AgentProjectFanOutRecordBuildResultV1> {
  const item = targetAtCursor(record, input.ordinal);
  if (record.lifecycle !== 'active' || !item || item.status !== 'awaiting-review'
    || input.ordinal === 0 || record.canaryDecision !== 'accepted') return failure('target-not-current');
  return replaceItem(record, input.ordinal, { ...itemAsPlain(item), status: 'reviewed' }, input.reviewedAt);
}

export async function skipAgentProjectFanOutTargetV1(
  record: AgentProjectFanOutRecordV1,
  input: Readonly<{ readonly ordinal: number; readonly reason: string; readonly endedAt: number }>,
): Promise<AgentProjectFanOutRecordBuildResultV1> {
  const item = targetAtCursor(record, input.ordinal);
  const reason = safeSkipReason(input.reason);
  if (record.lifecycle !== 'active'
    || !item
    || !reason
    || item.status === 'reviewed'
    || item.status === 'skipped') {
    return failure('target-not-current');
  }
  const preservesRunWitness = item.status === 'awaiting-review';
  return replaceItem(record, input.ordinal, {
    ...itemAsPlain(item),
    status: 'skipped',
    endedAt: Math.max(input.endedAt, item.endedAt ?? item.openedAt ?? 0),
    runKey: preservesRunWitness ? item.runKey : null,
    terminalStatus: preservesRunWitness ? item.terminalStatus : null,
    skipReason: reason,
  }, input.endedAt, input.ordinal === 0 ? {
    canaryDecision: 'rejected',
    lifecycle: 'closed',
  } : {});
}

export async function stopAgentProjectFanOutV1(
  record: AgentProjectFanOutRecordV1,
  stoppedAt: number,
): Promise<AgentProjectFanOutRecordBuildResultV1> {
  if (record.lifecycle === 'closed') return failure('invalid-transition');
  return sealCandidate({ ...recordAsPlain(record), lifecycle: 'closed', updatedAt: Math.max(stoppedAt, record.updatedAt) });
}

export interface AgentProjectFanOutPendingDecisionV1 {
  readonly fanOutId: string;
  readonly ordinal: number;
  readonly documentRefId: string;
  readonly kind: 'canary-accept' | 'target-review';
  readonly openedAt: number;
}

/** Stable AX18 projection. It never turns an unreviewed live row into a decision. */
export function projectFanOutPendingDecisions(
  record: AgentProjectFanOutRecordV1,
): readonly Readonly<AgentProjectFanOutPendingDecisionV1>[] {
  if (record.lifecycle === 'closed') return freeze([]);
  const ordinal = currentOrdinal(record);
  const item = record.items[ordinal];
  if (!item || item.status !== 'awaiting-review' || item.openedAt === null) return freeze([]);
  if (ordinal === 0 && record.canaryDecision === 'pending') {
    return freeze([freeze({
      fanOutId: record.id,
      ordinal,
      documentRefId: item.documentRefId,
      kind: 'canary-accept' as const,
      openedAt: item.openedAt,
    })]);
  }
  if (ordinal > 0 && record.canaryDecision === 'accepted') {
    return freeze([freeze({
      fanOutId: record.id,
      ordinal,
      documentRefId: item.documentRefId,
      kind: 'target-review' as const,
      openedAt: item.openedAt,
    })]);
  }
  return freeze([]);
}

function sameItem(a: AgentProjectFanOutItemV1, b: AgentProjectFanOutItemV1): boolean {
  return a.ordinal === b.ordinal
    && a.documentRefId === b.documentRefId
    && a.status === b.status
    && a.openedAt === b.openedAt
    && a.endedAt === b.endedAt
    && a.runKey === b.runKey
    && a.terminalStatus === b.terminalStatus
    && a.skipReason === b.skipReason;
}

function lifecycleAdvances(from: AgentProjectFanOutLifecycleV1, to: AgentProjectFanOutLifecycleV1): boolean {
  if (from === to) return true;
  if (from === 'active') return to === 'parked' || to === 'closed';
  if (from === 'parked') return to === 'active' || to === 'closed';
  return false;
}

function statusAdvances(from: AgentProjectFanOutItemStatusV1, to: AgentProjectFanOutItemStatusV1): boolean {
  if (from === to) return true;
  switch (from) {
    case 'pending': return to === 'reserved' || to === 'skipped';
    case 'reserved': return to === 'open' || to === 'skipped' || to === 'uncertain';
    case 'open': return to === 'running' || to === 'awaiting-review' || to === 'skipped' || to === 'uncertain';
    case 'running': return to === 'awaiting-review' || to === 'skipped' || to === 'uncertain';
    case 'awaiting-review': return to === 'reviewed' || to === 'skipped';
    case 'uncertain': return to === 'skipped';
    case 'reviewed':
    case 'skipped': return false;
  }
}

function itemEvidenceAdvances(
  before: AgentProjectFanOutItemV1,
  after: AgentProjectFanOutItemV1,
): boolean {
  const openedAtIsValid = before.openedAt === after.openedAt
    || (before.status === 'reserved'
      && after.status === 'open'
      && before.openedAt === null
      && after.openedAt !== null);
  if (!openedAtIsValid) return false;

  if (before.runKey !== null || before.terminalStatus !== null) {
    if (after.runKey !== before.runKey || after.terminalStatus !== before.terminalStatus) return false;
  } else if (after.runKey !== null || after.terminalStatus !== null) {
    const recordsOutcome = (before.status === 'open' || before.status === 'running')
      && after.status === 'awaiting-review'
      && after.runKey !== null
      && after.terminalStatus !== null;
    if (!recordsOutcome) return false;
  }

  if (before.endedAt === null) {
    if (after.endedAt === null) return true;
    return after.status === 'skipped'
      || ((before.status === 'open' || before.status === 'running')
        && after.status === 'awaiting-review');
  }
  if (before.status === 'awaiting-review' && after.status === 'skipped') {
    return after.endedAt !== null && after.endedAt >= before.endedAt;
  }
  return after.endedAt === before.endedAt;
}

/** Cross-record monotonicity guard used by the CAS store. */
export function validateAgentProjectFanOutTransitionV1(
  prior: AgentProjectFanOutRecordV1,
  next: AgentProjectFanOutRecordV1,
): 'ok' | 'invalid-transition' {
  if (prior.lifecycle === 'closed'
    || fanOutLedgerProblem(next) !== null
    || prior.version !== next.version
    || prior.id !== next.id
    || prior.plan.planDigest !== next.plan.planDigest
    || next.updatedAt < prior.updatedAt
    || !lifecycleAdvances(prior.lifecycle, next.lifecycle)
    || (prior.canaryDecision !== 'pending' && prior.canaryDecision !== next.canaryDecision)
    || next.items.length !== prior.items.length
    || completedAgentProjectFanOutTargetsV1(next) < completedAgentProjectFanOutTargetsV1(prior)) {
    return 'invalid-transition';
  }
  let changedItems = 0;
  let changedOrdinal: number | null = null;
  for (let index = 0; index < prior.items.length; index += 1) {
    const before = prior.items[index]!;
    const after = next.items[index]!;
    if (before.ordinal !== after.ordinal || before.documentRefId !== after.documentRefId
      || !statusAdvances(before.status, after.status)) return 'invalid-transition';
    if (!sameItem(before, after)) {
      changedItems += 1;
      changedOrdinal = index;
    }
    if (changedItems > 1
      || (before.status === after.status && !sameItem(before, after))
      || !itemEvidenceAdvances(before, after)) return 'invalid-transition';
  }

  const decisionChanged = prior.canaryDecision !== next.canaryDecision;
  if (decisionChanged) {
    const beforeCanary = prior.items[0]!;
    const afterCanary = next.items[0]!;
    const acceptsCanary = prior.canaryDecision === 'pending'
      && next.canaryDecision === 'accepted'
      && changedItems === 1
      && changedOrdinal === 0
      && beforeCanary.status === 'awaiting-review'
      && afterCanary.status === 'reviewed'
      && prior.lifecycle === next.lifecycle;
    const rejectsReviewedCanary = prior.canaryDecision === 'pending'
      && next.canaryDecision === 'rejected'
      && changedItems === 0
      && beforeCanary.status === 'awaiting-review'
      && next.lifecycle === 'closed';
    const rejectsSkippedCanary = prior.canaryDecision === 'pending'
      && next.canaryDecision === 'rejected'
      && changedItems === 1
      && changedOrdinal === 0
      && afterCanary.status === 'skipped'
      && next.lifecycle === 'closed';
    if (!acceptsCanary && !rejectsReviewedCanary && !rejectsSkippedCanary) return 'invalid-transition';
  } else if (changedOrdinal === 0
    && (next.items[0]!.status === 'reviewed' || next.items[0]!.status === 'skipped')) {
    return 'invalid-transition';
  }

  if (prior.lifecycle !== 'active' && changedItems > 0) return 'invalid-transition';
  if (prior.lifecycle !== next.lifecycle && changedItems > 0
    && !(changedOrdinal === 0
      && next.items[0]!.status === 'skipped'
      && next.canaryDecision === 'rejected'
      && next.lifecycle === 'closed')) return 'invalid-transition';
  return 'ok';
}
