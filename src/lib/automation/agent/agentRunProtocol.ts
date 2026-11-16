/**
 * Deliberately small, deny-by-default wire contract for the local AI companion.
 * It is not the editor command schema: it only carries bounded, provider-safe
 * observations and proposals between the browser and the companion.
 */

import { parseAgentTextContentUpdateV1 } from './recipe/agentTextContentUpdate';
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
} from './agentImageInspectionProtocol';
import { parseAgentAddAdjustmentV1 } from './agentAdjustment';
import { parseAgentManageEffectV1 } from './agentEffect';
import { parseAgentLayerTransformV1 } from './layer/agentLayerTransform';
import { parseAgentManageLayerStackV1 } from './layer/agentLayerStack';
import { parseAgentManageLayerMaskV1 } from './layer/agentLayerMask';
import { parseAgentRasterTransformV1 } from './agentRasterTransform';
import {
  parseAgentAddTextLayerV1,
  parseAgentApplyPortableLookV1,
  parseAgentResizeCanvasV1,
} from './recipe/agentRecipeActions';
import { parseAgentManageSelectionV1 } from './selection/agentSelection';
import { parseAgentExportRequestV1 } from './agentExportRequest';
// Type-only imports on purpose: a value import of `agentOutcomeAssertion`
// would drag the whole evaluator module (baseline home: the on-demand Agent
// Run chunk) into this precached protocol chunk. The closed lists are
// re-declared below and compile-locked to the source unions in BOTH
// directions, so they cannot drift.
import type { AgentOutcomeComparatorV1, AgentOutcomeMetricV1 } from './agentOutcomeAssertion';
import {
  AGENT_POLICY_FEEDBACK_CODES_V1,
  agentPolicyFeedbackHintForCodeV1,
  type AgentPolicyFeedbackHintIdV1,
} from './agentPolicyFeedback';
import type { AgentExecutionPolicyCode } from './agentExecutionPolicy';

/** ADR 0031 wire copy of the closed outcome vocabulary (see the import note above). */
const OUTCOME_FEEDBACK_METRICS = [
  'luminance-p01', 'luminance-p50', 'luminance-p99',
  'channel-mean-red', 'channel-mean-green', 'channel-mean-blue',
  'clipping-shadows', 'clipping-highlights',
  'contrast-p01-to-p99', 'noise-local-residual', 'edge-sharpness-adjacent-rgb-delta',
  'alpha-mean-opacity', 'alpha-nontransparent-coverage',
  'diff-changed-pixel-coverage', 'diff-mean-absolute-rgba-delta', 'diff-max-absolute-rgba-delta',
  'zone-mean-shadows', 'zone-mean-midtones', 'zone-mean-highlights',
  'white-balance-red-green', 'white-balance-blue-green',
  'diff-mean-delta-e',
] as const satisfies readonly AgentOutcomeMetricV1[];
const OUTCOME_FEEDBACK_COMPARATORS = ['increase', 'decrease', 'within', 'unchanged'] as const satisfies readonly AgentOutcomeComparatorV1[];
// Both-direction pins: `satisfies` above proves membership; these prove completeness.
type OutcomeMetricsComplete = Exclude<AgentOutcomeMetricV1, typeof OUTCOME_FEEDBACK_METRICS[number]> extends never ? true : never;
type OutcomeComparatorsComplete = Exclude<AgentOutcomeComparatorV1, typeof OUTCOME_FEEDBACK_COMPARATORS[number]> extends never ? true : never;
const _outcomeMetricsComplete: OutcomeMetricsComplete = true;
const _outcomeComparatorsComplete: OutcomeComparatorsComplete = true;
void _outcomeMetricsComplete; void _outcomeComparatorsComplete;
import { parseAgentCheckpointDiffResultV1, type AgentCheckpointDiffResultV1 } from './agentObservationContractV2';
import { parseAgentSelectRectProposalV2, type AgentSelectRectProposalV2 } from './agentObservationContractV2';
import {
  AGENT_TOOL_NAMES,
  agentToolSurfaceV1,
  type AgentToolArgsParserV1,
  type AgentToolNameV1,
} from './agentToolSurface';

export { AGENT_TOOL_NAMES, type AgentToolNameV1 } from './agentToolSurface';
import {
  deriveAgentRunMutationAccountingV1,
  MAX_AGENT_JOURNAL_ENTRIES,
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  type AgentRunMutationAccountingRowV1,
} from './run/agentRunLimits';
// The reflection primordials and the wire canonicalizer live in the
// `./agentProtocolJson` leaf so the reviewed-procedure contracts can digest a
// value without importing this hub's whole per-tool parser graph.
import {
  appendArrayItem,
  arrayIsArray,
  canonicalStableJson,
  encoder,
  objectKeys,
  own,
  ownDescriptor,
  ownRecord,
  ownSymbols,
} from './agentProtocolJson';
export { canonicalStableJson } from './agentProtocolJson';

export const AGENT_RUN_PROTOCOL_VERSION = 'agent-run-v1' as const;
export const AGENT_RUN_PROFILE = 'agentic-reasoning-v1' as const;
/** Closed responder-round accounting attached only to Autopilot transport results. */
export type AutopilotProviderRequestCountV1 = 0 | 1 | 2;

export function parseAutopilotProviderRequestCountV1(value: unknown): AutopilotProviderRequestCountV1 | null {
  return value === 0 || value === 1 || value === 2 ? value : null;
}
/**
 * Wire ceilings. A live run receives its actual budget separately.
 *
 * The four ceilings a non-agent durable-storage validator also needs live in
 * the dependency-free `./run/agentRunLimits` leaf and are re-exported here, so this
 * module remains the single place the rest of the codebase reads them from
 * without the leaf's importers dragging this hub's parser graph with them.
 */
export {
  MAX_AGENT_ACCOUNTED_REPAIR_REFUNDS,
  MAX_AGENT_JOURNAL_ENTRIES,
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
} from './run/agentRunLimits';
export const MAX_AGENT_RECIPE_STEPS_PER_PROPOSAL = 1;
export const MAX_AGENT_JSON_BYTES = 1_048_576;
// ADR 0009 legibility bounds. These are narration/steering limits only; every
// budget above is intentionally unchanged.
export const MAX_AGENT_INTENT_CHARS = 280;
export const MAX_AGENT_EXPECTATION_BYTES = 1024;
export const MAX_AGENT_OPERATOR_FEEDBACK_CHARS = 500;

export interface AgentRunBudgetV1 { maxTurns: number; maxMutations: number; maxVisualObservations: number; }
/**
 * Teaching posture for one provider request. This is descriptive wire data
 * only: parsing it never grants local execution or changes the closed tool
 * grammar. Omitting it preserves the reviewed Agent Run request exactly.
 */
export type AgentInteractionModeV1 = 'autopilot';
/** ADR 0022 and ADR 0025: flat runs retain an explicit cost/authority grant. */
export const AGENT_RUN_DEFAULT_BUDGET_V1: Readonly<AgentRunBudgetV1> = Object.freeze({
  maxTurns: 20,
  maxMutations: 4,
  maxVisualObservations: 12,
});
export interface AgentLocalBindingV1 { documentId: string; revision: number; width: number; height: number; }
export interface AgentPreviewV1 { dataUrl: string; sha256: string; byteLength: number; width: number; height: number; }
/** ADR 0033: the per-part and per-preview pixel ceiling (was 768 before the amendment). */
export const MAX_AGENT_PREVIEW_EDGE_V1 = 1024;
/** ADR 0033 preview-manifest grammar: which image parts ride this request, in order. */
export const AGENT_PREVIEW_PART_ROLES_V1 = ['current', 'before', 'after', 'diff', 'crop'] as const;
export type AgentPreviewPartRoleV1 = typeof AGENT_PREVIEW_PART_ROLES_V1[number];
export const MAX_AGENT_PREVIEW_PARTS_V1 = 4;
export interface AgentPreviewManifestPartV1 { readonly role: AgentPreviewPartRoleV1; readonly width: number; readonly height: number; }
/**
 * ADR 0033: one labeled image part riding a verify request beside the primary
 * `observation.preview`. The manifest states the parts; this carries the
 * bytes for every stated part the primary preview slot does not. Same PNG,
 * edge, and byte ceilings as the preview itself.
 */
export interface AgentPreviewPartImageV1 extends AgentPreviewV1 { readonly role: AgentPreviewPartRoleV1; }
export interface AgentPreviewManifestV1 {
  readonly parts: readonly AgentPreviewManifestPartV1[];
  /** The document-space coordinate mapping, stated (ADR 0033 / defect D11). */
  readonly document: Readonly<{ width: number; height: number }>;
  /** Present exactly when a `crop` part is present. */
  readonly cropRect?: Readonly<{ x: number; y: number; width: number; height: number }>;
}
export interface AgentObservationV1 {
  localBinding: AgentLocalBindingV1 | null;
  observationDigest: string;
  commandCatalogGeneration: string;
  /** Provider-safe opaque layer handles, bound to this observation revision. */
  documentGraph?: AgentDocumentGraphV1;
  summary: {
    document: { width: number; height: number; revision: number } | null;
    activeLayer: { type: 'raster' | 'group' | 'adjustment' | 'unknown'; visible: boolean; locked: boolean; effectCount: number; maskCount: number; styleCount: number } | null;
    /** `coverageBps` (ADR 0031) is harness-computed selection coverage of the document. */
    selection: { x: number; y: number; width: number; height: number; feather: number; coverageBps?: number } | null;
    structure: { layerCount: number; groupCount: number; visibleLayerCount: number };
  };
  preview?: AgentPreviewV1;
  /** ADR 0033: harness-computed statement of the image parts riding this request. */
  previewManifest?: AgentPreviewManifestV1;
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
/**
 * ADR 0031 model-facing feedback. Every field is harness-computed from local
 * receipts over closed vocabularies and bounded basis-point integers — an
 * information channel, never a value or authority channel. The model cannot
 * write these fields (they exist only on the request side of the wire), and
 * nothing in them is executable.
 */
export const MAX_AGENT_OUTCOME_FEEDBACK_ROWS_V1 = 6;
export interface AgentOutcomeFeedbackAssertionV1 {
  readonly metric: AgentOutcomeMetricV1;
  readonly comparator: AgentOutcomeComparatorV1;
  readonly targetLoBp: number;
  readonly targetHiBp: number;
  readonly beforeBp: number | null;
  readonly afterBp: number | null;
  readonly deltaBp: number | null;
  readonly pass: boolean;
}
export interface AgentOutcomeFeedbackShortfallV1 {
  readonly metric: AgentOutcomeMetricV1;
  readonly comparator: AgentOutcomeComparatorV1;
  readonly observedBp: number;
  readonly targetLoBp: number;
  readonly targetHiBp: number;
  /** Signed distance to the nearest target bound; negative = below target. */
  readonly shortfallBp: number;
}
export interface AgentOutcomeFeedbackV1 {
  readonly verdict: 'pass' | 'fail' | 'unverifiable';
  readonly assertions: readonly AgentOutcomeFeedbackAssertionV1[];
  readonly aggregateDistanceBp: number;
  /** Absent when empty — never an empty array on the wire. */
  readonly shortfall?: readonly AgentOutcomeFeedbackShortfallV1[];
}
/** ADR 0031: the closed policy code that refused, plus its pinned teaching-string id. */
export interface AgentPolicyFeedbackV1 {
  readonly tool: AgentToolNameV1;
  readonly code: AgentExecutionPolicyCode;
  readonly hint: AgentPolicyFeedbackHintIdV1;
}
export interface AgentTurnRequestV1 { version: typeof AGENT_RUN_PROTOCOL_VERSION; runId: string; turn: number; goal: string; budget: AgentRunBudgetV1; observation: AgentObservationV1; journal: readonly AgentJournalEntryV1[]; /** Optional model-teaching posture; never execution authority. */ interactionMode?: AgentInteractionModeV1; /** Latest first, capped local inspection receipts. */ readResults: readonly AgentReadResultV1[]; /** Latest first, local-only numerical checkpoint receipts. */ checkpointDiffResults?: readonly AgentCheckpointDiffReceiptV1[]; /** ADR 0020 closed context for a new continuation segment's first observation only. */ continuation?: AgentRunContinuationContextV1; /** Optional consented mid-run steering text; never stored in receipts. */ operatorFeedback?: AgentOperatorFeedbackV1; /** ADR 0031: harness-computed expectation outcome of the previous mutation. */ outcomeFeedback?: AgentOutcomeFeedbackV1; /** ADR 0031: harness-computed closed reason for the previous policy rejection. */ policyFeedback?: AgentPolicyFeedbackV1; /** ADR 0031: preserved pre-mutation inspections — the baseline half of before/after. */ baselineReadResults?: readonly AgentReadResultV1[]; /** ADR 0033: the extra labeled image parts the observation's manifest states (before/diff/crop). Consent-gated exactly like the preview. */ previewParts?: readonly AgentPreviewPartImageV1[]; allowRemoteContent: true; }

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
export interface AgentPlanStepV1 { readonly tool: AgentToolNameV1; readonly targetKind: AgentPlanTargetKindV1; readonly operation?: string; /** ADR 0034: optional shipped-preset reference, resolved harness-side against the closed preset table before plan admission. */ readonly presetId?: string }

export type AgentProposalV1 =
  | { kind: 'tool-call'; tool: AgentToolNameV1; args: Record<string, unknown> }
  /**
   * ADR 0033: `rect` is an optional document-space close-up request. It frames
   * a 1:1 crop part on the next consented observation and grants nothing — the
   * workspace re-validates it against live document bounds and rejects an
   * out-of-bounds rect exactly like a stale rect inspection.
   */
  | { kind: 'visual-check'; reasonCode: 'verify-preview' | 'verify-result' | 'inspect-state'; rect?: Readonly<{ x: number; y: number; width: number; height: number }> }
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

/** Signed basis-point integer for feedback deltas/shortfalls. */
function signedBp(value: unknown): number | null { return int(value, -10_000, 10_000); }
function nullableBp(value: unknown): number | null | undefined {
  if (value === null) return null;
  const parsed = int(value, 0, 10_000);
  return parsed === null ? undefined : parsed;
}

/**
 * ADR 0031 strict outcome-feedback parser. Metric ids and comparators come
 * from the closed `agentOutcomeAssertion` vocabulary; every number is a
 * bounded (basis-point) integer; arrays are dense, capped, and deduplicated
 * by metric; `shortfall` is absent-when-empty.
 */
export function parseAgentOutcomeFeedbackV1(value: unknown): AgentOutcomeFeedbackV1 | null {
  const r = ownRecord(value);
  if (!r || !hasRequiredAndOnlyKeys(r, ['verdict', 'assertions', 'aggregateDistanceBp'], ['verdict', 'assertions', 'aggregateDistanceBp', 'shortfall'])) return null;
  const verdict = enumValue(r.verdict, ['pass', 'fail', 'unverifiable'] as const);
  const aggregateDistanceBp = int(r.aggregateDistanceBp, 0, 60_000);
  if (!verdict || aggregateDistanceBp === null || !denseDataArray(r.assertions, MAX_AGENT_OUTCOME_FEEDBACK_ROWS_V1) || r.assertions.length < 1) return null;
  const assertions: AgentOutcomeFeedbackAssertionV1[] = [];
  for (let index = 0; index < r.assertions.length; index += 1) {
    const row = exact(r.assertions[index], ['metric', 'comparator', 'targetLoBp', 'targetHiBp', 'beforeBp', 'afterBp', 'deltaBp', 'pass']);
    const metric = row ? enumValue(row.metric, OUTCOME_FEEDBACK_METRICS) : null;
    const comparator = row ? enumValue(row.comparator, OUTCOME_FEEDBACK_COMPARATORS) : null;
    const targetLoBp = row ? int(row.targetLoBp, 0, 10_000) : null;
    const targetHiBp = row ? int(row.targetHiBp, 0, 10_000) : null;
    const beforeBp = row ? nullableBp(row.beforeBp) : undefined;
    const afterBp = row ? nullableBp(row.afterBp) : undefined;
    const deltaBp = row ? (row.deltaBp === null ? null : signedBp(row.deltaBp)) : undefined;
    const pass = row ? bool(row.pass) : null;
    if (!row || !metric || !comparator || targetLoBp === null || targetHiBp === null || targetLoBp > targetHiBp
      || beforeBp === undefined || afterBp === undefined || deltaBp === undefined || (row.deltaBp !== null && deltaBp === null) || pass === null) return null;
    for (let prior = 0; prior < assertions.length; prior += 1) if (assertions[prior]!.metric === metric) return null;
    appendArrayItem(assertions, freeze({ metric, comparator, targetLoBp, targetHiBp, beforeBp, afterBp, deltaBp, pass }));
  }
  let shortfall: AgentOutcomeFeedbackShortfallV1[] | undefined;
  if (r.shortfall !== undefined) {
    if (!denseDataArray(r.shortfall, MAX_AGENT_OUTCOME_FEEDBACK_ROWS_V1) || r.shortfall.length < 1) return null;
    shortfall = [];
    for (let index = 0; index < r.shortfall.length; index += 1) {
      const row = exact(r.shortfall[index], ['metric', 'comparator', 'observedBp', 'targetLoBp', 'targetHiBp', 'shortfallBp']);
      const metric = row ? enumValue(row.metric, OUTCOME_FEEDBACK_METRICS) : null;
      const comparator = row ? enumValue(row.comparator, OUTCOME_FEEDBACK_COMPARATORS) : null;
      const observedBp = row ? int(row.observedBp, 0, 10_000) : null;
      const targetLoBp = row ? int(row.targetLoBp, 0, 10_000) : null;
      const targetHiBp = row ? int(row.targetHiBp, 0, 10_000) : null;
      const shortfallBp = row ? signedBp(row.shortfallBp) : null;
      if (!row || !metric || !comparator || observedBp === null || targetLoBp === null || targetHiBp === null || targetLoBp > targetHiBp || shortfallBp === null) return null;
      for (let prior = 0; prior < shortfall.length; prior += 1) if (shortfall[prior]!.metric === metric) return null;
      appendArrayItem(shortfall, freeze({ metric, comparator, observedBp, targetLoBp, targetHiBp, shortfallBp }));
    }
  }
  return freeze({ verdict, assertions: freeze(assertions), aggregateDistanceBp, ...(shortfall ? { shortfall: freeze(shortfall) } : {}) });
}

/**
 * ADR 0031 strict policy-feedback parser. The code must be a member of the
 * closed feedback-producing policy-code set and the hint must be the exact
 * id pinned to that code — a mismatched pair fails closed, so no alternate
 * teaching string can be substituted on the wire.
 */
export function parseAgentPolicyFeedbackV1(value: unknown): AgentPolicyFeedbackV1 | null {
  const r = exact(value, ['tool', 'code', 'hint']);
  if (!r) return null;
  const tool = enumValue(r.tool, AGENT_TOOL_NAMES);
  const policyCode = enumValue(r.code, AGENT_POLICY_FEEDBACK_CODES_V1);
  if (!tool || !policyCode) return null;
  const hint = agentPolicyFeedbackHintForCodeV1(policyCode);
  if (!hint || r.hint !== hint) return null;
  return freeze({ tool, code: policyCode, hint });
}

/** Shared bounded document-space rect shape (manifest cropRect, visual-check rect). */
function boundedRect(value: unknown): Readonly<{ x: number; y: number; width: number; height: number }> | null {
  const rect = exact(value, ['x', 'y', 'width', 'height']);
  const x = rect ? int(rect.x, 0, 100_000) : null;
  const y = rect ? int(rect.y, 0, 100_000) : null;
  const width = rect ? int(rect.width, 1, 100_000) : null;
  const height = rect ? int(rect.height, 1, 100_000) : null;
  return x === null || y === null || width === null || height === null ? null : freeze({ x, y, width, height });
}

/**
 * ADR 0033 strict preview-manifest parser: dense ordered parts with unique
 * closed roles and bounded dimensions, the stated document mapping, and a
 * document-space crop rect exactly when (and only when) a `crop` part rides.
 */
export function parseAgentPreviewManifestV1(value: unknown): AgentPreviewManifestV1 | null {
  const r = ownRecord(value);
  if (!r || !hasRequiredAndOnlyKeys(r, ['parts', 'document'], ['parts', 'document', 'cropRect'])) return null;
  const documentRecord = exact(r.document, ['width', 'height']);
  const documentWidth = documentRecord ? int(documentRecord.width, 1, 100_000) : null;
  const documentHeight = documentRecord ? int(documentRecord.height, 1, 100_000) : null;
  if (!documentRecord || documentWidth === null || documentHeight === null) return null;
  if (!denseDataArray(r.parts, MAX_AGENT_PREVIEW_PARTS_V1) || r.parts.length < 1) return null;
  const parts: AgentPreviewManifestPartV1[] = [];
  let hasCropPart = false;
  for (let index = 0; index < r.parts.length; index += 1) {
    const part = exact(r.parts[index], ['role', 'width', 'height']);
    const role = part ? enumValue(part.role, AGENT_PREVIEW_PART_ROLES_V1) : null;
    const width = part ? int(part.width, 1, MAX_AGENT_PREVIEW_EDGE_V1) : null;
    const height = part ? int(part.height, 1, MAX_AGENT_PREVIEW_EDGE_V1) : null;
    if (!part || !role || width === null || height === null) return null;
    for (let prior = 0; prior < parts.length; prior += 1) if (parts[prior]!.role === role) return null;
    if (role === 'crop') hasCropPart = true;
    appendArrayItem(parts, freeze({ role, width, height }));
  }
  let cropRect: AgentPreviewManifestV1['cropRect'];
  if (r.cropRect !== undefined) {
    const rect = boundedRect(r.cropRect);
    if (!rect || rect.x + rect.width > documentWidth || rect.y + rect.height > documentHeight) return null;
    cropRect = rect;
  }
  if (hasCropPart !== (cropRect !== undefined)) return null;
  return freeze({ parts: freeze(parts), document: freeze({ width: documentWidth, height: documentHeight }), ...(cropRect ? { cropRect } : {}) });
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
  // ADR 0033: preview fidelity ceiling raised 768 → 1024; the 1 MiB byte cap is unchanged.
  const dataUrl = safeText(r.dataUrl, 22, 1_398_126), sha256 = hash(r.sha256), byteLength = int(r.byteLength, 1, 1_048_576), width = int(r.width, 1, MAX_AGENT_PREVIEW_EDGE_V1), height = int(r.height, 1, MAX_AGENT_PREVIEW_EDGE_V1);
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
  // ADR 0031: `coverageBps` is an optional additive key (harness-computed selection coverage).
  if (r.selection !== null) { const s = exact(r.selection, ['x', 'y', 'width', 'height', 'feather', 'coverageBps']) ?? exact(r.selection, ['x', 'y', 'width', 'height', 'feather']); if (!s) return null; const x = int(s.x, -100_000, 100_000), y = int(s.y, -100_000, 100_000), width = int(s.width, 0, 100_000), height = int(s.height, 0, 100_000), feather = int(s.feather, 0, 100_000); const hasCoverage = own.call(s, 'coverageBps'); const coverageBps = hasCoverage ? int(s.coverageBps, 0, 10_000) : null; if (x === null || y === null || width === null || height === null || feather === null || (hasCoverage && coverageBps === null)) return null; selection = freeze({ x, y, width, height, feather, ...(hasCoverage ? { coverageBps: coverageBps! } : {}) }); }
  const st = exact(r.structure, ['layerCount', 'groupCount', 'visibleLayerCount']); if (!st) return null;
  const layerCount = int(st.layerCount, 0, 100_000), groupCount = int(st.groupCount, 0, 100_000), visibleLayerCount = int(st.visibleLayerCount, 0, 100_000);
  if (layerCount === null || groupCount === null || visibleLayerCount === null || groupCount > layerCount || visibleLayerCount > layerCount) return null;
  const structure = freeze({ layerCount, groupCount, visibleLayerCount });
  return freeze({ document, activeLayer, selection, structure });
}
export function parseAgentObservationV1(value: unknown, allowPreview = false): AgentObservationV1 | null {
  const r = ownRecord(value); if (!r) return null;
  const required = ['localBinding','observationDigest','commandCatalogGeneration','summary'];
  // ADR 0033: `previewManifest` rides only under the same consent gate as the
  // preview itself — a manifest states what image parts leave the browser.
  const allowed = [...required, 'documentGraph', ...(allowPreview ? ['preview', 'previewManifest'] : [])];
  if (!hasRequiredAndOnlyKeys(r, required, allowed)) return null;
  const localBinding = r.localBinding === null ? null : parseBinding(r.localBinding), observationDigest = hash(r.observationDigest), commandCatalogGeneration = hash(r.commandCatalogGeneration), summary = parseObservationSummary(r.summary), documentGraph = r.documentGraph === undefined ? undefined : parseAgentDocumentGraphV1(r.documentGraph), preview = allowPreview && r.preview !== undefined ? parsePreview(r.preview) : undefined;
  const previewManifest = allowPreview && r.previewManifest !== undefined ? parseAgentPreviewManifestV1(r.previewManifest) : undefined;
  if ((r.localBinding !== null && !localBinding) || !observationDigest || !commandCatalogGeneration || !summary || (r.documentGraph !== undefined && !documentGraph) || (allowPreview && r.preview !== undefined && !preview)) return null;
  if (allowPreview && r.previewManifest !== undefined && !previewManifest) return null;
  if (localBinding && summary.document && (localBinding.revision !== summary.document.revision || localBinding.width !== summary.document.width || localBinding.height !== summary.document.height)) return null;
  if (documentGraph && (!localBinding
    || documentGraph.document.revision !== localBinding.revision
    || documentGraph.document.width !== localBinding.width
    || documentGraph.document.height !== localBinding.height
    || documentGraph.layers.length !== summary.structure.layerCount)) return null;
  if (previewManifest) {
    // The stated coordinate mapping must be the document the summary declares,
    // and an attached preview must be one of the stated parts.
    if (summary.document && (previewManifest.document.width !== summary.document.width || previewManifest.document.height !== summary.document.height)) return null;
    const primaries = previewManifest.parts.filter((part) => part.role === 'current' || part.role === 'after');
    if (primaries.length !== 1 || !preview || primaries[0]!.width !== preview.width || primaries[0]!.height !== preview.height) return null;
  }
  return freeze({
    localBinding,
    observationDigest,
    commandCatalogGeneration,
    summary,
    ...(documentGraph ? { documentGraph } : {}),
    ...(preview ? { preview } : {}),
    ...(previewManifest ? { previewManifest } : {}),
  });
}

function parseJournal(value: unknown): readonly AgentJournalEntryV1[] | null {
  if (!denseDataArray(value, MAX_AGENT_JOURNAL_ENTRIES)) return null;
  const parsed: AgentJournalEntryV1[] = [];
  for (let index = 0; index < value.length; index++) {
    const r = exact(value[index], ['turn','actionId','kind','tool','outcome','sideEffect','revisionBefore','revisionAfter','summaryCode','errorCode']);
    if (!r) return null;
    const turn = int(r.turn, 0, MAX_AGENT_TURNS);
    const actionId = id(r.actionId);
    const kind = enumValue(r.kind, ['observation','tool-call','proposal','execution','validation'] as const);
    const tool = enumValue(r.tool, ['none', ...AGENT_TOOL_NAMES] as const);
    const outcome = enumValue(r.outcome, ['ok','rejected','failed','skipped'] as const);
    const sideEffect = enumValue(r.sideEffect, ['none','visual-observation','mutation','local-region-review'] as const);
    const revisionBefore = int(r.revisionBefore, 0, 2 ** 31 - 1);
    const revisionAfter = int(r.revisionAfter, 0, 2 ** 31 - 1);
    const summaryCode = enumValue(r.summaryCode, JOURNAL_SUMMARY_CODES);
    const errorCode = r.errorCode === null ? null : enumValue(r.errorCode, JOURNAL_ERROR_CODES);
    if (turn === null || !actionId || !kind || !tool || !outcome || !sideEffect || revisionBefore === null || revisionAfter === null || !summaryCode || errorCode === null && r.errorCode !== null) return null;
    // ADR 0013/0022: an approved plan begins a separately budgeted segment.
    // Its local decision receipt remains in the stateless request journal,
    // but the inert plan proposal consumes no segment turn. Turn zero is
    // therefore admitted for this one exact, non-mutating marker only.
    if (
      turn === 0 &&
      !(
        kind === 'proposal' &&
        tool === 'none' &&
        outcome === 'ok' &&
        sideEffect === 'none' &&
        summaryCode === 'proposed' &&
        errorCode === null &&
        revisionBefore === revisionAfter
      )
    ) return null;
    if (index > 0 && parsed[index - 1]!.turn > turn) return null;
    for (let prior = 0; prior < parsed.length; prior += 1) if (parsed[prior]!.actionId === actionId) return null;
    appendArrayItem(parsed, freeze({ turn, actionId, kind, tool, outcome, sideEffect, revisionBefore, revisionAfter, summaryCode, errorCode }));
  }
  return freeze(parsed);
}

/**
 * Normalizes the wire journal into the dependency-free ADR 0026 accounting
 * grammar. A repair marker is proof-bearing local vocabulary: the shared
 * helper rejects it unless the row is an exact successful mutation by the
 * revert tool, and grants relief only when it pairs with the latest exact
 * successful attempt.
 */
function agentJournalMutationAccountingV1(
  journal: readonly AgentJournalEntryV1[],
) {
  const normalized: AgentRunMutationAccountingRowV1[] = [];
  for (let index = 0; index < journal.length; index += 1) {
    const entry = journal[index]!;
    const revert = entry.tool === 'gimpshop.revert_last_agent_change';
    const parsedTool = entry.tool === 'none'
      ? null
      : enumValue(entry.tool, AGENT_TOOL_NAMES);
    const operationMutates =
      parsedTool !== null &&
      agentToolSurfaceV1(parsedTool).sideEffect === 'mutation';
    const validRevision = revert
      ? entry.revisionAfter === entry.revisionBefore - 1 ||
        entry.revisionAfter === entry.revisionBefore + 1
      : entry.revisionAfter === entry.revisionBefore + 1;
    const repairMarker = entry.summaryCode === 'repair-attempt-reverted';
    const declaredMutation = entry.sideEffect === 'mutation';
    const exactSuccessfulToolMutation =
      operationMutates &&
      entry.kind === 'execution' &&
      entry.outcome === 'ok' &&
      entry.errorCode === null &&
      validRevision &&
      (repairMarker
        ? revert
        : entry.summaryCode === 'executed');
    appendArrayItem(normalized, {
      // A successful mutating tool cannot evade the budget by claiming a
      // non-mutation side effect. Charge that contradiction conservatively;
      // a repair marker still requires the exact declared mutation shape
      // below and is rejected rather than interpreted.
      mutation: declaredMutation || exactSuccessfulToolMutation,
      skipped: entry.outcome === 'skipped',
      provenSuccessfulMutation:
        declaredMutation && exactSuccessfulToolMutation,
      revert,
      repairMarker,
      uncertain: false,
      turn: entry.turn,
      revisionBefore: entry.revisionBefore,
      revisionAfter: entry.revisionAfter,
    });
  }
  return deriveAgentRunMutationAccountingV1(normalized);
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
  // ADR 0031/0033 perception metrics (histogram, zones, white balance, saturation, selection coverage).
  'luminance-histogram', 'zone-stats', 'white-balance', 'saturation', 'selection-coverage',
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

// Flat `bin00`..`bin15` keys keep the 16-bin histogram a record of bounded
// scalars like every other metric value (no arrays on this wire).
const LUMINANCE_HISTOGRAM_KEYS = Object.freeze(Array.from({ length: 16 }, (_ignored, bin) => `bin${String(bin).padStart(2, '0')}`));
const ZONE_STATS_KEYS = Object.freeze([
  'highlightsClippedHi', 'highlightsClippedLo', 'highlightsMean',
  'midtonesClippedHi', 'midtonesClippedLo', 'midtonesMean',
  'shadowsClippedHi', 'shadowsClippedLo', 'shadowsMean',
]);

function parseInspectionMetricValue(metric: AgentImageInspectionMetric, value: unknown): unknown | null {
  const keys = metric === 'luminance-percentiles' ? ['p01', 'p50', 'p99']
    : metric === 'channel-means' ? ['blue', 'green', 'red']
      : metric === 'clipping' ? ['highlights', 'shadows']
        : metric === 'contrast' ? ['p01ToP99']
          : metric === 'noise' ? ['localResidual']
            : metric === 'edge-sharpness' ? ['adjacentRgbDelta']
              : metric === 'luminance-histogram' ? LUMINANCE_HISTOGRAM_KEYS
                : metric === 'zone-stats' ? ZONE_STATS_KEYS
                  : metric === 'white-balance' ? ['blueGreen', 'redGreen']
                    : metric === 'saturation' ? ['gamutClipped', 'meanChroma', 'p95Chroma']
                      : metric === 'selection-coverage' ? ['coverageOfBounds', 'coverageOfDocument']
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
    case 'update-text-content': return parseAgentTextContentUpdateV1(value);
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
  if (r.kind === 'visual-check') {
    // ADR 0033: optional close-up rect. Bounds against the live document are
    // enforced by the workspace (the wire cannot know them); here the shape is
    // pinned to four bounded non-negative integers.
    const x = exact(r, ['kind', 'reasonCode']) ?? exact(r, ['kind', 'reasonCode', 'rect']);
    const reasonCode = x && enumValue(x.reasonCode, ['verify-preview','verify-result','inspect-state'] as const);
    if (!x || !reasonCode) return null;
    if (x.rect === undefined) return freeze({ kind: 'visual-check', reasonCode });
    const rect = boundedRect(x.rect);
    return rect ? freeze({ kind: 'visual-check', reasonCode, rect }) : null;
  }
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
      // ADR 0034: `presetId` is an optional step key — a closed-table reference, never a value channel.
      const stepKeys = ['tool', 'targetKind', ...(step && step.operation !== undefined ? ['operation'] : []), ...(step && step.presetId !== undefined ? ['presetId'] : [])];
      if (!step || !hasExactKeys(step, stepKeys)) return null;
      const tool = step ? enumValue(step.tool, AGENT_TOOL_NAMES) : null;
      const targetKind = step ? enumValue(step.targetKind, AGENT_PLAN_TARGET_KINDS_V1) : null;
      const operation = step?.operation;
      const presetId = step?.presetId;
      if (!step || !tool || !targetKind || (operation !== undefined && (typeof operation !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/u.test(operation)))) return null;
      if (presetId !== undefined && (typeof presetId !== 'string' || !/^[a-z][a-z0-9-]{1,40}$/u.test(presetId))) return null;
      appendArrayItem(steps, freeze({ tool, targetKind, ...(operation === undefined ? {} : { operation }), ...(presetId === undefined ? {} : { presetId }) }));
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

/**
 * ADR 0033: the extra labeled image parts of a multi-part verify request. Each
 * part is validated exactly like the primary preview, must carry a role the
 * observation's manifest states with the same dimensions, and roles are
 * unique. Admitted only beside a preview-consented observation that carries a
 * manifest — a manifest is the only honest statement of what rides.
 */
function parsePreviewParts(value: unknown, observation: AgentObservationV1): readonly AgentPreviewPartImageV1[] | null {
  const manifest = observation.previewManifest;
  if (!manifest || !denseDataArray(value, MAX_AGENT_PREVIEW_PARTS_V1 - 1) || value.length < 1) return null;
  const parts: AgentPreviewPartImageV1[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const r = exact(value[index], ['role', 'dataUrl', 'sha256', 'byteLength', 'width', 'height']);
    const role = r ? enumValue(r.role, ['before', 'diff', 'crop'] as const) : null;
    const image = r ? parsePreview({ dataUrl: r.dataUrl, sha256: r.sha256, byteLength: r.byteLength, width: r.width, height: r.height }) : null;
    if (!r || !role || !image) return null;
    if (!manifest.parts.some((part) => part.role === role && part.width === image.width && part.height === image.height)) return null;
    if (parts.some((prior) => prior.role === role)) return null;
    appendArrayItem(parts, freeze({ role, ...image }));
  }
  const manifestExtraRoles = manifest.parts.filter((part) => part.role === 'before' || part.role === 'diff' || part.role === 'crop').map((part) => part.role);
  if (parts.length !== manifestExtraRoles.length || !manifestExtraRoles.every((role) => parts.some((part) => part.role === role))) return null;
  return freeze(parts);
}

export function parseAgentTurnRequestV1(value: unknown, allowPreview = false): AgentTurnRequestV1 | null {
  const candidate = ownRecord(value);
  if (!candidate) return null;
  const required = ['version','runId','turn','goal','budget','observation','journal','allowRemoteContent'];
  // ADR 0031: `outcomeFeedback`, `policyFeedback`, and `baselineReadResults`
  // are optional additive keys, admitted here (the single wire parser every
  // transport delegates to) with no protocol version bump. ADR 0033 adds
  // `previewParts` under the same discipline.
  const allowed = ['version','runId','turn','goal','budget','observation','journal','allowRemoteContent','interactionMode','readResults','checkpointDiffResults','continuation','operatorFeedback','outcomeFeedback','policyFeedback','baselineReadResults','previewParts'];
  if (!hasRequiredAndOnlyKeys(candidate, required, allowed)) return null;
  const r = candidate; if (r.version !== AGENT_RUN_PROTOCOL_VERSION || r.allowRemoteContent !== true) return null;
  const runId = id(r.runId), turn = int(r.turn, 1, MAX_AGENT_TURNS), goal = safeGoalText(r.goal, 1, 2000), budget = parseAgentRunBudgetV1(r.budget), observation = parseAgentObservationV1(r.observation, allowPreview), journal = parseJournal(r.journal), readResults = parseReadResults(r.readResults), checkpointDiffResults = parseCheckpointDiffResults(r.checkpointDiffResults);
  const continuation = r.continuation === undefined ? undefined : parseAgentRunContinuationContextV1(r.continuation);
  const interactionMode = r.interactionMode === undefined ? undefined : (r.interactionMode === 'autopilot' ? r.interactionMode : null);
  const operatorFeedback = r.operatorFeedback === undefined ? undefined : parseAgentOperatorFeedbackV1(r.operatorFeedback);
  const outcomeFeedback = r.outcomeFeedback === undefined ? undefined : parseAgentOutcomeFeedbackV1(r.outcomeFeedback);
  const policyFeedback = r.policyFeedback === undefined ? undefined : parseAgentPolicyFeedbackV1(r.policyFeedback);
  // Baseline reads are absent-when-empty: an empty array never rides the wire.
  const baselineReadResults = r.baselineReadResults === undefined ? undefined : (arrayIsArray(r.baselineReadResults) && r.baselineReadResults.length >= 1 ? parseReadResults(r.baselineReadResults) : null);
  // ADR 0033: extra image parts ride only under the same consent gate as the
  // preview, and only beside a manifest that states them.
  const previewParts = r.previewParts === undefined ? undefined : (allowPreview && observation ? parsePreviewParts(r.previewParts, observation) : null);
  if (r.continuation !== undefined && !continuation) return null;
  if (r.interactionMode !== undefined && !interactionMode) return null;
  if (r.operatorFeedback !== undefined && !operatorFeedback) return null;
  if (r.outcomeFeedback !== undefined && !outcomeFeedback) return null;
  if (r.policyFeedback !== undefined && !policyFeedback) return null;
  if (r.baselineReadResults !== undefined && !baselineReadResults) return null;
  if (r.previewParts !== undefined && !previewParts) return null;
  if (observation?.previewManifest
    && observation.previewManifest.parts.some((part) => part.role === 'before' || part.role === 'diff' || part.role === 'crop')
    && previewParts === undefined) return null;
  if (!runId || turn === null || !goal || !/[^\s]/u.test(goal) || !budget || !observation || !journal || !readResults || !checkpointDiffResults || turn > budget.maxTurns || (continuation !== undefined && (turn !== 1 || journal.length !== 0))) return null;
  const mutationAccounting = agentJournalMutationAccountingV1(journal);
  if (!mutationAccounting) return null;
  let visuals = 0;
  for (let index = 0; index < journal.length; index += 1) {
    const entry = journal[index];
    if (!entry || entry.turn >= turn) return null;
    if (entry.sideEffect === 'visual-observation' && entry.outcome === 'ok') visuals += 1;
  }
  return mutationAccounting.mutationAuthorityCurrent > budget.maxMutations || mutationAccounting.mutationAuthorityPeak > budget.maxMutations || visuals > budget.maxVisualObservations ? null : freeze({ version: AGENT_RUN_PROTOCOL_VERSION, runId, turn, goal, budget, observation, journal, ...(interactionMode ? { interactionMode } : {}), readResults, checkpointDiffResults, ...(continuation ? { continuation } : {}), ...(operatorFeedback ? { operatorFeedback } : {}), ...(outcomeFeedback ? { outcomeFeedback } : {}), ...(policyFeedback ? { policyFeedback } : {}), ...(baselineReadResults ? { baselineReadResults } : {}), ...(previewParts ? { previewParts } : {}), allowRemoteContent: true });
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
export async function fingerprintAgentObservationV1(observation: AgentObservationV1, previewParts: readonly AgentPreviewPartImageV1[] = []): Promise<Readonly<{ observationDigest: string }>> {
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
    // ADR 0033: bind the manifest only when present so manifest-free
    // observations keep their pre-amendment digest bytes.
    ...(observation.previewManifest ? { previewManifest: observation.previewManifest } : {}),
    ...(previewParts.length > 0 ? { previewParts: previewParts.map((part) => ({ role: part.role, width: part.width, height: part.height, sha256: part.sha256, byteLength: part.byteLength })) } : {}),
  };
  return freeze(Object.assign(Object.create(null), { observationDigest: await sha256Json(providerVisible) }));
}
export async function fingerprintAgentProposalV1(proposal: AgentProposalV1): Promise<Readonly<{ actionDigest: string }>> { return freeze(Object.assign(Object.create(null), { actionDigest: await sha256Json(proposal) })); }

const AGENT_RESPONSE_REVIEW_ADVISORY_DIGEST_VERSION_V1 = 'agent-response-review-advisory-v1' as const;
const AGENT_RESPONSE_NARRATION_DIGEST_VERSION_V1 = 'agent-response-narration-v1' as const;
const AGENT_RESPONSE_AUTOPILOT_DIGEST_VERSION_V1 = 'agent-response-autopilot-v1' as const;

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
  interactionMode?: AgentInteractionModeV1,
): Promise<Readonly<{ actionDigest: string }>> {
  const intent = narration?.intent ?? null;
  const expectation = narration?.expectation ?? null;
  // Absence is the reviewed posture and must retain all historical response
  // digest domains byte-for-byte. An admitted Autopilot request gets its own
  // digest domain, preventing a valid result from crossing postures.
  if (interactionMode === undefined) {
    if (intent === null && expectation === null && !reviewProposalV2) return fingerprintAgentProposalV1(proposal);
    const payload = intent === null && expectation === null
      ? { proposal, reviewProposalV2, version: AGENT_RESPONSE_REVIEW_ADVISORY_DIGEST_VERSION_V1 }
      : { expectation, intent, proposal, reviewProposalV2: reviewProposalV2 ?? null, version: AGENT_RESPONSE_NARRATION_DIGEST_VERSION_V1 };
    return freeze(Object.assign(Object.create(null), { actionDigest: await sha256Json(payload) }));
  }
  const payload = { expectation, intent, interactionMode, proposal, reviewProposalV2: reviewProposalV2 ?? null, version: AGENT_RESPONSE_AUTOPILOT_DIGEST_VERSION_V1 };
  return freeze(Object.assign(Object.create(null), { actionDigest: await sha256Json(payload) }));
}
