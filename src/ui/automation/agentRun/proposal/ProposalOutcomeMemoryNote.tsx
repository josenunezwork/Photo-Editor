import type { ProposalOutcomeMemoryPresentationV1 } from '@/ui/automation/agentRun/workspace/outcomeProjection';

/**
 * A deliberately inert reminder. It carries no provenance, no outcome claim,
 * and no affordance: the current proposal remains independently reviewed.
 */
export function ProposalOutcomeMemoryNote({
  presentation,
}: {
  presentation: ProposalOutcomeMemoryPresentationV1 | null;
}) {
  if (!presentation) return null;
  return (
    <div
      className="mt-2 rounded border border-border bg-panel p-2"
      data-testid="proposal-outcome-memory-note"
      role="note"
    >
      <h3 className="text-[11px] font-medium text-primary">{presentation.heading}</h3>
      <p className="mt-1 text-[11px] leading-4 text-secondary">{presentation.body}</p>
    </div>
  );
}
