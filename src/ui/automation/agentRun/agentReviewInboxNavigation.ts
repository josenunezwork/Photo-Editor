import type { AgentReviewInboxDestinationV1 } from '@/lib/automation/agent/review/agentReviewInbox';

/**
 * Opens the existing decision-owning surface before asking the guarded Project
 * Hub state to close. Navigation itself creates no decision and grants nothing.
 */
export function openAgentReviewInboxDestination(
  destination: AgentReviewInboxDestinationV1,
  openWorkspace: () => void,
  openJobsAttention: () => void,
  leaveHub: () => void,
): void {
  if (destination.kind === 'automation-jobs-attention') {
    openJobsAttention();
    leaveHub();
    return;
  }

  openWorkspace();
  leaveHub();
}
