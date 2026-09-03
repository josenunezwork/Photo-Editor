import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';

import type { AgentSetLayerPropertiesMutationPlanV1 } from '@/lib/automation/agent/agentDocumentGraph';

/**
 * The store-free `set-layer-properties` after-shape, extracted verbatim from
 * `agentLayerExecution.ts` so the checked executor and the review-time canvas
 * preview derive the same `Document` from the same mutation plan.
 *
 * Unlike the effect and adjustment families this one invents no locked-layer or
 * active-selection rejection: its refusals are the blend-semantic and no-op
 * rules below and nothing else.
 */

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
