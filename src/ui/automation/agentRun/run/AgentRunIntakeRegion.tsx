import { lazy, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';

import { Play, Sparkles } from 'lucide-react';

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

import type { AgentInstantAdmissionRefusalV1 } from '@/lib/automation/agent/trust/agentInstantSession';
import type { AgentRunWorkspaceHistoryStore } from '@/ui/automation/agentRun/AgentRunWorkspace';
import { AgentBriefAttachmentStrip } from '@/ui/automation/agentBrief/AgentBriefAttachmentStrip';
import { AgentBriefScopePill } from '@/ui/automation/agentRun/workspace/AgentBriefScopePill';
import { AgentBrowserProviderControl } from '@/ui/automation/agentRun/provider/AgentBrowserProviderControl';
import type { ProviderKeyListingStatus } from '@/ui/automation/agentRun/provider/providerKeyControlCopy';
import { useAgentRunCore } from './agentRunCoreContext';
import { agentRunFailureStoryV1 } from './runFailureStory';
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
  AGENT_GOAL_LOCKED_BY_LIVE_RUN_COPY,
  AGENT_INSTANT_ADMISSION_PENDING_COPY,
  AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY,
  AGENT_INSTANT_ADMISSION_REFUSED_COPY,
  AGENT_LOCAL_REGION_REVIEW_NOT_SENT_COPY,
  AGENT_RUN_SEGMENT_SOURCE_CHANGED_COPY,
  CHECKPOINT_STATUS_COPY,
  agentRunProviderRecipientLabelV1,
  candidateOpacityAppliedMessage,
} from '@/ui/automation/agentRun/workspace/copy';
import { GoalComposer, GoalComposerHelpers } from '@/ui/automation/agentRun/workspace/GoalComposer';
import type { CaptureLocalRequestComposerOwner } from '@/ui/automation/agentRun/workspace/useLocalRequestComposer';
import {
  AGENT_LOOK_BUTTON_COPY,
  AGENT_LOOK_NO_DOCUMENT_COPY,
  AGENT_LOOK_TOOLTIP_COPY,
  AGENT_LOOK_UNAVAILABLE_COPY,
  scheduleAgentLookImportV1,
  type AgentLookModuleV1,
} from './agentLookEntry';
import type { PreparedPreview } from '@/ui/automation/agentRun/workspace/types';
import {
  AutopilotAvailabilityBlocker,
  AutopilotPanel,
  type AutopilotAvailabilityV1,
  type AutopilotPrerequisiteActionV1,
  type AutopilotRunStateV1,
} from '@/ui/automation/agentRun/autopilot/AutopilotPanel';
import {
  AGENT_INTAKE_MARK_COPY,
  AGENT_INTAKE_MARK_DONE_COPY,
  AUTOPILOT_BLOCKER_DESCRIPTION_ID,
  AUTOPILOT_COPY,
  AUTOPILOT_OUTPUT_DESCRIPTION_ID,
} from '@/ui/automation/agentRun/autopilot/autopilotCopy';
import {
  AGENT_INTAKE_LOCAL_INTRO_COPY,
  AGENT_INTAKE_REVIEWED_INTRO_COPY,
  AGENT_INTAKE_STEPS_COPY,
  AGENT_INTAKE_STEPS_REVIEW_COPY,
} from '@/ui/automation/agentRun/workspace/agentIntakePresentationCopy';
import type {
  AgentIntakeEntryV1,
  AgentIntakePaceV1,
} from '@/ui/automation/agentRun/autopilot/agentIntakeProofRule';
import type { AgentAutopilotProofRuleV1 } from '@/lib/automation/agent/trust/agentAutopilotTaskGrant';

const AgentOutputWorkspace = lazy(async () => ({
  default: (await import('@/ui/automation/agentRun/AgentOutputWorkspace')).AgentOutputWorkspace,
}));

/** The one host for the live-run lock sentence, referenced by the controls it explains. */
const AGENT_GOAL_LOCKED_REASON_ID = 'agent-run-goal-locked-reason';

/**
 * ── OAS M4 (ADR 0088, root's decisions 7, 9 and 16) — THE ONE INTAKE ─────────
 *
 * Everything the second intake used to own, as one record the workspace hands
 * down. It is a single grouped prop rather than fifteen drilled ones because
 * the fifteen are one thing: what the person supplied beside the one prompt,
 * and what the run started from it is doing. An absent record is the honest
 * "this seat is not the one Agent Run intake" — every unit test that renders
 * this region standalone omits it and gets exactly the tree it got before.
 *
 * Nothing here mints, spends or reads authority. `proofRule` is the answer
 * `deriveAgentIntakeProofRuleV1` already gave in the workspace, carried down
 * so the seat can label itself and the disclosure can describe the right
 * document; the grant is minted at the one site, from the same value.
 */
export interface AgentOneIntakeV1 {
  /** The panel's bounded disclosure facts, and its one ordered blocker line. */
  readonly availability: AutopilotAvailabilityV1;
  /** A root-derived navigation-only recovery for a missing Instant prerequisite. */
  readonly prerequisiteAction?: AutopilotPrerequisiteActionV1;
  /** The Output sentence for this rung (`agentIntakeOutputLineV1`). */
  readonly outputLine: string;
  readonly run: AutopilotRunStateV1;
  readonly submitting: boolean;
  readonly admissionFailed: boolean;
  /** The rung this intake would declare if Make It were pressed right now. */
  readonly proofRule: AgentAutopilotProofRuleV1;
  /**
   * OAS M6 (decision 18) — where the seat sends that rung, answered by
   * `agentIntakeEntryV1(proofRule, route)` in the workspace, which is the one
   * place that knows the route. `instant-run` is "Don't stop" on the proven
   * keyless seat: Make It begins ADR 0070's admission and nothing else.
   */
  readonly entry: AgentIntakeEntryV1;
  readonly pace: AgentIntakePaceV1;
  readonly setPace: (next: AgentIntakePaceV1) => void;
  /**
   * The Instant window's presentation state (ADR 0070), present on the local
   * route only. `admitting` is the press-to-settled latch of the
   * restore-point write; `refusal` is the last refused admission; `windowLive`
   * is an admitted grant that has not been revoked — while it is, the seat is
   * inert and moving the pace off "Don't stop" is the exit.
   */
  readonly instant?:
    | Readonly<{
        admitting: boolean;
        refusal: AgentInstantAdmissionRefusalV1 | null;
        windowLive: boolean;
      }>
    | null;
  /** One gesture: mint through the one site with `proofRule`, then the entry. */
  readonly makeIt: () => void;
  readonly canMakeIt: boolean;
  readonly stop: () => void;
  readonly startAnother: (clearPrompt: boolean) => void;
  readonly viewOutput?: (() => void) | undefined;
  readonly configureModel?: (() => void) | undefined;
  /** Opens M2's region pause with no run live (the pre-run Mark, rung C). */
  readonly markRegion?: (() => void) | undefined;
  readonly regionMarked: boolean;
  /** Opens M3's intake route (rung D); absent while a pause already owns it. */
  readonly openSteps?: (() => void) | undefined;
  readonly stepsAdmitted: boolean;
}

export interface AgentRunIntakeRegionProps {
  readonly captureLocalRequestOwner?: CaptureLocalRequestComposerOwner;
  /** OAS M4 — the one intake; absent on every seat that is not it. */
  readonly oneIntake?: AgentOneIntakeV1 | null;
  readonly activeRunBudget: Readonly<AgentRunBudgetV1>;
  readonly agentExportRequest: AgentExportRequestV1 | null;
  readonly browserProviderArmed: boolean;
  readonly browserProviderKeyListing: Readonly<{
    listingStatus: ProviderKeyListingStatus;
    storedSources: readonly AgentBrowserProviderSourceV1[];
  }>;
  readonly canPrepare: boolean;
  readonly canRun: boolean;
  readonly candidateGenerating: boolean;
  readonly candidateSession: ActiveLayerOpacityCandidateSession | null;
  /** AX19 — dismissing the continuation clears its posture handoff with it. */
  readonly clearSegmentHandoff: () => void;
  readonly companionReady: boolean;
  /** The current terminal continuation offer; separate from a carried draft. */
  readonly continuationActionAvailable: boolean;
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
    CR4 Half A (ADR 0070) / OAS M6 (decision 18). The Instant posture radio,
    its Run Instantly button and its exit button are gone from this seat: the
    ONE pace's "Don't stop" position IS Instant on the proven keyless seat,
    Make It begins admission, and moving the pace off "Don't stop" is the
    exit. What remains here is the one presentation flag below and the
    `oneIntake.instant` record.
  */
  /**
   * True only while an ADMITTED Instant child window is live. It is the one
   * flag that hides the Prepare control, and it is presentation state: forcing
   * it on a non-local locked source cannot hide consent, because the authority
   * model refuses that seat before a grant can exist at all.
   */
  readonly admittedInstantChild?: boolean;
  /*
    CR6 — the Look door (`.codex/cr6-marks-on-the-photo.md` §1.10, north-star
    §11.17). It renders only on a PROVEN keyless seat, which is why the
    workspace hands the answer down rather than the intake re-deriving it: cr4
    Half A already established that `resolveAgentRunSourceV1` answers
    local-planner provisionally while a companion probe is unfinished, and a
    control that flashes into what becomes a provider intake breaks both the
    byte-identical-provider-seat rule and the landed first-screen pin.
  */
  readonly lookAvailable?: boolean;
  readonly lookDocumentOpen?: boolean;
  readonly localPlannerIntent: string | null;
  readonly localPlannerNotice: string | null;
  readonly now: () => number;
  readonly outputRuntime: AgentOutputCoordinatorRuntime | null;
  readonly planPreviewConsentLive: boolean;
  readonly prepareFromButton: () => void;
  readonly tryCreativeRequest?: () => boolean;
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
  readonly setRunSourceChoice: (choice: AgentRunSourceV1) => void;
  readonly setStartersOpen: (open: boolean) => void;
  readonly setStatusCode: (code: string) => void;
  readonly starterRoute: AgentCapabilityStarterRouteV1 | null | undefined;
  readonly startersOpen: boolean;
  readonly storedBrowserProviders: readonly AgentBrowserProviderSourceV1[];
  readonly updateGoal: (nextGoal: string) => void;
}


/**
 * CR6 — the Look door, and the only value edge into the `agent-look` root.
 *
 * The button is the whole of the door: pressing it schedules ONE cancelable
 * idle import through `agentLookEntry`, and until then nothing about Look has
 * been fetched. App mount, document open/create/import/restore and a tab
 * switch never reach this component's press handler, so they issue no fetch,
 * no idle callback and no readback.
 *
 * A rejected import becomes the local unavailable sentence beside the button,
 * never the app error boundary — a first-use root can fail on a cold offline
 * start, and a browser may cache that failure until a reload.
 */
function AgentLookDoor({ documentOpen }: { readonly documentOpen: boolean }) {
  const [module, setModule] = useState<AgentLookModuleV1 | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const handleRef = useRef<{ cancel: () => void } | null>(null);
  /*
    Focus cannot be handed back inside the dismiss handler.

    While the host is mounted this button is NOT in the tree — the two are
    branches of the same ternary — so React has already nulled `buttonRef` and
    a `focus()` beside `setModule(null)` calls nothing at all. A real browser
    showed the cost: after Cancel the operator was left on `document.body`,
    which on a phone means the next swipe starts from the top of the page
    (`touch-agent-run.browser.spec.ts`, "Cancel hands focus back"). jsdom never
    reported it because the unit test only asked whether the button had come
    back, not whether it had focus. The flag is read in an effect, which runs
    after the button is committed again.
  */
  const returnFocusRef = useRef(false);

  useEffect(() => () => { handleRef.current?.cancel(); }, []);

  useEffect(() => {
    if (module !== null || !returnFocusRef.current) return;
    returnFocusRef.current = false;
    buttonRef.current?.focus();
  }, [module]);

  const open = () => {
    if (pending || module) return;
    setFailed(false);
    setPending(true);
    handleRef.current = scheduleAgentLookImportV1((resolved) => {
      setPending(false);
      if (!resolved) { setFailed(true); return; }
      setModule(resolved);
    });
  };

  const LookController: ComponentType<{ onDismiss: () => void }> | null = module?.AgentLookHost ?? null;

  return (
    <>
      {LookController ? (
        <LookController
          onDismiss={() => {
            returnFocusRef.current = true;
            setModule(null);
          }}
        />
      ) : (
        <button
          aria-describedby={documentOpen ? 'agent-look-door-explanation' : 'agent-look-door-explanation agent-look-door-reason'}
          /*
            OAS M6 (root's review, finding 6) — one weight below the seat:
            the same 44 px bordered chip Mark and Steps are, never a second
            wide button under Make It.
          */
          className="focus-ring inline-flex min-h-11 items-center rounded border border-border bg-panel px-3 text-[12px] text-secondary hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
          data-agent-look-door="true"
          data-testid="agent-look-door"
          disabled={!documentOpen || pending}
          onClick={open}
          ref={buttonRef}
          type="button"
        >
          {AGENT_LOOK_BUTTON_COPY}
        </button>
      )}
      {/*
        UX9 G12 — what Look does is SHOWN, not hidden in a `title`.

        A `title` reaches neither a touch pointer nor most assistive
        technology, so the door's one explanatory sentence is a visible line
        under the button and the button's own `aria-describedby` points at it.
        One constant, two readers: the sentence a person reads is the sentence
        a screen reader announces. It stays mounted whether or not a document
        is open, because the explanation of what the button does does not
        depend on whether it can run right now — that is the separate
        `agent-look-door-reason`.
      */}
      {LookController ? null : (
        <p className="mt-1 text-[11px] leading-4 text-secondary" id="agent-look-door-explanation">{AGENT_LOOK_TOOLTIP_COPY}</p>
      )}
      {!documentOpen ? (
        <p className="mt-1 text-[11px] leading-4 text-secondary" id="agent-look-door-reason">{AGENT_LOOK_NO_DOCUMENT_COPY}</p>
      ) : null}
      {failed ? (
        <p
          className="mt-2 rounded border border-warn-border bg-warn-surface p-2 text-[11px] leading-4 text-primary"
          data-agent-look-unavailable="true"
          data-testid="agent-look-unavailable"
          role="status"
        >
          {AGENT_LOOK_UNAVAILABLE_COPY}
        </p>
      ) : null}
    </>
  );
}

export function AgentRunIntakeRegion({
  captureLocalRequestOwner,
  oneIntake = null,
  activeRunBudget,
  agentExportRequest,
  browserProviderArmed,
  browserProviderKeyListing,
  canPrepare,
  canRun,
  candidateGenerating,
  candidateSession,
  clearSegmentHandoff,
  companionReady,
  continuationActionAvailable,
  continuationSeed,
  continuationUnservedClauses,
  draftRunSource,
  generateCandidates,
  goal,
  goalLocked,
  briefScopeRef = null,
  historyStore,
  admittedInstantChild = false,
  lookAvailable = false,
  lookDocumentOpen = false,
  localPlannerIntent,
  localPlannerNotice,
  now,
  outputRuntime,
  planPreviewConsentLive,
  prepareFromButton,
  tryCreativeRequest,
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
  segmentPreviewConsentLive,
  segmentPreviewConsentRemaining,
  setAgentExportRequest,
  setBrowserProviderArmed,
  setCandidateSession,
  setCheckpointStatus,
  setContinuationSeed,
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
  const providerOwnerRef = useRef({
    generation: 0,
    mounted: false,
    runSourceChoice,
    draftRunSource,
    browserProviderArmed,
    setBrowserProviderArmed,
    refreshStoredBrowserProviders,
  });
  useLayoutEffect(() => {
    const owner = providerOwnerRef.current;
    owner.mounted = true;
    return () => {
      owner.mounted = false;
      owner.generation += 1;
    };
  }, []);
  useLayoutEffect(() => {
    const owner = providerOwnerRef.current;
    if (
      owner.runSourceChoice !== runSourceChoice ||
      owner.draftRunSource !== draftRunSource ||
      owner.browserProviderArmed !== browserProviderArmed
    ) {
      owner.generation += 1;
    }
    owner.runSourceChoice = runSourceChoice;
    owner.draftRunSource = draftRunSource;
    owner.browserProviderArmed = browserProviderArmed;
    owner.setBrowserProviderArmed = setBrowserProviderArmed;
    owner.refreshStoredBrowserProviders = refreshStoredBrowserProviders;
  });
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
  const hasFailureStory =
    !controllerRef.current &&
    agentRunFailureStoryV1({
      canRetry: canPrepare,
      mutations: 0,
      runSource: activeRunSource,
      statusCode,
      turns: null,
    }) !== null;
  /*
    OAS M4 (decision 16) — which of the two seats this intake is rendering.
    `autopilot-task` puts Make It in the one seat and takes the Prepare
    control out of the tree with it; `reviewed-run` (and every seat with no
    one-intake record at all) leaves the reviewed tempo exactly as it is.
  */
  const runSourceSeatRef = useRef<HTMLDivElement | null>(null);
  /*
    OAS M4 (decision 7) — the whole of "Configure Model": move focus to the
    control that fixes the problem the blocker line just named. It flips no
    posture, opens no second workspace and changes no store, so a person who
    presses it is still in the same run they were composing.
  */
  const focusRunSourceSeat = () => {
    const seat = runSourceSeatRef.current;
    // The selector lives inside its own disclosure, closed by default. A
    // control a person cannot see cannot take focus, so open the disclosure
    // that holds it first — the same gesture a person would make.
    for (const details of seat?.querySelectorAll('details') ?? []) details.open = true;
    const radio = seat?.querySelector<HTMLInputElement>(
      'input[type="radio"]:not(:disabled)',
    );
    radio?.focus({ preventScroll: true });
    radio?.scrollIntoView({ block: 'nearest' });
  };
  const oneIntakeTaskSeat =
    oneIntake !== null && oneIntake.entry !== 'reviewed-run';
  const prerequisiteAtSeat = oneIntakeTaskSeat && oneIntake?.prerequisiteAction !== undefined && oneIntake.availability.unavailableReason !== null && oneIntake.run.kind === 'idle' && !oneIntake.submitting;
  const blockerVisible = oneIntake?.availability.unavailableReason !== null && oneIntake?.run.kind !== 'terminal';
  // Present on the local route only (the workspace gates it), on every pace:
  // a refused admission lands on "Review each edit" and says so from there.
  const instant = oneIntake?.instant ?? null;
  return (
    <AgentRunRegion
      /*
        OAS M6 (root's review, finding 5) — no visible heading: the header one
        line above already titles the surface, and "Ask" named a second thing
        beside the Creative Partner's "Try Ask". The region keeps its
        accessible name (the surface's own, `agentWorkspaceRegionLabel`) so
        `aria-labelledby` resolves and the summary is the first visible line.
      */
      headingHidden
      region="intake"
      summary={
        activeRunSource === 'local-planner'
          ? AGENT_INTAKE_LOCAL_INTRO_COPY
          : AGENT_INTAKE_REVIEWED_INTRO_COPY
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
                  : outcome === 'download-uncertain'
                    ? CHECKPOINT_STATUS_COPY['export-download-uncertain']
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
        OAS M4c (ruling 5b) — the spatial-goal announcement the retired
        "Continue in Local Region Review" block used to carry. The goal field's
        `aria-describedby` below still names it, so it lives beside the prompt:
        a recognised spatial goal is routed to the region pause before any
        provider dispatch, and this is the sentence that says so.
      */}
      {spatialGoal ? (
        <p
          aria-live="polite"
          className="sr-only"
          id="agent-run-local-region-review-announcement"
          role="status"
        >
          {AGENT_LOCAL_REGION_REVIEW_NOT_SENT_COPY}
        </p>
      ) : null}
      {/*
        ── OAS M6 (root's decision 18 review, finding 2) — THE FIRST SCREEN ──

        The order is the gesture, top to bottom, and nothing that is not part
        of the gesture sits inside it:

          1. the prompt, with Mark a region and Steps beside it (inside the
             composer, between the field and the pace);
          2. the pace — one control, three positions;
          3. the one seat (Make It, or Prepare Exact Preview under the
             reviewed positions);
          4. the ONE blocker line and the bounded disclosure, directly under
             the seat, with no section title;
          5. Look;
          6. then everything secondary: the consent chips and notices, the
             run source, the reference descriptions, the starters.

        `AgentRunIntakeRegion.test.tsx` pins this order on the DOM.
      */}
      <GoalComposer
        affordances={
          oneIntake && (oneIntake.markRegion || oneIntake.openSteps) ? (
            /*
              Mark and Steps are affordances, not modes: pressing either opens
              an existing reviewed surface (M2's region pause, M3's steps
              route) and settles back here. Neither mints anything — the rung
              they declare is minted by Make It, at the one site.
            */
            <div className="flex flex-wrap gap-2" data-agent-intake-affordances="true">
              {oneIntake.markRegion ? (
                <button
                  className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover"
                  data-agent-intake-affordance="mark"
                  data-agent-intake-marked={oneIntake.regionMarked ? 'true' : undefined}
                  aria-describedby={goalLocked ? AGENT_GOAL_LOCKED_REASON_ID : undefined}
                  disabled={goalLocked}
                  onClick={oneIntake.markRegion}
                  type="button"
                >
                  {oneIntake.regionMarked
                    ? AGENT_INTAKE_MARK_DONE_COPY
                    : AGENT_INTAKE_MARK_COPY}
                </button>
              ) : null}
              {oneIntake.openSteps ? (
                <button
                  className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover"
                  data-agent-intake-affordance="steps"
                  data-agent-intake-steps={oneIntake.stepsAdmitted ? 'true' : undefined}
                  aria-describedby={goalLocked ? AGENT_GOAL_LOCKED_REASON_ID : undefined}
                  disabled={goalLocked}
                  onClick={oneIntake.openSteps}
                  ref={focus.bind('stepsIntakeButton')}
                  type="button"
                >
                  {oneIntake.stepsAdmitted
                    ? AGENT_INTAKE_STEPS_REVIEW_COPY
                    : AGENT_INTAKE_STEPS_COPY}
                </button>
              ) : null}
            </div>
          ) : null
        }
        canSubmit={
          !continuationActionAvailable &&
          (rendererRecoveryRequired
            ? canPrepare
            : pendingPlanReview || pendingProposalReview
              ? true
              : canRun || (!renderedPreview && canPrepare))
        }
        describedById={
          /*
            GoalComposer splices this into a space-joined `aria-describedby`
            list, so the lock reason is appended rather than replacing the
            spatial-goal announcement: overwriting it would delete a live
            reference to fix a dangling one.
          */
          [
            spatialGoal ? 'agent-run-local-region-review-announcement' : null,
            goalLocked ? AGENT_GOAL_LOCKED_REASON_ID : null,
          ]
            .filter((id): id is string => id !== null)
            .join(' ') || undefined
        }
        onChange={updateGoal}
        continuationSeed={continuationSeed}
        continuationUnservedClauses={continuationUnservedClauses}
        onDismissContinuationSeed={() => {
          setContinuationSeed(null);
          clearSegmentHandoff();
        }}
        runSource={draftRunSource}
        onPaceChange={oneIntake ? oneIntake.setPace : undefined}
        pace={oneIntake?.pace}
        paceExitOnly={instant?.windowLive ?? false}
        paceLocked={instant?.admitting ?? false}
        onSubmit={() => {
          if (continuationActionAvailable) return;
          /*
            OAS M4 (decision 16). The chord means "do the current primary
            action", and under `task`, `marked-region` and `checked-local`
            that action is Make It. Under `each-mutation` this falls through
            to the chain below unchanged, which IS the reviewed tempo.
          */
          if (oneIntake && oneIntake.entry !== 'reviewed-run') {
            if (oneIntake.canMakeIt) oneIntake.makeIt();
            return;
          }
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
          if (!renderedPreview && tryCreativeRequest?.()) return;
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
      {/*
        R6-H item 3 — the standing reason for the lock, rendered ONCE for the
        whole column. `goalLocked` makes the goal read-only and disables the
        pace, the run-source fieldset, the provider control, the brief strip
        and every chip; until now not one of them said why. One sentence with
        one id, referenced by the controls, rather than a reason per control.
      */}
      {goalLocked ? (
        <p
          className="mt-1 text-[11px] leading-4 text-secondary"
          id={AGENT_GOAL_LOCKED_REASON_ID}
          role="status"
        >
          {AGENT_GOAL_LOCKED_BY_LIVE_RUN_COPY}
        </p>
      ) : null}
      {/*
        ── OAS M4 (ADR 0088, root's decisions 7, 9 and 16) — the one seat ──

        Under `task`, `marked-region`, `checked-local` and the Instant entry
        the seat is Make It; under `each-mutation` the seat is the reviewed
        tempo's own Prepare Exact Preview, rendered below, verbatim.
      */}
      {oneIntake ? (
        <div
          className="mt-2 grid gap-2"
          data-agent-instant-window={instant?.windowLive ? 'live' : undefined}
          data-agent-intake-entry={oneIntake.entry}
          data-agent-one-intake="true"
        >
          {oneIntakeTaskSeat && !continuationActionAvailable ? (
            <>
            <button
              aria-describedby={[
                AUTOPILOT_OUTPUT_DESCRIPTION_ID,
                blockerVisible ? AUTOPILOT_BLOCKER_DESCRIPTION_ID : null,
              ].filter(Boolean).join(' ')}
              className="focus-ring inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded border border-action-border bg-action px-2 text-[12px] font-medium text-white ring-1 ring-inset ring-action-border hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45"
              /*
                OAS M4c (decision 16) — exactly one element carries the
                primary-action marker at every stage. The stream region's
                control takes it while a preview is rendered or the renderer
                needs recovery (`AgentRunStreamRegion.tsx`, the same
                condition, inverted), so Make It yields it then — exactly as
                the Prepare button did before M4, which hid itself under
                recovery and dropped the marker once a preview rendered.
              */
              data-agent-run-primary-action={
                renderedPreview || rendererRecoveryRequired ? undefined : 'true'
              }
              data-testid="agent-run-make-it"
              disabled={!oneIntake.canMakeIt}
              onClick={oneIntake.makeIt}
              ref={focus.bind('prepareButton')}
              type="button"
            >
              <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
              {/*
                OAS M6 (decision 18) — under `instant-run` the press BEGINS
                admission (ADR 0070): a capacity-safe Library restore point and
                an exact fence re-read still have to succeed before a single
                edit can land, and the label says so for as long as that write
                is in flight.
              */}
              {instant?.admitting
                ? AGENT_INSTANT_ADMISSION_PENDING_COPY
                : AUTOPILOT_COPY.makeIt}
            </button>
            {prerequisiteAtSeat ? <AutopilotAvailabilityBlocker availability={oneIntake.availability} prerequisiteAction={oneIntake.prerequisiteAction} /> : null}
            </>
          ) : null}
          {instant?.refusal ? (
            /*
              The complete fallback sentence is identical for every cause, and
              the known detail is added beside it rather than replacing it: an
              operator who has learned what the first sentence means should not
              have to re-read a different one to find out that nothing was
              applied.
            */
            <p
              className="rounded border border-warn-border bg-warn-surface p-2 text-[11px] leading-4 text-primary"
              data-testid="agent-instant-admission-refused"
              role="status"
            >
              {AGENT_INSTANT_ADMISSION_REFUSED_COPY}{' '}
              {AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY[instant.refusal]}
            </p>
          ) : null}
        </div>
      ) : null}
      {!spatialGoal && statusCode !== 'profile-changed-recapture-required' ? (
        <>
          {/*
            CR4 § 3.4 — the visible Prepare control is omitted inside an
            admitted Instant child, and nothing it PROVES is: the coordinator
            performs the same `prepareExactPreview` as an internal awaited step,
            so capture, hash, preview manifest, document binding, parser clamps,
            checkpoint epoch and commit witness are unchanged.
          */}
          {!rendererRecoveryRequired &&
          !admittedInstantChild &&
          !oneIntakeTaskSeat &&
          !continuationActionAvailable &&
          !hasFailureStory ? (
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
          {/*
            OAS M6 (root's review, finding 4) — the exact-snapshot teaching
            sentence is rung B's truth and renders under the reviewed seat
            only; under Make It the Output line beside it says what happens.
          */}
          {!continuationActionAvailable ? <AgentRunPrepareGuidance
            describedElsewhere={
              prerequisiteAtSeat ||
              (!companionReady && activeRunSource === 'gemini')
            }
            reason={prepareReason}
            rendererRecoveryRequired={rendererRecoveryRequired}
            teachingVisible={prepareTeachingVisible && !oneIntakeTaskSeat}
          /> : null}
        </>
      ) : null}
      {/*
        OAS M4 / M6 — the one intake's SECOND half, directly under the seat:
        the ONE blocker line, the bounded disclosure (Output / Model / Shares /
        Limit), the status line, Stop, the terminal block and "What this
        authorizes". No section title (finding 7): the word named a place.
        It renders for every rung, which is the whole point.
      */}
      {oneIntake ? (
        <div className="mt-2 grid gap-2" data-agent-one-intake-details="true">
          <AutopilotPanel
            admissionFailed={oneIntake.admissionFailed}
            availability={oneIntake.availability}
            onConfigureModel={
              oneIntake.configureModel === undefined
                ? undefined
                : focusRunSourceSeat
            }
            onStartAnother={oneIntake.startAnother}
            onStop={oneIntake.stop}
            onViewOutput={oneIntake.viewOutput}
            outputLine={oneIntake.outputLine}
            prerequisiteAction={oneIntake.prerequisiteAction}
            run={oneIntake.run}
            showAvailabilityBlocker={!prerequisiteAtSeat}
            submitting={oneIntake.submitting}
          />
        </div>
      ) : null}
      {!spatialGoal && statusCode !== 'profile-changed-recapture-required' ? (
        <>
          {/*
            CR6 §1.10 — after the seat and its disclosure and before the run
            source, never between the goal and the primary action: the landed
            first-screen guarantee keeps the goal and the current next action
            together (`agent-run.browser.spec.ts`), and cr4 Half A's 245 px
            posture control already proved what a tall control above the fold
            costs. Absent — not disabled — for every seat but a PROVEN keyless
            one, so a provider intake renders the tree it renders today.
          */}
          {lookAvailable && stage === 'idle' && !goalLocked && !controllerRef.current && goal.trim().length === 0 ? (
            <AgentLookDoor documentOpen={lookDocumentOpen} />
          ) : null}
        </>
      ) : null}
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
            OAS M4 (decision 7) — "Configure Model" focuses THIS control, on
            this surface, instead of flipping a posture and reopening the
            workspace somewhere else. The ref is on the wrapper rather than on
            the control because the fieldset is not itself focusable; the first
            enabled radio inside it is the thing a person needs to reach.
          */}
          <div ref={runSourceSeatRef}>
          <AgentRunSourceSelector
            browserProviderSources={storedBrowserProviders}
            choice={runSourceChoice}
            companionReady={companionReady}
            describedById={goalLocked ? AGENT_GOAL_LOCKED_REASON_ID : undefined}
            disabled={goalLocked || Boolean(controllerRef.current)}
            effective={draftRunSource}
            onChoose={(choice) => {
              providerOwnerRef.current.generation += 1;
              setRunSourceChoice(choice);
            }}
            providerVariant={
              providerTransportKind === 'hosted' ? 'hosted' : 'companion'
            }
            showCompanion={providerSourceOffered}
          />
          </div>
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
                onArmedChange={(armed) => {
                  providerOwnerRef.current.generation += 1;
                  setBrowserProviderArmed(armed);
                }}
                onForgetKey={(source) => {
                  void (async () => {
                    const owner = providerOwnerRef.current;
                    const generation = owner.generation;
                    const ownsSelectedSource = owner.runSourceChoice === source;
                    const forgotten = await forgetProviderKey(
                      AGENT_BROWSER_PROVIDER_FOR_SOURCE_V1[source],
                    );
                    if (!forgotten) {
                      if (owner.mounted) setProviderKeyForgetFailedFor(source);
                      return;
                    }
                    if (owner.mounted) {
                      setProviderKeyForgetFailedFor((failedSource) =>
                        failedSource === source ? null : failedSource,
                      );
                    }
                    if (
                      owner.mounted &&
                      ownsSelectedSource &&
                      owner.runSourceChoice === source &&
                      owner.generation === generation
                    ) {
                      owner.generation += 1;
                      owner.setBrowserProviderArmed(false);
                    }
                    await owner.refreshStoredBrowserProviders();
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
                listingStatus={browserProviderKeyListing.listingStatus}
                storedSources={browserProviderKeyListing.storedSources}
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
        Below the seat, with every other secondary intake disclosure. Mounted
        above it, this strip pushed "Prepare Exact Preview" ~35 px past the
        fold at 390x720 and broke the shipped first-screen guarantee that the
        goal and the current next action stay together
        (`agent-run.browser.spec.ts:1146`). Its siblings — Run source,
        Starters & Recent Goals — all already sit here.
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
        captureLocalRequestOwner={captureLocalRequestOwner}
        localRequestGoal={goal}
        localRequestSource={draftRunSource}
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
