/**
 * ADR 0014 tighten-only agent operation policy.
 *
 * A local preference assigning each of the 21 closed ADR 0010 operation
 * classes one of `allow` / `ask` / `block`. Every value it can hold moves a
 * class toward MORE human review than the no-policy baseline; there is no
 * value, and no branch below, that can produce less. `allow` means *no policy
 * opinion* — never a grant, never an expiry, never a gate satisfied.
 *
 * Import direction is one-way and load-bearing: this module may import from
 * `agentOperationAllowlist`, and `agentOperationAllowlist.ts` must NEVER
 * import from here. Its persistence-prohibition test stubs the storage globals
 * and asserts zero touches, so a single stray edge back into this module graph
 * would break it.
 *
 * Pure and synchronous: no DOM, no storage, no I/O, no wall clock. The
 * `localStorage` channel lives in `agentOperationPolicyStore.ts`.
 */
import { AUTOMATION_CORE_BUDGETS } from '../core/budgets';
import { AutomationCoreValidationError, canonicalStableJson } from '../core/canonicalJson';
import {
  AGENT_OPERATION_CLASS_IDS_V1,
  parseAgentOperationClassV1,
  type AgentOperationClassV1,
} from './agentOperationAllowlist';

export const AGENT_OPERATION_POLICY_VERSION = 'agent-operation-policy-v1' as const;
export const AGENT_OPERATION_POLICY_DOCUMENT_VERSION = 'agent-operation-policy-document-v1' as const;

/**
 * Hard ceiling applied to an import BEFORE `JSON.parse`. The largest legal
 * document is one short id plus one short enum value per operation class
 * (22 of them, per AGENT_OPERATION_CLASS_IDS_V1) plus a checksum — well
 * under 2 KiB — so this cap is generous and still refuses a paste that could
 * cost anything to parse.
 */
export const AGENT_OPERATION_POLICY_DOCUMENT_MAX_BYTES = 8_192;

export const AGENT_OPERATION_POLICY_STATES_V1 = Object.freeze([
  'allow',
  'ask',
  'block',
] as const);

export type AgentOperationPolicyStateV1 = (typeof AGENT_OPERATION_POLICY_STATES_V1)[number];

/**
 * Strictness rank. Higher is tighter. It exists so "this import loosens a
 * class" is an integer comparison rather than a hand-written case analysis.
 */
export const AGENT_OPERATION_POLICY_STRICTNESS_V1: Readonly<
  Record<AgentOperationPolicyStateV1, 0 | 1 | 2>
> = Object.freeze({ allow: 0, ask: 1, block: 2 });

const POLICY_STATES = new Set<string>(AGENT_OPERATION_POLICY_STATES_V1);

export function parseAgentOperationPolicyStateV1(
  value: unknown,
): AgentOperationPolicyStateV1 | null {
  return typeof value === 'string' && POLICY_STATES.has(value)
    ? (value as AgentOperationPolicyStateV1)
    : null;
}

export type AgentOperationPolicyClassMapV1 = Readonly<
  Record<AgentOperationClassV1, AgentOperationPolicyStateV1>
>;

export interface AgentOperationPolicyV1 {
  readonly version: typeof AGENT_OPERATION_POLICY_VERSION;
  readonly classes: AgentOperationPolicyClassMapV1;
  /** Structural marker: every value in `classes` tightens or says nothing. */
  readonly tighteningOnly: true;
  /** Always false: a policy withholds review timing, it never grants anything. */
  readonly authorityGranted: false;
}

/** Closed refusal set. No repair, no truncation, no coercion, no guess. */
export type AgentOperationPolicyRefusalCodeV1 =
  | 'policy-malformed'
  | 'policy-version-unsupported'
  | 'policy-unknown-class'
  | 'policy-unknown-state'
  | 'policy-document-too-large'
  | 'policy-document-checksum-mismatch'
  | 'policy-storage-unavailable';

/**
 * What a load produced. A degraded read has no policy object at all, so it
 * cannot be expressed as a value of `AgentOperationPolicyV1`; that is why the
 * evaluator's first argument is this union rather than a bare policy.
 */
export type AgentOperationPolicyResolutionV1 =
  | Readonly<{
      readonly status: 'ready';
      readonly origin: 'catalog-default' | 'stored';
      readonly policy: AgentOperationPolicyV1;
    }>
  | Readonly<{
      readonly status: 'unreadable';
      readonly code: AgentOperationPolicyRefusalCodeV1;
    }>;

/**
 * The seam. Pure, synchronous, total, closed.
 *
 * There is deliberately NO member meaning "defer": the policy can only remove
 * a `defer-to-milestone` the baseline would have produced, never introduce
 * one. That is the monotonicity proof, expressed in the return type.
 */
export type AgentOperationPolicyDecisionV1 =
  | 'no-policy-opinion'
  | 'policy-forces-review'
  | 'policy-blocked'
  | 'policy-unreadable-forces-review';

export interface AgentOperationPolicySummaryV1 {
  readonly askCount: number;
  readonly blockCount: number;
  readonly tightenedCount: number;
  readonly totalCount: number;
}

export type AgentOperationPolicyEditResultV1 =
  | Readonly<{ readonly ok: true; readonly policy: AgentOperationPolicyV1 }>
  | Readonly<{
      readonly ok: false;
      readonly code: 'policy-unknown-class' | 'policy-unknown-state';
      /** The unchanged input, so a refusal cannot strand a caller without a policy. */
      readonly policy: AgentOperationPolicyV1;
    }>;

export type AgentOperationPolicyParseResultV1 =
  | Readonly<{ readonly ok: true; readonly policy: AgentOperationPolicyV1 }>
  | Readonly<{ readonly ok: false; readonly code: AgentOperationPolicyRefusalCodeV1 }>;

export interface AgentOperationPolicyDocumentV1 {
  readonly schemaVersion: typeof AGENT_OPERATION_POLICY_DOCUMENT_VERSION;
  readonly classes: AgentOperationPolicyClassMapV1;
  /**
   * Non-cryptographic corruption check (ADR 0014). It detects a truncated
   * paste or a mangled copy; it is NOT an authenticity or tamper-resistance
   * claim, and nothing downstream treats it as one.
   */
  readonly checksum: string;
}

function freezePolicy(classes: Record<string, AgentOperationPolicyStateV1>): AgentOperationPolicyV1 {
  return Object.freeze({
    version: AGENT_OPERATION_POLICY_VERSION,
    classes: Object.freeze({ ...classes }) as AgentOperationPolicyClassMapV1,
    tighteningOnly: true as const,
    authorityGranted: false as const,
  });
}

/** Every class at `allow` — i.e. no opinion anywhere; the baseline. */
export function createDefaultAgentOperationPolicyV1(): AgentOperationPolicyV1 {
  const classes: Record<string, AgentOperationPolicyStateV1> = {};
  for (const id of AGENT_OPERATION_CLASS_IDS_V1) classes[id] = 'allow';
  return freezePolicy(classes);
}

/** Convenience resolution for "nothing stored"; identical to the baseline. */
export function defaultAgentOperationPolicyResolutionV1(): AgentOperationPolicyResolutionV1 {
  return Object.freeze({
    status: 'ready' as const,
    origin: 'catalog-default' as const,
    policy: createDefaultAgentOperationPolicyV1(),
  });
}

export function unreadableAgentOperationPolicyResolutionV1(
  code: AgentOperationPolicyRefusalCodeV1,
): AgentOperationPolicyResolutionV1 {
  return Object.freeze({ status: 'unreadable' as const, code });
}

/** Returns a new frozen policy; an unknown class or state refuses and changes nothing. */
export function setAgentOperationPolicyClassV1(
  policy: AgentOperationPolicyV1,
  operationClass: unknown,
  state: unknown,
): AgentOperationPolicyEditResultV1 {
  const parsedClass = parseAgentOperationClassV1(operationClass);
  if (parsedClass === null) return Object.freeze({ ok: false as const, code: 'policy-unknown-class' as const, policy });
  const parsedState = parseAgentOperationPolicyStateV1(state);
  if (parsedState === null) return Object.freeze({ ok: false as const, code: 'policy-unknown-state' as const, policy });
  return Object.freeze({
    ok: true as const,
    policy: freezePolicy({ ...policy.classes, [parsedClass]: parsedState }),
  });
}

/**
 * The one evaluation the run loop calls, and the seam Lane C composes on.
 *
 * `null`/`undefined` means "nothing loaded yet" and evaluates to the baseline.
 * An `unreadable` resolution forces review for EVERY class and blocks nothing
 * (ADR 0014: never less review than baseline, never a block nobody can see).
 */
export function evaluateAgentOperationPolicyV1(
  resolution: AgentOperationPolicyResolutionV1 | null | undefined,
  operationClass: unknown,
): AgentOperationPolicyDecisionV1 {
  if (!resolution) return 'no-policy-opinion';
  if (resolution.status === 'unreadable') return 'policy-unreadable-forces-review';
  // No class means no policy entry means no policy opinion. Native undo maps
  // to `null` on purpose (agentStepExplanation.ts) and must not be over-blocked.
  const parsedClass = parseAgentOperationClassV1(operationClass);
  if (parsedClass === null) return 'no-policy-opinion';
  const state = resolution.policy.classes[parsedClass];
  if (state === 'block') return 'policy-blocked';
  if (state === 'ask') return 'policy-forces-review';
  return 'no-policy-opinion';
}

/** Content-free counts. Never a class list, never a document identity. */
export function agentOperationPolicySummaryV1(
  policy: AgentOperationPolicyV1,
): AgentOperationPolicySummaryV1 {
  let askCount = 0;
  let blockCount = 0;
  for (const id of AGENT_OPERATION_CLASS_IDS_V1) {
    const state = policy.classes[id];
    if (state === 'ask') askCount += 1;
    else if (state === 'block') blockCount += 1;
  }
  return Object.freeze({
    askCount,
    blockCount,
    tightenedCount: askCount + blockCount,
    totalCount: AGENT_OPERATION_CLASS_IDS_V1.length,
  });
}

/**
 * Classes an incoming document would move toward LESS review than the current
 * policy. Monotone tightening constrains the policy against the catalog
 * baseline, not against the operator's own previous settings — so this list
 * drives a confirm, not a refusal.
 */
export function agentOperationPolicyLooseningsV1(
  current: AgentOperationPolicyV1,
  next: AgentOperationPolicyV1,
): readonly AgentOperationClassV1[] {
  const loosened: AgentOperationClassV1[] = [];
  for (const id of AGENT_OPERATION_CLASS_IDS_V1) {
    const before = AGENT_OPERATION_POLICY_STRICTNESS_V1[current.classes[id]];
    const after = AGENT_OPERATION_POLICY_STRICTNESS_V1[next.classes[id]];
    if (after < before) loosened.push(id);
  }
  return Object.freeze(loosened);
}

function canonicalClassesJson(classes: AgentOperationPolicyClassMapV1): string {
  // Throws AutomationCoreValidationError on any budget breach; callers map
  // that to `policy-malformed` rather than letting it escape.
  return canonicalStableJson({ ...classes }, AUTOMATION_CORE_BUDGETS.parser);
}

/**
 * Non-cryptographic 64-bit FNV-1a, matching the in-repo precedent
 * (`project/projectIntentPlan.ts`). Corruption detection only — see ADR 0014.
 */
function fnv1a64(source: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= BigInt(source.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

export function agentOperationPolicyChecksumV1(classes: AgentOperationPolicyClassMapV1): string {
  return AGENT_OPERATION_POLICY_DOCUMENT_VERSION + ':' + fnv1a64(canonicalClassesJson(classes));
}

export function exportAgentOperationPolicyDocumentV1(
  policy: AgentOperationPolicyV1,
): AgentOperationPolicyDocumentV1 {
  return Object.freeze({
    schemaVersion: AGENT_OPERATION_POLICY_DOCUMENT_VERSION,
    classes: policy.classes,
    checksum: agentOperationPolicyChecksumV1(policy.classes),
  });
}

/**
 * Canonical serialization, so export → import → export is byte-identical and
 * a diff of two exported policies is a diff of two policies.
 */
export function serializeAgentOperationPolicyDocumentV1(policy: AgentOperationPolicyV1): string {
  const document = exportAgentOperationPolicyDocumentV1(policy);
  return canonicalStableJson(
    {
      checksum: document.checksum,
      classes: { ...document.classes },
      schemaVersion: document.schemaVersion,
    },
    AUTOMATION_CORE_BUDGETS.parser,
  );
}

const FORBIDDEN_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);

function hasForbiddenKey(record: object): boolean {
  const names = Object.getOwnPropertyNames(record);
  for (const name of names) if (FORBIDDEN_KEYS.includes(name)) return true;
  return Object.getOwnPropertySymbols(record).length > 0;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

function refuse(code: AgentOperationPolicyRefusalCodeV1): AgentOperationPolicyParseResultV1 {
  return Object.freeze({ ok: false as const, code });
}

/**
 * Strict document parser. Every failure is a coded refusal; nothing is
 * repaired, truncated, or coerced, and a partially valid document is refused
 * whole rather than merged into the operator's current policy.
 */
export function parseAgentOperationPolicyDocumentV1(
  value: unknown,
): AgentOperationPolicyParseResultV1 {
  if (!isPlainRecord(value) || hasForbiddenKey(value)) return refuse('policy-malformed');
  const keys = Object.getOwnPropertyNames(value);
  for (const key of keys) {
    if (key !== 'schemaVersion' && key !== 'classes' && key !== 'checksum') return refuse('policy-malformed');
  }
  if (!('schemaVersion' in value)) return refuse('policy-malformed');
  if (value.schemaVersion !== AGENT_OPERATION_POLICY_DOCUMENT_VERSION) {
    return refuse('policy-version-unsupported');
  }
  const classes = value.classes;
  if (!isPlainRecord(classes) || hasForbiddenKey(classes)) return refuse('policy-malformed');
  const classKeys = Object.getOwnPropertyNames(classes);
  if (classKeys.length !== AGENT_OPERATION_CLASS_IDS_V1.length) return refuse('policy-unknown-class');
  const resolved: Record<string, AgentOperationPolicyStateV1> = {};
  for (const key of classKeys) {
    const parsedClass = parseAgentOperationClassV1(key);
    if (parsedClass === null) return refuse('policy-unknown-class');
    // A duplicate own key cannot exist on a JSON-parsed record, but a
    // hand-built object passed straight in could repeat a class after
    // normalization; refuse rather than let the last writer win.
    if (Object.prototype.hasOwnProperty.call(resolved, parsedClass)) return refuse('policy-unknown-class');
    const parsedState = parseAgentOperationPolicyStateV1(classes[key]);
    if (parsedState === null) return refuse('policy-unknown-state');
    resolved[parsedClass] = parsedState;
  }
  const policy = freezePolicy(resolved);
  if (typeof value.checksum !== 'string') return refuse('policy-malformed');
  let expected: string;
  try {
    expected = agentOperationPolicyChecksumV1(policy.classes);
  } catch (error) {
    if (error instanceof AutomationCoreValidationError) return refuse('policy-malformed');
    throw error;
  }
  if (value.checksum !== expected) return refuse('policy-document-checksum-mismatch');
  return Object.freeze({ ok: true as const, policy });
}

/**
 * Text entry point. The byte cap is applied BEFORE `JSON.parse` so an
 * oversized paste never reaches the parser at all.
 */
export function parseAgentOperationPolicyDocumentTextV1(
  text: unknown,
): AgentOperationPolicyParseResultV1 {
  if (typeof text !== 'string') return refuse('policy-malformed');
  if (new TextEncoder().encode(text).byteLength > AGENT_OPERATION_POLICY_DOCUMENT_MAX_BYTES) {
    return refuse('policy-document-too-large');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return refuse('policy-malformed');
  }
  return parseAgentOperationPolicyDocumentV1(parsed);
}
