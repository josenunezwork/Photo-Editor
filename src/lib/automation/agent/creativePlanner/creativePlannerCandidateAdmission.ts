import { parseCreativeCandidateProposalV1 } from '@/lib/automation/agent/creative/creativeCandidateProposal';
import type { CreativePlanningRequestV1, CreativePlanningResultV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';

/** Structural alternatives are provisional until the actual renders are compared. */
export function admitCreativePlannerCandidatesV1(input: unknown, request: CreativePlanningRequestV1): CreativePlanningResultV1 {
  const proposal = parseCreativeCandidateProposalV1(input, request);
  if (!proposal) return Object.freeze({ code: 'refused', reason: 'invalid-response' });
  if (request.mode === 'initial' && (proposal.candidates.length < 2 || new Set(proposal.candidates.map((candidate) => candidate.templateId)).size < 2)) {
    return Object.freeze({ code: 'refused', reason: 'insufficient-alternatives' });
  }
  return Object.freeze({ code: 'proposed', proposal });
}
