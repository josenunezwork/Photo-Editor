import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';

import { AGENT_PROVIDER_TIMEOUT_BOUNDARY_COPY } from '@/ui/automation/agentRun/workspace/copy';
import { formatDurationMs } from './runDurationFormat';
import type { AgentRunFailureStoryV1 } from './runFailureStory';
import {
  AGENT_RUN_FAILURE_RETRY_COST_ID,
  AGENT_RUN_STREAM_COPY,
} from './agentRunStreamCopy';
import type { AgentRunWaitEstimateV1 } from './runWaitEstimate';
import type { PreparedPreview } from '@/ui/automation/agentRun/workspace/types';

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
              {AGENT_PROVIDER_TIMEOUT_BOUNDARY_COPY}
            </>
          ) : null}
        </>
      )}
    </p>
  );
}

export interface AgentRunFailureStoryProps {
  readonly story: AgentRunFailureStoryV1 | null;
}

/**
 * AX12 — a mechanical failure, told as a story: the pinned status sentence
 * verbatim, where the document stands, and what a retry costs. The standard
 * stream controls remain the only action row, so a failure cannot create a
 * second Prepare/Clear pair or suggest continuation.
 */
export function AgentRunFailureStory({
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
      <dl className="grid gap-1 text-[11px] leading-4 text-secondary">
        <div><dt className="inline font-medium text-primary">{AGENT_RUN_STREAM_COPY.whatHappened}</dt> <dd className="inline">{story.what}</dd></div>
        <div><dt className="inline font-medium text-primary">{AGENT_RUN_STREAM_COPY.document}</dt> <dd className="inline">{story.documentState}</dd></div>
        <div><dt className="inline font-medium text-primary">{AGENT_RUN_STREAM_COPY.tryAgain}</dt> <dd className="inline" id={AGENT_RUN_FAILURE_RETRY_COST_ID}>{story.retryCost}</dd></div>
      </dl>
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
