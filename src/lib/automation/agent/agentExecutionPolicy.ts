import { parseAgentTextContentUpdateV1 } from './recipe/agentTextContentUpdate';
import {
  AGENT_LAYER_BLEND_MODE_IDS,
  parseAgentSetLayerPropertiesV1,
  type AgentSetLayerPropertiesV1,
} from './agentDocumentGraph';
import {
  LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH,
  inspectLocalSpatialGoalPreflight,
  inspectLocalSpatialTreatmentPreflight,
} from '@/lib/automation/spatial/localSpatialGoalPreflight';
import { automationCanonicalToolName } from '@/lib/automation/recipe/llmToolManifest';
import { AUTOMATION_PHOTO_ACTIONS, type AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { extractAgentPhotoActionFromArgumentsV1, type AgentPhotoActionV1 } from './recipe/agentPhotoAction';
import { parseAgentAddAdjustmentV1, type AgentAddAdjustmentV1 } from './agentAdjustment';
import {
  isMintedSelectionScopedAdjustmentPlanV1,
  selectionScopedAdjustmentPlanAdmitsCallV1,
} from './local/agentSelectionScopedAdjustmentPlan';
import { agentProposalStrengthReleaseAdmitsCallV1 } from './trust/agentProposalStrengthRelease';
import {
  autopilotCallProofAdmitsGoalTermV1,
  type AgentAutopilotCallProofInputV1,
} from './trust/agentAutopilotTaskGrant';
import type { AgentRunSourceV1 } from './local/agentLocalPlanner';
import {
  goalHasDisallowedNegativeConstruction,
  goalHasInterrogativeModal,
  goalHasMetaInstruction,
  hasDirectCommandClause,
  phrasePattern,
} from '@/lib/automation/core/agentPositiveGoalGrammar';

/**
 * The one seat the reviewed-region exception is reachable from.
 *
 * Spelled here rather than imported from the planner so this file gains no
 * runtime edge onto it; the `satisfies` clause is the compile lock.
 */
const AGENT_REVIEWED_REGION_KEYLESS_SOURCE = 'local-planner' as const satisfies AgentRunSourceV1;
/**
 * CR3d / ADR 0069 — the one seat a gesture-released magnitude is admissible on.
 *
 * Deliberately its own constant rather than a second use of the reviewed-region
 * one above. They happen to hold the same literal today and they are not the
 * same rule: one is ADR 0073's routing provenance, this is ADR 0069's authority
 * seat, and either could be narrowed without the other. Sharing the constant
 * would make one lane's edit silently move the other lane's fence.
 */
const AGENT_OPERATOR_RELEASE_KEYLESS_SOURCE = 'local-planner' as const satisfies AgentRunSourceV1;
import { parseAgentImageInspectionRequestV1, parseAgentRectInspectionRequestV2 } from './agentImageInspectionProtocol';
import { parseAgentLayerTransformV1, type AgentLayerTransformV1 } from './layer/agentLayerTransform';
import { parseAgentRasterTransformV1, type AgentRasterTransformV1 } from './agentRasterTransform';
import { getOpDefinition } from '@/engine/ops/registry';
import { useEditorStore } from '@/state/editorStore';
import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import { agentEffectAddStatedParamsV1, parseAgentManageEffectV1, type AgentEffectParamV1, type AgentManageEffectV1 } from './agentEffect';
import { parseAgentManageSelectionV1, type AgentManageSelectionV1 } from './selection/agentSelection';
import { EXACT_AGENT_DOCUMENT_FINGERPRINT_MAX_BYTES } from './execution/agentExactDocumentFingerprintBudget';
import { parseAgentManageLayerStackV1, type AgentManageLayerStackV1 } from './layer/agentLayerStack';
import { agentLayerAuthoringByteAdmittedV1 } from './layer/agentLayerAuthoringExecution';
import { parseAgentManageLayerMaskV1, type AgentManageLayerMaskV1 } from './layer/agentLayerMask';
import { parseAgentExportRequestV1 } from './agentExportRequest';
import {
  parseAgentAddTextLayerV1,
  parseAgentApplyPortableLookV1,
  parseAgentResizeCanvasV1,
  type AgentAddTextLayerV1,
  type AgentTextFontFamilyV1,
  type AgentApplyPortableLookV1,
  type AgentResizeCanvasV1,
} from './recipe/agentRecipeActions';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import {
  MAX_AGENT_OPERATOR_FEEDBACK_CHARS,
  MAX_AGENT_RECIPE_STEPS_PER_PROPOSAL,
  parseAgentOperatorFeedbackV1,
  type AgentOperatorFeedbackV1,
  type AgentPlanTargetKindV1,
  type AgentRunBudgetV1,
  type AgentToolNameV1,
} from './agentRunProtocol';
import {
  automationToolCallFromUnknown,
  automationToolCallToAgentCommand,
  type AutomationToolCall,
} from '@/lib/automation/recipe/toolCalls';
import type { AgentToolExecutionPolicyBranchV1 } from './agentToolSurface';
import { AGENT_AUTHORITY_PROFILES, type AgentAuthorityProfileId } from './trust/agentAuthorityProfile';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Authority Profiles and Policy Contracts — Dispositions, codes, receipts, and messages define the closed policy vocabulary.
//   2. Core Fences and Result Helpers          — Provider, recipe, and document checks produce one normalized decision shape.
//   3. Scope and Review Detection              — Goal phrases, plan bindings, and spatial qualifiers decide required human review.
//   4. Goal Normalization and Numeric Binding  — Positive clauses and local value binding reject ambiguous natural-language authority.
//   5. Action Authorization Predicates         — Adjustments, transforms, geometry, looks, text, and effects prove exact intent.
//   6. Layer, Selection, and Mask Authorization — Regional and structural actions share the remaining scope predicates.
//   7. Tool Dispatch Classifiers               — Typed tool handlers bind parsed calls to the corresponding authorization predicate.
//   8. Execution Classification API            — The closed dispatch table and public classifier expose the policy decision.
//   9. Operator Feedback Policy                — Bounded feedback turns use a separate disposition and message vocabulary.
//  10. Receipt Validation                      — Execution receipts are checked against normalized call and observed effect state.
// Search for "── N." to jump.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Authority Profiles and Policy Contracts ────────────────────────────────

/** V1 remains permanently bound to Interactive S and its existing review gate. */
export const AGENT_RUN_EXECUTION_PROFILE_V1 = AGENT_AUTHORITY_PROFILES['interactive-s'];

export function agentProfileRequiresReviewAfterEveryMutationV1(profile: AgentAuthorityProfileId): boolean {
  return profile === 'interactive-s' && AGENT_AUTHORITY_PROFILES[profile].proofRule === 'each-mutation';
}

export type AgentExecutionDisposition =
  | 'read-only-auto-executable'
  | 'reversible-recipe-auto-executable'
  | 'local-region-review-required'
  | 'visual-check-required'
  | 'completion'
  | 'capability-gap'
  | 'rejected';

export type AgentExecutionPolicyCode =
  | 'allowed_read'
  | 'allowed_image_inspection'
  | 'allowed_adjustment'
  | 'allowed_effect'
  | 'allowed_selection'
  | 'allowed_layer_stack'
  | 'allowed_layer_mask'
  | 'allowed_export_request'
  | 'allowed_raster_transform'
  | 'allowed_layer_transform'
  | 'allowed_revert_last_agent_change'
  | 'allowed_recipe_action'
  | 'allowed_reversible_recipe'
  | 'completion'
  | 'capability_gap'
  | 'malformed_call'
  | 'unsupported_tool'
  | 'provider_authority_forbidden'
  | 'narration_not_authority'
  | 'document_required'
  | 'stale_document'
  | 'stale_revision'
  | 'recipe_invalid'
  | 'recipe_noop'
  | 'recipe_too_long'
  | 'recipe_disallowed_step'
  | 'recipe_goal_unproven'
  | 'whole_image_scope_unavailable'
  | 'layer_goal_unproven'
  | 'adjustment_goal_unproven'
  | 'adjustment_target_unavailable'
  | 'effect_goal_unproven'
  | 'effect_target_unavailable'
  | 'selection_goal_unproven'
  | 'selection_target_unavailable'
  | 'layer_stack_goal_unproven'
  | 'layer_stack_target_unavailable'
  | 'layer_mask_target_unavailable'
  | 'layer_mask_goal_unproven'
  | 'raster_transform_goal_unproven'
  | 'raster_transform_target_unavailable'
  | 'transform_goal_unproven'
  | 'transform_target_unavailable'
  | 'revert_goal_unproven'
  | 'recipe_action_goal_unproven'
  | 'recipe_action_target_unavailable'
  | 'local_region_review_required'
  | 'visual_check_required'
  | 'receipt_document_mismatch'
  | 'receipt_revision_mismatch'
  | 'receipt_mutation_unproven'
  | 'receipt_read_not_mutation';

export interface AgentExecutionPolicyResult {
  code: AgentExecutionPolicyCode;
  disposition: AgentExecutionDisposition;
  message: string;
  normalizedCall: AutomationToolCall | null;
  /** The inert local action representation approved for an Agent Run recipe. */
  photoAction: AgentPhotoActionV1 | null;
}

export interface AgentExecutionPolicyOptions {
  /** Current local editor state, never provider supplied. */
  status: AutomationEditorStatus;
  /** The state on which the provider made its proposal, when available. */
  basedOnStatus?: AutomationEditorStatus | null;
  /**
   * The locally entered goal. A recognized region-removal goal can only make
   * policy more restrictive; it never authorizes or selects a treatment.
   */
  goal?: unknown;
  /** Provider-safe handle for the exact locally active layer in this observation. */
  activeLayerHandle?: string | null;
  /** Local observation only. Toggle proposals must bind to this exact state. */
  observedEffectStates?: readonly AgentObservedEffectStateV1[];
  /**
   * The pending step of a live, approved ADR 0021 plan. The run loop is the
   * sole supplier; this option proves only a matching closed operation and
   * never judges plan drift or liveness itself.
   */
  approvedPlanStep?: {
    readonly tool: AgentToolNameV1;
    readonly targetKind: AgentPlanTargetKindV1;
    readonly operation?: string;
  };
  /**
   * CR7 / ADR 0073 — the **live** run source, supplied by the run loop from
   * the same state the workspace holds. Absent or any value other than the
   * keyless planner behaves exactly as today.
   *
   * This file had no notion of a run source before CR7 by design; it gains one
   * because the reviewed-region exception must key on the seat that is
   * actually running, and the run-source default is `'gemini'` wherever the
   * dev companion is compiled in.
   */
  runSource?: AgentRunSourceV1;
  /**
   * CR7 / ADR 0073 — the inert plan the keyless parser minted for this exact
   * composite, if any. Typed `unknown` on purpose: the only thing the policy
   * may conclude from it is what `isMintedSelectionScopedAdjustmentPlanV1`
   * says, which no deserialized or provider-supplied value can satisfy.
   */
  selectionScopedAdjustmentPlan?: unknown;
  /**
   * CR3d / ADR 0069 — the one-use magnitude the operator released with their
   * own hand over the displayed speculative frame, already consumed by the run
   * loop.
   *
   * Typed `unknown` for the same reason `selectionScopedAdjustmentPlan` is: the
   * only thing this file may conclude from the value is what
   * `agentProposalStrengthReleaseAdmitsCallV1` says, and that function speaks
   * only for an object its own module minted, consumed, and sealed to exactly
   * these args under `authority.kind === 'unplanned-keyless'`. No deserialized
   * value, no object literal, no provider-supplied field, and no plan-bound
   * release can satisfy it.
   *
   * **What it replaces, and nothing more:** the literal numeric proof
   * `locallyBindsNumericValue` would otherwise demand from the goal text, for
   * the three scalar previewable families. Provider fence, region review,
   * operation/target naming, layer availability, document fence, class, budget,
   * checkpoint, witness and result review are untouched — a proposal that this
   * policy would refuse for any non-numeric reason still refuses with a release
   * in hand, because the release is never consulted for those terms.
   */
  operatorReleasedProposal?: unknown;
  /**
   * Autopilot's opaque exact-call proof. It replaces only a rejected
   * goal-language/value term after this classifier has retained every parser,
   * provider, region, target, and current-document fence.
   */
  autopilotCallProof?: unknown;
  /** Live local bindings for the opaque proof; provider payloads cannot supply these. */
  autopilotCallProofContext?: Omit<AgentAutopilotCallProofInputV1, 'toolCall'>;
}

export interface AgentObservedEffectStateV1 {
  readonly documentId: string;
  readonly revision: number;
  readonly layer: string;
  readonly effectIndex: number;
  readonly op: AgentManageEffectV1['op'];
  readonly enabled: boolean;
}

export interface AgentExecutionReceipt {
  documentId: string | null;
  revisionAfter: number | null;
  revisionBefore: number | null;
  mutation: boolean;
}

const MESSAGES: Record<AgentExecutionPolicyCode, string> = {
  allowed_read: 'This read-only call may run locally.',
  allowed_image_inspection: 'This bounded image inspection may run locally.',
  allowed_adjustment: 'This reversible non-destructive adjustment may run locally.',
  allowed_effect: 'This reversible non-destructive effect edit may run locally.',
  allowed_selection: 'This explicit non-spatial selection edit may run locally.',
  allowed_layer_stack: 'This explicit reversible layer-stack edit may run locally.',
  allowed_layer_mask: 'This explicit reversible layer-mask edit may run locally.',
  allowed_export_request: 'This export request may be shown for human review only.',
  allowed_raster_transform: 'This explicitly requested raster flip may run locally with visual review.',
  allowed_layer_transform: 'This reversible active-layer transform may run locally.',
  allowed_revert_last_agent_change: 'This explicit revert request may run locally.',
  allowed_recipe_action: 'This explicitly requested reversible local action may run locally.',
  allowed_reversible_recipe: 'This reversible local recipe may run locally.',
  completion: 'The agent loop is complete.',
  capability_gap: 'This request needs a capability that is not available to the agent loop.',
  malformed_call: 'The provider call is malformed.',
  unsupported_tool: 'This tool is not available to the agent loop.',
  provider_authority_forbidden: 'Provider confirmation and UI authority are not accepted.',
  narration_not_authority: 'Model narration is display-only and can never appear inside an executable argument.',
  document_required: 'Open or create a document before running this edit.',
  stale_document: 'The proposed edit targets a different document.',
  stale_revision: 'The proposed edit is based on a stale document revision.',
  recipe_invalid: 'The proposed recipe is invalid.',
  recipe_noop: 'A recipe must include a reversible local edit.',
  recipe_too_long: 'The proposed recipe exceeds the local step limit.',
  recipe_disallowed_step: 'The proposed recipe includes a disallowed step.',
  recipe_goal_unproven: 'The proposed whole-image action is not explicitly supported by the local goal.',
  whole_image_scope_unavailable: 'Whole-image photo actions currently require a single raster layer.',
  layer_goal_unproven: 'Every proposed layer property must match an explicit request for the active layer and its exact value.',
  adjustment_goal_unproven: 'Every adjustment operation and value must be explicitly requested in the local goal.',
  adjustment_target_unavailable: 'This adjustment target is not compatible with the current editor state.',
  effect_goal_unproven: 'The effect operation, target, and every supplied setting must be explicitly requested in the local goal.',
  effect_target_unavailable: 'This effect target is not compatible with the current editor state.',
  selection_goal_unproven: 'The selection operation and radius must be explicitly requested in the local goal.',
  selection_target_unavailable: 'This selection operation is not compatible with the current editor state.',
  layer_stack_goal_unproven: 'This layer-stack operation and every supplied value must be explicitly requested in the local goal.',
  layer_stack_target_unavailable: 'This layer-stack target is not compatible with the current editor state.',
  layer_mask_goal_unproven: 'Name the exact layer-mask operation and the active layer in the local goal — for example, “add a mask from the selection to the active layer”.',
  layer_mask_target_unavailable: 'This layer-mask operation is not compatible with the current editor state.',
  raster_transform_goal_unproven: 'Only an explicit horizontal or vertical flip of the active raster layer may run.',
  raster_transform_target_unavailable: 'This raster flip target is not compatible with the current editor state.',
  transform_goal_unproven: 'The active-layer transform and every requested value must be explicit and unambiguous in the local goal.',
  transform_target_unavailable: 'This transform target is not available in the current editor state.',
  revert_goal_unproven: 'Only an explicit request to undo or revert the last agent change may run.',
  recipe_action_goal_unproven: 'This local action and every supplied value must be explicitly requested in the local goal.',
  recipe_action_target_unavailable: 'This local action target is not compatible with the current editor state.',
  local_region_review_required: 'This request requires local region review and explicit treatment choice.',
  visual_check_required: 'This request requires a visual check before execution.',
  receipt_document_mismatch: 'The execution receipt refers to a different document.',
  receipt_revision_mismatch: 'The execution receipt does not start at the expected revision.',
  receipt_mutation_unproven: 'The execution receipt does not prove a document mutation.',
  receipt_read_not_mutation: 'A read result cannot prove a document mutation.',
};

// ── 2. Core Fences and Result Helpers ─────────────────────────────────────────

function result(disposition: AgentExecutionDisposition, code: AgentExecutionPolicyCode, normalizedCall: AutomationToolCall | null, photoAction: AgentPhotoActionV1 | null = null): AgentExecutionPolicyResult {
  return { code, disposition, message: MESSAGES[code], normalizedCall, photoAction };
}

function hasProviderAuthority(args: Record<string, unknown>): boolean {
  return Object.keys(args).some((key) => {
    const compact = key.replace(/[^a-z0-9]/giu, '').toLocaleLowerCase('en-US');
    return compact === 'confirmed' || compact === 'allowui' || compact === 'authority'
      || compact === 'authorization' || compact === 'credential' || compact === 'credentials'
      || compact === 'secret' || compact === 'token' || compact === 'password';
  });
}

function recipeDisposition(recipe: AutomationRecipe, call: AutomationToolCall): AgentExecutionPolicyResult | null {
  if (recipe.steps.length > MAX_AGENT_RECIPE_STEPS_PER_PROPOSAL) return result('rejected', 'recipe_too_long', call);
  const disallowedActions = new Set(['content-aware-fill', 'match-color-to-below', 'extract-palette']);
  const nonMutating = new Set(['fit-to-window', 'operator-note', 'set-foreground-color', 'set-background-color']);

  for (const step of recipe.steps) {
    if (step.type === 'add-text-layer' || step.type === 'resize-canvas') {
      return result('local-region-review-required', 'local_region_review_required', call);
    }
    if (step.type === 'export' || step.type === 'operator-note') {
      return result('rejected', 'recipe_disallowed_step', call);
    }
    if (step.type === 'apply-photo-action' && disallowedActions.has(step.action)) {
      return result('local-region-review-required', 'local_region_review_required', call);
    }
  }

  if (recipe.steps.every((step) => nonMutating.has(step.type))) return result('rejected', 'recipe_noop', call);
  return null;
}

function checkDocumentFence(options: AgentExecutionPolicyOptions, call: AutomationToolCall): AgentExecutionPolicyResult | null {
  const document = options.status.document;
  if (!document) return result('rejected', 'document_required', call);
  const basedOnDocument = options.basedOnStatus?.document;
  if (!basedOnDocument) return result('visual-check-required', 'visual_check_required', call);
  if (basedOnDocument.id !== document.id) return result('rejected', 'stale_document', call);
  if (basedOnDocument.revision !== document.revision) return result('rejected', 'stale_revision', call);
  return null;
}

function autopilotProvesGoalTerm(options: AgentExecutionPolicyOptions, call: AutomationToolCall): boolean {
  const context = options.autopilotCallProofContext;
  return context !== undefined && autopilotCallProofAdmitsGoalTermV1(options.autopilotCallProof, { ...context, toolCall: call });
}

/**
 * V1 photo actions execute against the active raster layer. They can only be
 * described honestly as whole-image edits when that layer is the complete
 * document: no other layers or groups, and no locked active target.
 */
// ── 3. Scope and Review Detection ─────────────────────────────────────────────

function provesWholeImagePhotoActionScope(status: AutomationEditorStatus): boolean {
  const activeLayer = status.activeLayer;
  return status.document !== null
    && status.structure.layerCount === 1
    && status.structure.groupCount === 0
    && activeLayer !== null
    && activeLayer.type === 'raster'
    && !activeLayer.locked;
}

/**
 * A deny-only local classifier. It can require human review but can never
 * authorize a mutation, choose a region, or choose a treatment.
 */
export function agentGoalRequiresLocalRegionReview(goal: unknown): boolean {
  if (typeof goal !== 'string' || goal.length > LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH) return false;
  const normalized = goal.normalize('NFKC').toLocaleLowerCase('en-US');
  // Include common imperative forms, not only dictionary infinitives. This is
  // deliberately a deny-only signal: a match opens local review rather than
  // authorizing a provider-selected treatment.
  const translatedRemoval = /(?:eliminar|elimina|eliminen|quitar|quita|quiten|borrar|borra|borren|retirar|retira|retiren|suprimir|suprime|supriman|effacer|efface|effacez|enlever|enlève|enlevez|supprimer|supprime|supprimez|entfernen|entferne|entfernt|löschen|lösche|löscht|beseitigen|beseitige|beseitigt|удалить|удали|удалите|убрать|убери|уберите|стереть|сотри|сотрите|削除|消す|除去)/u;
  const translatedTarget = /(?:logo|logos|logotipo|logotipos|texto|textos|fond|fonds|arrière-plan|hintergrund|hintergründe|caption|captions|graffiti|légende|légendes|sous-titre|sous-titres|bildunterschrift|bildunterschriften|логотип|логотипы|текст|фон|подпись|подписи|граффити|ロゴ|文字|テキスト|背景)/u;
  const translatedNegation = /(?:\b(?:no|nunca|jamás|ne|pas|nicht|nie|kein|keine|не|никогда)\b[^,.;:!?\u2026\u2013\u2014]{0,36})/u;
  if (translatedRemoval.test(normalized)
    && translatedTarget.test(normalized)
    && !translatedNegation.test(normalized)) return true;
  const actions = new Set([
    'remove', 'removing', 'erase', 'erasing', 'delete', 'deleting', 'clean', 'cleanup', 'redact', 'redacting',
    'black', 'blur', 'blurring', 'pixelate', 'mosaic', 'hide', 'hiding', 'cover', 'covering',
    'obscure', 'obscuring', 'mask', 'masking', 'anonymize', 'anonymizing', 'smudge', 'smudging',
    'crop', 'cropping', 'cut', 'disappear', 'eliminate', 'eliminating', 'retouch', 'retouching',
    'clone', 'cloning', 'take', 'taking', 'wipe', 'wiping', 'scrub', 'scrubbing',
  ]);
  const targets = new Set([
    'background', 'backgrounds', 'logo', 'logos', 'watermark', 'watermarks', 'text', 'texts', 'word',
    'words', 'signage', 'sign', 'signs', 'label', 'labels', 'face', 'faces', 'person', 'persons',
    'people', 'plate', 'plates', 'object', 'objects', 'blemish', 'blemishes', 'wire', 'wires',
    'dust', 'spot', 'spots', 'power', 'line', 'lines', 'region', 'regions', 'coordinate', 'coordinates',
    'branding', 'brand', 'brands', 'emblem', 'emblems', 'writing', 'backdrop', 'backdrops',
    'caption', 'captions', 'graffiti',
  ]);
  const negations = new Set(['no', 'not', 'never', 'dont', 'without', 'avoid', 'neither', 'nothing', 'except']);
  let sawRawPair = false;
  for (const clause of normalized.split(/[,.;:!?\u2026\u2013\u2014]+/u)) {
    const words = clause.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/ +/u).filter(Boolean);
    const rawActions = words.flatMap((word, index) => actions.has(word) ? [index] : []);
    const rawTargets = words.flatMap((word, index) => targets.has(word) ? [index] : []);
    if (rawActions.length === 0 || rawTargets.length === 0) continue;
    sawRawPair = true;
    const actionIndices = rawActions.filter((index) => (
      !words.slice(Math.max(0, index - 4), index).some((candidate) => negations.has(candidate))
    ));
    const targetIndices = rawTargets.filter((index) => (
      !words.slice(Math.max(0, index - 2), index).some((candidate) => candidate === 'no' || candidate === 'except' || candidate === 'keep' || candidate === 'retain' || candidate === 'preserve')
    ));
    if (actionIndices.some((actionIndex) => targetIndices.some((targetIndex) => Math.abs(actionIndex - targetIndex) <= 12))) return true;
  }
  if (sawRawPair) return false;
  return inspectLocalSpatialGoalPreflight(goal).recommendation === 'local-region-cleanup'
    || inspectLocalSpatialTreatmentPreflight(goal).recommendation !== 'none';
}

function goalRequiresLocalRegionReview(options: AgentExecutionPolicyOptions): boolean {
  return agentGoalRequiresLocalRegionReview(options.goal);
}

/**
 * ADR 0021's narrow plan-scoped proof hook. It deliberately has no plan
 * lifecycle or drift opinion: the run loop evaluates that once before this
 * final local policy fence. A mismatch simply leaves ADR 0014's existing
 * goal-text proof in force.
 */
function approvedPlanStepMatches(
  options: AgentExecutionPolicyOptions,
  tool: AgentToolNameV1,
  operation: string | undefined,
  targetKind: AgentPlanTargetKindV1,
): boolean {
  const step = options.approvedPlanStep;
  return normalizedPositiveGoal(options.goal) !== null
    && step !== undefined
    && step.tool === tool
    && step.operation === operation
    && step.targetKind === targetKind;
}

/**
 * Deny-only qualifier gate for visual treatments. Unlike the removal-specific
 * goal preflight, this catches an otherwise benign global filter qualified to
 * a named part of the image. It intentionally is not used for layer metadata
 * or geometry commands, whose opaque active-layer target is non-spatial.
 */
function goalHasSpatialTreatmentQualifier(goal: unknown): boolean {
  if (typeof goal !== 'string' || goal.length > LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH) return false;
  const normalized = goal.normalize('NFKC').toLocaleLowerCase('en-US');
  const target = '(?:backgrounds?|logos?|text|subjects?|regions?|selections?|watermarks?|faces?|people|objects?|areas?|corners?|edges?)';
  return new RegExp(
    `\\b(?:${target})\\b|\\bonly\\b|\\b(?:in|around|on)\\s+(?:the\\s+)?${target}\\b`,
    'u',
  ).test(normalized);
}

function visualTreatmentRequiresLocalRegionReview(options: AgentExecutionPolicyOptions): boolean {
  return goalRequiresLocalRegionReview(options)
    || goalHasSpatialTreatmentQualifier(options.goal);
}

function goalExplicitlyAllowsLayerProperties(
  goal: unknown,
  properties: AgentSetLayerPropertiesV1,
  activeLayerHandle: string | null | undefined,
  /**
   * CR3d / ADR 0069. `true` replaces ONE term: the opacity magnitude the goal
   * would otherwise have to state literally. The goal must still be a positive
   * direct command naming this layer's opacity with a value; only which value
   * is authored elsewhere.
   */
  releasedMagnitude = false,
): boolean {
  if (typeof goal !== 'string'
    || goal.length > LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH
    || !activeLayerHandle
    || properties.layer !== activeLayerHandle) return false;
  const normalized = normalizedPositiveLayerPropertiesGoal(goal);
  if (!normalized || goalHasConflictingNonnumericValues(normalized)) return false;
  const target = '(?:the\\s+)?(?:active|selected|current)(?:\\s+(?:top|bottom))?\\s+(?:layer|group)';
  const targetPhrase = `\\b${target}\\b`;
  const familyVerbs: string[] = [];
  if (properties.visible !== undefined) {
    familyVerbs.push('show', 'reveal', 'make', 'set', 'turn', 'hide', 'conceal');
    const requestedVisibility = properties.visible
      ? new RegExp(`(?:\\b(?:show|reveal)\\b\\s+${targetPhrase}|\\b(?:make|set|turn)\\b\\s+${targetPhrase}\\s+(?:to\\s+)?(?:visible|on)\\b)`, 'u')
      : new RegExp(`(?:\\b(?:hide|conceal)\\b\\s+${targetPhrase}|\\b(?:make|set|turn)\\b\\s+${targetPhrase}\\s+(?:to\\s+)?(?:hidden|invisible|off)\\b)`, 'u');
    if (!requestedVisibility.test(normalized)) return false;
  }
  if (properties.opacityBps !== undefined) {
    familyVerbs.push('set', 'change', 'adjust', 'make');
    const numeric = releasedMagnitude
      ? RELEASED_MAGNITUDE_NUMERIC_PATTERN
      : numericLiteralPattern(properties.opacityBps / 100, true);
    if (!numeric) return false;
    const percent = `(?:\\s*(?:%|percent))?(?![\\p{L}\\p{N}])`;
    const value = `${numeric}${percent}`;
    const directOpacity = `\\b(?:set|change|adjust|make)\\b\\s+${targetPhrase}\\s+opacity\\s*(?:(?:to|:|=)\\s*)?${value}`;
    const trailingOpacity = `\\b(?:set|change|adjust|make)\\b\\s+${targetPhrase}\\s*(?:to|:|=)\\s*${value}\\s+opacity\\b`;
    if (!new RegExp(`(?:${directOpacity}|${trailingOpacity})`, 'u').test(normalized)) return false;
    // The literal-value proof, or the released magnitude in its place. Under a
    // release the clause above has already proved the operator asked for THIS
    // layer's opacity as a direct command with a value; the token proves which.
    if (!releasedMagnitude
      && !locallyBindsNumericValue(normalized, 'opacity', properties.opacityBps / 100, '(?:%|percent)')) return false;
  }
  if (properties.blendMode !== undefined) {
    familyVerbs.push('set', 'change', 'make', 'use');
    const requestedMode = properties.blendMode.replace(/-/gu, ' ');
    const mode = phrasePattern(requestedMode);
    const setMode = `\\b(?:set|change|make)\\b\\s+${targetPhrase}\\s+blend\\s+mode\\s*(?:(?:to|:|=)\\s*)?\\b${mode}\\b`;
    const useMode = `\\buse\\b\\s+\\b${mode}\\b\\s+blend\\s+mode\\s+on\\s+${targetPhrase}`;
    if (!new RegExp(`(?:${setMode}|${useMode})`, 'u').test(normalized.replace(/-/gu, ' '))) return false;
  }
  return hasDirectCommandClause(normalized, familyVerbs);
}

function normalizedPositiveLayerPropertiesGoal(goal: string): string | null {
  const normalized = goal.normalize('NFKC').toLocaleLowerCase('en-US').trim();
  // “Do not change pixels” is a compatible non-pixel safety fence, not a
  // denial of a layer-property edit. Every other negative, conditional, or
  // interrogative construction fails closed.
  const withoutPixelFence = normalized.replace(/\bdo\s+not\s+change\s+pixels\b/gu, ' ').trim();
  if (!withoutPixelFence || /[?]/u.test(withoutPixelFence) || goalHasInterrogativeModal(withoutPixelFence) || goalHasMetaInstruction(withoutPixelFence)
    || goalHasDisallowedNegativeConstruction(withoutPixelFence)) return null;
  return withoutPixelFence;
}

function goalMentionsPhrase(normalizedGoal: string, phrase: string): boolean {
  return new RegExp(`\\b${phrasePattern(phrase)}\\b`, 'u').test(normalizedGoal);
}

/**
 * An action name in a negative instruction must never become authorization for
 * that same action. Treat removal/reversal language as a denial too: “remove
 * Oil Paint” asks to remove an existing effect, not to apply Oil Paint.
 */
function goalDisallowsPhotoAction(normalizedGoal: string, actionPhrase: string): boolean {
  const phrase = phrasePattern(actionPhrase);
  // Keep the negation within a short punctuation-free clause, but allow normal
  // articles, intensifiers, and verbs between it and the action: “do not ever
  // use an Oil Paint effect” is still a denial of Oil Paint.
  const negatedPhrase = `\\b(?:do\\s+not|don['’]t|dont|never|avoid|without|no)\\b(?:\\s+[\\p{L}\\p{N}'’\\-]+){0,6}\\s+${phrase}\\b`;
  return new RegExp(
    `(?:${negatedPhrase}|\\b${phrase}\\b\\s+(?:is\\s+)?(?:not|never|unwanted|forbidden)\\b|\\b(?:remove|erase|delete|undo|revert|disable|turn\\s+off)\\b[^,.;:!?\\u2026\\u2013\\u2014]{0,24}\\b${phrase}\\b)`,
    'u',
  ).test(normalizedGoal);
}

/** A bare action name can be commentary or a question, never execution authority. */
function goalPositivelyRequestsPhotoAction(normalizedGoal: string, actionPhrase: string): boolean {
  if (normalizedGoal.includes('?')) return false;
  const phrase = phrasePattern(actionPhrase);
  const applicationVerb = '(?:use|apply|add|run|make|give|perform)';
  const filler = '(?:an?|the|this|that|effect|style|filter|look)';
  const explicitApplication = new RegExp(
    `\\b${applicationVerb}\\b(?:\\s+${filler}){0,5}\\s+${phrase}\\b`,
    'u',
  );
  if (explicitApplication.test(normalizedGoal) && hasDirectCommandClause(normalizedGoal, ['use', 'apply', 'add', 'run', 'make', 'give', 'perform'])) return true;

  // Support a small imperative form such as “Oil Paint the photo”, while not
  // treating “Oil Paint looks bad” or “Explain Oil Paint” as an edit request.
  const imperativeTarget = new RegExp(
    `^\\s*(?:please\\s+)?${phrase}\\s+(?:(?:on|to|for)\\s+)?(?:the\\s+)?(?:(?:whole|entire|overall)\\s+)?(?:image|photo|picture|canvas|document|this|that|it)\\b`,
    'u',
  );
  return imperativeTarget.test(normalizedGoal) && hasDirectCommandClause(normalizedGoal, [actionPhrase]);
}

/**
 * Broad wording has deliberately narrow coverage. Effects and stylization can
 * only be invoked by their positive, non-negated action name; generic “make
 * this better” must not accidentally authorize an unrelated visual look.
 */
function goalAllowsBroadCorrectionAction(normalizedGoal: string, actionId: string): boolean {
  // Generic fallback authorization is intentionally stricter than a named
  // action request. A mention of noise or haze can be a question, explanation,
  // or prohibition rather than an instruction to edit pixels.
  if (/\b(?:do\s+not|don['’]t|dont|never|avoid|without|no|instead|rather\s+than|reference|example|previous|prior|comparison)\b/u.test(normalizedGoal)) return false;
  if (!hasDirectCommandClause(normalizedGoal, ['improve', 'enhance', 'adjust', 'correct', 'balance', 'fix', 'restore', 'reduce', 'remove', 'clear'])) return false;
  const correctionVerb = /\b(?:improve|enhance|adjust|correct|balance|fix|restore|reduce|remove|clear)\b/u;
  const globalScope = /(?:\b(?:(?:the|this|that|my)\s+)?(?:(?:whole|entire|full)\s+)?(?:image|photo|picture|canvas|document)\b|\b(?:overall|globally|everywhere)\b)/u;
  const toneTarget = /\b(?:exposure|contrast|tone|tones|tonal|dynamic\s+range|lighting|illumination)\b/u;
  const noiseTarget = /\b(?:noise|noisy|grain|grainy)\b/u;
  const hazeTarget = /\b(?:haze|hazy|clarity)\b/u;

  switch (actionId) {
    case 'denoise':
    case 'median-denoise':
    case 'total-variation-denoise':
      return correctionVerb.test(normalizedGoal) && noiseTarget.test(normalizedGoal) && globalScope.test(normalizedGoal);
    case 'dehaze':
      return correctionVerb.test(normalizedGoal) && hazeTarget.test(normalizedGoal) && globalScope.test(normalizedGoal);
    case 'adaptive-equalize':
    case 'equalize':
    case 'retinex':
      return correctionVerb.test(normalizedGoal) && globalScope.test(normalizedGoal) && toneTarget.test(normalizedGoal);
    default:
      return false;
  }
}

/** A named photo action may run only from one complete, whole-image clause. */
function goalHasWholeImagePhotoActionClause(normalizedGoal: string, actionPhrase: string): boolean {
  const phrase = phrasePattern(actionPhrase);
  const target = '(?:(?:the|this|that|my)\\s+)?(?:(?:whole|entire|full)\\s+)?(?:image|photo|picture|canvas|document)';
  const application = '(?:use|apply|add|run|make|give|perform)';
  const filler = '(?:an?|the|this|that|effect|style|filter|look)';
  // The words between the action and a global target are not authority. They
  // may be ordinary glue ("to the") or an effect noun; the complete terminal
  // target is the authority, so no regional-noun or preposition denylist is
  // needed.
  const beforeTarget = '(?:\\s+\\p{L}+){0,2}\\s+';
  const clauses = normalizedGoal.split(/[,.;:!?\u2026\u2013\u2014]+/u).map((clause) => clause.trim()).filter(Boolean);
  return clauses.some((clause) => (
    new RegExp(`^(?:please\\s+)?${application}\\b(?:\\s+${filler}){0,5}\\s+${phrase}${beforeTarget}${target}\\s*$`, 'u').test(clause)
    || new RegExp(`^(?:please\\s+)?${phrase}${beforeTarget}${target}\\s*$`, 'u').test(clause)
    || new RegExp(`^(?:please\\s+)?${application}\\b(?:\\s+${filler}){0,5}\\s+${phrase}\\s+(?:overall|globally|everywhere)\\s*$`, 'u').test(clause)
  ));
}

function goalPositivelyRequestsNamedPhotoAction(normalizedGoal: string, actionPhrase: string): boolean {
  if (goalPositivelyRequestsPhotoAction(normalizedGoal, actionPhrase)) return true;
  const phrase = phrasePattern(actionPhrase);
  return new RegExp(`^(?:please\\s+)?${phrase}\\s+(?:the|this|that|my)\\b`, 'u').test(normalizedGoal);
}

function goalExplicitlyAllowsGlobalPhotoAction(goal: unknown, recipe: AutomationRecipe): boolean {
  if (typeof goal !== 'string' || goal.length > LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH) return false;
  const normalized = goal.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[-_]+/gu, ' ');
  if (goalHasInterrogativeModal(normalized) || goalHasMetaInstruction(normalized) || goalHasDisallowedNegativeConstruction(normalized)) return false;
  const steps = recipe.steps.filter((step) => step.type === 'apply-photo-action');
  if (steps.length !== recipe.steps.length || steps.length !== 1) return false;
  const action = AUTOMATION_PHOTO_ACTIONS.find((candidate) => candidate.id === steps[0].action);
  if (!action) return false;
  const actionId = action.id.replace(/-/gu, ' ');
  const actionLabel = action.label.toLocaleLowerCase('en-US').replace(/-/gu, ' ');
  if (goalDisallowsPhotoAction(normalized, actionId) || goalDisallowsPhotoAction(normalized, actionLabel)) return false;
  if ((goalMentionsPhrase(normalized, actionId) && goalHasWholeImagePhotoActionClause(normalized, actionId))
    || (goalMentionsPhrase(normalized, actionLabel) && goalHasWholeImagePhotoActionClause(normalized, actionLabel))) return true;
  return goalAllowsBroadCorrectionAction(normalized, action.id);
}

/**
 * A positive named action outside the closed whole-image grammar is a spatial
 * request by default. Negative, interrogative, and explanatory wording stays
 * rejected by the ordinary authority proof rather than opening local review.
 */
function goalRequestsPhotoActionOutsideWholeImageScope(goal: unknown, recipe: AutomationRecipe): boolean {
  if (typeof goal !== 'string' || goal.length > LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH) return false;
  const normalized = goal.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[-_]+/gu, ' ');
  if (goalHasInterrogativeModal(normalized) || goalHasMetaInstruction(normalized) || goalHasDisallowedNegativeConstruction(normalized)) return false;
  const steps = recipe.steps.filter((step) => step.type === 'apply-photo-action');
  if (steps.length !== 1 || steps.length !== recipe.steps.length) return false;
  const action = AUTOMATION_PHOTO_ACTIONS.find((candidate) => candidate.id === steps[0].action);
  if (!action) return false;
  const actionId = action.id.replace(/-/gu, ' ');
  const actionLabel = action.label.toLocaleLowerCase('en-US').replace(/-/gu, ' ');
  if (goalDisallowsPhotoAction(normalized, actionId) || goalDisallowsPhotoAction(normalized, actionLabel)) return false;
  const positive = (goalMentionsPhrase(normalized, actionId) && goalPositivelyRequestsNamedPhotoAction(normalized, actionId))
    || (goalMentionsPhrase(normalized, actionLabel) && goalPositivelyRequestsNamedPhotoAction(normalized, actionLabel));
  const correctionVerb = /\b(?:improve|enhance|adjust|correct|balance|fix|restore|reduce|remove|clear)\b/u;
  const broadTarget = action.id === 'denoise' || action.id === 'median-denoise' || action.id === 'total-variation-denoise'
    ? /\b(?:noise|noisy|grain|grainy)\b/u
    : action.id === 'dehaze'
      ? /\b(?:haze|hazy|clarity)\b/u
      : /^(?:adaptive-equalize|equalize|retinex)$/u.test(action.id)
        ? /\b(?:exposure|contrast|tone|tones|tonal|dynamic\s+range|lighting|illumination)\b/u
        : null;
  const broadPositive = Boolean(broadTarget && correctionVerb.test(normalized) && broadTarget.test(normalized)
    && !/\b(?:instead|rather\s+than|reference|example|previous|prior|comparison)\b/u.test(normalized));
  return (positive || broadPositive) && !goalExplicitlyAllowsGlobalPhotoAction(goal, recipe);
}

// ── 4. Goal Normalization and Numeric Binding ─────────────────────────────────

function normalizedPositiveGoal(goal: unknown): string | null {
  if (typeof goal !== 'string' || goal.length > LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH) return null;
  const normalized = goal.normalize('NFKC').toLocaleLowerCase('en-US')
    .replace(/_/gu, ' ')
    // Preserve a numeric sign; only hyphens joining words are display-space.
    .replace(/([\p{L}])-([\p{L}])/gu, '$1 $2')
    .trim();
  // A question, condition, or negative instruction cannot establish mutation
  // authority. This is intentionally more conservative than the old recipe
  // proof because these primitives accept numeric geometry and node values.
  if (!normalized || /[?]/u.test(normalized) || goalHasInterrogativeModal(normalized) || goalHasMetaInstruction(normalized)
    || goalHasDisallowedNegativeConstruction(normalized)) return null;
  return normalized;
}

/**
 * Text-layer content is data, not an instruction. Bind exactly one quoted
 * payload first, replace it with an inert marker, then apply the ordinary
 * mutation-intent gate to every surrounding word. Extra quotes fail closed so
 * alternatives such as “Sale” or “Draft” cannot be smuggled through.
 */
function normalizedPositiveTextGoal(goal: unknown, content: string): string | null {
  if (typeof goal !== 'string' || goal.length > LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH) return null;
  // Agent V1 uses quote delimiters to bind the payload inside a closed command.
  // Supporting delimiter characters in content would make that binding ambiguous
  // (and can let a candidate span later options or a second command), so leave
  // those strings to the manual editor rather than attempting to escape them.
  if (/[“”"]/u.test(content)) return null;
  const candidates = [`“${content}”`, `"${content}"`];
  const matches = candidates.flatMap((candidate) => {
    const index = goal.indexOf(candidate);
    return index < 0 ? [] : [{ candidate, index }];
  });
  if (matches.length !== 1) return null;
  const match = matches[0];
  const next = goal.slice(match.index + match.candidate.length, match.index + match.candidate.length + 1);
  // The marker below deliberately gains surrounding spaces for parsing; prove
  // the source itself had a real delimiter so `“Fresh”in white` cannot borrow
  // that normalization as an implied modifier boundary.
  if (next && !/[\s,.;:!?\u2026\u2013\u2014]/u.test(next)) return null;
  const reduced = `${goal.slice(0, match.index)} agentquotedpayload ${goal.slice(match.index + match.candidate.length)}`;
  // A second quoted phrase is a second provider-selectable alternative or
  // contextual instruction. It is never needed for this closed V1 action.
  if (/[“”"]/u.test(reduced)) return null;
  return normalizedPositiveGoal(reduced);
}

function goalHasConflictingNonnumericValues(normalizedGoal: string): boolean {
  const closedDomains: readonly (readonly string[])[] = [
    ['visible', 'hidden', 'invisible', 'on', 'off'],
    AGENT_LAYER_BLEND_MODE_IDS.map((value) => value.replace(/-/gu, ' ')),
    ['left', 'center', 'centered', 'right'],
    ['bold', 'regular'],
    ['italic', 'roman'],
  ];
  if (closedDomains.some((domain) => new Set(
    domain.filter((value) => hasWholeToken(normalizedGoal, value)).map((value) => value === 'centered' ? 'center' : value),
  ).size > 1)) return true;
  const colors = new Set(Array.from(normalizedGoal.matchAll(/#[0-9a-f]{6}\b/gu), (match) => match[0]));
  if (colors.size > 1) return true;
  return false;
}

function hasWholeToken(value: string, token: string): boolean {
  return new RegExp(`\\b${phrasePattern(token)}\\b`, 'u').test(value);
}

/**
 * CR3d / ADR 0069 — `numericLiteralPattern`'s shape with the VALUE left open.
 *
 * It is used in exactly one situation: a clause whose structure this file
 * still insists on (the field is named, the unit is right, the clause ends
 * where it must) but whose magnitude is proved by a consumed release instead of
 * by the goal's literal. Everything but the digits stays as strict as it was —
 * a goal that never names the field, or names it without a value, still fails.
 */
const RELEASED_MAGNITUDE_NUMERIC_PATTERN = '(?<![\\p{L}\\p{N}+\\-−])[-−]?\\d+(?:\\.\\d+)?';

/**
 * CR3d / ADR 0069 — whether a consumed release proves the magnitudes of THIS
 * exact call.
 *
 * Two independent fences, both required. The seat must be the run's recorded
 * keyless planner, and the token must be one this policy's trust module minted,
 * consumed, and sealed to exactly these arguments under `unplanned-keyless`.
 * A provider seat fails the first; a plan-bound release, a copied literal, a
 * revoked token, and a one-per-mille neighbour each fail the second.
 */
function operatorReleasedProposalProvesMagnitudeV1(
  options: AgentExecutionPolicyOptions,
  family: 'manage-effect' | 'add-adjustment' | 'set-layer-properties',
  call: AutomationToolCall,
): boolean {
  if (options.runSource !== AGENT_OPERATOR_RELEASE_KEYLESS_SOURCE) return false;
  return agentProposalStrengthReleaseAdmitsCallV1(
    options.operatorReleasedProposal,
    family,
    call.arguments,
  );
}

function numericLiteralPattern(value: number, deferEndBoundary = false): string | null {
  if (!Number.isFinite(value)) return null;
  const absolute = Math.abs(value).toString().replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  // Goals are normalized with NFKC, but Unicode minus survives that pass. Do
  // not let the sign be optional: -0.2 and 0.2 are different instructions.
  const sign = value < 0 ? '[-−]' : '';
  // Delimit against letters/digits and signs, not a trailing sentence period.
  // A requested positive value must not start matching after the minus in
  // "-0.2" (or after an explicit plus); goals use the plain literal for
  // positive numbers and ASCII/Unicode minus only for negative ones.
  return `(?<![\\p{L}\\p{N}+\\-−])${sign}${absolute}${deferEndBoundary ? '' : '(?![\\p{L}\\p{N}])'}`;
}

/**
 * Requires a value to be syntactically attached to its own local key. A
 * separate occurrence of the same number, even in the same sentence, cannot
 * authorize a parameter. This intentionally recognizes only short, ordinary
 * key/value forms rather than trying to infer intent from prose.
 */
function numericBindingMatches(goal: string, label: string, value: number, unit = '', siblingLabels: readonly string[] = [label]): boolean {
  const numeric = numericLiteralPattern(value, unit.length > 0);
  if (!numeric) return false;
  const key = phrasePattern(label);
  const sibling = siblingLabels.map((siblingLabel) => phrasePattern(siblingLabel)).join('|');
  // Once a value is read, its suffix must be a field-approved unit or an
  // actual structural boundary. Optional units may not backtrack and leave an
  // arbitrary word (for example “60 pixels” for opacity) unconsumed.
  const suffix = unit
    ? `(?:\\s*${unit}(?![\\p{L}\\p{N}])|(?=\\s*(?:$|[,;.!?\\n]|(?:(?:[+/]\\s*|(?:and|at|with)\\s+)?(?:the\\s+)?\\b(?:${sibling})\\b))))`
    : `(?=\\s*(?:$|[,;.!?\\n]|(?:(?:[+/]\\s*|(?:and|at|with)\\s+)?(?:the\\s+)?\\b(?:${sibling})\\b)))`;
  const separator = '\\s*(?:(?:is|=|:|to|at|of)\\s*)?';
  const before = `\\b${key}\\b${separator}${numeric}${suffix}`;
  const after = `${numeric}${suffix}\\s*(?:(?:for|of|at)\\s*)?\\b${key}\\b`;
  return new RegExp(`(?:${before}|${after})`, 'u').test(goal);
}

function numericCandidates(clause: string): readonly number[] {
  return Array.from(clause.matchAll(/(?<![\p{L}\p{N}])[+\-−]?\d+(?:\.\d+)?/gu), (match) => {
    const parsed = Number(match[0].replace('−', '-'));
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }).filter((value) => Number.isFinite(value));
}

function numericClauses(goal: string): readonly string[] {
  // A period following whitespace/end terminates a sentence; a period inside
  // 0.35 belongs to the numeric literal and must stay in the same clause.
  return goal.split(/[,;!?\u2026\u2013\u2014]+|\.(?=\s|$)/u);
}

function locallyBindsNumericValue(
  goal: string,
  label: string,
  value: number,
  unit = '',
  siblingLabels: readonly string[] = [label],
  siblingUnits: Readonly<Record<string, string>> = {},
): boolean {
  // Comparative/reference wording makes a nearby value ambiguous: it can
  // describe a prior, example, or rejected setting rather than the requested
  // one. The caller can ask again with one direct key/value instruction.
  if (/\b(?:reference|example|previous|instead)\b/u.test(goal)) return false;
  let ownBindingCount = 0;
  for (const clause of numericClauses(goal)) {
    const mentionsKnownField = siblingLabels.some((sibling) => hasWholeToken(clause, sibling));
    if (!mentionsKnownField) continue;
    for (const candidate of numericCandidates(clause)) {
      const boundToKnownField = siblingLabels.some((sibling) => numericBindingMatches(
        clause, sibling, candidate, siblingUnits[sibling] ?? unit, siblingLabels,
      ));
      if (!boundToKnownField) return false;
      if (numericBindingMatches(clause, label, candidate, unit, siblingLabels)) {
        if (!Object.is(candidate, value)) return false;
        ownBindingCount += 1;
      }
    }
  }
  return ownBindingCount === 1;
}

function locallyBindsPositionAxis(goal: string, axis: 'x' | 'y', value: number): boolean {
  return locallyBindsNumericValue(goal, axis, value, '(?:px|pixels?)', ['x', 'y']);
}

function locallyBindsRotation(goal: string, value: number): boolean {
  const numeric = numericLiteralPattern(value);
  if (!numeric) return false;
  // The active-layer target is checked separately. Keep the value in this
  // short rotate phrase so a dimension or unrelated number cannot be reused.
  const unit = '(?:\\s*(?:degrees?|deg|°)(?![\\p{L}\\p{N}])|(?=\\s*(?:$|[,;.!?\\n+/]|\\b(?:rotation|rotate)\\b)))';
  const pattern = `\\b(?:rotate|set)\\b(?:\\s+(?:the|active|selected|current|layer|rotation)){0,6}\\s*(?:to|at|:|=)\\s*${numeric}${unit}`;
  const anyRotation = '\\b(?:rotate|set)\\b(?:\\s+(?:the|active|selected|current|layer|rotation)){0,6}\\s*(?:to|at|:|=)\\s*[+\\-−]?\\d+(?:\\.\\d+)?(?:\\s*(?:degrees?|deg|°)(?![\\p{L}\\p{N}])|(?=\\s*(?:$|[,;.!?\\n+/]|\\b(?:rotation|rotate)\\b)))';
  return new RegExp(pattern, 'u').test(goal)
    && Array.from(goal.matchAll(new RegExp(anyRotation, 'gu'))).length === 1;
}

function locallyBindsCanvasDimensions(goal: string, width: number, height: number): boolean {
  const widthLiteral = numericLiteralPattern(width);
  const heightLiteral = numericLiteralPattern(height);
  if (!widthLiteral || !heightLiteral) return false;
  const pairSuffix = '(?:\\s*(?:px|pixels?)(?![\\p{L}\\p{N}])|(?=\\s*(?:$|[,;.!?\\n]|\\b(?:anchored|anchor)\\b)))';
  const pair = `${widthLiteral}\\s*(?:x|by|×)\\s*${heightLiteral}${pairSuffix}`;
  return numericClauses(goal).some((clause) => (
    new RegExp(pair, 'u').test(clause)
      ? numericCandidates(clause).length === 2
        && Object.is(numericCandidates(clause)[0], width)
        && Object.is(numericCandidates(clause)[1], height)
        && numericClauses(goal).every((other) => other === clause
          || !/\b(?:width|height)\b/u.test(other)
          || numericCandidates(other).length === 0)
      : locallyBindsNumericValue(clause, 'width', width, '(?:px|pixels?)', ['width', 'height'])
        && locallyBindsNumericValue(clause, 'height', height, '(?:px|pixels?)', ['width', 'height'])
  ));
}

// ── 5. Action Authorization Predicates ────────────────────────────────────────

function goalExplicitlyAllowsAdjustment(
  goal: unknown,
  adjustment: AgentAddAdjustmentV1,
  activeLayerHandle: string | null | undefined,
  status: AutomationEditorStatus,
  /**
   * CR3d / ADR 0069. `true` replaces the literal-value proof for numeric
   * parameters and opacity, and nothing else. Every parameter must still be
   * NAMED in the goal (`hasWholeToken` below), so a release can never admit a
   * registry setting the operator's request never mentioned — it can only
   * change the magnitude of one the request already asked for.
   */
  releasedMagnitude = false,
): boolean {
  const normalized = normalizedPositiveGoal(goal);
  // V1 carries no immutable selection scope. A live selection would clip the
  // non-destructive node now, then silently change its reach when cleared.
  if (status.selection?.active) return false;
  if (!normalized || !hasDirectCommandClause(normalized, ['add', 'apply', 'use'])
    || goalHasConflictingNonnumericValues(normalized) || !hasWholeToken(normalized, adjustment.op.replace(/-/gu, ' '))) return false;
  if (!/\b(?:add|apply|use)\b/u.test(normalized) || !/\b(?:adjustment|effect|filter)\b/u.test(normalized)) return false;
  if (adjustment.target === 'layer') {
    if (!activeLayerHandle || adjustment.layer !== activeLayerHandle
      || !status.activeLayer || status.activeLayer.locked
      || (status.activeLayer.type !== 'raster' && status.activeLayer.type !== 'group')
      || !/\b(?:active|selected|current)\s+(?:layer|group)\b/u.test(normalized)) return false;
    if (!/\b(?:active|selected|current)\s+(?:layer|group)\b(?:\s+with\b.*|\s*:\s*.*|\s*,\s*)?\s*[.!]?\s*$/u.test(normalized)) return false;
  } else if (!/\b(?:document|whole|entire|overall)\s+(?:document|image|photo|canvas)\b/u.test(normalized)) {
    return false;
  }
  for (const [name, value] of Object.entries(adjustment.params)) {
    const label = name.replace(/([a-z])([A-Z])/gu, '$1 $2').toLocaleLowerCase('en-US');
    if (!hasWholeToken(normalized, label)) return false;
    const siblingLabels = Object.keys(adjustment.params).map((key) => key.replace(/([a-z])([A-Z])/gu, '$1 $2').toLocaleLowerCase('en-US'));
    const siblingUnits = Object.fromEntries(siblingLabels.map((sibling) => [sibling, sibling === 'exposure' ? '(?:stops?)' : '']));
    const unit = label === 'exposure' ? '(?:stops?)' : '';
    if (typeof value === 'number' && !releasedMagnitude
      && !locallyBindsNumericValue(normalized, label, value, unit, siblingLabels, siblingUnits)) return false;
    // A boolean or enum parameter is never magnitude, so a release proves
    // nothing about it and these two lines are deliberately unguarded. A
    // proposal carrying one is not magnitude-pure and cannot mint a token at
    // all; this is the second, independent statement of that.
    if (typeof value === 'boolean' && !hasWholeToken(normalized, String(value))) return false;
    if (typeof value === 'string' && !hasWholeToken(normalized, value.replace(/-/gu, ' '))) return false;
  }
  if (adjustment.opacityBps === undefined) return true;
  return releasedMagnitude
    // Naming is still the operator's, only the magnitude is released.
    ? hasWholeToken(normalized, 'opacity')
    : locallyBindsNumericValue(normalized, 'opacity', adjustment.opacityBps / 100, '(?:%|percent)');
}

function goalExplicitlyAllowsTransform(
  goal: unknown,
  transform: AgentLayerTransformV1,
  activeLayerHandle: string | null | undefined,
  status: AutomationEditorStatus,
): boolean {
  const normalized = normalizedPositiveGoal(goal);
  if (!normalized || !hasDirectCommandClause(normalized, ['move', 'position', 'set', 'rotate', 'center', 'align', 'fit', 'fill'])
    || !activeLayerHandle || transform.layer !== activeLayerHandle || !status.activeLayer
    || status.activeLayer.type !== 'raster' || status.activeLayer.locked
    || !/\b(?:active|selected|current)\s+layer\b/u.test(normalized)) return false;
  const target = 'target' in transform ? transform.target : null;
  if (target === 'selection' && !status.selection) return false;
  if (transform.operation === 'set-position') {
    return /\b(?:move|position|set)\b/u.test(normalized)
      && /\b(?:position|x)\b/u.test(normalized)
      && /\b(?:position|y)\b/u.test(normalized)
      && locallyBindsPositionAxis(normalized, 'x', transform.x)
      && locallyBindsPositionAxis(normalized, 'y', transform.y);
  }
  if (transform.operation === 'rotate') {
    return /\brotate\b/u.test(normalized)
      && locallyBindsRotation(normalized, transform.milliDegrees / 1000);
  }
  const targetWord = target === 'selection' ? 'selection' : 'canvas';
  if (!hasWholeToken(normalized, targetWord)) return false;
  if (transform.operation === 'center') return /\bcenter\b/u.test(normalized);
  if (transform.operation === 'align') return /\balign\b/u.test(normalized) && hasWholeToken(normalized, transform.edge.replace(/-/gu, ' '));
  if (transform.operation === 'fit') return new RegExp(`^\\s*(?:please\\s+)?fit\\s+(?:the\\s+)?(?:active|selected|current)\\s+layer\\s+(?:to|in)\\s+(?:the\\s+)?${targetWord}\\s*[.!]?\\s*$`, 'u').test(normalized);
  if (transform.operation === 'fill') return new RegExp(`^\\s*(?:please\\s+)?fill\\s+(?:the\\s+)?${targetWord}\\s+with\\s+(?:the\\s+)?(?:active|selected|current)\\s+layer\\s*[.!]?\\s*$`, 'u').test(normalized);
  return false;
}

function goalExplicitlyAllowsRevertLastAgentChange(goal: unknown): boolean {
  const normalized = normalizedPositiveGoal(goal);
  return normalized !== null
    && hasDirectCommandClause(normalized, ['undo', 'revert'])
    && /\b(?:undo|revert)\b/u.test(normalized)
    && /\blast\s+agent\s+(?:change|edit|action)\b/u.test(normalized);
}

function hasCompatibleActiveRaster(status: AutomationEditorStatus, activeLayerHandle: string | null | undefined): boolean {
  return Boolean(activeLayerHandle && status.activeLayer && status.activeLayer.type === 'raster' && !status.activeLayer.locked);
}

function goalExplicitlyAllowsResize(goal: unknown, action: AgentResizeCanvasV1, selectionObserved: boolean): boolean {
  const normalized = normalizedPositiveGoal(goal);
  const dimensions = normalized && locallyBindsCanvasDimensions(normalized, action.width, action.height);
  const anchor = phrasePattern(action.anchor.replace(/-/gu, ' '));
  const resizeAnchor = normalized && new RegExp(
    `\\b(?:resize|size)\\b[^.!?\\u2026\\u2013\\u2014]{0,96}\\b(?:anchored|anchor)\\b\\s*(?:(?:at|to|is)\\s*)?\\b${anchor}\\b`,
    'u',
  ).test(normalized);
  if (!normalized || !hasDirectCommandClause(normalized, ['resize', 'size']) || !/\b(?:resize|size)\b/u.test(normalized)
    || !/\b(?:canvas|document)\b/u.test(normalized)
    || !dimensions
    || !resizeAnchor) return false;
  // The canvas command clears a dimension-mismatched selection. That effect
  // needs its own explicit human wording instead of being smuggled by resize.
  return !selectionObserved || /\bclear\s+(?:the\s+)?selection\b/u.test(normalized);
}

function goalExplicitlyAllowsDocumentGeometry(goal: unknown, operation: string): boolean {
  // `document` is normally a meta-instruction verb at this trust boundary.
  // Here it is safe only as the immediate noun target of the closed geometry
  // imperative, so rewrite that narrow phrase before applying the shared guard.
  const geometryGoal = typeof goal === 'string'
    ? goal.replace(/\b((?:flip|mirror|rotate)\s+(?:the\s+)?(?:(?:whole|entire)\s+)?)document\b/giu, '$1canvas')
    : goal;
  const normalized = normalizedPositiveGoal(geometryGoal);
  if (!normalized || !hasDirectCommandClause(normalized, ['flip', 'mirror', 'rotate'])) return false;
  const target = '(?:the\\s+)?(?:(?:whole|entire)\\s+)?(?:document|canvas)';
  if (operation.startsWith('flip-')) {
    const direction = operation.endsWith('horizontal')
      ? '(?:horizontally|horizontal(?:\\s+direction)?)'
      : '(?:vertically|vertical(?:\\s+direction)?)';
    return new RegExp(
      `^(?:please\\s+)?(?:flip|mirror)\\s+${target}\\s+(?:in\\s+(?:the\\s+)?)?${direction}\\s*[.!]?$`,
      'u',
    ).test(normalized);
  }
  const direction = operation === 'rotate-90-cw' ? 'clockwise' : 'counterclockwise';
  return new RegExp(
    `^(?:please\\s+)?rotate\\s+${target}\\s+(?:by\\s+)?90(?:\\s*(?:degrees?|°))?\\s+${direction}\\s*[.!]?$`,
    'u',
  ).test(normalized);
}

function goalExplicitlyAllowsPortableLook(goal: unknown, action: AgentApplyPortableLookV1, activeLayerHandle: string | null | undefined, status: AutomationEditorStatus): boolean {
  const normalized = normalizedPositiveGoal(goal);
  const label = action.presetId.replace(/-/gu, ' ');
  const preset = phrasePattern(label);
  const target = '(?:the\\s+)?(?:active|selected|current)\\s+layer';
  const directLook = normalized && new RegExp(
    `^\\s*(?:please\\s+)?(?:apply|use|add)\\b\\s+(?:(?:an?|the)\\s+)?(?:${preset})\\s*(?:look|effect|style)?\\s+(?:to|on|for)\\s+${target}\\s*[.!]?\\s*$`,
    'u',
  ).test(normalized);
  return Boolean(directLook) && hasDirectCommandClause(normalized ?? '', ['apply', 'use', 'add'])
    && !status.selection?.active && hasCompatibleActiveRaster(status, activeLayerHandle) && action.layer === activeLayerHandle;
}

const CLOSED_TEXT_NAMED_COLORS = Object.freeze({
  black: '#000000', blue: '#0000ff', cyan: '#00ffff', gray: '#808080', green: '#008000', grey: '#808080', magenta: '#ff00ff', red: '#ff0000', white: '#ffffff', yellow: '#ffff00',
});

const CLOSED_TEXT_FONT_ALIASES: Readonly<Record<AgentTextFontFamilyV1, string>> = Object.freeze({
  'Inter, system-ui, sans-serif': 'inter',
  'Georgia, "Times New Roman", serif': 'georgia',
  '"JetBrains Mono", ui-monospace, monospace': 'jetbrains mono',
  'Impact, "Arial Black", sans-serif': 'impact',
});

function textGoalRequestsFontFamily(normalized: string): boolean {
  const aliases = Object.values(CLOSED_TEXT_FONT_ALIASES).map(phrasePattern).join('|');
  return new RegExp(`\\b(?:font(?:\\s+family)?|typeface)\\b[^,;.!?\\u2026\\u2013\\u2014]{0,32}\\b(?:${aliases})\\b|\\b(?:${aliases})\\s+font\\b`, 'u').test(normalized)
    || /\b(?:font|typeface)\s+(?:to|:|=)\s*[a-z]|\b(?:with|using)\s+(?:the\s+)?[a-z]+(?:\s+[a-z]+)?\s+font\b/u.test(normalized);
}

function goalExplicitlyAllowsTextFontFamily(normalized: string, family: AgentTextFontFamilyV1, textClause: (field: string) => boolean): boolean {
  const alias = CLOSED_TEXT_FONT_ALIASES[family];
  const allAliases = Object.values(CLOSED_TEXT_FONT_ALIASES).filter((candidate) => hasWholeToken(normalized, candidate));
  return allAliases.length === 1 && allAliases[0] === alias
    && textClause(`\\b(?:font(?:\\s+family)?|typeface)\\b[^,;.!?\\u2026\\u2013\\u2014]{0,24}\\b${phrasePattern(alias)}\\b|\\b${phrasePattern(alias)}\\s+font\\b`);
}

function textGoalRequestsNumericTypography(normalized: string, label: string): boolean {
  return new RegExp(`\\b${phrasePattern(label)}\\b`, 'u').test(normalized);
}

function goalExplicitlyAllowsTextColor(normalized: string, color: string, textClause: (field: string) => boolean): boolean {
  const names = Object.entries(CLOSED_TEXT_NAMED_COLORS).filter(([name]) => hasWholeToken(normalized, name));
  const hexes = Array.from(normalized.matchAll(/#[0-9a-f]{6}\b/gu), (match) => match[0]);
  if (names.length + hexes.length !== 1) return false;
  if (names.length === 1) {
    const [name, canonical] = names[0];
    return canonical === color && textClause(`\\b(?:in|with|using)\\s+(?:color\\s+)?${phrasePattern(name)}\\b`);
  }
  return hexes[0] === color && textClause(`\\b(?:with\\s+(?:color\\s+)?|using\\s+)${phrasePattern(color)}`);
}

function textGoalRequestsColor(normalized: string): boolean {
  const named = Object.keys(CLOSED_TEXT_NAMED_COLORS).map(phrasePattern).join('|');
  return /\bin\s+(?:color\s+)?(?:#[0-9a-f]{6}|[a-z]+)\b/u.test(normalized)
    || new RegExp(`\\b(?:with|using)\\s+(?:color\\s+)?(?:#[0-9a-f]{6}|${named})\\b`, 'u').test(normalized);
}

function textGoalRequestsUnsupportedPlacement(normalized: string): boolean {
  return /\b(?:top|bottom)[ -]?(?:left|right)\b|\bcorner\b|\bcustom\s+(?:position|placement)\b|\b(?:x|y)\s*[:=]?\s*[+\-−]?\d+/u.test(normalized);
}

function hasClosedTextCommandSuffix(normalized: string): boolean {
  const named = Object.keys(CLOSED_TEXT_NAMED_COLORS).map(phrasePattern).join('|');
  const fonts = Object.values(CLOSED_TEXT_FONT_ALIASES).map(phrasePattern).join('|');
  const color = `(?:in|with|using)\\s+(?:color\\s+)?(?:#[0-9a-f]{6}|${named})`;
  const font = '(?:(?:at|with|using)\\s+)?font\\s+size\\s*[:=]?\\s*[+\\-−]?\\d+(?:\\s*(?:px|pixels?|points?|pt))?';
  const fontFamily = `(?:with|using)\\s+(?:the\\s+)?(?:${fonts})\\s+font|(?:with|using)\\s+font(?:\\s+family)?\\s*(?::|=|to)?\\s*(?:${fonts})`;
  const fontWeight = '(?:(?:with|using)\\s+)?font\\s+weight\\s*[:=]?\\s*\\d+';
  const fontStretch = '(?:(?:with|using)\\s+)?font\\s+stretch\\s*[:=]?\\s*\\d+\\s*(?:%|percent)';
  const letterSpacing = '(?:(?:with|using)\\s+)?letter\\s+spacing\\s*[:=]?\\s*[+\\-−]?\\d+(?:\\.\\d+)?\\s*(?:px|pixels?)';
  const lineHeight = '(?:(?:with|using)\\s+)?line\\s+height\\s*[:=]?\\s*[+\\-−]?\\d+(?:\\.\\d+)?';
  const align = '(?:with|using)\\s+(?:left|right|center|centered)(?:\\s+alignment)?';
  const weight = '(?:with|using)\\s+(?:bold|regular)(?:\\s+text)?';
  const slant = '(?:with|using)\\s+(?:italic|roman)(?:\\s+text)?';
  const placement = '(?:at|with|using)\\s+(?:the\\s+)?(?:default|automatic|deterministic)\\s+(?:position|placement)';
  const modifier = `(?:${color}|${font}|${fontFamily}|${fontWeight}|${fontStretch}|${letterSpacing}|${lineHeight}|${align}|${weight}|${slant}|${placement})`;
  const prefix = '^(?:inspect\\s+(?:the\\s+)?(?:image|photo|document)\\s*,?\\s+then\\s+)?(?:please\\s+)?(?:add|create)\\s+(?:(?:an?|the)\\s+)?text\\s+layer\\s+agentquotedpayload';
  return new RegExp(`${prefix}(?:\\s*(?:,?\\s*(?:and\\s+)?)?${modifier})*\\s*[.!?]?\\s*$`, 'u').test(normalized);
}

function goalExplicitlyAllowsText(goal: unknown, action: AgentAddTextLayerV1, activeLayerHandle: string | null | undefined, status: AutomationEditorStatus): boolean {
  const normalized = normalizedPositiveTextGoal(goal, action.content);
  const textClause = (field: string): boolean => new RegExp(
    `\\b(?:add|create)\\b[^.!?\\u2026\\u2013\\u2014]{0,96}\\btext\\s+layer\\b[^.!?\\u2026\\u2013\\u2014]{0,192}${field}`,
    'u',
  ).test(normalized ?? '');
  if (!normalized || !hasDirectCommandClause(normalized, ['add', 'create'])
    || goalHasConflictingNonnumericValues(normalized) || !hasCompatibleActiveRaster(status, activeLayerHandle)
    || !/\b(?:add|create)\b/u.test(normalized) || !/\btext\s+layer\b/u.test(normalized)
    || !textClause('\\bagentquotedpayload\\b')) return false;
  if (!hasClosedTextCommandSuffix(normalized)) return false;
  if (/\b(?:instead\s+of|rather\s+than|reference|example|previous|prior|comparison)\b/u.test(normalized)) return false;
  if (textGoalRequestsUnsupportedPlacement(normalized)) return false;
  if (/\bfont\s+size\b/u.test(normalized) !== (action.fontSize !== undefined)) return false;
  if (textGoalRequestsFontFamily(normalized) !== (action.fontFamily !== undefined)) return false;
  if (textGoalRequestsNumericTypography(normalized, 'font weight') !== (action.fontWeight !== undefined)) return false;
  if (textGoalRequestsNumericTypography(normalized, 'font stretch') !== (action.fontStretch !== undefined)) return false;
  if (textGoalRequestsNumericTypography(normalized, 'letter spacing') !== (action.letterSpacing !== undefined)) return false;
  if (textGoalRequestsNumericTypography(normalized, 'line height') !== (action.lineHeight !== undefined)) return false;
  if (/\b(?:left|right|center|centered)\s+alignment\b/u.test(normalized) !== (action.align !== undefined)) return false;
  if (/\b(?:bold|regular)\b/u.test(normalized) !== (action.bold !== undefined)) return false;
  if (/\b(?:italic|roman)\b/u.test(normalized) !== (action.italic !== undefined)) return false;
  if (textGoalRequestsColor(normalized) !== (action.color !== undefined)) return false;
  if (action.align !== undefined && !textClause(action.align === 'center'
    ? '\\b(?:(?:with|using)\\s+)?(?:center|centered)(?:\\s+alignment)?\\b'
    : `\\b(?:with|using)\\s+${phrasePattern(action.align)}(?:\\s+alignment)?\\b`)) return false;
  if (action.bold !== undefined && !textClause(`\\b(?:with|using)\\s+${action.bold ? 'bold' : 'regular'}\\b`)) return false;
  if (action.italic !== undefined && !textClause(`\\b(?:with|using)\\s+${action.italic ? 'italic' : 'roman'}\\b`)) return false;
  if (action.color !== undefined && !goalExplicitlyAllowsTextColor(normalized, action.color, textClause)) return false;
  if (action.fontFamily !== undefined && !goalExplicitlyAllowsTextFontFamily(normalized, action.fontFamily, textClause)) return false;
  const numericFields: readonly [string, number | undefined, string][] = [
    ['font size', action.fontSize, '(?:px|points?|pt)'],
    ['font weight', action.fontWeight, ''],
    ['font stretch', action.fontStretch, '(?:%|percent)'],
    ['letter spacing', action.letterSpacing, '(?:px|pixels?)'],
    ['line height', action.lineHeight, ''],
  ];
  const suppliedLabels = [...numericFields.filter(([, value]) => value !== undefined).map(([label]) => label), 'default position', 'default placement'];
  const siblingUnits = Object.fromEntries(numericFields.map(([label,, fieldUnit]) => [label, fieldUnit]));
  for (const [label, value, unit] of numericFields) {
    if (value === undefined) continue;
    const literal = numericLiteralPattern(value, true);
    if (literal === null || !locallyBindsNumericValue(normalized, label, value, unit, suppliedLabels, siblingUnits)) return false;
  }
  return true;
}

function activeLayerTargetIsExplicit(normalized: string): boolean {
  return /\b(?:the\s+)?(?:active|selected|current)\s+(?:layer|group)\b/u.test(normalized);
}

function goalExplicitlyAllowsRasterFlip(
  goal: unknown,
  transform: AgentRasterTransformV1,
  activeLayerHandle: string | null | undefined,
  status: AutomationEditorStatus,
): boolean {
  const normalized = normalizedPositiveGoal(goal);
  if (!normalized || status.selection?.active || !activeLayerHandle || transform.layer !== activeLayerHandle
    || !status.activeLayer || status.activeLayer.type !== 'raster' || status.activeLayer.locked
    || !/\b(?:the\s+)?(?:active|selected|current)(?:\s+raster)?\s+layer\b/u.test(normalized)) return false;
  const direction = transform.operation === 'flip-horizontal' ? 'horizontal' : 'vertical';
  const opposite = direction === 'horizontal' ? 'vertical' : 'horizontal';
  if (hasWholeToken(normalized, opposite) || /\b(?:rotate|rotation|crop|scale|resize|position|coordinate|region|mask)\b/u.test(normalized)) return false;
  return hasDirectCommandClause(normalized, ['flip', 'mirror'])
    && new RegExp(`^\\s*(?:please\\s+)?(?:(?:flip|mirror)\\s+${direction}(?:ly)?\\s+(?:the\\s+)?(?:active|selected|current)(?:\\s+raster)?\\s+layer|(?:flip|mirror)\\s+(?:the\\s+)?(?:active|selected|current)(?:\\s+raster)?\\s+layer\\s+${direction}(?:ly)?)\\s*[.!]?\\s*$`, 'u').test(normalized);
}

function effectParameterIsExplicit(
  normalized: string,
  name: string,
  label: string,
  value: AgentEffectParamV1,
  siblingLabels: readonly string[],
  /** CR3d / ADR 0069 — numeric magnitudes only; naming still comes from the goal. */
  releasedMagnitude = false,
): boolean {
  const field = label.replace(/([a-z])([A-Z])/gu, '$1 $2').toLocaleLowerCase('en-US');
  const aliases = [field, name.replace(/([a-z])([A-Z])/gu, '$1 $2').toLocaleLowerCase('en-US')];
  // A Gaussian blur conventionally has one radius. It is admissible only
  // when both axes carry that exact same locally stated value.
  if ((name === 'stdDevX' || name === 'stdDevY') && hasWholeToken(normalized, 'radius') && typeof value === 'number') {
    const numeric = releasedMagnitude ? RELEASED_MAGNITUDE_NUMERIC_PATTERN : numericLiteralPattern(value);
    return numeric !== null && new RegExp(`\\bradius\\b[^,;.!?\\u2026\\u2013\\u2014]{0,20}?${numeric}\\s*(?:px|pixels?)\\b`, 'u').test(normalized);
  }
  if (!aliases.some((candidate) => hasWholeToken(normalized, candidate))) return false;
  if (typeof value === 'number') {
    // Under a release the alias check above is the whole structural
    // requirement: the goal named this parameter, and the operator's hand
    // authored its magnitude on the displayed frame.
    return releasedMagnitude
      || aliases.some((candidate) => locallyBindsNumericValue(normalized, candidate, value, '', siblingLabels));
  }
  if (typeof value === 'boolean') {
    const state = value ? '(?:on|enabled|true)' : '(?:off|disabled|false)';
    return aliases.some((candidate) => new RegExp(`\\b${phrasePattern(candidate)}\\b\\s*(?:(?:to|:|=)\\s*)?\\b${state}\\b`, 'u').test(normalized));
  }
  if (Array.isArray(value) || typeof value === 'object') {
    const encoded = JSON.stringify(value).toLocaleLowerCase('en-US');
    return encoded.length > 2 && aliases.some((candidate) => hasWholeToken(normalized, candidate) && normalized.includes(encoded));
  }
  return aliases.some((candidate) => new RegExp(`\\b${phrasePattern(candidate)}\\b\\s*(?:(?:to|:|=)\\s*)?\\b${phrasePattern(value.replace(/-/gu, ' '))}\\b`, 'u').test(normalized));
}

function goalExplicitlyAllowsEffect(
  goal: unknown,
  effect: AgentManageEffectV1,
  activeLayerHandle: string | null | undefined,
  status: AutomationEditorStatus,
  observedEffectStates: readonly AgentObservedEffectStateV1[] | undefined,
  /**
   * CR3d / ADR 0069. Reaches only the numeric magnitude terms of `add` and
   * `update`. `remove` and `toggle` are not magnitude-pure, cannot mint a
   * token, and their branches below never read this flag — a toggle still has
   * to prove its observed state and its exact on/off word.
   */
  releasedMagnitude = false,
): boolean {
  const normalized = normalizedPositiveGoal(goal);
  if (!normalized || (effect.action !== 'toggle' && goalHasConflictingNonnumericValues(normalized)) || status.selection?.active) return false;
  if (effect.action === 'toggle' && /\b(?:on|off)\s+(?:and|or|versus|\/)+\s*(?:on|off)\b/u.test(normalized)) return false;
  const definition = getOpDefinition(effect.op);
  const label = definition.label.toLocaleLowerCase('en-US');
  const opName = effect.op.replace(/-/gu, ' ');
  if (!hasWholeToken(normalized, label) && !hasWholeToken(normalized, opName)) return false;
  if (effect.target === 'layer') {
    if (!activeLayerHandle || effect.layer !== activeLayerHandle || !status.activeLayer || status.activeLayer.locked || !activeLayerTargetIsExplicit(normalized)) return false;
    if (!/\b(?:active|selected|current)\s+layer\b(?:\s+with\b.*)?\s*[.!]?\s*$/u.test(normalized)) return false;
  } else if (!/\b(?:whole|entire|overall)\s+(?:document|image|photo|canvas)\b|\b(?:document|image|photo|canvas)\s+as\s+a\s+whole\b/u.test(normalized)) return false;
  if (effect.action === 'add') {
    if (!hasDirectCommandClause(normalized, ['add', 'apply', 'use']) || !/\b(?:add|apply|use)\b/u.test(normalized) || !/\b(?:effect|filter|adjustment|blur)\b/u.test(normalized)) return false;
    const params = effect.params ?? {};
    // Defaults are local implementation details. An add may carry no params
    // only for a truly parameterless op; otherwise every registry setting
    // must be named and bound by the user. Vignette placement is the one
    // all-or-none group (`agentEffectAddStatedParamsV1`): absent, the add is
    // the centred vignette the goal grammar has always described.
    const stated = agentEffectAddStatedParamsV1(effect.op, params);
    if (Object.keys(params).length !== stated.length) return false;
    if (effect.op === 'gaussian-blur') {
      const radius = params.stdDevX;
      const numeric = releasedMagnitude
        ? RELEASED_MAGNITUDE_NUMERIC_PATTERN
        : typeof radius === 'number' ? numericLiteralPattern(radius) : null;
      if (params.stdDevY !== radius || numeric === null
        || !new RegExp(`\\bradius\\b[^,;.!?\\u2026\\u2013\\u2014]{0,20}?${numeric}\\s*(?:px|pixels?)\\b`, 'u').test(normalized)) return false;
      if (!new RegExp(`\\bradius\\b[^,;.!?\\u2026\\u2013\\u2014]{0,20}?${numeric}\\s*(?:px|pixels?)\\b\\s*[.!]?\\s*$`, 'u').test(normalized)) return false;
      return effectOpacityIsExplicit(normalized, effect, releasedMagnitude);
    }
    const siblingLabels = definition.params.map((spec) => spec.label.replace(/([a-z])([A-Z])/gu, '$1 $2').toLocaleLowerCase('en-US'));
    if (!stated.every((spec) => Object.prototype.hasOwnProperty.call(params, spec.name)
      && effectParameterIsExplicit(normalized, spec.name, spec.label, params[spec.name]!, siblingLabels, releasedMagnitude))) return false;
  } else {
    const ordinal = effect.effectIndex === 0 ? '(?:first|1st|one)' : effect.effectIndex === 1 ? '(?:second|2nd|two)' : effect.effectIndex === 2 ? '(?:third|3rd|three)' : null;
    if (!ordinal || !new RegExp(`\\b${ordinal}\\b[^.!?\\u2026\\u2013\\u2014]{0,48}\\b${phrasePattern(label)}\\b`, 'u').test(normalized)) return false;
    if (effect.action === 'remove' && (!hasDirectCommandClause(normalized, ['remove', 'delete']) || !/\b(?:remove|delete)\b/u.test(normalized))) return false;
    if (effect.action === 'toggle') {
      const document = status.document;
      const observed = observedEffectStates?.find((candidate) => candidate.documentId === document?.id
        && candidate.revision === document?.revision && candidate.layer === effect.layer
        && candidate.effectIndex === effect.effectIndex && candidate.op === effect.op);
      if (!observed || observed.enabled === effect.enabled) return false;
      const desired = effect.enabled ? '(?:on|enabled)' : '(?:off|disabled)';
      const desiredVerb = effect.enabled ? '(?:turn|enable)' : '(?:turn|disable)';
      if (!hasDirectCommandClause(normalized, effect.enabled ? ['turn', 'enable'] : ['turn', 'disable'])
        || !new RegExp(`\\b${desiredVerb}\\b[^.!?\\u2026\\u2013\\u2014]{0,64}\\b${desired}\\b|\\b${desiredVerb}\\b[^.!?\\u2026\\u2013\\u2014]{0,64}\\b${phrasePattern(label)}\\b`, 'u').test(normalized)
      ) return false;
    }
    if (effect.action === 'update') {
      if (!hasDirectCommandClause(normalized, ['set', 'change', 'adjust']) || !/\b(?:set|change|adjust)\b/u.test(normalized)) return false;
      const params = effect.params ?? {};
      if (Object.keys(params).length === 0 && effect.opacityBps === undefined) return false;
      const siblingLabels = definition.params.map((spec) => spec.label.toLocaleLowerCase('en-US'));
      if (!Object.entries(params).every(([name, value]) => {
        const spec = definition.params.find((candidate) => candidate.name === name);
        return Boolean(spec && effectParameterIsExplicit(normalized, name, spec.label, value, siblingLabels, releasedMagnitude));
      })) return false;
    }
  }
  return effectOpacityIsExplicit(normalized, effect, releasedMagnitude);
}

/**
 * The effect family's optional opacity term, stated once for both of its two
 * return sites.
 *
 * CR3d / ADR 0069: a release proves the magnitude, never the mention. The goal
 * must still contain the word, so an effect proposal that quietly carries an
 * opacity the operator's request never raised is still refused.
 */
function effectOpacityIsExplicit(
  normalized: string,
  effect: AgentManageEffectV1,
  releasedMagnitude: boolean,
): boolean {
  if (effect.opacityBps === undefined) return true;
  return releasedMagnitude
    ? hasWholeToken(normalized, 'opacity')
    : locallyBindsNumericValue(normalized, 'opacity', effect.opacityBps / 100, '(?:%|percent)');
}

/**
 * A positive visual-treatment command that misses its closed proof is never
 * silently broadened. It opens local review, where a person must mark a
 * region and choose the treatment; negative/question/meta text never reaches
 * this helper because `normalizedPositiveGoal` rejects it.
 */
function goalRequestsVisualTreatmentReview(goal: unknown, label: string, verbs: readonly string[]): boolean {
  const normalized = normalizedPositiveGoal(goal);
  return Boolean(normalized && hasDirectCommandClause(normalized, verbs)
    && (hasWholeToken(normalized, label)
      || label === 'horizontal' && /\bhorizontally\b/u.test(normalized)
      || label === 'vertical' && /\bvertically\b/u.test(normalized))
    && /\b(?:active|selected|current)\s+layer\b/u.test(normalized)
    // This is a review-routing signal, never execution authority. The closed
    // command grammars above remain the only authority path.
    && ( /\b(?:active|selected|current)\s+layer\b[^.!?\u2026\u2013\u2014]{0,96}\b(?:for|at|throughout|onto|toward|beneath|above|beside|around|within|inside|over|across|to|on|in)\s+(?:the\s+)?[\p{L}\p{N}]/u.test(normalized)
      || /\b(?:for|at|throughout|onto|toward|beneath|above|beside|around|within|inside|over|across|to|on|in)\s+(?!(?:the\s+)?(?:active|selected|current)\s+layer\b)(?:the\s+)?[\p{L}\p{N}][^.!?\u2026\u2013\u2014]{0,96}\b(?:active|selected|current)\s+layer\b/u.test(normalized)));
}

/**
 * The span an option word may occupy and still belong to the selection clause
 * that precedes it.
 *
 * A bare word match anywhere in the goal is a coercive proof: “Load saved
 * selection 2, then add a drop shadow” contains `add`, but that `add` belongs
 * to a different instruction, and reading it as a combine mode would union the
 * parked coverage with whatever is live and silently widen every later edit.
 * The window therefore stops at any clause punctuation and at a sequencing
 * conjunction, and the option word itself must still be followed by wording
 * that names the selection (or `mode`). This mirrors the standard the radius
 * operations already hold themselves to a screen below: a value must be
 * syntactically attached to its own key.
 */
// ── 6. Layer, Selection, and Mask Authorization ───────────────────────────────

const SELECTION_CLAUSE_WINDOW = '(?:(?!\\b(?:then|next|after|afterwards|also)\\b)[^,;:.!?\\u2026\\u2013\\u2014]){0,24}?';

function goalExplicitlyAllowsSelection(goal: unknown, selection: AgentManageSelectionV1): boolean {
  const normalized = normalizedPositiveGoal(goal);
  if (!normalized) return false;
  const operation = selection.operation.replace(/-/gu, ' ');
  const verbs: Record<AgentManageSelectionV1['operation'], readonly string[]> = {
    'select-all': ['select'], clear: ['clear', 'deselect'], invert: ['invert'], feather: ['feather'], grow: ['grow'], shrink: ['shrink'], border: ['border'],
    'load-saved-selection': ['load', 'restore'],
    'color-range': ['select', 'color range'],
    'selection-from-geometry': ['select', 'add', 'subtract', 'intersect'],
  };
  if (!hasDirectCommandClause(normalized, verbs[selection.operation])) return false;
  if (selection.operation === 'color-range') {
    const source = selection.reference === 'last-picked' ? 'last picked' : selection.reference ?? '';
    return new RegExp(`\\b(?:color|colour)\\s+range\\b${SELECTION_CLAUSE_WINDOW}\\b${phrasePattern(source)}\\b`, 'u').test(normalized)
      && new RegExp(`\\b${numericLiteralPattern(selection.threshold ?? -1) ?? '-1'}\\b`, 'u').test(normalized);
  }
  if (selection.operation === 'selection-from-geometry') {
    const source = selection.source === 'layer-bounds' ? 'layer bounds' : 'text';
    const combine = selection.combine ?? 'replace';
    const sourceClause = new RegExp(`\\b(?:${phrasePattern(source)}|${selection.source === 'text-outline' ? 'text outline' : 'bounds of (?:the )?(?:active|selected|current) layer'})\\b`, 'u');
    if (!sourceClause.test(normalized)) return false;
    if (combine === 'replace') return /\b(?:select|make)\b/u.test(normalized);
    return new RegExp(`\\b${phrasePattern(combine)}\\b`, 'u').test(normalized);
  }
  // The person must name the slot. The model never discovers which slots hold
  // anything — it can only repeat an ordinal the goal already contains — and an
  // unrequested invert or combine mode is an invented parameter, not a choice.
  if (selection.operation === 'load-saved-selection') {
    if (selection.slot === undefined) return false;
    const slotLiteral = numericLiteralPattern(selection.slot);
    if (slotLiteral === null) return false;
    const address = `(?:(?:in\\s+)?slot\\s+|#)?${slotLiteral}`;
    // The optional `inverted` qualifier is part of the address form the person
    // may write; on its own it grants nothing — the invert proof below is what
    // authorizes the flag.
    const loadClause = `\\b(?:load|restore)\\s+(?:the\\s+)?(?:inverted\\s+)?(?:saved\\s+)?selection\\s+${address}`;
    if (!new RegExp(loadClause, 'u').test(normalized)) return false;
    if (selection.invert === true && !new RegExp([
      `${loadClause}\\s+inverted\\b`,
      `\\b(?:load|restore)\\s+(?:the\\s+)?inverted\\s+(?:saved\\s+)?selection\\s+${address}`,
      `${loadClause}${SELECTION_CLAUSE_WINDOW}\\binvert(?:ed)?\\s+(?:it\\b|that\\s+selection\\b|the\\s+(?:saved\\s+|stored\\s+|loaded\\s+)?selection\\b)`,
    ].join('|'), 'u').test(normalized)) return false;
    if (selection.mode !== undefined && selection.mode !== 'replace' && !new RegExp(
      `${loadClause}${SELECTION_CLAUSE_WINDOW}\\b${phrasePattern(selection.mode)}\\s+(?:mode\\b|it\\b|that\\s+selection\\b|(?:to|from|with|into)\\s+(?:the\\s+)?(?:current\\s+|live\\s+|existing\\s+|active\\s+)?selection\\b)`,
      'u',
    ).test(normalized)) return false;
    return true;
  }
  if (selection.operation === 'select-all') {
    return /\bselect\s+(?:all|the\s+whole\s+(?:image|canvas|document))\b/u.test(normalized);
  }
  if (selection.operation === 'clear') return /\b(?:clear|deselect)\s+(?:the\s+)?selection\b/u.test(normalized);
  if (selection.operation === 'invert') return /\binvert\s+(?:the\s+)?selection\b/u.test(normalized);
  if (!new RegExp(`\\b${phrasePattern(operation)}\\s+(?:the\\s+)?selection\\b|\\b${phrasePattern(operation)}\\b`, 'u').test(normalized)) return false;
  if (selection.radius === undefined) return false;
  const numeric = numericLiteralPattern(selection.radius);
  const radiusPhrase = selection.operation === 'border'
    ? `(?:border|radius)\\b[^,;.!?\\u2026\\u2013\\u2014]{0,32}?`
    : `(?:${phrasePattern(selection.operation)}\\s+(?:the\\s+)?selection|radius)\\b[^,;.!?\\u2026\\u2013\\u2014]{0,20}?`;
  return numeric !== null && new RegExp(`\\b${radiusPhrase}${numeric}\\s*(?:px|pixels?)\\b`, 'u').test(normalized);
}

function quotedOrExactName(normalized: string, name: string): boolean {
  return normalized.includes(`“${name.toLocaleLowerCase('en-US')}”`) || normalized.includes(`"${name.toLocaleLowerCase('en-US')}"`);
}

function goalExplicitlyAllowsLayerAuthoring(goal: unknown, action: Extract<AgentManageLayerStackV1, { action: 'add-layer' | 'add-adjustment-layer' }>): boolean {
  const normalized = normalizedPositiveGoal(goal);
  if (!normalized) return false;
  if (action.action === 'add-layer') return hasDirectCommandClause(normalized, ['add', 'create']) && /\b(?:add|create)\s+(?:a\s+)?(?:new\s+)?(?:raster\s+)?layer\b/u.test(normalized) && (action.name === undefined || quotedOrExactName(normalized, action.name));
  return hasDirectCommandClause(normalized, ['add', 'create']) && new RegExp(`\\b(?:add|create)\\s+(?:an?\\s+)?${phrasePattern(action.op.replace(/-/gu, ' '))}\\s+adjustment\\s+layer\\b`, 'u').test(normalized);
}

function goalExplicitlyAllowsLayerStack(
  goal: unknown,
  action: Exclude<AgentManageLayerStackV1, { action: 'add-layer' | 'add-adjustment-layer' }>,
  activeLayerHandle: string | null | undefined,
  status: AutomationEditorStatus,
): boolean {
  const normalized = normalizedPositiveGoal(goal);
  if (!normalized || !activeLayerHandle || action.layer !== activeLayerHandle || !status.activeLayer || (status.activeLayer.locked && action.action !== 'set-lock') || !activeLayerTargetIsExplicit(normalized)) return false;
  const target = '(?:the\\s+)?(?:active|selected|current)\\s+(?:layer|group)';
  if (action.action === 'rename') return hasDirectCommandClause(normalized, ['rename']) && new RegExp(`\\brename\\s+${target}\\s+(?:to\\s+)?(?:“${phrasePattern(action.name.toLocaleLowerCase('en-US'))}”|"${phrasePattern(action.name.toLocaleLowerCase('en-US'))}")`, 'u').test(normalized);
  if (action.action === 'set-lock') return hasDirectCommandClause(normalized, action.locked ? ['lock'] : ['unlock']) && new RegExp(`\\b${action.locked ? 'lock' : 'unlock'}\\s+${target}\\b`, 'u').test(normalized);
  if (action.action === 'set-color-label') return hasDirectCommandClause(normalized, ['set', 'label', 'color']) && new RegExp(`\\b(?:set|label|color)\\b[^.!?\\u2026\\u2013\\u2014]{0,64}\\b${phrasePattern(action.colorLabel)}\\b[^.!?\\u2026\\u2013\\u2014]{0,32}\\b(?:label|color)\\b|\\bset\\s+${target}\\s+(?:color\\s+)?label\\s+(?:to\\s+)?${phrasePattern(action.colorLabel)}\\b`, 'u').test(normalized);
  if (action.action === 'set-clipping') return hasDirectCommandClause(normalized, action.clipToBelow ? ['clip'] : ['unclip']) && new RegExp(`\\b${action.clipToBelow ? 'clip' : 'unclip'}\\s+${target}\\b`, 'u').test(normalized);
  if (action.action === 'set-mask-enabled') return hasDirectCommandClause(normalized, action.maskEnabled ? ['enable'] : ['disable']) && new RegExp(`\\b${action.maskEnabled ? 'enable' : 'disable'}\\s+${target}[^.!?\\u2026\\u2013\\u2014]{0,36}\\bmask\\b`, 'u').test(normalized);
  if (action.action === 'set-adjustment-scope') return hasDirectCommandClause(normalized, ['set']) && new RegExp(`\\bset\\s+${target}[^.!?\\u2026\\u2013\\u2014]{0,48}\\b(?:adjustment\\s+)?scope\\s+(?:to\\s+)?${phrasePattern(action.adjustmentScope.replace(/-/gu, ' '))}\\b`, 'u').test(normalized);
  if (action.action === 'move') return hasDirectCommandClause(normalized, ['move']) && new RegExp(`\\bmove\\s+${target}\\s+(?:to\\s+the\\s+)?${phrasePattern(action.direction)}\\b`, 'u').test(normalized);
  if (action.action === 'group') return hasDirectCommandClause(normalized, ['group']) && new RegExp(`\\bgroup\\s+${target}\\b`, 'u').test(normalized);
  if (action.action === 'ungroup') return hasDirectCommandClause(normalized, ['ungroup']) && new RegExp(`\\bungroup\\s+${target}\\b`, 'u').test(normalized);
  if (action.action === 'add-group') return hasDirectCommandClause(normalized, ['add', 'create']) && new RegExp(`\\b(?:add|create)\\s+(?:a\\s+)?group\\b`, 'u').test(normalized) && (action.name === undefined || quotedOrExactName(normalized, action.name));
  const idAlias = action.presetId.replace(/-/gu, ' ');
  const publicLabel = LAYER_STYLE_PRESETS.find((preset) => preset.id === action.presetId)?.label.toLocaleLowerCase('en-US');
  const names = [idAlias, ...(publicLabel ? [publicLabel] : [])].map(phrasePattern).join('|');
  return hasDirectCommandClause(normalized, ['apply']) && new RegExp(`^\\s*apply\\s+(?:${names})(?:\\s+(?:style(?:\\s+preset)?|preset))?\\s+(?:to|on)\\s+${target}\\s*[.!]?\\s*$`, 'u').test(normalized);
}

/**
 * Layer masks are visually consequential even though their edits are
 * reversible.  Keep their admission grammar deliberately smaller than the
 * neighbouring stack grammar: a provider may only add the exact named mask
 * to the explicitly named active layer, or consume the exact pending Plan
 * Mode step.  In particular, a bare "mask the layer" cannot choose white,
 * black, or selection-derived semantics on the operator's behalf.
 */
function goalExplicitlyAllowsLayerMask(
  goal: unknown,
  action: AgentManageLayerMaskV1,
  activeLayerHandle: string | null | undefined,
  status: AutomationEditorStatus,
): boolean {
  const normalized = normalizedPositiveGoal(goal);
  if (!normalized || !activeLayerHandle || !status.activeLayer || status.activeLayer.locked
    || !activeLayerTargetIsExplicit(normalized)) return false;
  const target = '(?:the\\s+)?(?:active|selected|current)\\s+layer';
  if (action.operation === 'add-white-mask') {
    return hasDirectCommandClause(normalized, ['add', 'create'])
      && new RegExp(`\\b(?:add|create)\\s+(?:a\\s+)?white\\s+(?:layer\\s+)?mask\\s+(?:to|on)\\s+${target}\\b`, 'u').test(normalized);
  }
  if (action.operation === 'add-black-mask') {
    return hasDirectCommandClause(normalized, ['add', 'create'])
      && new RegExp(`\\b(?:add|create)\\s+(?:a\\s+)?black\\s+(?:layer\\s+)?mask\\s+(?:to|on)\\s+${target}\\b`, 'u').test(normalized);
  }
  if (action.operation === 'add-mask-from-selection') {
    return hasDirectCommandClause(normalized, ['add', 'create'])
      && new RegExp(`(?:^|[.!?;\\n]+\\s*|\\bthen\\s+)(?:please\\s+)?(?:add|create)\\s+(?:a\\s+)?(?:layer\\s+)?mask\\s+from\\s+(?:(?:the\\s+)?(?:active|current)\\s+selection|the\\s+selection)\\s+(?:to|on)\\s+${target}\\b`, 'u').test(normalized);
  }
  if (action.operation !== 'set-mask-enabled') return false;
  return hasDirectCommandClause(normalized, action.enabled ? ['enable'] : ['disable'])
    && new RegExp(`\\b${action.enabled ? 'enable' : 'disable'}\\s+${target}[^.!?\\u2026\\u2013\\u2014]{0,36}\\bmask\\b`, 'u').test(normalized);
}

function containsRegionalTerm(value: unknown, depth = 0): boolean {
  const regionTerms = /(?:mask|region|canvas|spatial|content-aware|redact|remove)/i;
  if (typeof value === 'string') return regionTerms.test(value);
  if (value === null || typeof value !== 'object' || depth >= 5) return false;
  if (Array.isArray(value)) {
    return Array.from({ length: value.length }, (_, index) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, index.toString());
      return descriptor && 'value' in descriptor && containsRegionalTerm(descriptor.value, depth + 1);
    }).some(Boolean);
  }
  return Object.keys(value).some((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return (regionTerms.test(key) || (descriptor && 'value' in descriptor && containsRegionalTerm(descriptor.value, depth + 1)));
  });
}

// ── 7. Tool Dispatch Classifiers ──────────────────────────────────────────────

type AgentPolicyBranchFnV1 = (
  tool: AgentToolNameV1,
  call: AutomationToolCall,
  options: AgentExecutionPolicyOptions,
) => AgentExecutionPolicyResult;

interface AgentPolicyDispatchEntryV1 {
  /** Mirrors this tool's `agentToolSurface` label. Names a branch; grants nothing. */
  readonly branch: AgentToolExecutionPolicyBranchV1;
  /**
   * `null` means: this tool has no pre-converter branch and is decided by the
   * converter epilogue of `classifyAgentExecutionCall`. Exactly one tool is
   * `null` — `gimpshop.get_status` — and that is a decision, not an omission:
   * the epilogue runs the call through `automationToolCallToAgentCommand`
   * (`providerToolCallSafetyErrors` included), applies `hasProviderAuthority`
   * to the converted arguments, and answers `allowed_read` with the *converted*
   * call as `normalizedCall`. Dispatching it before the converter would drop
   * both safety passes and change the normalized call object.
   */
  readonly classify: AgentPolicyBranchFnV1 | null;
}

function classifySetLayerPropertiesCall(tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  if (goalRequiresLocalRegionReview(options)) return result('local-region-review-required', 'local_region_review_required', call);
  const properties = parseAgentSetLayerPropertiesV1(call.arguments);
  if (!properties
    || (!approvedPlanStepMatches(options, tool, undefined, 'active-layer')
      && !goalExplicitlyAllowsLayerProperties(
        options.goal,
        properties,
        options.activeLayerHandle,
        // CR3d / ADR 0069 — the released magnitude, or `false`. It is computed
        // here rather than inside the helper so this branch reads as what it
        // is: one alternative proof of one term, on one seat.
        operatorReleasedProposalProvesMagnitudeV1(options, 'set-layer-properties', call),
      ) && !autopilotProvesGoalTerm(options, call))) {
    return result('rejected', properties ? 'layer_goal_unproven' : 'malformed_call', call);
  }
  if (!options.activeLayerHandle || properties.layer !== options.activeLayerHandle) return result('rejected', 'layer_goal_unproven', call);
  const fence = checkDocumentFence(options, call);
  if (fence) return fence;
  return result('reversible-recipe-auto-executable', 'allowed_reversible_recipe', call);
}

function classifyInspectImageCall(_tool: AgentToolNameV1, call: AutomationToolCall, _options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  // Inspection is never spatial authority: a selection is a bounded read
  // scope only, and no goal language can turn it into a treatment.
  return parseAgentImageInspectionRequestV1(call.arguments)
    ? result('read-only-auto-executable', 'allowed_image_inspection', call)
    : result('rejected', 'malformed_call', call);
}

function classifyInspectRectCall(_tool: AgentToolNameV1, call: AutomationToolCall, _options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  return parseAgentRectInspectionRequestV2(call.arguments)
    ? result('read-only-auto-executable', 'allowed_image_inspection', call)
    : result('rejected', 'malformed_call', call);
}

/** One list for area words so any area word left anywhere in the goal asks. */
const AREA_WORD = String.raw`(?:area|region|part|portion|section|spot|pixel|zone|patch|corner|side|half|edge|piece)s?`;

const WHOLE_TARGET = '(?:layer|group|text|effect|adjustment|photo|photograph|picture|image|document|canvas|file)s?';

/**
 * "The selected photo", "the selected background layer", "the selected top layer": a whole target, stripped before
 * checking for area words. Numeric pixel units ("radius 2 pixels") are also stripped so radius goals pass.
 */
const NON_AREA_PHRASE = new RegExp(
  String.raw`\bselected\s+(?:(?:product|current|active|whole|entire|full|main|original|background|top|bottom|base|${WHOLE_TARGET})\s+)?${WHOLE_TARGET}\b|\b\d+(?:\.\d+)?\s*[+-]?\s*pixels?\b`,
  'gu',
);

/**
 * Ordinary phrases that hold an area word but name no part of the photo ("half a stop", "as part of", "edge to edge").
 * Stripped before the check. Only these exact shapes count, and never after a word that points at a part ("the left
 * half a stop"), so every other use of an area word still asks.
 */
const ORDINARY_PHRASES = [
  /as\s+(?:a\s+)?part\s+of/u, /for\s+the\s+most\s+part/u, /a\s+(?:small\s+)?portion\s+of\s+a\s+stop/u,
  /in\s+the\s+(?:area|region)\s+of(?=\s+\d+(?:\.\d+)?\s*(?:stops?\b|ev\b|percent\b|%))/u,
  /described\s+in\s+section\s+\d+/u, /spot\s+on(?=\s*(?:[.,;!]|$))/u, /pixel\s+perfect/u, /(?:the\s+)?zone\s+system/u, /patch\s+up/u,
  /corner\s+to\s+corner/u, /(?:a\s+)?side\s+by\s+side/u, /edge\s+to\s+edge/u, /in\s+one\s+piece/u,
];
const ORDINARY_PHRASE = new RegExp([
  /(?<=\b(?:by|about|around|roughly|nearly|almost|just|only|another|add|up|at|of|exposure|it|everything)\s+)half\s+(?:an?\s+)?(?:stops?|ev)\b/u.source,
  /\b(?:stop|ev|one)\s+and\s+a\s+half\b/u.source,
  /(?<!\b(?:an?|the|this|that|these|those|its|each|every|one|left|right|top|bottom|upper|lower|outer|inner|middle|front|back|selected)\s+)/u.source
    + String.raw`\b(?:${ORDINARY_PHRASES.map((phrase) => phrase.source).join('|')})\b`,
].join('|'), 'gu');

/** Any selection or area word left anywhere in the goal asks; a wrong match only asks, a miss could edit the whole photo. */
const NAMES_AN_AREA = new RegExp(String.raw`\b(?:selected|selections?|i\s+select|lasso(?:ed)?|marquee|${AREA_WORD})\b`, 'u');

/**
 * A goal that names the selected area never authorizes a wider edit once no area is selected. Adding an adjustment
 * layer over a selection clears it (for agents as for people), and that clearing also ends the refusal every active
 * selection gives. Read before plan and Autopilot proof, which would otherwise stand in for the goal. The
 * answer is to ask (local review), not to refuse. An adjustment layer whose mask really keeps it to its area may be
 * tuned; another masked layer needs the approved plan step that put it there.
 */
function goalNamesMissingSelection(options: AgentExecutionPolicyOptions, target: 'document' | 'layer', planProven: boolean): boolean {
  if (options.status.selection?.active || typeof options.goal !== 'string') return false;
  const layer = options.status.activeLayer;
  if (target === 'layer' && layer?.maskConfines && (layer.type === 'adjustment' || planProven)) return false;
  const goal = options.goal.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[-_\u2010\u2011]/gu, ' ');
  return NAMES_AN_AREA.test(goal.replace(NON_AREA_PHRASE, ' ').replace(ORDINARY_PHRASE, ' '));
}

function classifyManageEffectCall(tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  const effect = parseAgentManageEffectV1(call.arguments);
  if (!effect) return result('rejected', 'malformed_call', call);
  // ADR 0021 §Decision 3: a matched approved plan step IS the operator's
  // explicit local treatment choice, so the goal-derived spatial guard does
  // not re-fire for it. The plan's own selection/mask steps are the local
  // region mechanism the guard exists to force. Unplanned calls keep the
  // guard exactly as before.
  const planProvesEffect = approvedPlanStepMatches(
    options,
    tool,
    effect.op,
    effect.target === 'layer' ? 'active-layer' : 'document',
  );
  const autopilotProof = autopilotProvesGoalTerm(options, call);
  if (autopilotProof && options.status.selection?.active) return result('rejected', 'effect_goal_unproven', call);
  if (!planProvesEffect && visualTreatmentRequiresLocalRegionReview(options)) return result('local-region-review-required', 'local_region_review_required', call);
  const fence = checkDocumentFence(options, call);
  if (fence) return fence;
  if (goalNamesMissingSelection(options, effect.target, planProvesEffect)) return result('local-region-review-required', 'local_region_review_required', call);
  if (effect.target === 'layer' && (!options.status.activeLayer || options.status.activeLayer.locked || effect.layer !== options.activeLayerHandle)) {
    return result('capability-gap', 'effect_target_unavailable', call);
  }
  if (autopilotProof && effect.action === 'toggle' && !options.observedEffectStates?.some((observed) => observed.documentId === options.status.document?.id
    && observed.revision === options.status.document?.revision && observed.layer === effect.layer && observed.effectIndex === effect.effectIndex
    && observed.op === effect.op && observed.enabled !== effect.enabled)) return result('rejected', 'effect_goal_unproven', call);
  if (effect.target === 'layer' && !planProvesEffect && goalRequestsVisualTreatmentReview(options.goal, effect.op.replace(/-/gu, ' '), ['add', 'apply', 'use', 'set', 'change', 'adjust', 'remove', 'delete', 'turn', 'enable', 'disable'])) return result('local-region-review-required', 'local_region_review_required', call);
  if (!planProvesEffect && !goalExplicitlyAllowsEffect(
    options.goal,
    effect,
    options.activeLayerHandle,
    options.status,
    options.observedEffectStates,
    // CR3d / ADR 0069 — one term, one seat. The local-region-review diverts,
    // the target-availability gap and the document fence above all ran first
    // and are untouched by a release.
    operatorReleasedProposalProvesMagnitudeV1(options, 'manage-effect', call),
  ) && !autopilotProof) {
    if (effect.target === 'layer' && goalRequestsVisualTreatmentReview(options.goal, effect.op.replace(/-/gu, ' '), ['add', 'apply', 'use', 'set', 'change', 'adjust', 'remove', 'delete', 'turn', 'enable', 'disable'])) return result('local-region-review-required', 'local_region_review_required', call);
    return result('rejected', 'effect_goal_unproven', call);
  }
  return result('reversible-recipe-auto-executable', 'allowed_effect', call);
}

function classifyManageSelectionCall(tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  if (goalRequiresLocalRegionReview(options)) return result('local-region-review-required', 'local_region_review_required', call);
  const selection = parseAgentManageSelectionV1(call.arguments);
  if (!selection) return result('rejected', 'malformed_call', call);
  const fence = checkDocumentFence(options, call);
  if (fence) return fence;
  if (selection.operation === 'clear') {
    try {
      const liveSelection = useEditorStore.getState().document?.selection;
      if (liveSelection && liveSelection.data.byteLength > EXACT_AGENT_DOCUMENT_FINGERPRINT_MAX_BYTES) {
        return result('capability-gap', 'selection_target_unavailable', call);
      }
    } catch {
      return result('capability-gap', 'selection_target_unavailable', call);
    }
  }
  // Loading a parked selection needs no live selection to refine; every other
  // refinement operates on one.
  if (selection.operation === 'color-range' && selection.reference === 'last-picked' && !useEditorStore.getState().lastPickedColor) return result('capability-gap', 'selection_target_unavailable', call);
  if (selection.operation !== 'select-all' && selection.operation !== 'clear' && selection.operation !== 'color-range' && selection.operation !== 'selection-from-geometry'
    && selection.operation !== 'load-saved-selection' && !options.status.selection?.active) {
    return result('capability-gap', 'selection_target_unavailable', call);
  }
  return (approvedPlanStepMatches(options, tool, selection.operation, 'document')
    || goalExplicitlyAllowsSelection(options.goal, selection)
    || autopilotProvesGoalTerm(options, call))
    ? result('reversible-recipe-auto-executable', 'allowed_selection', call)
    : result('rejected', 'selection_goal_unproven', call);
}

function classifyManageLayerStackCall(_tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  if (goalRequiresLocalRegionReview(options)) return result('local-region-review-required', 'local_region_review_required', call);
  const layerAction = parseAgentManageLayerStackV1(call.arguments);
  if (!layerAction) return result('rejected', 'malformed_call', call);
  const fence = checkDocumentFence(options, call);
  if (fence) return fence;
  const liveDocument = useEditorStore.getState().document;
  if ((layerAction.action === 'add-layer' || layerAction.action === 'add-adjustment-layer') && (!liveDocument || !agentLayerAuthoringByteAdmittedV1(liveDocument, useEditorStore.getState().history.estimatedMemoryBytes, layerAction))) return result('capability-gap', 'layer_stack_target_unavailable', call);
  if (layerAction.action === 'add-layer' || layerAction.action === 'add-adjustment-layer') return (goalExplicitlyAllowsLayerAuthoring(options.goal, layerAction) || autopilotProvesGoalTerm(options, call)) ? result('reversible-recipe-auto-executable', 'allowed_layer_stack', call) : result('rejected', 'layer_stack_goal_unproven', call);
  if (!options.status.activeLayer || layerAction.layer !== options.activeLayerHandle || (options.status.activeLayer.locked && layerAction.action !== 'set-lock')) {
    return result('capability-gap', 'layer_stack_target_unavailable', call);
  }
  if (goalExplicitlyAllowsLayerStack(options.goal, layerAction, options.activeLayerHandle, options.status) || autopilotProvesGoalTerm(options, call)) return result('reversible-recipe-auto-executable', 'allowed_layer_stack', call);
  if (layerAction.action === 'apply-style-preset' && goalRequestsVisualTreatmentReview(options.goal, layerAction.presetId.replace(/-/gu, ' '), ['apply'])) return result('local-region-review-required', 'local_region_review_required', call);
  return result('rejected', 'layer_stack_goal_unproven', call);
}

function classifyManageLayerMaskCall(tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  // Selection-derived masks are a local spatial treatment.  The deny-only
  // preflight deliberately runs before plan proof: an approved plan cannot
  // turn a region-removal goal into provider-selected mask semantics.
  if (goalRequiresLocalRegionReview(options)) return result('local-region-review-required', 'local_region_review_required', call);
  const action = parseAgentManageLayerMaskV1(call.arguments);
  if (!action) return result('rejected', 'malformed_call', call);
  const fence = checkDocumentFence(options, call); if (fence) return fence;
  const layer = options.status.activeLayer;
  if (!layer || layer.locked || (action.operation !== 'set-mask-enabled' && layer.hasMask)
    || (action.operation === 'add-mask-from-selection' && (!options.status.selection?.active || !options.status.selection.bounds))
    || (action.operation === 'set-mask-enabled' && !layer.hasMask)) return result('capability-gap', 'layer_mask_target_unavailable', call);
  if (autopilotProvesGoalTerm(options, call) && !options.activeLayerHandle) return result('rejected', 'layer_mask_goal_unproven', call);
  const planProvesMask = approvedPlanStepMatches(options, tool, action.operation, 'active-layer');
  if (!planProvesMask && !goalExplicitlyAllowsLayerMask(options.goal, action, options.activeLayerHandle, options.status) && !autopilotProvesGoalTerm(options, call)) {
    return result('rejected', 'layer_mask_goal_unproven', call);
  }
  return result('reversible-recipe-auto-executable', 'allowed_layer_mask', call);
}

function classifyRequestExportCall(_tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  if (!parseAgentExportRequestV1(call.arguments)) return result('rejected', 'malformed_call', call);
  const fence = checkDocumentFence(options, call);
  if (fence) return fence;
  return result('read-only-auto-executable', 'allowed_export_request', call);
}

/**
 * CR7 / ADR 0073 — the reviewed-region exception, as two facts and never one.
 *
 * The composite is admitted only when the **live** run source is the keyless
 * planner *and* this exact plan object was minted by the local parser in this
 * process *and* that plan was compiled for this exact adjustment.
 *
 * The live source is load-bearing on its own. A plan object declaring
 * `source: 'local-planner'` proves nothing: the run-source default is
 * `'gemini'` wherever the dev companion is compiled in, so keying on the
 * plan's own literal would let a companion build inherit the bypass. The
 * WeakSet marker is likewise never the whole fence — it is routing provenance
 * that happens to be keyless-only today, and a future provider path must not
 * be able to acquire it by accident.
 */
function reviewedRegionAdjustmentAdmittedV1(
  options: AgentExecutionPolicyOptions,
  adjustment: AgentAddAdjustmentV1 | null,
): boolean {
  if (!adjustment) return false;
  if (options.runSource !== AGENT_REVIEWED_REGION_KEYLESS_SOURCE) return false;
  const plan = options.selectionScopedAdjustmentPlan;
  if (!isMintedSelectionScopedAdjustmentPlanV1(plan)) return false;
  return selectionScopedAdjustmentPlanAdmitsCallV1(plan, adjustment);
}

function classifyAddAdjustmentCall(tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  const adjustment = parseAgentAddAdjustmentV1(call.arguments);
  // Parsed before the first divert only to answer the reviewed-region
  // question; a call that does not parse can never be admitted by it, so every
  // refusal below keeps the code and the order it has today.
  const reviewedRegion = reviewedRegionAdjustmentAdmittedV1(options, adjustment);
  if (!reviewedRegion && goalRequiresLocalRegionReview(options)) return result('local-region-review-required', 'local_region_review_required', call);
  if (!adjustment) return result('rejected', 'malformed_call', call);
  if (autopilotProvesGoalTerm(options, call) && (options.status.selection?.active || adjustment.target === 'layer' && adjustment.layer !== options.activeLayerHandle)) return result('rejected', 'adjustment_goal_unproven', call);
  const fence = checkDocumentFence(options, call);
  if (fence) return fence;
  if (!reviewedRegion && adjustment.target === 'layer' && goalRequestsVisualTreatmentReview(options.goal, adjustment.op.replace(/-/gu, ' '), ['add', 'apply', 'use'])) return result('local-region-review-required', 'local_region_review_required', call);
  const planProvesAdjustment = approvedPlanStepMatches(
    options,
    tool,
    adjustment.op,
    adjustment.target === 'layer' ? 'active-layer' : 'document',
  );
  if (!reviewedRegion && goalNamesMissingSelection(options, adjustment.target, planProvesAdjustment)) return result('local-region-review-required', 'local_region_review_required', call);
  if (!planProvesAdjustment && !goalExplicitlyAllowsAdjustment(
    options.goal,
    adjustment,
    options.activeLayerHandle,
    options.status,
    // CR3d / ADR 0069 — one term, one seat. The reviewed-region divert, the
    // document fence and the target-availability gap are all unchanged.
    operatorReleasedProposalProvesMagnitudeV1(options, 'add-adjustment', call),
  ) && !autopilotProvesGoalTerm(options, call)) {
    if (!reviewedRegion && adjustment.target === 'layer' && goalRequestsVisualTreatmentReview(options.goal, adjustment.op.replace(/-/gu, ' '), ['add', 'apply', 'use'])) return result('local-region-review-required', 'local_region_review_required', call);
    return result('rejected', 'adjustment_goal_unproven', call);
  }
  if (adjustment.target === 'layer' && (!options.status.activeLayer || options.status.activeLayer.locked
    || (options.status.activeLayer.type !== 'raster' && options.status.activeLayer.type !== 'group'))) {
    return result('capability-gap', 'adjustment_target_unavailable', call);
  }
  return result('reversible-recipe-auto-executable', 'allowed_adjustment', call);
}

function classifyTransformRasterLayerCall(_tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  if (goalRequiresLocalRegionReview(options)) return result('local-region-review-required', 'local_region_review_required', call);
  const transform = parseAgentRasterTransformV1(call.arguments);
  if (!transform) return result('rejected', 'malformed_call', call);
  if (options.status.selection?.active) return result('rejected', 'raster_transform_goal_unproven', call);
  const fence = checkDocumentFence(options, call);
  if (fence) return fence;
  if (!options.status.activeLayer || options.status.activeLayer.type !== 'raster' || options.status.activeLayer.locked || transform.layer !== options.activeLayerHandle) {
    return result('capability-gap', 'raster_transform_target_unavailable', call);
  }
  if (goalExplicitlyAllowsRasterFlip(options.goal, transform, options.activeLayerHandle, options.status) || autopilotProvesGoalTerm(options, call)) return result('reversible-recipe-auto-executable', 'allowed_raster_transform', call);
  if (goalRequestsVisualTreatmentReview(options.goal, transform.operation === 'flip-horizontal' ? 'horizontal' : 'vertical', ['flip', 'mirror'])) return result('local-region-review-required', 'local_region_review_required', call);
  return result('rejected', 'raster_transform_goal_unproven', call);
}

function classifyTransformLayerCall(_tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  if (goalRequiresLocalRegionReview(options)) return result('local-region-review-required', 'local_region_review_required', call);
  const transform = parseAgentLayerTransformV1(call.arguments);
  if (!transform) return result('rejected', 'malformed_call', call);
  if ('layer' in transform && (!options.activeLayerHandle || transform.layer !== options.activeLayerHandle
    || !options.status.activeLayer || options.status.activeLayer.type !== 'raster' || options.status.activeLayer.locked)) return result('capability-gap', 'transform_target_unavailable', call);
  const fence = checkDocumentFence(options, call);
  if (fence) return fence;
  if ('target' in transform && transform.target === 'selection' && !options.status.selection) {
    return result('capability-gap', 'transform_target_unavailable', call);
  }
  if (!goalExplicitlyAllowsTransform(options.goal, transform, options.activeLayerHandle, options.status) && !autopilotProvesGoalTerm(options, call)) {
    return result('rejected', 'transform_goal_unproven', call);
  }
  return result('reversible-recipe-auto-executable', 'allowed_layer_transform', call);
}

function classifyRevertLastAgentChangeCall(_tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  if (goalRequiresLocalRegionReview(options)) return result('local-region-review-required', 'local_region_review_required', call);
  const keys = Object.keys(call.arguments);
  if (keys.length !== 0) return result('rejected', 'malformed_call', call);
  const fence = checkDocumentFence(options, call);
  if (fence) return fence;
  return (goalExplicitlyAllowsRevertLastAgentChange(options.goal) || autopilotProvesGoalTerm(options, call))
    ? result('reversible-recipe-auto-executable', 'allowed_revert_last_agent_change', call)
    : result('rejected', 'revert_goal_unproven', call);
}

function classifyResizeCanvasCall(_tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  if (goalRequiresLocalRegionReview(options)) return result('local-region-review-required', 'local_region_review_required', call);
  const action = parseAgentResizeCanvasV1(call.arguments);
  if (!action) return result('rejected', 'malformed_call', call);
  const fence = checkDocumentFence(options, call);
  if (fence) return fence;
  const ordinary = 'operation' in action
    ? goalExplicitlyAllowsDocumentGeometry(options.goal, action.operation)
    : goalExplicitlyAllowsResize(options.goal, action, options.status.selection !== null);
  const autopilot = autopilotProvesGoalTerm(options, call) && ('operation' in action || options.status.selection === null);
  return (ordinary || autopilot)
    ? result('reversible-recipe-auto-executable', 'allowed_recipe_action', call)
    : result('rejected', 'recipe_action_goal_unproven', call);
}

function classifyApplyPortableLookCall(_tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  if (visualTreatmentRequiresLocalRegionReview(options)) return result('local-region-review-required', 'local_region_review_required', call);
  const action = parseAgentApplyPortableLookV1(call.arguments);
  if (!action) return result('rejected', 'malformed_call', call);
  if (options.status.selection?.active || action.layer !== options.activeLayerHandle) return result('rejected', 'recipe_action_goal_unproven', call);
  const fence = checkDocumentFence(options, call);
  if (fence) return fence;
  if (!hasCompatibleActiveRaster(options.status, options.activeLayerHandle)) return result('capability-gap', 'recipe_action_target_unavailable', call);
  if (goalExplicitlyAllowsPortableLook(options.goal, action, options.activeLayerHandle, options.status) || autopilotProvesGoalTerm(options, call)) return result('reversible-recipe-auto-executable', 'allowed_recipe_action', call);
  if (goalRequestsVisualTreatmentReview(options.goal, action.presetId.replace(/-/gu, ' '), ['apply', 'use', 'add'])) return result('local-region-review-required', 'local_region_review_required', call);
  return result('rejected', 'recipe_action_goal_unproven', call);
}

function classifyAddTextLayerCall(tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  if (goalRequiresLocalRegionReview(options)) return result('local-region-review-required', 'local_region_review_required', call);
  const action = parseAgentAddTextLayerV1(call.arguments);
  if (!action) return result('rejected', 'malformed_call', call);
  const fence = checkDocumentFence(options, call);
  if (fence) return fence;
  if (!hasCompatibleActiveRaster(options.status, options.activeLayerHandle)) return result('capability-gap', 'recipe_action_target_unavailable', call);
  return (approvedPlanStepMatches(options, tool, undefined, 'document')
    || goalExplicitlyAllowsText(options.goal, action, options.activeLayerHandle, options.status)
    || autopilotProvesGoalTerm(options, call))
    ? result('reversible-recipe-auto-executable', 'allowed_recipe_action', call)
    : result('rejected', 'recipe_action_goal_unproven', call);
}

function classifyTextContentUpdateCall(_tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  if (goalRequiresLocalRegionReview(options)) return result('local-region-review-required', 'local_region_review_required', call);
  const action = parseAgentTextContentUpdateV1(call.arguments);
  if (!action) return result('rejected', 'malformed_call', call);
  const fence = checkDocumentFence(options, call);
  if (fence) return fence;
  if (action.layer !== options.activeLayerHandle || options.status.selection?.active
    || !hasCompatibleActiveRaster(options.status, options.activeLayerHandle)) return result('capability-gap', 'recipe_action_target_unavailable', call);
  const goal = normalizedPositiveTextGoal(options.goal, action.content);
  const exactRequest = goal !== null && /^(?:please\s+)?(?:change|replace|update|set)\s+(?:the\s+)?(?:active|selected)\s+(?:editable\s+)?text(?:\s+layer)?(?:\s+content)?\s+(?:to|with)\s+agentquotedpayload\s*[.!?]?$/u.test(goal);
  return exactRequest ? result('reversible-recipe-auto-executable', 'allowed_recipe_action', call)
    : result('rejected', 'recipe_action_goal_unproven', call);
}

// Agent Run recipes are a closed protocol envelope. Handle them before the
// generic tool-call converter, whose reporting JSON is not an authority
// boundary and must never observe this provider-controlled object.
function classifyValidateRecipeCall(_tool: AgentToolNameV1, call: AutomationToolCall, _options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  const photoAction = extractAgentPhotoActionFromArgumentsV1(call.arguments);
  return photoAction
    ? result('read-only-auto-executable', 'allowed_read', call, photoAction)
    : result('rejected', 'recipe_invalid', call);
}

function classifyApplyRecipeCall(_tool: AgentToolNameV1, call: AutomationToolCall, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  if (hasProviderAuthority(call.arguments)) return result('rejected', 'provider_authority_forbidden', call);
  if (visualTreatmentRequiresLocalRegionReview(options)) return result('local-region-review-required', 'local_region_review_required', call);
  const fence = checkDocumentFence(options, call);
  if (fence) return fence;
  const photoAction = extractAgentPhotoActionFromArgumentsV1(call.arguments);
  if (!photoAction) return result('rejected', 'recipe_invalid', call);
  if (goalRequestsPhotoActionOutsideWholeImageScope(options.goal, photoAction.recipe)) {
    return result('local-region-review-required', 'local_region_review_required', call);
  }
  const disposition = recipeDisposition(photoAction.recipe, call);
  if (disposition) return disposition;
  if (!provesWholeImagePhotoActionScope(options.status)) return result('capability-gap', 'whole_image_scope_unavailable', call);
  if (!goalExplicitlyAllowsGlobalPhotoAction(options.goal, photoAction.recipe) && !autopilotProvesGoalTerm(options, call)) return result('rejected', 'recipe_goal_unproven', call);
  return result('reversible-recipe-auto-executable', 'allowed_reversible_recipe', call, photoAction);
}

/**
 * Nothing on
 * an execution path may index this table other than `classifyAgentExecutionCall`.
 */
// ── 8. Execution Classification API ───────────────────────────────────────────

export const AGENT_EXECUTION_POLICY_DISPATCH_V1:
  Readonly<Record<AgentToolNameV1, AgentPolicyDispatchEntryV1>> = Object.freeze({
  'gimpshop.get_status': { branch: 'get-status', classify: null },
  'gimpshop.inspect_image': { branch: 'inspect-image-or-rect', classify: classifyInspectImageCall },
  'gimpshop.inspect_rect': { branch: 'inspect-image-or-rect', classify: classifyInspectRectCall },
  'gimpshop.validate_recipe': { branch: 'apply-or-validate-recipe', classify: classifyValidateRecipeCall },
  'gimpshop.apply_recipe': { branch: 'apply-or-validate-recipe', classify: classifyApplyRecipeCall },
  'gimpshop.set_layer_properties': { branch: 'set-layer-properties', classify: classifySetLayerPropertiesCall },
  'gimpshop.add_adjustment': { branch: 'add-adjustment', classify: classifyAddAdjustmentCall },
  'gimpshop.transform_layer': { branch: 'transform-layer', classify: classifyTransformLayerCall },
  'gimpshop.revert_last_agent_change': { branch: 'revert-last-agent-change', classify: classifyRevertLastAgentChangeCall },
  'gimpshop.resize_canvas': { branch: 'resize-canvas', classify: classifyResizeCanvasCall },
  'gimpshop.apply_portable_look': { branch: 'apply-portable-look', classify: classifyApplyPortableLookCall },
  'gimpshop.add_text_layer': { branch: 'add-text-layer', classify: classifyAddTextLayerCall },
  'gimpshop.update_text_content': { branch: 'update-text-content', classify: classifyTextContentUpdateCall },
  'gimpshop.manage_effect': { branch: 'manage-effect', classify: classifyManageEffectCall },
  'gimpshop.manage_selection': { branch: 'manage-selection', classify: classifyManageSelectionCall },
  'gimpshop.manage_layer_stack': { branch: 'manage-layer-stack', classify: classifyManageLayerStackCall },
  'gimpshop.manage_layer_mask': { branch: 'manage-layer-mask', classify: classifyManageLayerMaskCall },
  'gimpshop.transform_raster_layer': { branch: 'transform-raster-layer', classify: classifyTransformRasterLayerCall },
  'gimpshop.request_export': { branch: 'request-export', classify: classifyRequestExportCall },
});

/** Classifies one provider call without invoking browser, UI, or editor code. */
export function classifyAgentExecutionCall(value: unknown, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult {
  const parsed = automationToolCallFromUnknown(value);
  if (!parsed.toolCall) return result('rejected', 'malformed_call', null);
  // ADR 0009: narration lives only on the response envelope. Inside an
  // executable call it is rejected outright so display text can never be
  // replayed as a parameter, target, or annotation of a local edit.
  if (Object.prototype.hasOwnProperty.call(parsed.toolCall.arguments, 'intent')
    || Object.prototype.hasOwnProperty.call(parsed.toolCall.arguments, 'expectation')) {
    return result('rejected', 'narration_not_authority', null);
  }
  const canonicalName = automationCanonicalToolName(parsed.toolCall.name);
  if (canonicalName === 'gimpshop.complete' || parsed.toolCall.name === 'gimpshop_complete') {
    return result('completion', 'completion', { ...parsed.toolCall, name: 'gimpshop.complete' });
  }
  // Fifteen of the eighteen canonical names are raw provider text — only the
  // three manifest names are normalized by automationCanonicalToolName — so the
  // Record lookup must be prototype-safe: a bare index would make
  // AGENT_EXECUTION_POLICY_DISPATCH_V1['toString'] a truthy inherited value.
  // Mirror the agentProviderTurn.ts own-property guard.
  const entry = Object.prototype.hasOwnProperty.call(AGENT_EXECUTION_POLICY_DISPATCH_V1, canonicalName)
    ? AGENT_EXECUTION_POLICY_DISPATCH_V1[canonicalName as AgentToolNameV1]
    : null;
  if (entry !== null && entry.classify !== null) {
    return entry.classify(canonicalName as AgentToolNameV1, { ...parsed.toolCall, name: canonicalName }, options);
  }
  const converted = automationToolCallToAgentCommand(parsed.toolCall);
  if (!converted.result) {
    const authority = hasProviderAuthority(parsed.toolCall.arguments);
    return result('rejected', authority ? 'provider_authority_forbidden' : 'unsupported_tool', null);
  }

  const call = converted.result.toolCall;
  const args = call.arguments;
  if (hasProviderAuthority(args)) return result('rejected', 'provider_authority_forbidden', call);
  const name = automationCanonicalToolName(call.name);

  if (name === 'gimpshop.get_status') {
    return result('read-only-auto-executable', 'allowed_read', call);
  }
  if (containsRegionalTerm(name) || containsRegionalTerm(args)) {
    return result('local-region-review-required', 'local_region_review_required', call);
  }
  return result('capability-gap', 'capability_gap', call);
}

// ── 9. Operator Feedback Policy ───────────────────────────────────────────────

export type AgentOperatorFeedbackPolicyCodeV1 =
  | 'allowed_operator_feedback'
  | 'feedback_consent_required'
  | 'feedback_invalid'
  | 'feedback_turn_budget_exhausted';

const OPERATOR_FEEDBACK_MESSAGES: Record<AgentOperatorFeedbackPolicyCodeV1, string> = {
  allowed_operator_feedback: 'This operator feedback may continue the run as the next provider turn.',
  feedback_consent_required: 'Operator feedback is new outbound content; acknowledge the consent scope before it can be sent.',
  feedback_invalid: `Operator feedback must be plain text of 1–${MAX_AGENT_OPERATOR_FEEDBACK_CHARS} characters.`,
  feedback_turn_budget_exhausted: 'No provider turns remain in this run for operator feedback.',
};

export interface AgentOperatorFeedbackPolicyResultV1 {
  readonly code: AgentOperatorFeedbackPolicyCodeV1;
  readonly disposition: 'feedback-turn-allowed' | 'rejected';
  readonly feedback: AgentOperatorFeedbackV1 | null;
  readonly message: string;
}

/**
 * ADR 0009 operator-feedback gate. Feedback continues a run instead of
 * tearing it down, but it consumes an ordinary provider turn within the
 * unchanged Interactive S budget, never consumes or grants mutation or
 * visual-observation budget, and adds no authority: local policy still
 * proves every edit against the reviewed goal, not against this text.
 */
export function classifyAgentOperatorFeedbackTurnV1(
  value: unknown,
  context: { readonly budget: AgentRunBudgetV1; readonly turnsUsed: number },
): AgentOperatorFeedbackPolicyResultV1 {
  const feedbackResult = (
    code: AgentOperatorFeedbackPolicyCodeV1,
    feedback: AgentOperatorFeedbackV1 | null = null,
  ): AgentOperatorFeedbackPolicyResultV1 => Object.freeze({
    code,
    disposition: code === 'allowed_operator_feedback' ? 'feedback-turn-allowed' as const : 'rejected' as const,
    feedback,
    message: OPERATOR_FEEDBACK_MESSAGES[code],
  });
  if (!Number.isSafeInteger(context.turnsUsed) || context.turnsUsed < 0 || context.turnsUsed >= context.budget.maxTurns) {
    return feedbackResult('feedback_turn_budget_exhausted');
  }
  const feedback = parseAgentOperatorFeedbackV1(value);
  if (feedback) return feedbackResult('allowed_operator_feedback', feedback);
  // Name only the consent omission distinctly; every other malformation is a
  // single closed invalid code. Both stay rejected.
  const candidate = value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
  if (candidate
    && candidate.consentAcknowledged !== true
    && parseAgentOperatorFeedbackV1({ consentAcknowledged: true, text: candidate.text }) !== null) {
    return feedbackResult('feedback_consent_required');
  }
  return feedbackResult('feedback_invalid');
}

/** Validates that a local receipt proves the expected document mutation. */
// ── 10. Receipt Validation ─────────────────────────────────────────────────────

export function validateAgentExecutionReceipt(
  receipt: AgentExecutionReceipt,
  expected: { documentId: string; revisionBefore: number; mutation: boolean },
): AgentExecutionPolicyResult {
  if (!expected.mutation || !receipt.mutation) return result('rejected', 'receipt_read_not_mutation', null);
  if (receipt.documentId !== expected.documentId) return result('rejected', 'receipt_document_mismatch', null);
  if (receipt.revisionBefore !== expected.revisionBefore) return result('rejected', 'receipt_revision_mismatch', null);
  if (receipt.revisionAfter === null || receipt.revisionBefore === null || receipt.revisionAfter !== receipt.revisionBefore + 1) return result('rejected', 'receipt_mutation_unproven', null);
  return result('reversible-recipe-auto-executable', 'allowed_reversible_recipe', null);
}
