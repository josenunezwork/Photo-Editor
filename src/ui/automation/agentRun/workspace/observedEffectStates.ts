import type { AgentDocumentGraphV1 } from '@/lib/automation/agent/agentDocumentGraph';
import type { AgentObservedEffectStateV1 } from '@/lib/automation/agent/agentExecutionPolicy';
import type { Document as EditorDocument } from '@/model/Document';

/**
 * Binds a toggle to the current local effect state without giving the provider
 * local IDs, names, or an opportunity to choose the state it claims to alter.
 * The opaque graph is the sole source for handles; the document supplies only
 * the matching enabled bit. Any mismatch is an unavailable local witness.
 */
export function observedEffectStatesForPolicy(
  document: EditorDocument,
  graph: AgentDocumentGraphV1 | null | undefined,
): readonly AgentObservedEffectStateV1[] | null {
  if (
    !graph ||
    graph.document.revision !== document.revision ||
    graph.layers.length !== document.layers.length
  )
    return null;
  const states: AgentObservedEffectStateV1[] = [];
  for (
    let layerIndex = 0;
    layerIndex < document.layers.length;
    layerIndex += 1
  ) {
    const layer = document.layers[layerIndex];
    const graphLayer = graph.layers[layerIndex];
    if (
      !layer ||
      !graphLayer ||
      graphLayer.handle !== `layer-${layerIndex + 1}` ||
      graphLayer.effectTypes.length !== layer.effects.length
    )
      return null;
    for (
      let effectIndex = 0;
      effectIndex < layer.effects.length;
      effectIndex += 1
    ) {
      const effect = layer.effects[effectIndex];
      if (
        !effect ||
        graphLayer.effectTypes[effectIndex] !== effect.type ||
        typeof effect.enabled !== 'boolean'
      )
        return null;
      states.push(
        Object.freeze({
          documentId: document.id,
          revision: document.revision,
          layer: graphLayer.handle,
          effectIndex,
          op: effect.type as AgentObservedEffectStateV1['op'],
          enabled: effect.enabled,
        }),
      );
    }
  }
  return Object.freeze(states);
}
