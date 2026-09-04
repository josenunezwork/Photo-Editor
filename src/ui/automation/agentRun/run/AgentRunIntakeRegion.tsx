import { lazy, useState, type MutableRefObject } from 'react';

import { Play } from 'lucide-react';

import type { AgentOutputCoordinatorRuntime } from '@/automationRuntime/agentOutputCoordinator';
import type { ActiveLayerOpacityCandidateSession } from '@/automationRuntime/parameterCandidateCoordinator';
import type { AgentBriefScopeDraftRefV1 } from '@/lib/automation/agent/brief/agentBriefScopeDraft';
import type { AgentCapabilityStarterRouteV1 } from '@/lib/automation/agent/capability/agentCapabilityStarters';
import type { AgentExportRequestV1 } from '@/lib/automation/agent/agentExportRequest';
import type { AgentRunContinuationSeedV1 } from '@/lib/automation/agent/run/agentRunContinuation';
import type { AgentSegmentUnservedClauseV1 } from '@/lib/automation/agent/run/agentSegmentTrain';
import {
  type AgentBrowserProviderSourceV1,
  type AgentRunSourceChoiceV1,
  type AgentRunSourceV1,
  isAgentBrowserProviderSourceV1,
} from '@/lib/automation/agent/local/agentLocalPlanner';
import type { AgentRunBudgetV1 } from '@/lib/automation/agent/agentRunProtocol';
import { defaultAgentRunHistoryStore } from '@/lib/automation/agent/run/agentRunHistoryStore';
import { forgetProviderKey, setProviderKey } from '@/lib/library/providerKeyStore';

import type { AgentInstantPostureV1 } from '@/lib/automation/agent/trust/agentInstantSession';
import type { AgentInstantAdmissionRefusalV1 } from '@/lib/automation/agent/trust/agentInstantSession';
import type { AgentRunWorkspaceHistoryStore } from '@/ui/automation/agentRun/AgentRunWorkspace';
import {
  AgentInstantPostureControl,
  type AgentInstantPostureAvailabilityV1,
} from './AgentInstantPostureControl';
import { AgentBriefAttachmentStrip } from '@/ui/automation/agentBrief/AgentBriefAttachmentStrip';
import { AgentBriefScopePill } from '@/ui/automation/agentRun/workspace/AgentBriefScopePill';
import { AgentBrowserProviderControl } from '@/ui/automation/agentRun/provider/AgentBrowserProviderControl';
import { useAgentRunCore } from './agentRunCoreContext';
import { AgentCandidateComparisonPanel } from '@/ui/automation/agentRun/workspace/AgentCandidateComparisonPanel';
import { AgentRunDeferredSurface } from './AgentRunDeferredSurface';
import { AgentExportRequestCard } from '@/ui/automation/agentRun/workspace/AgentExportRequestCard';
import {
  AgentLocalPlannerPresentation,
  AgentRunPrepareGuidance,
  PlanPreviewConsentChip,
  SegmentPreviewConsentChip,
} from './AgentRunIntakePresentation';
import { AgentRunRegion } from './AgentRunRegion';
import { AgentRunSourceSelector } from './AgentRunSourceSelector';
import {
  AGENT_BROWSER_PROVIDER_FOR_SOURCE_V1,
  agentBrowserProviderTurnAvailable,
} from '@/ui/automation/agentRun/provider/browserProviderTransport';
import {
  AGENT_BROWSER_PROVIDER_KEY_FORGET_FAILED_COPY,
  AGENT_INSTANT_EXIT_ACTION_COPY,
  AGENT_RUN_SEGMENT_SOURCE_CHANGED_COPY,
  CHECKPOINT_STATUS_COPY,
  agentRunProviderRecipientLabelV1,
  candidateOpacityAppliedMessage,
} from '@/ui/automation/agentRun/workspace/copy';
import { GoalComposer, GoalComposerHelpers } from '@/ui/automation/agentRun/workspace/GoalComposer';
import { PlanModeToggle } from '@/ui/automation/agentRun/plan/PlanReviewCard';
import type { PreparedPreview } from '@/ui/automation/agentRun/workspace/types';

const AgentOutputWorkspace = lazy(async () => ({
  default: (await import('@/ui/automation/agentRun/AgentOutputWorkspace')).AgentOutputWorkspace,
}));

export interface AgentRunIntakeRegionProps {
  readonly activeRunBudget: Readonly<AgentRunBudgetV1>;
  readonly agentExportRequest: AgentExportRequestV1 | null;
  readonly browserProviderArmed: boolean;
  readonly canPrepare: boolean;
  readonly canRun: boolean;
  readonly candidateGenerating: boolean;
  readonly candidateSession: ActiveLayerOpacityCandidateSession | null;
  /** AX19 — dismissing the continuation clears its posture handoff with it. */
  readonly clearSegmentHandoff: () => void;
  readonly companionReady: boolean;
  readonly continuationSeed: AgentRunContinuationSeedV1 | null;
  /** AX19 — the previous segment's remainder, display-only, never wire. */
  readonly continuationUnservedClauses:
    | readonly AgentSegmentUnservedClauseV1[]
    | null;
  readonly draftRunSource: AgentRunSourceV1;
  readonly generateCandidates: () => Promise<void>;
  readonly goal: string;
  readonly goalLocked: boolean;
  /** AX16 — dormant until a later workspace owner supplies a staged ref. */
  readonly briefScopeRef?: AgentBriefScopeDraftRefV1 | null;
  readonly historyStore: AgentRunWorkspaceHistoryStore | undefined;
  /*
    CR4 Half A (ADR 0070). All six props are optional and default to the
    shipped behaviour, and `instantPosture` is the switch: `null`/absent means
    this seat has no Instant posture at all, so a provider intake renders the
    identical tree it renders today.
  */
  /**
   * True only while an ADMITTED Instant child window is live. It is the one
   * flag that hides the Prepare control, and it is presentation state: forcing
   * it on a non-local locked source cannot hide consent, because the authority
   * model refuses that seat before a grant can exist at all.
   */
  readonly admittedInstantChild?: boolean;
  readonly instantAdmitting?: boolean;
  readonly instantAvailability?: AgentInstantPostureAvailabilityV1 | null;
  /** The always-visible exit, present only while a window is live. */
  readonly instantExit?: (() => void) | null;
  readonly instantPosture?: AgentInstantPostureV1 | null;
  readonly instantRefusal?: AgentInstantAdmissionRefusalV1 | null;
  readonly onChooseInstantPosture?: (next: AgentInstantPostureV1) => void;
  readonly onRunInstantly?: () => void;
  readonly localPlannerIntent: string | null;
  readonly localPlannerNotice: string | null;
  readonly now: () => number;
  readonly outputRuntime: AgentOutputCoordinatorRuntime | null;
  readonly planModeArmed: boolean;
  readonly planModeArmedRef: MutableRefObject<boolean>;
  readonly planPreviewConsentLive: boolean;
  readonly prepareFromButton: () => void;
  readonly prepareReason: string | null;
  readonly prepareTeachingVisible: boolean;
  readonly providerSourceOffered: boolean;
  readonly providerTransportKind: 'companion' | 'hosted' | null;
  readonly refreshStoredBrowserProviders: () => Promise<void>;
  readonly renderedPreview: PreparedPreview | null;
  readonly revokePlanPreviewConsent: () => void;
  /** ADR 0061 — the segment grant's own one-click revoke, for its chip. */
  readonly revokePreviewConsentGrants: () => void;
  readonly run: () => Promise<void>;
  readonly runSourceChoice: AgentRunSourceChoiceV1;
  readonly runSourceLive: AgentRunSourceV1;
  readonly runSourceReady: boolean;
  /** ADR 0061 — true only while a segment grant is live. */
  readonly segmentPreviewConsentLive: boolean;
  /** ADR 0061 — auto-consented observations still covered by the live grant. */
  readonly segmentPreviewConsentRemaining: number;
  readonly setAgentExportRequest: (request: AgentExportRequestV1 | null) => void;
  readonly setBrowserProviderArmed: (armed: boolean) => void;
  readonly setCandidateSession: (
    session: ActiveLayerOpacityCandidateSession | null,
  ) => void;
  readonly setCheckpointStatus: (status: string | null) => void;
  readonly setContinuationSeed: (
    seed: AgentRunContinuationSeedV1 | null,
  ) => void;
  readonly setPlanModeArmed: (armed: boolean) => void;
  readonly setRunSourceChoice: (choice: AgentRunSourceV1) => void;
  readonly setStartersOpen: (open: boolean) => void;
  readonly setStatusCode: (code: string) => void;
  readonly starterRoute: AgentCapabilityStarterRouteV1 | null | undefined;
  readonly startersOpen: boolean;
  readonly storedBrowserProviders: readonly AgentBrowserProviderSourceV1[];
  readonly updateGoal: (nextGoal: string) => void;
}

export function AgentRunIntakeRegion({
  activeRunBudget,
  agentExportRequest,
  browserProviderArmed,
  canPrepare,
  canRun,
  candidateGenerating,
  candidateSession,
  clearSegmentHandoff,
  companionReady,
  continuationSeed,
  continuationUnservedClauses,
  draftRunSource,
  generateCandidates,
  goal,
  goalLocked,
  briefScopeRef = null,
  historyStore,
  admittedInstantChild = false,
  instantAdmitting = false,
  instantAvailability = null,
  instantExit = null,
  instantPosture = null,
  instantRefusal = null,
  onChooseInstantPosture,
  onRunInstantly,
  localPlannerIntent,
  localPlannerNotice,
  now,
  outputRuntime,
  planModeArmed,
  planModeArmedRef,
  planPreviewConsentLive,
  prepareFromButton,
  prepareReason,
  prepareTeachingVisible,
  providerSourceOffered,
  providerTransportKind,
  refreshStoredBrowserProviders,
  renderedPreview,
  revokePlanPreviewConsent,
  revokePreviewConsentGrants,
  run,
  runSourceChoice,
  runSourceLive,
  runSourceReady,
  segmentPreviewConsentLive,
  segmentPreviewConsentRemaining,
  setAgentExportRequest,
  setBrowserProviderArmed,
  setCandidateSession,
  setCheckpointStatus,
  setContinuationSeed,
  setPlanModeArmed,
  setRunSourceChoice,
  setStartersOpen,
  setStatusCode,
  starterRoute,
  startersOpen,
  storedBrowserProviders,
  updateGoal,
}: AgentRunIntakeRegionProps) {
  const [providerKeyForgetFailedFor, setProviderKeyForgetFailedFor] =
    useState<AgentBrowserProviderSourceV1 | null>(null);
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
      region="intake"
      summary={
        activeRunSource === 'local-planner'
          ? 'Say what you want. The exact preview and planning stay on this device.'
          : 'Say what you want. Nothing runs and nothing is shared until you approve it.'
      }
    >
      {starterRoute === 'candidate-comparison' ? (
        <AgentCandidateComparisonPanel
          generating={candidateGenerating}
          generateButtonRef={focus.bind('candidateGenerateButton')}
          onApplied={(result) => {
            setCandidateSession(null);
            setCheckpointStatus(candidateOpacityAppliedMessage(result.opacity));
          }}
          onDiscard={() => {
            candidateSession!.discard();
            setCandidateSession(null);
            setCheckpointStatus(
              CHECKPOINT_STATUS_COPY['candidate-sheet-discarded'],
            );
          }}
          onGenerate={() => void generateCandidates()}
          session={candidateSession}
        />
      ) : null}
      {(starterRoute === 'output-export' ||
        starterRoute === 'cross-document-copy') &&
      outputRuntime ? (
        <AgentRunDeferredSurface>
          <div className="mt-2">
            <AgentOutputWorkspace
              runId={runIdRef.current ?? 'local-output'}
              runtime={outputRuntime}
              task={
                starterRoute === 'output-export' ? 'export' : 'embedded-copy'
              }
            />
          </div>
        </AgentRunDeferredSurface>
      ) : null}
      {agentExportRequest && outputRuntime ? (
        <AgentExportRequestCard
          request={agentExportRequest}
          runId={runIdRef.current ?? 'local-output'}
          runtime={outputRuntime}
          onResolved={(outcome) => {
            setAgentExportRequest(null);
            setCheckpointStatus(
              outcome === 'rejected'
                ? CHECKPOINT_STATUS_COPY['export-request-removed']
                : outcome === 'approved'
                  ? CHECKPOINT_STATUS_COPY['export-download-requested']
                  : CHECKPOINT_STATUS_COPY['export-request-unprepared'],
            );
          }}
        />
      ) : null}
      {/*
        IMP15 lane G: the same textarea (id, label, describedby, locked
        state, focus target, and updateGoal teardown) wrapped in local
        preflight, starter, and recent-goal chrome. The composer holds no
        run state and grants nothing; submitting still goes through the
        primary action's own gate below.
      */}
      {/*
        CR4 Half A § 3.2 — the posture question, before the goal. It is a mode
        the operator chooses for the run they are about to describe, and it is
        ABSENT (not disabled) for every source but exact local-planner, so a
        provider seat's intake is byte-identical to today's.
      */}
      {instantPosture !== null && instantAvailability !== null && onChooseInstantPosture && onRunInstantly ? (
        <AgentInstantPostureControl
          admitting={instantAdmitting}
          availability={instantAvailability}
          disabled={goalLocked || Boolean(controllerRef.current)}
          onChoosePosture={onChooseInstantPosture}
          onRunInstantly={onRunInstantly}
          posture={instantPosture}
          refusal={instantRefusal}
          runInstantlyEnabled={goal.trim().length > 0 && runSourceReady}
        />
      ) : null}
      {/*
        The exit stays beside the posture for as long as a window is live, so
        it is reachable in every active, admitting and frame-listbox state
        without hunting for it. Pressing it blocks the next dispatch
        synchronously; an atomic edit already in flight may finish.
      */}
      {instantExit ? (
        <button
          className="focus-ring mt-2 inline-flex min-h-11 w-full items-center justify-center rounded border border-border bg-panel px-2 text-[12px] font-medium text-primary hover:bg-hover"
          data-testid="agent-instant-exit"
          onClick={instantExit}
          type="button"
        >
          {AGENT_INSTANT_EXIT_ACTION_COPY}
        </button>
      ) : null}
      <GoalComposer
        canSubmit={
          rendererRecoveryRequired
            ? canPrepare
            : pendingPlanReview || pendingProposalReview
              ? true
              : canRun || (!renderedPreview && canPrepare)
        }
        describedById={
          spatialGoal ? 'agent-run-local-region-review-announcement' : undefined
        }
        onChange={updateGoal}
        continuationSeed={continuationSeed}
        continuationUnservedClauses={continuationUnservedClauses}
        onDismissContinuationSeed={() => {
          setContinuationSeed(null);
          clearSegmentHandoff();
        }}
        runSource={draftRunSource}
        onSubmit={() => {
          if (rendererRecoveryRequired) {
            prepareFromButton();
            return;
          }
          if (pendingPlanReview || pendingProposalReview) {
            focus.now({
              preventScroll: true,
              scrollIntoView: { block: 'start' },
              target: pendingPlanReview
                ? 'planReviewHeading'
                : ['proposalDetailsHeading', 'decisionHeading'],
              whileTyping: 'steal',
            });
            return;
          }
          if (canRun) {
            void run();
            return;
          }
          if (!renderedPreview && canPrepare) prepareFromButton();
        }}
        readOnly={goalLocked}
        textareaRef={focus.bind<HTMLTextAreaElement>('goalInput')}
        value={goal}
      />
      <AgentBriefScopePill
        goalLocked={goalLocked}
        onDismissedFocus={() => {
          focus.afterFrame({
            preventScroll: true,
            scrollIntoView: { block: 'nearest' },
            target: 'goalInput',
          });
        }}
        scopeRef={briefScopeRef}
      />
      {planPreviewConsentLive ? (
        <PlanPreviewConsentChip
          onStop={revokePlanPreviewConsent}
          runSource={activeRunSource}
        />
      ) : null}
      {/*
        ADR 0061 — mutually exclusive with the plan chip above: a live plan
        grant always wins the auto-consent fork, so a segment grant is never
        live while a plan grant is.
      */}
      {segmentPreviewConsentLive ? (
        <SegmentPreviewConsentChip
          onStop={revokePreviewConsentGrants}
          remaining={segmentPreviewConsentRemaining}
          runSource={activeRunSource}
        />
      ) : null}
      {/*
        AX19 — the continued-segment source guard's refusal, in plain words.
        The coded status is set where the run refuses to start; this sentence
        explains it beside the composer without naming any company.
      */}
      {statusCode === 'segment-source-changed' ? (
        <p
          className="mt-2 rounded border border-warn-border bg-warn-surface p-2 text-[11px] leading-4 text-primary"
          data-testid="agent-run-segment-source-changed"
          role="status"
        >
          {AGENT_RUN_SEGMENT_SOURCE_CHANGED_COPY}
        </p>
      ) : null}
      {!spatialGoal && statusCode !== 'profile-changed-recapture-required' ? (
        <>
          <AgentLocalPlannerPresentation
            active={runSourceLive === 'local-planner'}
            intent={localPlannerIntent}
            notice={localPlannerNotice}
            onShowCapabilities={() => {
              setStartersOpen(true);
              focus.afterFrame('startersSummary');
            }}
          />
          {/*
            CR4 § 3.4 — the visible Prepare control is omitted inside an
            admitted Instant child, and nothing it PROVES is: the coordinator
            performs the same `prepareExactPreview` as an internal awaited step,
            so capture, hash, preview manifest, document binding, parser clamps,
            checkpoint epoch and commit witness are unchanged.
          */}
          {!rendererRecoveryRequired && !admittedInstantChild ? (
            <button
              aria-describedby={
                !companionReady && activeRunSource === 'gemini'
                  ? 'agent-run-connection-status'
                  : prepareReason
                    ? 'agent-run-prepare-reason'
                    : undefined
              }
              className={
                'focus-ring mt-2 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded border px-2 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-45 ' +
                (renderedPreview
                  ? 'border-border bg-panel text-secondary hover:bg-hover hover:text-primary'
                  : 'border-action-border bg-action text-white ring-1 ring-inset ring-action-border hover:bg-action-hover')
              }
              data-agent-run-primary-action={
                renderedPreview ? undefined : 'true'
              }
              disabled={!canPrepare}
              onClick={prepareFromButton}
              ref={focus.bind('prepareButton')}
              type="button"
            >
              <Play aria-hidden="true" className="h-3.5 w-3.5" />
              {stage === 'preparing-preview'
                ? 'Preparing Exact Preview…'
                : renderedPreview
                  ? 'Refresh Exact Preview'
                  : 'Prepare Exact Preview'}
            </button>
          ) : null}
          <AgentRunPrepareGuidance
            reason={prepareReason}
            rendererRecoveryRequired={rendererRecoveryRequired}
            runSourceReady={runSourceReady}
            teachingVisible={prepareTeachingVisible}
          />
          <PlanModeToggle
            armed={planModeArmed}
            disabled={goalLocked}
            onChange={(next) => {
              planModeArmedRef.current = next;
              setPlanModeArmed(next);
            }}
          />
          <AgentRunSourceSelector
            browserProviderSources={storedBrowserProviders}
            choice={runSourceChoice}
            companionReady={companionReady}
            disabled={goalLocked || Boolean(controllerRef.current)}
            effective={draftRunSource}
            onChoose={setRunSourceChoice}
            providerVariant={
              providerTransportKind === 'hosted' ? 'hosted' : 'companion'
            }
            showCompanion={providerSourceOffered}
          />
          {agentBrowserProviderTurnAvailable() ? (
            <>
              <AgentBrowserProviderControl
                armed={browserProviderArmed}
                disabled={goalLocked || Boolean(controllerRef.current)}
                effectiveSource={
                  isAgentBrowserProviderSourceV1(draftRunSource)
                    ? draftRunSource
                    : null
                }
                maxTurns={activeRunBudget.maxTurns}
                onArmedChange={setBrowserProviderArmed}
                onForgetKey={(source) => {
                  void (async () => {
                    const forgotten = await forgetProviderKey(
                      AGENT_BROWSER_PROVIDER_FOR_SOURCE_V1[source],
                    );
                    if (!forgotten) {
                      setProviderKeyForgetFailedFor(source);
                      return;
                    }
                    setProviderKeyForgetFailedFor((failedSource) =>
                      failedSource === source ? null : failedSource,
                    );
                    setBrowserProviderArmed(false);
                    await refreshStoredBrowserProviders();
                  })();
                }}
                onSaveKey={(source, value) => {
                  void (async () => {
                    try {
                      await setProviderKey(
                        AGENT_BROWSER_PROVIDER_FOR_SOURCE_V1[source],
                        value,
                      );
                    } catch {
                      setStatusCode('provider-key-rejected');
                      return;
                    }
                    setProviderKeyForgetFailedFor((failedSource) =>
                      failedSource === source ? null : failedSource,
                    );
                    await refreshStoredBrowserProviders();
                  })();
                }}
                storedSources={storedBrowserProviders}
              />
              {providerKeyForgetFailedFor ? (
                <p
                  className="mt-2 rounded border border-danger bg-danger-surface p-2 text-[11px] leading-4 text-primary"
                  data-testid="agent-browser-provider-forget-failed"
                  role="alert"
                >
                  {AGENT_BROWSER_PROVIDER_KEY_FORGET_FAILED_COPY}
                </p>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
      {/*
        Below the primary action, with every other intake disclosure. Mounted
        above it, this strip pushed "Prepare Exact Preview" ~35 px past the
        fold at 390x720 and broke the shipped first-screen guarantee that the
        goal and the current next action stay together
        (`agent-run.browser.spec.ts:1146`). Its siblings — Plan Mode, Run
        source, Starters & Recent Goals — all already sit here.
      */}
      <AgentBriefAttachmentStrip
        goal={goal}
        historyStore={historyStore ?? defaultAgentRunHistoryStore()}
        onGoalChange={updateGoal}
        readOnly={goalLocked}
        recipientLabel={
          draftRunSource === 'local-planner'
            ? null
            : agentRunProviderRecipientLabelV1(draftRunSource)
        }
        renderedPreview={renderedPreview}
      />
      <GoalComposerHelpers
        goalIsBlank={goal.trim().length === 0}
        historyStore={historyStore ?? defaultAgentRunHistoryStore()}
        now={now}
        onChange={updateGoal}
        onDraftSelected={() => {
          setStartersOpen(false);
          focus.afterFrame({
            preventScroll: true,
            scrollIntoView: { block: 'nearest' },
            target: 'goalInput',
          });
        }}
        onOpenChange={setStartersOpen}
        open={startersOpen}
        readOnly={goalLocked}
        showKeylessStarters={draftRunSource === 'local-planner'}
        summaryRef={focus.bind<HTMLElement>('startersSummary')}
      />
    </AgentRunRegion>
  );
}
