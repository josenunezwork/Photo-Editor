/**
 * "Why this step?" — the SYSTEM's account of one pending Agent Run proposal.
 *
 * ADR 0009 gave the model a voice (`intent`). This module gives the local
 * harness one: a derived, verifiable statement of what a proposal does, what it
 * touches, which ADR 0010 operation class it belongs to, whether that class is
 * treated as destructive, how it will be reversed, when it will be reviewed and
 * why, and how its expectation will be scored.
 *
 * Invariants (enforced here and asserted by the colocated tests):
 *
 * 1. **Zero model text.** No field is ever populated from `intent`,
 *    `expectation` prose, or any other provider-authored string. The only
 *    model-influenced values that reach the output are closed-enum argument
 *    tokens (already validated by the tool argument grammars) which are used
 *    solely as lookup keys into the capability catalog's own label tables, and
 *    the structured metric/comparator/range integers of an already-parsed
 *    expectation. An argument token with no catalog label yields `null`, never
 *    the raw token.
 * 2. **Zero authority.** The single exported function is a pure projection. It
 *    approves nothing, defers nothing, mints nothing, and changes no policy;
 *    `evaluateAgentProposalReviewV1` is *consulted*, never re-implemented, and
 *    its answer is reported rather than acted upon.
 * 3. **Zero retention.** Nothing here is stored. There is no in-tab cache, no
 *    IndexedDB row, and no receipt field: `AgentRunReceiptV1` is untouched and
 *    must stay that way. The explanation is recomputed from live inputs on
 *    every render and dies with the review card.
 * 4. **Zero outbound content.** Nothing produced here is placed in a provider
 *    request, a companion POST, or any other network call.
 * 5. **Fail closed.** A proposal that is not a tool call, a tool with no
 *    capability-catalog class, an unparseable class, or a class the catalog no
 *    longer describes resolves to `{ status: 'unexplained', reasonCode,
 *    reason }` from a closed set. Unknown means unknown; it is never repaired
 *    into a vague card.
 * 6. **Deterministic.** Closed unions and exhaustive copy tables throughout —
 *    a new tool cannot compile without copy and a class. The caller supplies
 *    the evaluation scope (including `nowMs`); this module reads no clock.
 */

import { AI_TREATMENT_PORTABLE_LOOK_IDS } from '../project/aiTreatmentPlan';
import { freezeDto } from './agentAuthorityProfile';
import {
  AGENT_CAPABILITY_CATALOG_V1,
  AGENT_LAYER_STACK_ACTION_LABELS_V1,
  AGENT_PORTABLE_LOOK_LABELS_V1,
  AGENT_SCALAR_EFFECT_LABELS_V1,
  AGENT_SELECTION_LABELS_V1,
  type AgentCapabilityAuthority,
  type AgentCapabilityAvailability,
  type AgentCapabilityItem,
} from './agentCapabilityCatalog';
import { AGENT_EFFECT_OPS_V1 } from './agentEffect';
import { AGENT_LAYER_STACK_ACTIONS_V1 } from './agentLayerStack';
import { AGENT_LAYER_MASK_OPERATIONS_V1 } from './agentLayerMask';
import {
  isAllowlistableOperationClassV1,
  parseAgentOperationClassV1,
  type AgentOperationAllowlistScopeV1,
  type AgentOperationAllowlistStateV1,
  type AgentOperationClassV1,
} from './agentOperationAllowlist';
import {
  AGENT_OUTCOME_ASSERTION_COPY,
  type AgentOutcomeComparatorV1,
  type AgentOutcomeExpectationParseV1,
  type AgentOutcomeExpectationRejectCodeV1,
  type AgentOutcomeMetricV1,
} from './agentOutcomeAssertion';
import {
  proposalConsumesMutationV1,
  type AgentProposalV1,
  type AgentToolNameV1,
} from './agentRunProtocol';
import { AGENT_SELECTION_OPERATIONS_V1 } from './agentSelection';
import {
  evaluateAgentProposalReviewV1,
  type AgentProposalReviewTimingV1,
  type AgentTrustModeV1,
} from './agentTrustPolicy';

export const AGENT_STEP_EXPLANATION_VERSION = 'agent-step-explanation-v1' as const;

/** The catalog is the single provenance source; no other origin is admissible. */
export const AGENT_STEP_EXPLANATION_SOURCE = 'agent-capability-catalog-v1' as const;

/** What the step touches, derived from the tool plus its validated arguments. */
export const AGENT_STEP_SCOPE_KINDS_V1 = Object.freeze([
  'whole-document',
  'active-layer',
  'named-layer',
  'document-selection',
  'selection-bounded',
  'rect-bounded',
] as const);
export type AgentStepScopeKindV1 = typeof AGENT_STEP_SCOPE_KINDS_V1[number];

export const AGENT_STEP_DESTRUCTIVENESS_V1 = Object.freeze([
  'no-document-change',
  'non-destructive-parameter-change',
  'consequential-always-reviewed',
] as const);
export type AgentStepDestructivenessV1 = typeof AGENT_STEP_DESTRUCTIVENESS_V1[number];

export const AGENT_STEP_REVIEW_TIMING_REASONS_V1 = Object.freeze([
  'no-document-change',
  'dial-review-every-change',
  'dial-destructive-only-unavailable',
  'class-not-allowlistable',
  'no-live-session-grant',
  'live-session-grant',
] as const);
export type AgentStepReviewTimingReasonV1 = typeof AGENT_STEP_REVIEW_TIMING_REASONS_V1[number];

export const AGENT_STEP_UNEXPLAINED_REASONS_V1 = Object.freeze([
  'not-a-tool-call',
  'tool-outside-closed-catalog',
  'tool-has-no-operation-class',
  'catalog-entry-missing',
] as const);
export type AgentStepUnexplainedReasonV1 = typeof AGENT_STEP_UNEXPLAINED_REASONS_V1[number];

export interface AgentStepExplanationInputV1 {
  /** The exact proposal object under review. */
  readonly proposal: AgentProposalV1;
  /** The trust dial position last confirmed through its host boundary. */
  readonly trustMode: AgentTrustModeV1;
  /** ADR 0010 session allowlist state, or null when the run holds none. */
  readonly allowlist: AgentOperationAllowlistStateV1 | null;
  /** Document/run/clock scope for the allowlist evaluation; supplied, never read here. */
  readonly scope: AgentOperationAllowlistScopeV1;
  /** The already-parsed ADR 0009 expectation for this proposal, when one arrived. */
  readonly expectation: AgentOutcomeExpectationParseV1 | null;
  /**
   * The capability catalog backing the explanation. Injectable purely so the
   * fail-closed "no entry" branch is testable; production callers omit it and
   * get the one authoritative catalog.
   */
  readonly catalog?: readonly AgentCapabilityItem[];
}

export interface AgentStepWhatItDoesV1 {
  readonly toolLabel: string;
  /** The catalog entry's own title. */
  readonly capabilityTitle: string;
  /** The catalog entry's own description. */
  readonly capabilityDescription: string;
  /**
   * A catalog-sourced operation label when the proposal's closed argument token
   * has one, otherwise null. A token with no catalog label is never rendered.
   */
  readonly operationLabel: string | null;
}

export interface AgentStepScopeV1 {
  readonly kind: AgentStepScopeKindV1;
  readonly label: string;
  /**
   * The target descriptor the proposal names. Layer handles are rendered as
   * their observed ordinal only — never a document id, name, or path.
   */
  readonly targetLabel: string;
}

export interface AgentStepReversibilityV1 {
  readonly createsSingleUndoableCommand: boolean;
  /** Always true for a mutation: ADR 0010 leaves per-mutation checkpoints untouched. */
  readonly perMutationCheckpoint: boolean;
  readonly label: string;
}

export interface AgentStepReviewTimingV1 {
  readonly timing: AgentProposalReviewTimingV1;
  readonly reasonCode: AgentStepReviewTimingReasonV1;
  readonly label: string;
}

export interface AgentStepExpectationAssertionV1 {
  readonly metric: AgentOutcomeMetricV1;
  readonly comparator: AgentOutcomeComparatorV1;
  readonly rangeBp: readonly [number, number];
}

export type AgentStepExpectationV1 =
  | Readonly<{ state: 'none'; label: string }>
  | Readonly<{
      state: 'rejected';
      reasonCode: AgentOutcomeExpectationRejectCodeV1;
      label: string;
    }>
  | Readonly<{
      state: 'predicted';
      assertions: readonly AgentStepExpectationAssertionV1[];
      /** How the prediction will be scored, in the outcome module's own copy. */
      label: string;
    }>;

export interface AgentStepExplainedV1 {
  readonly version: typeof AGENT_STEP_EXPLANATION_VERSION;
  readonly status: 'explained';
  readonly tool: AgentToolNameV1;
  readonly whatItDoes: AgentStepWhatItDoesV1;
  readonly scope: AgentStepScopeV1;
  readonly operationClass: AgentOperationClassV1;
  readonly allowlistable: boolean;
  readonly availability: Readonly<{ id: AgentCapabilityAvailability; label: string }>;
  readonly authority: Readonly<{ id: AgentCapabilityAuthority; label: string }>;
  readonly destructiveness: Readonly<{ id: AgentStepDestructivenessV1; label: string }>;
  readonly reversibility: AgentStepReversibilityV1;
  readonly reviewTiming: AgentStepReviewTimingV1;
  readonly expectation: AgentStepExpectationV1;
  readonly provenance: Readonly<{
    readonly catalogEntryId: AgentOperationClassV1;
    readonly source: typeof AGENT_STEP_EXPLANATION_SOURCE;
  }>;
}

export interface AgentStepUnexplainedV1 {
  readonly version: typeof AGENT_STEP_EXPLANATION_VERSION;
  readonly status: 'unexplained';
  readonly reasonCode: AgentStepUnexplainedReasonV1;
  readonly reason: string;
}

export type AgentStepExplanationV1 = AgentStepExplainedV1 | AgentStepUnexplainedV1;

/**
 * Exhaustive tool copy. A new entry in `AGENT_TOOL_NAMES` fails to compile
 * until it is described here, which is the point: an unexplained tool must be
 * a deliberate decision, not an omission.
 */
export const AGENT_STEP_TOOL_COPY_V1: Readonly<Record<AgentToolNameV1, string>> = Object.freeze({
  'gimpshop.get_status': 'Read the current local document status.',
  'gimpshop.inspect_image': 'Take a bounded local numeric measurement of the image.',
  'gimpshop.inspect_rect': 'Take a bounded local numeric measurement inside one rectangle.',
  'gimpshop.validate_recipe': 'Check one closed local recipe step without applying it.',
  'gimpshop.apply_recipe': 'Apply one validated closed local recipe step.',
  'gimpshop.set_layer_properties': 'Change layer opacity, blend mode, or visibility.',
  'gimpshop.add_adjustment': 'Add one non-destructive adjustment to the editable node stack.',
  'gimpshop.transform_layer': 'Position, rotate, align, centre, fit, or fill a layer.',
  'gimpshop.revert_last_agent_change': 'Revert the previous Agent Run edit through native undo.',
  'gimpshop.resize_canvas': 'Resize the document canvas.',
  'gimpshop.apply_portable_look': 'Apply one reviewed portable look as editable local effects.',
  'gimpshop.add_text_layer': 'Add one reviewed text layer.',
  'gimpshop.manage_effect': 'Add, tune, disable, or remove one non-destructive effect.',
  'gimpshop.manage_selection': 'Change the document selection.',
  'gimpshop.manage_layer_stack': 'Rename, reorganize, or add a supported layer in the layer stack.',
  'gimpshop.manage_layer_mask': 'Add or set the enabled state of the active layer mask.',
  'gimpshop.request_export': 'Request human review of one bounded local export.',
  'gimpshop.transform_raster_layer': 'Flip the active raster layer.',
});

/**
 * Exhaustive tool → ADR 0010 operation class. `null` means the tool has no
 * capability-catalog entry backing it, which fails closed to `unexplained`
 * rather than borrowing a neighbouring class.
 */
export const AGENT_STEP_TOOL_CLASS_V1: Readonly<
  Record<AgentToolNameV1, AgentOperationClassV1 | null>
> = Object.freeze({
  'gimpshop.get_status': 'inspect-document',
  'gimpshop.inspect_image': 'inspect-document',
  'gimpshop.inspect_rect': 'inspect-document',
  'gimpshop.validate_recipe': 'photo-actions',
  'gimpshop.apply_recipe': 'photo-actions',
  'gimpshop.set_layer_properties': 'layer-properties',
  'gimpshop.add_adjustment': 'non-destructive-effects',
  'gimpshop.transform_layer': 'layer-transform',
  // Native undo of the previous agent edit is run machinery, not a catalog
  // capability. It deliberately has no class and stays unexplained.
  'gimpshop.revert_last_agent_change': null,
  'gimpshop.resize_canvas': 'canvas-size',
  'gimpshop.apply_portable_look': 'portable-looks',
  'gimpshop.add_text_layer': 'text-creation',
  'gimpshop.manage_effect': 'non-destructive-effects',
  'gimpshop.manage_selection': 'selection-algebra',
  'gimpshop.manage_layer_stack': 'layer-stack',
  'gimpshop.manage_layer_mask': 'layer-mask-authoring',
  'gimpshop.request_export': null,
  'gimpshop.transform_raster_layer': 'raster-layer-flip',
});

export const AGENT_STEP_AVAILABILITY_COPY_V1: Readonly<
  Record<AgentCapabilityAvailability, string>
> = Object.freeze({
  'agent-run':
    'Agent Run — the model may propose this. Every mutation still gets local validation, a checkpoint, and an exact review.',
  'reviewed-local':
    'Reviewed local — a person drives this in the editor; the model cannot perform it.',
  'manual-only': 'Manual only — a human gesture is the only path to this.',
});

export const AGENT_STEP_AUTHORITY_COPY_V1: Readonly<
  Record<AgentCapabilityAuthority, string>
> = Object.freeze({
  'agent-with-review': 'Proposed by the model, applied only after an exact local review.',
  'checked-local':
    'Proposed by the model and additionally proved by local renderer and snapshot checks before it may run.',
  'human-target-and-review': 'A person must choose the target and approve the local preview.',
  'human-gesture-required': 'A one-use human gesture is required; the model cannot supply it.',
});

export const AGENT_STEP_SCOPE_COPY_V1: Readonly<Record<AgentStepScopeKindV1, string>> =
  Object.freeze({
    'whole-document': 'Whole document',
    'active-layer': 'Active layer',
    'named-layer': 'One observed layer',
    'document-selection': 'The document selection itself',
    'selection-bounded': 'Bounded by the active selection',
    'rect-bounded': 'Bounded by one rectangle',
  });

export const AGENT_STEP_DESTRUCTIVENESS_COPY_V1: Readonly<
  Record<AgentStepDestructivenessV1, string>
> = Object.freeze({
  'no-document-change': 'No. This step changes no pixels and no document state.',
  'non-destructive-parameter-change':
    'No. ADR 0010 classes this as a non-destructive parameter change on the editable node stack; it bakes no pixels.',
  'consequential-always-reviewed':
    'Treated as consequential. This class is never relaxed: it is reviewed before the run continues, whatever the trust dial says.',
});

export const AGENT_STEP_REVERSIBILITY_COPY_V1 = Object.freeze({
  reversible:
    'One native undoable command. A per-mutation checkpoint is taken regardless, so ordinary Undo restores the exact predecessor.',
  'no-change': 'Nothing to reverse. This step creates no undoable command.',
});

export const AGENT_STEP_REVIEW_TIMING_COPY_V1: Readonly<
  Record<AgentStepReviewTimingReasonV1, string>
> = Object.freeze({
  'no-document-change': 'Reviewed now. This step changes nothing, so it is never deferred.',
  'dial-review-every-change': 'Reviewed now. The trust dial is set to review every change.',
  'dial-destructive-only-unavailable':
    'Reviewed now. The destructive-only dial tier is structurally unavailable, so review never relaxes.',
  'class-not-allowlistable':
    'Reviewed now. This operation class is outside the closed ADR 0010 non-destructive set and can never be deferred.',
  'no-live-session-grant':
    'Reviewed now. The dial is at milestones, but this class holds no live, in-scope session grant.',
  'live-session-grant':
    'Deferred to the next milestone (segment end or budget exhaustion). A live session grant relaxes the review timing only — the checkpoint, the witness, and your exact review at the milestone all still happen.',
});

export const AGENT_STEP_EXPECTATION_COPY_V1 = Object.freeze({
  none: 'This step makes no measurable prediction, so there is nothing to score afterwards.',
  predicted:
    'Scored locally after the step by comparing these basis-point measurements before and after. Any measurement that is unavailable makes the whole verdict unverifiable.',
});

export const AGENT_STEP_UNEXPLAINED_COPY_V1: Readonly<
  Record<AgentStepUnexplainedReasonV1, string>
> = Object.freeze({
  'not-a-tool-call':
    'No system explanation: this proposal is not a tool call, so no capability-catalog entry backs it.',
  'tool-outside-closed-catalog':
    'No system explanation: this tool is outside the closed tool vocabulary.',
  'tool-has-no-operation-class':
    'No system explanation: this tool has no capability-catalog operation class. It is run machinery, not a catalog capability.',
  'catalog-entry-missing':
    'No system explanation: the capability catalog holds no entry for this operation class, so nothing authoritative backs a description of it.',
});

const own = Object.prototype.hasOwnProperty;

/**
 * Proposal arguments are bounded own-data records, but read them through a
 * descriptor anyway: an explanation must never invoke a value accessor or an
 * inherited method while it is only describing a pending decision.
 */
function ownDataValue(record: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor && descriptor.enumerable && own.call(descriptor, 'value')
    ? descriptor.value
    : undefined;
}

/**
 * Resolves a closed argument token to the catalog's own parallel label table.
 * A token with no label yields null, so a raw token can never be rendered.
 */
function catalogLabel(
  ids: readonly string[],
  labels: readonly string[],
  token: unknown,
): string | null {
  if (typeof token !== 'string') return null;
  for (let index = 0; index < ids.length; index += 1) {
    if (ids[index] === token) return index < labels.length ? (labels[index] ?? null) : null;
  }
  return null;
}

/** The observed layer ordinal a handle names; null for any other handle shape. */
function layerOrdinal(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^layer-([1-9][0-9]{0,2})$/.exec(value);
  return match ? Number(match[1]) : null;
}

function operationLabelFor(tool: AgentToolNameV1, args: Record<string, unknown>): string | null {
  if (tool === 'gimpshop.manage_effect' || tool === 'gimpshop.add_adjustment') {
    return catalogLabel(AGENT_EFFECT_OPS_V1, AGENT_SCALAR_EFFECT_LABELS_V1, ownDataValue(args, 'op'));
  }
  if (tool === 'gimpshop.manage_selection') {
    return catalogLabel(
      AGENT_SELECTION_OPERATIONS_V1,
      AGENT_SELECTION_LABELS_V1,
      ownDataValue(args, 'operation'),
    );
  }
  if (tool === 'gimpshop.manage_layer_stack') {
    if (args.action === 'add-layer') return args.name ? `Add the layer “${args.name}”.` : 'Add a new raster layer.';
    if (args.action === 'add-adjustment-layer') return `Add a ${String(args.op).replace(/-/gu, ' ')} adjustment layer.`;
    return catalogLabel(
      AGENT_LAYER_STACK_ACTIONS_V1,
      AGENT_LAYER_STACK_ACTION_LABELS_V1,
      ownDataValue(args, 'action'),
    );
  }
  if (tool === 'gimpshop.manage_layer_mask') return catalogLabel(AGENT_LAYER_MASK_OPERATIONS_V1, AGENT_LAYER_MASK_OPERATIONS_V1.map((operation) => operation.replace(/-/gu, ' ')), ownDataValue(args, 'operation'));
  if (tool === 'gimpshop.apply_portable_look') {
    return catalogLabel(
      AI_TREATMENT_PORTABLE_LOOK_IDS,
      AGENT_PORTABLE_LOOK_LABELS_V1,
      ownDataValue(args, 'presetId'),
    );
  }
  return null;
}

function deriveScope(tool: AgentToolNameV1, args: Record<string, unknown>): AgentStepScopeV1 {
  const scopeOf = (kind: AgentStepScopeKindV1, targetLabel: string): AgentStepScopeV1 =>
    freezeDto({ kind, label: AGENT_STEP_SCOPE_COPY_V1[kind], targetLabel });
  if (tool === 'gimpshop.inspect_rect') return scopeOf('rect-bounded', 'One measured rectangle');
  if (tool === 'gimpshop.inspect_image') {
    const requested = ownDataValue(args, 'scope');
    if (requested === 'active-layer') return scopeOf('active-layer', 'Active layer');
    if (requested === 'selection') return scopeOf('selection-bounded', 'Active selection');
    return scopeOf('whole-document', 'Current document');
  }
  if (tool === 'gimpshop.manage_selection') {
    return scopeOf('document-selection', 'Document selection');
  }
  const ordinal = layerOrdinal(ownDataValue(args, 'layer'));
  if (ordinal !== null) return scopeOf('named-layer', 'Observed layer ' + String(ordinal));
  if (ownDataValue(args, 'target') === 'layer') return scopeOf('active-layer', 'Active layer');
  if (tool === 'gimpshop.resize_canvas') return scopeOf('whole-document', 'Document canvas');
  if (tool === 'gimpshop.add_text_layer') return scopeOf('whole-document', 'Document layer stack');
  return scopeOf('whole-document', 'Current document');
}

function deriveReviewTiming(
  input: AgentStepExplanationInputV1,
  operationClass: AgentOperationClassV1,
  mutates: boolean,
): AgentStepReviewTimingV1 {
  const timingOf = (
    timing: AgentProposalReviewTimingV1,
    reasonCode: AgentStepReviewTimingReasonV1,
  ): AgentStepReviewTimingV1 =>
    freezeDto({ timing, reasonCode, label: AGENT_STEP_REVIEW_TIMING_COPY_V1[reasonCode] });
  // The workspace only consults the ADR 0010 evaluator for mutations; a
  // non-mutating step is never deferred, so say exactly that.
  if (!mutates) return timingOf('review-now', 'no-document-change');
  // The single ADR 0010 decision is consulted, never re-implemented. The reason
  // below explains the answer; it can never contradict it.
  const timing = evaluateAgentProposalReviewV1(
    operationClass,
    input.allowlist,
    input.trustMode,
    input.scope,
  );
  if (timing === 'defer-to-milestone') return timingOf(timing, 'live-session-grant');
  if (input.trustMode === 'review-destructive-only') {
    return timingOf(timing, 'dial-destructive-only-unavailable');
  }
  if (input.trustMode !== 'review-at-milestones') {
    return timingOf(timing, 'dial-review-every-change');
  }
  if (!isAllowlistableOperationClassV1(operationClass)) {
    return timingOf(timing, 'class-not-allowlistable');
  }
  return timingOf(timing, 'no-live-session-grant');
}

/**
 * Projects the parsed expectation. Only the closed metric ids, comparators, and
 * basis-point bounds cross over; the raw expectation document never does.
 */
function deriveExpectation(
  parse: AgentOutcomeExpectationParseV1 | null,
): AgentStepExpectationV1 {
  if (!parse) {
    return freezeDto({ state: 'none' as const, label: AGENT_STEP_EXPECTATION_COPY_V1.none });
  }
  if (!parse.ok) {
    return freezeDto({
      state: 'rejected' as const,
      reasonCode: parse.reasonCode,
      label: AGENT_OUTCOME_ASSERTION_COPY[parse.reasonCode],
    });
  }
  const assertions = parse.expectation.assertions.map((assertion) =>
    freezeDto({
      metric: assertion.metric,
      comparator: assertion.comparator,
      rangeBp: [assertion.rangeBp[0], assertion.rangeBp[1]] as const,
    }),
  );
  return freezeDto({
    state: 'predicted' as const,
    assertions: Object.freeze(assertions),
    label: AGENT_STEP_EXPECTATION_COPY_V1.predicted,
  });
}

function unexplained(reasonCode: AgentStepUnexplainedReasonV1): AgentStepUnexplainedV1 {
  return freezeDto({
    version: AGENT_STEP_EXPLANATION_VERSION,
    status: 'unexplained' as const,
    reasonCode,
    reason: AGENT_STEP_UNEXPLAINED_COPY_V1[reasonCode],
  });
}

/**
 * Derives the frozen "Why this step?" view-model for one pending proposal.
 *
 * Pure: no DOM, no I/O, no clock, no storage, no mutation of any input. Calling
 * it twice with the same inputs returns deeply equal output, and calling it at
 * all changes nothing anywhere.
 */
export function explainAgentStepV1(
  input: AgentStepExplanationInputV1,
): AgentStepExplanationV1 {
  const proposal = input.proposal;
  if (proposal.kind !== 'tool-call') return unexplained('not-a-tool-call');
  const tool = proposal.tool;
  if (!own.call(AGENT_STEP_TOOL_CLASS_V1, tool) || !own.call(AGENT_STEP_TOOL_COPY_V1, tool)) {
    return unexplained('tool-outside-closed-catalog');
  }
  const declaredClass = AGENT_STEP_TOOL_CLASS_V1[tool];
  if (declaredClass === null) return unexplained('tool-has-no-operation-class');
  // Re-parse rather than trust the table's nominal type, then require a live
  // catalog entry. The ADR 0010 vocabulary is byte-equal to the catalog ids, so
  // either failure means the same thing: nothing authoritative backs this class.
  const operationClass = parseAgentOperationClassV1(declaredClass);
  const entry: AgentCapabilityItem | undefined = operationClass
    ? (input.catalog ?? AGENT_CAPABILITY_CATALOG_V1).find(
        (candidate) => candidate.id === operationClass,
      )
    : undefined;
  if (!operationClass || !entry) return unexplained('catalog-entry-missing');

  const args = proposal.args;
  const mutates = proposalConsumesMutationV1(proposal);
  const allowlistable = isAllowlistableOperationClassV1(operationClass);
  const destructivenessId: AgentStepDestructivenessV1 = !mutates
    ? 'no-document-change'
    : allowlistable
      ? 'non-destructive-parameter-change'
      : 'consequential-always-reviewed';

  return freezeDto({
    version: AGENT_STEP_EXPLANATION_VERSION,
    status: 'explained' as const,
    tool,
    whatItDoes: {
      toolLabel: AGENT_STEP_TOOL_COPY_V1[tool],
      capabilityTitle: entry.title,
      capabilityDescription: entry.description,
      operationLabel: operationLabelFor(tool, args),
    },
    scope: deriveScope(tool, args),
    operationClass,
    allowlistable,
    availability: {
      id: entry.availability,
      label: AGENT_STEP_AVAILABILITY_COPY_V1[entry.availability],
    },
    authority: {
      id: entry.authority,
      label: AGENT_STEP_AUTHORITY_COPY_V1[entry.authority],
    },
    destructiveness: {
      id: destructivenessId,
      label: AGENT_STEP_DESTRUCTIVENESS_COPY_V1[destructivenessId],
    },
    reversibility: {
      createsSingleUndoableCommand: mutates,
      perMutationCheckpoint: mutates,
      label: mutates
        ? AGENT_STEP_REVERSIBILITY_COPY_V1.reversible
        : AGENT_STEP_REVERSIBILITY_COPY_V1['no-change'],
    },
    reviewTiming: deriveReviewTiming(input, operationClass, mutates),
    expectation: deriveExpectation(input.expectation),
    provenance: {
      catalogEntryId: operationClass,
      source: AGENT_STEP_EXPLANATION_SOURCE,
    },
  });
}
