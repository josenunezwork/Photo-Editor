import type { AgentRunSourceV1 } from '@/lib/automation/agent/agentLocalPlanner';

import { formatDurationMs } from './runDurationFormat';
import type { AgentRunWaitEstimateV1 } from './runWaitEstimate';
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

export interface AgentRunWaitEstimateProps {
  readonly estimate: AgentRunWaitEstimateV1 | null;
}

/**
 * AX12 — how long this turn has waited, beside what waiting has cost before.
 *
 * Honesty constraints, all deliberate: every figure is a duration measured on
 * this device in this session ("in this session" is rendered, not implied);
 * there is no countdown, no percentage, and no future tense, because the app
 * cannot observe provider-side progress; and the deadline sentence carries
 * `docs/AUTOMATION.md`'s full meaning — the 45-second limit is client-side
 * cancellation and local settlement only, so it is stated as stopping this
 * browser's waiting, never as stopping provider work or billing. A first turn
 * has no samples and gets no invented number: only its own elapsed figure.
 */
export function AgentRunWaitEstimate({ estimate }: AgentRunWaitEstimateProps) {
  if (!estimate) return null;
  return (
    <p
      className="numeric mt-1 text-[10px] leading-4 text-muted"
      data-testid="agent-run-wait-estimate"
    >
      {estimate.typicalMs === null ? (
        <>
          {formatDurationMs(estimate.inFlightMs)} so far. This session has no
          earlier turn to compare it with.
        </>
      ) : (
        <>
          Usually about {formatDurationMs(estimate.typicalMs)} in this session
          ({estimate.sampleCount}{' '}
          {estimate.sampleCount === 1 ? 'turn' : 'turns'} so far).{' '}
          {formatDurationMs(estimate.inFlightMs)} on this one.
          {estimate.kind === 'longer-than-typical' ? (
            <>
              {' '}
              This turn stops on this device if nothing arrives within its
              45-second limit. That stops this browser waiting; it cannot stop
              work already started at the provider.
            </>
          ) : null}
        </>
      )}
    </p>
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
