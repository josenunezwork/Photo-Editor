import type { MutableRefObject } from 'react';

import { Pause, Play, Square } from 'lucide-react';

import type { AgentConversationInputV1 } from '@/lib/automation/agent/run/agentConversation';
import type { AgentAuthorityProfileId } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import type { AgentRunContinuationSeedV1 } from '@/lib/automation/agent/run/agentRunContinuation';
import type { AgentSegmentHandoffV1 } from '@/lib/automation/agent/run/agentSegmentTrain';
import type { AgentDocumentPixelRectV2 } from '@/lib/automation/agent/agentObservationContractV2';
import type {
  AgentRunBudgetV1,
  AgentTurnStreamStageV1,
} from '@/lib/automation/agent/agentRunProtocol';
import type { AgentRunTelemetryLiveViewV1 } from '@/lib/automation/agent/run/agentRunTelemetry';

import { agentPreviewConsentPartsSentenceV1 } from './agentPreviewConsent';
import { useAgentRunCore } from './agentRunCoreContext';
import { AgentRunBudgetHud } from './AgentRunBudgetHud';
import { AgentRunRegion } from './AgentRunRegion';
import {
  AgentRunFailureStory,
  AgentRunPreviewSummary,
  AgentRunPrimaryActionDetail,
} from './AgentRunStreamPresentation';
import { agentRunFailureStoryV1 } from './runFailureStory';
import {
  AGENT_RUN_FAILURE_RETRY_COST_ID,
  AGENT_RUN_STREAM_COPY,
} from './agentRunStreamCopy';
import { AgentRunStatusPanel } from './AgentRunStatusPanel';
import {
  AGENT_CLEAR_RUN_RECEIPTS_AUTHORITY_COPY,
  AGENT_RUN_HOSTED_TRANSFER_COPY,
  AGENT_RUN_LOCAL_FINAL_REVIEW_COPY,
  AGENT_RUN_LOCAL_PLANNER_CONSENT_DETAIL_COPY,
  AGENT_RUN_LOCAL_PLANNER_TRANSFER_COPY,
  AGENT_RUN_LOCAL_PREVIEW_USE_COPY,
  AGENT_RUN_SEGMENT_CONSENT_DETAIL_COPY,
  agentRunDirectProviderConsentSentenceV1,
  agentRunDirectProviderTransferSentenceV1,
  agentRunHostedConsentSentenceV1,
  agentRunLocalPlannerConsentSentenceV1,
  agentRunLocalSegmentConsentSentenceV1,
  agentRunProviderConsentDetailSentenceV1,
  agentRunProviderDispatchSentenceV1,
  agentRunProviderSegmentConsentSentenceV1,
  statusMessage,
} from '@/ui/automation/agentRun/workspace/copy';
import { RunContinuationCard } from './RunContinuationCard';
import { agentRunWaitEstimateV1 } from './runWaitEstimate';
import type {
  CompanionState,
  PreparedPreview,
  PreviewTransferState,
  TimelineEntry,
} from '@/ui/automation/agentRun/workspace/types';
import type { AgentVerifyPreviewPartInputV1 } from './verifyPreviewParts';
import { isAgentBrowserProviderSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import { AgentBriefAttachmentConsentDisclosure } from '@/ui/automation/agentBrief/AgentBriefAttachmentStrip';

export interface AgentRunStreamRegionProps {
  readonly activeRunBudget: Readonly<AgentRunBudgetV1>;
  readonly availableContinuationSeed: AgentRunContinuationSeedV1 | null;
  /** AX19 — display-only posture beside the seed; carries no authority. */
  readonly availableSegmentHandoff: AgentSegmentHandoffV1 | null;
  readonly beforePreviewPartRef: MutableRefObject<AgentVerifyPreviewPartInputV1 | null>;
  readonly budgetMeterVisible: boolean;
  readonly canPrepare: boolean;
  readonly canRun: boolean;
  readonly checkCompanion: () => Promise<void>;
  readonly checkpointStatus: string | null;
  /**
   * CR4-window § 11.24 — the acknowledgement of a decision the operator made.
   *
   * It is a SECOND `role="status"` line, beside `checkpointStatus` and never
   * written by the same code. `checkpointStatus` carries the background
   * recovery-checkpoint chatter, and because every Keep's own `addTimeline`
   * receipt re-fires that save, one shared line meant Keep's confirmation was
   * overwritten about 20 ms after it appeared — by a sentence ending "nothing
   * in your document changed", directly after agent edits were settled. ADR
   * 0023's rule is one live region per purpose; this is the second purpose.
   */
  readonly decisionStatus?: string | null;
  readonly companionState: CompanionState;
  readonly consentGenerationRef: MutableRefObject<number | null>;
  readonly consentProfileRef: MutableRefObject<AgentAuthorityProfileId | null>;
  /**
   * CR4 § 3.4 — true only while an ADMITTED Instant child window is live.
   * It suppresses the consent checkbox and its detail line, and nothing else:
   * the transfer sentence, the preview summary, and every provider branch are
   * untouched, and forcing this prop on a non-local locked source cannot hide
   * consent because no grant can exist for that seat.
   */
  readonly admittedInstantChild?: boolean;
  readonly consented: boolean;
  readonly diffHeatmapPartRef: MutableRefObject<AgentVerifyPreviewPartInputV1 | null>;
  /** ADR 0061 — the segment offer's onChange handler; branches on checked. */
  readonly grantSegmentPreviewConsent: (checkboxChecked: boolean) => void;
  readonly latestTimeline: TimelineEntry | null;
  readonly localAiCompanionEnabled: boolean;
  readonly mutations: number;
  readonly pause: () => void;
  readonly pausePending: boolean;
  readonly pendingReviewCropRectRef: MutableRefObject<AgentDocumentPixelRectV2 | null>;
  readonly planConsentGenerationRef: MutableRefObject<number | null>;
  readonly prepareFromButton: () => void;
  readonly previewAuthorityMatches: (
    candidate: PreparedPreview | null,
    requiresConsent: boolean,
  ) => boolean;
  readonly previewPendingRef: MutableRefObject<boolean>;
  readonly previewTransferState: PreviewTransferState;
  readonly primaryActionLabel: string;
  readonly providerRecipientLabel: string;
  readonly readTelemetryElapsedMs: () => number;
  readonly renderedPreview: PreparedPreview | null;
  readonly renderedResultConversation: AgentConversationInputV1 | null;
  readonly revokePlanPreviewConsent: () => void;
  readonly run: () => Promise<void>;
  /** ADR 0061 — the segment grant's per-generation marker, mirroring `planConsentGenerationRef`. */
  readonly segmentConsentGenerationRef: MutableRefObject<number | null>;
  /** ADR 0061 — true only while a segment grant is live for this run. */
  readonly segmentPreviewConsentLive: boolean;
  /** ADR 0061 — the offer's `{n}`, recomputed at render time; `null` hides the offer. */
  readonly segmentPreviewConsentOfferAllowance: number | null;
  readonly setConsented: (consented: boolean) => void;
  readonly startContinuation: () => void;
  readonly stopOrClear: () => void;
  readonly stopRequestedRef: MutableRefObject<boolean>;
  readonly streamStage: AgentTurnStreamStageV1 | null;
  readonly subscribeAgentSaysLive: (
    listener: (text: string | null) => void,
  ) => () => void;
  readonly telemetryLive: AgentRunTelemetryLiveViewV1 | null;
}

export function AgentRunStreamRegion({
  activeRunBudget,
  availableContinuationSeed,
  availableSegmentHandoff,
  beforePreviewPartRef,
  budgetMeterVisible,
  canPrepare,
  canRun,
  checkCompanion,
  checkpointStatus,
  decisionStatus = null,
  companionState,
  consentGenerationRef,
  consentProfileRef,
  admittedInstantChild = false,
  consented,
  diffHeatmapPartRef,
  grantSegmentPreviewConsent,
  latestTimeline,
  localAiCompanionEnabled,
  mutations,
  pause,
  pausePending,
  pendingReviewCropRectRef,
  planConsentGenerationRef,
  prepareFromButton,
  previewAuthorityMatches,
  previewPendingRef,
  previewTransferState,
  primaryActionLabel,
  providerRecipientLabel,
  readTelemetryElapsedMs,
  renderedPreview,
  renderedResultConversation,
  revokePlanPreviewConsent,
  run,
  segmentConsentGenerationRef,
  segmentPreviewConsentLive,
  segmentPreviewConsentOfferAllowance,
  setConsented,
  startContinuation,
  stopOrClear,
  stopRequestedRef,
  streamStage,
  subscribeAgentSaysLive,
  telemetryLive,
}: AgentRunStreamRegionProps) {
  const {
    activeRunSource,
    controllerRef,
    focus,
    pendingPlanReview,
    pendingProposalReview,
    rendererRecoveryRequired,
    runIdRef,
    spatialGoal,
    stage,
    statusCode,
  } = useAgentRunCore();
  const failureStory = controllerRef.current
    ? null
    : agentRunFailureStoryV1({
        canRetry: canPrepare,
        mutations,
        runSource: activeRunSource,
        statusCode,
        turns: telemetryLive?.turns ?? null,
      });
  const previewOnly = renderedPreview !== null && runIdRef.current === null;
  const pendingReview = Boolean(pendingPlanReview || pendingProposalReview);
  return (
    <AgentRunRegion
      region="stream"
      headingRef={focus.bind('streamHeading')}
      summary="Progress, the exact preview, and the live account of each step."
    >
      {decisionStatus ? (
        <p
          className="mt-1 text-[11px] leading-4 text-secondary"
          data-agent-run-decision-status="true"
          role="status"
        >
          {decisionStatus}
        </p>
      ) : null}
      {checkpointStatus ? (
        <p
          className="mt-1 text-[11px] leading-4 text-secondary"
          ref={focus.bind('checkpointStatus')}
          role="status"
          tabIndex={-1}
        >
          {checkpointStatus}
        </p>
      ) : null}
      {availableContinuationSeed ? (
        <RunContinuationCard
          buttonRef={focus.bind('continuationAction')}
          onContinue={startContinuation}
          seed={availableContinuationSeed}
          unservedClauses={availableSegmentHandoff?.unservedClauses ?? null}
        />
      ) : null}
      {budgetMeterVisible && telemetryLive ? (
        <AgentRunBudgetHud
          budget={activeRunBudget}
          readElapsedMs={readTelemetryElapsedMs}
          telemetry={telemetryLive}
        />
      ) : null}
      {!spatialGoal && statusCode !== 'profile-changed-recapture-required' ? (
        <>
          {localAiCompanionEnabled && companionState !== 'ready' ? (
            <div
              className="mt-0 flex min-h-11 min-w-0 items-center justify-between gap-2 rounded border border-warn-border bg-warn-surface pl-2 text-[11px] text-primary"
              id="agent-run-connection-status"
              role="status"
            >
              <span className="min-w-0 leading-4">
                {companionState === 'checking'
                  ? 'Checking the local Gemini connection…'
                  : 'Gemini isn’t connected yet.'}
              </span>
              <button
                className="focus-ring min-h-11 shrink-0 rounded border-l border-border bg-input px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45"
                disabled={
                  companionState === 'checking' ||
                  Boolean(controllerRef.current)
                }
                onClick={() => void checkCompanion()}
                type="button"
              >
                {companionState === 'checking'
                  ? 'Checking Connection…'
                  : 'Recheck Connection'}
              </button>
            </div>
          ) : null}
          {rendererRecoveryRequired && !availableContinuationSeed ? (
            <div
              className="mt-2 rounded border border-danger bg-danger-surface p-2 text-[11px] leading-4 text-primary"
              ref={focus.bind('rendererWarning')}
              role="alert"
              tabIndex={-1}
            >
              {statusMessage('renderer-unavailable-after-commit')}
            </div>
          ) : null}
          {renderedPreview ? (
            <>
              <h3
                className="focus-ring mt-2 rounded text-[12px] font-medium text-primary"
                ref={focus.bind('reviewRequiredHeading')}
                tabIndex={-1}
              >
                {mutations > 0
                  ? AGENT_RUN_STREAM_COPY.reviewResult
                  : AGENT_RUN_STREAM_COPY.reviewRequired}
              </h3>
              <AgentRunPreviewSummary renderedPreview={renderedPreview} />
              {previewTransferState === 'awaiting-consent' ? (
                <>
                  {activeRunSource === 'local-planner' ? (
                    <p className="mt-2 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-4 text-secondary">
                      {AGENT_RUN_LOCAL_PLANNER_TRANSFER_COPY}
                    </p>
                  ) : renderedPreview.providerTransportKind === 'hosted' ? (
                    <p className="mt-2 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-4 text-secondary">
                      {AGENT_RUN_HOSTED_TRANSFER_COPY}
                    </p>
                  ) : (
                    <p className="mt-2 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-4 text-secondary">
                      {agentRunDirectProviderTransferSentenceV1(
                        providerRecipientLabel,
                        isAgentBrowserProviderSourceV1(renderedPreview.runSource),
                      )}
                    </p>
                  )}
                  {activeRunSource !== 'local-planner' ? (
                    <p
                      className="mt-1 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-4 text-secondary"
                      data-testid="agent-run-consent-parts"
                    >
                      {agentPreviewConsentPartsSentenceV1({
                        before: beforePreviewPartRef.current !== null,
                        diff: diffHeatmapPartRef.current !== null,
                        crop: pendingReviewCropRectRef.current,
                      })}
                    </p>
                  ) : null}
                  <AgentBriefAttachmentConsentDisclosure
                    className="mt-1"
                    documentId={renderedPreview.document.id}
                    preparedPreview
                    recipientLabel={
                      activeRunSource === 'local-planner'
                        ? null
                        : providerRecipientLabel
                    }
                  />
                  {/*
                    CR4 § 3.4 — inside an admitted Instant child the checkbox
                    and its detail line are omitted; the explicit Run Instantly
                    gesture IS the consent for that exact keyless window, and
                    the operator can revoke it at any moment from the visible
                    "Ask before each edit" exit. Every provider and Ask branch
                    below keeps its checkbox and its sentence byte for byte.
                  */}
                  {admittedInstantChild ? null : (
                  <label className="mt-2 flex min-h-11 items-center gap-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-primary">
                    <input
                      aria-describedby="agent-run-provider-consent-detail"
                      data-testid="agent-run-interactive-s-consent"
                      checked={consented}
                      className="h-4 w-4 shrink-0"
                      onChange={(event) => {
                        // ADR 0061: the untick must clear whichever standing
                        // grant (plan OR segment) auto-consented this exact
                        // generation — `revokePlanPreviewConsent` here is
                        // bound to the unified `revokePreviewConsentGrants`,
                        // so this is the one call site that must fire for
                        // either marker, not only the plan's.
                        if (
                          planConsentGenerationRef.current ===
                            renderedPreview.generation ||
                          segmentConsentGenerationRef.current ===
                            renderedPreview.generation
                        )
                          revokePlanPreviewConsent();
                        const approved =
                          event.currentTarget.checked &&
                          previewAuthorityMatches(renderedPreview, false) &&
                          previewPendingRef.current;
                        consentGenerationRef.current = approved
                          ? renderedPreview.generation
                          : null;
                        consentProfileRef.current = approved
                          ? 'interactive-s'
                          : null;
                        setConsented(approved);
                      }}
                      ref={focus.bind('reviewConsent')}
                      type="checkbox"
                    />
                    {activeRunSource === 'local-planner' ? (
                      agentRunLocalPlannerConsentSentenceV1(activeRunBudget)
                    ) : renderedPreview.providerTransportKind === 'hosted' ? (
                      agentRunHostedConsentSentenceV1(activeRunBudget)
                    ) : (
                      agentRunDirectProviderConsentSentenceV1(
                        providerRecipientLabel,
                        activeRunBudget,
                      )
                    )}
                  </label>
                  )}
                  {admittedInstantChild ? null : (
                  <p
                    className="mt-1 text-[10px] leading-4 text-muted"
                    id="agent-run-provider-consent-detail"
                  >
                    {activeRunSource === 'local-planner'
                      ? AGENT_RUN_LOCAL_PLANNER_CONSENT_DETAIL_COPY
                      : agentRunProviderConsentDetailSentenceV1(
                          providerRecipientLabel,
                        )}
                  </p>
                  )}
                  {/*
                    ADR 0061 — the segment-scoped standing-consent offer. It
                    renders only on a post-commit consent card (`mutations >
                    0`) that has not already granted a live segment, and it
                    is default-unchecked and disabled until the primary
                    checkbox above is ticked: no standing allowance without
                    consenting to the observation in front of you first. This
                    checkbox authorizes PREVIEW TRANSFER ONLY — it never
                    resolves a proposal, never auto-continues a paused run,
                    and never touches Keep/Undo.
                  */}
                  {mutations > 0 &&
                  !segmentPreviewConsentLive &&
                  segmentPreviewConsentOfferAllowance !== null ? (
                    <>
                      <label className="mt-2 flex min-h-11 items-center gap-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-primary">
                        <input
                          aria-describedby="agent-run-segment-preview-consent-detail"
                          // ADR 0061 Decision 2: never pre-checked, persisted,
                          // or defaulted on. It disappears (rather than shows
                          // checked) the instant a grant goes live, because
                          // the card that offered it is no longer the
                          // operator's current decision.
                          checked={false}
                          className="h-4 w-4 shrink-0"
                          data-testid="agent-run-segment-preview-consent"
                          disabled={!consented}
                          onChange={(event) =>
                            grantSegmentPreviewConsent(event.currentTarget.checked)
                          }
                          type="checkbox"
                        />
                        {activeRunSource === 'local-planner' ? (
                          agentRunLocalSegmentConsentSentenceV1(
                            segmentPreviewConsentOfferAllowance,
                          )
                        ) : (
                          agentRunProviderSegmentConsentSentenceV1(
                            providerRecipientLabel,
                            segmentPreviewConsentOfferAllowance,
                          )
                        )}
                      </label>
                      <p
                        className="mt-1 text-[10px] leading-4 text-muted"
                        id="agent-run-segment-preview-consent-detail"
                      >
                        {AGENT_RUN_SEGMENT_CONSENT_DETAIL_COPY}
                      </p>
                    </>
                  ) : null}
                </>
              ) : (
                <p className="mt-1 text-[10px] leading-4 text-muted">
                  {previewTransferState === 'local-only'
                    ? renderedResultConversation || mutations > 0
                      ? AGENT_RUN_LOCAL_FINAL_REVIEW_COPY
                      : AGENT_RUN_LOCAL_PREVIEW_USE_COPY
                    : agentRunProviderDispatchSentenceV1(
                        providerRecipientLabel,
                      )}
                </p>
              )}
            </>
          ) : null}
          {renderedPreview ||
          rendererRecoveryRequired ||
          controllerRef.current ||
          runIdRef.current ? (
            <div className="mt-2">
              <AgentRunFailureStory story={failureStory} />
              {availableContinuationSeed ? null : <button
                aria-describedby={
                  failureStory
                    ? AGENT_RUN_FAILURE_RETRY_COST_ID
                    : rendererRecoveryRequired
                      ? undefined
                      : 'agent-run-run-detail'
                }
                className="focus-ring min-h-11 w-full rounded border border-action-border bg-action px-2 text-[12px] font-medium text-white ring-1 ring-inset ring-action-border hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45"
                data-agent-run-primary-action={
                  renderedPreview || rendererRecoveryRequired || failureStory
                    ? 'true'
                    : undefined
                }
                disabled={
                  rendererRecoveryRequired
                    ? !canPrepare
                    : failureStory
                      ? !failureStory.canRetry
                    : pendingPlanReview || pendingProposalReview
                      ? false
                      : !canRun
                }
                onClick={() => {
                  if (rendererRecoveryRequired) prepareFromButton();
                  else if (failureStory) prepareFromButton();
                  else if (pendingPlanReview || pendingProposalReview)
                    focus.now({
                      preventScroll: true,
                      scrollIntoView: { block: 'start' },
                      target: pendingPlanReview
                        ? 'planReviewHeading'
                        : ['proposalDetailsHeading', 'decisionHeading'],
                      whileTyping: 'steal',
                    });
                  else void run();
                }}
                type="button"
              >
                <span className="inline-flex items-center gap-1">
                  <Play aria-hidden="true" className="h-3.5 w-3.5" />
                  {failureStory
                    ? AGENT_RUN_STREAM_COPY.prepareNewExactPreview
                    : primaryActionLabel}
                </span>
              </button>}
              {availableContinuationSeed || failureStory ? null : <AgentRunPrimaryActionDetail
                pendingPlanReview={Boolean(pendingPlanReview)}
                pendingProposalReview={Boolean(pendingProposalReview)}
                rendererRecoveryRequired={rendererRecoveryRequired}
                runSource={activeRunSource}
              />}
              <div
                className={
                  'mt-1 gap-1 ' +
                  (controllerRef.current ? 'grid grid-cols-2' : 'flex')
                }
              >
                {controllerRef.current ? (
                  <button
                    aria-describedby={
                      pendingReview &&
                      !availableContinuationSeed &&
                      !failureStory &&
                      !rendererRecoveryRequired
                        ? 'agent-run-run-detail'
                        : undefined
                    }
                    className="focus-ring min-h-11 rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={pausePending || stopRequestedRef.current || pendingReview}
                    onClick={pause}
                    type="button"
                  >
                    <span className="inline-flex items-center gap-1">
                      <Pause aria-hidden="true" className="h-3.5 w-3.5" />
                      {pausePending ? 'Pausing…' : 'Pause'}
                    </span>
                  </button>
                ) : null}
                <button
                  aria-describedby={
                    !controllerRef.current &&
                    (runIdRef.current || renderedPreview)
                      ? 'agent-run-clear-detail'
                      : undefined
                  }
                  className="focus-ring min-h-11 flex-1 rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                  disabled={
                    !controllerRef.current &&
                    !runIdRef.current &&
                    !renderedPreview
                  }
                  onClick={stopOrClear}
                  type="button"
                >
                  <span className="inline-flex items-center gap-1">
                    <Square aria-hidden="true" className="h-3.5 w-3.5" />
                    {controllerRef.current
                      ? 'Stop'
                      : previewOnly
                        ? AGENT_RUN_STREAM_COPY.discardPreview
                        : AGENT_RUN_STREAM_COPY.clearRunAndReceipts}
                  </span>
                </button>
              </div>
            </div>
          ) : null}
          {!controllerRef.current && (runIdRef.current || renderedPreview) ? (
            <p
              className="mt-1 text-[10px] text-muted"
              id="agent-run-clear-detail"
            >
              {previewOnly
                ? AGENT_RUN_STREAM_COPY.discardPreviewDetail
                : AGENT_CLEAR_RUN_RECEIPTS_AUTHORITY_COPY}
            </p>
          ) : null}
        </>
      ) : null}
      <AgentRunStatusPanel
        latestOutcome={latestTimeline?.outcome}
        runSource={activeRunSource}
        spatialGoal={spatialGoal}
        stage={stage}
        statusCode={statusCode}
        streamStage={streamStage}
        subscribeAgentSaysLive={subscribeAgentSaysLive}
        waitEstimate={
          telemetryLive
            ? agentRunWaitEstimateV1(
                telemetryLive.provider,
                telemetryLive.providerRequestInFlightMs,
              )
            : null
        }
      />
    </AgentRunRegion>
  );
}
