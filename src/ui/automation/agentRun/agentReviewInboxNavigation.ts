import type { AgentReviewInboxDestinationV1 } from '@/lib/automation/agent/review/agentReviewInbox';

/**
 * Opens the existing decision-owning surface before asking the guarded Project
 * Hub state to close. Navigation itself creates no decision and grants nothing.
 *
 * `openJobsCritic` is deliberately a separate required handler rather than a
 * fallback onto `openJobsAttention`: a pixel-check summary is not waiting work,
 * and routing it through the Needs Attention path would say it is.
 */
export function openAgentReviewInboxDestination(
  destination: AgentReviewInboxDestinationV1,
  openWorkspace: () => void,
  openJobsAttention: (jobId: string) => void,
  leaveHub: () => void,
  openJobsCritic: (jobId: string) => void,
): void {
  if (destination.kind === 'automation-jobs-attention') {
    openJobsAttention(destination.jobId);
    leaveHub();
    return;
  }

  if (destination.kind === 'automation-jobs-critic') {
    openJobsCritic(destination.jobId);
    leaveHub();
    return;
  }

  openWorkspace();
  leaveHub();
}
