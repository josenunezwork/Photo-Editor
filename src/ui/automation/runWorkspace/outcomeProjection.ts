import type { AgentOperationClassV1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import {
  INTERACTIVE_ACTION_BY_CAPABILITY,
  type OutcomeExemplarV1,
  type OutcomeActionProjectionIdV1,
  type OutcomeEffect,
} from '@/lib/automation/project/memory';
import type { AgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';

/**
 * One outcome-memory projection per mutation-capable tool. The capability id
 * is the closed ADR 0010 operation class; the interactive action projection
 * is derived from the memory layer's own capability→action map instead of
 * being restated per tool.
 */
function outcomeToolProjection(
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
  'gimpshop.set_layer_properties': outcomeToolProjection(
    'layer-properties',
    'layer-properties',
  ),
  'gimpshop.manage_effect': outcomeToolProjection(
    'non-destructive-effects',
    'color',
  ),
  'gimpshop.add_adjustment': outcomeToolProjection(
    'non-destructive-effects',
    'color',
  ),
  'gimpshop.manage_selection': outcomeToolProjection(
    'selection-algebra',
    'composite',
  ),
  'gimpshop.manage_layer_stack': outcomeToolProjection(
    'layer-stack',
    'layer-properties',
  ),
  'gimpshop.transform_layer': outcomeToolProjection(
    'layer-transform',
    'composite',
  ),
  'gimpshop.transform_raster_layer': outcomeToolProjection(
    'raster-layer-flip',
    'composite',
  ),
  'gimpshop.resize_canvas': outcomeToolProjection('canvas-size', 'composite'),
  'gimpshop.apply_portable_look': outcomeToolProjection(
    'portable-looks',
    'color',
  ),
  'gimpshop.add_text_layer': outcomeToolProjection('text-creation', 'composite'),
});

export interface ProposalOutcomeMemoryQueryV1 {
  readonly capabilityId: AgentOperationClassV1;
  readonly action: OutcomeActionProjectionIdV1;
}

/** Presentation-only copy. It intentionally has no provenance or outcome data. */
export interface ProposalOutcomeMemoryPresentationV1 {
  readonly heading: 'Kept before on this device';
  readonly body: 'You previously chose to keep this kind of reviewed local change. This example does not approve, alter, or run the current proposal.';
}

const OUTCOME_MEMORY_PRESENTATION: ProposalOutcomeMemoryPresentationV1 = Object.freeze({
  heading: 'Kept before on this device',
  body: 'You previously chose to keep this kind of reviewed local change. This example does not approve, alter, or run the current proposal.',
});

/** Only a mapped mutation proposal can ask the local memory read boundary. */
export function proposalOutcomeMemoryQueryV1(
  proposal: AgentProposalV1,
): ProposalOutcomeMemoryQueryV1 | null {
  if (proposal.kind !== 'tool-call') return null;
  const mapped = OUTCOME_TOOL_MAP[proposal.tool];
  return mapped
    ? Object.freeze({ capabilityId: mapped.capabilityId, action: mapped.action })
    : null;
}

/** Exact closed capability/action match; procedure-skill exemplars never match. */
export function outcomeExemplarMatchesProposalMemoryV1(
  exemplar: OutcomeExemplarV1,
  query: ProposalOutcomeMemoryQueryV1,
): boolean {
  return exemplar.lineage.kind === 'interactive-agent-run-v1'
    && exemplar.lineage.capabilityId === query.capabilityId
    && exemplar.actionProjection.action === query.action;
}

/** Returns one deliberately data-free note only for the newest verified match. */
export function proposalOutcomeMemoryPresentationV1(
  query: ProposalOutcomeMemoryQueryV1 | null,
  exemplars: readonly OutcomeExemplarV1[],
): ProposalOutcomeMemoryPresentationV1 | null {
  return query && exemplars[0] && outcomeExemplarMatchesProposalMemoryV1(exemplars[0], query)
    ? OUTCOME_MEMORY_PRESENTATION
    : null;
}
