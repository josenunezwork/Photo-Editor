import type { MutableRefObject } from 'react';

import { Pause, Play, Square } from 'lucide-react';

import type { AgentConversationInputV1 } from '@/lib/automation/agent/agentConversation';
import type { AgentAuthorityProfileId } from '@/lib/automation/agent/agentAuthorityProfile';
import type { AgentRunContinuationSeedV1 } from '@/lib/automation/agent/agentRunContinuation';
import type { AgentSegmentHandoffV1 } from '@/lib/automation/agent/agentSegmentTrain';
import type { AgentDocumentPixelRectV2 } from '@/lib/automation/agent/agentObservationContractV2';
import type {
  AgentRunBudgetV1,
  AgentTurnStreamStageV1,
} from '@/lib/automation/agent/agentRunProtocol';
import type { AgentRunTelemetryLiveViewV1 } from '@/lib/automation/agent/agentRunTelemetry';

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
import { AgentRunStatusPanel } from './AgentRunStatusPanel';
import {
  agentRunProviderRecipientLabelV1,
  statusMessage,
} from './copy';
import { RunContinuationCard } from './RunContinuationCard';
import { agentRunWaitEstimateV1 } from './runWaitEstimate';
import type {
  CompanionState,
  PreparedPreview,
  PreviewTransferState,
  TimelineEntry,
} from './types';
import type { AgentVerifyPreviewPartInputV1 } from './verifyPreviewParts';
import { isAgentBrowserProviderSourceV1 } from '@/lib/automation/agent/agentLocalPlanner';
import { AgentBriefAttachmentConsentDisclosure } from '../agentBrief/AgentBriefAttachmentStrip';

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
  readonly companionState: CompanionState;
  readonly consentGenerationRef: MutableRefObject<number | null>;
  readonly consentProfileRef: MutableRefObject<AgentAuthorityProfileId | null>;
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
  readonly providerShortLabel: string;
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
  companionState,
  consentGenerationRef,
  consentProfileRef,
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
  providerShortLabel,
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
  return (
    <AgentRunRegion
      region="stream"
      summary="Progress, the exact preview, and the live account of each step."
    >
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
          {rendererRecoveryRequired ? (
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
              {stage === 'paused' ||
              statusCode === 'visual-check-required' ||
              statusCode === 'final-preview-prepared-locally' ? (
                <h3
                  className="focus-ring mt-2 rounded text-[12px] font-medium text-primary"
                  ref={focus.bind('reviewRequiredHeading')}
                  tabIndex={-1}
                >
                  {mutations > 0 ? 'Applied — Review Result' : 'Review Required'}
                </h3>
              ) : null}
              <AgentRunPreviewSummary renderedPreview={renderedPreview} />
              {previewTransferState === 'awaiting-consent' ? (
                <>
                  {activeRunSource === 'local-planner' ? (
                    <p className="mt-2 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-4 text-secondary">
                      The local planner runs entirely in this browser: this
                      exact preview, your goal, and observations are used only
                      on this device. No network request is made and nothing is
                      sent to any provider.
                    </p>
                  ) : renderedPreview.providerTransportKind === 'hosted' ? (
                    <p className="mt-2 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-4 text-secondary">
                      Interactive S sends your displayed goal text,
                      provider-safe observations, bounded progress receipts,
                      and this exact preview to Google Gemini through the
                      GIMPshop hosted service for this reviewed segment. The
                      service holds the provider key; this browser never does.
                      Do not send sensitive imagery.
                    </p>
                  ) : (
                    <p className="mt-2 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-4 text-secondary">
                      Interactive S sends{' '}
                      {agentRunProviderRecipientLabelV1(
                        renderedPreview.runSource,
                      )}{' '}
                      this exact preview, your displayed goal, provider-safe
                      observations, and bounded progress receipts for this
                      reviewed segment.
                      {isAgentBrowserProviderSourceV1(renderedPreview.runSource)
                        ? ' The request goes directly from this browser, billed to your stored API key.'
                        : ''}{' '}
                      Do not send sensitive imagery.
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
                      <>
                        I approve running the deterministic local planner
                        against this reviewed exact preview for a segment of up
                        to {activeRunBudget.maxTurns}{' '}
                        turns and {activeRunBudget.maxMutations}{' '}
                        edits. Nothing leaves the
                        browser, and review is required after every edit.
                      </>
                    ) : renderedPreview.providerTransportKind === 'hosted' ? (
                      <>
                        I approve Interactive S sending this exact preview, the
                        displayed goal text, provider-safe observations, and
                        bounded run progress to Google
                        Gemini through the hosted service for this segment of up to{' '}
                        {activeRunBudget.maxTurns} turns and{' '}
                        {activeRunBudget.maxMutations} edits. Review is required
                        after every edit.
                      </>
                    ) : (
                      <>
                        I approve Interactive S sending this exact preview, the
                        displayed goal, provider-safe observations, and bounded
                        run progress to{' '}
                        {agentRunProviderRecipientLabelV1(
                          renderedPreview.runSource,
                        )}{' '}
                        for this segment of up to{' '}
                        {activeRunBudget.maxTurns} turns and{' '}
                        {activeRunBudget.maxMutations} edits. Review
                        is required after every edit.
                      </>
                    )}
                  </label>
                  <p
                    className="mt-1 text-[10px] leading-4 text-muted"
                    id="agent-run-provider-consent-detail"
                  >
                    {activeRunSource === 'local-planner' ? (
                      <>
                        This run makes no network request: the goal, preview,
                        observations, and progress stay on this device. A fresh
                        visual preview always requires fresh review. This does
                        not grant edit, region, treatment, or UI authority.
                      </>
                    ) : (
                      <>
                        Until a new exact preview is prepared, the goal is
                        edited, you Stop, or this run ends, later turns may send
                        the displayed goal, provider-safe observations, and
                        sanitized progress receipts. If you type mid-run
                        feedback on a proposal, your typed feedback text leaves
                        the device to Gemini within this consented segment and
                        consumes one turn. A fresh visual preview always
                        requires fresh consent. This does not grant edit,
                        region, treatment, or UI authority.
                      </>
                    )}
                  </p>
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
                          <>
                            Keep using reviewed previews on this device for
                            the next {segmentPreviewConsentOfferAllowance}{' '}
                            {segmentPreviewConsentOfferAllowance === 1
                              ? 'edit'
                              : 'edits'}{' '}
                            in this segment. Nothing leaves the browser; each
                            edit still needs your Keep or Undo.
                          </>
                        ) : (
                          <>
                            Keep sending bounded previews to{' '}
                            {agentRunProviderRecipientLabelV1(
                              renderedPreview.runSource,
                            )}{' '}
                            for the next {segmentPreviewConsentOfferAllowance}{' '}
                            {segmentPreviewConsentOfferAllowance === 1
                              ? 'edit'
                              : 'edits'}{' '}
                            in this segment, without asking again. Each edit
                            still needs your Keep or Undo.
                          </>
                        )}
                      </label>
                      <p
                        className="mt-1 text-[10px] leading-4 text-muted"
                        id="agent-run-segment-preview-consent-detail"
                      >
                        Revoke at any time from the chip near the top of this
                        panel. Reaching the count returns to asking on every
                        preview, with no further gesture from you.
                      </p>
                    </>
                  ) : null}
                </>
              ) : (
                <p className="mt-1 text-[10px] leading-4 text-muted">
                  {previewTransferState === 'local-only'
                    ? renderedResultConversation || mutations > 0
                      ? 'Local-only final review. These preview bytes were not sent to any provider. Review the result and use Undo if you do not want to keep this local edit.'
                      : 'This exact preview stayed on this device. The on-device planner used it locally; nothing was sent to any provider.'
                    : 'Provider dispatch began for this bounded turn. These preview bytes were sent or may have been sent to ' +
                      providerRecipientLabel +
                      '.'}
                </p>
              )}
            </>
          ) : null}
          {renderedPreview ||
          rendererRecoveryRequired ||
          controllerRef.current ||
          runIdRef.current ? (
            <div className="mt-2">
              {/* AX12: a live run is not a failure, so the story renders only
                  once the controller is gone. Part 1 is the pinned status
                  sentence verbatim; the controls are the existing handlers. */}
              {!controllerRef.current ? (
                <AgentRunFailureStory
                  onClear={stopOrClear}
                  onPrepare={prepareFromButton}
                  story={agentRunFailureStoryV1({
                    canRetry: canPrepare,
                    mutations,
                    runSource: activeRunSource,
                    statusCode,
                    turns: telemetryLive?.turns ?? null,
                  })}
                />
              ) : null}
              <button
                aria-describedby={
                  rendererRecoveryRequired
                    ? undefined
                    : 'agent-run-run-detail'
                }
                className="focus-ring min-h-11 w-full rounded border border-action-border bg-action px-2 text-[12px] font-medium text-white ring-1 ring-inset ring-action-border hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45"
                data-agent-run-primary-action={
                  renderedPreview || rendererRecoveryRequired
                    ? 'true'
                    : undefined
                }
                disabled={
                  rendererRecoveryRequired
                    ? !canPrepare
                    : pendingPlanReview || pendingProposalReview
                      ? false
                      : !canRun
                }
                onClick={() => {
                  if (rendererRecoveryRequired) prepareFromButton();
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
                  {primaryActionLabel}
                </span>
              </button>
              <AgentRunPrimaryActionDetail
                pendingPlanReview={Boolean(pendingPlanReview)}
                pendingProposalReview={Boolean(pendingProposalReview)}
                providerShortLabel={providerShortLabel}
                rendererRecoveryRequired={rendererRecoveryRequired}
                runSource={activeRunSource}
              />
              <div
                className={
                  'mt-1 gap-1 ' +
                  (controllerRef.current ? 'grid grid-cols-2' : 'flex')
                }
              >
                {controllerRef.current ? (
                  <button
                    className="focus-ring min-h-11 rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={pausePending || stopRequestedRef.current}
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
                    {controllerRef.current ? 'Stop' : 'Clear Run & Receipts'}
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
              Clear Run & Receipts keeps applied edits, which remain undoable.
              Use Undo to revert an edit.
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
