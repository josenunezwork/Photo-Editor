import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { AgentCheckpointDiffResultV1 } from '@/lib/automation/agent/agentObservationContractV2';
import { parseCreativeCritiqueReplyV1 } from '@/lib/automation/agent/creative/creativeCandidateProposal';
import type { CreativeCritiqueRequestV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';

/** Independent evidence channels. Neither can approve, repair, keep, or undo. */
export async function evaluateCreativePlannerCritiqueV1(
  request: CreativeCritiqueRequestV1, rawReply: unknown,
  before: AgentImageInspectionV1 | null, after: AgentImageInspectionV1 | null, diff: AgentCheckpointDiffResultV1 | null,
  isCurrent: (request: CreativeCritiqueRequestV1) => boolean,
) {
  const { evaluateAgentEditCriticsV1 } = await import('@/lib/automation/agent/agentEditCritic');
  let current = false;
  try { current = isCurrent(request); } catch { /* A failed live witness is not current evidence. */ }
  const reply = current ? parseCreativeCritiqueReplyV1(rawReply, request) : null;
  return Object.freeze({
    measurements: evaluateAgentEditCriticsV1(current ? before : null, current ? after : null, current ? diff : null),
    goalJudgments: reply?.judgments ?? Object.freeze([]),
    judgmentStatus: reply ? 'advisory' as const : 'unavailable' as const,
    requestId: request.requestId,
  });
}
