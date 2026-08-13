/**
 * ADR 0031: closed vocabulary for the `policyFeedback.hint` wire field.
 *
 * Every closed `AgentExecutionPolicyCode` maps to either a stable hint id (a
 * rejection the model should learn from) or `null` (an allowed/terminal code
 * that never produces policy feedback). The hint id names a fixed local
 * teaching string (`agentPolicyFeedbackCopy.ts`), resolved harness-side — NO
 * free text ever crosses the wire, and the wire parser pins the id 1:1 to its
 * code so a mismatched pair fails closed.
 *
 * The `Record` is deliberately exhaustive over the policy-code union: adding
 * a policy code without deciding its feedback posture is a compile error, by
 * design (the same mechanism the journal summary-code parity uses).
 *
 * Invariants:
 * - Hints are an information channel only. A hint can make the next proposal
 *   more likely to pass review; it grants nothing, executes nothing, and is
 *   never accepted inside executable arguments.
 * - This module imports the policy-code union as a type only, and keeps the
 *   teaching copy in a separate module, so the precached wire-protocol chunk
 *   carries neither the execution-policy runtime graph nor the copy strings.
 */

import type { AgentExecutionPolicyCode } from './agentExecutionPolicy';

/** The closed hint-id vocabulary. Ids are wire-stable; never renumber or rename. */
export const AGENT_POLICY_FEEDBACK_HINT_IDS_V1 = [
  'policy-hint-goal-unproven',
  'policy-hint-target-unavailable',
  'policy-hint-stale-state',
  'policy-hint-document-required',
  'policy-hint-malformed-call',
  'policy-hint-unsupported-tool',
  'policy-hint-authority-not-accepted',
  'policy-hint-recipe-invalid',
  'policy-hint-whole-image-scope-unavailable',
  'policy-hint-review-required',
  'policy-hint-visual-check-required',
  'policy-hint-receipt-mismatch',
] as const;
export type AgentPolicyFeedbackHintIdV1 = typeof AGENT_POLICY_FEEDBACK_HINT_IDS_V1[number];

/**
 * Exhaustive policy-code → hint mapping. `null` marks codes that are not
 * rejections (allowed dispositions and loop completion) and therefore never
 * appear in `policyFeedback`.
 */
export const AGENT_POLICY_FEEDBACK_HINTS_V1: Readonly<Record<AgentExecutionPolicyCode, AgentPolicyFeedbackHintIdV1 | null>> = Object.freeze({
  allowed_read: null,
  allowed_image_inspection: null,
  allowed_adjustment: null,
  allowed_effect: null,
  allowed_selection: null,
  allowed_layer_stack: null,
  allowed_layer_mask: null,
  allowed_export_request: null,
  allowed_raster_transform: null,
  allowed_layer_transform: null,
  allowed_revert_last_agent_change: null,
  allowed_recipe_action: null,
  allowed_reversible_recipe: null,
  completion: null,
  capability_gap: 'policy-hint-unsupported-tool',
  malformed_call: 'policy-hint-malformed-call',
  unsupported_tool: 'policy-hint-unsupported-tool',
  provider_authority_forbidden: 'policy-hint-authority-not-accepted',
  narration_not_authority: 'policy-hint-authority-not-accepted',
  document_required: 'policy-hint-document-required',
  stale_document: 'policy-hint-stale-state',
  stale_revision: 'policy-hint-stale-state',
  recipe_invalid: 'policy-hint-recipe-invalid',
  recipe_noop: 'policy-hint-recipe-invalid',
  recipe_too_long: 'policy-hint-recipe-invalid',
  recipe_disallowed_step: 'policy-hint-recipe-invalid',
  recipe_goal_unproven: 'policy-hint-goal-unproven',
  whole_image_scope_unavailable: 'policy-hint-whole-image-scope-unavailable',
  layer_goal_unproven: 'policy-hint-goal-unproven',
  adjustment_goal_unproven: 'policy-hint-goal-unproven',
  adjustment_target_unavailable: 'policy-hint-target-unavailable',
  effect_goal_unproven: 'policy-hint-goal-unproven',
  effect_target_unavailable: 'policy-hint-target-unavailable',
  selection_goal_unproven: 'policy-hint-goal-unproven',
  selection_target_unavailable: 'policy-hint-target-unavailable',
  layer_stack_goal_unproven: 'policy-hint-goal-unproven',
  layer_stack_target_unavailable: 'policy-hint-target-unavailable',
  layer_mask_target_unavailable: 'policy-hint-target-unavailable',
  layer_mask_goal_unproven: 'policy-hint-goal-unproven',
  raster_transform_goal_unproven: 'policy-hint-goal-unproven',
  raster_transform_target_unavailable: 'policy-hint-target-unavailable',
  transform_goal_unproven: 'policy-hint-goal-unproven',
  transform_target_unavailable: 'policy-hint-target-unavailable',
  revert_goal_unproven: 'policy-hint-goal-unproven',
  recipe_action_goal_unproven: 'policy-hint-goal-unproven',
  recipe_action_target_unavailable: 'policy-hint-target-unavailable',
  local_region_review_required: 'policy-hint-review-required',
  visual_check_required: 'policy-hint-visual-check-required',
  receipt_document_mismatch: 'policy-hint-receipt-mismatch',
  receipt_revision_mismatch: 'policy-hint-receipt-mismatch',
  receipt_mutation_unproven: 'policy-hint-receipt-mismatch',
  receipt_read_not_mutation: 'policy-hint-receipt-mismatch',
});

/** The codes that may legally appear in `policyFeedback.code`, sorted for determinism. */
export const AGENT_POLICY_FEEDBACK_CODES_V1: readonly AgentExecutionPolicyCode[] = Object.freeze(
  (Object.keys(AGENT_POLICY_FEEDBACK_HINTS_V1) as AgentExecutionPolicyCode[])
    .filter((code) => AGENT_POLICY_FEEDBACK_HINTS_V1[code] !== null)
    .sort(),
);

/** Resolves the pinned hint id for a policy code; null when the code never produces feedback. */
export function agentPolicyFeedbackHintForCodeV1(code: unknown): AgentPolicyFeedbackHintIdV1 | null {
  if (typeof code !== 'string' || !Object.prototype.hasOwnProperty.call(AGENT_POLICY_FEEDBACK_HINTS_V1, code)) return null;
  return AGENT_POLICY_FEEDBACK_HINTS_V1[code as AgentExecutionPolicyCode];
}
