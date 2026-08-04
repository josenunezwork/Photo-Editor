import type { AgentOperationClassV1 } from "@/lib/automation/agent/agentOperationAllowlist";
import {
  INTERACTIVE_ACTION_BY_CAPABILITY,
  type OutcomeActionProjectionIdV1,
  type OutcomeEffect,
} from "@/lib/automation/project/memory";

/**
 * One outcome-memory projection per mutation-capable tool. The capability id
 * is the closed ADR 0010 operation class; the interactive action projection
 * is derived from the memory layer's own capability→action map instead of
 * being restated per tool.
 */
export function outcomeToolProjection(
  capabilityId: AgentOperationClassV1,
  effect: OutcomeEffect,
): Readonly<{
  capabilityId: AgentOperationClassV1;
  action: OutcomeActionProjectionIdV1;
  effect: OutcomeEffect;
}> {
  return Object.freeze({
    capabilityId,
    action: INTERACTIVE_ACTION_BY_CAPABILITY[capabilityId],
    effect,
  });
}

export const OUTCOME_TOOL_MAP: Readonly<
  Record<string, ReturnType<typeof outcomeToolProjection>>
> = Object.freeze({
  "gimpshop.set_layer_properties": outcomeToolProjection(
    "layer-properties",
    "layer-properties",
  ),
  "gimpshop.manage_effect": outcomeToolProjection(
    "non-destructive-effects",
    "color",
  ),
  "gimpshop.add_adjustment": outcomeToolProjection(
    "non-destructive-effects",
    "color",
  ),
  "gimpshop.manage_selection": outcomeToolProjection(
    "selection-algebra",
    "composite",
  ),
  "gimpshop.manage_layer_stack": outcomeToolProjection(
    "layer-stack",
    "layer-properties",
  ),
  "gimpshop.transform_layer": outcomeToolProjection(
    "layer-transform",
    "composite",
  ),
  "gimpshop.resize_canvas": outcomeToolProjection("canvas-size", "composite"),
  "gimpshop.apply_portable_look": outcomeToolProjection(
    "portable-looks",
    "color",
  ),
  "gimpshop.add_text_layer": outcomeToolProjection("text-creation", "composite"),
});
