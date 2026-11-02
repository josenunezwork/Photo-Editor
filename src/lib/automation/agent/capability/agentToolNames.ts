/**
 * The closed set of Agent Run tool names, kept in a near-leaf module.
 *
 * `agentToolSurface.ts` holds the per-tool *facts* (parsers, side effects,
 * capability classes) and therefore statically imports every per-tool contract
 * module plus the engine op registry. Consumers outside the Agent Run surface —
 * the durable interactive-run checkpoint validator in `project/jobs/` — need
 * only the name tuple, and reaching it through the surface pinned the whole
 * per-tool parser graph into the install-precached automation chunks.
 *
 * This module is the single definition; `agentToolSurface.ts` re-exports it, so
 * every existing importer keeps working and no second list exists.
 */

import { AGENT_RASTER_TRANSFORM_TOOL_V1 } from '@/lib/automation/agent/agentRasterTransform';

export const AGENT_TOOL_NAMES = [
  'gimpshop.get_status',
  'gimpshop.inspect_image',
  'gimpshop.inspect_rect',
  'gimpshop.validate_recipe',
  'gimpshop.apply_recipe',
  'gimpshop.set_layer_properties',
  'gimpshop.add_adjustment',
  'gimpshop.transform_layer',
  'gimpshop.revert_last_agent_change',
  'gimpshop.resize_canvas',
  'gimpshop.apply_portable_look',
  'gimpshop.add_text_layer',
  'gimpshop.update_text_content',
  'gimpshop.manage_effect',
  'gimpshop.manage_selection',
  'gimpshop.manage_layer_stack',
  'gimpshop.manage_layer_mask',
  AGENT_RASTER_TRANSFORM_TOOL_V1,
  'gimpshop.request_export',
] as const;
export type AgentToolNameV1 = typeof AGENT_TOOL_NAMES[number];
