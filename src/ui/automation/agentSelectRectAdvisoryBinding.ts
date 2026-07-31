import type { AgentSelectRectProposalV2 } from "@/lib/automation/agent/agentObservationContractV2";
import type { Document as EditorDocument } from "@/model/Document";

/**
 * A display-only V2 rectangle is useful only while it still describes the
 * exact Agent Run response, preview, and document that produced it. This
 * binding deliberately has no selection, mask, treatment, or execution
 * authority.
 */
export interface AgentSelectRectAdvisoryBindingV2 {
  readonly proposal: AgentSelectRectProposalV2;
  readonly document: EditorDocument;
  readonly documentId: string;
  readonly revision: number;
  readonly width: number;
  readonly height: number;
  readonly observationDigest: string;
  readonly previewDigest: string | null;
  readonly previewGeneration: number;
  readonly runId: string;
  readonly goal: string;
  readonly actionId: string;
  readonly actionDigest: string;
}

export interface AgentSelectRectAdvisoryLiveContextV2 {
  readonly document: EditorDocument | null;
  readonly runId: string | null;
  readonly runGoal: string | null;
  readonly visibleGoal: string;
  readonly actionId: string | null;
  readonly actionDigest: string | null;
  readonly observationDigest: string | null;
  readonly previewDigest: string | null;
  readonly previewGeneration: number | null;
}

export function createAgentSelectRectAdvisoryBindingV2(
  value: AgentSelectRectAdvisoryBindingV2,
): AgentSelectRectAdvisoryBindingV2 {
  return Object.freeze({
    ...value,
    proposal: Object.freeze({
      ...value.proposal,
      rect: Object.freeze({ ...value.proposal.rect }),
    }),
  });
}

/** Returns the advisory only when every response and local identity fence holds. */
export function resolveAgentSelectRectAdvisoryBindingV2(
  binding: AgentSelectRectAdvisoryBindingV2 | null,
  live: AgentSelectRectAdvisoryLiveContextV2,
): AgentSelectRectAdvisoryBindingV2 | null {
  if (!binding || !live.document) return null;
  const document = live.document;
  return binding.document === document &&
    binding.documentId === document.id &&
    binding.revision === document.revision &&
    binding.width === document.width &&
    binding.height === document.height &&
    binding.runId === live.runId &&
    binding.goal === live.runGoal &&
    binding.goal === live.visibleGoal.trim() &&
    binding.actionId === live.actionId &&
    binding.actionDigest === live.actionDigest &&
    binding.observationDigest === live.observationDigest &&
    binding.previewDigest === live.previewDigest &&
    binding.previewGeneration === live.previewGeneration
    ? binding
    : null;
}
