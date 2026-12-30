import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';

import type { AgentSetLayerPropertiesMutationPlanV1 } from '@/lib/automation/agent/agentDocumentGraph';

export function agentLayerPropertiesAfterPlanV1(layer: Layer, plan: AgentSetLayerPropertiesMutationPlanV1): Layer {
  return {
    ...layer,
    ...(plan.visible !== undefined ? { visible: plan.visible } : {}),
    ...(plan.opacity !== undefined ? { opacity: plan.opacity } : {}),
    ...(plan.blendMode !== undefined ? { blendMode: plan.blendMode } : {}),
  };
}

export function agentLayerPropertiesCanApplyPlanV1(layer: Layer, plan: AgentSetLayerPropertiesMutationPlanV1): boolean {
  if (plan.blendMode === undefined) return true;
  return layer.type !== 'adjustment' && !(plan.blendMode === 'pass-through' && layer.type !== 'group');
}

/**
 * Returns the source document unchanged when the plan is a no-op; the exact
 * executor turns that referential identity into its `no-op` rejection, and the
 * preview mapper turns it into the same refusal without executing anything.
 */
export function agentLayerPropertiesAfterDocumentV1(before: Document, plan: AgentSetLayerPropertiesMutationPlanV1): Document | null {
  const layer = findLayerById(before.layers, plan.layerId);
  if (!layer || !agentLayerPropertiesCanApplyPlanV1(layer, plan)) return null;
  const nextLayer = agentLayerPropertiesAfterPlanV1(layer, plan);
  if (
    nextLayer.visible === layer.visible
    && nextLayer.opacity === layer.opacity
    && nextLayer.blendMode === layer.blendMode
  ) return before;

  // These fields cannot alter hierarchy/clipping invariants.  Keep the source
  // The exact executor publishes exactly one new revision.
  return { ...before, layers: before.layers.map((candidate) => candidate.id === layer.id ? nextLayer : candidate) };
}
