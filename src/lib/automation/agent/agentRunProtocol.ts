/**
 * Deliberately small, deny-by-default wire contract for the local AI companion.
 * It is not the editor command schema: it only carries bounded, provider-safe
 * observations and proposals between the browser and the companion.
 */

import {
  parseAgentDocumentGraphV1,
  parseAgentSetLayerPropertiesV1,
  type AgentDocumentGraphV1,
} from './agentDocumentGraph';
import {
  AGENT_IMAGE_INSPECTION_V1,
  parseAgentImageInspectionRequestV1,
  parseAgentRectInspectionRequestV2,
  type AgentImageInspectionMetric,
  type AgentImageInspectionScope,
  type AgentImageInspectionV1,
} from './agentImageInspection';
import { parseAgentAddAdjustmentV1 } from './agentAdjustment';
import { parseAgentManageEffectV1 } from './agentEffect';
import { AUTOMATION_CORE_BUDGETS, canonicalStableJson as canonicalCore } from '../core/index';
import { parseAgentLayerTransformV1 } from './agentLayerTransform';
import { parseAgentManageLayerStackV1 } from './agentLayerStack';
import { parseAgentManageLayerMaskV1 } from './agentLayerMask';
import { AGENT_RASTER_TRANSFORM_TOOL_V1, parseAgentRasterTransformV1 } from './agentRasterTransform';
import {
  parseAgentAddTextLayerV1,
  parseAgentApplyPortableLookV1,
  parseAgentResizeCanvasV1,
} from './agentRecipeActions';
import { parseAgentManageSelectionV1 } from './agentSelection';
import { parseAgentExportRequestV1 } from './agentExportRequest';
import { parseAgentCheckpointDiffResultV1, type AgentCheckpointDiffResultV1 } from './agentObservationContractV2';
import { parseAgentSelectRectProposalV2, type AgentSelectRectProposalV2 } from './agentObservationContractV2';
import {
  AGENT_TOOL_NAMES,
  agentToolSurfaceV1,
  type AgentToolArgsParserV1,
  type AgentToolNameV1,
} from './agentToolSurface';

export { AGENT_TOOL_NAMES, type AgentToolNameV1 } from './agentToolSurface';

export const AGENT_RUN_PROTOCOL_VERSION = 'agent-run-v1' as const;
export const AGENT_RUN_PROFILE = 'agentic-reasoning-v1' as const;
/** Wire ceilings. A live run receives its actual budget separately. */
export const MAX_AGENT_TURNS = 32;
export const MAX_AGENT_MUTATIONS = 8;
// Visual observations are provider-cost capacity, not document authority.
// Their ceiling intentionally does not track the mutation ceiling (ADR 0025).
export const MAX_AGENT_VISUAL_OBSERVATIONS = 24;
export const MAX_AGENT_RECIPE_STEPS_PER_PROPOSAL = 1;
export const MAX_AGENT_JOURNAL_ENTRIES = 48;
export const MAX_AGENT_JSON_BYTES = 1_048_576;
// ADR 0009 legibility bounds. These are narration/steering limits only; every
// budget above is intentionally unchanged.
export const MAX_AGENT_INTENT_CHARS = 280;
export const MAX_AGENT_EXPECTATION_BYTES = 1024;
export const MAX_AGENT_OPERATOR_FEEDBACK_CHARS = 500;

export interface AgentRunBudgetV1 { maxTurns: number; maxMutations: number; maxVisualObservations: number; }
/** ADR 0022 and ADR 0025: flat runs retain an explicit cost/authority grant. */
export const AGENT_RUN_DEFAULT_BUDGET_V1: Readonly<AgentRunBudgetV1> = Object.freeze({
  maxTurns: 20,
  maxMutations: 4,
  maxVisualObservations: 12,
});
export interface AgentLocalBindingV1 { documentId: string; revision: number; width: number; height: number; }
export interface AgentPreviewV1 { dataUrl: string; sha256: string; byteLength: number; width: number; height: number; }
export interface AgentObservationV1 {
  localBinding: AgentLocalBindingV1 | null;
  observationDigest: string;
  commandCatalogGeneration: string;
  /** Provider-safe opaque layer handles, bound to this observation revision. */
  documentGraph?: AgentDocumentGraphV1;
  summary: {
    document: { width: number; height: number; revision: number } | null;
    activeLayer: { type: 'raster' | 'group' | 'adjustment' | 'unknown'; visible: boolean; locked: boolean; effectCount: number; maskCount: number; styleCount: number } | null;
    selection: { x: number; y: number; width: number; height: number; feather: number } | null;
    structure: { layerCount: number; groupCount: number; visibleLayerCount: number };
  };
  preview?: AgentPreviewV1;
}
export type AgentJournalKindV1 = 'observation' | 'tool-call' | 'proposal' | 'execution' | 'validation';
export type AgentJournalOutcomeV1 = 'ok' | 'rejected' | 'failed' | 'skipped';
export type AgentSideEffectV1 = 'none' | 'visual-observation' | 'mutation' | 'local-region-review';
export interface AgentJournalEntryV1 { turn: number; actionId: string; kind: AgentJournalKindV1; tool: string; outcome: AgentJournalOutcomeV1; sideEffect: AgentSideEffectV1; revisionBefore: number; revisionAfter: number; summaryCode: string; errorCode: string | null; }
/** ADR 0020's closed prior-segment context. It informs turn one but grants nothing. */
export interface AgentRunContinuationContextV1 { readonly version: 'agent-run-continuation-v2'; readonly finalRevision: number | null; readonly mutations: readonly Readonly<{ readonly tool: AgentToolNameV1; readonly summaryCode: AgentJournalSummaryCodeV1; readonly outcome: 'ok' }>[]; }
/** A prior local numerical read, safe to disclose back to the provider. */
export interface AgentReadResultV1 {
  readonly actionId: string;
  readonly observationDigest: string;
  readonly documentRevision: number;
  readonly result: AgentImageInspectionV1;
}
/** A local checkpoint receipt contains only scope, digests, and bounded numbers. */
export interface AgentCheckpointDiffReceiptV1 { readonly actionId: string; readonly observationDigest: string; readonly result: AgentCheckpointDiffResultV1; }
/**
 * User-typed steering text for a continuation turn (ADR 0009). It is new
 * outbound user content: the parser fails closed unless the workspace has
 * recorded that the consent segment scope names operator feedback. It steers
 * the provider's next proposal only — local execution policy still proves
 * every edit against the reviewed goal, never against this text.
 */
export interface AgentOperatorFeedbackV1 { readonly text: string; readonly consentAcknowledged: true; }
export interface AgentTurnRequestV1 { version: typeof AGENT_RUN_PROTOCOL_VERSION; runId: string; turn: number; goal: string; budget: AgentRunBudgetV1; observation: AgentObservationV1; journal: readonly AgentJournalEntryV1[]; /** Latest first, capped local inspection receipts. */ readResults: readonly AgentReadResultV1[]; /** Latest first, local-only numerical checkpoint receipts. */ checkpointDiffResults?: readonly AgentCheckpointDiffReceiptV1[]; /** ADR 0020 closed context for a new continuation segment's first observation only. */ continuation?: AgentRunContinuationContextV1; /** Optional consented mid-run steering text; never stored in receipts. */ operatorFeedback?: AgentOperatorFeedbackV1; allowRemoteContent: true; }

/**
 * ADR 0013 plan-mode bounds and step vocabulary.
 *
 * A plan step is deliberately the smallest thing a drift matcher can use: a
 * canonical tool plus the kind of thing it will touch. It carries no handle
 * (handles are revision-bound and would be stale by the time a later step
 * runs), no parameter, no coordinate, and no free text, so a plan is
 * structurally incapable of naming a target or a treatment.
 */
export const AGENT_PLAN_MIN_STEPS_V1 = 2;
export const AGENT_PLAN_MAX_STEPS_V1 = 8;
export const AGENT_PLAN_TARGET_KINDS_V1 = ['document', 'active-layer', 'none'] as const;
export type AgentPlanTargetKindV1 = typeof AGENT_PLAN_TARGET_KINDS_V1[number];
export interface AgentPlanStepV1 { readonly tool: AgentToolNameV1; readonly targetKind: AgentPlanTargetKindV1; readonly operation?: string }

export type AgentProposalV1 =
  | { kind: 'tool-call'; tool: AgentToolNameV1; args: Record<string, unknown> }
  | { kind: 'visual-check'; reasonCode: 'verify-preview' | 'verify-result' | 'inspect-state' }
  | { kind: 'local-region-review'; reasonCode: 'sensitive-location' | 'ambiguous-region' | 'human-choice-required' }
  | { kind: 'finish'; outcomeCode: 'completed' | 'no-safe-action' | 'needs-user-input' | 'budget-exhausted' }
  | { kind: 'capability-gap'; reasonCode: 'unsupported-command' | 'missing-observation' | 'local-companion-unavailable' }
  /**
   * ADR 0013. A description of an intended ordered run, never an
   * authorization: it consumes no budget (`proposalSideEffectV1` falls through
   * to `'none'`), executes nothing, and only becomes review-*timing* relief
   * after an explicit human approval on the plan card.
   */
  | { kind: 'plan-proposal'; steps: readonly AgentPlanStepV1[] };
export interface AgentTurnResponseV1 { version: typeof AGENT_RUN_PROTOCOL_VERSION; runId: string; turn: number; model: string; profile: typeof AGENT_RUN_PROFILE; proposal: AgentProposalV1; actionId: string; actionDigest: string; basedOnObservationDigest: string; /** Display-only sanitized model narration (ADR 0009); zero authority. */ intent?: string; /** Opaque bounded plain-JSON outcome prediction (ADR 0009); zero authority. */ expectation?: string; reviewProposalV2?: AgentSelectRectProposalV2; }

const HASH = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;
const CODE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;
const GOAL_FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;
/**
 * Closed identifier and status-code grammars shared with the Agent Run
 * history store, which enforces the same guards on retained rows.
 */
export const AGENT_RUN_ID_PATTERN = ID;
export const AGENT_RUN_STATUS_CODE_PATTERN = CODE;
// `repair-attempt-reverted` (ADR 0026) marks a mutation that failed its outcome
// assertions and was proven undone before a re-attempt. It is the evidence a
// refunded authority unit rests on, so it is journalled rather than counted:
// the count is derived from these entries and therefore cannot drift from them.
const JOURNAL_SUMMARY_CODES = ['observed', 'proposed', 'executed', 'validated', 'review-required', 'no-safe-action', 'repair-attempt-reverted'] as const;
export type AgentJournalSummaryCodeV1 = typeof JOURNAL_SUMMARY_CODES[number];
const JOURNAL_ERROR_CODES = ['invalid-observation', 'budget-exhausted', 'validation-failed', 'execution-failed', 'capability-gap'] as const;
const encoder = new TextEncoder();
// Capture only reflection primordials. Do not depend on mutable Array.prototype
// methods while canonicalizing an untrusted procedure or its digest domain.
const objectKeys = Object.keys;
const ownDescriptor = Object.getOwnPropertyDescriptor;
const ownDescriptors = Object.getOwnPropertyDescriptors;
const ownSymbols = Object.getOwnPropertySymbols;
const objectPrototypeOf = Object.getPrototypeOf;
const arrayIsArray = Array.isArray;
const defineOwn = Object.defineProperty;
const own = Object.prototype.hasOwnProperty;

function appendArrayItem<T>(target: T[], item: T): void {
  // Defining an own slot avoids an ambient Array.prototype numeric setter.
  defineOwn(target, String(target.length), { configurable: true, enumerable: true, value: item, writable: true });
}
function detachedKeyCopy(source: readonly string[]): string[] {
  const output: string[] = [];
  for (let index = 0; index < source.length; index += 1) appendArrayItem(output, source[index]!);
  return output;
}

function ownRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || arrayIsArray(value)) return null;
  const prototype = objectPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null || ownSymbols(value).length !== 0) return null;
  const descriptors = ownDescriptors(value);
  const keys = objectKeys(descriptors);
  for (let index = 0; index < keys.length; index += 1) {
    const descriptor = descriptors[keys[index]!];
    if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) return null;
  }
  return value as Record<string, unknown>;
}
function containsString(values: readonly string[], needle: string): boolean {
  for (let index = 0; index < values.length; index += 1) if (values[index] === needle) return true;
  return false;
}
function hasExactKeys(record: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = objectKeys(record);
  if (actual.length !== expected.length) return false;
  for (let index = 0; index < actual.length; index += 1) if (!containsString(expected, actual[index]!)) return false;
  return true;
}
function hasRequiredAndOnlyKeys(record: Record<string, unknown>, required: readonly string[], allowed: readonly string[]): boolean {
  const actual = objectKeys(record);
  if (actual.length < required.length || actual.length > allowed.length) return false;
  for (let index = 0; index < required.length; index += 1) if (!containsString(actual, required[index]!)) return false;
  for (let index = 0; index < actual.length; index += 1) if (!containsString(allowed, actual[index]!)) return false;
  return true;
}
function denseDataArray(value: unknown, maximum: number): value is readonly unknown[] {
  if (!arrayIsArray(value) || value.length > maximum || ownSymbols(value).length !== 0 || objectKeys(value).length !== value.length) return false;
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = ownDescriptor(value, String(index));
    if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) return false;
  }
  return true;
}
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  const record = ownRecord(value); if (!record) return null;
  return hasExactKeys(record, keys) ? record : null;
}
function safeText(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string' || value.length < min || value.length > max || INVISIBLE.test(value) || value !== value.normalize('NFKC')) return null;
  return value;
}
function safeGoalText(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string' || value.length < min || value.length > max || GOAL_FORBIDDEN.test(value) || value !== value.normalize('NFKC')) return null;
  return value;
}
/** Shared goal-text guard, also enforced by the history store on retained rows. */
export { safeGoalText as safeAgentRunGoalTextV1 };
function int(value: unknown, min: number, max: number): number | null { return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max ? value : null; }
function bool(value: unknown): boolean | null { return typeof value === 'boolean' ? value : null; }
function hash(value: unknown): string | null { return typeof value === 'string' && HASH.test(value) ? value : null; }
function id(value: unknown): string | null { return typeof value === 'string' && ID.test(value) && !INVISIBLE.test(value) ? value : null; }
function code(value: unknown): string | null { return typeof value === 'string' && CODE.test(value) ? value : null; }
function enumValue<T extends string>(value: unknown, choices: readonly T[]): T | null { return typeof value === 'string' && containsString(choices, value) ? value as T : null; }
function freeze<T>(value: T): T { return Object.freeze(value); }
function dangerousArgumentKey(key: string): boolean {
  const compact = key.replace(/[^a-z0-9]/giu, '').toLowerCase();
  // 'intent' and 'expectation' are response-envelope narration fields (ADR
  // 0009). Inside executable arguments they are always rejected so display
  // text can never ride along as a parameter.
  return compact === 'id' || compact.endsWith('id') || containsString(['confirmed', 'allowui', 'authority', 'authoritytoken', 'authorization', 'credential', 'credentials', 'secret', 'token', 'password', 'path', 'filepath', 'file', 'url', 'provider', 'providercallid', 'callid', 'thoughtsignature', 'documentid', 'layerid', 'pixel', 'pixels', 'image', 'remotecontent', 'intent', 'expectation'], compact);
}

const INTENT_STRIP = new RegExp(INVISIBLE.source, 'gu');

/** Lone surrogates are not UTF-8 data; fail closed before digesting them. */
function wellFormedText(value: string): boolean {
  try { encodeURIComponent(value); return true; } catch { return false; }
}

/**
 * Bounded display-only model narration (ADR 0009). Sanitization normalizes to
 * NFKC, strips control/bidi/zero-width characters, and collapses whitespace.
 * An intent that is empty after stripping or longer than 280 characters after
 * sanitization is rejected rather than repaired. The result carries zero
 * authority and must never be stored in a run receipt or history handoff.
 */
export function sanitizeAgentIntentV1(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096 || !wellFormedText(value)) return null;
  const stripped = value.normalize('NFKC').replace(INTENT_STRIP, '').replace(/\s+/gu, ' ').trim();
  if (stripped.length === 0 || stripped.length > MAX_AGENT_INTENT_CHARS) return null;
  return stripped;
}

/**
 * Opaque bounded outcome prediction (ADR 0009). The protocol validates only
 * size, UTF-8 well-formedness, and plain-JSON shape; the expectation grammar
 * itself is owned by a separate machine-check contract and is never executed.
 */
export function parseAgentExpectationV1(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || !wellFormedText(value)) return null;
  if (!encodedWithin(value, MAX_AGENT_EXPECTATION_BYTES)) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    canonicalStableJson(parsed);
  } catch { return null; }
  return value;
}

/**
 * ADR 0009 NDJSON turn-stream grammar. Streaming is a transport-legibility
 * layer only: the proposal envelope inside the stream is re-validated exactly
 * like the blocking JSON reply, budgets and digest domains are untouched, and
 * every malformed stream fails closed at the browser boundary.
 */
export const AGENT_TURN_STREAM_MAX_EVENTS = 64;
export const MAX_AGENT_TURN_STREAM_EVENT_BYTES = 4096;
export const AGENT_TURN_STREAM_STAGES = ['preparing', 'request-sent', 'provider-response', 'validating'] as const;
export type AgentTurnStreamStageV1 = typeof AGENT_TURN_STREAM_STAGES[number];
export type AgentTurnStreamEventV1 =
  | { readonly kind: 'status'; readonly seq: number; readonly stage: AgentTurnStreamStageV1 }
  | { readonly kind: 'intent-delta'; readonly seq: number; readonly text: string }
  | { readonly kind: 'proposal'; readonly seq: number; readonly envelope: Record<string, unknown> }
  | { readonly kind: 'terminal'; readonly seq: number; readonly outcome: 'proposal' | 'failure'; readonly code: string | null };

/**
 * Strict single-event parser for the closed `{kind, seq}` stream grammar.
 * Ordering, contiguity, cumulative-intent, and exactly-one-terminal rules are
 * enforced by the stream consumer; this parser owns per-event shape only.
 * `intent-delta` text is model-authored display data: it must be bounded,
 * well-formed, and free of control/bidi/zero-width characters, and the
 * consumer must additionally prove the concatenation equals the digest-bound
 * envelope `intent` before anything streamed is trusted for display history.
 */
export function parseAgentTurnStreamEventV1(value: unknown): AgentTurnStreamEventV1 | null {
  const r = ownRecord(value);
  if (!r) return null;
  const seq = int(r.seq, 1, AGENT_TURN_STREAM_MAX_EVENTS);
  if (seq === null) return null;
  if (r.kind === 'status') {
    if (!hasExactKeys(r, ['kind', 'seq', 'stage'])) return null;
    const stage = enumValue(r.stage, AGENT_TURN_STREAM_STAGES);
    return stage ? freeze({ kind: 'status', seq, stage } as const) : null;
  }
  if (r.kind === 'intent-delta') {
    if (!hasExactKeys(r, ['kind', 'seq', 'text'])) return null;
    const text = r.text;
    if (typeof text !== 'string' || text.length === 0 || text.length > MAX_AGENT_INTENT_CHARS || !wellFormedText(text) || INVISIBLE.test(text)) return null;
    return freeze({ kind: 'intent-delta', seq, text } as const);
  }
  if (r.kind === 'proposal') {
    if (!hasExactKeys(r, ['kind', 'seq', 'envelope'])) return null;
    const envelope = ownRecord(r.envelope);
    return envelope ? freeze({ kind: 'proposal', seq, envelope } as const) : null;
  }
  if (r.kind === 'terminal') {
    if (r.outcome === 'proposal') {
      return hasExactKeys(r, ['kind', 'seq', 'outcome']) ? freeze({ kind: 'terminal', seq, outcome: 'proposal', code: null } as const) : null;
    }
    if (r.outcome !== 'failure' || !hasExactKeys(r, ['kind', 'seq', 'outcome', 'code'])) return null;
    const failureCode = code(r.code);
    return failureCode ? freeze({ kind: 'terminal', seq, outcome: 'failure', code: failureCode } as const) : null;
  }
  return null;
}

/** Strict operator-feedback parser; the consent flag must be literally true. */
export function parseAgentOperatorFeedbackV1(value: unknown): AgentOperatorFeedbackV1 | null {
  const r = exact(value, ['text', 'consentAcknowledged']);
  if (!r || r.consentAcknowledged !== true) return null;
  const text = safeGoalText(r.text, 1, MAX_AGENT_OPERATOR_FEEDBACK_CHARS);
  if (!text || !/[^\s]/u.test(text)) return null;
  return freeze({ text, consentAcknowledged: true });
}

export function normalizeAgentRunBudgetV1(value: unknown): AgentRunBudgetV1 | null {
  const r = exact(value, ['maxTurns', 'maxMutations', 'maxVisualObservations']); if (!r) return null;
  const maxTurns = int(r.maxTurns, 1, MAX_AGENT_TURNS), maxMutations = int(r.maxMutations, 0, MAX_AGENT_MUTATIONS), maxVisualObservations = int(r.maxVisualObservations, 0, MAX_AGENT_VISUAL_OBSERVATIONS);
  return maxTurns === null || maxMutations === null || maxVisualObservations === null ? null : freeze({ maxTurns, maxMutations, maxVisualObservations });
}
export const parseAgentRunBudgetV1 = normalizeAgentRunBudgetV1;

function parseBinding(value: unknown): AgentLocalBindingV1 | null {
  const r = exact(value, ['documentId', 'revision', 'width', 'height']); if (!r) return null;
  const documentId = id(r.documentId), revision = int(r.revision, 0, 2 ** 31 - 1), width = int(r.width, 1, 100_000), height = int(r.height, 1, 100_000);
  return documentId === null || revision === null || width === null || height === null ? null : freeze({ documentId, revision, width, height });
}
function parsePreview(value: unknown): AgentPreviewV1 | null {
  const r = exact(value, ['dataUrl', 'sha256', 'byteLength', 'width', 'height']); if (!r) return null;
  const dataUrl = safeText(r.dataUrl, 22, 1_398_126), sha256 = hash(r.sha256), byteLength = int(r.byteLength, 1, 1_048_576), width = int(r.width, 1, 768), height = int(r.height, 1, 768);
  if (!dataUrl || !dataUrl.startsWith('data:image/png;base64,') || !sha256 || byteLength === null || width === null || height === null) return null;
  const payload = dataUrl.slice('data:image/png;base64,'.length);
  const decodedBytes = Math.floor(payload.length * 3 / 4) - (payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(payload) || decodedBytes !== byteLength || decodedBytes > 1_048_576 || !payload.startsWith('iVBORw0KGgo')) return null;
  return freeze({ dataUrl, sha256, byteLength, width, height });
}
function parseObservationSummary(value: unknown): AgentObservationV1['summary'] | null {
  const source = ownRecord(value); if (!source) return null;
  const r = exact(value, ['document', 'activeLayer', 'selection', 'structure']); if (!r) return null;
  let document: AgentObservationV1['summary']['document'] = null;
  if (r.document !== null) { const d = exact(r.document, ['width', 'height', 'revision']); if (!d) return null; const width = int(d.width, 1, 100_000), height = int(d.height, 1, 100_000), revision = int(d.revision, 0, 2 ** 31 - 1); if (width === null || height === null || revision === null) return null; document = freeze({ width, height, revision }); }
  let activeLayer: AgentObservationV1['summary']['activeLayer'] = null;
  if (r.activeLayer !== null) { const a = exact(r.activeLayer, ['type', 'visible', 'locked', 'effectCount', 'maskCount', 'styleCount']); if (!a) return null; const type = enumValue(a.type, ['raster', 'group', 'adjustment', 'unknown'] as const), visible = bool(a.visible), locked = bool(a.locked), effectCount = int(a.effectCount, 0, 10_000), maskCount = int(a.maskCount, 0, 10_000), styleCount = int(a.styleCount, 0, 10_000); if (!type || visible === null || locked === null || effectCount === null || maskCount === null || styleCount === null) return null; activeLayer = freeze({ type, visible, locked, effectCount, maskCount, styleCount }); }
  let selection: AgentObservationV1['summary']['selection'] = null;
  if (r.selection !== null) { const s = exact(r.selection, ['x', 'y', 'width', 'height', 'feather']); if (!s) return null; const x = int(s.x, -100_000, 100_000), y = int(s.y, -100_000, 100_000), width = int(s.width, 0, 100_000), height = int(s.height, 0, 100_000), feather = int(s.feather, 0, 100_000); if (x === null || y === null || width === null || height === null || feather === null) return null; selection = freeze({ x, y, width, height, feather }); }
  const st = exact(r.structure, ['layerCount', 'groupCount', 'visibleLayerCount']); if (!st) return null;
  const layerCount = int(st.layerCount, 0, 100_000), groupCount = int(st.groupCount, 0, 100_000), visibleLayerCount = int(st.visibleLayerCount, 0, 100_000);
  if (layerCount === null || groupCount === null || visibleLayerCount === null || groupCount > layerCount || visibleLayerCount > layerCount) return null;
  const structure = freeze({ layerCount, groupCount, visibleLayerCount });
  return freeze({ document, activeLayer, selection, structure });
}
export function parseAgentObservationV1(value: unknown, allowPreview = false): AgentObservationV1 | null {
  const r = ownRecord(value); if (!r) return null;
  const required = ['localBinding','observationDigest','commandCatalogGeneration','summary'];
  const allowed = [...required, 'documentGraph', ...(allowPreview ? ['preview'] : [])];
  if (!hasRequiredAndOnlyKeys(r, required, allowed)) return null;
  const localBinding = r.localBinding === null ? null : parseBinding(r.localBinding), observationDigest = hash(r.observationDigest), commandCatalogGeneration = hash(r.commandCatalogGeneration), summary = parseObservationSummary(r.summary), documentGraph = r.documentGraph === undefined ? undefined : parseAgentDocumentGraphV1(r.documentGraph), preview = allowPreview && r.preview !== undefined ? parsePreview(r.preview) : undefined;
  if ((r.localBinding !== null && !localBinding) || !observationDigest || !commandCatalogGeneration || !summary || (r.documentGraph !== undefined && !documentGraph) || (allowPreview && r.preview !== undefined && !preview)) return null;
  if (localBinding && summary.document && (localBinding.revision !== summary.document.revision || localBinding.width !== summary.document.width || localBinding.height !== summary.document.height)) return null;
  if (documentGraph && (!localBinding
    || documentGraph.document.revision !== localBinding.revision
    || documentGraph.document.width !== localBinding.width
    || documentGraph.document.height !== localBinding.height
    || documentGraph.layers.length !== summary.structure.layerCount)) return null;
  return freeze({
    localBinding,
    observationDigest,
    commandCatalogGeneration,
    summary,
    ...(documentGraph ? { documentGraph } : {}),
    ...(preview ? { preview } : {}),
  });
}

function parseJournal(value: unknown): readonly AgentJournalEntryV1[] | null {
  if (!denseDataArray(value, MAX_AGENT_JOURNAL_ENTRIES)) return null;
  const parsed: AgentJournalEntryV1[] = [];
  for (let index = 0; index < value.length; index++) { const r = exact(value[index], ['turn','actionId','kind','tool','outcome','sideEffect','revisionBefore','revisionAfter','summaryCode','errorCode']); if (!r) return null; const turn = int(r.turn, 1, MAX_AGENT_TURNS), actionId = id(r.actionId), kind = enumValue(r.kind, ['observation','tool-call','proposal','execution','validation'] as const), tool = enumValue(r.tool, ['none', ...AGENT_TOOL_NAMES] as const), outcome = enumValue(r.outcome, ['ok','rejected','failed','skipped'] as const), sideEffect = enumValue(r.sideEffect, ['none','visual-observation','mutation','local-region-review'] as const), revisionBefore = int(r.revisionBefore, 0, 2 ** 31 - 1), revisionAfter = int(r.revisionAfter, 0, 2 ** 31 - 1), summaryCode = enumValue(r.summaryCode, JOURNAL_SUMMARY_CODES), errorCode = r.errorCode === null ? null : enumValue(r.errorCode, JOURNAL_ERROR_CODES); if (turn === null || !actionId || !kind || !tool || !outcome || !sideEffect || revisionBefore === null || revisionAfter === null || !summaryCode || errorCode === null && r.errorCode !== null) return null; if (index > 0 && parsed[index - 1]!.turn > turn) return null; for (let prior = 0; prior < parsed.length; prior += 1) if (parsed[prior]!.actionId === actionId) return null; appendArrayItem(parsed, freeze({ turn, actionId, kind, tool, outcome, sideEffect, revisionBefore, revisionAfter, summaryCode, errorCode })); }
  return freeze(parsed);
}
function parseAgentRunContinuationContextV1(value: unknown): AgentRunContinuationContextV1 | null {
  const record = exact(value, ['version', 'finalRevision', 'mutations']);
  if (!record || record.version !== 'agent-run-continuation-v2' || !(record.finalRevision === null || int(record.finalRevision, 0, 2 ** 31 - 1) !== null) || !denseDataArray(record.mutations, MAX_AGENT_MUTATIONS)) return null;
  const mutations: AgentRunContinuationContextV1['mutations'][number][] = [];
  for (let index = 0; index < record.mutations.length; index += 1) {
    const entry = exact(record.mutations[index], ['tool', 'summaryCode', 'outcome']);
    const tool = entry ? enumValue(entry.tool, AGENT_TOOL_NAMES) : null;
    const summaryCode = entry ? enumValue(entry.summaryCode, JOURNAL_SUMMARY_CODES) : null;
    if (!entry || !tool || !summaryCode || entry.outcome !== 'ok') return null;
    appendArrayItem(mutations, freeze({ tool, summaryCode, outcome: 'ok' as const }));
  }
  return freeze({ version: 'agent-run-continuation-v2', finalRevision: record.finalRevision as number | null, mutations: freeze(mutations) });
}
function plainArgs(value: unknown, depth = 0): unknown | null {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return safeText(value, 0, 2_000);
  if (depth >= 5) return null;
  if (arrayIsArray(value)) { if (!denseDataArray(value, 32)) return null; const output: unknown[] = []; for (let index = 0; index < value.length; index += 1) { const item = value[index]; const parsed = plainArgs(item, depth + 1); if (parsed === null && item !== null) return null; appendArrayItem(output, parsed); } return freeze(output); }
  const record = ownRecord(value); if (!record || objectKeys(record).length > 32) return null; const output: Record<string, unknown> = Object.create(null); const keys = objectKeys(record); for (let index = 0; index < keys.length; index += 1) { const key = keys[index]!; if (!safeText(key, 1, 64) || dangerousArgumentKey(key)) return null; const parsed = plainArgs(record[key], depth + 1); if (parsed === null && record[key] !== null) return null; output[key] = parsed; } return freeze(output);
}
function singleRecipeArgs(value: unknown): Readonly<Record<string, unknown>> | null {
  const source = exact(value, ['steps']);
  if (!source || !denseDataArray(source.steps, MAX_AGENT_RECIPE_STEPS_PER_PROPOSAL) || source.steps.length !== MAX_AGENT_RECIPE_STEPS_PER_PROPOSAL) return null;
  const parsed = plainArgs(value);
  return parsed && !arrayIsArray(parsed) ? ownRecord(parsed) : null;
}
const INSPECTION_METRICS = [
  'luminance-percentiles', 'channel-means', 'clipping', 'contrast', 'noise', 'edge-sharpness', 'alpha-coverage',
] as const satisfies readonly AgentImageInspectionMetric[];
const INSPECTION_SCOPES_V1 = ['document', 'active-layer', 'selection'] as const satisfies readonly AgentImageInspectionScope[];
const INSPECTION_SCOPES_V2 = ['rect'] as const satisfies readonly AgentImageInspectionScope[];

/** Strict request parser paired with the local numerical inspection primitive. */
function parseAgentInspectImageArgsV1(value: unknown): Readonly<{ scope: AgentImageInspectionScope; metrics: readonly AgentImageInspectionMetric[] }> | null {
  const parsed = parseAgentImageInspectionRequestV1(value);
  if (!parsed || parsed.scope === 'rect') return null;
  const metrics: AgentImageInspectionMetric[] = [];
  for (let index = 0; index < parsed.metrics.length; index += 1) {
    const descriptor = ownDescriptor(parsed.metrics, String(index));
    if (!descriptor || !('value' in descriptor)) return null;
    appendArrayItem(metrics, descriptor.value as AgentImageInspectionMetric);
  }
  return freeze({ scope: parsed.scope, metrics: freeze(metrics) });
}
function parseAgentInspectRectArgsV2(value: unknown): Readonly<{ scope: 'rect'; metrics: readonly AgentImageInspectionMetric[]; rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } }> | null {
  const parsed = parseAgentRectInspectionRequestV2(value);
  if (!parsed?.rect) return null;
  return freeze({ scope: 'rect', metrics: parsed.metrics, rect: freeze({ ...parsed.rect }) });
}

function emptyArgs(value: unknown): Readonly<Record<string, never>> | null {
  return exact(value, []) ? freeze(Object.create(null) as Record<string, never>) : null;
}

function parseInspectionMetricValue(metric: AgentImageInspectionMetric, value: unknown): unknown | null {
  const keys = metric === 'luminance-percentiles' ? ['p01', 'p50', 'p99']
    : metric === 'channel-means' ? ['blue', 'green', 'red']
      : metric === 'clipping' ? ['highlights', 'shadows']
        : metric === 'contrast' ? ['p01ToP99']
          : metric === 'noise' ? ['localResidual']
            : metric === 'edge-sharpness' ? ['adjacentRgbDelta']
              : ['meanOpacity', 'nonTransparent'];
  const r = exact(value, keys);
  if (!r) return null;
  const output: Record<string, number> = Object.create(null);
  for (let index = 0; index < keys.length; index += 1) { const key = keys[index]!; const parsed = int(r[key], 0, 10_000); if (parsed === null) return null; output[key] = parsed; }
  return freeze(output);
}

/** Exact safe result parser. It intentionally admits only numeric measurements, never pixels or identity. */
function parseAgentImageInspectionResult(value: unknown, scopes: readonly AgentImageInspectionScope[]): AgentImageInspectionV1 | null {
  const r = exact(value, ['version', 'scope', 'sampleCount', 'metrics', 'digest']);
  if (!r || r.version !== AGENT_IMAGE_INSPECTION_V1) return null;
  const scope = enumValue(r.scope, scopes), sampleCount = int(r.sampleCount, 1, 65_536), digest = hash(r.digest);
  const metricsRecord = ownRecord(r.metrics);
  if (!scope || sampleCount === null || !digest || !metricsRecord || objectKeys(metricsRecord).length < 1 || objectKeys(metricsRecord).length > INSPECTION_METRICS.length) return null;
  const metrics: Record<string, unknown> = Object.create(null);
  const metricKeys = objectKeys(metricsRecord);
  for (let index = 0; index < metricKeys.length; index += 1) {
    const key = metricKeys[index]!;
    const metric = enumValue(key, INSPECTION_METRICS);
    if (!metric) return null;
    const parsed = parseInspectionMetricValue(metric, metricsRecord[key]);
    if (!parsed) return null;
    metrics[metric] = parsed;
  }
  return freeze({ version: AGENT_IMAGE_INSPECTION_V1, scope, sampleCount, metrics: freeze(metrics), digest });
}
/** V1 inspection receipts are explicitly non-spatial. */
export function parseAgentImageInspectionResultV1(value: unknown): AgentImageInspectionV1 | null {
  return parseAgentImageInspectionResult(value, INSPECTION_SCOPES_V1);
}
/** Separate V2 rect receipt parser; it is never admitted as a V1 image read. */
export function parseAgentRectInspectionResultV2(value: unknown): AgentImageInspectionV1 | null {
  return parseAgentImageInspectionResult(value, INSPECTION_SCOPES_V2);
}

function parseReadResults(value: unknown): readonly AgentReadResultV1[] | null {
  if (value === undefined) return freeze([]);
  if (!denseDataArray(value, 4)) return null;
  const parsed: AgentReadResultV1[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = ownDescriptor(value, String(index));
    const r = descriptor && 'value' in descriptor ? exact(descriptor.value, ['actionId', 'observationDigest', 'documentRevision', 'result']) : null;
    const actionId = r ? id(r.actionId) : null, observationDigest = r ? hash(r.observationDigest) : null;
    const documentRevision = r ? int(r.documentRevision, 0, 2 ** 31 - 1) : null;
    const result = r ? (ownRecord(r.result)?.scope === 'rect' ? parseAgentRectInspectionResultV2(r.result) : parseAgentImageInspectionResultV1(r.result)) : null;
    if (!descriptor?.enumerable || !r || !actionId || !observationDigest || documentRevision === null || !result) return null;
    for (let prior = 0; prior < parsed.length; prior += 1) if (parsed[prior]!.actionId === actionId) return null;
    appendArrayItem(parsed, freeze({ actionId, observationDigest, documentRevision, result }));
  }
  return freeze(parsed);
}
function parseCheckpointDiffResults(value: unknown): readonly AgentCheckpointDiffReceiptV1[] | null {
  if (value === undefined) return freeze([]);
  if (!denseDataArray(value, 4)) return null;
  const parsed: AgentCheckpointDiffReceiptV1[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const entry = exact(value[index], ['actionId', 'observationDigest', 'result']);
    const actionId = entry ? id(entry.actionId) : null;
    const observationDigest = entry ? hash(entry.observationDigest) : null;
    const rawResult = entry?.result;
    const source = ownRecord(rawResult);
    const width = source ? int(source.documentWidth, 1, 100_000) : null;
    const height = source ? int(source.documentHeight, 1, 100_000) : null;
    const result = width !== null && height !== null ? parseAgentCheckpointDiffResultV1(rawResult, { width, height }) : null;
    if (!entry || !actionId || !observationDigest || !result) return null;
    for (let prior = 0; prior < parsed.length; prior += 1) if (parsed[prior]!.actionId === actionId) return null;
    appendArrayItem(parsed, freeze({ actionId, observationDigest, result }));
  }
  return freeze(parsed);
}
function parseAgentToolArgsV1(parser: AgentToolArgsParserV1, value: unknown): unknown | null {
  switch (parser) {
    case 'empty': return emptyArgs(value);
    case 'plain': return plainArgs(value);
    case 'single-recipe': return singleRecipeArgs(value);
    case 'set-layer-properties': return parseAgentSetLayerPropertiesV1(value);
    case 'inspect-image': return parseAgentInspectImageArgsV1(value);
    case 'inspect-rect': return parseAgentInspectRectArgsV2(value);
    case 'add-adjustment': return parseAgentAddAdjustmentV1(value);
    case 'transform-layer': return parseAgentLayerTransformV1(value);
    case 'transform-raster-layer': return parseAgentRasterTransformV1(value);
    case 'resize-canvas': return parseAgentResizeCanvasV1(value);
    case 'apply-portable-look': return parseAgentApplyPortableLookV1(value);
    case 'add-text-layer': return parseAgentAddTextLayerV1(value);
    case 'manage-effect': return parseAgentManageEffectV1(value);
    case 'manage-selection': return parseAgentManageSelectionV1(value);
    case 'manage-layer-stack': return parseAgentManageLayerStackV1(value);
    case 'manage-layer-mask': return parseAgentManageLayerMaskV1(value);
    case 'request-export': return parseAgentExportRequestV1(value);
  }
}

export function parseAgentProposalV1(value: unknown): AgentProposalV1 | null {
  const r = ownRecord(value); if (!r || typeof r.kind !== 'string') return null;
  if (r.kind === 'tool-call') { const x = exact(r, ['kind','tool','args']); if (!x) return null; if (x.tool === 'gimpshop.select_rect') { const a = ownRecord(x.args), rect = a ? ownRecord(a.rect) : null; if (!a || a.version !== 'agent-select-rect-v2' || a.disposition !== 'local-region-review-required' || !rect || !['x','y','width','height'].every((key) => int(rect[key], key === 'width' || key === 'height' ? 1 : 0, 100_000) !== null)) return null; return freeze({ kind: 'local-region-review', reasonCode: 'human-choice-required' }); } const tool = enumValue(x.tool, AGENT_TOOL_NAMES); const args = tool ? parseAgentToolArgsV1(agentToolSurfaceV1(tool).argsParser, x.args) : null; return tool && args && !arrayIsArray(args) ? freeze({ kind: 'tool-call', tool, args: args as Record<string, unknown> }) : null; }
  if (r.kind === 'visual-check') { const x = exact(r, ['kind','reasonCode']); const reasonCode = x && enumValue(x.reasonCode, ['verify-preview','verify-result','inspect-state'] as const); return reasonCode ? freeze({ kind: 'visual-check', reasonCode }) : null; }
  if (r.kind === 'local-region-review') { const x = exact(r, ['kind','reasonCode']); const reasonCode = x && enumValue(x.reasonCode, ['sensitive-location','ambiguous-region','human-choice-required'] as const); return reasonCode ? freeze({ kind: 'local-region-review', reasonCode }) : null; }
  if (r.kind === 'finish') { const x = exact(r, ['kind','outcomeCode']); const outcomeCode = x && enumValue(x.outcomeCode, ['completed','no-safe-action','needs-user-input','budget-exhausted'] as const); return outcomeCode ? freeze({ kind: 'finish', outcomeCode }) : null; }
  if (r.kind === 'capability-gap') { const x = exact(r, ['kind','reasonCode']); const reasonCode = x && enumValue(x.reasonCode, ['unsupported-command','missing-observation','local-companion-unavailable'] as const); return reasonCode ? freeze({ kind: 'capability-gap', reasonCode }) : null; }
  // ADR 0013 sixth kind. This is the WIRE parse: like every other kind it
  // answers value-or-null. The operator-facing parse that names *why* a plan
  // was refused lives in `agentRunPlan.ts`, which may not be imported here —
  // the operation-class vocabulary reaches the recipe catalog, and this module
  // must not pull that graph toward the entry chunk (AGENTS.md IMP13
  // guardrail). `agentRunPlan.test.ts` pins the two parsers to agree.
  if (r.kind === 'plan-proposal') {
    const x = exact(r, ['kind', 'steps']);
    if (!x || !denseDataArray(x.steps, AGENT_PLAN_MAX_STEPS_V1) || x.steps.length < AGENT_PLAN_MIN_STEPS_V1) return null;
    const steps: AgentPlanStepV1[] = [];
    for (let index = 0; index < x.steps.length; index += 1) {
      const step = ownRecord(x.steps[index]);
      if (!step || (!hasExactKeys(step, ['tool', 'targetKind']) && !hasExactKeys(step, ['tool', 'targetKind', 'operation']))) return null;
      const tool = step ? enumValue(step.tool, AGENT_TOOL_NAMES) : null;
      const targetKind = step ? enumValue(step.targetKind, AGENT_PLAN_TARGET_KINDS_V1) : null;
      const operation = step?.operation;
      if (!step || !tool || !targetKind || (operation !== undefined && (typeof operation !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/u.test(operation)))) return null;
      appendArrayItem(steps, freeze({ tool, targetKind, ...(operation === undefined ? {} : { operation }) }));
    }
    return freeze({ kind: 'plan-proposal', steps: freeze(steps) });
  }
  return null;
}
export function proposalSideEffectV1(proposal: AgentProposalV1): AgentSideEffectV1 { if (proposal.kind === 'visual-check' || proposal.kind === 'local-region-review') return proposal.kind === 'visual-check' ? 'visual-observation' : 'local-region-review'; return proposal.kind === 'tool-call' ? agentToolSurfaceV1(proposal.tool).sideEffect : 'none'; }
export const proposalConsumesMutationV1 = (proposal: AgentProposalV1): boolean => proposalSideEffectV1(proposal) === 'mutation';
export const proposalConsumesVisualBudgetV1 = (proposal: AgentProposalV1): boolean => proposalSideEffectV1(proposal) === 'visual-observation';
export function agentJournalHasPostMutationVisualEvidenceV1(journal: readonly AgentJournalEntryV1[]): boolean {
  let lastMutation = -1;
  let lastVisual = -1;
  for (let index = 0; index < journal.length; index += 1) {
    const entry = journal[index];
    if (!entry) return false;
    if (entry.sideEffect === 'mutation' && entry.outcome !== 'skipped') lastMutation = index;
    if (entry.sideEffect === 'visual-observation' && entry.outcome === 'ok') lastVisual = index;
  }
  return lastMutation < 0 || lastVisual > lastMutation;
}

export function parseAgentTurnRequestV1(value: unknown, allowPreview = false): AgentTurnRequestV1 | null {
  const candidate = ownRecord(value);
  if (!candidate) return null;
  const required = ['version','runId','turn','goal','budget','observation','journal','allowRemoteContent'];
  const allowed = ['version','runId','turn','goal','budget','observation','journal','allowRemoteContent','readResults','checkpointDiffResults','continuation','operatorFeedback'];
  if (!hasRequiredAndOnlyKeys(candidate, required, allowed)) return null;
  const r = candidate; if (r.version !== AGENT_RUN_PROTOCOL_VERSION || r.allowRemoteContent !== true) return null;
  const runId = id(r.runId), turn = int(r.turn, 1, MAX_AGENT_TURNS), goal = safeGoalText(r.goal, 1, 2000), budget = parseAgentRunBudgetV1(r.budget), observation = parseAgentObservationV1(r.observation, allowPreview), journal = parseJournal(r.journal), readResults = parseReadResults(r.readResults), checkpointDiffResults = parseCheckpointDiffResults(r.checkpointDiffResults);
  const continuation = r.continuation === undefined ? undefined : parseAgentRunContinuationContextV1(r.continuation);
  const operatorFeedback = r.operatorFeedback === undefined ? undefined : parseAgentOperatorFeedbackV1(r.operatorFeedback);
  if (r.continuation !== undefined && !continuation) return null;
  if (r.operatorFeedback !== undefined && !operatorFeedback) return null;
  if (!runId || turn === null || !goal || !/[^\s]/u.test(goal) || !budget || !observation || !journal || !readResults || !checkpointDiffResults || turn > budget.maxTurns || (continuation !== undefined && (turn !== 1 || journal.length !== 0))) return null;
  let mutations = 0;
  let visuals = 0;
  for (let index = 0; index < journal.length; index += 1) {
    const entry = journal[index];
    if (!entry || entry.turn >= turn) return null;
    if (entry.sideEffect === 'mutation' && entry.outcome !== 'skipped') mutations += 1;
    if (entry.sideEffect === 'visual-observation' && entry.outcome === 'ok') visuals += 1;
  }
  return mutations > budget.maxMutations || visuals > budget.maxVisualObservations ? null : freeze({ version: AGENT_RUN_PROTOCOL_VERSION, runId, turn, goal, budget, observation, journal, readResults, checkpointDiffResults, ...(continuation ? { continuation } : {}), ...(operatorFeedback ? { operatorFeedback } : {}), allowRemoteContent: true });
}
export function parseAgentTurnResponseV1(value: unknown, localDocumentId?: string, bounds?: { width: number; height: number }): AgentTurnResponseV1 | null {
  const r = ownRecord(value); if (!r || !hasRequiredAndOnlyKeys(r, ['version','runId','turn','model','profile','proposal','actionId','actionDigest','basedOnObservationDigest'], ['version','runId','turn','model','profile','proposal','actionId','actionDigest','basedOnObservationDigest','intent','expectation','reviewProposalV2']) || r.version !== AGENT_RUN_PROTOCOL_VERSION || r.profile !== AGENT_RUN_PROFILE) return null;
  const runId = id(r.runId), turn = int(r.turn, 1, MAX_AGENT_TURNS), model = safeText(r.model, 1, 100), proposal = parseAgentProposalV1(r.proposal), actionId = id(r.actionId), actionDigest = hash(r.actionDigest), basedOnObservationDigest = hash(r.basedOnObservationDigest);
  const reviewProposalV2 = r.reviewProposalV2 === undefined ? undefined : bounds ? parseAgentSelectRectProposalV2(r.reviewProposalV2, bounds) : null;
  // Narration must already be in canonical sanitized form on the wire; the
  // trust boundary rejects rather than repairs a non-canonical value.
  const intent = r.intent === undefined ? undefined : (typeof r.intent === 'string' && sanitizeAgentIntentV1(r.intent) === r.intent ? r.intent : null);
  const expectation = r.expectation === undefined ? undefined : parseAgentExpectationV1(r.expectation);
  if ((r.intent !== undefined && !intent) || (r.expectation !== undefined && !expectation)) return null;
  if (!runId || turn === null || !model || !proposal || !actionId || !actionDigest || !basedOnObservationDigest || (r.reviewProposalV2 !== undefined && !reviewProposalV2) || (reviewProposalV2 && proposal.kind !== 'local-region-review') || (localDocumentId && containsExactString(value, localDocumentId))) return null;
  return freeze({ version: AGENT_RUN_PROTOCOL_VERSION, runId, turn, model, profile: AGENT_RUN_PROFILE, proposal, actionId, actionDigest, basedOnObservationDigest, ...(intent ? { intent } : {}), ...(expectation ? { expectation } : {}), ...(reviewProposalV2 ? { reviewProposalV2 } : {}) });
}

function containsExactString(value: unknown, needle: string, depth = 0): boolean {
  if (depth > 12) return true;
  if (typeof value === 'string') return value === needle;
  if (arrayIsArray(value)) {
    if (!denseDataArray(value, 1_024)) return true;
    for (let index = 0; index < value.length; index += 1) if (containsExactString(value[index], needle, depth + 1)) return true;
    return false;
  }
  const record = ownRecord(value);
  if (!record) return false;
  const keys = objectKeys(record);
  for (let index = 0; index < keys.length; index += 1) if (containsExactString(record[keys[index]!], needle, depth + 1)) return true;
  return false;
}

function encodedWithin(text: string, maximum: number): boolean { if (text.length > maximum) return false; try { return encoder.encode(text).byteLength <= maximum; } catch { return false; } }
/**
 * Agent Run historically canonicalized repeated references as repeated JSON
 * values. Keep that wire behavior at this compatibility boundary while the
 * shared core deliberately rejects aliases for untrusted parser inputs.
 */
function dealiasedProtocolJson(value: unknown): unknown {
  const ancestors = new Set<object>();
  let nodes = 0;
  let stringCodeUnits = 0;
  let outputBytes = 0;
  const addOutput = (text: string): void => {
    outputBytes += encoder.encode(text).byteLength;
    if (outputBytes > AUTOMATION_CORE_BUDGETS.agentRunProtocol.maxUtf8Bytes) throw new TypeError('Protocol value exceeds output budget.');
  };
  const addString = (text: string): void => {
    stringCodeUnits += text.length;
    if (stringCodeUnits > AUTOMATION_CORE_BUDGETS.agentRunProtocol.maxStringCodeUnits) throw new TypeError('Protocol value exceeds string budget.');
  };
  const visit = (current: unknown, depth: number): unknown => {
    if (++nodes > AUTOMATION_CORE_BUDGETS.agentRunProtocol.maxNodes || depth > AUTOMATION_CORE_BUDGETS.agentRunProtocol.maxDepth) throw new TypeError('Protocol value exceeds structural budget.');
    if (current === null || typeof current === 'boolean') { addOutput(JSON.stringify(current)); return current; }
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new TypeError('Protocol value is not JSON data.');
      addOutput(JSON.stringify(current));
      return current;
    }
    if (typeof current === 'string') { addString(current); addOutput(JSON.stringify(current)); return current; }
    if (typeof current !== 'object') throw new TypeError('Protocol value is not JSON data.');
    if (ancestors.has(current)) throw new TypeError('Protocol value contains a cycle.');
    ancestors.add(current);
    try {
      if (arrayIsArray(current)) {
      const prototype = objectPrototypeOf(current);
      if ((prototype !== Array.prototype && prototype !== null) || ownSymbols(current).length !== 0) throw new TypeError('Protocol array is not native data.');
      const length = ownDescriptor(current, 'length');
      if (!length || !own.call(length, 'value') || !Number.isSafeInteger(length.value) || length.value < 0 || objectKeys(current).length !== length.value) throw new TypeError('Protocol array is not dense data.');
      if (length.value > AUTOMATION_CORE_BUDGETS.agentRunProtocol.maxNodes - nodes) throw new TypeError('Protocol value exceeds structural budget.');
      const output: unknown[] = [];
      addOutput('[');
      for (let index = 0; index < length.value; index += 1) {
        const descriptor = ownDescriptor(current, String(index));
        if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) throw new TypeError('Protocol array is not dense data.');
        if (index) addOutput(',');
        appendArrayItem(output, visit(descriptor.value, depth + 1));
      }
      addOutput(']');
      return output;
    }
    const record = ownRecord(current); if (!record) throw new TypeError('Protocol value is not a plain data object.');
    const output: Record<string, unknown> = Object.create(null);
    const keys = objectKeys(record);
    if (keys.length > AUTOMATION_CORE_BUDGETS.agentRunProtocol.maxNodes - nodes) throw new TypeError('Protocol value exceeds structural budget.');
    addOutput('{');
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]!;
      const descriptor = ownDescriptor(record, key);
      if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) throw new TypeError('Protocol value is not plain data.');
      addString(key);
      if (index) addOutput(',');
      addOutput(JSON.stringify(key)); addOutput(':');
      defineOwn(output, key, { configurable: true, enumerable: true, value: visit(descriptor.value, depth + 1), writable: true });
    }
    addOutput('}');
    return output;
    } finally { ancestors.delete(current); }
  };
  return visit(value, 0);
}
/** Compatibility export for the Agent Run wire digest contract. */
export function canonicalStableJson(value: unknown): string { return canonicalCore(dealiasedProtocolJson(value), AUTOMATION_CORE_BUDGETS.agentRunProtocol); }
async function sha256Json(value: unknown): Promise<string> {
  const copy = canonicalStableJson(value);
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(copy)));
  let hex = '';
  for (let index = 0; index < bytes.length; index += 1) {
    const byteHex = bytes[index]!.toString(16);
    hex += byteHex.length === 1 ? `0${byteHex}` : byteHex;
  }
  return hex;
}
export async function fingerprintAgentObservationV1(observation: AgentObservationV1): Promise<Readonly<{ observationDigest: string }>> {
  const preview = observation.preview
    ? {
        byteLength: observation.preview.byteLength,
        height: observation.preview.height,
        sha256: observation.preview.sha256,
        width: observation.preview.width,
      }
    : null;
  const providerVisible = {
    commandCatalogGeneration: observation.commandCatalogGeneration,
    documentGraph: observation.documentGraph ?? null,
    preview,
    summary: observation.summary,
  };
  return freeze(Object.assign(Object.create(null), { observationDigest: await sha256Json(providerVisible) }));
}
export async function fingerprintAgentProposalV1(proposal: AgentProposalV1): Promise<Readonly<{ actionDigest: string }>> { return freeze(Object.assign(Object.create(null), { actionDigest: await sha256Json(proposal) })); }

const AGENT_RESPONSE_REVIEW_ADVISORY_DIGEST_VERSION_V1 = 'agent-response-review-advisory-v1' as const;
const AGENT_RESPONSE_NARRATION_DIGEST_VERSION_V1 = 'agent-response-narration-v1' as const;

/** ADR 0009 display/advisory narration correlated into the response digest. */
export interface AgentResponseNarrationV1 {
  readonly expectation: string | null;
  readonly intent: string | null;
}

/**
 * Correlates the local-only rectangle advisory and ADR 0009 narration with the
 * otherwise executable proposal. Existing narration-free non-spatial responses
 * keep their plain V1 proposal digest byte for byte. The advisory and
 * narration digest domains are display/review-only and carry zero authority:
 * they only prevent a different rectangle or “Agent says” text from being
 * substituted within one response between the local companion and the human
 * review.
 */
export async function fingerprintAgentResponseCorrelationV2(
  proposal: AgentProposalV1,
  reviewProposalV2?: AgentSelectRectProposalV2 | null,
  narration?: AgentResponseNarrationV1,
): Promise<Readonly<{ actionDigest: string }>> {
  const intent = narration?.intent ?? null;
  const expectation = narration?.expectation ?? null;
  if (intent === null && expectation === null && !reviewProposalV2) return fingerprintAgentProposalV1(proposal);
  const payload = intent === null && expectation === null
    ? { proposal, reviewProposalV2, version: AGENT_RESPONSE_REVIEW_ADVISORY_DIGEST_VERSION_V1 }
    : { expectation, intent, proposal, reviewProposalV2: reviewProposalV2 ?? null, version: AGENT_RESPONSE_NARRATION_DIGEST_VERSION_V1 };
  return freeze(Object.assign(Object.create(null), { actionDigest: await sha256Json(payload) }));
}
