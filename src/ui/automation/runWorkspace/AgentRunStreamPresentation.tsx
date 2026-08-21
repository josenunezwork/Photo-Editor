import type { AgentRunSourceV1 } from '@/lib/automation/agent/agentLocalPlanner';

import type { PreparedPreview } from './types';

export interface AgentRunPreviewSummaryProps {
  readonly renderedPreview: Pick<PreparedPreview, 'dataUrl' | 'input'>;
}

/** The exact preview image and its encoded-dimensions caption. */
export function AgentRunPreviewSummary({
  renderedPreview,
}: AgentRunPreviewSummaryProps) {
  return (
    <>
      <img
        alt="Exact reviewed Agent Run preview"
        className="mt-2 max-h-44 w-full rounded border border-border bg-canvas object-contain"
        src={renderedPreview.dataUrl}
      />
      <p className="mt-1 text-[10px] leading-4 text-muted">
        Encoded preview:{' '}
        <span className="whitespace-nowrap">
          {renderedPreview.input.width} × {renderedPreview.input.height} px
        </span>
        . Inspect the full canvas at 100% for fine artifacts.
      </p>
    </>
  );
}

export interface AgentRunPrimaryActionDetailProps {
  readonly pendingPlanReview: boolean;
  readonly pendingProposalReview: boolean;
  readonly providerShortLabel: string;
  readonly rendererRecoveryRequired: boolean;
  readonly runSource: AgentRunSourceV1;
}

/** The explanation immediately beneath the current primary run action. */
export function AgentRunPrimaryActionDetail({
  pendingPlanReview,
  pendingProposalReview,
  providerShortLabel,
  rendererRecoveryRequired,
  runSource,
}: AgentRunPrimaryActionDetailProps) {
  return !rendererRecoveryRequired ? (
    <p
      className="mt-1 text-[10px] leading-4 text-muted"
      id="agent-run-run-detail"
    >
      {pendingPlanReview
        ? runSource === 'local-planner'
          ? 'The reviewed plan is waiting in the Decision region below. Approve or decline it there before this local planner turn can continue.'
          : 'The reviewed plan is waiting in the Decision region below. Approve or decline it there before this ' +
            providerShortLabel +
            ' turn can continue.'
        : pendingProposalReview
          ? runSource === 'local-planner'
            ? 'The exact proposal is waiting in the Decision region below. Approve or revise it there before this local planner turn can continue.'
            : 'The exact proposal is waiting in the Decision region below. Approve or revise it there before this ' +
              providerShortLabel +
              ' turn can continue.'
          : runSource === 'local-planner'
            ? 'After the local review above, Agent Run presents each proposed mutation for explicit local approval. An approved reversible edit then pauses at Applied — Review Result.'
            : 'After preview-transfer consent, Agent Run presents each proposed mutation for explicit local approval. An approved reversible edit then pauses at Applied — Review Result.'}
    </p>
  ) : null;
}
