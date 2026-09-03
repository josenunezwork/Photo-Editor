import {
  parseAgentSelectRectProposalV2,
  type AgentDocumentPixelRectV2,
  type AgentSelectRectProposalV2,
} from '@/lib/automation/agent/agentObservationContractV2';

/** A spatial rectangle is evidence for a human review surface, never a mask. */
export interface AgentLocalRegionReviewV2 {
  readonly kind: 'local-region-review';
  readonly reasonCode: 'human-choice-required';
  readonly rect: AgentDocumentPixelRectV2;
  readonly selectionMutation: false;
}

export function dispatchAgentSelectRectProposalV2(
  value: unknown,
  bounds: Readonly<{ width: number; height: number }>,
): AgentLocalRegionReviewV2 | null {
  const proposal: AgentSelectRectProposalV2 | null = parseAgentSelectRectProposalV2(value, bounds);
  if (!proposal) return null;
  return Object.freeze({
    kind: 'local-region-review', reasonCode: 'human-choice-required',
    rect: Object.freeze({ ...proposal.rect }), selectionMutation: false,
  });
}
