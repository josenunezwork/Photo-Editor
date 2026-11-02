/**
 * ADR 0032 §3: cap raised 14 → 20. 14 was sized for keyword-filtered subsets
 * (five always-present declarations plus nine goal-routed actions) and would
 * force silent truncation of the fixed set below, which lands at 17 after
 * consolidation — 18 with the turn-one ADR 0013 plan declaration. 20 covers
 * that with two slots of slack and stays a hard guard: a future tool addition
 * that would exceed it must revisit ADR 0032 rather than trim the set ad hoc.
 * (The live provider accepted the full 17-declaration payload in IMP41's
 * proxy verification; the old "14-declaration complexity boundary" belonged
 * to a larger, union-heavy schema surface since flattened.)
 */
export const MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20;
/** One initial responder request plus at most one corrective request. */
export const MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1 = 2;
export const AGENT_PROVIDER_FIXED_DECLARATION_NAMES_V1 = Object.freeze([
  'gimpshop_inspect_image', 'gimpshop_apply_photo_action', 'gimpshop_set_layer_properties',
  'gimpshop_add_adjustment', 'gimpshop_transform_layer', 'gimpshop_revert_last_agent_change',
  'gimpshop_resize_canvas', 'gimpshop_apply_portable_look', 'gimpshop_add_text_layer',
  'gimpshop_update_text_content',
  'gimpshop_manage_effect', 'gimpshop_manage_selection', 'gimpshop_manage_layer_stack',
  'gimpshop_manage_layer_mask', 'gimpshop_request_export', 'gimpshop_request_agent_review',
  'gimpshop_finish_agent_run', 'gimpshop_report_agent_capability_gap',
] as const);
/** The test-locked fixed tool catalog must leave one slot for Plan Mode. */
export function agentProviderTurnPlanDeclarationFitsV1(): boolean {
  return AGENT_PROVIDER_FIXED_DECLARATION_NAMES_V1.length + 1 <= MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1;
}
