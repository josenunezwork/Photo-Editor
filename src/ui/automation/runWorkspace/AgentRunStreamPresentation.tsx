import type { ReactNode } from 'react';

import type { AgentRunSourceV1 } from '@/lib/automation/agent/agentLocalPlanner';

import { formatDurationMs } from './runDurationFormat';
import type { AgentRunFailureStoryV1 } from './runFailureStory';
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

export interface AgentRunFailureStoryProps {
  readonly onClear: () => void;
  readonly onPrepare: () => void;
  /**
   * Park is AX9's (`ax9-park-and-resume.md`). This named slot is where its
   * control mounts when it lands; AX12 ships it empty.
   */
  readonly parkSlot?: ReactNode;
  readonly story: AgentRunFailureStoryV1 | null;
}

/**
 * AX12 — a mechanical failure, told as a story: the pinned status sentence
 * verbatim, where the document stands, what a retry costs, and the two
 * controls the operator already had — reached here through one more
 * affordance, not a new code path. Retry never re-consents: preparing a fresh
 * exact preview lands the operator back on the consent gate exactly as the
 * primary action does today.
 */
export function AgentRunFailureStory({
  onClear,
  onPrepare,
  parkSlot,
  story,
}: AgentRunFailureStoryProps) {
  if (!story) return null;
  return (
    <section
      aria-label="What happened, and what trying again costs"
      className="mt-2 rounded border border-border border-l-2 border-l-danger bg-panel p-2"
      data-agent-run-failure-kind={story.kind}
      data-testid="agent-run-failure-story"
    >
      <p className="text-[12px] leading-5 text-primary">{story.what}</p>
      <p className="mt-1 text-[11px] leading-4 text-secondary">
        {story.documentState} {story.retryCost}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-1">
        <button
          className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          data-testid="agent-run-failure-retry"
          disabled={!story.canRetry}
          onClick={onPrepare}
          type="button"
        >
          Prepare A New Exact Preview
        </button>
        <button
          className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover"
          data-testid="agent-run-failure-clear"
          onClick={onClear}
          type="button"
        >
          Clear Run & Receipts
        </button>
      </div>
      {parkSlot ?? null}
    </section>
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
