/** Lean declaration-cap manifest for UI admission, checked against real tools in provider tests. */
export const MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20;
/** One initial responder request plus at most one corrective request. */
export const MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1 = 2;
export const AGENT_PROVIDER_FIXED_DECLARATION_NAMES_V1 = Object.freeze([
  'gimpshop_inspect_image', 'gimpshop_apply_photo_action', 'gimpshop_set_layer_properties',
  'gimpshop_add_adjustment', 'gimpshop_transform_layer', 'gimpshop_revert_last_agent_change',
  'gimpshop_resize_canvas', 'gimpshop_apply_portable_look', 'gimpshop_add_text_layer',
  'gimpshop_manage_effect', 'gimpshop_manage_selection', 'gimpshop_manage_layer_stack',
  'gimpshop_manage_layer_mask', 'gimpshop_request_export', 'gimpshop_request_agent_review',
  'gimpshop_finish_agent_run', 'gimpshop_report_agent_capability_gap',
] as const);
export function agentProviderTurnPlanDeclarationFitsV1(): boolean {
  return AGENT_PROVIDER_FIXED_DECLARATION_NAMES_V1.length + 1 <= MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1;
}
