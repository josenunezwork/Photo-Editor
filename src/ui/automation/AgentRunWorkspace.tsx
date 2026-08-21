import {
  type KeyboardEvent,
  type ReactNode,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

/** Supplied by the IMP24 build flag split (lane A). */
declare const __LOCAL_AI_COMPANION__: boolean;

// Vite replaces the symbol in artifacts. Vitest does not apply Vite defines,
// so its existing dev-workspace fixtures retain the companion presentation.
const localAiCompanionEnabled =
  typeof __LOCAL_AI_COMPANION__ === 'undefined' || __LOCAL_AI_COMPANION__;

import { Pause, Play, Square } from 'lucide-react';

// The value import is already in this chunk's graph via `runWorkspace/copy.ts`;
// only the route-bearing companion CLIENT stays behind the compile-time flag.
import {
  AgentCompanionFailureError,
  type AgentCompanionStreamEvent,
} from '@/lib/automation/provider/agentCompanion';
// ADR 0029 follow-up — the hosted provider path. The context is app-wide (a
// disabled value in offline/static builds, `null` in bare test mounts), and
// the seam module resolves it into an inert transport binding or `null`.
import { HostedAccessContext } from '@/ui/hosted/HostedAccessContext';
import {
  resolveHostedAgentRunTransportV1,
  type HostedAgentRunTransportV1,
} from './runWorkspace/hostedProviderTransport';
import {
  buildAgentDocumentGraphV1,
} from '@/lib/automation/agent/agentDocumentGraph';
import {
  agentGoalRequiresLocalRegionReview,
  classifyAgentExecutionCall,
  classifyAgentOperatorFeedbackTurnV1,
  type AgentExecutionPolicyOptions,
} from '@/lib/automation/agent/agentExecutionPolicy';
import {
  AGENT_OUTCOME_ASSERTION_COPY,
  evaluateAgentOutcomeExpectationV1,
  outcomeExpectationInspectionGroupsV1,
  parseAgentOutcomeExpectationV1,
  type AgentOutcomeEvaluationV1,
  type AgentOutcomeExpectationParseV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { projectAgentRunBurndown } from '@/lib/automation/agent/agentRunBurndown';
import { agentRunNarrationBudgetPressureFromBurndownV1 } from '@/lib/automation/agent/agentRunNarration';
import {
  evaluateAgentProposalReviewV1,
  type AgentTrustModeV1,
  type AgentTrustPolicyChangeV1,
} from '@/lib/automation/agent/agentTrustPolicy';
import {
  isAllowlistableOperationClassV1,
  type AgentOperationAllowlistStateV1,
} from '@/lib/automation/agent/agentOperationAllowlist';
// ADR 0026 — the outcome-driven repair loop. `agentRepairLoop` decides,
// `agentRepairLedger` counts, and this workspace is the only execution layer
// that may act on either. The decision module is deliberately powerless: the
// default posture below refuses its `retry` and asks a human instead.
import {
  MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET,
  agentOutcomeDistanceBpV1,
  agentRepairDecisionV1,
  agentRepairFailureContextV1,
  type AgentRepairDecisionV1,
  type AgentRepairFailureContextEntryV1,
} from '@/lib/automation/agent/agentRepairLoop';
import {
  agentRepairTargetKeyV1,
  createAgentRepairLedgerV1,
  type AgentRepairLedgerV1,
} from '@/lib/automation/agent/agentRepairLedger';
import { AGENT_STEP_TOOL_CLASS_V1 } from '@/lib/automation/agent/agentStepExplanation';
import {
  admitAgentRunPlanV1,
  approvedAgentRunPlanPendingStepV1,
  agentRunPlanViewModelV1,
  approveAgentRunPlanV1,
  declineAgentRunPlanV1,
  evaluateAgentRunPlanProposalV1,
  tearDownAgentRunPlanV1,
  type AgentRunPlanPredictionTemplateV1,
  type AgentRunPlanStateV1,
  type AgentRunPlanViewV1,
} from '@/lib/automation/agent/agentRunPlan';
import {
  agentPlanPreviewConsentIsLiveV1,
  agentPreviewConsentPartsSentenceV1,
  grantAgentPlanPreviewConsentV1,
  type AgentPlanPreviewConsentGrantV1,
  type AgentPreviewConsentPartsV1,
  type AgentPreviewConsentScopeV1,
} from './runWorkspace/agentPreviewConsent';
import {
  agentOperationPolicySummaryV1,
  createDefaultAgentOperationPolicyV1,
  defaultAgentOperationPolicyResolutionV1,
  evaluateAgentOperationPolicyV1,
  type AgentOperationPolicyClassMapV1,
  type AgentOperationPolicyResolutionV1,
  type AgentOperationPolicyV1,
} from '@/lib/automation/agent/agentOperationPolicy';
import {
  clearAgentOperationPolicyV1,
  loadAgentOperationPolicyV1,
  saveAgentOperationPolicyV1,
} from '@/lib/automation/agent/agentOperationPolicyStore';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import {
  stageAgentLocalRegionHandoffV1,
  stageAgentSelectRectLocalRegionReviewV2,
} from '@/lib/automation/agent/agentLocalRegionHandoff';
import { executeAgentLocalToolV1 } from '@/lib/automation/agent/agentLocalToolExecution';
import {
  verifyAgentMutationCheckpointTransition,
  type AgentMutationCheckpoint,
} from '@/lib/automation/agent/agentMutationCheckpoint';
import {
  agentObservationFenceStaleness,
  buildAgentObservationV1,
  type AgentObservationSnapshotInput,
} from '@/lib/automation/agent/agentObservation';
import {
  AGENT_RUN_PROTOCOL_VERSION,
  AGENT_RUN_PROFILE,
  AGENT_TOOL_NAMES,
  agentJournalHasPostMutationVisualEvidenceV1,
  fingerprintAgentObservationV1,
  parseAgentObservationV1,
  parseAgentTurnRequestV1,
  proposalConsumesMutationV1,
  type AgentJournalEntryV1,
  type AgentOperatorFeedbackV1,
  type AgentOutcomeFeedbackV1,
  type AgentPolicyFeedbackV1,
  type AgentReadResultV1,
  type AgentCheckpointDiffReceiptV1,
  type AgentProposalV1,
  type AgentTurnResponseV1,
  type AgentTurnStreamStageV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  agentRunContinuationOutcomeFromStatusV1,
  agentRunContinuationContextFromSeedV1,
  buildAgentRunContinuationSeedV1,
  type AgentRunContinuationSeedV1,
} from '@/lib/automation/agent/agentRunContinuation';
import {
  AGENT_RUN_OPERATIONAL_BUDGET,
  agentRunBudgetForProposalV1,
  waitForAgentRunDispatchSlot,
} from '@/lib/automation/agent/agentRunBudget';
import { denseList, sha256Blob } from '@/lib/automation/core/index';
import type { AgentAuthorityProfileId } from '@/lib/automation/agent/agentAuthorityProfile';
import {
  AGENT_RUN_RECEIPT_FILENAME,
  agentRunReceiptJsonV1,
  buildAgentRunReceiptV1,
} from '@/lib/automation/agent/agentRunReceipt';
import {
  clipboardErrorMessage,
  copyTextToClipboard,
} from '@/lib/clipboardText';
import { downloadBlob } from '@/lib/export/encode';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import type { Document as EditorDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useAutomationRuntime } from '@/app/useAutomationRuntime';
import {
  reviewedProcedureV3RunCoordinator,
  useReviewedProcedureV3RunPresentation,
} from '@/app/reviewedProcedureV3RunCoordinator';
import { addCurrentDocument } from '@/ui/projects/addCurrentDocument';
import {
  AGENT_PREVIEW_INITIAL_EDGE,
  AGENT_PREVIEW_MAX_BYTES,
  AGENT_PREVIEW_MIN_EDGE,
  captureAdaptiveAgentPreview,
} from './agentPreviewCapture';
import {
  buildAgentOutcomeFeedbackV1,
  buildAgentPolicyFeedbackV1,
} from './runWorkspace/agentTurnFeedback';
import {
  assembleAgentVerifyPreviewPartsV1,
  sha256OfPngDataUrlV1,
  type AgentVerifyPreviewAssemblyV1,
  type AgentVerifyPreviewPartInputV1,
} from './runWorkspace/verifyPreviewParts';
import { withAgentSelectionCoverageV1 } from './runWorkspace/statusSelectionCoverage';
import { parseAgentDocumentPixelRectV2 } from '@/lib/automation/agent/agentObservationContractV2';
import {
  createAgentSelectRectAdvisoryBindingV2,
  resolveAgentSelectRectAdvisoryBindingV2,
  type AgentSelectRectAdvisoryBindingV2,
  type AgentSelectRectAdvisoryLiveContextV2,
} from './agentSelectRectAdvisoryBinding';
import type { AgentCapabilityBrowserSelectionV1 } from './AgentCapabilityBrowser';
import {
  AGENT_CONVERSATION_VERSION,
  type AgentConversationInputV1,
} from '@/lib/automation/agent/agentConversation';
import {
  AGENT_CAPABILITY_STARTERS_V1,
  type AgentCapabilityStarterSelectionV1,
} from '@/lib/automation/agent/agentCapabilityStarters';
import { AGENT_CAPABILITY_CATALOG_SUMMARY_V1 } from '@/lib/automation/agent/agentCapabilityCatalog';
import type { AgentOutputCoordinatorRuntime } from '@/app/agentOutputCoordinator';
import { AgentExportRequestCard } from './runWorkspace/AgentExportRequestCard';
import type { AgentExportRequestV1 } from '@/lib/automation/agent/agentExportRequest';
import {
  createProposalPreviewCoordinator,
  previewImageDataUrl,
  proposalStrengthVariantMatchesSource,
  type ProposalPreviewCoordinator,
  type ProposalPreviewableRequestV1,
  type ProposalStrengthVariantEntryV1,
  type ProposalStrengthVariantPreviewedV1,
} from '@/app/proposalPreviewCoordinator';
import {
  createAgentRunTelemetry,
  type AgentRunTelemetryLiveViewV1,
  type AgentRunTelemetryRecorder,
} from '@/lib/automation/agent/agentRunTelemetry';
import {
  consumeAgentWorkspaceGoalDraft,
  setAgentWorkspaceComposerOccupied,
  useAgentWorkspaceGoalDraftStore,
} from '@/lib/agentWorkspaceGoalDraft';
import { useAgentWorkspaceStore } from '@/lib/agentWorkspaceLayout';
import {
  defaultAgentRunHistoryStore,
  type AgentRunHistoryStore,
} from '@/lib/automation/agent/agentRunHistoryStore';
import type { AgentCheckpointDiffImageResultV1 } from '@/lib/automation/agent/agentCheckpointDiffImage';
import {
  createActiveLayerOpacityCandidateSession,
  type ActiveLayerOpacityCandidateSession,
} from '@/app/parameterCandidateCoordinator';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { automationJobsDatabase } from '@/lib/automation/project/jobs';
import {
  buildInteractiveRunCheckpointV1,
  buildInteractiveRunJournalProjectionV1,
  type InteractiveRunJournalProjectionV1,
} from '@/lib/automation/project/jobs/interactiveRunCheckpoint';
import {
  AutomationMemoryDatabase,
} from '@/lib/automation/project/memory';
import {
  subscribeInteractiveAgentRunRecovery,
  type InteractiveAgentRunRecoveryLocator,
} from '@/app/interactiveAgentRunRecoveryBridge';
import { digestCanonicalJson } from '@/lib/automation/core';
import {
  agentRunDocumentGeneration,
  agentRunHistoryCommandId,
} from '@/app/agentRunDocumentWitness';
import { automationTransientBranchActive } from '@/ui/canvas/transientDocumentLifecycle';
import type { ReviewedProcedureExecutionLease } from './ReviewedProcedureWorkspace';
import { RunHistoryDisclosure } from './runWorkspace/RunHistoryDisclosure';
import { RunReceiptTail } from './runWorkspace/RunReceiptTail';
import {
  OutcomeVerdictBadge,
  expectationSummaryLine,
} from './runWorkspace/OutcomeVerdictBadge';
import {
  CHECKPOINT_STATUS_COPY,
  OPERATOR_FEEDBACK_COPY,
  PROPOSAL_PREVIEW_COPY,
  RECEIPT_FEEDBACK_COPY,
  agentRunProviderRecipientLabelV1,
  agentRunProviderShortLabelV1,
  candidateOpacityAppliedMessage,
  fixedFailureCode,
  localMutationDetail,
  statusMessage,
} from './runWorkspace/copy';
import {
  agentShortfallSummary,
  humanizeAgentOutcomeMetric,
} from './agentProposalHumanization';
import { AgentRepairOfferCard } from './runWorkspace/AgentRepairOfferCard';
import { AgentRunSettingsDisclosure } from './runWorkspace/AgentRunSettingsDisclosure';
import { AgentAuthorityProfileNotice } from './runWorkspace/AgentAuthorityProfileNotice';
import {
  AgentRunHeaderDisclosure,
  AgentRunHeaderRail,
  AgentRunHeaderStatus,
  AgentRunModeTab,
  AgentRunModeTabList,
} from './runWorkspace/AgentRunHeaderControls';
import { ReviewedProcedureRecoveryNotice } from './runWorkspace/ReviewedProcedureRecoveryNotice';
import { ReviewedProcedureWorkspaceMount } from './runWorkspace/ReviewedProcedureWorkspaceMount';
import { AgentCandidateComparisonPanel } from './runWorkspace/AgentCandidateComparisonPanel';
import { AgentRunStatusPanel } from './runWorkspace/AgentRunStatusPanel';
import {
  PlanModeToggle,
  PlanReviewCard,
} from './runWorkspace/PlanReviewCard';
import {
  admitAgentPresetPlanStepsV1,
  pinAgentPresetPlanEvaluationV1,
  type AgentPresetPlanResolutionV1,
} from './runWorkspace/presetPlanAdmission';
import { useFocusHandoffs } from './runWorkspace/focusHandoff';
import { observedEffectStatesForPolicy } from './runWorkspace/observedEffectStates';
import {
  OUTCOME_TOOL_MAP,
  proposalOutcomeMemoryPresentationV1,
  proposalOutcomeMemoryQueryV1,
  type ProposalOutcomeMemoryPresentationV1,
} from './runWorkspace/outcomeProjection';
import { ProposalOutcomeMemoryNote } from './runWorkspace/ProposalOutcomeMemoryNote';
import {
  proposalConversation,
  proposalParameterDeltas,
  proposalPreviewableRequest,
  proposalReviewDetails,
} from './runWorkspace/proposalReview';
import {
  appendJournal,
  combinedRawJournal,
  documentMatchesConfirmedMutation,
  latestConfirmedMutation,
  nowRunId,
  statusFenceMatches,
} from './runWorkspace/runJournal';
import {
  agentRunStageNeedsCloseGuard,
  type AgentExecutionOwner,
  type AgentRunStage,
  type AgentToolCallProposalV1,
  type AgentWorkspaceMode,
  type CompanionState,
  type DeferredMilestoneResult,
  type PendingProposalReview,
  type PreparedPreview,
  type PreviewTransferState,
  type ProposalDecision,
  type ProposalPlanRelation,
  type ProposalReviewDetails,
  type ResultDiffPresentation,
  type TimelineEntry,
  type TimelineOutcome,
} from './runWorkspace/types';
// IMP15 lane D
import { AgentRunBudgetHud } from './runWorkspace/AgentRunBudgetHud';
// The model id lives only in the provider registry; spelling it here would
// break the single-source invariant (scripts/gemini-model-literal.test.ts).
// The import folds away with the __LOCAL_AI_COMPANION__ branch in a build.
import { GEMINI_AGENT_RUN_MODEL } from '@/lib/automation/provider/providerDefaults';
// IMP15 lane E — provider-free local planner: run source + turn-source dispatch.
import {
  AGENT_BROWSER_PROVIDER_SOURCES_V1,
  AGENT_LOCAL_PLANNER_VERSION,
  isAgentBrowserProviderSourceV1,
  planLocalTurn,
  resolveAgentRunSourceV1,
  type AgentBrowserProviderSourceV1,
  type AgentRunSourceChoiceV1,
  type AgentRunSourceV1,
} from '@/lib/automation/agent/agentLocalPlanner';
// ADR 0046 — the BYO-key browser provider route. Every import below folds away
// with the __AGENTIC_PROVIDERS__ branch in a non-agentic build.
import {
  AGENT_BROWSER_PROVIDER_FOR_SOURCE_V1,
  agentBrowserProviderTurnAvailable,
  browserProviderKeyStoredV1,
  resolveAgentBrowserProviderTransportV1,
  type AgentBrowserProviderTransportV1,
} from './runWorkspace/browserProviderTransport';
import { AgentBrowserProviderControl } from './runWorkspace/AgentBrowserProviderControl';
import { forgetProviderKey, setProviderKey } from '@/lib/library/providerKeyStore';
import {
  AGENT_BROWSER_PROVIDER_GRANT_V1,
  digestAgentBrowserProviderGrantDescriptorV1,
  mintAgentBrowserProviderGrantV1,
  mintAgentBrowserProviderReviewTokenV1,
  revokeAgentBrowserProviderGrantV1,
  type AgentBrowserProviderGrantDescriptorV1,
} from '@/lib/automation/agent/agentBrowserProviderConsent';
import { AgentRunSourceSelector } from './runWorkspace/AgentRunSourceSelector';
import {
  KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1,
  KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1,
  KEYLESS_LOCAL_PLANNER_STARTERS_V1,
} from './runWorkspace/keylessLocalPlannerPresentation';
// IMP30 lane A — the region slots this workspace renders its leaf surfaces
// into. INTAKE / STREAM / DECISION are stacked in the agent column; LEDGER is
// the shell's collapsible drawer, reached from here through a portal so the
// workspace still renders standalone when no shell is mounted.
import {
  AgentRunLedgerRegion,
  AgentRunRegion,
} from './runWorkspace/AgentRunRegion';
// IMP15 lane G
import {
  GOAL_HELP_DISCLOSURE_ID,
  GoalComposer,
  GoalComposerHelpers,
} from './runWorkspace/GoalComposer';
import { RunContinuationCard } from './runWorkspace/RunContinuationCard';
// IMP15 lane I
import { StepExplanationCard } from './runWorkspace/StepExplanationCard';
// IMP15 lane A — whole-run rollback (human gesture only).
import {
  AGENT_RUN_ROLLBACK_REFUSAL_COPY,
  deriveAgentRunRollbackLedgerV1,
  planAgentRunRewindV1,
  planAgentRunRollbackV1,
  settleAgentRunRollbackOutcomeV1,
  type AgentRunRollbackMutationV1,
  type AgentRunRollbackOutcomeV1,
  type AgentRunRollbackRefusalCodeV1,
} from '@/lib/automation/agent/agentRunRollback';
import {
  createAgentProcedureDocumentEpochTracker,
  type AgentProcedureDocumentEpochTracker,
} from '@/lib/automation/procedure/agentProcedureDocumentEpochV2';
import {
  buildRunRollbackPlanInput,
  nextRunRollbackContext,
  rehydratedRunRollbackContext,
  type RunRollbackWitnessedContext,
  type RunRollbackWorkspaceContext,
} from './runWorkspace/runRollback';
import type { AvailableRunRollbackPlan } from './runWorkspace/RunRollbackControl';
// IMP18 lane D — step-level rewind.
import type { RunCheckpointOfferV1 } from './runWorkspace/RunCheckpointList';
import {
  agentRunRewindPageSessionIdV1,
  buildAgentRunRewindLedgerV1,
  proveAgentRunRewindLedgerV1,
  truncateAgentRunRewindLedgerV1,
  type AgentRunRewindLedgerV1,
} from '@/lib/automation/agent/agentRunRewindLedger';
// IMP15 lane F
import {
  EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  recordAcceptedAgentMutationV1,
  type AgentAcceptedMutationLedgerV1,
} from '@/lib/automation/agent/agentRunProcedureRecorder';
// IMP15 lane H
import { RunNarrationLiveRegion } from './runWorkspace/RunNarrationLiveRegion';
import { useAgentRunKeyboard } from './runWorkspace/useAgentRunKeyboard';

/**
 * The browser may only import the route-bearing companion client in an
 * explicitly enabled dev server. This branch is compile-time-folded from
 * production builds, leaving the shipped local planner with no provider path.
 */
const loadAgentCompanion = __LOCAL_AI_COMPANION__
  ? () => import('@/lib/automation/provider/agentCompanion')
  : null;
/**
 * The model id a receipt names, per run source. A provider run — dev companion
 * OR the ADR 0029 hosted transport — always stamps the fixed provider model,
 * because both transports refuse any envelope naming another model; a keyless
 * run names the stable local planner id. Before the hosted wiring this could
 * fold on the compile-time flag alone (a production build had no provider
 * path); a hosted production run made that fold dishonest.
 */
const agentRunReceiptModelFor = (source: AgentRunSourceV1): string =>
  source === 'local-planner' ? AGENT_LOCAL_PLANNER_VERSION : GEMINI_AGENT_RUN_MODEL;

/**
 * These settings dialogs only become reachable after their explicit buttons
 * are pressed. Keeping their renderers out of the initial run workspace makes
 * the first Agent Run open lighter without changing their authority or flow.
 */
const AgentCapabilityBrowser = lazy(async () => ({
  default: (await import('./AgentCapabilityBrowser')).AgentCapabilityBrowser,
}));

const AgentOperationPolicyEditor = lazy(async () => ({
  default: (await import('./AgentOperationPolicyEditor')).AgentOperationPolicyEditor,
}));

const AgentConversationThread = lazy(async () => ({
  default: (await import('./AgentConversationThread')).AgentConversationThread,
}));
const AgentOutputWorkspace = lazy(async () => ({
  default: (await import('./AgentOutputWorkspace')).AgentOutputWorkspace,
}));
const DeferredMilestoneReview = lazy(async () => ({
  default: (await import('./runWorkspace/DeferredMilestoneReview')).DeferredMilestoneReview,
}));
const ProposalPreviewControls = lazy(async () => ({
  default: (await import('./runWorkspace/ProposalPreviewControls')).ProposalPreviewControls,
}));
const ProposalOptionsSheet = lazy(async () => ({
  default: (await import('./runWorkspace/ProposalPreviewControls')).ProposalOptionsSheet,
}));
const RunRollbackControl = lazy(async () => ({
  default: (await import('./runWorkspace/RunRollbackControl')).RunRollbackControl,
}));
const RunCheckpointList = lazy(async () => ({
  default: (await import('./runWorkspace/RunCheckpointList')).RunCheckpointList,
}));
const SaveRunAsProcedure = lazy(async () => ({
  default: (await import('./runWorkspace/SaveRunAsProcedure')).SaveRunAsProcedure,
}));
const AgentRunShortcutsDialog = lazy(async () => ({
  default: (await import('./runWorkspace/AgentRunShortcutsDialog')).AgentRunShortcutsDialog,
}));
// ADR 0028 — the settled-run → Jobs bridge offer; lazy like every other
// terminal-row card so the recipe library never enters the boot path.
const ApplyRunToProject = lazy(async () => ({
  default: (await import('./runWorkspace/ApplyRunToProject')).ApplyRunToProject,
}));

function AgentRunDeferredSurface({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <p className="mt-2 text-[11px] text-muted" role="status">
          Loading Agent Run controls…
        </p>
      }
    >
      {children}
    </Suspense>
  );
}

/**
 * The read/append surface the workspace needs from the run-history ledger.
 * `AgentRunHistoryStore` satisfies it; tests inject a deterministic fake.
 * History is strictly best-effort: a store failure never affects a run.
 */
export type AgentRunWorkspaceHistoryStore = Pick<
  AgentRunHistoryStore,
  'append' | 'list' | 'deleteEntry' | 'clearAll'
> &
  // IMP18 lane D — optional so every existing injected fake stays valid; a
  // store without it simply keeps a stale ledger, which then fails its own
  // proof and refuses rather than acting.
  Partial<Pick<AgentRunHistoryStore, 'setRewindLedger'>>;

/**
 * Every element this workspace hands focus to when a surface opens, closes,
 * or swaps. Naming them keeps each handoff readable at its call site and puts
 * the "focus the surface once it has settled" rule in one tested helper
 * instead of a fleet of refs and hand-rolled animation frames.
 */
type AgentRunFocusTarget =
  | 'candidateGenerateButton'
  | 'capabilityBrowserButton'
  | 'checkpointStatus'
  | 'compareOptionsButton'
  | 'decisionHeading'
  // IMP15 lane H
  | 'feedbackField'
  | 'geminiTab'
  | 'goalInput'
  | 'localRegionRecovery'
  | 'prepareButton'
  // IMP18 lane C
  | 'planReviewHeading'
  | 'procedureTab'
  | 'projectLProfile'
  | 'proposalDetailsHeading'
  | 'rendererWarning'
  | 'reviewConsent'
  | 'reviewRequiredHeading'
  // IMP35 (ux lens #3): the starters disclosure summary, so a refusal's
  // "Show What It Can Do" redirect can hand focus to the capability list.
  | 'startersSummary'
  | 'proposalOptionInitial';

interface ProposalOptionComparison {
  readonly generation: number;
  readonly review: PendingProposalReview;
  readonly set: ProposalStrengthVariantPreviewedV1;
}

/**
 * ADR 0026 default-posture offer state: everything the operator's click needs
 * to perform, prove, and account for a revert that has not happened yet. It
 * carries no authority — the revert is still fenced against the exact reviewed
 * history state at click time, exactly like the human Undo path it borrows.
 */
interface AgentRepairOfferV1 {
  readonly attemptsUsed: number;
  readonly distanceBp: number | null;
  readonly shortfall: readonly AgentRepairFailureContextEntryV1[];
  readonly targetKey: string;
  readonly turn: number;
}

/**
 * IMP35 (ux lens #7): whether this tab has already prepared its first exact
 * preview, so the one-line teaching note under Prepare Exact Preview shows
 * only before it. Session-only in the `StepExplanationCard` idiom — module
 * memory for exactly as long as the tab lives, never localStorage, IndexedDB,
 * a receipt, or a provider request.
 */
let sessionFirstPreviewPrepared = false;

/** Test-only reset of the in-tab teaching-note state. It carries no authority. */
export function resetAgentRunPrepareTeachingSessionState(): void {
  sessionFirstPreviewPrepared = false;
}

/**
 * The visible controller for one active-document Agent Run. It stores no goal,
 * preview, or provider output outside component memory; each proposal is
 * re-fenced against the local document before it can use editor authority.
 */
export function AgentRunWorkspace({
  executionAvailable,
  historyStore,
  now = Date.now,
  outcomeMemory,
  presentation = 'boxed',
}: {
  executionAvailable: boolean;
  /** Test seam; defaults to the shared local IndexedDB-backed store. */
  historyStore?: AgentRunWorkspaceHistoryStore;
  /** Injectable clock for telemetry and history timestamps. */
  now?: () => number;
  /** Local-only advisory memory seam. Neither lookup nor failure affects a run. */
  outcomeMemory?: Pick<AutomationMemoryDatabase, 'recordInteractiveRunOutcome' | 'listInteractiveOutcomeExemplars'>;
  /**
   * IMP30 lane A — how this workspace is framed by whatever hosts it.
   *
   * `boxed` is the historical inset card: its own border, corner radius, and
   * 8 px padding, because it used to sit inside another panel's body.
   * `workspace` is the dedicated full-height agent column, where that frame
   * would be a second border drawn just inside the column's own — so the root
   * goes flush and each region supplies its own 16 px padding instead.
   *
   * Presentation only. Nothing about what the workspace does, gates, or grants
   * reads this prop.
   */
  presentation?: 'boxed' | 'workspace';
}) {
  const procedureRunPresentation = useReviewedProcedureV3RunPresentation();
  const procedureRecoveryBlocksAcquisition =
    procedureRunPresentation.phase !== 'idle';
  const actions = useCanvasActions();
  const runtime = useAutomationRuntime();
  const currentDocument = useEditorStore((state) => state.document);
  const libraryProjects = useLibraryStore((state) => state.projects);
  const libraryHydrated = useLibraryStore((state) => state.hydrated);
  const hydrateLibrary = useLibraryStore((state) => state.hydrateLibrary);
  const [companionState, setCompanionState] =
    useState<CompanionState>('checking');
  /**
   * ADR 0029 follow-up — which transport answers the provider ("gemini") run
   * source: the dev loopback companion, or the hosted Edge Function transport.
   * `null` while neither is ready, which leaves the keyless local planner as
   * the only source, byte-identical to the pre-wiring behaviour. The hosted
   * kind is only ever reached when no dev companion reports ready, and it
   * changes TRANSPORT, not authority: the identical validation ladder runs
   * inside the transport and the identical review pipeline runs downstream.
   */
  const [providerTransportKind, setProviderTransportKind] = useState<
    'companion' | 'hosted' | null
  >(null);
  const providerTransportKindRef = useRef<'companion' | 'hosted' | null>(null);
  /** The resolved hosted binding the dispatch branch uses; inert, no key material. */
  const hostedTransportRef = useRef<HostedAgentRunTransportV1 | null>(null);
  /**
   * The provider route is locked with the run source. Availability may change
   * after dispatch starts, but neither execution nor historical disclosure may
   * silently relabel a hosted run as companion-backed (or vice versa).
   */
  const runProviderTransportKindRef = useRef<'companion' | 'hosted' | null>(
    null,
  );
  const runHostedTransportRef = useRef<HostedAgentRunTransportV1 | null>(null);
  /**
   * ADR 0046 BYO-key state. Three separate facts, deliberately not collapsed
   * into one: which providers the operator has stored a key for (makes a source
   * selectable), whether they have acknowledged spending it on THIS run (the
   * arming gesture), and the run-locked binding the dispatch arm uses. A stored
   * key is not consent, and an acknowledgement for one run is not consent for
   * the next.
   */
  const [storedBrowserProviders, setStoredBrowserProviders] = useState<
    readonly AgentBrowserProviderSourceV1[]
  >([]);
  const [browserProviderArmed, setBrowserProviderArmed] = useState(false);
  // Mirrored into refs for the same reason `effectiveRunSourceRef` is: `run` is
  // a long-lived callback, and a stale capture here would decide whether the
  // operator's key gets spent. Both are read, never written, through the ref.
  const browserProviderArmedRef = useRef(false);
  browserProviderArmedRef.current = browserProviderArmed;
  const storedBrowserProvidersRef = useRef(storedBrowserProviders);
  storedBrowserProvidersRef.current = storedBrowserProviders;
  const runBrowserTransportRef = useRef<AgentBrowserProviderTransportV1 | null>(
    null,
  );
  const runBrowserGrantRef = useRef<object | null>(null);
  /**
   * The app-wide hosted-access context (a disabled value in offline/static
   * builds; `null` in bare test mounts, which reads as "gate off").
   */
  const hostedAccess = useContext(HostedAccessContext);
  const [goal, setGoal] = useState('');
  useEffect(() => {
    setAgentWorkspaceComposerOccupied(goal.trim().length > 0);
  }, [goal]);
  useEffect(() => () => setAgentWorkspaceComposerOccupied(false), []);
  const [preview, setPreview] = useState<PreparedPreview | null>(null);
  const [previewTransferState, setPreviewTransferState] =
    useState<PreviewTransferState>('awaiting-consent');
  const [consented, setConsented] = useState(false);
  // IMP15 lane E — run source. The identical pipeline (validation, review,
  // preview, execution, checkpoint, witness, telemetry, receipt, history)
  // runs either from the Gemini companion or from the deterministic local
  // planner; the source is locked per run and never switches mid-run.
  const [runSourceChoice, setRunSourceChoice] =
    useState<AgentRunSourceChoiceV1>('auto');
  const [runSourceLive, setRunSourceLive] = useState<AgentRunSourceV1>(
    localAiCompanionEnabled ? 'gemini' : 'local-planner',
  );
  const [localPlannerIntent, setLocalPlannerIntent] = useState<string | null>(
    null,
  );
  const [localPlannerNotice, setLocalPlannerNotice] = useState<string | null>(
    null,
  );
  /**
   * IMP35 (ux lens #3/#6): the Starters & Recent Goals disclosure is
   * workspace-controlled so two things besides a click can expand it — the
   * refusal redirect below and the helpers' true-first-run auto-open. The
   * boolean lives only in component state; it is never persisted.
   */
  const [startersOpen, setStartersOpen] = useState(false);
  /**
   * IMP35 (ux lens #7): the teaching line under Prepare Exact Preview, shown
   * only before this session's first preview is prepared. Mirrors the module
   * flag so the line disappears the moment preparation first starts.
   */
  const [prepareTeachingVisible, setPrepareTeachingVisible] = useState(
    () => !sessionFirstPreviewPrepared,
  );
  const runSourceRef = useRef<AgentRunSourceV1>(
    localAiCompanionEnabled ? 'gemini' : 'local-planner',
  );
  // ADR 0029 follow-up: the provider source exists where the dev companion is
  // compiled in (its historical presentation, connected or not) OR where the
  // hosted transport has resolved ready. With neither, the keyless local
  // planner is the only source — byte-identical to the pre-wiring build.
  const providerSourceOffered =
    localAiCompanionEnabled || providerTransportKind === 'hosted';
  // ADR 0046. A BYO-key source is offered on its own evidence — a key stored in
  // this artifact — and is deliberately independent of companion or hosted
  // availability: it has neither. It is honoured only as an explicit choice,
  // which is why it is read from `runSourceChoice` rather than resolved.
  const effectiveRunSource: AgentRunSourceV1 =
    isAgentBrowserProviderSourceV1(runSourceChoice) &&
    storedBrowserProviders.includes(runSourceChoice)
      ? runSourceChoice
      : providerSourceOffered
        ? resolveAgentRunSourceV1(runSourceChoice, companionState === 'ready')
        : 'local-planner';
  const effectivePreviewBindingKey = isAgentBrowserProviderSourceV1(
    effectiveRunSource,
  )
    ? `browser:${effectiveRunSource}`
    : effectiveRunSource === 'local-planner'
      ? 'local-planner'
      : `gemini:${providerTransportKind ?? 'unavailable'}`;
  const runSourceInvalidationRef = useRef(effectivePreviewBindingKey);
  const [authorityProfile, setAuthorityProfile] =
    useState<AgentAuthorityProfileId>('interactive-s');
  const [pendingProposalReview, setPendingProposalReview] =
    useState<PendingProposalReview | null>(null);
  const [proposalOutcomeMemory, setProposalOutcomeMemory] = useState<
    ProposalOutcomeMemoryPresentationV1 | null
  >(null);
  const [resultConversation, setResultConversation] =
    useState<AgentConversationInputV1 | null>(null);
  const [rememberKeptResult, setRememberKeptResult] = useState(false);
  const [starterRoute, setStarterRoute] = useState<
    AgentCapabilityStarterSelectionV1['route'] | null
  >(null);
  const [candidateSession, setCandidateSession] =
    useState<ActiveLayerOpacityCandidateSession | null>(null);
  const [candidateGenerating, setCandidateGenerating] = useState(false);
  const [checkpointStatus, setCheckpointStatus] = useState<string | null>(null);
  const [stage, setStageState] = useState<AgentRunStage>('idle');
  /** Mirror for callbacks that must read the live stage outside render. */
  const stageRef = useRef<AgentRunStage>('idle');
  const setStage = useCallback((next: AgentRunStage) => {
    stageRef.current = next;
    setStageState(next);
  }, []);
  const [continuationSeed, setContinuationSeed] =
    useState<AgentRunContinuationSeedV1 | null>(null);
  const [statusCode, setStatusCode] = useState('checking-companion');
  const [timeline, setTimeline] = useState<readonly TimelineEntry[]>([]);
  const [turns, setTurns] = useState(0);
  const [mutations, setMutations] = useState(0);
  const [visuals, setVisuals] = useState(0);
  const [handoffProjectId, setHandoffProjectId] = useState('');
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [rendererRecoveryRequired, setRendererRecoveryRequired] =
    useState(false);
  const [receiptFeedback, setReceiptFeedback] = useState<string | null>(null);
  const [receiptCopyBusy, setReceiptCopyBusy] = useState(false);
  const [capabilityBrowserOpen, setCapabilityBrowserOpen] = useState(false);
  const [operationPolicyOpen, setOperationPolicyOpen] = useState(false);
  const [workspaceMode, setWorkspaceMode] =
    useState<AgentWorkspaceMode>('gemini');
  const [executionOwner, setExecutionOwner] =
    useState<AgentExecutionOwner>(null);
  const [procedureRecoveryBusy, setProcedureRecoveryBusy] = useState(false);
  /** Closed ADR 0009 stream stage for the in-flight turn; enum copy only. */
  const [streamStage, setStreamStage] = useState<AgentTurnStreamStageV1 | null>(
    null,
  );
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);
  /** Advisory outcome evaluation for the currently displayed result card. */
  const [resultVerdict, setResultVerdict] =
    useState<AgentOutcomeEvaluationV1 | null>(null);
  const [resultDiff, setResultDiff] = useState<ResultDiffPresentation | null>(
    null,
  );
  const [proposalPreviewImage, setProposalPreviewImage] = useState<Readonly<{
    dataUrl: string;
    width: number;
    height: number;
  }> | null>(null);
  const [proposalPreviewNotice, setProposalPreviewNotice] = useState<
    string | null
  >(null);
  const [proposalPreviewBusy, setProposalPreviewBusy] = useState(false);
  const [proposalOptionComparison, setProposalOptionComparison] =
    useState<ProposalOptionComparison | null>(null);
  const [deferredResults, setDeferredResults] = useState<
    readonly DeferredMilestoneResult[]
>([]);
  const controllerRef = useRef<AbortController | null>(null);
  /** Mirrors deferredResults for the serial async run loop. */
  const deferredResultsRef = useRef<readonly DeferredMilestoneResult[]>([]);
  /** ADR 0010 session allowlist state mirrored from the trust dial. */
  const allowlistStateRef = useRef<AgentOperationAllowlistStateV1 | null>(null);
  /** The trust dial position last confirmed through its host boundary. */
  const trustDialModeRef = useRef<AgentTrustModeV1>('review-every-change');
  /**
   * ADR 0013 Plan Mode. `planModeArmed` is the operator's explicit gesture and
   * grants nothing on its own; with it off, a plan proposal is refused with a
   * coded reason before any review surface exists. The plan state itself is
   * in-tab only and scoped to one document and one run, so a stale plan fails
   * `agentRunPlanIsLiveV1` the moment the run identity is re-minted — there is
   * deliberately no separate teardown path to keep in sync.
   */
  const [planModeArmed, setPlanModeArmed] = useState(false);
  const planModeArmedRef = useRef(false);
  const planStateRef = useRef<AgentRunPlanStateV1 | null>(null);
  /** The current segment budget: flat by default, replaced once on plan approval. */
  const activeRunBudgetRef = useRef(AGENT_RUN_OPERATIONAL_BUDGET);
  const [activeRunBudget, setActiveRunBudget] = useState(AGENT_RUN_OPERATIONAL_BUDGET);
  const [previewConsentScope, setPreviewConsentScope] =
    useState<AgentPreviewConsentScopeV1>('generation');
  const planPreviewConsentRef = useRef<AgentPlanPreviewConsentGrantV1 | null>(null);
  /** A plan grant can only auto-consent the generation it prepared. */
  const planConsentGenerationRef = useRef<number | null>(null);
  /** At most one plan proposal per run, whatever its outcome. */
  const planProposedRef = useRef<Readonly<{
    documentId: string;
    runId: string;
  }> | null>(null);
  /**
   * The plan branch keeps its OWN no-progress fence. Writing the shared
   * `rejectedProposalRef` here would reset the ordinary proposal fence's count
   * and signature, so an ordinary proposal rejected before a plan refusal and
   * repeated after it would restart at one and never reach the two that ends
   * the run.
   */
  const rejectedPlanProposalRef = useRef<{
    count: number;
    signature: string;
  } | null>(null);
  const [pendingPlanReview, setPendingPlanReview] = useState<Readonly<{
    view: AgentRunPlanViewV1;
    resolve: (decision: 'approve' | 'decline') => void;
    sharePreviews: boolean;
    /** ADR 0024 partition remainder: operator-authored clauses this plan does NOT serve. */
    unservedClauses: readonly { text: string; reason: string }[] | null;
  }> | null>(null);
  // Set by the local-planner branch when a partitioned plan arrives; consumed when the review
  // card is built. Display-only operator text (ADR 0024 amendment) — never steps, never wire.
  const planUnservedClausesRef = useRef<readonly { text: string; reason: string }[] | null>(null);
  // ADR 0034: index-aligned shipped-preset resolutions for the currently proposed plan (null
  // for steps that named no preset). Feeds the plan card's concrete-value rows and the drift
  // matcher's act pinning; run-scoped, replaced wholesale on each plan proposal.
  const planPresetResolutionsRef = useRef<readonly (AgentPresetPlanResolutionV1 | null)[]>([]);
  /**
   * ADR 0024 amendment follow-up: the remainder, RUN-scoped for the receipt.
   * The planner emits `unservedClauses` on the plan-proposal turn only and the
   * per-turn ref above is nulled by every later turn, so the durable record
   * needs this sticky copy: set when a partitioned plan turn arrives, cleared
   * wherever the run's journal record is cleared. State, not only a ref,
   * because the receipt memo and the history append depend on it.
   */
  const [runUnservedClauses, setRunUnservedClauses] = useState<
    readonly { text: string; reason: string }[] | null
  >(null);
  const pendingPlanReviewRef = useRef<Readonly<{
    view: AgentRunPlanViewV1;
    resolve: (decision: 'approve' | 'decline') => void;
    sharePreviews: boolean;
  }> | null>(null);
  /** Card-local, default-false checkbox state; never persisted or provider-visible. */
  const pendingPlanSharePreviewsRef = useRef(false);
  /**
   * ADR 0014 tighten-only operation policy, read once from local storage. It
   * only ever removes a deferral or refuses a class; it never grants anything,
   * and it is never placed in a provider request.
   */
  const [operationPolicy, setOperationPolicy] =
    useState<AgentOperationPolicyResolutionV1>(loadAgentOperationPolicyV1);
  const operationPolicyRef = useRef(operationPolicy);
  /** A classified, consent-proven feedback turn staged by the review surface. */
  /** One-shot swap staged by an explicit strength-variant choice (this review only). */
  const approvedProposalOverrideRef = useRef<AgentToolCallProposalV1 | null>(
    null,
  );
  /** Lazily created per review session; disposed whenever the review resolves. */
  const proposalPreviewCoordinatorRef = useRef<ProposalPreviewCoordinator | null>(
    null,
  );
  /** Exact currently rendered option set; state is presentation only. */
  const proposalOptionComparisonRef = useRef<ProposalOptionComparison | null>(
    null,
  );
  /** Synchronous same-tick lock plus cooperative cancellation per request. */
  const proposalPreviewOperationRef = useRef<Readonly<{
    controller: AbortController;
    generation: number;
  }> | null>(null);
  const proposalPreviewOperationGenerationRef = useRef(0);
  /** Per-run telemetry recorder (ADR-neutral: counters and latency only). */
  const telemetryRef = useRef<AgentRunTelemetryRecorder | null>(null);
  /** One history append per run key; failures never affect the run. */
  const historyPersistRef = useRef<{
    runKey: string | null;
    persisted: boolean;
  }>({ runKey: null, persisted: false });
  const pendingOperatorFeedbackRef = useRef<AgentOperatorFeedbackV1 | null>(
    null,
  );
  const executionOwnerRef = useRef<AgentExecutionOwner>(null);
  const providerExecutionGenerationRef = useRef(0);
  const procedureExecutionGenerationRef = useRef(0);
  const procedureAbortRef = useRef<(() => void) | null>(null);
  const pauseRequestedRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const previewPendingRef = useRef(false);
  const previewPreparationRef = useRef(false);
  const previewPreparationPurposeRef = useRef<
    'provider-review' | 'post-commit-review' | 'local-recovery' | null
  >(null);
  const previewGenerationRef = useRef(0);
  /** Consent is valid only for this exact prepared-preview generation. */
  const consentGenerationRef = useRef<number | null>(null);
  const consentProfileRef = useRef<AgentAuthorityProfileId | null>(null);
  const focus = useFocusHandoffs<AgentRunFocusTarget>();
  const capabilityHandoffFocusRef = useRef<
    'candidate' | 'goal' | 'procedure' | 'external' | null
  >(null);
  /**
   * A Jobs visit is an explicit UI handoff, not execution authority.  Keep a
   * fresh, component-local token so only the Project L visit we opened can
   * return focus here when that dialog closes.
   */
  const projectLJobsOpenerTokenRef = useRef<string | null>(null);
  const reviewFocusRequestedRef = useRef(false);
  const rendererRecoveryRequiredRef = useRef(false);
  const documentIdentityRef = useRef<EditorDocument | null>(currentDocument);
  /** Display-only listeners for the in-flight turn's streamed intent deltas. */
  const agentSaysLiveListenersRef = useRef(
    new Set<(text: string | null) => void>(),
  );
  const lastProviderDispatchStartedAtRef = useRef<number | null>(null);
  const runIdRef = useRef<string | null>(null);
  const runGoalRef = useRef<string | null>(null);
  const effectiveRunSourceRef = useRef(effectiveRunSource);
  effectiveRunSourceRef.current = effectiveRunSource;
  const currentPreviewSourceBinding = useCallback(() => {
    const source =
      runIdRef.current !== null
        ? runSourceRef.current
        : effectiveRunSourceRef.current;
    return Object.freeze({
      providerTransportKind:
        source === 'gemini'
          ? runIdRef.current !== null
            ? runProviderTransportKindRef.current
            : providerTransportKindRef.current
          : null,
      runSource: source,
    });
  }, []);
  /** Exact object identity for the document that owns the current live run. */
  const runDocumentRef = useRef<EditorDocument | null>(null);
  const journalRef = useRef<readonly AgentJournalEntryV1[]>([]);
  /** Tab-only raw receipt history; intentionally independent of Jobs data. */
  const cumulativeRawJournalRef = useRef<readonly AgentJournalEntryV1[]>([]);
  /** Latest-first, safe numerical reads only; never pixels or local identities. */
  const readResultsRef = useRef<readonly AgentReadResultV1[]>([]);
  /**
   * ADR 0031 (D6a): the pre-mutation half of a before/after pair. When a
   * proven mutation invalidates `readResultsRef` as current facts, the reads
   * move HERE instead of being destroyed, and ride subsequent requests as
   * `baselineReadResults` so the model can compare its own pre/post
   * measurements. Same shape and cap as `readResults`; reset with the run.
   */
  const baselineReadResultsRef = useRef<readonly AgentReadResultV1[]>([]);
  /** ADR 0031: harness-computed expectation outcome staged for exactly one outgoing turn. */
  const outcomeFeedbackForNextTurnRef = useRef<AgentOutcomeFeedbackV1 | null>(null);
  /** ADR 0031: closed policy-rejection feedback staged for exactly one outgoing turn. */
  const policyFeedbackForNextTurnRef = useRef<AgentPolicyFeedbackV1 | null>(null);
  /**
   * ADR 0033 (D6b): bounded one-slot retention of the reviewed pre-mutation
   * preview, so the next verify observation can carry it as its `before` part.
   * Replaced per approved mutation; cleared on revert and with the run.
   */
  const beforePreviewPartRef = useRef<AgentVerifyPreviewPartInputV1 | null>(null);
  /** ADR 0033: the locally computed diff heatmap retained as the `diff` part. */
  const diffHeatmapPartRef = useRef<AgentVerifyPreviewPartInputV1 | null>(null);
  /** ADR 0033: a validated document-space close-up rect from a visual-check proposal. */
  const pendingReviewCropRectRef = useRef<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null>(null);
  /**
   * ADR 0031/0033 shared reset: model-facing feedback and retained verify
   * parts are run-scoped. Every site that resets `readResultsRef` for a NEW
   * run identity (never the proven-mutation preservation sites) calls this so
   * one run's feedback can never ride another run's turn.
   */
  const clearModelFeedbackState = useCallback(() => {
    baselineReadResultsRef.current = Object.freeze([]);
    outcomeFeedbackForNextTurnRef.current = null;
    policyFeedbackForNextTurnRef.current = null;
    beforePreviewPartRef.current = null;
    diffHeatmapPartRef.current = null;
    pendingReviewCropRectRef.current = null;
  }, []);
  /** Local numerical checkpoint receipts only; no pixel buffers enter React state. */
  const checkpointDiffResultsRef = useRef<
    readonly AgentCheckpointDiffReceiptV1[]
  >([]);
  const [agentExportRequest, setAgentExportRequest] = useState<AgentExportRequestV1 | null>(null);
  const pendingCheckpointDiffRef = useRef(false);
  const checkpointBaselineDocumentRef = useRef<EditorDocument | null>(null);
  const selectRectReviewProposalRef =
    useRef<AgentSelectRectAdvisoryBindingV2 | null>(null);
  const selectRectReviewLiveRef = useRef<Pick<
    AgentSelectRectAdvisoryLiveContextV2,
    'actionId' | 'actionDigest' | 'observationDigest'
  > | null>(null);
  /** In-memory object-identity proof for the one immediately preceding Agent edit. */
  const mutationCheckpointRef = useRef<AgentMutationCheckpoint | null>(null);
  /**
   * Exact-object authority for a single local result capture. It exists only
   * after the latest non-skipped mutation receipt proves the current document
   * revision, and never grants a provider turn or another mutation.
   */
  const localReviewRecoveryRef = useRef<{
    readonly document: EditorDocument;
    readonly revision: number;
  } | null>(null);
  /** Local-only no-progress fence; provider payloads never receive this digest. */
  const rejectedProposalRef = useRef<{
    readonly count: number;
    readonly signature: string;
  } | null>(null);
  /**
   * React state is deliberately not the mutation authority: a same-tick
   * reentrant store subscriber can commit before React renders. This counter
   * is the synchronous, per-run budget fence used for dispatch decisions.
   */
  const mutationsRef = useRef(0);
  const mountedRef = useRef(true);
  const pendingProposalReviewRef = useRef<PendingProposalReview | null>(null);
  const interactiveCheckpointRef = useRef<{
    readonly jobId: string;
    readonly digest: string;
  } | null>(null);
  const runBindingsRef = useRef<{
    readonly goal: string;
    readonly source: string;
    readonly catalog: string;
    readonly engine: string;
  } | null>(null);
  const checkpointWritingRef = useRef(false);
  const checkpointEpochRef = useRef(0);
  /** Redacted recovery metadata only; never proposal, goal prose, or authority. */
  const hydratedCheckpointRef = useRef<unknown>(null);
  /** Persisted redacted receipts are retained only to extend their integrity chain. */
  const persistedCheckpointJournalRef = useRef<
    readonly InteractiveRunJournalProjectionV1[]
  >([]);
  const resultEligibilityRef = useRef<{
    readonly document: EditorDocument;
    readonly revision: number;
    readonly generation: number;
    readonly command: object;
    readonly tool: string;
    readonly visualEvidence: boolean;
    used: boolean;
  } | null>(null);
  const outcomeMemoryDatabaseRef = useRef<Pick<AutomationMemoryDatabase, 'recordInteractiveRunOutcome' | 'listInteractiveOutcomeExemplars'> | null>(
    null,
  );
  const candidateGenerationRef = useRef(0);
  // IMP15 lane F — bounded, in-tab, memory-only accepted-mutation ledger for
  // the Run → Procedure recorder (retention documented in that module). The
  // ref is the synchronous run-loop authority; the state mirror only renders
  // the terminal Save Run as Procedure card. Both reset with the run identity.
  const acceptedMutationLedgerRef = useRef<AgentAcceptedMutationLedgerV1>(
    EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  );
  const [acceptedMutationLedger, setAcceptedMutationLedger] =
    useState<AgentAcceptedMutationLedgerV1>(
      EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
    );
  // ADR 0026 — the repair attempt ledger. Attempts are per target and refunds
  // are per run, and that split is exactly what makes `refund-cap-reached`
  // reachable and keeps one step's distance history out of the next step's
  // convergence check; see the module docblock. Hand-rolled refs would
  // reintroduce the bug it exists to prevent, so this is the only counter.
  // It is run-scoped and is reset wherever the accepted-mutation ledger is.
  const repairLedgerRef = useRef<AgentRepairLedgerV1 | null>(null);
  repairLedgerRef.current ??= createAgentRepairLedgerV1();
  // The default-posture offer. Ref is the synchronous run-loop authority; the
  // state mirror renders the card, exactly like every other pair in this file.
  const repairOfferRef = useRef<AgentRepairOfferV1 | null>(null);
  const [repairOffer, setRepairOffer] = useState<AgentRepairOfferV1 | null>(
    null,
  );
  // The signed per-metric shortfall of the most recent reverted attempt.
  // `parseAgentTurnRequestV1` accepts a closed key set with no field for it, so
  // it stays local and operator-facing rather than being smuggled into a
  // free-text field; see the call sites in the run loop and the offer handler.
  const repairShortfallRef = useRef<
    readonly AgentRepairFailureContextEntryV1[]
  >([]);
  const [repairShortfall, setRepairShortfall] = useState<
    readonly AgentRepairFailureContextEntryV1[]
  >([]);
  if (!outcomeMemoryDatabaseRef.current)
    outcomeMemoryDatabaseRef.current = outcomeMemory ?? new AutomationMemoryDatabase();

  // The advisory read is tied to one exact review object. Clearing happens
  // before every lookup; a late result cannot survive a swap, resolution,
  // document change, or unmount.
  useEffect(() => {
    setProposalOutcomeMemory(null);
    const pending = pendingProposalReview;
    const query = pending ? proposalOutcomeMemoryQueryV1(pending.proposal) : null;
    if (!pending || !query) return;
    let active = true;
    void outcomeMemoryDatabaseRef.current!
      .listInteractiveOutcomeExemplars(query.capabilityId)
      .then((listed) => {
        if (!active || !mountedRef.current || pendingProposalReviewRef.current !== pending) return;
        setProposalOutcomeMemory(proposalOutcomeMemoryPresentationV1(query, listed.exemplars));
      })
      .catch(() => {
        // Memory is advisory. Read errors intentionally have no UI state.
      });
    return () => {
      active = false;
    };
  }, [pendingProposalReview]);

  // Closing the Agent workspace unmounts this component, and with it a
  // nonterminal run, its receipts, and its journal (applied edits stay undoable
  // in History). Publish that stake to the layout store so the shell's Close
  // control can confirm first — the same cost-stating honesty "Clear Run &
  // Receipts" has. Presentation state only: the flag grants nothing.
  useEffect(() => {
    useAgentWorkspaceStore
      .getState()
      .setLiveRunGuard(agentRunStageNeedsCloseGuard(stage));
    return () => {
      useAgentWorkspaceStore.getState().setLiveRunGuard(false);
    };
  }, [stage]);

  useEffect(() => {
    if (pendingProposalReview)
      focus.now({
        preventScroll: true,
        target: ['proposalDetailsHeading', 'decisionHeading'],
      });
  }, [focus, pendingProposalReview]);

  // IMP18 lane C — the plan card is a decision surface, so hand focus to its
  // heading when a new review mounts, exactly like the proposal review card
  // above. The resolver is the stable review identity: changing card-local
  // standing-preview consent must not steal focus back from its checkbox.
  const pendingPlanReviewResolver = pendingPlanReview?.resolve ?? null;
  useEffect(() => {
    if (pendingPlanReviewResolver)
      focus.now({
        preventScroll: true,
        scrollIntoView: { block: 'start' },
        target: 'planReviewHeading',
      });
  }, [focus, pendingPlanReviewResolver]);

  const acquireProcedureExecutionLease =
    useCallback((): ReviewedProcedureExecutionLease | null => {
      if (
        !executionAvailable ||
        procedureRecoveryBlocksAcquisition ||
        controllerRef.current ||
        executionOwnerRef.current !== null
      ) {
        return null;
      }
      const coordinated = reviewedProcedureV3RunCoordinator.acquire(() =>
        procedureAbortRef.current?.(),
      );
      if (!coordinated) return null;
      const generation = coordinated.generation;
      procedureExecutionGenerationRef.current = generation;
      executionOwnerRef.current = 'procedure';
      setExecutionOwner('procedure');
      let released = false;
      return Object.freeze({
        generation,
        isActive: () =>
          !released &&
          coordinated.isActive() &&
          executionOwnerRef.current === 'procedure' &&
          procedureExecutionGenerationRef.current === generation,
        release: () => {
          if (released) return;
          released = true;
          if (
            executionOwnerRef.current === 'procedure' &&
            procedureExecutionGenerationRef.current === generation
          ) {
            executionOwnerRef.current = null;
            if (mountedRef.current) setExecutionOwner(null);
          }
          coordinated.release();
        },
        onExactPublication: () => coordinated.onExactPublication(),
        detach: () => coordinated.detach(),
        settle: (outcome: 'idle' | 'recovery-required' | 'quarantined') =>
          coordinated.settle(outcome),
      });
    }, [executionAvailable, procedureRecoveryBlocksAcquisition]);

  const addTimeline = useCallback(
    (code: string, outcome: TimelineOutcome, turn = 0, detail?: string) => {
      setTimeline((entries) =>
        [
          ...entries,
          { code, ...(detail ? { detail } : {}), outcome, turn },
        ].slice(-12),
      );
      setStatusCode(code);
    },
    [],
  );

  const publishAgentSaysLive = useCallback((text: string | null) => {
    for (const listener of agentSaysLiveListenersRef.current) listener(text);
  }, []);

  const subscribeAgentSaysLive = useCallback(
    (listener: (text: string | null) => void) => {
      agentSaysLiveListenersRef.current.add(listener);
      return () => {
        agentSaysLiveListenersRef.current.delete(listener);
      };
    },
    [],
  );

  /** The single owner of the deferred-milestone list's ref/state pair. */
  const commitDeferredResults = useCallback(
    (next: readonly DeferredMilestoneResult[]) => {
      deferredResultsRef.current = next;
      setDeferredResults(next);
    },
    [],
  );

  const recordOneMutation = useCallback(() => {
    const next = Math.min(
      activeRunBudgetRef.current.maxMutations,
      mutationsRef.current + 1,
    );
    mutationsRef.current = next;
    setMutations(next);
    return next;
  }, []);

  /**
   * ADR 0026: returns one mutation-authority unit after a *proven* revert, and
   * only then. The justification is that the document is byte-identical to its
   * pre-attempt state; the callers below establish that fact before calling,
   * and the run-scoped `MAX_AGENT_REFUNDED_ATTEMPTS` cap in the repair ledger
   * keeps the number of such returns finite.
   */
  const refundOneMutation = useCallback(() => {
    const next = Math.max(0, mutationsRef.current - 1);
    mutationsRef.current = next;
    setMutations(next);
    return next;
  }, []);

  /** The single owner of the repair offer's ref/state mirror pair. */
  const commitRepairOffer = useCallback((next: AgentRepairOfferV1 | null) => {
    repairOfferRef.current = next;
    setRepairOffer(next);
  }, []);

  /** The single owner of the reverted-attempt shortfall ref/state pair. */
  const commitRepairShortfall = useCallback(
    (next: readonly AgentRepairFailureContextEntryV1[]) => {
      repairShortfallRef.current = next;
      setRepairShortfall(next);
    },
    [],
  );

  /**
   * ADR 0026 run-scoped repair state. Attempt counts, refunds, the pending
   * offer, and the last shortfall all belong to one run identity; a refund
   * granted in one run must never be spendable in the next.
   */
  const resetRepairState = useCallback(() => {
    repairLedgerRef.current?.reset();
    commitRepairOffer(null);
    commitRepairShortfall([]);
  }, [commitRepairOffer, commitRepairShortfall]);

  const consumeRemainingMutationAuthority = useCallback(() => {
    mutationsRef.current = activeRunBudgetRef.current.maxMutations;
    setMutations(activeRunBudgetRef.current.maxMutations);
  }, []);

  const revokePlanPreviewConsent = useCallback(() => {
    planPreviewConsentRef.current = null;
    planConsentGenerationRef.current = null;
    setPreviewConsentScope('generation');
  }, []);

  const planPreviewConsentIsLive = useCallback(() => {
    const documentId = useEditorStore.getState().document?.id ?? '';
    return agentPlanPreviewConsentIsLiveV1(
      planPreviewConsentRef.current,
      planStateRef.current,
      {
        documentId,
        runId: runIdRef.current ?? '',
        nowMs: Date.now(),
        // ADR 0023: the grant covers the completed plan's own terminal
        // verification — live until this run reaches a terminal stage.
        completionVerificationPending:
          stageRef.current !== 'finished' && stageRef.current !== 'stopped' && stageRef.current !== 'idle',
      },
    );
  }, []);

  const previewAuthorityMatches = useCallback(
    (candidate: PreparedPreview | null, requiresConsent: boolean): boolean => {
      if (
        !candidate ||
        previewPreparationRef.current ||
        candidate.generation !== previewGenerationRef.current ||
        useEditorStore.getState().document !== candidate.document ||
        candidate.document.id !== candidate.input.documentId ||
        candidate.document.revision !== candidate.input.documentRevision
      ) {
        return false;
      }
      const sourceBinding = currentPreviewSourceBinding();
      if (
        candidate.runSource !== sourceBinding.runSource ||
        candidate.providerTransportKind !==
          sourceBinding.providerTransportKind
      )
        return false;
      if (
        planConsentGenerationRef.current === candidate.generation &&
        !planPreviewConsentIsLive()
      )
        return false;
      if (
        requiresConsent &&
        (!previewPendingRef.current ||
          consentGenerationRef.current !== candidate.generation ||
          consentProfileRef.current !== 'interactive-s')
      )
        return false;
      try {
        const status = window.gimpshopAutomation?.getStatus();
        return (
          status?.document?.id === candidate.input.documentId &&
          status.document.revision === candidate.input.documentRevision
        );
      } catch {
        return false;
      }
    },
    [currentPreviewSourceBinding, planPreviewConsentIsLive],
  );

  const setProviderTransport = useCallback(
    (
      kind: 'companion' | 'hosted' | null,
      hosted: HostedAgentRunTransportV1 | null,
    ) => {
      providerTransportKindRef.current = kind;
      hostedTransportRef.current = kind === 'hosted' ? hosted : null;
      setProviderTransportKind(kind);
    },
    [],
  );

  const checkCompanion = useCallback(async () => {
    const previousTransportKind = providerTransportKindRef.current;
    const hadPreparedPreview =
      previewPendingRef.current ||
      consentGenerationRef.current !== null ||
      previewPreparationRef.current;
    const statusAfterRouteProbe = (
      nextKind: 'companion' | 'hosted' | null,
      fallback: string,
    ) =>
      runIdRef.current === null &&
      !controllerRef.current &&
      hadPreparedPreview &&
      previousTransportKind !== nextKind
        ? 'source-changed-recapture-required'
        : fallback;
    setCompanionState('checking');
    setStatusCode('checking-companion');
    // The dev loopback companion, where compiled in and ready, stays the
    // provider transport unchanged.
    if (loadAgentCompanion !== null) {
      try {
        const companion = await loadAgentCompanion();
        const status = await companion.getAgentCompanionStatus();
        if (!mountedRef.current) return;
        if (status.ready) {
          setProviderTransport('companion', null);
          setCompanionState('ready');
          setStatusCode(
            statusAfterRouteProbe('companion', 'companion-ready'),
          );
          return;
        }
        if (status.reason === 'incompatible') {
          setProviderTransport(null, null);
          setCompanionState('incompatible');
          setStatusCode(
            statusAfterRouteProbe(null, 'companion-incompatible'),
          );
          return;
        }
      } catch {
        // Fall through to the hosted probe; total absence is handled below.
      }
      if (!mountedRef.current) return;
    }
    // ADR 0029 follow-up: with no ready dev companion, the hosted Edge
    // Function transport may answer the provider path — doubly gated on the
    // hosted build config and a signed-in session, resolved as a pure
    // predicate before anything is offered. Absent or failed, the workspace
    // degrades to the keyless planner exactly like today's absent companion,
    // under the same `companion-unavailable` code the kill-path guarantees.
    let hosted: HostedAgentRunTransportV1 | null = null;
    try {
      hosted = await resolveHostedAgentRunTransportV1(hostedAccess);
    } catch {
      hosted = null;
    }
    if (!mountedRef.current) return;
    if (hosted) {
      setProviderTransport('hosted', hosted);
      setCompanionState('ready');
      setStatusCode(statusAfterRouteProbe('hosted', 'companion-ready'));
    } else {
      setProviderTransport(null, null);
      setCompanionState('unavailable');
      setStatusCode(
        statusAfterRouteProbe(null, 'companion-unavailable'),
      );
    }
  }, [hostedAccess, setProviderTransport]);

  useEffect(() => {
    mountedRef.current = true;
    void checkCompanion();
    return () => {
      mountedRef.current = false;
    };
  }, [checkCompanion]);

  useEffect(() => {
    if (!libraryHydrated) void hydrateLibrary();
  }, [hydrateLibrary, libraryHydrated]);

  useEffect(() => {
    if (
      handoffProjectId &&
      libraryProjects.some((project) => project.id === handoffProjectId)
    )
      return;
    setHandoffProjectId(libraryProjects[0]?.id ?? '');
  }, [handoffProjectId, libraryProjects]);

  const invalidatePreviewAuthority = useCallback(
    (options?: {
      preserveLocalRecovery?: boolean;
      preserveGeneration?: boolean;
    }) => {
      selectRectReviewProposalRef.current = null;
      selectRectReviewLiveRef.current = null;
      const generation = options?.preserveGeneration
        ? previewGenerationRef.current
        : previewGenerationRef.current + 1;
      if (!options?.preserveGeneration)
        previewGenerationRef.current = generation;
      previewPendingRef.current = false;
      consentGenerationRef.current = null;
      consentProfileRef.current = null;
      planConsentGenerationRef.current = null;
      setPreview(null);
      setPreviewTransferState('awaiting-consent');
      setConsented(false);
      if (!options?.preserveLocalRecovery)
        localReviewRecoveryRef.current = null;
      return generation;
    },
    [],
  );

  // IMP15 lane E — a changed run source (an explicit choice, or the `auto`
  // default flipping with companion availability) invalidates the prepared
  // preview and consent exactly like a goal edit: consent given under one
  // source's copy can never be spent under the other's. A live run is
  // unaffected — it keeps the source captured at its start.
  useEffect(() => {
    if (runSourceInvalidationRef.current === effectivePreviewBindingKey) return;
    runSourceInvalidationRef.current = effectivePreviewBindingKey;
    if (controllerRef.current || runIdRef.current !== null) return;
    const hadPreparedPreview =
      previewPendingRef.current ||
      consentGenerationRef.current !== null ||
      previewPreparationRef.current;
    invalidatePreviewAuthority();
    setLocalPlannerIntent(null);
    setLocalPlannerNotice(null);
    // ADR 0046: the arming acknowledgement described one specific route. A
    // changed source means it no longer describes what would be sent, so it is
    // withdrawn rather than carried over — the same reasoning that tears down
    // the preview consent above.
    setBrowserProviderArmed(false);
    if (hadPreparedPreview) {
      setStage('idle');
      setStatusCode('source-changed-recapture-required');
    }
  }, [effectivePreviewBindingKey, invalidatePreviewAuthority, setStage]);

  /**
   * ADR 0046 — which BYO-key sources are selectable at all. This asks the store
   * only which providers have a key, never what the key is, and it resolves to
   * an empty list in every non-agentic artifact, so the picker below shows
   * nothing new there. Re-read when the workspace opens rather than watched:
   * the key changes by an explicit operator gesture, which re-runs this itself.
   */
  const refreshStoredBrowserProviders = useCallback(async () => {
    const offered: AgentBrowserProviderSourceV1[] = [];
    for (const source of AGENT_BROWSER_PROVIDER_SOURCES_V1) {
      if (await browserProviderKeyStoredV1(AGENT_BROWSER_PROVIDER_FOR_SOURCE_V1[source])) {
        offered.push(source);
      }
    }
    if (mountedRef.current) setStoredBrowserProviders(Object.freeze(offered));
  }, []);

  useEffect(() => {
    void refreshStoredBrowserProviders();
  }, [refreshStoredBrowserProviders]);

  /**
   * Detaches every provider/checkpoint authority at a hard run boundary — a
   * checked human Undo or a milestone-assertion auto-undo — so the reverted
   * state can never be resent. Divergences between the sites are explicit:
   *
   * - `runDocument` keeps the live store document bound for continuing display
   *   state (the in-loop auto-undo site), or `null` to close the run entirely.
   * - The in-loop auto-undo site deliberately leaves renderer-recovery and
   *   pause/stop flags untouched (`resetInteractionFlags: false`): the run
   *   loop is still unwinding and settles them itself.
   */
  const detachRunAuthority = useCallback(
    (options: {
      readonly runDocument: EditorDocument | null;
      readonly resetInteractionFlags: boolean;
    }) => {
      providerExecutionGenerationRef.current += 1;
      runIdRef.current = null;
      runGoalRef.current = null;
      runDocumentRef.current = options.runDocument;
      runBindingsRef.current = null;
      hydratedCheckpointRef.current = null;
      interactiveCheckpointRef.current = null;
      persistedCheckpointJournalRef.current = [];
      checkpointEpochRef.current += 1;
      checkpointDiffResultsRef.current = Object.freeze([]);
      pendingCheckpointDiffRef.current = false;
      checkpointBaselineDocumentRef.current = null;
      mutationCheckpointRef.current = null;
      localReviewRecoveryRef.current = null;
      rejectedProposalRef.current = null;
      resultEligibilityRef.current = null;
      // IMP15 lane F: run identity cleared — drop the accepted-mutation ledger.
      acceptedMutationLedgerRef.current =
        EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
      setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
      // ADR 0026: run identity cleared — drop the repair attempt ledger,
      // the pending offer, and the last shortfall. Refunds are run-scoped,
      // so they must never survive into a different run.
      resetRepairState();
      // ADR 0046: run identity cleared — the key authorization dies with it.
      // Revoking rather than merely dropping the reference means a binding some
      // in-flight closure still holds cannot spend one more turn.
      revokeAgentBrowserProviderGrantV1(runBrowserGrantRef.current);
      runBrowserGrantRef.current = null;
      runBrowserTransportRef.current = null;
      setBrowserProviderArmed(false);
      if (options.resetInteractionFlags) {
        rendererRecoveryRequiredRef.current = false;
        pauseRequestedRef.current = false;
        stopRequestedRef.current = false;
      }
      invalidatePreviewAuthority();
      if (options.resetInteractionFlags) setRendererRecoveryRequired(false);
    },
    [invalidatePreviewAuthority, resetRepairState],
  );

  /** Resolves exactly once; a late click cannot revive a discarded proposal. */
  /**
   * Disposes the per-review preview coordinator (the coordinator itself
   * proves restore before its cancelled outcomes resolve) and clears every
   * transient preview artifact. Safe to call repeatedly; never touches run,
   * consent, or budget state.
   */
  const teardownProposalPreview = useCallback(() => {
    const coordinator = proposalPreviewCoordinatorRef.current;
    const comparison = proposalOptionComparisonRef.current;
    if (comparison) coordinator?.discardStrengthVariants(comparison.set);
    proposalOptionComparisonRef.current = null;
    proposalPreviewOperationRef.current?.controller.abort();
    proposalPreviewOperationRef.current = null;
    coordinator?.dispose();
    proposalPreviewCoordinatorRef.current = null;
    if (!mountedRef.current) return;
    setProposalPreviewImage(null);
    setProposalPreviewNotice(null);
    setProposalPreviewBusy(false);
    setProposalOptionComparison(null);
  }, []);

  /**
   * ADR 0013. Declining is the fail-closed outcome for a plan card that is
   * torn down rather than answered, so every Stop, abort, document switch, and
   * trust-dial change resolves it the safe way.
   */
  const resolvePendingPlanReview = useCallback(
    (decision: 'approve' | 'decline') => {
      const pending = pendingPlanReviewRef.current;
      if (!pending) return;
      pendingPlanReviewRef.current = null;
      setPendingPlanReview(null);
      pending.resolve(decision);
    },
    [],
  );

  const awaitPlanReview = useCallback(
    (view: AgentRunPlanViewV1, signal: AbortSignal): Promise<'approve' | 'decline'> =>
      new Promise((resolve) => {
        let settled = false;
        const finish = (decision: 'approve' | 'decline') => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', abort);
          resolve(decision);
        };
        const abort = () => finish('decline');
        // Installed before the actionable card renders: Stop wins even if a
        // click and a late abort land in the same tick.
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) return abort();
        const pending = Object.freeze({ view, resolve: finish });
        pendingPlanSharePreviewsRef.current = false;
        const review = Object.freeze({
          ...pending,
          sharePreviews: false,
          unservedClauses: planUnservedClausesRef.current,
        });
        pendingPlanReviewRef.current = review;
        setPendingPlanReview(review);
      }),
    [],
  );

  const resolvePendingProposalReview = useCallback(
    (decision: ProposalDecision) => {
      // A pending plan card is a review surface too, and the two are never
      // pending at once, so this runs before the early return below.
      resolvePendingPlanReview('decline');
      const pending = pendingProposalReviewRef.current;
      if (!pending) return;
      pendingProposalReviewRef.current = null;
      // A staged strength-variant swap belongs to this review alone.
      if (decision !== 'approve') approvedProposalOverrideRef.current = null;
      teardownProposalPreview();
      setProposalOutcomeMemory(null);
      setPendingProposalReview(null);
      setFeedbackNotice(null);
      pending.resolve(decision);
    },
    [resolvePendingPlanReview, teardownProposalPreview],
  );

  const awaitProposalReview = useCallback(
    (
      conversation: AgentConversationInputV1,
      details: ProposalReviewDetails | null,
      expectation: AgentOutcomeExpectationParseV1 | null,
      proposal: AgentProposalV1,
      planRelation: ProposalPlanRelation,
      reviewDocument: EditorDocument,
      signal: AbortSignal,
    ): Promise<ProposalDecision> =>
      new Promise((resolve) => {
        let settled = false;
        const finish = (decision: ProposalDecision) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', abort);
          resolve(decision);
        };
        const abort = () => finish('stop');
        // Install this before rendering the actionable review UI. Abort/Stop wins
        // even if a click and a late provider completion occur in the same tick.
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) return abort();
        const pending: PendingProposalReview = Object.freeze({
          conversation,
          details,
          expectation,
          proposal,
          planRelation,
          document: reviewDocument,
          previewRequest: proposalPreviewableRequest(proposal, reviewDocument),
          resolve: finish,
        });
        pendingProposalReviewRef.current = pending;
        setPendingProposalReview(pending);
      }),
    [],
  );

  const clearRunForDocumentChange = useCallback(() => {
    revokePlanPreviewConsent();
    // A same-id/revision replacement is still a different authority object.
    // Detach every live-run witness before the new document can prepare or
    // dispatch a provider turn; the redacted Jobs record remains durable.
    providerExecutionGenerationRef.current += 1;
    stopRequestedRef.current = true;
    resolvePendingProposalReview('stop');
    controllerRef.current?.abort();
    runIdRef.current = null;
    runGoalRef.current = null;
    runDocumentRef.current = null;
    runBindingsRef.current = null;
    interactiveCheckpointRef.current = null;
    persistedCheckpointJournalRef.current = [];
    checkpointEpochRef.current += 1;
    journalRef.current = [];
    cumulativeRawJournalRef.current = [];
    // ADR 0024 amendment: the run record is cleared, so its remainder is too.
    setRunUnservedClauses(null);
    // ADR 0034: the run record is cleared, so its preset resolutions are too —
    // a later run's plan must never be pinned to another run's shipped values.
    planPresetResolutionsRef.current = [];
    readResultsRef.current = Object.freeze([]);
    clearModelFeedbackState();
    checkpointDiffResultsRef.current = Object.freeze([]);
    pendingCheckpointDiffRef.current = false;
    mutationCheckpointRef.current = null;
    resultEligibilityRef.current = null;
    rejectedProposalRef.current = null;
    rendererRecoveryRequiredRef.current = false;
    setRendererRecoveryRequired(false);
    mutationsRef.current = 0;
    // IMP15 lane F: run identity cleared — drop the accepted-mutation ledger.
    acceptedMutationLedgerRef.current = EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
    setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
    // ADR 0026: run identity cleared — drop the repair attempt ledger,
    // the pending offer, and the last shortfall. Refunds are run-scoped,
    // so they must never survive into a different run.
    resetRepairState();
    invalidatePreviewAuthority();
    setResultConversation(null);
    setResultVerdict(null);
    setResultDiff(null);
    // A document switch expires the run's allowlist scope and its deferred
    // review debt together; the trust dial resets itself via its scope props.
    commitDeferredResults([]);
    pendingOperatorFeedbackRef.current = null;
    setRememberKeptResult(false);
    setTurns(0);
    setMutations(0);
    setVisuals(0);
    setStage('stopped');
    setStatusCode('document-changed-during-action');
    setTimeline([
      { code: 'document-changed-during-action', outcome: 'failed', turn: 0 },
    ]);
    setCheckpointStatus(CHECKPOINT_STATUS_COPY['active-document-switched']);
  }, [
    commitDeferredResults,
    invalidatePreviewAuthority,
    resetRepairState,
    resolvePendingProposalReview,
    revokePlanPreviewConsent,
  ]);

  // Document identity is an authority boundary. A same-id/revision object
  // replacement must remove old pixels and consent before another turn could
  // observe them; a preview captured for the new exact object is retained.
  useEffect(() => {
    // The store raises its isolation flag around exactly the disposable
    // reverted-document window, so a transient branch publication (proposal
    // previews, strength variants, and the sibling candidate sheet) never
    // reads as an operator document switch; the settle path re-checks
    // identity fail-closed once the branch restores.
    if (automationTransientBranchActive(useEditorStore.getState())) return;
    const changed = documentIdentityRef.current !== currentDocument;
    documentIdentityRef.current = currentDocument;
    if (!changed) return;
    if (
      runDocumentRef.current !== null &&
      runDocumentRef.current !== currentDocument
    ) {
      clearRunForDocumentChange();
      return;
    }
    if (
      preview?.document === currentDocument &&
      preview.generation === previewGenerationRef.current
    )
      return;
    invalidatePreviewAuthority();
  }, [
    clearRunForDocumentChange,
    currentDocument,
    invalidatePreviewAuthority,
    revokePlanPreviewConsent,
    preview,
  ]);

  useEffect(() => {
    if (
      !reviewFocusRequestedRef.current ||
      preview?.document !== currentDocument
    )
      return;
    const outcome = focus.resolve({
      target: previewPendingRef.current
        ? ['reviewRequiredHeading', 'reviewConsent']
        : 'reviewRequiredHeading',
    });
    if (outcome === 'no-target') return;
    reviewFocusRequestedRef.current = false;
  }, [currentDocument, focus, preview, previewTransferState, stage, statusCode]);

  useEffect(() => {
    if (rendererRecoveryRequired) focus.now('rendererWarning');
  }, [focus, rendererRecoveryRequired]);

  useEffect(() => {
    const newest = timeline[timeline.length - 1];
    if (
      newest?.code === 'local-review-project-add-failed' ||
      newest?.code === 'local-review-handoff-failed'
    ) {
      focus.now('localRegionRecovery');
    }
  }, [focus, timeline]);
  useEffect(() => {
    const restoreProjectLFocus = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const detail = event.detail;
      if (
        !detail ||
        typeof detail !== 'object' ||
        (detail as { opener?: unknown }).opener !== 'project-l' ||
        (detail as { token?: unknown }).token !==
          projectLJobsOpenerTokenRef.current
      )
        return;
      // One closure signal consumes the token. A late duplicate must not steal
      // focus from the user's next action.
      projectLJobsOpenerTokenRef.current = null;
      focus.afterFrame({ preventScroll: true, target: 'projectLProfile' });
    };
    window.addEventListener(
      'gimpshop:automation-jobs-closed',
      restoreProjectLFocus,
    );
    return () =>
      window.removeEventListener(
        'gimpshop:automation-jobs-closed',
        restoreProjectLFocus,
      );
  }, [focus]);

  useEffect(
    () => () => {
      mountedRef.current = false;
      previewGenerationRef.current += 1;
      consentGenerationRef.current = null;
      consentProfileRef.current = null;
      localReviewRecoveryRef.current = null;
      selectRectReviewProposalRef.current = null;
      selectRectReviewLiveRef.current = null;
      controllerRef.current?.abort();
      providerExecutionGenerationRef.current += 1;
      candidateGenerationRef.current += 1;
      procedureExecutionGenerationRef.current += 1;
      executionOwnerRef.current = null;
      approvedProposalOverrideRef.current = null;
      // Unmount teardown: the coordinator cancels its live branch
      // cooperatively and proves restore before resolving.
      proposalPreviewCoordinatorRef.current?.dispose();
      proposalPreviewCoordinatorRef.current = null;
    },
    [],
  );

  const prepareExactPreview = useCallback(
    async (
      options: {
        resetVisualBudget?: boolean;
        purpose?: 'provider-review' | 'post-commit-review' | 'local-recovery';
      } = {},
    ): Promise<PreparedPreview | null> => {
      if (previewPreparationRef.current) return null;
      const purpose = options.purpose ?? 'provider-review';
      // Revoke an older checked preview synchronously, before the first await.
      // A late capture can only publish if this exact generation remains live.
      const generation = invalidatePreviewAuthority({
        preserveLocalRecovery: purpose !== 'provider-review',
      });
      previewPreparationRef.current = true;
      previewPreparationPurposeRef.current = purpose;
      const api = window.gimpshopAutomation;
      const expectedDocument = useEditorStore.getState().document;
      const previewSourceBinding = currentPreviewSourceBinding();
      let before: AutomationEditorStatus | undefined;
      try {
        before = api?.getStatus();
      } catch {
        setStage('stopped');
        addTimeline('exact-preview-unavailable', 'failed');
        previewPreparationRef.current = false;
        return null;
      }
      const visualCount = options.resetVisualBudget ? 0 : visuals;
      if (visualCount >= activeRunBudgetRef.current.maxVisualObservations) {
        setStage('finished');
        addTimeline('visual-budget-exhausted', 'rejected');
        previewPreparationRef.current = false;
        return null;
      }
      if (
        !api ||
        !actions ||
        !before?.document ||
        !expectedDocument ||
        expectedDocument.id !== before.document.id ||
        expectedDocument.revision !== before.document.revision
      ) {
        addTimeline('document-or-canvas-unavailable', 'rejected');
        previewPreparationRef.current = false;
        return null;
      }
      const beforeDocument = before.document;
      setStage('preparing-preview');
      setStatusCode('preparing-exact-preview');
      try {
        const previewIsCurrent = () => {
          const after = api.getStatus();
          return (
            mountedRef.current &&
            previewGenerationRef.current === generation &&
            currentPreviewSourceBinding().runSource ===
              previewSourceBinding.runSource &&
            currentPreviewSourceBinding().providerTransportKind ===
              previewSourceBinding.providerTransportKind &&
            statusFenceMatches(before, after) &&
            useEditorStore.getState().document === expectedDocument
          );
        };
        const adaptiveCapture = await captureAdaptiveAgentPreview({
          capture: async () =>
            actions.snapshotComposite({
              documentId: beforeDocument.id,
              expectedDocument,
              expectedRevision: beforeDocument.revision,
              includeDataUrl: true,
              maxBytes: AGENT_PREVIEW_MAX_BYTES,
              // ADR 0033 fidelity raise: capture at the 1024 protocol ceiling.
              maxEdge: AGENT_PREVIEW_INITIAL_EDGE,
              minEdge: AGENT_PREVIEW_MIN_EDGE,
            }),
          isCurrent: previewIsCurrent,
        });
        if (
          adaptiveCapture.kind !== 'success' ||
          !adaptiveCapture.capture.dataUrl
        ) {
          throw new Error('snapshot-unavailable');
        }
        const snapshot = adaptiveCapture.capture;
        if (!previewIsCurrent()) {
          throw new Error('stale-preview');
        }
        const input: AgentObservationSnapshotInput = {
          byteLength: snapshot.blob.size,
          dataUrl: snapshot.dataUrl,
          documentId: beforeDocument.id,
          documentRevision: beforeDocument.revision,
          height: snapshot.height,
          sha256: await sha256Blob(snapshot.blob),
          width: snapshot.width,
        };
        if (!previewIsCurrent()) throw new Error('stale-preview');
        const prepared = {
          dataUrl: snapshot.dataUrl,
          document: expectedDocument,
          generation,
          input,
          providerTransportKind: previewSourceBinding.providerTransportKind,
          runSource: previewSourceBinding.runSource,
        };
        if (!mountedRef.current || previewGenerationRef.current !== generation)
          throw new Error('stale-preview');
        const localOnly =
          purpose === 'local-recovery' || stopRequestedRef.current;
        const autoConsented =
          !localOnly &&
          planPreviewConsentIsLive();
        setPreview(prepared);
        setPreviewTransferState(localOnly ? 'local-only' : 'awaiting-consent');
        previewPendingRef.current = !localOnly;
        consentGenerationRef.current = autoConsented ? generation : null;
        consentProfileRef.current = autoConsented ? 'interactive-s' : null;
        planConsentGenerationRef.current = autoConsented ? generation : null;
        setConsented(autoConsented);
        setVisuals((count) => (options.resetVisualBudget ? 1 : count + 1));
        if (localOnly) {
          setStage('stopped');
          addTimeline('final-preview-prepared-locally', 'ok');
        } else {
          setStage('awaiting-consent');
          addTimeline('exact-preview-prepared', 'ok');
        }
        return prepared;
      } catch {
        setStage('stopped');
        if (purpose !== 'provider-review') {
          rendererRecoveryRequiredRef.current = true;
          setRendererRecoveryRequired(true);
        }
        addTimeline('exact-preview-unavailable', 'failed');
        return null;
      } finally {
        previewPreparationRef.current = false;
        previewPreparationPurposeRef.current = null;
      }
    },
    [
      actions,
      addTimeline,
      currentPreviewSourceBinding,
      invalidatePreviewAuthority,
      planPreviewConsentIsLive,
      visuals,
    ],
  );

  const executeProposal = useCallback(
    async (
      proposal: AgentProposalV1,
      actionId: string,
      actionDigest: string,
      turn: number,
      runGoal: string,
      observedStatus: AutomationEditorStatus,
      observedDocument: EditorDocument,
      observation: Awaited<ReturnType<typeof buildAgentObservationV1>>,
      signal: AbortSignal,
      approvedPlanStep: AgentExecutionPolicyOptions['approvedPlanStep'],
    ): Promise<'continue' | 'pause' | 'finish' | 'stop'> => {
      const api = window.gimpshopAutomation;
      if (!api) return 'stop';
      const stoppedBeforeExecution = () =>
        signal.aborted || stopRequestedRef.current;
      /** Passed into direct executors so a queued Web Lock cannot outlive Stop. */
      const assertRunStillActive = () =>
        !signal.aborted &&
        !stopRequestedRef.current &&
        executionOwnerRef.current === 'gemini' &&
        controllerRef.current?.signal === signal &&
        runIdRef.current !== null &&
        runGoalRef.current === runGoal;
      if (stoppedBeforeExecution()) return 'stop';
      const revisionBefore = observedStatus.document?.revision ?? 0;

      let currentStatus: AutomationEditorStatus;
      let staleReason: Awaited<
        ReturnType<typeof agentObservationFenceStaleness>
      >;
      try {
        currentStatus = api.getStatus();
        staleReason = await agentObservationFenceStaleness(
          observation,
          currentStatus,
          [],
        );
      } catch {
        addTimeline('observation-fence-check-failed', 'failed', turn);
        setStage('stopped');
        return 'stop';
      }
      // Stop can arrive while the async fence digest is in flight. No local
      // action may begin after it wins, even when the fence itself is valid.
      if (stoppedBeforeExecution()) return 'stop';
      if (staleReason) {
        addTimeline('stale-' + staleReason, 'rejected', turn);
        setStage('stopped');
        return 'stop';
      }
      if (useEditorStore.getState().document !== observedDocument) {
        addTimeline('stale-local-document-object', 'rejected', turn);
        setStage('stopped');
        return 'stop';
      }

      const requireVisualReview = async (
        tool: string,
      ): Promise<'pause' | 'finish'> => {
        const localFinalReview = turn >= activeRunBudgetRef.current.maxTurns;
        addTimeline('visual-check-required', 'ok', turn);
        reviewFocusRequestedRef.current = true;
        const prepared = await prepareExactPreview();
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          'validation',
          tool,
          prepared ? 'ok' : 'failed',
          prepared ? 'visual-observation' : 'none',
          revisionBefore,
          revisionBefore,
          prepared ? 'review-required' : 'no-safe-action',
          prepared ? null : 'execution-failed',
        );
        if (localFinalReview) {
          if (prepared) {
            previewPendingRef.current = false;
            setPreviewTransferState('local-only');
            setConsented(false);
            addTimeline('final-preview-prepared-locally', 'ok', turn);
          }
          setStage('finished');
          return 'finish';
        }
        return 'pause';
      };

      if (agentGoalRequiresLocalRegionReview(runGoal)) {
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          'validation',
          'none',
          'ok',
          'local-region-review',
          revisionBefore,
          revisionBefore,
          'review-required',
          null,
        );
        addTimeline('local-region-review-required', 'ok', turn);
        setStage('paused');
        return 'pause';
      }
      if (proposal.kind === 'visual-check') {
        // ADR 0033: an optional close-up rect frames a 1:1 crop part on the
        // next consented observation. The trusted-rect idiom applies — a rect
        // outside the live document bounds rejects the call (taught via the
        // ordinary rejected-proposal path) instead of being clamped.
        if (proposal.rect !== undefined) {
          const trustedRect = parseAgentDocumentPixelRectV2(
            { ...proposal.rect },
            {
              width: observedDocument.width,
              height: observedDocument.height,
            },
          );
          if (!trustedRect) {
            journalRef.current = appendJournal(
              journalRef.current,
              turn,
              actionId,
              'validation',
              'none',
              'rejected',
              'none',
              revisionBefore,
              revisionBefore,
              'no-safe-action',
              'validation-failed',
            );
            addTimeline('visual-check-rect-out-of-bounds', 'rejected', turn);
            return 'continue';
          }
          pendingReviewCropRectRef.current = Object.freeze({
            x: trustedRect.x,
            y: trustedRect.y,
            width: trustedRect.width,
            height: trustedRect.height,
          });
        }
        return requireVisualReview('none');
      }
      if (proposal.kind === 'local-region-review') {
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          'validation',
          'none',
          'ok',
          'local-region-review',
          revisionBefore,
          revisionBefore,
          'review-required',
          null,
        );
        addTimeline('local-region-review-required', 'ok', turn);
        setStage('paused');
        return 'pause';
      }
      if (proposal.kind === 'finish') {
        if (
          !agentJournalHasPostMutationVisualEvidenceV1(
            combinedRawJournal(
              cumulativeRawJournalRef.current,
              journalRef.current,
            ),
          )
        )
          return requireVisualReview('none');
        // IMP15 lane E — local finishes get local status copy; the Gemini
        // wording would misattribute a provider that was never involved.
        addTimeline(
          (runSourceRef.current === 'local-planner' ? 'local-agent-' : 'agent-') +
            proposal.outcomeCode,
          'ok',
          turn,
        );
        setStage('finished');
        return 'finish';
      }
      if (proposal.kind === 'capability-gap') {
        if (
          !agentJournalHasPostMutationVisualEvidenceV1(
            combinedRawJournal(
              cumulativeRawJournalRef.current,
              journalRef.current,
            ),
          )
        )
          return requireVisualReview('none');
        addTimeline('capability-gap-' + proposal.reasonCode, 'rejected', turn);
        setStage('finished');
        return 'finish';
      }
      // ADR 0013 plan proposals are described, reviewed, and resolved entirely
      // in the dispatch loop's plan-review branch, which never reaches an
      // executor. A plan arriving here would mean a local routing error, so
      // fail closed rather than fall through into the tool-call path.
      if (proposal.kind === 'plan-proposal') {
        addTimeline('agent-plan-not-executable', 'rejected', turn);
        setStage('stopped');
        return 'stop';
      }

      // A receipt-confirmed edit is not evidence that its visual result is
      // suitable for another edit. A provider can still repeat a proposal, so
      // enforce the inspect → act → verify checkpoint at the local authority
      // boundary before the next mutation reaches an executor.
      if (
        proposalConsumesMutationV1(proposal) &&
        !agentJournalHasPostMutationVisualEvidenceV1(
          combinedRawJournal(
            cumulativeRawJournalRef.current,
            journalRef.current,
          ),
        )
      ) {
        return requireVisualReview(proposal.tool);
      }

      // Protocol parsers deliberately use null-prototype arrays for untrusted
      // provider DTOs. The shared generic call adapter treats arrays as normal
      // JSON arrays, so detach this one closed read DTO into ordinary containers
      // before policy classification. The strict parser below remains authority.
      const rawInspectionMetrics =
        proposal.tool === 'gimpshop.inspect_image' ||
        proposal.tool === 'gimpshop.inspect_rect'
          ? proposal.args.metrics
          : undefined;
      const inspectionArguments =
        proposal.tool === 'gimpshop.inspect_image' ||
        proposal.tool === 'gimpshop.inspect_rect'
          ? {
              metrics: Array.isArray(rawInspectionMetrics)
                ? denseList(rawInspectionMetrics)
                : rawInspectionMetrics,
              scope: proposal.args.scope,
              ...(proposal.tool === 'gimpshop.inspect_rect'
                ? { rect: proposal.args.rect }
                : {}),
            }
          : null;
      const call =
        proposal.tool === 'gimpshop.apply_recipe' ||
        proposal.tool === 'gimpshop.validate_recipe'
          ? { arguments: { recipe: proposal.args }, name: proposal.tool }
          : {
              arguments: inspectionArguments ?? proposal.args,
              name: proposal.tool,
            };
      let policy: ReturnType<typeof classifyAgentExecutionCall>;
      try {
        // This is derived again at the final local execution fence, not from
        // provider arguments or a prior graph. A missing/mismatched witness is
        // intentionally passed as unavailable so effect toggles fail closed.
        const observedEffectStates = observedEffectStatesForPolicy(
          observedDocument,
          observation.documentGraph,
        );
        policy = classifyAgentExecutionCall(call, {
          activeLayerHandle: observation.documentGraph?.activeHandle ?? null,
          basedOnStatus: observedStatus,
          goal: runGoal,
          observedEffectStates: observedEffectStates ?? undefined,
          approvedPlanStep,
          status: currentStatus,
        });
      } catch {
        addTimeline('execution-policy-check-failed', 'failed', turn);
        setStage('stopped');
        return 'stop';
      }
      if (policy.disposition === 'local-region-review-required') {
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          'validation',
          proposal.tool,
          'ok',
          'local-region-review',
          revisionBefore,
          revisionBefore,
          'review-required',
          null,
        );
        addTimeline('local-region-review-required', 'ok', turn);
        setStage('paused');
        return 'pause';
      }
      if (policy.disposition === 'visual-check-required') {
        return requireVisualReview(proposal.tool);
      }
      if (
        policy.disposition !== 'read-only-auto-executable' &&
        policy.disposition !== 'reversible-recipe-auto-executable'
      ) {
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          'validation',
          proposal.tool,
          'rejected',
          'none',
          revisionBefore,
          revisionBefore,
          'no-safe-action',
          'validation-failed',
        );
        const rejectionSignature =
          actionDigest + ':' + proposal.tool + ':' + policy.code;
        const previousRejection = rejectedProposalRef.current;
        rejectedProposalRef.current =
          previousRejection?.signature === rejectionSignature
            ? {
                count: previousRejection.count + 1,
                signature: rejectionSignature,
              }
            : { count: 1, signature: rejectionSignature };
        // ADR 0031 (D3): a rejection that can teach gets a taught grace turn.
        // The closed policy code maps to a pinned hint id and rides the next
        // request as `policyFeedback`; the first two identical rejections each
        // produce a feedback-bearing turn, the third ends the run exactly as
        // the old second strike did. A code outside the feedback vocabulary
        // keeps the historical two-strike fence.
        const policyFeedback = buildAgentPolicyFeedbackV1(
          proposal.tool,
          policy.code,
        );
        if (rejectedProposalRef.current.count >= (policyFeedback ? 3 : 2)) {
          addTimeline('repeated-rejected-proposal', 'rejected', turn);
          setStage('finished');
          return 'finish';
        }
        policyFeedbackForNextTurnRef.current = policyFeedback;
        addTimeline(policy.code, 'rejected', turn, policy.message);
        return 'continue';
      }

      if (proposal.tool === 'gimpshop.request_export') {
        setAgentExportRequest(proposal.args as unknown as AgentExportRequestV1);
        journalRef.current = appendJournal(journalRef.current, turn, actionId, 'execution', proposal.tool, 'ok', 'none', revisionBefore, revisionBefore, 'review-required', null);
        addTimeline('agent-export-review-requested', 'ok', turn);
        setStage('paused');
        return 'pause';
      }

      if (stoppedBeforeExecution()) return 'stop';
      setStage('executing');
      let mutationCounted = false;
      const stopForUncertainCommit = async (
        tool: string,
        code:
          | 'commit-state-uncertain'
          | 'rollback-integrity-failed' = 'commit-state-uncertain',
        revisionAfter = revisionBefore,
      ): Promise<'stop'> => {
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          'execution',
          tool,
          'failed',
          'mutation',
          revisionBefore,
          revisionAfter,
          'review-required',
          'execution-failed',
        );
        if (!mutationCounted) {
          recordOneMutation();
          mutationCounted = true;
        }
        addTimeline(code, 'failed', turn);
        const prepared = await prepareExactPreview();
        if (prepared) {
          previewPendingRef.current = false;
          setPreviewTransferState('local-only');
          setConsented(false);
          addTimeline('final-preview-prepared-locally', 'ok', turn);
        }
        setStage('stopped');
        return 'stop';
      };
      const prepareLocalOnlyRecovery = async (
        reviewActionId: string,
        revisionAfter: number,
      ): Promise<void> => {
        const prepared = await prepareExactPreview();
        if (!prepared) return;
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          reviewActionId,
          'validation',
          'none',
          'ok',
          'visual-observation',
          revisionAfter,
          revisionAfter,
          'review-required',
          null,
        );
        previewPendingRef.current = false;
        setPreviewTransferState('local-only');
        setConsented(false);
        addTimeline('final-preview-prepared-locally', 'ok', turn);
      };
      const takePriorCheckpoint = (): AgentMutationCheckpoint | null => {
        const checkpoint = mutationCheckpointRef.current;
        mutationCheckpointRef.current = null;
        return checkpoint;
      };
      const acceptedSuccessorRef: { current: EditorDocument | null } = {
        current: null,
      };
      const acceptCheckedDocumentSuccessor = (successor: EditorDocument) => {
        if (
          acceptedSuccessorRef.current !== null ||
          // Stop may win synchronously from a store subscriber immediately
          // after publication. The checked executor must still be allowed to
          // identify that already-committed successor so the run can record
          // and review the side effect; Stop only forbids later work.
          executionOwnerRef.current !== 'gemini' ||
          controllerRef.current?.signal !== signal ||
          runIdRef.current === null ||
          runGoalRef.current !== runGoal ||
          runDocumentRef.current !== observedDocument ||
          successor === observedDocument ||
          successor.id !== observedDocument.id ||
          useEditorStore.getState().document !== successor
        )
          return;
        acceptedSuccessorRef.current = successor;
        runDocumentRef.current = successor;
      };
      const result = await executeAgentLocalToolV1({
        actionDigest,
        actions,
        args: proposal.args,
        assertActive: assertRunStillActive,
        getStatus: api.getStatus,
        observation,
        observedDocument,
        observedStatus,
        onCheckedDocumentSuccessor: acceptCheckedDocumentSuccessor,
        runtime,
        signal,
        takePriorCheckpoint,
        tool: proposal.tool,
      });
      if (
        (signal.aborted || stopRequestedRef.current) &&
        result.kind !== 'committed' &&
        result.kind !== 'uncertain' &&
        result.kind !== 'attention-required'
      )
        return 'stop';
      const documentAfterExecution = useEditorStore.getState().document;
      const acceptedSuccessor = acceptedSuccessorRef.current;
      if (
        result.kind === 'committed' &&
        (acceptedSuccessor === null ||
          documentAfterExecution !== acceptedSuccessor ||
          result.revisionAfter !== acceptedSuccessor.revision)
      ) {
        clearRunForDocumentChange();
        return 'stop';
      }
      if (
        (result.kind === 'uncertain' || result.kind === 'attention-required') &&
        documentAfterExecution !== observedDocument &&
        documentAfterExecution !== acceptedSuccessor
      ) {
        clearRunForDocumentChange();
        return 'stop';
      }
      if (result.kind === 'uncertain') {
        return stopForUncertainCommit(
          proposal.tool,
          result.code,
          result.revisionAfter,
        );
      }
      if (result.kind === 'attention-required') {
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          'execution',
          proposal.tool,
          'failed',
          'mutation',
          result.revisionBefore,
          result.revisionAfter,
          'review-required',
          'execution-failed',
        );
        if (result.code === 'partial-revision-change') {
          if (!mutationCounted) {
            recordOneMutation();
            mutationCounted = true;
          }
          addTimeline('partial-mutation-needs-attention', 'failed', turn);
          await prepareLocalOnlyRecovery(
            'abnormal-review-' + turn.toString(),
            result.revisionAfter,
          );
        } else {
          consumeRemainingMutationAuthority();
          readResultsRef.current = Object.freeze([]);
          // A reentrant commit means nothing about the run's reads can be
          // trusted as a baseline either; drop both halves.
          clearModelFeedbackState();
          checkpointDiffResultsRef.current = Object.freeze([]);
          pendingCheckpointDiffRef.current = false;
          addTimeline('reentrant-mutation-needs-attention', 'failed', turn);
          await prepareLocalOnlyRecovery(
            'reentrant-review-' + turn.toString(),
            result.revisionAfter,
          );
        }
        setStage('stopped');
        return 'stop';
      }
      if (result.kind === 'stale' || result.kind === 'cancelled') {
        if (result.code === 'stale-document')
          addTimeline('document-changed-during-action', 'failed', turn);
        setStage('stopped');
        return 'stop';
      }
      if (result.kind === 'committed') {
        if (!result.priorCheckpointConsumed)
          mutationCheckpointRef.current = result.checkpoint;
        // ADR 0031 (D6a): a committed edit invalidates old reads as CURRENT
        // facts, but preserves them as the pre-mutation baseline half of a
        // before/after pair instead of destroying them.
        if (readResultsRef.current.length > 0)
          baselineReadResultsRef.current = readResultsRef.current;
        readResultsRef.current = Object.freeze([]);
        checkpointDiffResultsRef.current = Object.freeze([]);
        pendingCheckpointDiffRef.current = false;
        recordOneMutation();
        mutationCounted = true;
        // IMP15 lane F: retain the accepted, proven proposal in the in-tab
        // accepted-mutation ledger for the Run → Procedure recorder.
        acceptedMutationLedgerRef.current = recordAcceptedAgentMutationV1(
          acceptedMutationLedgerRef.current,
          {
            args: proposal.args,
            document: observedDocument,
            revisionBefore: result.revisionBefore,
            revisionAfter: result.revisionAfter,
            tool: proposal.tool,
          },
        );
        setAcceptedMutationLedger(acceptedMutationLedgerRef.current);
        pendingCheckpointDiffRef.current = true;
        rejectedProposalRef.current = null;
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          'execution',
          proposal.tool,
          'ok',
          'mutation',
          result.revisionBefore,
          result.revisionAfter,
          'executed',
          null,
        );
        previewPendingRef.current = false;
        setPreview(null);
        setPreviewTransferState('sent-or-may-have-been-sent');
        setConsented(false);
        addTimeline(
          'local-mutation-applied',
          'ok',
          turn,
          localMutationDetail(proposal),
        );
        if (!result.rendererAvailable) {
          const committedDocument = useEditorStore.getState().document;
          const confirmedMutation = latestConfirmedMutation(
            combinedRawJournal(
              cumulativeRawJournalRef.current,
              journalRef.current,
            ),
          );
          if (
            committedDocument &&
            confirmedMutation &&
            documentMatchesConfirmedMutation(
              committedDocument,
              confirmedMutation,
              observedDocument.id,
            )
          ) {
            // Renderer recovery may be resumed only against the exact object
            // that the local receipt just proved, never a same-id clone.
            localReviewRecoveryRef.current = Object.freeze({
              document: committedDocument,
              revision: confirmedMutation.revisionAfter,
            });
          }
          rendererRecoveryRequiredRef.current = true;
          setRendererRecoveryRequired(true);
          addTimeline('renderer-unavailable-after-commit', 'failed', turn);
          setStage('paused');
          return 'pause';
        }
      } else if (result.kind === 'read') {
        if (result.inspection) {
          const read: AgentReadResultV1 = Object.freeze({
            actionId,
            documentRevision: result.revision,
            observationDigest: observation.observationDigest,
            result: result.inspection,
          });
          readResultsRef.current = Object.freeze(
            [read, ...readResultsRef.current].slice(0, 4),
          );
        }
        rejectedProposalRef.current = null;
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          'execution',
          proposal.tool,
          'ok',
          'none',
          revisionBefore,
          result.revision,
          proposal.tool === 'gimpshop.validate_recipe'
            ? 'validated'
            : 'executed',
          null,
        );
        addTimeline('local-read-complete', 'ok', turn);
      } else if (result.kind === 'rejected' || result.kind === 'failed') {
        const inspectionUnavailable =
          result.kind === 'rejected' &&
          result.code === 'image-inspection-unavailable';
        const stopForRejectedTool =
          inspectionUnavailable ||
          proposal.tool === 'gimpshop.apply_recipe' ||
          proposal.tool === 'gimpshop.set_layer_properties' ||
          proposal.tool === 'gimpshop.manage_effect' ||
          proposal.tool === 'gimpshop.manage_selection' ||
          proposal.tool === 'gimpshop.manage_layer_stack' ||
          proposal.tool === 'gimpshop.transform_raster_layer';
        journalRef.current = appendJournal(
          journalRef.current,
          turn,
          actionId,
          'execution',
          proposal.tool,
          'failed',
          'none',
          revisionBefore,
          result.revision,
          'no-safe-action',
          'execution-failed',
        );
        if (inspectionUnavailable)
          addTimeline('local-inspection-unavailable', 'rejected', turn);
        else if (proposal.tool === 'gimpshop.apply_recipe')
          addTimeline('pixel-action-unverified', 'failed', turn);
        else
          addTimeline(
            result.kind === 'rejected'
              ? 'local-action-failed'
              : 'proposal-execution-failed',
            'failed',
            turn,
          );
        if (stopForRejectedTool || stopRequestedRef.current) {
          setStage('stopped');
          return 'stop';
        }
        return 'continue';
      }
      if (stopRequestedRef.current) return 'stop';
      if (pauseRequestedRef.current) {
        addTimeline('paused-after-bounded-action', 'ok', turn);
        setStage('paused');
        return 'pause';
      }
      return 'continue';
    },
    [
      actions,
      addTimeline,
      clearRunForDocumentChange,
      consumeRemainingMutationAuthority,
      prepareExactPreview,
      recordOneMutation,
      runtime,
    ],
  );

  const run = useCallback(async () => {
    const api = window.gimpshopAutomation;
    const reviewedPreview = preview;
    const needsConsent = previewPendingRef.current;
    // IMP15 lane E — a continuing run keeps its locked source; a fresh run
    // resolves the selector. Only the Gemini source needs a ready companion.
    const sourceForRun =
      runIdRef.current !== null ? runSourceRef.current : effectiveRunSource;
    const providerVariantForRun =
      sourceForRun === 'gemini'
        ? runIdRef.current !== null
          ? runProviderTransportKindRef.current
          : providerTransportKindRef.current
        : null;
    // ADR 0046. A BYO-key source is ready on its own three conditions and does
    // not consult companion readiness at all — it has no companion. A run
    // already holding a binding stays ready; a fresh one needs the operator's
    // arming acknowledgement for this run.
    const browserProviderForRun = isAgentBrowserProviderSourceV1(sourceForRun)
      ? AGENT_BROWSER_PROVIDER_FOR_SOURCE_V1[sourceForRun]
      : null;
    const sourceForRunReady =
      sourceForRun === 'local-planner' ||
      (isAgentBrowserProviderSourceV1(sourceForRun)
        ? runIdRef.current !== null
          ? runBrowserTransportRef.current !== null
          : browserProviderArmedRef.current &&
            storedBrowserProvidersRef.current.includes(sourceForRun)
        : companionState === 'ready' &&
          providerVariantForRun !== null &&
          providerTransportKindRef.current === providerVariantForRun);
    if (
      !api ||
      !sourceForRunReady ||
      !executionAvailable ||
      !goal.trim() ||
      !reviewedPreview ||
      controllerRef.current ||
      executionOwnerRef.current !== null ||
      !previewAuthorityMatches(reviewedPreview, needsConsent)
    )
      return;
    const continuingRun = runIdRef.current !== null;
    // IMP15 lane E — lock the source and provider route for this run before
    // anything dispatches. A later availability probe may update what a NEW
    // run can choose; it cannot rewrite this run's transport truth.
    runSourceRef.current = sourceForRun;
    setRunSourceLive(sourceForRun);
    if (!continuingRun) {
      runProviderTransportKindRef.current =
        sourceForRun === 'gemini' ? providerTransportKindRef.current : null;
      runHostedTransportRef.current =
        runProviderTransportKindRef.current === 'hosted'
          ? hostedTransportRef.current
          : null;
      // ADR 0046: any previous run's key authorization dies with its run. The
      // new grant is minted further down, once this run's identity is final.
      revokeAgentBrowserProviderGrantV1(runBrowserGrantRef.current);
      runBrowserGrantRef.current = null;
      runBrowserTransportRef.current = null;
    }
    setLocalPlannerNotice(null);
    if (continuingRun && runDocumentRef.current !== reviewedPreview.document) {
      invalidatePreviewAuthority();
      setStatusCode('document-changed-during-action');
      return;
    }
    const runGoal = continuingRun ? runGoalRef.current : goal.trim();
    if (!runGoal) return;
    // ADR 0020: a continuation supplies closed prior-segment context to the
    // first fresh observation only. It is neither a budget debit nor a waiver
    // of the new run's initial exact preview and consent.
    const continuationContext =
      !continuingRun && continuationSeed
        ? agentRunContinuationContextFromSeedV1(continuationSeed)
        : null;
    const resumingHydrated =
      !continuingRun &&
      hydratedCheckpointRef.current !== null &&
      runBindingsRef.current !== null &&
      interactiveCheckpointRef.current !== null;
    if (resumingHydrated) {
      const goalDigest = await digestCanonicalJson(
        { goal: runGoal },
        {
          maxDepth: 2,
          maxNodes: 8,
          maxStringCodeUnits: 2048,
          maxUtf8Bytes: 4096,
        },
        { domain: 'gimpshop/interactive-run-goal/v1' },
      );
      const catalogDigest = await digestCanonicalJson(
        { protocol: AGENT_RUN_PROTOCOL_VERSION, tools: AGENT_TOOL_NAMES },
        {
          maxDepth: 3,
          maxNodes: 64,
          maxStringCodeUnits: 4096,
          maxUtf8Bytes: 4096,
        },
        { domain: 'gimpshop/interactive-run-catalog/v1' },
      );
      const engineDigest = await digestCanonicalJson(
        { engine: 'gimpshop-webgl', protocol: AGENT_RUN_PROTOCOL_VERSION },
        {
          maxDepth: 2,
          maxNodes: 8,
          maxStringCodeUnits: 128,
          maxUtf8Bytes: 1024,
        },
        { domain: 'gimpshop/interactive-run-engine/v1' },
      );
      const bindings = runBindingsRef.current;
      if (
        !bindings ||
        goalDigest !== bindings.goal ||
        reviewedPreview.input.sha256 !== bindings.source ||
        catalogDigest !== bindings.catalog ||
        engineDigest !== bindings.engine
      ) {
        setCheckpointStatus(
          CHECKPOINT_STATUS_COPY['checkpoint-bindings-mismatch'],
        );
        return;
      }
      // The redacted counters/checkpoint link were hydrated earlier. A new
      // run ID is local coordination only; no proposal or authority is reused.
      runIdRef.current = nowRunId();
      runGoalRef.current = runGoal;
      hydratedCheckpointRef.current = null;
    }
    if (!continuingRun) {
      runDocumentRef.current = reviewedPreview.document;
      if (!resumingHydrated) {
        runIdRef.current = nowRunId();
        runGoalRef.current = runGoal;
      }
      // These bindings are fixed for a run.  They are local integrity
      // metadata, not a replayable goal or provider payload.
      if (!resumingHydrated)
        runBindingsRef.current = {
          goal: await digestCanonicalJson(
            { goal: runGoal },
            {
              maxDepth: 2,
              maxNodes: 8,
              maxStringCodeUnits: 2048,
              maxUtf8Bytes: 4096,
            },
            { domain: 'gimpshop/interactive-run-goal/v1' },
          ),
          source: reviewedPreview.input.sha256,
          catalog: await digestCanonicalJson(
            { protocol: AGENT_RUN_PROTOCOL_VERSION, tools: AGENT_TOOL_NAMES },
            {
              maxDepth: 3,
              maxNodes: 64,
              maxStringCodeUnits: 4096,
              maxUtf8Bytes: 4096,
            },
            { domain: 'gimpshop/interactive-run-catalog/v1' },
          ),
          engine: await digestCanonicalJson(
            { engine: 'gimpshop-webgl', protocol: AGENT_RUN_PROTOCOL_VERSION },
            {
              maxDepth: 2,
              maxNodes: 8,
              maxStringCodeUnits: 128,
              maxUtf8Bytes: 1024,
            },
            { domain: 'gimpshop/interactive-run-engine/v1' },
          ),
        };
      if (!resumingHydrated) {
        interactiveCheckpointRef.current = null;
        checkpointEpochRef.current += 1;
        journalRef.current = [];
        cumulativeRawJournalRef.current = [];
        // ADR 0024 amendment: the run record is cleared, so its remainder is too.
        setRunUnservedClauses(null);
        // ADR 0034: preset resolutions are part of the run record too.
        planPresetResolutionsRef.current = [];
        persistedCheckpointJournalRef.current = [];
        setContinuationSeed(null);
      }
      readResultsRef.current = Object.freeze([]);
      // A new run identity gets no other run's feedback or retained parts.
      clearModelFeedbackState();
      checkpointDiffResultsRef.current = Object.freeze([]);
      pendingCheckpointDiffRef.current = false;
      mutationCheckpointRef.current = null;
      rejectedProposalRef.current = null;
      rendererRecoveryRequiredRef.current = false;
      setRendererRecoveryRequired(false);
      if (!resumingHydrated) {
        activeRunBudgetRef.current = AGENT_RUN_OPERATIONAL_BUDGET;
        setActiveRunBudget(AGENT_RUN_OPERATIONAL_BUDGET);
        mutationsRef.current = 0;
        setTurns(0);
        setMutations(0);
      }
      // IMP15 lane F: a new run identity starts an empty accepted-mutation
      // ledger. A hydrated resume also starts empty: its pre-reload mutations
      // are unrecoverable in-tab, so the recorder's mutations-used check
      // refuses a partial export for the resumed run.
      acceptedMutationLedgerRef.current =
        EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
      setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
      // ADR 0026: run identity cleared — drop the repair attempt ledger,
      // the pending offer, and the last shortfall. Refunds are run-scoped,
      // so they must never survive into a different run.
      resetRepairState();
      // A freshly minted run identity gets fresh telemetry (counters and
      // provider latency only — never text) and a fresh history-append key.
      telemetryRef.current = createAgentRunTelemetry({ now });
      historyPersistRef.current = {
        runKey: runIdRef.current,
        persisted: false,
      };
      // ADR 0046. Mint this run's one-use key authorization and lock its
      // binding, here rather than earlier because the grant is bound to this
      // run's identity and document — and the run id above is the first point
      // at which both are final. A later availability probe may change what a
      // NEW run can choose; it must never rewrite this run's transport truth
      // or silently re-authorize spending the operator's key.
      if (browserProviderForRun !== null) {
        const runIdForGrant = runIdRef.current;
        const documentIdForGrant = reviewedPreview.document.id;
        const unsigned: AgentBrowserProviderGrantDescriptorV1 | null =
          runIdForGrant === null
            ? null
            : {
                version: AGENT_BROWSER_PROVIDER_GRANT_V1,
                grantDigest: '',
                runId: runIdForGrant,
                documentId: documentIdForGrant,
                provider: browserProviderForRun,
                maxTurns: activeRunBudgetRef.current.maxTurns,
              };
        const descriptor: AgentBrowserProviderGrantDescriptorV1 | null =
          unsigned === null
            ? null
            : {
                ...unsigned,
                grantDigest:
                  await digestAgentBrowserProviderGrantDescriptorV1(unsigned),
              };
        const reviewToken =
          descriptor === null
            ? null
            : await mintAgentBrowserProviderReviewTokenV1({ descriptor });
        const grant =
          reviewToken === null || descriptor === null
            ? null
            : mintAgentBrowserProviderGrantV1({
                trustedHumanReviewToken: reviewToken,
                descriptor,
              });
        const transport =
          grant === null || descriptor === null
            ? null
            : await resolveAgentBrowserProviderTransportV1({
                documentId: descriptor.documentId,
                grant,
                provider: browserProviderForRun,
                runId: descriptor.runId,
              });
        if (transport === null) {
          // Fail closed and visibly. An arming gesture that cannot produce a
          // binding must stop the run, never fall through to another route.
          revokeAgentBrowserProviderGrantV1(grant);
          runIdRef.current = null;
          setStatusCode('companion-unavailable');
          return;
        }
        runBrowserGrantRef.current = grant;
        runBrowserTransportRef.current = transport;
      }
    }
    telemetryRef.current ??= createAgentRunTelemetry({ now });
    if (
      runDocumentRef.current !== reviewedPreview.document ||
      useEditorStore.getState().document !== reviewedPreview.document ||
      !previewAuthorityMatches(reviewedPreview, needsConsent)
    ) {
      runIdRef.current = null;
      runGoalRef.current = null;
      runDocumentRef.current = null;
      runBindingsRef.current = null;
      interactiveCheckpointRef.current = null;
      persistedCheckpointJournalRef.current = [];
      checkpointEpochRef.current += 1;
      invalidatePreviewAuthority();
      setStatusCode('document-changed-during-action');
      setStage('stopped');
      return;
    }
    pauseRequestedRef.current = false;
    stopRequestedRef.current = false;

    // The motivating remove/redact/blur class is a local human-review lane.
    // Route it before provider dispatch so no terminal response or alternative
    // provider proposal can bypass the region and treatment authority boundary.
    if (agentGoalRequiresLocalRegionReview(runGoal)) {
      previewPendingRef.current = false;
      setPreviewTransferState('local-only');
      setConsented(false);
      addTimeline('local-region-review-required', 'ok');
      setStage('paused');
      return;
    }

    providerExecutionGenerationRef.current += 1;
    executionOwnerRef.current = 'gemini';
    setExecutionOwner('gemini');
    const releaseProviderExecution = () => {
      // Stop advances the provider generation synchronously to revoke late
      // continuations, but this owning controller still must release its lease
      // in finally. A new Gemini owner cannot be acquired before that release.
      if (executionOwnerRef.current === 'gemini') {
        executionOwnerRef.current = null;
        if (mountedRef.current) setExecutionOwner(null);
      }
    };
    const controller = new AbortController();
    controllerRef.current = controller;
    let turn = continuingRun || resumingHydrated ? turns : 0;
    let runPhase = 'agent-observation';
    let lastConfirmedMutationDocument: EditorDocument | null = null;
    /**
     * A consent-proven ADR 0009 operator-feedback value staged for exactly one
     * outgoing turn. It consumes an ordinary turn and never mutation or visual
     * budget; local execution policy keeps proving edits against the goal.
     */
    let operatorFeedbackForNextTurn: AgentOperatorFeedbackV1 | null = null;

    const rememberLatestConfirmedMutationDocument = (
      candidate: EditorDocument | null,
    ) => {
      const mutation = latestConfirmedMutation(
        combinedRawJournal(cumulativeRawJournalRef.current, journalRef.current),
      );
      const current = useEditorStore.getState().document;
      lastConfirmedMutationDocument =
        mutation &&
        candidate &&
        current === candidate &&
        documentMatchesConfirmedMutation(
          candidate,
          mutation,
          reviewedPreview.input.documentId,
        )
          ? candidate
          : null;
    };

    // A resumed segment may already contain one confirmed, unreviewed mutation.
    // The newly reviewed preview supplies the exact-object fence for that case.
    rememberLatestConfirmedMutationDocument(reviewedPreview.document);

    const prepareLocalFinalReviewAfterConfirmedMutation = async (
      options: { readonly forceFreshAfterPriorEvidence?: boolean } = {},
    ): Promise<boolean> => {
      if (
        !options.forceFreshAfterPriorEvidence &&
        agentJournalHasPostMutationVisualEvidenceV1(
          combinedRawJournal(
            cumulativeRawJournalRef.current,
            journalRef.current,
          ),
        )
      ) {
        return false;
      }
      const mutation = latestConfirmedMutation(
        combinedRawJournal(cumulativeRawJournalRef.current, journalRef.current),
      );
      const current = useEditorStore.getState().document;
      let currentStatus: AutomationEditorStatus;
      try {
        currentStatus = api.getStatus();
      } catch {
        return false;
      }
      if (
        !mutation ||
        !lastConfirmedMutationDocument ||
        current !== lastConfirmedMutationDocument ||
        !documentMatchesConfirmedMutation(
          current,
          mutation,
          reviewedPreview.input.documentId,
        ) ||
        currentStatus.document?.id !== current.id ||
        currentStatus.document.revision !== mutation.revisionAfter
      ) {
        return false;
      }
      // This exact object/revision proof is deliberately installed immediately
      // before the automatic local capture. Stop may retain only this one
      // already-started capture; it cannot revive transport or mutation power.
      localReviewRecoveryRef.current = Object.freeze({
        document: lastConfirmedMutationDocument,
        revision: mutation.revisionAfter,
      });

      const prepared = await prepareExactPreview({
        purpose: 'post-commit-review',
      });
      if (
        !prepared ||
        prepared.document !== lastConfirmedMutationDocument ||
        useEditorStore.getState().document !== lastConfirmedMutationDocument
      ) {
        if (prepared) {
          setPreview(null);
          setPreviewTransferState('awaiting-consent');
          previewPendingRef.current = false;
          setConsented(false);
        }
        rendererRecoveryRequiredRef.current = true;
        setRendererRecoveryRequired(true);
        return false;
      }
      let afterStatus: AutomationEditorStatus;
      try {
        afterStatus = api.getStatus();
      } catch {
        setPreview(null);
        setPreviewTransferState('awaiting-consent');
        previewPendingRef.current = false;
        setConsented(false);
        rendererRecoveryRequiredRef.current = true;
        setRendererRecoveryRequired(true);
        return false;
      }
      if (
        afterStatus.document?.id !== prepared.document.id ||
        afterStatus.document.revision !== mutation.revisionAfter
      ) {
        setPreview(null);
        setPreviewTransferState('awaiting-consent');
        previewPendingRef.current = false;
        setConsented(false);
        rendererRecoveryRequiredRef.current = true;
        setRendererRecoveryRequired(true);
        return false;
      }
      journalRef.current = appendJournal(
        journalRef.current,
        turn,
        'abnormal-review-' + turn.toString(),
        'validation',
        'none',
        'ok',
        'visual-observation',
        mutation.revisionAfter,
        mutation.revisionAfter,
        'review-required',
        null,
      );
      previewPendingRef.current = false;
      setPreviewTransferState('local-only');
      setConsented(false);
      localReviewRecoveryRef.current = null;
      // The capture itself announces this local-only review. Keep the journal
      // evidence exact even if Stop was pressed while encoding.
      return true;
    };

    try {
      while (
        !controller.signal.aborted &&
        !pauseRequestedRef.current &&
        !stopRequestedRef.current &&
        turn < activeRunBudgetRef.current.maxTurns
      ) {
        const observedDocument = useEditorStore.getState().document;
        // ADR 0031: enrich the raw host status with harness-computed selection
        // coverage so the provider summary can disclose `coverageBps`.
        const status = withAgentSelectionCoverageV1(
          api.getStatus(),
          observedDocument,
        );
        if (
          !observedDocument ||
          observedDocument.id !== status.document?.id ||
          observedDocument.revision !== status.document.revision
        ) {
          throw new Error('agent-local-status-fence-mismatch');
        }
        const documentGraph = await buildAgentDocumentGraphV1(observedDocument);
        if (status.document && !documentGraph)
          throw new Error('agent-document-graph-unavailable');
        const includePreview = previewPendingRef.current;
        if (
          !previewAuthorityMatches(reviewedPreview, includePreview) ||
          (includePreview && reviewedPreview.document !== observedDocument)
        ) {
          throw new Error('agent-preview-document-object-mismatch');
        }
        // ── ADR 0033 multi-part verify observation ────────────────────────
        // When this consented preview follows a mutation, assemble the extra
        // labeled parts (retained before, diff heatmap, optional crop) and the
        // manifest that states them. One consented review = ONE visual
        // observation unit regardless of part count (ADR 0033 §Consent
        // semantics; the parts are one consented generation) — the visual
        // budget was consumed once by `prepareExactPreview`, and nothing here
        // touches the counters. Local-planner runs build no outbound request
        // and keep their manifest-free observations byte-identical.
        let verifyAssembly: AgentVerifyPreviewAssemblyV1 | null = null;
        if (includePreview && runSourceRef.current !== 'local-planner') {
          const beforePart = beforePreviewPartRef.current;
          const diffPart = diffHeatmapPartRef.current;
          let cropPart: { image: AgentVerifyPreviewPartInputV1; rect: { x: number; y: number; width: number; height: number } } | null = null;
          const cropRect = pendingReviewCropRectRef.current;
          if (cropRect && actions?.snapshotComposite) {
            // Trusted-rect idiom against the LIVE document bounds; a rect the
            // document no longer contains is dropped rather than guessed.
            const trustedRect = parseAgentDocumentPixelRectV2(
              { ...cropRect },
              { width: observedDocument.width, height: observedDocument.height },
            );
            if (trustedRect) {
              try {
                const cropSnapshot = await actions.snapshotComposite({
                  documentId: observedDocument.id,
                  expectedDocument: observedDocument,
                  expectedRevision: observedDocument.revision,
                  includeDataUrl: true,
                  maxBytes: AGENT_PREVIEW_MAX_BYTES,
                  maxEdge: AGENT_PREVIEW_INITIAL_EDGE,
                  minEdge: AGENT_PREVIEW_MIN_EDGE,
                  rect: { x: trustedRect.x, y: trustedRect.y, width: trustedRect.width, height: trustedRect.height },
                  scope: 'document',
                });
                if (cropSnapshot?.dataUrl) {
                  const cropDigest = await sha256OfPngDataUrlV1(cropSnapshot.dataUrl);
                  if (cropDigest) {
                    cropPart = {
                      image: {
                        dataUrl: cropSnapshot.dataUrl,
                        sha256: cropDigest.sha256,
                        byteLength: cropDigest.byteLength,
                        width: cropSnapshot.width,
                        height: cropSnapshot.height,
                      },
                      rect: { x: trustedRect.x, y: trustedRect.y, width: trustedRect.width, height: trustedRect.height },
                    };
                  }
                }
              } catch {
                cropPart = null;
              }
            }
          }
          if (beforePart || diffPart || cropPart) {
            verifyAssembly = assembleAgentVerifyPreviewPartsV1({
              document: { width: observedDocument.width, height: observedDocument.height },
              after: reviewedPreview.input,
              before: beforePart,
              diff: diffPart,
              crop: cropPart,
            });
          }
          // One-shot: the retained parts describe exactly one transition and
          // ride exactly one verify observation.
          beforePreviewPartRef.current = null;
          diffHeatmapPartRef.current = null;
          pendingReviewCropRectRef.current = null;
        }
        let observation = await buildAgentObservationV1(
          status,
          [],
          includePreview ? reviewedPreview.input : undefined,
          documentGraph ?? undefined,
          verifyAssembly?.manifest,
        );
        if (!parseAgentObservationV1(observation, includePreview)) {
          throw new Error('agent-observation-self-invalid');
        }
        if (verifyAssembly && verifyAssembly.previewParts.length > 0) {
          const { observationDigest } = await fingerprintAgentObservationV1(
            observation,
            verifyAssembly.previewParts,
          );
          observation = Object.freeze({ ...observation, observationDigest });
        }
        turn += 1;
        setTurns(turn);
        setStage('requesting');
        // This is progress, not a confirmed local/provider receipt.
        // IMP15 lane E — honest per-source progress copy.
        setStatusCode(
          runSourceRef.current === 'local-planner'
            ? 'local-planner-turn-requested'
            : 'provider-turn-requested',
        );
        const checkpointTransitionProven =
          verifyAgentMutationCheckpointTransition(
            mutationCheckpointRef.current,
            checkpointBaselineDocumentRef.current ?? observedDocument,
            observedDocument,
            useEditorStore.getState().history,
          );
        if (
          pendingCheckpointDiffRef.current &&
          checkpointTransitionProven &&
          actions?.checkpointDiff &&
          observation.preview?.sha256 &&
          useEditorStore.getState().document === observedDocument
        ) {
          const diff = await actions.checkpointDiff({
            documentId: observedDocument.id,
            expectedDocument: observedDocument,
            expectedRevision: observedDocument.revision,
            previewDigest: observation.preview.sha256,
            samplerVersion: 'canvas-sample-v1',
            scope: 'document',
            mode: 'diff',
          });
          if (!diff) {
            pendingCheckpointDiffRef.current = false;
            checkpointDiffResultsRef.current = Object.freeze([]);
            checkpointBaselineDocumentRef.current = null;
          } else {
            checkpointDiffResultsRef.current = Object.freeze(
              [
                Object.freeze({
                  actionId: `checkpoint-${turn}`,
                  observationDigest: observation.observationDigest,
                  result: diff,
                }),
                ...checkpointDiffResultsRef.current,
              ].slice(0, 4),
            );
            pendingCheckpointDiffRef.current = false;
            checkpointBaselineDocumentRef.current = null;
          }
        } else if (pendingCheckpointDiffRef.current) {
          pendingCheckpointDiffRef.current = false;
          checkpointDiffResultsRef.current = Object.freeze([]);
          checkpointBaselineDocumentRef.current = null;
        }
        const outgoingOperatorFeedback = operatorFeedbackForNextTurn;
        operatorFeedbackForNextTurn = null;
        // ADR 0031 one-shot staging: each feedback record teaches exactly the
        // turn after the event that produced it. Harness-computed, closed,
        // numeric — an information channel with zero authority.
        const outgoingOutcomeFeedback = outcomeFeedbackForNextTurnRef.current;
        outcomeFeedbackForNextTurnRef.current = null;
        const outgoingPolicyFeedback = policyFeedbackForNextTurnRef.current;
        policyFeedbackForNextTurnRef.current = null;
        const outgoingBaselineReadResults = baselineReadResultsRef.current;
        // IMP15 lane E — a local-planner run never constructs the outbound
        // request envelope: there is nothing to send, and its literal
        // `allowRemoteContent: true` consent claim must never exist for a
        // run that makes no network request.
        let parsedOutgoingRequest: ReturnType<
          typeof parseAgentTurnRequestV1
        > = null;
        if (runSourceRef.current !== 'local-planner') {
          const outgoingRequest = {
            allowRemoteContent: true,
            budget: activeRunBudgetRef.current,
            goal: runGoal,
            journal: combinedRawJournal(
              cumulativeRawJournalRef.current,
              journalRef.current,
            ),
            observation,
            readResults: readResultsRef.current,
            checkpointDiffResults: checkpointDiffResultsRef.current,
            ...(turn === 1 && continuationContext
              ? { continuation: continuationContext }
              : {}),
            runId: runIdRef.current,
            turn,
            version: AGENT_RUN_PROTOCOL_VERSION,
            ...(outgoingOperatorFeedback
              ? { operatorFeedback: outgoingOperatorFeedback }
              : {}),
            // ADR 0031/0033 additive fields; all absent-when-empty.
            ...(outgoingOutcomeFeedback
              ? { outcomeFeedback: outgoingOutcomeFeedback }
              : {}),
            ...(outgoingPolicyFeedback
              ? { policyFeedback: outgoingPolicyFeedback }
              : {}),
            ...(outgoingBaselineReadResults.length > 0
              ? { baselineReadResults: outgoingBaselineReadResults }
              : {}),
            ...(verifyAssembly && verifyAssembly.previewParts.length > 0
              ? { previewParts: verifyAssembly.previewParts }
              : {}),
          };
          runPhase = 'request-preflight';
          parsedOutgoingRequest = parseAgentTurnRequestV1(
            outgoingRequest,
            includePreview,
          );
          if (!parsedOutgoingRequest)
            throw new Error('agent-turn-request-self-invalid');
        }
        if (
          actions?.checkpointDiff &&
          observedDocument &&
          observation.preview?.sha256 &&
          useEditorStore.getState().document === observedDocument
        ) {
          await actions.checkpointDiff({
            documentId: observedDocument.id,
            expectedDocument: observedDocument,
            expectedRevision: observedDocument.revision,
            previewDigest: observation.preview.sha256,
            samplerVersion: 'canvas-sample-v1',
            scope: 'document',
            mode: 'capture',
          });
          checkpointBaselineDocumentRef.current = observedDocument;
        }
        await waitForAgentRunDispatchSlot(
          lastProviderDispatchStartedAtRef.current,
          controller.signal,
        );
        if (controller.signal.aborted || stopRequestedRef.current) return;
        // Pacing is asynchronous: a goal edit, Clear, Stop, or recapture may
        // have synchronously revoked this generation while we were waiting.
        if (!previewAuthorityMatches(reviewedPreview, includePreview)) {
          throw new Error('agent-preview-authority-lost');
        }
        // Consent is consumed only at the transport boundary. Any failure
        // above has a proven-unsent preview still marked pending, so a later
        // run cannot continue without including the reviewed preview.
        if (includePreview) {
          previewPendingRef.current = false;
          consentGenerationRef.current = null;
          // IMP15 lane E — a local run's reviewed preview never leaves the
          // browser, so its transfer state is honestly local-only.
          setPreviewTransferState(
            runSourceRef.current === 'local-planner'
              ? 'local-only'
              : 'sent-or-may-have-been-sent',
          );
          setConsented(false);
        }
        // Keep a second fence directly beside the side effect. This covers a
        // stale document/generation even for later no-preview turns.
        if (!previewAuthorityMatches(reviewedPreview, false)) {
          throw new Error('agent-preview-authority-lost');
        }
        runPhase = 'provider-turn';
        let response: AgentTurnResponseV1;
        // Bound to this one parsed local turn and discarded immediately after
        // its plan card is built. Unlike preset resolutions, storyboard copy
        // has no act-time pinning role and must never survive into a later
        // response where index alignment could be stale.
        let localPlanPredictionRows: readonly (
          readonly AgentRunPlanPredictionTemplateV1[]
        )[] = [];
        // IMP15 lane E — turn-source dispatch. The deterministic local
        // planner plays the provider's role from the same local facts; every
        // downstream step (validation, review, preview, execution,
        // checkpoint, witness, receipt, history) is the identical path. A
        // local turn records no provider telemetry and no latency sample.
        if (runSourceRef.current === 'local-planner') {
          const planned = await planLocalTurn({
            goal: runGoal,
            runId: runIdRef.current ?? nowRunId(),
            turn,
            budget: activeRunBudgetRef.current,
            observation,
            journal: combinedRawJournal(
              cumulativeRawJournalRef.current,
              journalRef.current,
            ),
            readResults: readResultsRef.current,
            planArmed: planModeArmedRef.current === true,
          });
          if (controller.signal.aborted || stopRequestedRef.current) return;
          if (planned.kind === 'refusal') {
            // A coded refusal from the closed set: journal it and finish
            // safely instead of guessing an intent.
            journalRef.current = appendJournal(
              journalRef.current,
              turn,
              'local-planner-refusal-' + turn.toString(),
              'validation',
              'none',
              'rejected',
              'none',
              status.document?.revision ?? 0,
              status.document?.revision ?? 0,
              'no-safe-action',
              null,
            );
            setLocalPlannerIntent(null);
            setLocalPlannerNotice(planned.copy);
            addTimeline('local-planner-refused', 'rejected', turn);
            // The terminal status carries the refusal's own reason code (IMP35, slate 2.3): a
            // stored refusal used to keep whatever status preceded it, so `goal-unmatched`
            // (lexicon too small), `goal-ambiguous` (matcher tuning), and `unsafe-shape` (route
            // to a handoff) were indistinguishable in every stored run — the roadmap could not
            // see WHY users bounce. The planner's refusal union is closed and kebab-case, so the
            // prefixed code satisfies the status grammar, Insights' status distribution
            // aggregates it with no schema change, and nothing new leaves the device.
            setStatusCode('local-planner-' + planned.reasonCode);
            setStage('finished');
            return;
          }
          // The turn's local display copy renders only in the clearly
          // labeled local-planner block, never in "Agent says": the local
          // envelope structurally carries no `intent` narration field.
          setLocalPlannerIntent(planned.localIntent);
          planUnservedClausesRef.current =
            planned.unservedClauses !== undefined && planned.unservedClauses.length > 0
              ? planned.unservedClauses
              : null;
          localPlanPredictionRows =
            planned.envelope.proposal.kind === 'plan-proposal' &&
            planned.planPredictions !== undefined
              ? planned.planPredictions
              : [];
          // ADR 0024 amendment follow-up: the remainder rides the plan turn
          // only, but it describes the RUN — keep the sticky copy the receipt
          // carries so the durable record still states it at terminal time.
          if (planUnservedClausesRef.current) {
            setRunUnservedClauses(planUnservedClausesRef.current);
          }
          response = planned.envelope;
        } else if (runBrowserTransportRef.current !== null) {
          // ADR 0046 — the BYO-key browser transport answers the provider turn
          // when the operator armed this run for one. The seam re-reads the
          // stored key and spends one unit of the run's grant per turn, then
          // the turn module runs the same translator/normalizer pair the Node
          // transports use and throws the same closed companion codes. Every
          // downstream budget, review, consent, witness, and receipt surface is
          // therefore byte-unchanged from a companion turn; a forgotten key or
          // a revoked grant fails closed as `companion-unavailable`, the
          // identical degradation to an absent companion.
          const browser = runBrowserTransportRef.current;
          lastProviderDispatchStartedAtRef.current = Date.now();
          // Telemetry observes only that a provider request is in flight and
          // how long it took; it never sees request or response content.
          telemetryRef.current?.providerRequestStarted();
          try {
            response = await browser.requestTurn(parsedOutgoingRequest, {
              planArmed: planModeArmedRef.current === true,
              signal: controller.signal,
            });
            telemetryRef.current?.providerRequestSettled();
          } catch (error) {
            // A failed or aborted dispatch records no latency sample.
            telemetryRef.current?.providerRequestAbandoned();
            throw error;
          }
        } else if (runProviderTransportKindRef.current === 'hosted') {
          // ADR 0029 follow-up — the hosted Edge Function transport answers
          // the provider turn when no dev companion is ready. One blocking
          // JSON reply, no stream; the transport itself re-runs the entire
          // companion validation ladder (strict request parse, bounded read,
          // strict envelope parse, run/turn/observation binding, fixed-model
          // check, digest re-verification) and throws the closed
          // AgentCompanionFailureError codes, so every downstream budget,
          // review, consent, and status surface is byte-unchanged. A stale or
          // torn-down gate fails closed as `companion-unavailable` — the
          // identical degradation to today's absent companion.
          const hosted = runHostedTransportRef.current;
          if (hosted === null)
            throw new AgentCompanionFailureError('companion-unavailable');
          lastProviderDispatchStartedAtRef.current = Date.now();
          // Telemetry observes only that a provider request is in flight and
          // how long it took; it never sees request or response content.
          telemetryRef.current?.providerRequestStarted();
          try {
            response = await hosted.requestTurn(parsedOutgoingRequest, {
              planArmed: planModeArmedRef.current === true,
              signal: controller.signal,
            });
            telemetryRef.current?.providerRequestSettled();
          } catch (error) {
            // A failed or aborted dispatch records no latency sample.
            telemetryRef.current?.providerRequestAbandoned();
            throw error;
          }
        } else {
          const loadCompanion = loadAgentCompanion;
          if (loadCompanion === null)
            throw new Error('local-ai-companion-disabled');
          const companion = await loadCompanion();
          lastProviderDispatchStartedAtRef.current = Date.now();
          // Telemetry observes only that a provider request is in flight and
          // how long it took; it never sees request or response content.
          telemetryRef.current?.providerRequestStarted();
          try {
            response = await companion.requestAgentCompanionTurn(parsedOutgoingRequest, {
              signal: controller.signal,
              // ADR 0013 Plan Mode arming. The operator's toggle is the only
              // thing that can set this, it rides a local header rather than
              // the request body, and it grants nothing on its own: it decides
              // only whether turn one is OFFERED the plan function. Admission
              // below re-checks the same gesture, the first turn, and the
              // zero-mutation precondition before any review card exists.
              planArmed: planModeArmedRef.current === true,
              // ADR 0009 stream subscription. Stages map to closed local
              // copy; intent deltas are model-authored display text that
              // renders only in the labeled "Agent says" block. A malformed
              // stream throws through the existing fail-closed recovery
              // states below.
              onStreamEvent: (event: AgentCompanionStreamEvent) => {
                if (
                  controller.signal.aborted ||
                  !mountedRef.current ||
                  controllerRef.current !== controller
                )
                  return;
                if (event.kind === 'status') setStreamStage(event.stage);
                else publishAgentSaysLive(event.intentSoFar);
              },
            });
            telemetryRef.current?.providerRequestSettled();
          } catch (error) {
            // A failed or aborted dispatch records no latency sample.
            telemetryRef.current?.providerRequestAbandoned();
            throw error;
          } finally {
            // The turn settled (or failed closed). The finalized narration,
            // if any, now travels on the digest-bound envelope; never leave
            // a partial streamed preview on screen.
            if (mountedRef.current) {
              setStreamStage(null);
              publishAgentSaysLive(null);
            }
          }
        }
        if (controller.signal.aborted || stopRequestedRef.current) return;
        const agentIntent =
          typeof response.intent === 'string' ? response.intent : null;
        const responseExpectation =
          typeof response.expectation === 'string'
            ? parseAgentOutcomeExpectationV1(response.expectation)
            : null;
        if (response.reviewProposalV2) {
          selectRectReviewLiveRef.current = Object.freeze({
            actionId: response.actionId,
            actionDigest: response.actionDigest,
            observationDigest: observation.observationDigest,
          });
          selectRectReviewProposalRef.current =
            createAgentSelectRectAdvisoryBindingV2({
              proposal: response.reviewProposalV2,
              document: observedDocument,
              documentId: observedDocument.id,
              revision: observedDocument.revision,
              width: observedDocument.width,
              height: observedDocument.height,
              observationDigest: observation.observationDigest,
              previewDigest: reviewedPreview.input.sha256,
              previewGeneration: reviewedPreview.generation,
              runId: response.runId,
              goal: runGoal,
              actionId: response.actionId,
              actionDigest: response.actionDigest,
            });
        } else {
          selectRectReviewProposalRef.current = null;
          selectRectReviewLiveRef.current = null;
        }
        runPhase = 'proposal-execution';
        // ADR 0013 plan review. A plan executes nothing and mints nothing: it
        // is admitted, described, approved or declined once, and the run then
        // continues on its ordinary path. Every refusal is a closed code that
        // renders only in the local timeline, and the journal entry uses the
        // EXISTING closed vocabulary — a new summary or error code would be
        // new provider-visible vocabulary.
        if (response.proposal.kind === 'plan-proposal') {
          const planDocumentId = observedDocument.id;
          const planRunId = runIdRef.current ?? '';
          const previouslyProposed =
            planProposedRef.current?.runId === planRunId &&
            planProposedRef.current.documentId === planDocumentId;
          // ADR 0034: preset-bearing steps resolve to shipped values BEFORE plan
          // admission; an unknown or mismatched preset refuses the whole plan
          // with a closed code, and the resolutions (concrete values) feed the
          // plan card so the operator approves exactly what would execute.
          const presetAdmission = admitAgentPresetPlanStepsV1(
            response.proposal.steps,
            runGoal,
          );
          if (!presetAdmission.ok) {
            journalRef.current = appendJournal(
              journalRef.current,
              turn,
              response.actionId,
              'proposal',
              'none',
              'rejected',
              'none',
              status.document?.revision ?? 0,
              status.document?.revision ?? 0,
              'proposed',
              'validation-failed',
            );
            addTimeline('agent-' + presetAdmission.code, 'rejected', turn);
            continue;
          }
          planPresetResolutionsRef.current = presetAdmission.resolutions;
          const admission = admitAgentRunPlanV1({
            steps: presetAdmission.steps,
            // ADR 0013 amendment (2026-08-12): the local planner now OFFERS a plan for a matched
            // composite regardless of the Plan Mode checkbox — the offer is inert by protocol
            // (consumes no budget, executes nothing) and the plan card remains the sole approval.
            // Arming therefore stays what it always was for the PROVIDER path — the operator's
            // explicit pre-authorization for an outbound plan request — and becomes a pure UI
            // preference for the keyless path, where nothing is outbound. Without this, the
            // planner's offer was admission-refused `plan-not-armed`, journalled as a rejected
            // proposal the operator never saw, and the follow-up turn misread that as a decline.
            armed:
              runSourceRef.current === 'local-planner'
                ? true
                : planModeArmedRef.current,
            alreadyProposed: previouslyProposed,
            policy: operationPolicyRef.current,
            budget: {
              maxTurns: activeRunBudgetRef.current.maxTurns,
              maxMutations: activeRunBudgetRef.current.maxMutations,
              maxVisualObservations:
                activeRunBudgetRef.current.maxVisualObservations,
              planTurn: turn,
              mutationsConsumed: mutationsRef.current,
              visualsConsumed: visuals,
            },
            documentId: planDocumentId,
            runId: planRunId,
            now: Date.now,
          });
          planProposedRef.current = Object.freeze({
            documentId: planDocumentId,
            runId: planRunId,
          });
          if (!admission.ok) {
            journalRef.current = appendJournal(
              journalRef.current,
              turn,
              response.actionId,
              'proposal',
              'none',
              'rejected',
              'none',
              status.document?.revision ?? 0,
              status.document?.revision ?? 0,
              'proposed',
              'validation-failed',
            );
            // A no-progress fence of the plan branch's OWN, so a provider that
            // keeps proposing plans terminates instead of looping without
            // disturbing the ordinary proposal fence's count.
            // Run-scoped, so a refusal in one run can never count toward the
            // fence of the next.
            const planSignature =
              planRunId + ':agent-plan-refused:' + admission.code;
            const previousPlanRejection = rejectedPlanProposalRef.current;
            rejectedPlanProposalRef.current =
              previousPlanRejection?.signature === planSignature
                ? {
                    count: previousPlanRejection.count + 1,
                    signature: planSignature,
                  }
                : { count: 1, signature: planSignature };
            if (rejectedPlanProposalRef.current.count >= 2) {
              addTimeline('repeated-refused-plan-proposal', 'rejected', turn);
              setStage('finished');
              return;
            }
            addTimeline('agent-' + admission.code, 'rejected', turn);
            continue;
          }
          setStage('paused');
          const planDecision = await awaitPlanReview(
            // ADR 0034: index-aligned shipped-preset displays ride the view so
            // the card shows the concrete values the operator is approving.
            agentRunPlanViewModelV1(
              admission.state,
              admission.fit,
              presetAdmission.resolutions.map(
                (resolution) => resolution?.display ?? null,
              ),
              // IMP52: only the provider-free planner may contribute outcome
              // directions. A local shipped preset takes precedence over its
              // local side-channel row; provider plans receive empty rows so
              // the card never attributes harness-authored copy to Gemini.
              // `inertWire`/`agentCompanionWire` hand every provider array back
              // with a null prototype, so `steps.map` is `undefined` on a real
              // hosted or companion turn even though `tsc` sees `readonly
              // AgentPlanStepV1[]`. Only the local planner's own envelope keeps
              // Array.prototype, which is why the fixtures hid this.
              denseList(response.proposal.steps).map((_, index) =>
                runSourceRef.current === 'local-planner'
                  ? presetAdmission.resolutions[index]?.expectationTemplate ??
                    localPlanPredictionRows[index] ?? []
                  : [],
              ),
            ),
            controller.signal,
          );
          if (controller.signal.aborted || stopRequestedRef.current) return;
          const approved = planDecision === 'approve';
          planStateRef.current = approved
            ? approveAgentRunPlanV1(admission.state, Date.now)
            : declineAgentRunPlanV1(admission.state);
          if (approved && planStateRef.current.budget !== null) {
            activeRunBudgetRef.current = planStateRef.current.budget;
            setActiveRunBudget(planStateRef.current.budget);
            // ADR 0022 budgets the approved sequence as its own segment. The
            // pre-approval planning turn is not charged to the plan. The
            // already prepared preview remains the plan segment's initial
            // observation and is therefore deliberately retained.
            turn = 0;
            setTurns(0);
          }
          const planPreviewGrant = approved
            ? grantAgentPlanPreviewConsentV1(
                pendingPlanSharePreviewsRef.current,
                planStateRef.current,
              )
            : null;
          planPreviewConsentRef.current = planPreviewGrant;
          planConsentGenerationRef.current = null;
          setPreviewConsentScope(planPreviewGrant ? 'plan' : 'generation');
          journalRef.current = appendJournal(
            journalRef.current,
            turn,
            response.actionId,
            'proposal',
            'none',
            approved ? 'ok' : 'rejected',
            'none',
            status.document?.revision ?? 0,
            status.document?.revision ?? 0,
            'proposed',
            null,
          );
          addTimeline(
            approved ? 'agent-plan-approved' : 'agent-plan-declined',
            approved ? 'ok' : 'rejected',
            turn,
          );
          continue;
        }
        // Budget preflight for an approved plan is deliberately narrower than
        // the later review-timing evaluation: only the exact next approved
        // step may spend the plan's expanded allowance. An unlisted proposal,
        // an expired plan, or a preset-value drift is judged against ordinary
        // Interactive S limits before it can reach review or execution.
        const planScope = {
          documentId: observedDocument.id,
          runId: runIdRef.current ?? '',
          nowMs: Date.now(),
          activeLayerHandle: observation.documentGraph?.activeHandle ?? null,
        };
        const livePlan = planStateRef.current;
        let approvedPlanStep = approvedAgentRunPlanPendingStepV1(
          livePlan,
          planScope,
        );
        let budgetPlanEvaluation = evaluateAgentRunPlanProposalV1(
          livePlan,
          response.proposal,
          planScope,
        );
        if (response.proposal.kind === 'tool-call') {
          const pinnedBudgetEvaluation = pinAgentPresetPlanEvaluationV1(
            budgetPlanEvaluation,
            livePlan,
            planPresetResolutionsRef.current,
            response.proposal.tool,
            response.proposal.args,
            planScope.activeLayerHandle,
          );
          if (pinnedBudgetEvaluation !== budgetPlanEvaluation) {
            approvedPlanStep = undefined;
            budgetPlanEvaluation = pinnedBudgetEvaluation;
          }
        }
        const proposalConsumesMutation = proposalConsumesMutationV1(
          response.proposal,
        );
        const proposalUsesPlanAllowance =
          approvedPlanStep !== undefined &&
          (budgetPlanEvaluation.outcome === 'plan-step-matched' ||
            budgetPlanEvaluation.outcome === 'plan-completed');
        const proposalBudget = agentRunBudgetForProposalV1(
          activeRunBudgetRef.current,
          proposalUsesPlanAllowance,
        );
        let preflightPlanTeardownCommitted = false;
        const commitPreflightPlanTeardown = () => {
          if (
            preflightPlanTeardownCommitted ||
            budgetPlanEvaluation.teardownCode === null
          )
            return;
          planStateRef.current = budgetPlanEvaluation.state;
          activeRunBudgetRef.current = AGENT_RUN_OPERATIONAL_BUDGET;
          setActiveRunBudget(AGENT_RUN_OPERATIONAL_BUDGET);
          revokePlanPreviewConsent();
          addTimeline(
            'agent-' + budgetPlanEvaluation.teardownCode,
            'rejected',
            turn,
          );
          preflightPlanTeardownCommitted = true;
        };
        if (
          proposalConsumesMutation &&
          (mutationsRef.current >= proposalBudget.maxMutations ||
            turn >= proposalBudget.maxTurns ||
            visuals >= proposalBudget.maxVisualObservations)
        ) {
          if (!proposalUsesPlanAllowance) {
            activeRunBudgetRef.current = AGENT_RUN_OPERATIONAL_BUDGET;
            setActiveRunBudget(AGENT_RUN_OPERATIONAL_BUDGET);
            revokePlanPreviewConsent();
            commitPreflightPlanTeardown();
          }
          journalRef.current = appendJournal(
            journalRef.current,
            turn,
            response.actionId,
            'validation',
            response.proposal.kind === 'tool-call'
              ? response.proposal.tool
              : 'none',
            'rejected',
            'none',
            status.document?.revision ?? 0,
            status.document?.revision ?? 0,
            'no-safe-action',
            'budget-exhausted',
          );
          addTimeline(
            visuals >= proposalBudget.maxVisualObservations
              ? 'visual-budget-exhausted'
              : turn >= proposalBudget.maxTurns
                ? 'turn-budget-exhausted'
                : 'mutation-budget-exhausted',
            'rejected',
            turn,
          );
          if (turn >= proposalBudget.maxTurns) {
            if (
              !agentJournalHasPostMutationVisualEvidenceV1(
                combinedRawJournal(
                  cumulativeRawJournalRef.current,
                  journalRef.current,
                ),
              )
            ) {
              const prepared = await prepareExactPreview();
              if (prepared) {
                const revision = api.getStatus().document?.revision ?? 0;
                journalRef.current = appendJournal(
                  journalRef.current,
                  turn,
                  'final-review-' + turn.toString(),
                  'validation',
                  'none',
                  'ok',
                  'visual-observation',
                  revision,
                  revision,
                  'review-required',
                  null,
                );
                previewPendingRef.current = false;
                setPreviewTransferState('local-only');
                setConsented(false);
                addTimeline('final-preview-prepared-locally', 'ok', turn);
              }
            }
            setStage('finished');
            return;
          }
          continue;
        }
        // Plan departure tears down before ANY later early return, including
        // a user policy that blocks the deviating proposal itself. Blocking
        // the proposal must not leave expanded allowance or standing preview
        // consent alive for a later expected step.
        commitPreflightPlanTeardown();
        // ADR 0010 review timing. Deferral is possible ONLY for a mutation
        // proposal whose closed operation class holds a live, in-scope session
        // allowlist grant while the dial sits at review-at-milestones; every
        // destructive, selection, spatial, export, unknown, or out-of-scope
        // class evaluates review-now (the pure policy function fails closed).
        const proposalOperationClass =
          response.proposal.kind === 'tool-call'
            ? (OUTCOME_TOOL_MAP[response.proposal.tool]?.capabilityId ?? null)
            : null;
        // ADR 0014 tighten-only policy. The class comes from the EXHAUSTIVE
        // tool→class map, not the nine-tool outcome-memory projection above:
        // a Block the operator can see must never be a silent no-op for
        // inspect-document, photo-actions, or raster-layer-flip. Native undo
        // still maps to `null`, so it keeps its no-policy-opinion baseline.
        const policyOperationClass =
          response.proposal.kind === 'tool-call'
            ? AGENT_STEP_TOOL_CLASS_V1[response.proposal.tool]
            : null;
        const policyDecision = evaluateAgentOperationPolicyV1(
          operationPolicyRef.current,
          policyOperationClass,
        );
        if (policyDecision === 'policy-blocked') {
          // A block is not a mutation: no budget spend, no checkpoint, no
          // consent claim, no card, no Approve. It refuses here, before
          // awaitProposalReview can render a review surface at all.
          journalRef.current = appendJournal(
            journalRef.current,
            turn,
            response.actionId,
            'validation',
            response.proposal.kind === 'tool-call'
              ? response.proposal.tool
              : 'none',
            'rejected',
            'none',
            status.document?.revision ?? 0,
            status.document?.revision ?? 0,
            'no-safe-action',
            'validation-failed',
          );
          // Reuse the existing no-progress fence so a provider that keeps
          // proposing a blocked class terminates instead of looping.
          const blockedSignature =
            'agent-operation-policy-blocked:' + (policyOperationClass ?? 'none');
          const previousRejection = rejectedProposalRef.current;
          rejectedProposalRef.current =
            previousRejection?.signature === blockedSignature
              ? { count: previousRejection.count + 1, signature: blockedSignature }
              : { count: 1, signature: blockedSignature };
          if (rejectedProposalRef.current.count >= 2) {
            addTimeline('repeated-policy-blocked-proposal', 'rejected', turn);
            setStage('finished');
            return;
          }
          addTimeline('agent-operation-policy-blocked', 'rejected', turn);
          continue;
        }
        if (policyDecision !== 'no-policy-opinion') {
          // `ask` and the degraded read both force review now. Announce it so
          // a live ADR 0010 grant never reads as though it silently failed.
          addTimeline(
            policyDecision === 'policy-unreadable-forces-review'
              ? 'agent-operation-policy-unreadable'
              : 'agent-operation-policy-review-required',
            'ok',
            turn,
          );
        }
        // ADR 0013 plan matching. This runs for EVERY proposal that got past
        // the policy guard, because the cursor must advance (or the plan must
        // tear down) whether or not this particular step is relieved. A
        // teardown never rejects the proposal, never aborts the run, and never
        // undoes anything: it only drops the run back to review-every-change.
        // Capture the exact pending step before plan evaluation advances its
        // cursor. The policy receives it only if it was live and approved at
        // that instant; it cannot resurrect a completed, torn-down, or expired
        // plan and has no independent drift judgment.
        let planEvaluation = preflightPlanTeardownCommitted
          ? budgetPlanEvaluation
          : evaluateAgentRunPlanProposalV1(
              livePlan,
              response.proposal,
              planScope,
            );
        // ADR 0034 act pinning: a preset-born step that matched by
        // tool · operation · target must ALSO byte-match the shipped values
        // the operator saw on the card. A deviation is exactly the existing
        // ADR 0013 departure — `plan-drift` teardown, review-every-change,
        // the same timeline entry, nothing journalled — and the deviated act
        // additionally loses the plan's proof relief, so the unchanged
        // execution policy reviews it as an ordinary un-planned proposal.
        if (
          !preflightPlanTeardownCommitted &&
          response.proposal.kind === 'tool-call'
        ) {
          const pinnedEvaluation = pinAgentPresetPlanEvaluationV1(
            planEvaluation,
            livePlan,
            planPresetResolutionsRef.current,
            response.proposal.tool,
            response.proposal.args,
            planScope.activeLayerHandle,
          );
          if (pinnedEvaluation !== planEvaluation) {
            approvedPlanStep = undefined;
            planEvaluation = pinnedEvaluation;
          }
        }
        if (planEvaluation.state !== planStateRef.current) {
          planStateRef.current = planEvaluation.state;
          if (!planPreviewConsentIsLive()) revokePlanPreviewConsent();
        }
        if (planEvaluation.teardownCode) {
          activeRunBudgetRef.current = AGENT_RUN_OPERATIONAL_BUDGET;
          setActiveRunBudget(AGENT_RUN_OPERATIONAL_BUDGET);
          // Local timeline only. Drift is a review-timing fact about this
          // browser; journalling it would be new provider-visible content.
          if (!preflightPlanTeardownCommitted)
            addTimeline(
              'agent-' + planEvaluation.teardownCode,
              'rejected',
              turn,
            );
        } else if (proposalConsumesMutation && !proposalUsesPlanAllowance) {
          // A completed plan cannot lend its remaining expanded allowance to
          // an extra ordinary edit. Keep its receipt state, but return active
          // enforcement and Settings copy to the normal profile immediately.
          activeRunBudgetRef.current = AGENT_RUN_OPERATIONAL_BUDGET;
          setActiveRunBudget(AGENT_RUN_OPERATIONAL_BUDGET);
        }
        const deferredToMilestone =
          // The ADR 0014 policy term is a LEADING GUARD on the whole
          // disjunction below, and that is the composed monotonicity proof
          // (ADR 0013 §Composition order amends ADR 0014's original wording):
          // the policy alone can only REMOVE a deferral, an ADR 0013 plan can
          // introduce one, and because every relief source sits strictly
          // INSIDE this guard, a Block or an Ask the operator can see always
          // wins over an approved plan. Add relief sources inside it, never
          // beside it.
          policyDecision === 'no-policy-opinion' &&
          proposalConsumesMutation &&
          (evaluateAgentProposalReviewV1(
            proposalOperationClass,
            allowlistStateRef.current,
            trustDialModeRef.current,
            {
              documentId: observedDocument.id,
              runId: runIdRef.current ?? '',
              nowMs: Date.now(),
            },
          ) === 'defer-to-milestone' ||
            planEvaluation.timing === 'defer-to-milestone');
        // ADR 0023: a visual-check proposal asks for exactly what a live
        // plan preview-consent grant already consented to — preparing and
        // sharing one more bounded preview. It mutates nothing and grants
        // nothing, so the standing grant answers it without a pause.
        const visualCheckCoveredByPlanConsent =
          response.proposal.kind === 'visual-check' && planPreviewConsentIsLive();
        // A clean `finish` after the operator's approved plan ran to
        // completion needs no extra acknowledgement click: the milestone
        // Keep/Undo review of every deferred edit still follows and still
        // blocks the next run. Failures and needs-input outcomes still pause.
        const finishCoveredByCompletedPlan =
          response.proposal.kind === 'finish' &&
          response.proposal.outcomeCode === 'completed' &&
          planStateRef.current?.status === 'completed';
        // Transport has settled.  The proposal stays only in component
        // memory; pause here so a redacted, metadata-only recovery checkpoint
        // may be written before any local execution begins.
        let decision: ProposalDecision = 'approve';
        if (!deferredToMilestone && !visualCheckCoveredByPlanConsent && !finishCoveredByCompletedPlan) {
          setStage('paused');
          decision = await awaitProposalReview(
            proposalConversation(runGoal, response.proposal, agentIntent),
            proposalReviewDetails(response.proposal, reviewedPreview.document),
            responseExpectation,
            response.proposal,
            proposalUsesPlanAllowance ? 'matched' : 'none',
            observedDocument,
            controller.signal,
          );
        }
        // A staged strength-variant swap is consumed exactly once, by the
        // review it was created for; any non-approve outcome discards it.
        const overrideProposal = approvedProposalOverrideRef.current;
        approvedProposalOverrideRef.current = null;
        if (decision === 'feedback') {
          const feedback = pendingOperatorFeedbackRef.current;
          pendingOperatorFeedbackRef.current = null;
          if (
            !feedback ||
            controller.signal.aborted ||
            stopRequestedRef.current
          )
            return;
          // The rejected proposal is discarded; the consented steering text
          // continues the run as the next ordinary provider turn.
          operatorFeedbackForNextTurn = feedback;
          addTimeline('operator-feedback-turn', 'ok', turn);
          continue;
        }
        if (
          decision !== 'approve' ||
          controller.signal.aborted ||
          stopRequestedRef.current
        ) {
          if (decision === 'revise') {
            // Revise rejects this complete reviewed segment.  Do this before
            // any asynchronous continuation: an old consent, goal, proposal,
            // or run identity must never be reusable for a second dispatch.
            providerExecutionGenerationRef.current += 1;
            invalidatePreviewAuthority();
            runIdRef.current = null;
            runGoalRef.current = null;
            runDocumentRef.current = null;
            runBindingsRef.current = null;
            interactiveCheckpointRef.current = null;
            persistedCheckpointJournalRef.current = [];
            checkpointEpochRef.current += 1;
            journalRef.current = [];
            cumulativeRawJournalRef.current = [];
            // ADR 0024 amendment: the run record is cleared, so its remainder is too.
            setRunUnservedClauses(null);
            // ADR 0034: preset resolutions are part of the run record too.
            planPresetResolutionsRef.current = [];
            readResultsRef.current = Object.freeze([]);
            clearModelFeedbackState();
            checkpointDiffResultsRef.current = Object.freeze([]);
            pendingCheckpointDiffRef.current = false;
            mutationCheckpointRef.current = null;
            rejectedProposalRef.current = null;
            resultEligibilityRef.current = null;
            mutationsRef.current = 0;
            // IMP15 lane F: run identity cleared — drop the ledger.
            acceptedMutationLedgerRef.current =
              EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
            setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
            // ADR 0026: run identity cleared — drop the repair attempt ledger,
            // the pending offer, and the last shortfall. Refunds are run-scoped,
            // so they must never survive into a different run.
            resetRepairState();
            pauseRequestedRef.current = false;
            setResultConversation(null);
            setRememberKeptResult(false);
            setTurns(0);
            setMutations(0);
            setVisuals(0);
            addTimeline('proposal-revised', 'ok', turn);
            setStage('idle');
          }
          return;
        }
        // The approved proposal may be a human-chosen strength variant. The
        // swap grants nothing: it was derived locally from the validated
        // proposal, re-validated by the same closed family parser, and still
        // passes through every execution-policy and executor check below.
        const approvedProposal: AgentProposalV1 =
          decision === 'approve' && overrideProposal
            ? overrideProposal
            : response.proposal;
        const proposalWasSwapped = approvedProposal !== response.proposal;
        // A plan approved the exact proposal that advanced its cursor, not a
        // locally derived value chosen later from Compare Options. Treating
        // that choice as though it retained the original plan step would let
        // a different value borrow the plan's proof, expanded budget, and
        // standing preview consent. Fail closed: the chosen proposal remains
        // reviewed and may still pass the ordinary goal/policy checks below,
        // but it executes with no plan proof and no plan-scoped relief.
        if (proposalWasSwapped && approvedPlanStep !== undefined) {
          const planForTeardown = planStateRef.current ?? livePlan;
          if (planForTeardown)
            planStateRef.current = tearDownAgentRunPlanV1(
              planForTeardown,
              'plan-drift',
            );
          approvedPlanStep = undefined;
          activeRunBudgetRef.current = AGENT_RUN_OPERATIONAL_BUDGET;
          setActiveRunBudget(AGENT_RUN_OPERATIONAL_BUDGET);
          revokePlanPreviewConsent();
          addTimeline('agent-plan-drift', 'rejected', turn);

          // The original proposal passed preflight while the plan allowance
          // was still live. Recheck the human-chosen value against ordinary
          // Interactive S limits before any baseline read or executor work.
          if (
            mutationsRef.current >=
              AGENT_RUN_OPERATIONAL_BUDGET.maxMutations ||
            turn >= AGENT_RUN_OPERATIONAL_BUDGET.maxTurns ||
            visuals >= AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations
          ) {
            journalRef.current = appendJournal(
              journalRef.current,
              turn,
              response.actionId,
              'validation',
              approvedProposal.kind === 'tool-call'
                ? approvedProposal.tool
                : 'none',
              'rejected',
              'none',
              status.document?.revision ?? 0,
              status.document?.revision ?? 0,
              'no-safe-action',
              'budget-exhausted',
            );
            addTimeline(
              visuals >=
                AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations
                ? 'visual-budget-exhausted'
                : turn >= AGENT_RUN_OPERATIONAL_BUDGET.maxTurns
                  ? 'turn-budget-exhausted'
                  : 'mutation-budget-exhausted',
              'rejected',
              turn,
            );
            setStage('finished');
            return;
          }
        }
        // ADR 0009 assertion baseline: a local, numeric-only whole-image read
        // captured immediately before the approved mutation. It is never sent
        // anywhere and consumes no provider, mutation, or visual budget. A
        // swapped variant drops the expectation: the model predicted the
        // original strength, not the human's choice.
        const expectationForEvaluation =
          !proposalWasSwapped &&
          responseExpectation?.ok === true &&
          proposalConsumesMutationV1(approvedProposal)
            ? responseExpectation.expectation
            : null;
        const expectationGroups = expectationForEvaluation
          ? outcomeExpectationInspectionGroupsV1(expectationForEvaluation)
          : [];
        let expectationBaseline: AgentImageInspectionV1 | null = null;
        if (
          expectationForEvaluation &&
          expectationGroups.length > 0 &&
          actions?.inspectImage &&
          !controller.signal.aborted &&
          !stopRequestedRef.current
        ) {
          try {
            expectationBaseline = await actions.inspectImage({
              documentId: observedDocument.id,
              expectedDocument: observedDocument,
              expectedRevision: observedDocument.revision,
              metrics: expectationGroups,
              scope: 'document',
            });
          } catch {
            expectationBaseline = null;
          }
        }
        // Visual checkpoint baseline (lane B): a bounded local raster capture
        // taken immediately before the approved mutation so the result review
        // can render a change heatmap. Best-effort and display-only — it can
        // never gate, authorize, or fail the mutation itself.
        let visualDiffCaptured = false;
        if (
          proposalConsumesMutationV1(approvedProposal) &&
          actions?.checkpointDiffImage &&
          !controller.signal.aborted &&
          !stopRequestedRef.current &&
          useEditorStore.getState().document === observedDocument
        ) {
          try {
            await actions.checkpointDiffImage({
              documentId: observedDocument.id,
              expectedDocument: observedDocument,
              expectedRevision: observedDocument.revision,
              previewDigest: reviewedPreview.input.sha256,
              samplerVersion: 'canvas-sample-v1',
              scope: 'document',
              mode: 'capture',
            });
            visualDiffCaptured = true;
          } catch {
            visualDiffCaptured = false;
          }
        }
        // ADR 0033 (D6b): bounded one-slot retention of the reviewed
        // pre-mutation preview. If the mutation commits, the next verify
        // observation carries this as its labeled `before` part — the same
        // consented bytes the operator just reviewed, never a fresh capture.
        if (proposalConsumesMutationV1(approvedProposal)) {
          beforePreviewPartRef.current = Object.freeze({
            dataUrl: reviewedPreview.input.dataUrl,
            sha256: reviewedPreview.input.sha256,
            byteLength: reviewedPreview.input.byteLength,
            width: reviewedPreview.input.width,
            height: reviewedPreview.input.height,
          });
          diffHeatmapPartRef.current = null;
        }
        const next = await executeProposal(
          approvedProposal,
          response.actionId,
          response.actionDigest,
          turn,
          runGoal,
          status,
          observedDocument,
          observation,
          controller.signal,
          approvedPlanStep,
        );
        rememberLatestConfirmedMutationDocument(
          useEditorStore.getState().document,
        );
        if (next === 'stop') {
          await prepareLocalFinalReviewAfterConfirmedMutation();
          setStage('stopped');
          return;
        }
        // Count any proven local revision change rather than relying on an
        // asynchronous React state update or on the provider's tool label.
        const mutationApplied =
          api.getStatus().document?.revision !== status.document?.revision;
        // No committed transition — the retained pre-mutation preview has no
        // `after` to pair with; drop the one-slot retention.
        if (!mutationApplied) beforePreviewPartRef.current = null;
        if (mutationApplied) {
          // Any edit invalidates old numerical reads as current facts and may
          // have displaced the one reversible Agent checkpoint (the executor
          // replaced it above). ADR 0031 (D6a): the reads move into the
          // baseline slot instead of being destroyed (usually already done at
          // the committed receipt; this covers non-receipt revision changes).
          if (readResultsRef.current.length > 0)
            baselineReadResultsRef.current = readResultsRef.current;
          readResultsRef.current = Object.freeze([]);
          // Do not re-enter the loop with the pre-mutation preview. Every
          // committed mutation becomes its own exact local visual checkpoint
          // and needs a new, explicit provider-transfer consent before any
          // subsequent provider turn can exist.
          if (rendererRecoveryRequiredRef.current) {
            setStage('paused');
            return;
          }
          addTimeline('visual-check-required', 'ok', turn);
          reviewFocusRequestedRef.current = true;
          const mutation = latestConfirmedMutation(
            combinedRawJournal(
              cumulativeRawJournalRef.current,
              journalRef.current,
            ),
          );
          const committedDocument = useEditorStore.getState().document;
          if (
            mutation &&
            committedDocument &&
            documentMatchesConfirmedMutation(
              committedDocument,
              mutation,
              reviewedPreview.input.documentId,
            )
          ) {
            localReviewRecoveryRef.current = Object.freeze({
              document: committedDocument,
              revision: mutation.revisionAfter,
            });
          }
          const prepared = await prepareExactPreview({
            purpose: 'post-commit-review',
          });
          const revision = api.getStatus().document?.revision ?? 0;
          journalRef.current = appendJournal(
            journalRef.current,
            turn,
            'visual-review-' + turn.toString(),
            'validation',
            approvedProposal.kind === 'tool-call'
              ? approvedProposal.tool
              : 'none',
            prepared ? 'ok' : 'failed',
            prepared ? 'visual-observation' : 'none',
            revision,
            revision,
            prepared ? 'review-required' : 'no-safe-action',
            prepared ? null : 'execution-failed',
          );
          if (prepared && !stopRequestedRef.current) {
            localReviewRecoveryRef.current = null;
            const latestCommand =
              useEditorStore.getState().history.undoStack[
                useEditorStore.getState().history.undoStack.length - 1
              ];
            // Visual checkpoint diff (lane B): close the capture→diff cycle
            // against the committed revision. Any fence failure reads as
            // "no heatmap" — the result review still renders without one.
            let visualDiff: AgentCheckpointDiffImageResultV1 | null = null;
            if (
              visualDiffCaptured &&
              actions?.checkpointDiffImage &&
              committedDocument &&
              committedDocument === useEditorStore.getState().document
            ) {
              try {
                visualDiff = await actions.checkpointDiffImage({
                  documentId: committedDocument.id,
                  expectedDocument: committedDocument,
                  expectedRevision: committedDocument.revision,
                  previewDigest: prepared.input.sha256,
                  samplerVersion: 'canvas-sample-v1',
                  scope: 'document',
                  mode: 'diff',
                });
              } catch {
                visualDiff = null;
              }
            }
            const resultDiffPresentation: ResultDiffPresentation =
              Object.freeze({
                heatmapDataUrl: visualDiff?.heatmapPngDataUrl ?? null,
                width: visualDiff?.width ?? null,
                height: visualDiff?.height ?? null,
                parameterDeltas: proposalParameterDeltas(approvedProposal),
              });
            // ADR 0033: retain the locally computed heatmap as the `diff`
            // part of the next verify observation — the identical raster the
            // human reviewer sees, under the same consent as the preview.
            diffHeatmapPartRef.current = null;
            if (
              visualDiff?.heatmapPngDataUrl &&
              visualDiff.width >= 1 &&
              visualDiff.height >= 1
            ) {
              try {
                const heatmapDigest = await sha256OfPngDataUrlV1(
                  visualDiff.heatmapPngDataUrl,
                );
                if (heatmapDigest) {
                  diffHeatmapPartRef.current = Object.freeze({
                    dataUrl: visualDiff.heatmapPngDataUrl,
                    sha256: heatmapDigest.sha256,
                    byteLength: heatmapDigest.byteLength,
                    width: visualDiff.width,
                    height: visualDiff.height,
                  });
                }
              } catch {
                diffHeatmapPartRef.current = null;
              }
            }
            // ADR 0009 outcome check: evaluated only from local receipts that
            // already exist (numeric before/after inspections plus any local
            // checkpoint-diff receipt). A missing receipt reads as absent and
            // the evaluator classifies the verdict unverifiable — fail closed.
            let outcomeEvaluation: AgentOutcomeEvaluationV1 | null = null;
            if (expectationForEvaluation && committedDocument) {
              let afterInspection: AgentImageInspectionV1 | null = null;
              if (
                expectationGroups.length > 0 &&
                actions?.inspectImage &&
                committedDocument === useEditorStore.getState().document
              ) {
                try {
                  afterInspection = await actions.inspectImage({
                    documentId: committedDocument.id,
                    expectedDocument: committedDocument,
                    expectedRevision: committedDocument.revision,
                    metrics: expectationGroups,
                    scope: 'document',
                  });
                } catch {
                  afterInspection = null;
                }
              }
              outcomeEvaluation = evaluateAgentOutcomeExpectationV1(
                expectationBaseline,
                afterInspection,
                checkpointDiffResultsRef.current[0]?.result ?? null,
                expectationForEvaluation,
              );
            }
            // ── ADR 0026 repair driver ────────────────────────────────────
            // The one point where a measured outcome becomes a decision. Only
            // an asserted mutating step has a repair target at all: without an
            // expectation there is nothing to converge toward, and a swapped
            // strength variant already dropped its expectation above.
            //
            // `retryEligible` is the ADR's "confirmation is not refundable and
            // not reusable" line. `isAllowlistableOperationClassV1` is this
            // tree's name for the closed non-destructive vocabulary; its
            // complement is exactly the `consequential-always-reviewed` set —
            // destructive pixel work, exports, and cross-document copies —
            // which is what "never auto-retry a destructive or external
            // operation" means here. Those still need fresh explicit
            // confirmation, so the decision module is told they are ineligible
            // and answers `not-retry-eligible`.
            const repairLedger = repairLedgerRef.current;
            const repairTargetKey =
              expectationForEvaluation && outcomeEvaluation && repairLedger
                ? agentRepairTargetKeyV1(expectationForEvaluation)
                : null;
            const repairAttemptsUsed =
              repairTargetKey && repairLedger
                ? repairLedger.noteAttempt(repairTargetKey)
                : 0;
            const repairDistanceBp =
              outcomeEvaluation && repairTargetKey
                ? agentOutcomeDistanceBpV1(outcomeEvaluation)
                : null;
            const repairShortfall =
              outcomeEvaluation && repairTargetKey
                ? agentRepairFailureContextV1(outcomeEvaluation)
                : ([] as readonly AgentRepairFailureContextEntryV1[]);
            // ADR 0031 (D4): the measured outcome — verdict, per-assertion
            // before/after/delta, aggregate distance, and the SIGNED shortfall
            // ADR 0026 built "so a provider can adjust a parameter" — is
            // staged for the next turn's request instead of stopping at the
            // operator. This amends the deliberate non-threading this comment
            // block previously recorded.
            outcomeFeedbackForNextTurnRef.current = outcomeEvaluation
              ? buildAgentOutcomeFeedbackV1(outcomeEvaluation, repairShortfall)
              : outcomeFeedbackForNextTurnRef.current;
            const repairRetryEligible =
              proposalConsumesMutationV1(approvedProposal) &&
              isAllowlistableOperationClassV1(policyOperationClass);
            /**
             * Runs the pure decision with the caller's revert proof. The
             * module never reverts and never refunds; it only reads what this
             * layer has already established, and this layer stays free to
             * refuse the answer — which the default posture below does.
             */
            const decideRepair = (
              revert: 'proven' | 'failed',
            ): AgentRepairDecisionV1 | null =>
              repairTargetKey && repairLedger && outcomeEvaluation
                ? agentRepairDecisionV1({
                    verdict: outcomeEvaluation.verdict,
                    distanceBp: repairDistanceBp,
                    previousDistanceBp:
                      repairLedger.previousDistanceBp(repairTargetKey),
                    attemptsUsed: repairAttemptsUsed,
                    refundedThisRun: repairLedger.refundedThisRun(),
                    retryEligible: repairRetryEligible,
                    revert,
                  })
                : null;
            // A terminal repair outcome in the milestone posture leaves the
            // document somewhere the run cannot vouch for (`revert-failed`) or
            // out of attempts; either way the run stops rather than pausing
            // for a continuation it has already decided against.
            let repairClosesRun = false;
            if (deferredToMilestone && outcomeEvaluation?.verdict === 'fail') {
              // ADR 0010 + assertions: in milestone-deferred mode a failed
              // expectation forces the existing checked Undo path and surfaces
              // the review card — fail-closed toward human attention.
              const live = useEditorStore.getState();
              let undone = false;
              if (
                latestCommand &&
                mutation &&
                committedDocument !== null &&
                live.document === committedDocument &&
                committedDocument.revision === mutation.revisionAfter &&
                live.history.undoStack[live.history.undoStack.length - 1] ===
                  latestCommand
              ) {
                live.undo();
                const after = useEditorStore.getState();
                undone =
                  after.document !== null &&
                  after.document.revision === mutation.revisionAfter - 1 &&
                  after.history.redoStack[
                    after.history.redoStack.length - 1
                  ] === latestCommand;
              }
              // ADR 0026 milestone posture. The auto-undo above already
              // happened — extending it to undo → refund → re-attempt takes
              // nothing away from the operator, because in this posture they
              // had delegated the per-edit Keep/Undo decision already.
              const milestoneDecision = decideRepair(undone ? 'proven' : 'failed');
              if (
                undone &&
                milestoneDecision?.kind === 'retry' &&
                repairTargetKey &&
                repairLedger &&
                mutation
              ) {
                // The revert is proven, so the refund's justification holds:
                // the document is byte-identical to its pre-attempt state.
                // Journal it first — a refund never erases the record, and
                // this entry IS the evidence the refund rests on. The receipt
                // parser admits `repair-attempt-reverted` only on an ok
                // mutation by the revert tool whose revision went down by one.
                journalRef.current = appendJournal(
                  journalRef.current,
                  turn,
                  'repair-revert-' + turn.toString() + '-' + response.actionId,
                  'execution',
                  'gimpshop.revert_last_agent_change',
                  'ok',
                  'mutation',
                  mutation.revisionAfter,
                  mutation.revisionAfter - 1,
                  'repair-attempt-reverted',
                  null,
                );
                repairLedger.noteRefund();
                refundOneMutation();
                repairLedger.noteDistance(repairTargetKey, repairDistanceBp);
                // The failure context has a call site here and is deliberately
                // NOT threaded into the next turn's request: the closed
                // `parseAgentTurnRequestV1` key set has no field for it and a
                // protocol version bump is out of this lane's scope. It is
                // never smuggled through `operatorFeedback` or a read result.
                commitRepairShortfall(repairShortfall);
                // A retry is a new edit, not a standing authorization. Drop
                // every checkpoint artifact that described the reverted state,
                // re-bind the run to the reverted document, and clear consent
                // so the next attempt needs its own reviewed preview.
                runDocumentRef.current = useEditorStore.getState().document;
                mutationCheckpointRef.current = null;
                checkpointDiffResultsRef.current = Object.freeze([]);
                pendingCheckpointDiffRef.current = false;
                checkpointBaselineDocumentRef.current = null;
                // ADR 0031 (D6a): the proven revert put the document back at
                // the baseline state, so `baselineReadResultsRef` is kept —
                // it is exactly the pre-attempt half the retry will compare
                // against. Post-mutation reads describe a reverted state and
                // are dropped, as are the retained before/diff image parts
                // (that transition no longer exists on the document).
                readResultsRef.current = Object.freeze([]);
                beforePreviewPartRef.current = null;
                diffHeatmapPartRef.current = null;
                pendingReviewCropRectRef.current = null;
                resultEligibilityRef.current = null;
                rejectedProposalRef.current = null;
                setResultVerdict(null);
                setResultDiff(null);
                setRememberKeptResult(false);
                setResultConversation(null);
                invalidatePreviewAuthority();
                addTimeline('repair-attempt-reverted', 'ok', turn);
                setStage('paused');
                return;
              }
              // Six distinct reasons, never collapsed into one generic failure
              // and never quietly downgraded to a completed run. The entry is
              // added last so the live status line names the specific reason
              // rather than the generic auto-undo that preceded it.
              const milestoneTerminalCode =
                milestoneDecision?.kind === 'terminal'
                  ? 'repair-' + milestoneDecision.outcome
                  : null;
              if (milestoneTerminalCode) repairClosesRun = true;
              if (undone) {
                // A checked Undo is a hard run boundary: detach every
                // provider/checkpoint authority exactly like the human Undo
                // path, but keep the exact review card visible. Interaction
                // flags stay untouched here — the loop is returning and its
                // stop/pause flags are re-initialized by the next run.
                detachRunAuthority({
                  runDocument: useEditorStore.getState().document,
                  resetInteractionFlags: false,
                });
                const failedReview: AgentConversationInputV1 = {
                  version: AGENT_CONVERSATION_VERSION,
                  goal: runGoal.slice(0, 800),
                  state: {
                    phase: 'review-result',
                    hydrated: false,
                    actions: {
                      approve: false,
                      revise: false,
                      stop: false,
                      keepResult: false,
                      revert: false,
                      undo: false,
                      continueFreshSegment: false,
                    },
                  },
                  proposal: [],
                  milestone: {
                    kind: 'result-review',
                    before: {
                      dataUrl: reviewedPreview.dataUrl,
                      alt: 'Before local edit',
                    },
                    after: {
                      dataUrl: prepared.dataUrl,
                      alt: 'After local edit',
                    },
                  },
                  receipt: {
                    status: 'undone',
                    mutationCount: mutationsRef.current,
                    undoAvailable: false,
                  },
                  capabilityGap: null,
                  lintHints: [],
                  agentIntent,
                };
                setResultVerdict(outcomeEvaluation);
                setResultDiff(resultDiffPresentation);
                setRememberKeptResult(false);
                setResultConversation(Object.freeze(failedReview));
                addTimeline('milestone-assertion-auto-undo', 'failed', turn);
                if (milestoneTerminalCode)
                  addTimeline(milestoneTerminalCode, 'failed', turn);
                setStage('stopped');
                return;
              }
              // The auto-undo could not be proven against the exact history
              // state, so nothing was refunded. Fall through to the immediate
              // review card (with the amber verdict badge) so a human decides
              // — but say which repair outcome ended the loop, and close the
              // run rather than pausing for an attempt it already refused.
              if (milestoneTerminalCode)
                addTimeline(milestoneTerminalCode, 'failed', turn);
            } else if (
              deferredToMilestone &&
              latestCommand &&
              mutation &&
              committedDocument !== null &&
              committedDocument === useEditorStore.getState().document &&
              committedDocument.revision === mutation.revisionAfter
            ) {
              // ADR 0010 milestone batching: the exact Keep/Undo review of
              // this allowlisted non-destructive edit moves to the milestone.
              // Its checkpoint, witness, and journal receipts already exist,
              // and the next turn still requires a fresh consented preview.
              commitDeferredResults(
                Object.freeze([
                  ...deferredResultsRef.current,
                  Object.freeze({
                    key:
                      'deferred-' + turn.toString() + '-' + response.actionId,
                    turn,
                    title:
                      proposalReviewDetails(approvedProposal, committedDocument)
                        ?.title ?? 'Reviewed Local Edit',
                    beforeDataUrl: reviewedPreview.dataUrl,
                    afterDataUrl: prepared.dataUrl,
                    diff: resultDiffPresentation,
                    verdict: outcomeEvaluation,
                    document: committedDocument,
                    revisionAfter: mutation.revisionAfter,
                    command: latestCommand as object,
                  }),
                ]),
              );
              resultEligibilityRef.current = null;
              setResultVerdict(null);
              setResultDiff(null);
              setRememberKeptResult(false);
              setResultConversation(null);
              addTimeline('milestone-review-deferred', 'ok', turn);
              // ADR 0026 `accept` with `repaired`: a later attempt satisfied
              // every expected measurement. Said out loud so a repaired run
              // never reads exactly like a first-try success.
              const deferredDecision = decideRepair('proven');
              if (
                deferredDecision?.kind === 'accept' &&
                deferredDecision.repaired
              )
                addTimeline('repair-repaired', 'ok', turn);
              setStage('paused');
              return;
            }
            if (
              latestCommand &&
              mutation &&
              committedDocument !== null &&
              committedDocument === useEditorStore.getState().document &&
              committedDocument.revision === mutation.revisionAfter
            ) {
              resultEligibilityRef.current = {
                document: committedDocument,
                revision: committedDocument.revision,
                generation: agentRunDocumentGeneration(committedDocument),
                command: latestCommand,
                tool: mutation.tool,
                visualEvidence: agentJournalHasPostMutationVisualEvidenceV1(
                  combinedRawJournal(
                    cumulativeRawJournalRef.current,
                    journalRef.current,
                  ),
                ),
                used: false,
              };
            } else resultEligibilityRef.current = null;
            // ADR 0026 default posture (Review Every Change). Nothing is
            // reverted here. An automatic revert would delete the Keep/Undo
            // decision the operator currently holds, and deleting a human
            // decision point is new agent authority that needs its own ADR.
            // So the decision module's `retry` is deliberately REFUSED and
            // rendered as an offer instead: the operator's click is what
            // performs the revert, and therefore what makes it *proven*, which
            // is the only thing a refund may rest on. The proof value below is
            // the hypothetical "if they undo it, is another attempt warranted?"
            // — it is a question, not a claim, and it refunds nothing.
            if (
              !deferredToMilestone &&
              outcomeEvaluation?.verdict === 'fail' &&
              repairTargetKey &&
              resultEligibilityRef.current
            ) {
              const offerDecision = decideRepair('proven');
              if (offerDecision?.kind === 'retry') {
                commitRepairOffer(
                  Object.freeze({
                    attemptsUsed: repairAttemptsUsed,
                    distanceBp: repairDistanceBp,
                    shortfall: repairShortfall,
                    targetKey: repairTargetKey,
                    turn,
                  }),
                );
              } else {
                commitRepairOffer(null);
                if (offerDecision?.kind === 'terminal')
                  addTimeline(
                    'repair-' + offerDecision.outcome,
                    'failed',
                    turn,
                  );
              }
            } else if (
              outcomeEvaluation?.verdict === 'pass' &&
              repairTargetKey
            ) {
              commitRepairOffer(null);
              // `accept` with `repaired` — a later attempt satisfied every
              // expected measurement. Say so rather than letting a repaired
              // run read exactly like a first-try success.
              const acceptDecision = decideRepair('proven');
              if (acceptDecision?.kind === 'accept' && acceptDecision.repaired)
                addTimeline('repair-repaired', 'ok', turn);
            }
            const resultReview: AgentConversationInputV1 = {
              version: AGENT_CONVERSATION_VERSION,
              goal: runGoal.slice(0, 800),
              state: {
                phase: 'review-result',
                hydrated: false,
                actions: {
                  approve: false,
                  revise: false,
                  stop: true,
                  keepResult: true,
                  revert: false,
                  undo: true,
                  continueFreshSegment: false,
                },
              },
              proposal: [],
              milestone: {
                kind: 'result-review',
                before: {
                  dataUrl: reviewedPreview.dataUrl,
                  alt: 'Before local edit',
                },
                after: { dataUrl: prepared.dataUrl, alt: 'After local edit' },
              },
              receipt: {
                status: 'applied',
                mutationCount: mutationsRef.current,
                undoAvailable: true,
              },
              capabilityGap: null,
              lintHints: [],
              agentIntent,
            };
            setResultVerdict(outcomeEvaluation);
            setResultDiff(resultDiffPresentation);
            setRememberKeptResult(false);
            setResultConversation(Object.freeze(resultReview));
            // ADR 0026: a milestone repair loop that reached a terminal
            // outcome without a proven revert closes rather than pausing. The
            // human still decides Keep or Undo on the card above; what is gone
            // is the run's own option to attempt again.
            setStage(repairClosesRun ? 'stopped' : 'paused');
          } else if (stopRequestedRef.current) setStage('stopped');
          return;
        }
        if (next === 'pause' || next === 'finish') return;
      }
      if (pauseRequestedRef.current) {
        addTimeline('paused-after-bounded-action', 'ok', turn);
        setStage('paused');
      } else if (turn >= activeRunBudgetRef.current.maxTurns) {
        if (
          !agentJournalHasPostMutationVisualEvidenceV1(
            combinedRawJournal(
              cumulativeRawJournalRef.current,
              journalRef.current,
            ),
          )
        ) {
          const prepared = await prepareExactPreview();
          if (prepared) {
            const revision = api.getStatus().document?.revision ?? 0;
            journalRef.current = appendJournal(
              journalRef.current,
              turn,
              'final-review-' + turn.toString(),
              'validation',
              'none',
              'ok',
              'visual-observation',
              revision,
              revision,
              'review-required',
              null,
            );
            previewPendingRef.current = false;
            setPreviewTransferState('local-only');
            setConsented(false);
            addTimeline('final-preview-prepared-locally', 'ok', turn);
          }
        } else addTimeline('turn-budget-exhausted', 'ok', turn);
        setStage('finished');
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const code = fixedFailureCode(error);
        if (code === 'companion-unavailable') {
          setCompanionState('unavailable');
          // ADR 0029 kill-path: a hosted transport that failed closed stops
          // being offered, so the run source degrades to the keyless planner
          // exactly like today's absent companion. A later Recheck (or
          // remount) re-probes the gate.
          setProviderTransport(null, null);
        }
        await prepareLocalFinalReviewAfterConfirmedMutation({
          forceFreshAfterPriorEvidence: true,
        });
        addTimeline(
          code === 'local-action-failed' ? runPhase + '-failed' : code,
          'failed',
          turn,
        );
        setStage('stopped');
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        if (stopRequestedRef.current) {
          addTimeline('run-stopped', 'ok', turn);
          setStage('stopped');
        }
      }
      releaseProviderExecution();
    }
    // State values intentionally re-enter only through explicit buttons; the loop itself is serial.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    addTimeline,
    commitDeferredResults,
    companionState,
    continuationSeed,
    consented,
    detachRunAuthority,
    effectiveRunSource,
    executionAvailable,
    executeProposal,
    awaitProposalReview,
    invalidatePreviewAuthority,
    goal,
    now,
    prepareExactPreview,
    preview,
    previewAuthorityMatches,
    publishAgentSaysLive,
    turns,
    visuals,
  ]);

  const pause = () => {
    pauseRequestedRef.current = true;
    addTimeline('pause-requested', 'ok', turns);
  };
  const stopOrClear = () => {
    if (controllerRef.current) {
      stopRequestedRef.current = true;
      resolvePendingProposalReview('stop');
      readResultsRef.current = Object.freeze([]);
      clearModelFeedbackState();
      checkpointDiffResultsRef.current = Object.freeze([]);
      pendingCheckpointDiffRef.current = false;
      // Retain only an already-encoding exact post-commit capture whose
      // object/revision proof still matches. Every other preview generation is
      // revoked synchronously with provider and mutation authority.
      const current = useEditorStore.getState().document;
      const retainedPostCommitCapture =
        previewPreparationRef.current &&
        previewPreparationPurposeRef.current === 'post-commit-review' &&
        localReviewRecoveryRef.current?.document === current &&
        localReviewRecoveryRef.current.revision === current?.revision;
      providerExecutionGenerationRef.current += 1;
      invalidatePreviewAuthority({
        preserveLocalRecovery: retainedPostCommitCapture,
        preserveGeneration: retainedPostCommitCapture,
      });
      controllerRef.current.abort();
      setStage('stopped');
      addTimeline('stop-requested', 'ok', turns);
      return;
    }
    resolvePendingProposalReview('stop');
    runIdRef.current = null;
    runGoalRef.current = null;
    runDocumentRef.current = null;
    runBindingsRef.current = null;
    interactiveCheckpointRef.current = null;
    persistedCheckpointJournalRef.current = [];
    checkpointEpochRef.current += 1;
    journalRef.current = [];
    cumulativeRawJournalRef.current = [];
    // ADR 0024 amendment: the run record is cleared, so its remainder is too.
    setRunUnservedClauses(null);
    // ADR 0034: the run record is cleared, so its preset resolutions are too —
    // a later run's plan must never be pinned to another run's shipped values.
    planPresetResolutionsRef.current = [];
    readResultsRef.current = Object.freeze([]);
    clearModelFeedbackState();
    checkpointDiffResultsRef.current = Object.freeze([]);
    pendingCheckpointDiffRef.current = false;
    mutationCheckpointRef.current = null;
    resultEligibilityRef.current = null;
    rejectedProposalRef.current = null;
    rendererRecoveryRequiredRef.current = false;
    setRendererRecoveryRequired(false);
    mutationsRef.current = 0;
    // IMP15 lane F: run identity cleared — drop the accepted-mutation ledger.
    acceptedMutationLedgerRef.current = EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
    setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
    // ADR 0026: run identity cleared — drop the repair attempt ledger,
    // the pending offer, and the last shortfall. Refunds are run-scoped,
    // so they must never survive into a different run.
    resetRepairState();
    pauseRequestedRef.current = false;
    stopRequestedRef.current = false;
    invalidatePreviewAuthority();
    setResultConversation(null);
    setResultVerdict(null);
    setResultDiff(null);
    // An explicit human Clear abandons the milestone review debt; the edits
    // themselves stay in History and remain undoable there.
    commitDeferredResults([]);
    pendingOperatorFeedbackRef.current = null;
    setRememberKeptResult(false);
    setTurns(0);
    setMutations(0);
    setVisuals(0);
    setStage('stopped');
    setTimeline([{ code: 'run-cleared', outcome: 'ok', turn: 0 }]);
    setStatusCode('run-cleared');
  };
  const prepareFromButton = () => {
    // IMP35 (ux lens #7): the first preparation of the session retires the
    // teaching line under the primary action.
    if (!sessionFirstPreviewPrepared) {
      sessionFirstPreviewPrepared = true;
      setPrepareTeachingVisible(false);
    }
    // Manual preview preparation preserves the caller's focus on this button;
    // only an automatic post-mutation review redirects focus to consent.
    reviewFocusRequestedRef.current = false;
    const recoveryPreview =
      rendererRecoveryRequiredRef.current &&
      localReviewRecoveryRef.current?.document === currentDocument;
    const stoppedRecovery = recoveryPreview && stopRequestedRef.current;
    const startNewRun =
      (stage === 'idle' || stage === 'finished' || stage === 'stopped') &&
      !recoveryPreview;
    if (startNewRun) {
      runIdRef.current = null;
      runGoalRef.current = null;
      runDocumentRef.current = null;
      runBindingsRef.current = null;
      interactiveCheckpointRef.current = null;
      persistedCheckpointJournalRef.current = [];
      checkpointEpochRef.current += 1;
      journalRef.current = [];
      cumulativeRawJournalRef.current = [];
      // ADR 0024 amendment: the run record is cleared, so its remainder is too.
      setRunUnservedClauses(null);
      // ADR 0034: preset resolutions are part of the run record too.
      planPresetResolutionsRef.current = [];
      readResultsRef.current = Object.freeze([]);
      clearModelFeedbackState();
      checkpointDiffResultsRef.current = Object.freeze([]);
      pendingCheckpointDiffRef.current = false;
      mutationCheckpointRef.current = null;
      resultEligibilityRef.current = null;
      rejectedProposalRef.current = null;
      rendererRecoveryRequiredRef.current = false;
      setRendererRecoveryRequired(false);
      mutationsRef.current = 0;
      // IMP15 lane F: run identity cleared — drop the accepted-mutation ledger.
      acceptedMutationLedgerRef.current =
        EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
      setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
      // ADR 0026: run identity cleared — drop the repair attempt ledger,
      // the pending offer, and the last shortfall. Refunds are run-scoped,
      // so they must never survive into a different run.
      resetRepairState();
      pauseRequestedRef.current = false;
      stopRequestedRef.current = false;
      invalidatePreviewAuthority();
      setTurns(0);
      setMutations(0);
      setVisuals(0);
      setTimeline([]);
      setResultConversation(null);
      setRememberKeptResult(false);
    }
    const recoveryWitness = localReviewRecoveryRef.current;
    if (
      recoveryPreview &&
      (!recoveryWitness ||
        recoveryWitness.document !== currentDocument ||
        recoveryWitness.revision !== currentDocument?.revision)
    )
      return;
    void prepareExactPreview({
      resetVisualBudget: startNewRun,
      purpose: recoveryPreview
        ? stoppedRecovery
          ? 'local-recovery'
          : 'post-commit-review'
        : 'provider-review',
    })
      .then((prepared) => {
        if (
          recoveryPreview &&
          prepared &&
          recoveryWitness &&
          prepared.document === recoveryWitness.document &&
          useEditorStore.getState().document === recoveryWitness.document &&
          prepared.input.documentRevision === recoveryWitness.revision
        ) {
          const revision = prepared.input.documentRevision;
          journalRef.current = appendJournal(
            journalRef.current,
            turns,
            'recovery-review-' + turns.toString(),
            'validation',
            'none',
            'ok',
            'visual-observation',
            revision,
            revision,
            'review-required',
            null,
          );
          localReviewRecoveryRef.current = null;
          rendererRecoveryRequiredRef.current = false;
          setRendererRecoveryRequired(false);
          if (stoppedRecovery) {
            previewPendingRef.current = false;
            setPreviewTransferState('local-only');
            setConsented(false);
            setStage('stopped');
          } else {
            // The exact post-commit preview is a new provider-review segment:
            // it is unchecked and cannot dispatch until the user consents.
            setConsented(false);
            setStage('paused');
          }
        }
      })
      .finally(() => {
        if (mountedRef.current) focus.now('prepareButton');
      });
  };

  const stageCurrentSnapshotForLocalRegionReview = (
    projectId: string,
    documentRefId: string,
    reviewedGoal: string,
  ) => {
    const advisory = resolveAgentSelectRectAdvisoryBindingV2(
      selectRectReviewProposalRef.current,
      {
        document: currentDocument,
        runId: runIdRef.current,
        runGoal: runGoalRef.current,
        visibleGoal: goal,
        actionId: selectRectReviewLiveRef.current?.actionId ?? null,
        actionDigest: selectRectReviewLiveRef.current?.actionDigest ?? null,
        observationDigest:
          selectRectReviewLiveRef.current?.observationDigest ?? null,
        previewDigest: preview?.input.sha256 ?? null,
        previewGeneration: preview?.generation ?? null,
      },
    );
    // This is display-only advice. A successful or failed handoff consumes it
    // so the next local review starts without stale provider coordinates.
    selectRectReviewProposalRef.current = null;
    selectRectReviewLiveRef.current = null;
    if (
      !(advisory && currentDocument
        ? stageAgentSelectRectLocalRegionReviewV2({
            proposal: advisory.proposal,
            bounds: {
              width: currentDocument.width,
              height: currentDocument.height,
            },
            documentRefId,
            projectId,
            reviewedGoal,
          })
        : stageAgentLocalRegionHandoffV1({
            documentRefId,
            projectId,
            reviewedGoal,
          }))
    ) {
      addTimeline('local-review-handoff-failed', 'failed');
      return;
    }
    useLibraryStore.getState().openProjectAutomation(projectId);
    addTimeline('local-region-review-opened', 'ok');
  };

  const addCurrentToProjectAndOpen = async (projectId: string | null) => {
    if (!currentDocument || !actions || handoffBusy) return;
    // Bind the local handoff to the exact goal visible at this click. An old
    // terminal run must never supply stale intent after the user edits it.
    const reviewedGoal = goal.trim();
    setHandoffBusy(true);
    try {
      const library = useLibraryStore.getState();
      const project = projectId
        ? (library.projects.find((candidate) => candidate.id === projectId) ??
          null)
        : await library.createProject(
            (currentDocument.name.trim() || 'Untitled') + ' Local Review',
          );
      if (!project) throw new Error('project-unavailable');
      const documentRef = await addCurrentDocument({
        actions,
        addDocumentToProject: useLibraryStore.getState().addDocumentToProject,
        document: currentDocument,
        projectId: project.id,
      });
      stageCurrentSnapshotForLocalRegionReview(
        project.id,
        documentRef.id,
        reviewedGoal,
      );
    } catch {
      addTimeline('local-review-project-add-failed', 'failed');
    } finally {
      setHandoffBusy(false);
    }
  };

  /**
   * ADR 0028 — the settled-run → Jobs bridge handoff. The card has already
   * saved the minted recipe draft into the device-local custom recipe
   * library; this adds the reviewed current document to the chosen (or a
   * fresh) project and opens the existing Automate Project workspace, where
   * every project-batch consent — project review, target selection, test
   * photo, explicit queue gesture — still happens. Nothing is queued here,
   * and no local-region handoff is staged.
   */
  const openAutomateProjectForMintedRecipe = async (
    projectId: string | null,
  ): Promise<void> => {
    if (!currentDocument || !actions || handoffBusy)
      throw new Error('jobs-bridge-unavailable');
    setHandoffBusy(true);
    try {
      const library = useLibraryStore.getState();
      const project = projectId
        ? (library.projects.find((candidate) => candidate.id === projectId) ??
          null)
        : await library.createProject(
            (currentDocument.name.trim() || 'Untitled') + ' Batch',
          );
      if (!project) throw new Error('project-unavailable');
      await addCurrentDocument({
        actions,
        addDocumentToProject: useLibraryStore.getState().addDocumentToProject,
        document: currentDocument,
        projectId: project.id,
      });
      useLibraryStore.getState().openProjectAutomation(project.id);
    } finally {
      setHandoffBusy(false);
    }
  };

  const terminalStage =
    stage === 'idle' || stage === 'finished' || stage === 'stopped';
  const receiptStage = terminalStage
    ? stage
    : stage === 'paused'
      ? 'paused'
      : 'active';
  const companionReady = companionState === 'ready';
  const activeRunSource: AgentRunSourceV1 =
    runIdRef.current !== null || controllerRef.current
      ? runSourceRef.current
      : effectiveRunSource;
  /**
   * ADR 0046 — the company this run's bytes actually reach, for every sentence
   * that has to name one. Derived from the active source rather than written
   * inline, because with two possible recipients an inline name is a consent
   * surface that can be wrong.
   */
  const providerRecipientLabel =
    agentRunProviderRecipientLabelV1(activeRunSource);
  /** The same recipient in compact form, for buttons and status chrome. */
  const providerShortLabel = agentRunProviderShortLabelV1(activeRunSource);
  /**
   * ADR 0046 — the run is armed for this source but the operator has not yet
   * approved spending the key on it. `run()` refuses in this state, so the
   * primary action must be visibly disabled with a stated reason: an enabled
   * button whose click does nothing reads as broken, and a consent gate the
   * person cannot see is not a consent gate.
   */
  const browserProviderNeedsArming =
    isAgentBrowserProviderSourceV1(activeRunSource) &&
    runIdRef.current === null &&
    !controllerRef.current &&
    !browserProviderArmed;
  const activeProviderVariant: 'companion' | 'hosted' | null =
    activeRunSource === 'local-planner'
      ? null
      : runIdRef.current !== null || controllerRef.current
        ? runProviderTransportKindRef.current
        : providerTransportKind ??
          (localAiCompanionEnabled ? 'companion' : null);
  /**
   * ADR 0046 — a BYO-key source has no companion and no hosted gate, so it must
   * not be measured against one. Its readiness is a key stored in this artifact
   * for a fresh run, and the binding this run already locked for a live one.
   *
   * This deliberately mirrors `sourceForRunReady` inside `run()` minus the
   * arming gesture: arming authorizes *spending* the key and is checked at
   * dispatch, while preparing an exact preview sends nothing and must not be
   * gated on consent the operator has not been asked for yet.
   */
  const browserProviderSourceReady =
    isAgentBrowserProviderSourceV1(activeRunSource) &&
    (runIdRef.current !== null || controllerRef.current
      ? runBrowserTransportRef.current !== null
      : storedBrowserProviders.includes(activeRunSource));
  // IMP15 lane E — the local planner needs no companion. Provider readiness
  // is bound to the exact route selected for a fresh run or locked by the
  // current one; another newly available transport cannot revive stale
  // consent or make a historical route appear runnable.
  const runSourceReady =
    activeRunSource === 'local-planner' ||
    browserProviderSourceReady ||
    (companionReady &&
      activeProviderVariant !== null &&
      providerTransportKind === activeProviderVariant);
  const goalLocked =
    runIdRef.current !== null &&
    stage !== 'idle' &&
    stage !== 'finished' &&
    stage !== 'stopped';
  // Drafting and discovery describe the source a draft would use now. While a
  // run is live that is its exact locked source; after a terminal failure it
  // is the newly resolved next-run source, not the historical route retained
  // in Settings and the receipt.
  const draftRunSource = goalLocked ? activeRunSource : effectiveRunSource;
  const activeCapabilityLayer =
    currentDocument?.layers.find(
      (layer) => layer.id === currentDocument.activeLayerId,
    ) ?? null;
  /**
   * ADR 0014 display projections. Both are content-free: counts and closed
   * enum values only, and neither is ever sent anywhere.
   */
  const operationPolicySummary = agentOperationPolicySummaryV1(
    operationPolicy.status === 'ready'
      ? operationPolicy.policy
      : createDefaultAgentOperationPolicyV1(),
  );
  const operationPolicyStates: AgentOperationPolicyClassMapV1 | undefined =
    operationPolicy.status === 'ready' ? operationPolicy.policy.classes : undefined;
  const capabilityBrowserContext = {
    hasDocument: Boolean(currentDocument),
    hasEditableLayer:
      activeCapabilityLayer !== null && !activeCapabilityLayer.locked,
    hasEditableRasterLayer:
      activeCapabilityLayer?.type === 'raster' && !activeCapabilityLayer.locked,
    hasTextCreationAnchor:
      activeCapabilityLayer?.type === 'raster' && !activeCapabilityLayer.locked,
    hasSingleRasterWholeImage:
      currentDocument?.layers.length === 1 &&
      activeCapabilityLayer?.type === 'raster' &&
      !activeCapabilityLayer.locked,
    hasActiveSelection: Boolean(currentDocument?.selection?.bounds),
    canCaptureExactRasterSnapshots:
      actions?.renderPrecision === 'float16' ||
      actions?.renderPrecision === 'uint8',
    canDraftGoal: !goalLocked,
    isAgentRunReady:
      companionReady &&
      executionAvailable &&
      !procedureRecoveryBlocksAcquisition &&
      Boolean(currentDocument) &&
      Boolean(actions),
  };
  const spatialGoal = agentGoalRequiresLocalRegionReview(goal);
  const selectedHandoffProject =
    libraryProjects.find((project) => project.id === handoffProjectId) ?? null;
  const selectedProjectUsesCloudBackup = Boolean(
    selectedHandoffProject?.sync?.enabled,
  );
  const localReviewReason = !currentDocument
    ? 'Open or create a document before starting Local Region Review.'
    : !actions
      ? 'Local canvas actions are not ready yet. Wait for the editor, then try Local Region Review again.'
      : libraryProjects.length === 0 && !libraryHydrated
        ? 'Your local projects are still loading. Wait before creating Local Region Review.'
        : libraryProjects.length > 0 && !handoffProjectId
          ? 'Choose a local project before capturing the current snapshot.'
          : null;
  // Never render a preview from a replaced document object, even during the
  // render/effect gap where the revocation effect is about to clear its state.
  // The same fence binds the source and exact provider route named by consent.
  const renderedPreviewSourceBinding = currentPreviewSourceBinding();
  const renderedPreview =
    preview?.document === currentDocument &&
    preview.runSource === renderedPreviewSourceBinding.runSource &&
    preview.providerTransportKind ===
      renderedPreviewSourceBinding.providerTransportKind
      ? preview
      : null;
  const renderedResultConversation =
    runDocumentRef.current === currentDocument ? resultConversation : null;
  const renderedSelectRectAdvisory = resolveAgentSelectRectAdvisoryBindingV2(
    selectRectReviewProposalRef.current,
    {
      document: currentDocument,
      runId: runIdRef.current,
      runGoal: runGoalRef.current,
      visibleGoal: goal,
      actionId: selectRectReviewLiveRef.current?.actionId ?? null,
      actionDigest: selectRectReviewLiveRef.current?.actionDigest ?? null,
      observationDigest:
        selectRectReviewLiveRef.current?.observationDigest ?? null,
      previewDigest: renderedPreview?.input.sha256 ?? null,
      previewGeneration: renderedPreview?.generation ?? null,
    },
  );
  // The journal and read-result refs are reassigned immutably, and every
  // reassignment is accompanied by a state update, so the identities read
  // here are valid memo inputs: the receipt is rebuilt only when its inputs
  // change instead of on every render (streaming re-renders ~64×/turn).
  const rawJournalPrefix = cumulativeRawJournalRef.current;
  const rawJournalSegment = journalRef.current;
  const readResults = readResultsRef.current;
  const fullRawJournal = useMemo(
    () => combinedRawJournal(rawJournalPrefix, rawJournalSegment),
    [rawJournalPrefix, rawJournalSegment],
  );
  const runReceipt = useMemo(
    () =>
      buildAgentRunReceiptV1({
        // IMP15 lane E — the receipt names the planner that actually ran:
        // the stable local id for local runs, never a Gemini model id.
        model: agentRunReceiptModelFor(runSourceLive),
        profile: AGENT_RUN_PROFILE,
        budget: activeRunBudgetRef.current,
        counts: { turns, mutations, visualObservations: visuals },
        terminal: { stage: receiptStage, status: statusCode },
        journal: fullRawJournal,
        readResults,
        // ADR 0024 amendment: a partitioned run's receipt carries the clauses
        // its plan did NOT serve, so "partially done" never reads as "done".
        ...(runUnservedClauses && runUnservedClauses.length > 0
          ? { unservedClauses: runUnservedClauses }
          : {}),
      }),
    [
      fullRawJournal,
      mutations,
      readResults,
      receiptStage,
      runSourceLive,
      runUnservedClauses,
      statusCode,
      turns,
      visuals,
    ],
  );
  const hasRunReceipt = Boolean(
    runReceipt &&
    (runReceipt.journal.length > 0 || runReceipt.inspections.length > 0),
  );
  // Live telemetry view for the budget meter and the journal latency line.
  // observeJournal has replacement semantics, so refreshing it inside this
  // memo is idempotent; the recorder lives in a ref and never re-renders by
  // itself, and the projection recomputes only when its inputs change. (The
  // recorder is created at run start; `stage` covers that transition.)
  const telemetryLive: AgentRunTelemetryLiveViewV1 | null = useMemo(() => {
    const telemetryRecorder = telemetryRef.current;
    if (!telemetryRecorder) return null;
    telemetryRecorder.observeJournal(fullRawJournal);
    return telemetryRecorder.liveView();
  }, [fullRawJournal, stage, statusCode, turns]);
  /** Fresh elapsed read for the meter's self-ticking child. */
  const readTelemetryElapsedMs = useCallback(
    () => telemetryRef.current?.liveView().elapsedMs ?? 0,
    [],
  );
  const budgetMeterVisible =
    telemetryLive !== null && runIdRef.current !== null && !terminalStage;
  const hasGoal = goal.trim().length > 0;
  const planPreviewConsentLive =
    previewConsentScope === 'plan' && planPreviewConsentIsLive();
  /**
   * ADR 0010 milestone gate: every deferred mutation still needs its exact
   * Keep/Undo review before this run can finish into a new one.
   */
  const milestoneReviewBlocking = deferredResults.length > 0 && terminalStage;
  const canPrepare =
    !spatialGoal &&
    !milestoneReviewBlocking &&
    // Recovery captures inspect an already-applied local edit and never
    // dispatch. Losing or switching the run's locked provider route must not
    // strand that evidence behind a network readiness check.
    (rendererRecoveryRequired || runSourceReady) &&
    executionAvailable &&
    !procedureRecoveryBlocksAcquisition &&
    hasGoal &&
    Boolean(currentDocument) &&
    Boolean(actions) &&
    executionOwner !== 'procedure' &&
    !controllerRef.current &&
    !previewPreparationRef.current &&
    (terminalStage ||
      visuals < activeRunBudgetRef.current.maxVisualObservations);
  const canRun =
    !rendererRecoveryRequired &&
    runSourceReady &&
    !browserProviderNeedsArming &&
    executionAvailable &&
    !procedureRecoveryBlocksAcquisition &&
    previewAuthorityMatches(renderedPreview, previewPendingRef.current) &&
    goal.trim().length > 0 &&
    stage !== 'idle' &&
    stage !== 'finished' &&
    stage !== 'stopped' &&
    stage !== 'requesting' &&
    stage !== 'executing' &&
    statusCode !== 'local-region-review-required' &&
    executionOwner === null &&
    !controllerRef.current;
  /**
   * ADR 0023 §Consequences: a live plan preview-consent grant makes an
   * approved plan run click-free. The deferral path pauses after each edit
   * having already prepared AND auto-consented the fresh preview; the only
   * thing missing is the operator's "Review & Continue" click, so fire the
   * exact same handler under the exact same `canRun` gate. Every guard the
   * click would meet still applies; a pending proposal review never
   * auto-continues (its stage blocks `canRun` via the paused proposal card).
   */
  useEffect(() => {
    if (!consented || pendingProposalReview || pendingPlanReview) return;
    if (stage !== 'paused' || !canRun) return;
    // Continue only when the live preview's consent came from the plan grant
    // (auto-consented generation); a manually consented pause never
    // auto-continues, and revocation clears the marker.
    if (planConsentGenerationRef.current === null) return;
    void run();
  }, [consented, pendingProposalReview, pendingPlanReview, stage, canRun, run]);
  const availableContinuationSeed = useMemo(() => {
    const outcomeCode = agentRunContinuationOutcomeFromStatusV1(statusCode);
    if (stage !== 'finished' || !outcomeCode) return null;
    return buildAgentRunContinuationSeedV1({
      goal,
      journal: fullRawJournal,
      outcomeCode,
    });
  }, [fullRawJournal, goal, stage, statusCode]);
  const updateGoal = (nextGoal: string) => {
    setAgentWorkspaceComposerOccupied(nextGoal.trim().length > 0);
    revokePlanPreviewConsent();
    invalidatePreviewAuthority();
    readResultsRef.current = Object.freeze([]);
    clearModelFeedbackState();
    checkpointDiffResultsRef.current = Object.freeze([]);
    pendingCheckpointDiffRef.current = false;
    mutationCheckpointRef.current = null;
    if (!goalLocked) {
      runIdRef.current = null;
      runGoalRef.current = null;
      runDocumentRef.current = null;
      runBindingsRef.current = null;
      interactiveCheckpointRef.current = null;
      persistedCheckpointJournalRef.current = [];
      checkpointEpochRef.current += 1;
      journalRef.current = [];
      cumulativeRawJournalRef.current = [];
      // ADR 0024 amendment: the run record is cleared, so its remainder is too.
      setRunUnservedClauses(null);
      // ADR 0034: preset resolutions are part of the run record too.
      planPresetResolutionsRef.current = [];
      rejectedProposalRef.current = null;
      resultEligibilityRef.current = null;
      rendererRecoveryRequiredRef.current = false;
      setRendererRecoveryRequired(false);
      mutationsRef.current = 0;
      // IMP15 lane F: run identity cleared — drop the accepted-mutation ledger.
      acceptedMutationLedgerRef.current =
        EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
      setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
      // ADR 0026: run identity cleared — drop the repair attempt ledger,
      // the pending offer, and the last shortfall. Refunds are run-scoped,
      // so they must never survive into a different run.
      resetRepairState();
      pauseRequestedRef.current = false;
      stopRequestedRef.current = false;
      setTurns(0);
      setMutations(0);
      setVisuals(0);
      setTimeline([]);
      setResultConversation(null);
      setRememberKeptResult(false);
      setStage('idle');
    }
    selectRectReviewProposalRef.current = null;
    selectRectReviewLiveRef.current = null;
    setGoal(nextGoal);
  };

  // IMP39 front door: the command palette publishes a drafted goal into a one-shot mailbox and
  // opens this workspace; this is the consumer. Draft ONLY — the same updateGoal(...) path a
  // Run History "Use as New Goal" click takes, so every teardown (consent revocation, preview
  // invalidation) applies identically, and nothing runs, prepares, or consents. A live run's
  // locked goal is never replaced: the draft stays pending rather than being dropped, so ending
  // the run and reopening the workspace still honours what the person asked for.
  const pendingGoalDraftSeq = useAgentWorkspaceGoalDraftStore(
    (state) => state.pending?.seq ?? 0,
  );
  useEffect(() => {
    if (pendingGoalDraftSeq === 0 || goalLocked) return;
    const drafted = consumeAgentWorkspaceGoalDraft();
    if (drafted === null) return;
    updateGoal(drafted);
    focus.afterFrame({ preventScroll: true, target: 'goalInput' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- updateGoal is a stable-by-content
    // plain function of refs/setters; focus is the stable registry. Seq + lock are the triggers.
  }, [pendingGoalDraftSeq, goalLocked]);
  const startContinuation = () => {
    if (!availableContinuationSeed) return;
    // This must remain the workspace's ordinary goal-edit path: it revokes
    // the prior preview and consent before clearing the prior run identity.
    setContinuationSeed(availableContinuationSeed);
    updateGoal(availableContinuationSeed.goal);
  };
  const prepareReason = milestoneReviewBlocking
    ? 'Keep or undo each deferred edit in the milestone review before starting a new run.'
    : !rendererRecoveryRequired && !runSourceReady
      ? 'Connect Gemini before preparing a preview, or switch the run source to the local planner.'
      : browserProviderNeedsArming && renderedPreview
        ? `Approve sending this run to ${providerRecipientLabel} with your stored key — tick the box under Provider keys.`
      : !executionAvailable
        ? 'Local automation is not ready yet.'
        : !hasGoal
          ? 'Describe the outcome you want to continue.'
          : !currentDocument || !actions
            ? 'Open or create a document before preparing an Agent Run preview.'
            : null;
  const latestTimeline = timeline[timeline.length - 1] ?? null;
  const busy =
    stage === 'requesting' ||
    stage === 'executing' ||
    stage === 'preparing-preview';
  const showLocalRegionReview =
    spatialGoal || statusCode === 'local-region-review-required';
  const pausePending =
    Boolean(controllerRef.current) && pauseRequestedRef.current;
  // IMP30 regionization puts plan and proposal cards BELOW this button, in
  // the Decision region — so while either review is pending the primary
  // button is a wayfinder, never a second approval gesture.
  const primaryActionLabel = pendingPlanReview
    ? 'Go to Plan Review ↓'
    : pendingProposalReview
      ? 'Go to Proposal Review ↓'
    : rendererRecoveryRequired && !renderedPreview
      ? 'Prepare Recovery Preview'
      : rendererRecoveryRequired
        ? 'Recovery Preview Ready'
        : stage === 'preparing-preview'
          ? 'Preview Is Preparing…'
          : stage === 'requesting'
            ? activeRunSource === 'local-planner'
              ? 'Planning Locally…'
              : `Waiting for ${providerShortLabel}…`
            : stage === 'executing'
              ? 'Applying Local Action…'
              : stage === 'paused'
                ? 'Review & Continue'
                : runIdRef.current && stage !== 'finished'
                  ? 'Review & Continue'
                  : activeRunSource === 'local-planner'
                    ? 'Ask Local Planner For A Proposal'
                    : `Ask ${providerShortLabel} For A Proposal`;
  // Stable so the trust dial's callback effects never churn on unrelated
  // workspace re-renders (its allowlist grants would otherwise re-register).
  const selectWorkspaceTab = useCallback(
    (next: AgentWorkspaceMode) => {
      if (
        (next === 'gemini' && executionOwnerRef.current === 'procedure') ||
        (next === 'procedure' && executionOwnerRef.current === 'gemini')
      )
        return;
      selectRectReviewProposalRef.current = null;
      selectRectReviewLiveRef.current = null;
      const profileForWorkspace: AgentAuthorityProfileId =
        next === 'gemini' ? 'interactive-s' : 'procedure-m';
      if (authorityProfile !== profileForWorkspace) {
        if (executionOwnerRef.current !== null || controllerRef.current) return;
        providerExecutionGenerationRef.current += 1;
        procedureExecutionGenerationRef.current += 1;
        invalidatePreviewAuthority();
        consentProfileRef.current = null;
        addTimeline('profile-changed-recapture-required', 'ok');
        setAuthorityProfile(profileForWorkspace);
      }
      setWorkspaceMode(next);
      focus.afterFrame(next === 'gemini' ? 'geminiTab' : 'procedureTab');
    },
    [addTimeline, authorityProfile, focus, invalidatePreviewAuthority],
  );
  const openProcedureSetup = useCallback(
    () => selectWorkspaceTab('procedure'),
    [selectWorkspaceTab],
  );
  const handleAllowlistChange = useCallback(
    (state: AgentOperationAllowlistStateV1) => {
      // ADR 0010: mirror the session allowlist so proposal review timing can
      // consult it; never persisted, never authority.
      allowlistStateRef.current = state;
    },
    [],
  );
  /**
   * ADR 0014: the operation policy changes only through an explicit human
   * gesture in the policy editor. Persisting is best-effort — a failed write
   * returns a code to the editor and never throws into a render.
   *
   * An `unreadable` resolution is a fail-closed state, so it survives a write
   * that did not land: the write is attempted FIRST and the degraded resolution
   * is only cleared once the stored document was actually replaced. Flipping to
   * `ready` on a failed write would hand back ADR 0010 milestone deferral for
   * every class, and retire the forced-review notice, on the strength of an
   * operator gesture that repaired nothing.
   */
  const handleOperationPolicyChange = useCallback(
    (policy: AgentOperationPolicyV1) => {
      const write = saveAgentOperationPolicyV1(policy);
      if (!write.ok && operationPolicyRef.current.status === 'unreadable')
        return write;
      const resolution: AgentOperationPolicyResolutionV1 = Object.freeze({
        origin: 'stored' as const,
        policy,
        status: 'ready' as const,
      });
      operationPolicyRef.current = resolution;
      setOperationPolicy(resolution);
      return write;
    },
    [],
  );
  /**
   * ADR 0014 Reset to Catalog Defaults: the one path that overwrites an
   * unreadable stored document, and it removes the key rather than writing an
   * all-`allow` one, so "no policy" stays literally absent. A removal that
   * failed left the unreadable document on disk, so it leaves the degraded
   * resolution standing for the same reason as above.
   */
  const handleOperationPolicyReset = useCallback(() => {
    const write = clearAgentOperationPolicyV1();
    if (!write.ok && operationPolicyRef.current.status === 'unreadable')
      return write;
    const resolution = defaultAgentOperationPolicyResolutionV1();
    operationPolicyRef.current = resolution;
    setOperationPolicy(resolution);
    return write;
  }, []);
  const handleTrustPolicyChange = useCallback(
    (change: AgentTrustPolicyChangeV1) => {
      trustDialModeRef.current = change.availability.available
        ? change.requested
        : 'review-every-change';
      resolvePendingProposalReview('stop');
      invalidatePreviewAuthority();
      // Returning to review-every-change only tightens review timing; keep an
      // already-surfaced result review card (its Keep/Undo re-verify exact
      // objects live) instead of hiding required human attention behind the
      // dial's auto-fallback.
      const tightensToEveryChange =
        change.previous === 'review-at-milestones' &&
        change.requested === 'review-every-change';
      if (!tightensToEveryChange) {
        setResultConversation(null);
        setResultVerdict(null);
        setResultDiff(null);
        setStatusCode('trust-policy-changed-recapture-required');
      }
    },
    [invalidatePreviewAuthority, resolvePendingProposalReview],
  );
  const openProjectLJobs = () => {
    const token = nowRunId();
    projectLJobsOpenerTokenRef.current = token;
    window.dispatchEvent(
      new CustomEvent('gimpshop:open-automation-jobs', {
        detail: { opener: 'project-l', token },
      }),
    );
  };
  const selectAuthorityProfile = (next: AgentAuthorityProfileId) => {
    if (next === authorityProfile) {
      if (next === 'project-l') openProjectLJobs();
      return;
    }
    if (executionOwnerRef.current !== null || controllerRef.current) return;
    // Fence late work before any profile/consent state becomes observable.
    const fenceProfileTransition = () => {
      controllerRef.current?.abort();
      providerExecutionGenerationRef.current += 1;
      procedureExecutionGenerationRef.current += 1;
    };
    fenceProfileTransition();
    // A consent check binds both the exact preview generation and surface.
    invalidatePreviewAuthority();
    consentProfileRef.current = null;
    addTimeline('profile-changed-recapture-required', 'ok');
    setAuthorityProfile(next);
    if (next === 'procedure-m') {
      selectWorkspaceTab('procedure');
      return;
    }
    if (next === 'project-l') {
      openProjectLJobs();
      return;
    }
    selectWorkspaceTab('gemini');
  };
  const onWorkspaceTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next =
      event.key === 'Home'
        ? 'gemini'
        : event.key === 'End'
          ? 'procedure'
          : event.key === 'ArrowLeft'
            ? workspaceMode === 'gemini'
              ? 'procedure'
              : 'gemini'
            : event.key === 'ArrowRight'
              ? workspaceMode === 'procedure'
                ? 'gemini'
                : 'procedure'
              : null;
    if (!next) return;
    event.preventDefault();
    selectWorkspaceTab(next);
  };
  const copyRunReceipt = async () => {
    if (!runReceipt || receiptCopyBusy) return;
    setReceiptCopyBusy(true);
    setReceiptFeedback(null);
    try {
      // Serialized on demand: only these handlers need the JSON text.
      await copyTextToClipboard(agentRunReceiptJsonV1(runReceipt));
      setReceiptFeedback(RECEIPT_FEEDBACK_COPY['receipt-copied']);
    } catch (error) {
      setReceiptFeedback(
        clipboardErrorMessage(
          error,
          RECEIPT_FEEDBACK_COPY['receipt-copy-failed'],
        ),
      );
    } finally {
      setReceiptCopyBusy(false);
    }
  };
  const downloadRunReceipt = () => {
    if (!runReceipt) return;
    try {
      downloadBlob(
        new Blob([agentRunReceiptJsonV1(runReceipt)], {
          type: 'application/json',
        }),
        AGENT_RUN_RECEIPT_FILENAME,
      );
      setReceiptFeedback(RECEIPT_FEEDBACK_COPY['receipt-download-requested']);
    } catch {
      setReceiptFeedback(RECEIPT_FEEDBACK_COPY['receipt-download-failed']);
    }
  };
  const revertDetachedProcedure = useCallback(async () => {
    if (procedureRecoveryBusy) return;
    setProcedureRecoveryBusy(true);
    try {
      await reviewedProcedureV3RunCoordinator.revertRecovery();
    } finally {
      if (mountedRef.current) setProcedureRecoveryBusy(false);
    }
  }, [procedureRecoveryBusy]);

  const keepReviewedResult = useCallback(async () => {
    const eligibility = resultEligibilityRef.current;
    const map = eligibility ? OUTCOME_TOOL_MAP[eligibility.tool] : null;
    const live = useEditorStore.getState();
    const latest = live.history.undoStack[live.history.undoStack.length - 1];
    if (
      !eligibility ||
      eligibility.used ||
      !map ||
      !eligibility.visualEvidence ||
      live.document !== eligibility.document ||
      live.document.revision !== eligibility.revision ||
      agentRunDocumentGeneration(live.document) !== eligibility.generation ||
      latest !== eligibility.command ||
      controllerRef.current ||
      executionOwnerRef.current !== null
    ) {
      setCheckpointStatus(CHECKPOINT_STATUS_COPY['keep-result-ineligible']);
      setResultConversation(null);
      return;
    }
    eligibility.used = true;
    if (!rememberKeptResult) {
      if (mountedRef.current)
        setCheckpointStatus(CHECKPOINT_STATUS_COPY['result-kept-memory-off']);
      if (!mountedRef.current) return;
      setResultConversation(null);
      setStage('finished');
      addTimeline('result-kept', 'ok');
      return;
    }
    try {
      const outcome =
        await outcomeMemoryDatabaseRef.current!.recordInteractiveRunOutcome({
          capabilityId: map.capabilityId,
          action: map.action,
          taskProfile: {
            taskPack: 'general-layer-polish',
            assetClass: 'unknown',
            effects: [map.effect],
            complexity: 'simple',
          },
          // Only fixed, closed classifications enter memory. Provider args and
          // free-form goal text never reach this call.
          parameters: [],
          result: {
            status: 'accepted',
            mutationBand: '1',
            assertionsPassed: 1,
            milestoneReviews: 1,
            recoveryCount: 0,
          },
          completion: 'complete',
          mutationSettlement: 'proven',
          humanReview: 'accepted',
        });
      if (!mountedRef.current) return;
      setCheckpointStatus(
        outcome.status === 'created'
          ? CHECKPOINT_STATUS_COPY['result-kept-example-saved']
          : CHECKPOINT_STATUS_COPY['result-kept-example-ineligible'],
      );
    } catch {
      if (mountedRef.current)
        setCheckpointStatus(
          CHECKPOINT_STATUS_COPY['result-kept-example-save-failed'],
        );
    }
    if (!mountedRef.current) return;
    setResultConversation(null);
    setStage('finished');
    addTimeline('result-kept', 'ok');
  }, [addTimeline, rememberKeptResult]);

  const undoReviewedResult = useCallback(() => {
    const eligibility = resultEligibilityRef.current;
    const live = useEditorStore.getState();
    const latest = live.history.undoStack[live.history.undoStack.length - 1];
    if (
      !eligibility ||
      eligibility.used ||
      live.document !== eligibility.document ||
      live.document.revision !== eligibility.revision ||
      agentRunDocumentGeneration(live.document) !== eligibility.generation ||
      latest !== eligibility.command ||
      controllerRef.current ||
      executionOwnerRef.current !== null
    ) {
      resultEligibilityRef.current = null;
      setCheckpointStatus(
        CHECKPOINT_STATUS_COPY['revert-unavailable-history-moved'],
      );
      return;
    }
    eligibility.used = true;
    live.undo();
    const after = useEditorStore.getState();
    const predecessor = after.document;
    if (
      !predecessor ||
      predecessor.revision !== eligibility.revision - 1 ||
      after.history.redoStack[after.history.redoStack.length - 1] !==
        eligibility.command
    ) {
      setCheckpointStatus(CHECKPOINT_STATUS_COPY['revert-unverified']);
    } else {
      // A checked human Undo is a hard run boundary. Keep the prior bounded
      // receipt visible until the next explicit preview, but synchronously
      // detach every provider/checkpoint authority so its successful-mutation
      // journal can never be resent against the reverted predecessor.
      detachRunAuthority({ runDocument: null, resetInteractionFlags: true });
      // IMP30 lane F found this as a byte-identical hand-copy of
      // STATUS_COPY["result-undone"]. `addTimeline("result-undone")` below
      // renders the table's version in the same moment, so the duplicate meant
      // one rewrite of that sentence would silently make the two disagree on
      // screen. One sentence, one source.
      setCheckpointStatus(statusMessage('result-undone'));
      setStage('stopped');
      addTimeline('result-undone', 'ok');
    }
    resultEligibilityRef.current = null;
    commitRepairOffer(null);
    setResultConversation(null);
  }, [addTimeline, commitRepairOffer, detachRunAuthority]);

  /**
   * ADR 0026 default posture, accepted. This is the click the offer card
   * promised: it performs the revert, proves it against the exact reviewed
   * history state (the same fences the human Undo path uses), and only then
   * refunds. A refund without that proof would rest on nothing.
   *
   * Unlike `undoReviewedResult` this does NOT close the run — that is the
   * whole point. It re-binds the run to the reverted document, drops every
   * checkpoint artifact describing the state that no longer exists, and clears
   * consent so the next attempt has to prepare and consent to its own preview.
   * A retry is not a standing authorization.
   */
  const acceptRepairOffer = useCallback(() => {
    const offer = repairOfferRef.current;
    const ledger = repairLedgerRef.current;
    const eligibility = resultEligibilityRef.current;
    const live = useEditorStore.getState();
    const latest = live.history.undoStack[live.history.undoStack.length - 1];
    if (
      !offer ||
      !ledger ||
      !eligibility ||
      eligibility.used ||
      live.document !== eligibility.document ||
      live.document.revision !== eligibility.revision ||
      agentRunDocumentGeneration(live.document) !== eligibility.generation ||
      latest !== eligibility.command ||
      controllerRef.current ||
      executionOwnerRef.current !== null
    ) {
      resultEligibilityRef.current = null;
      commitRepairOffer(null);
      setCheckpointStatus(
        CHECKPOINT_STATUS_COPY['revert-unavailable-history-moved'],
      );
      return;
    }
    eligibility.used = true;
    live.undo();
    const after = useEditorStore.getState();
    const predecessor = after.document;
    const proven =
      predecessor !== null &&
      predecessor.revision === eligibility.revision - 1 &&
      after.history.redoStack[after.history.redoStack.length - 1] ===
        eligibility.command;
    resultEligibilityRef.current = null;
    commitRepairOffer(null);
    setResultConversation(null);
    setResultVerdict(null);
    setResultDiff(null);
    if (!proven) {
      // The revert could not be proven, so nothing is refunded and no further
      // attempt is made. The document may not be where the run believes it is.
      detachRunAuthority({ runDocument: null, resetInteractionFlags: true });
      setCheckpointStatus(CHECKPOINT_STATUS_COPY['revert-unverified']);
      addTimeline('repair-revert-failed', 'failed', offer.turn);
      setStage('stopped');
      return;
    }
    // Journal before refunding: this entry is the evidence the refunded unit
    // rests on, and a refund never erases a record.
    journalRef.current = appendJournal(
      journalRef.current,
      offer.turn,
      'repair-revert-' + offer.turn.toString() + '-offer',
      'execution',
      'gimpshop.revert_last_agent_change',
      'ok',
      'mutation',
      eligibility.revision,
      eligibility.revision - 1,
      'repair-attempt-reverted',
      null,
    );
    ledger.noteRefund();
    refundOneMutation();
    ledger.noteDistance(offer.targetKey, offer.distanceBp);
    commitRepairShortfall(offer.shortfall);
    runDocumentRef.current = predecessor;
    mutationCheckpointRef.current = null;
    checkpointDiffResultsRef.current = Object.freeze([]);
    pendingCheckpointDiffRef.current = false;
    checkpointBaselineDocumentRef.current = null;
    // ADR 0031 (D6a): the operator-proven revert restored the baseline state;
    // keep `baselineReadResultsRef` for the retry, drop reads of the reverted
    // result and the retained before/diff parts of the undone transition.
    readResultsRef.current = Object.freeze([]);
    beforePreviewPartRef.current = null;
    diffHeatmapPartRef.current = null;
    pendingReviewCropRectRef.current = null;
    rejectedProposalRef.current = null;
    setRememberKeptResult(false);
    invalidatePreviewAuthority();
    setCheckpointStatus(CHECKPOINT_STATUS_COPY['repair-attempt-undone']);
    addTimeline('repair-attempt-reverted', 'ok', offer.turn);
    setStage('paused');
  }, [
    addTimeline,
    commitRepairOffer,
    commitRepairShortfall,
    detachRunAuthority,
    invalidatePreviewAuthority,
    refundOneMutation,
  ]);

  /** Declines the offer. Nothing is undone; the ordinary review card stays. */
  const declineRepairOffer = useCallback(() => {
    commitRepairOffer(null);
  }, [commitRepairOffer]);

  /**
   * ADR 0009 steering without teardown. The typed text is classified through
   * the closed operator-feedback policy with the protocol's literal consent
   * flag; a rejection surfaces only enum copy and resolves nothing. Consent is
   * acknowledged exactly when this reviewed segment's provider-transfer
   * consent was consumed and has not been broken since.
   */
  const submitOperatorFeedback = (text: string) => {
    const segmentConsentAcknowledged =
      previewTransferState === 'sent-or-may-have-been-sent' &&
      !stopRequestedRef.current;
    const classified = classifyAgentOperatorFeedbackTurnV1(
      segmentConsentAcknowledged
        ? { text, consentAcknowledged: true }
        : { text, consentAcknowledged: false },
      { budget: activeRunBudgetRef.current, turnsUsed: turns },
    );
    if (
      classified.disposition !== 'feedback-turn-allowed' ||
      !classified.feedback
    ) {
      setFeedbackNotice(OPERATOR_FEEDBACK_COPY[classified.code]);
      return;
    }
    pendingOperatorFeedbackRef.current = classified.feedback;
    resolvePendingProposalReview('feedback');
  };

  /**
   * Lazily creates the per-review preview coordinator. Every preview renders
   * inside a Canvas-owned disposable branch through the existing checked
   * executors and is proven restored before its outcome resolves; nothing a
   * preview does can commit, consume budget, or leave the device.
   */
  const acquireProposalPreviewCoordinator =
    (): ProposalPreviewCoordinator | null => {
      if (proposalPreviewCoordinatorRef.current)
        return proposalPreviewCoordinatorRef.current;
      if (!actions?.withRevertedDocumentState || !actions.snapshotComposite)
        return null;
      const coordinator = createProposalPreviewCoordinator({
        actions,
        readGeneration: () => {
          const document = useEditorStore.getState().document;
          return document ? agentRunDocumentGeneration(document) : -1;
        },
      });
      proposalPreviewCoordinatorRef.current = coordinator;
      return coordinator;
    };

  /**
   * Post-settle identity recheck, fail-closed: once the disposable branch has
   * restored, re-sync the identity watcher and treat any surviving foreign
   * document object as an operator document switch.
   */
  const settleTransientPreviewBranch = () => {
    const settled = useEditorStore.getState().document;
    documentIdentityRef.current = settled;
    if (runDocumentRef.current !== null && settled !== runDocumentRef.current)
      clearRunForDocumentChange();
  };

  /**
   * Shared guard, prologue, and settle for one disposable-branch preview
   * request against the pending review card. `onOutcome` runs only when the
   * exact card is still live; a late outcome is ignored.
   */
  const runInPreviewBranch = async <Outcome,>(
    call: (
      coordinator: ProposalPreviewCoordinator,
      request: ProposalPreviewableRequestV1,
      signal: AbortSignal,
    ) => Promise<Outcome>,
    onOutcome: (
      outcome: Outcome,
      pending: PendingProposalReview,
      generation: number,
    ) => void,
  ): Promise<void> => {
    const pending = pendingProposalReviewRef.current;
    const request = pending?.previewRequest;
    // React state is not a same-tick lock. The exact operation ref prevents a
    // double click or key repeat from enqueuing another disposable branch.
    if (!pending || !request || proposalPreviewOperationRef.current) return;
    const coordinator = acquireProposalPreviewCoordinator();
    if (!coordinator) {
      setProposalPreviewNotice(PROPOSAL_PREVIEW_COPY['branch-unavailable']);
      return;
    }
    const generation = ++proposalPreviewOperationGenerationRef.current;
    const operation = Object.freeze({
      controller: new AbortController(),
      generation,
    });
    proposalPreviewOperationRef.current = operation;
    setProposalPreviewBusy(true);
    setProposalPreviewNotice(null);
    try {
      const outcome = await call(
        coordinator,
        request,
        operation.controller.signal,
      );
      // Ignore a late outcome once this exact review card is gone or swapped.
      if (
        !mountedRef.current ||
        proposalPreviewOperationRef.current !== operation ||
        pendingProposalReviewRef.current !== pending
      )
        return;
      onOutcome(outcome, pending, generation);
    } finally {
      settleTransientPreviewBranch();
      // A teardown/new generation may have replaced this operation while its
      // cooperative branch was restoring. Only the still-current request may
      // clear the lock or the visible busy state.
      if (proposalPreviewOperationRef.current === operation) {
        proposalPreviewOperationRef.current = null;
        if (mountedRef.current) setProposalPreviewBusy(false);
      }
    }
  };

  /** Renders one uncommitted local preview of the pending previewable proposal. */
  const previewPendingProposal = () =>
    runInPreviewBranch(
      (coordinator, request, signal) =>
        coordinator.requestPreview(request, { signal }),
      (outcome) => {
        if (outcome.code === 'previewed') {
          setProposalPreviewImage(
            Object.freeze({
              dataUrl: previewImageDataUrl(outcome.preview),
              width: outcome.preview.width,
              height: outcome.preview.height,
            }),
          );
        } else {
          setProposalPreviewImage(null);
          setProposalPreviewNotice(PROPOSAL_PREVIEW_COPY[outcome.code]);
        }
      },
    );

  /** Derives bounded exact options and previews them as one atomic set. */
  const compareProposalOptions = () => {
    const previous = proposalOptionComparisonRef.current;
    if (previous)
      proposalPreviewCoordinatorRef.current?.discardStrengthVariants(
        previous.set,
      );
    proposalOptionComparisonRef.current = null;
    setProposalOptionComparison(null);
    setProposalPreviewImage(null);
    return runInPreviewBranch(
      (coordinator, request, signal) =>
        coordinator.requestStrengthVariantPreviews(request, { signal }),
      (outcome, pending, generation) => {
        if (outcome.code === 'strength-variants-previewed') {
          const comparison: ProposalOptionComparison = Object.freeze({
            generation,
            review: pending,
            set: outcome,
          });
          proposalOptionComparisonRef.current = comparison;
          setProposalOptionComparison(comparison);
          focus.afterFrame({
            preventScroll: true,
            scrollIntoView: { block: 'start' },
            target: 'proposalOptionInitial',
          });
        } else {
          proposalOptionComparisonRef.current = null;
          setProposalOptionComparison(null);
          setProposalPreviewNotice(PROPOSAL_PREVIEW_COPY[outcome.code]);
        }
      },
    );
  };

  const discardProposalOptions = () => {
    const comparison = proposalOptionComparisonRef.current;
    if (comparison)
      proposalPreviewCoordinatorRef.current?.discardStrengthVariants(
        comparison.set,
      );
    proposalOptionComparisonRef.current = null;
    setProposalOptionComparison(null);
    focus.afterFrame({ preventScroll: true, target: 'compareOptionsButton' });
  };

  /**
   * Swaps the pending review card to the human-chosen concrete local option.
   * Selection applies nothing and consumes no budget: the swapped
   * proposal (already re-validated by the same closed family parser, with its
   * own fresh fingerprint) simply becomes what Approve would execute through
   * the unchanged policy and executor checks. The model's expectation is
   * dropped because it predicted the original strength.
   */
  const selectStrengthVariant = (variant: ProposalStrengthVariantEntryV1) => {
    const pending = pendingProposalReviewRef.current;
    const comparison = proposalOptionComparisonRef.current;
    const coordinator = proposalPreviewCoordinatorRef.current;
    if (
      !pending ||
      pending.proposal.kind !== 'tool-call' ||
      !comparison ||
      comparison.review !== pending ||
      !coordinator
    )
      return;
    const selection = coordinator.selectStrengthVariant(
      comparison.set,
      variant,
    );
    proposalOptionComparisonRef.current = null;
    setProposalOptionComparison(null);
    if (selection.code !== 'selected') {
      setProposalPreviewNotice(
        PROPOSAL_PREVIEW_COPY['comparison-expired'],
      );
      focus.afterFrame({
        preventScroll: true,
        target: 'compareOptionsButton',
      });
      return;
    }
    const selectedVariant = selection.variant;
    if (
      pending.previewRequest &&
      proposalStrengthVariantMatchesSource(
        pending.previewRequest,
        selectedVariant,
      )
    ) {
      // The 100% option was re-parsed into a fresh object but carries the
      // exact proposal already under review. Preserve whichever exact object
      // currently backs the card: null means the provider proposal, while a
      // non-null override may be a variant staged by an earlier comparison.
      // Clearing that override here would leave the card showing the staged
      // value while Approve silently fell back to the provider's original.
      setProposalPreviewImage(null);
      setProposalPreviewNotice(
        PROPOSAL_PREVIEW_COPY['proposed-variant-kept'],
      );
      focus.afterFrame({
        preventScroll: true,
        target: 'proposalDetailsHeading',
      });
      return;
    }
    const swapped: AgentToolCallProposalV1 = Object.freeze({
      kind: 'tool-call',
      tool: pending.proposal.tool,
      args: selectedVariant.proposal as Record<string, unknown>,
    });
    const next: PendingProposalReview = Object.freeze({
      conversation: proposalConversation(
        pending.conversation.goal,
        swapped,
        pending.conversation.agentIntent ?? null,
      ),
      details: proposalReviewDetails(swapped, pending.document),
      expectation: null,
      proposal: swapped,
      planRelation:
        pending.planRelation === 'none' ? 'none' : 'departed',
      document: pending.document,
      previewRequest: proposalPreviewableRequest(swapped, pending.document),
      resolve: pending.resolve,
    });
    approvedProposalOverrideRef.current = swapped;
    pendingProposalReviewRef.current = next;
    setProposalOutcomeMemory(null);
    setPendingProposalReview(next);
    setProposalPreviewImage(null);
    setProposalPreviewNotice(
      PROPOSAL_PREVIEW_COPY[
        next.planRelation !== 'none'
          ? 'variant-selected-plan'
          : 'variant-selected'
      ],
    );
    focus.afterFrame({
      preventScroll: true,
      target: 'proposalDetailsHeading',
    });
  };

  const removeDeferredResult = (key: string) => {
    commitDeferredResults(
      deferredResultsRef.current.filter((candidate) => candidate.key !== key),
    );
  };

  const keepDeferredResult = (card: DeferredMilestoneResult) => {
    removeDeferredResult(card.key);
    addTimeline('result-kept', 'ok', card.turn);
  };

  const undoDeferredResult = (card: DeferredMilestoneResult) => {
    if (controllerRef.current || executionOwnerRef.current !== null) return;
    const live = useEditorStore.getState();
    const latest = live.history.undoStack[live.history.undoStack.length - 1];
    if (
      live.document !== card.document ||
      live.document.revision !== card.revisionAfter ||
      latest !== card.command
    ) {
      setCheckpointStatus(
        CHECKPOINT_STATUS_COPY['deferred-undo-unavailable-history-moved'],
      );
      return;
    }
    live.undo();
    const after = useEditorStore.getState();
    const undone =
      after.document !== null &&
      after.document.revision === card.revisionAfter - 1 &&
      after.history.redoStack[after.history.redoStack.length - 1] ===
        card.command;
    // A checked human Undo is a hard run boundary: synchronously detach every
    // provider/checkpoint authority so the reverted state can never be resent.
    detachRunAuthority({ runDocument: null, resetInteractionFlags: true });
    removeDeferredResult(card.key);
    setResultConversation(null);
    setResultVerdict(null);
    setResultDiff(null);
    setStage('stopped');
    if (undone) {
      setCheckpointStatus(CHECKPOINT_STATUS_COPY['deferred-result-undone']);
      addTimeline('result-undone', 'ok', card.turn);
    } else {
      setCheckpointStatus(CHECKPOINT_STATUS_COPY['revert-unverified']);
    }
  };

  const outputRuntime = useMemo<AgentOutputCoordinatorRuntime | null>(() => {
    if (!actions) return null;
    // Deliberately read both stores at authority time. Rendered tab closures
    // can be stale during a tab switch or an undo ABA transition.
    const liveTabs = () => useDocumentTabsStore.getState();
    const tabFor = (document: EditorDocument) =>
      liveTabs().tabs.find(
        (tab) => tab.session?.document?.id === document.id,
      ) ?? null;
    const toTarget = (document: EditorDocument) => {
      const tab = tabFor(document);
      return tab
        ? {
            label: tab.title,
            witness: {
              document,
              documentId: document.id,
              revision: document.revision,
              generation: agentRunDocumentGeneration(document),
            },
          }
        : null;
    };
    return {
      actions,
      currentTarget: () => {
        const editor = useEditorStore.getState().document;
        const tabs = liveTabs();
        const tab = tabs.tabs.find(
          (candidate) => candidate.id === tabs.activeTabId,
        );
        // The tab route is presentation state and can lag one React tick
        // behind a checked Canvas commit. The current editor object remains
        // the authority; require only the stable tab/document identity here.
        if (!editor || tab?.session?.document?.id !== editor.id) return null;
        return toTarget(editor);
      },
      openTabs: () =>
        liveTabs().tabs.flatMap((tab) =>
          tab.session?.document
            ? [toTarget(tab.session.document)].filter(
                (value): value is NonNullable<typeof value> => value !== null,
              )
            : [],
        ),
    };
  }, [actions]);

  const generateCandidates = useCallback(async () => {
    if (!actions || candidateSession || candidateGenerating) return;
    const generation = ++candidateGenerationRef.current;
    setCandidateGenerating(true);
    try {
      const session = await createActiveLayerOpacityCandidateSession(
        {
          actions,
          readGeneration: () => {
            const document = useEditorStore.getState().document;
            return document ? agentRunDocumentGeneration(document) : -1;
          },
        },
        { values: [0.7, 0.8, 0.9, 1] },
      );
      if (mountedRef.current && generation === candidateGenerationRef.current)
        setCandidateSession(session);
      else session.discard();
    } catch {
      if (mountedRef.current && generation === candidateGenerationRef.current)
        setCheckpointStatus(CHECKPOINT_STATUS_COPY['candidates-unavailable']);
    } finally {
      if (mountedRef.current && generation === candidateGenerationRef.current)
        setCandidateGenerating(false);
    }
  }, [actions, candidateGenerating, candidateSession]);

  const saveInteractiveCheckpoint = useCallback(async () => {
    // Never checkpoint a live transport/executor or a pending proposal: those
    // objects can contain authority-bearing, provider-derived detail.
    const bindings = runBindingsRef.current;
    const checkpointEpoch = checkpointEpochRef.current;
    // A displayed proposal is safe to checkpoint only as the existing
    // redacted journal projection; the provider proposal itself remains in
    // React memory and is never serialized.
    if (
      (!preview &&
        !journalRef.current.some(
          (entry) => entry.sideEffect === 'mutation' && entry.outcome !== 'ok',
        )) ||
      !bindings ||
      checkpointWritingRef.current ||
      (controllerRef.current && !pendingProposalReviewRef.current) ||
      executionOwnerRef.current !== null ||
      stage === 'executing' ||
      stage === 'requesting'
    )
      return;
    checkpointWritingRef.current = true;
    setCheckpointStatus(CHECKPOINT_STATUS_COPY['checkpoint-saving']);
    try {
      const persistedJournal = persistedCheckpointJournalRef.current;
      const capturedJournal = journalRef.current;
      const receipts = await Promise.all(
        capturedJournal.map((entry, localSequence) =>
          buildInteractiveRunJournalProjectionV1({
            sequence: persistedJournal.length + localSequence,
            turn: Math.max(1, entry.turn),
            kind:
              entry.kind === 'execution'
                ? 'execution'
                : entry.kind === 'validation'
                  ? 'validation'
                  : 'checkpoint',
            operationCode: entry.tool === 'none' ? 'none' : entry.tool,
            outcome:
              entry.sideEffect === 'mutation' && entry.outcome !== 'ok'
                ? 'uncertain'
                : entry.outcome === 'ok'
                  ? 'ok'
                  : entry.outcome === 'skipped'
                    ? 'skipped'
                    : entry.outcome === 'failed'
                      ? 'failed'
                      : 'rejected',
            sideEffect: entry.sideEffect,
            revisionBefore: entry.revisionBefore,
            revisionAfter: entry.revisionAfter,
            summaryCode: entry.summaryCode,
            errorCode: entry.errorCode,
            settlement:
              entry.sideEffect === 'mutation'
                ? entry.outcome === 'ok'
                  ? 'proven-settled'
                  : 'outcome-uncertain'
                : 'not-applicable',
          }),
        ),
      );
      if (receipts.some((entry) => !entry)) throw new Error('unsafe-journal');
      const journal = Object.freeze([
        ...persistedJournal,
        ...receipts.filter(
          (entry): entry is NonNullable<typeof entry> => entry !== null,
        ),
      ]);
      const checkpoint = await buildInteractiveRunCheckpointV1({
        digests: {
          plan: bindings.goal,
          source: bindings.source,
          catalog: bindings.catalog,
          engine: bindings.engine,
        },
        cursor: { nextTurn: turns + 1, nextPlanStep: 0 },
        counters: {
          turns,
          mutationAuthorityConsumed: mutations,
          visualObservations: visuals,
          externalEffectsInitiated: 0,
        },
        reloadPhase: capturedJournal.some(
          (entry) => entry.sideEffect === 'mutation' && entry.outcome !== 'ok',
        )
          ? 'recovery-required'
          : 'needs-exact-preview-review',
        journal,
      });
      if (!checkpoint) throw new Error('unsafe-checkpoint');
      const prior = interactiveCheckpointRef.current;
      const saved = prior
        ? await automationJobsDatabase.updateInteractiveRunCheckpoint(
            prior.jobId,
            prior.digest,
            checkpoint,
          )
        : await automationJobsDatabase.createInteractiveRunJob(checkpoint);
      if (
        checkpointEpoch !== checkpointEpochRef.current ||
        runBindingsRef.current !== bindings ||
        !mountedRef.current
      )
        return;
      if (
        (saved.status === 'created' ||
          saved.status === 'deduped' ||
          saved.status === 'updated') &&
        'run' in saved
      ) {
        interactiveCheckpointRef.current = {
          jobId: saved.run.job.id,
          digest: saved.run.checkpoint.checkpointDigest,
        };
        persistedCheckpointJournalRef.current = saved.run.checkpoint.journal;
        // A new segment may have appended while IndexedDB was writing. Remove
        // only the exact captured prefix, never a later local receipt.
        if (
          journalRef.current.length >= capturedJournal.length &&
          capturedJournal.every(
            (entry, index) => journalRef.current[index] === entry,
          )
        ) {
          cumulativeRawJournalRef.current = combinedRawJournal(
            cumulativeRawJournalRef.current,
            capturedJournal,
          );
          journalRef.current = journalRef.current.slice(capturedJournal.length);
        }
        setCheckpointStatus(CHECKPOINT_STATUS_COPY['checkpoint-saved']);
      } else
        setCheckpointStatus(CHECKPOINT_STATUS_COPY['checkpoint-save-refused']);
    } catch {
      if (checkpointEpoch === checkpointEpochRef.current && mountedRef.current)
        setCheckpointStatus(CHECKPOINT_STATUS_COPY['checkpoint-save-failed']);
    } finally {
      checkpointWritingRef.current = false;
    }
  }, [mutations, preview, stage, turns, visuals]);

  // Safe boundaries only: an accepted proposal before execution is excluded,
  // as are active mutation/external-effect windows. This is intentionally
  // metadata-only; it never hydrates a proposal or authority back into state.
  useEffect(() => {
    const safeBoundary =
      Boolean(runBindingsRef.current) &&
      (Boolean(preview) ||
        journalRef.current.some(
          (entry) => entry.sideEffect === 'mutation' && entry.outcome !== 'ok',
        )) &&
      (!controllerRef.current || Boolean(pendingProposalReviewRef.current)) &&
      executionOwnerRef.current === null &&
      (stage === 'paused' ||
        stage === 'finished' ||
        stage === 'stopped' ||
        stage === 'awaiting-consent');
    if (safeBoundary) void saveInteractiveCheckpoint();
  }, [
    preview,
    resultConversation,
    saveInteractiveCheckpoint,
    stage,
    timeline.length,
  ]);

  // IMP18 lane D — the bounded checkpoint ledger this run's history row will
  // carry, built as the run commits from the witnessed rollback context. Null
  // whenever the run has no provable checkpoints; the row then omits the
  // optional field entirely. The run key travels WITH the ledger: a ledger is
  // only ever persisted onto the row of the run it was witnessed for, so no
  // reset site can be forgotten and one run's checkpoints can never land on
  // another run's row.
  const rewindPersistRef = useRef<{
    readonly runKey: string;
    readonly ledger: AgentRunRewindLedgerV1;
  } | null>(null);
  /**
   * The history row a proven rewind must truncate, and the ledger that row
   * actually holds. One ref, so the id and the ledger can never disagree —
   * writing a truncation of some other run's ledger onto this row would delete
   * checkpoints that are still provably undoable.
   */
  const rewindRowRef = useRef<{
    readonly rowId: string;
    readonly ledger: AgentRunRewindLedgerV1;
  } | null>(null);

  // Durable run history (best-effort, local-only). One append per run key at
  // its first terminal stage: the privacy-redacted receipt, the enum terminal
  // status code, the user's own goal text, the bounded telemetry summary, and
  // (IMP18 lane D) the optional bounded checkpoint rewind ledger.
  // A history-store failure is swallowed entirely — it can NEVER affect the
  // run outcome; the history panel itself reads as "History unavailable".
  useEffect(() => {
    if (stage !== 'finished' && stage !== 'stopped') return;
    const pending = historyPersistRef.current;
    const telemetry = telemetryRef.current;
    if (!pending.runKey || pending.persisted || !telemetry) return;
    const journal = combinedRawJournal(
      cumulativeRawJournalRef.current,
      journalRef.current,
    );
    let receipt: ReturnType<typeof buildAgentRunReceiptV1> = null;
    try {
      receipt = buildAgentRunReceiptV1({
        // IMP15 lane E — honest model identity for local-planner runs.
        model: agentRunReceiptModelFor(runSourceLive),
        profile: AGENT_RUN_PROFILE,
        budget: activeRunBudgetRef.current,
        counts: { turns, mutations, visualObservations: visuals },
        terminal: { stage, status: statusCode },
        journal,
        readResults: readResultsRef.current,
        // ADR 0024 amendment: the durable stored record states the remainder.
        ...(runUnservedClauses && runUnservedClauses.length > 0
          ? { unservedClauses: runUnservedClauses }
          : {}),
      });
    } catch {
      receipt = null;
    }
    if (
      !receipt ||
      (receipt.journal.length === 0 && receipt.inspections.length === 0)
    )
      return;
    pending.persisted = true;
    telemetry.observeJournal(journal);
    const store = historyStore ?? defaultAgentRunHistoryStore();
    // Conditionally spread: an `undefined`-valued own name would break the
    // exact-record round trip the history store depends on. A ledger witnessed
    // for a different run key is not this run's evidence and is dropped.
    const runKey = pending.runKey;
    const captured = rewindPersistRef.current;
    const rewind =
      captured && captured.runKey === runKey ? captured.ledger : null;
    // What this row holds, so a later proven rewind truncates to the remaining
    // checkpoints instead of writing `null` over them.
    rewindRowRef.current = rewind ? { rowId: runKey, ledger: rewind } : null;
    const entry = {
      id: pending.runKey,
      endedAt: now(),
      terminalStatus: statusCode,
      receipt,
      goalText: goal,
      telemetry: telemetry.summary(),
      ...(rewind ? { rewind } : {}),
    };
    try {
      void Promise.resolve()
        .then(() => store.append(entry))
        .catch(() => undefined);
    } catch {
      // History unavailable; the run outcome is unaffected.
    }
  }, [
    goal,
    historyStore,
    mutations,
    now,
    runSourceLive,
    runUnservedClauses,
    stage,
    statusCode,
    turns,
    visuals,
  ]);

  useEffect(() => {
    const resume = (detail: InteractiveAgentRunRecoveryLocator) => {
      if (detail.authorityGranted !== false) return;
      // Do not race a live transport/executor with a hydration request. The
      // person can Stop, wait for settlement, then Continue from Jobs.
      if (
        controllerRef.current ||
        executionOwnerRef.current !== null ||
        pendingProposalReviewRef.current
      ) {
        setCheckpointStatus(
          CHECKPOINT_STATUS_COPY['checkpoint-resume-blocked-by-live-run'],
        );
        return;
      }
      void automationJobsDatabase
        .loadInteractiveRunForExplicitResume(
          detail.jobId,
          detail.checkpointDigest,
          true,
        )
        .then((loaded) => {
          if (loaded.status !== 'loaded' || !mountedRef.current) return;
          resolvePendingProposalReview('stop');
          invalidatePreviewAuthority();
          // Hydrate only bounded redacted progress. Goal text, proposals,
          // provider material, pixels and authority never enter this state.
          hydratedCheckpointRef.current = loaded.run.checkpoint;
          persistedCheckpointJournalRef.current = loaded.run.checkpoint.journal;
          interactiveCheckpointRef.current = {
            jobId: loaded.run.job.id,
            digest: loaded.run.checkpoint.checkpointDigest,
          };
          runBindingsRef.current = {
            goal: loaded.run.checkpoint.digests.plan,
            source: loaded.run.checkpoint.digests.source,
            catalog: loaded.run.checkpoint.digests.catalog,
            engine: loaded.run.checkpoint.digests.engine,
          };
          checkpointEpochRef.current += 1;
          journalRef.current = [];
          cumulativeRawJournalRef.current = [];
          // ADR 0024 amendment: the run record is cleared, so its remainder is too.
          setRunUnservedClauses(null);
          // ADR 0034: preset resolutions are part of the run record too.
          planPresetResolutionsRef.current = [];
          // IMP15 lane F: hydration restores redacted counters only; the
          // accepted-mutation ledger stays empty so a resumed run can never
          // export a partial procedure.
          acceptedMutationLedgerRef.current =
            EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
          setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
          // ADR 0026: run identity cleared — drop the repair attempt ledger,
          // the pending offer, and the last shortfall. Refunds are run-scoped,
          // so they must never survive into a different run.
          resetRepairState();
          setTurns(loaded.run.checkpoint.counters.turns);
          mutationsRef.current =
            loaded.run.checkpoint.counters.mutationAuthorityConsumed;
          setMutations(
            loaded.run.checkpoint.counters.mutationAuthorityConsumed,
          );
          setVisuals(loaded.run.checkpoint.counters.visualObservations);
          runIdRef.current = null;
          runGoalRef.current = null;
          runDocumentRef.current = null;
          setGoal('');
          setAgentWorkspaceComposerOccupied(false);
          setResultConversation(null);
          setStage('idle');
          setStatusCode('run-cleared');
          setCheckpointStatus(
            CHECKPOINT_STATUS_COPY['checkpoint-resumed-redacted'],
          );
          focus.afterFrame({
            preventScroll: true,
            target: ['reviewRequiredHeading', 'checkpointStatus'],
          });
        });
    };
    return subscribeInteractiveAgentRunRecovery(resume);
  }, [
    focus,
    invalidatePreviewAuthority,
    resetRepairState,
    resolvePendingProposalReview,
  ]);

  const authorityProfileLabel =
    authorityProfile === 'interactive-s'
      ? 'Interactive S'
      : authorityProfile === 'procedure-m'
        ? 'Procedure M'
        : 'Project L';
  const agentRunSettings = (
    <AgentRunSettingsDisclosure
      authorityLocked={
        executionOwner !== null ||
        Boolean(controllerRef.current) ||
        procedureRecoveryBlocksAcquisition
      }
      authorityProfile={authorityProfile}
      authorityProfileLabel={authorityProfileLabel}
      bindProjectLProfile={focus.bind('projectLProfile')}
      budget={activeRunBudget}
      checkpointDisabled={
        !renderedPreview ||
        Boolean(controllerRef.current) ||
        Boolean(pendingProposalReview)
      }
      documentId={currentDocument?.id}
      hasActiveLease={executionOwner !== null || Boolean(controllerRef.current)}
      mutations={mutations}
      onAllowlistChange={handleAllowlistChange}
      onOpenProcedureSetup={openProcedureSetup}
      onRecheckCompanion={() => void checkCompanion()}
      onSaveCheckpoint={() => void saveInteractiveCheckpoint()}
      onSelectAuthorityProfile={selectAuthorityProfile}
      onTrustPolicyChange={handleTrustPolicyChange}
      operationPolicyDegradedCode={
        operationPolicy.status === 'unreadable' ? operationPolicy.code : undefined
      }
      operationPolicySummary={operationPolicySummary}
      providerConnected={
        activeProviderVariant !== null &&
        companionState === 'ready' &&
        providerTransportKind === activeProviderVariant
      }
      recheckDisabled={Boolean(controllerRef.current)}
      runId={runIdRef.current ?? undefined}
      providerVariant={activeProviderVariant}
      spatialGoal={spatialGoal}
      turns={turns}
      visuals={visuals}
    />
  );

  // IMP15 lane A — whole-run rollback ("Undo this entire run"), generalized by
  // IMP18 lane D into a step-level rewind whose checkpoint 0 IS the whole-run
  // rollback. A human gesture only: no proposal, recipe, procedure, provider
  // response, or allowlist grant can reach this port. The run context is
  // witnessed at each proven commit (or proven from the persisted ledger after
  // a remount); the pure planner refuses on any identity, revision, or history
  // drift; execution is native store undo, then a proven re-read.
  const rollbackHistory = useEditorStore((state) => state.history);
  const rollbackTrackerRef = useRef<AgentProcedureDocumentEpochTracker | null>(
    null,
  );
  const rollbackContextRef = useRef<RunRollbackWorkspaceContext | null>(null);
  // Only a witnessed context may be advanced; the type of
  // `nextRunRollbackContext` makes a rehydrated one unrepresentable there.
  const rollbackWitnessedRef = useRef<RunRollbackWitnessedContext | null>(null);
  const [rollbackContext, setRollbackContext] =
    useState<RunRollbackWorkspaceContext | null>(null);
  /**
   * IMP18 lane D — why a stored rewind offer could not be proven here. A
   * refused rehydration renders its coded reason instead of rendering nothing;
   * `checkpoint-ledger-foreign-session` (a page reload) and
   * `checkpoint-ledger-unproven` (History no longer ends in the run's own
   * commands) are reachable only through this line.
   */
  const [rewindRehydrationRefusal, setRewindRehydrationRefusal] =
    useState<AgentRunRollbackRefusalCodeV1 | null>(null);
  useEffect(() => {
    const tracker = createAgentProcedureDocumentEpochTracker(useEditorStore);
    rollbackTrackerRef.current = tracker;
    return () => {
      tracker.dispose();
      if (rollbackTrackerRef.current === tracker)
        rollbackTrackerRef.current = null;
    };
  }, []);
  useEffect(() => {
    const live = useEditorStore.getState();
    const next = nextRunRollbackContext(rollbackWitnessedRef.current, {
      journal: fullRawJournal,
      document: live.document,
      runDocument: runDocumentRef.current,
      epochSnapshot: rollbackTrackerRef.current?.snapshot() ?? null,
      undoableCommandCount: live.history.undoStack.length,
      readGeneration: () =>
        live.document ? agentRunDocumentGeneration(live.document) : -1,
    });
    if (next === rollbackWitnessedRef.current) return;
    rollbackWitnessedRef.current = next;
    // A live capture replaces any rehydrated offer; losing the live capture
    // clears only a witnessed offer, never a proven rehydrated one.
    if (next !== null || rollbackContextRef.current?.origin === 'witnessed') {
      rollbackContextRef.current = next;
      setRollbackContext(next);
    }
    // IMP18 lane D — the ledger this run's history row will carry. Built only
    // while the run's own commands are exactly the top of the undo stack, so
    // no foreign command's id is ever minted into it.
    rewindPersistRef.current = null;
    const runKey = historyPersistRef.current.runKey;
    if (next && runKey) {
      const ledger = deriveAgentRunRollbackLedgerV1(fullRawJournal);
      const depth = live.history.undoStack.length;
      if (
        ledger.length > 0 &&
        depth >= ledger.length &&
        depth - next.undoDepthAfterFirstMutation === ledger.length - 1
      ) {
        const built = buildAgentRunRewindLedgerV1({
          pageSessionId: agentRunRewindPageSessionIdV1(),
          documentId: next.fence.documentId,
          generation: next.fence.generation,
          checkpoints: ledger.map((entry: AgentRunRollbackMutationV1, index: number) => ({
            actionId: entry.actionId,
            tool: entry.tool,
            revisionBefore: entry.revisionBefore,
            revisionAfter: entry.revisionAfter,
            undoCommandId: agentRunHistoryCommandId(
              live.history.undoStack[depth - ledger.length + index]!,
            ),
          })),
          undoDepthAfterFirstMutation: next.undoDepthAfterFirstMutation,
        });
        rewindPersistRef.current = built ? { runKey, ledger: built } : null;
      }
    }
  }, [currentDocument, fullRawJournal]);
  // IMP18 lane D — restore the offer after a workspace remount (the Automation
  // panel defaults to collapsed and unmounts its children, which is what
  // actually destroys a rollback offer today). The persisted ledger proves
  // itself against the live document; a foreign page session, a different
  // document, a different generation, or commands History would no longer undo
  // all refuse. Nothing here presses anything.
  useEffect(() => {
    let cancelled = false;
    const store = historyStore ?? defaultAgentRunHistoryStore();
    void Promise.resolve()
      .then(() => store.list())
      .then((listed) => {
        if (cancelled || !mountedRef.current) return;
        if (listed.status !== 'listed') return;
        if (rollbackWitnessedRef.current || rollbackContextRef.current) return;
        const row = listed.entries.find((entry) => entry.rewind !== undefined);
        const stored = row?.rewind;
        if (!row || !stored) return;
        const live = useEditorStore.getState();
        const document = live.document;
        if (!document) return;
        const snapshot = rollbackTrackerRef.current?.snapshot() ?? null;
        if (!snapshot || snapshot.document !== document) return;
        const undoStack = live.history.undoStack;
        const depth = stored.checkpoints.length;
        const proof = proveAgentRunRewindLedgerV1(stored, {
          pageSessionId: agentRunRewindPageSessionIdV1(),
          documentId: document.id,
          // Publishing a generation is a write; called exactly once here.
          generation: agentRunDocumentGeneration(document),
          epoch: snapshot.epoch,
          topUndoCommandIds: undoStack
            .slice(Math.max(0, undoStack.length - depth))
            .map(agentRunHistoryCommandId),
        });
        const rehydrated = rehydratedRunRollbackContext(proof, document);
        if (!rehydrated || rollbackWitnessedRef.current) {
          // A refused proof keeps its coded reason: a stored offer that cannot
          // be proven here says so as a quiet line rather than disappearing
          // silently, which is the outcome this lane promised not to ship.
          if (!proof.ok) setRewindRehydrationRefusal(proof.reason);
          return;
        }
        setRewindRehydrationRefusal(null);
        rewindRowRef.current = { rowId: row.id, ledger: stored };
        rollbackContextRef.current = rehydrated;
        setRollbackContext(rehydrated);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [historyStore]);
  const rollbackPlanInput = useMemo(
    () =>
      buildRunRollbackPlanInput({
        context: rollbackContext,
        document: currentDocument,
        epochSnapshot: rollbackTrackerRef.current?.snapshot() ?? null,
        history: rollbackHistory,
        journal: fullRawJournal,
        // `buildRunRollbackPlanInput` translates the stage: a rehydrated offer
        // reads an idle workspace as terminal, and every other stage passes
        // through so a live run keeps its `run-not-terminal` guard.
        stage,
      }),
    [currentDocument, fullRawJournal, rollbackContext, rollbackHistory, stage],
  );
  const rollbackPlan = useMemo(
    () => planAgentRunRollbackV1(rollbackPlanInput),
    [rollbackPlanInput],
  );
  // The strictly partial checkpoints, newest first. Checkpoint 0 is the whole
  // run and belongs to `RunRollbackControl`; checkpoint N is where the document
  // already is and refuses by construction.
  const rewindOffers = useMemo<readonly RunCheckpointOfferV1[]>(() => {
    const count = rollbackPlanInput.ledger.length;
    const offers: RunCheckpointOfferV1[] = [];
    for (let index = count - 1; index >= 1; index -= 1) {
      offers.push(
        Object.freeze({
          index,
          plan: planAgentRunRewindV1(rollbackPlanInput, index),
        }),
      );
    }
    return Object.freeze(offers);
  }, [rollbackPlanInput]);
  const executeRunRewind = useCallback(
    async (
      plan: AvailableRunRollbackPlan,
      targetCheckpointIndex: number,
    ): Promise<AgentRunRollbackOutcomeV1> => {
      if (controllerRef.current || executionOwnerRef.current !== null)
        return Object.freeze({
          status: 'refused' as const,
          reason: 'execution-owner-active' as const,
        });
      // Re-prove the whole plan against the live store at press time; the
      // rendered plan is display state, never execution authority.
      const context = rollbackContextRef.current;
      const before = useEditorStore.getState();
      const replanned = planAgentRunRewindV1(
        buildRunRollbackPlanInput({
          context,
          document: before.document,
          epochSnapshot: rollbackTrackerRef.current?.snapshot() ?? null,
          history: before.history,
          journal: combinedRawJournal(
            cumulativeRawJournalRef.current,
            journalRef.current,
          ),
          stage,
        }),
        targetCheckpointIndex,
      );
      if (replanned.status !== 'available')
        return Object.freeze({
          status: 'refused' as const,
          reason: replanned.reason,
        });
      if (
        !context ||
        replanned.undoSteps !== plan.undoSteps ||
        replanned.fromRevision !== plan.fromRevision ||
        replanned.toRevision !== plan.toRevision
      )
        return Object.freeze({
          status: 'refused' as const,
          reason: 'plan-divergence' as const,
        });
      let undoStepsTaken = 0;
      try {
        for (let step = 0; step < plan.undoSteps; step += 1) {
          const live = useEditorStore.getState();
          if (
            live.history.undoStack.length === 0 ||
            !live.document ||
            live.document.id !== context.fence.documentId
          )
            break;
          live.undo();
          undoStepsTaken += 1;
          const after = useEditorStore.getState();
          if (!after.document || after.document.id !== context.fence.documentId)
            break;
        }
      } catch {
        // A thrown undo leaves an uncertain step; the settle below reads the
        // partial count as a needs-attention outcome. Never retried.
      }
      const settled = useEditorStore.getState();
      const outcome = settleAgentRunRollbackOutcomeV1(plan, {
        undoStepsTaken,
        documentId: settled.document?.id ?? null,
        revision: settled.document?.revision ?? null,
        expectedDocumentId: context.fence.documentId,
      });
      // Whatever was observed, a rewind attempt is a hard human boundary,
      // exactly like the checked human Undo above: detach every authority.
      detachRunAuthority({ runDocument: null, resetInteractionFlags: true });
      // The remaining checkpoint prefix is what a later remount may offer. A
      // rewind to 0 leaves nothing, so the row's ledger is removed outright.
      if (outcome.status === 'rolled-back') {
        // The row this rewind belongs to, whether it was written by this
        // workspace instance's own persist or read back at rehydration. Both
        // paths populate `rewindRowRef`, so the truncation lands on the row's
        // real ledger instead of writing `null` over checkpoints that are
        // still provably undoable.
        const row = rewindRowRef.current;
        const truncated = row
          ? truncateAgentRunRewindLedgerV1(row.ledger, targetCheckpointIndex)
          : null;
        rewindRowRef.current =
          row && truncated ? { rowId: row.rowId, ledger: truncated } : null;
        // This run's row is already written; a leftover capture could only
        // reach a LATER run's row, which is never this run's evidence.
        rewindPersistRef.current = null;
        if (row) {
          const store = historyStore ?? defaultAgentRunHistoryStore();
          try {
            void Promise.resolve()
              .then(() => store.setRewindLedger?.(row.rowId, truncated))
              .catch(() => undefined);
          } catch {
            // History unavailable; the rewind outcome is unaffected.
          }
        }
        rollbackContextRef.current = null;
        rollbackWitnessedRef.current = null;
      }
      if (!mountedRef.current) return outcome;
      if (outcome.status === 'rolled-back') setRollbackContext(null);
      // A rehydrated offer belongs to a run this workspace instance never ran,
      // so it must not rewrite this instance's stage, status, or timeline.
      if (context?.origin !== 'rehydrated') {
        setStage('stopped');
        if (outcome.status === 'rolled-back') {
          // A proven rewind resolves the deferred milestone debt in the
          // declining direction; the undone edits stay redoable in History.
          commitDeferredResults([]);
          setStatusCode(
            targetCheckpointIndex === 0
              ? 'run-rolled-back'
              : 'run-rewound-to-checkpoint',
          );
          addTimeline(
            targetCheckpointIndex === 0
              ? 'run-rolled-back'
              : 'run-rewound-to-checkpoint',
            'ok',
          );
        } else {
          setStatusCode(
            targetCheckpointIndex === 0
              ? 'run-rollback-unverified'
              : 'run-rewind-unverified',
          );
          addTimeline(
            targetCheckpointIndex === 0
              ? 'run-rollback-unverified'
              : 'run-rewind-unverified',
            'failed',
          );
        }
      }
      return outcome;
    },
    [
      addTimeline,
      commitDeferredResults,
      detachRunAuthority,
      historyStore,
      stage,
    ],
  );
  /** Checkpoint 0 — the whole-run rollback, over the same single port. */
  const executeRunRollback = useCallback(
    (plan: AvailableRunRollbackPlan): Promise<AgentRunRollbackOutcomeV1> =>
      executeRunRewind(plan, 0),
    [executeRunRewind],
  );

  // IMP15 lane H — surface keymap. Every flag below mirrors the enabled
  // condition of the control the shortcut stands for, so a binding can never
  // resolve to an action this panel would then refuse. `canStopRun` is
  // deliberately the in-flight controller alone: the Stop control's other face
  // is "Clear Run & Receipts", which no keystroke may reach.
  const keyboard = useAgentRunKeyboard(
    {
      canPreparePreview:
        canPrepare &&
        !spatialGoal &&
        !rendererRecoveryRequired &&
        statusCode !== 'profile-changed-recapture-required',
      // IMP35 (ux lens #2): mirrors the Prepare button's own primary-action
      // marker condition (the regions test pins that attribute to the render
      // tree, so it is not named here), so the layered Cmd/Ctrl+Enter chord
      // prepares only while Prepare is the primary pipeline action and can
      // never re-prepare over a live preview.
      preparePrimary: !renderedPreview,
      canStopRun: Boolean(controllerRef.current),
      dismissableSheetOpen: Boolean(proposalOptionComparison),
      // A pending review always projects approve/revise/stop plus the
      // reject-with-feedback field (`proposalConversation`), so both flags read
      // from the same pending review.
      feedbackAvailable:
        pendingProposalReview !== null &&
        proposalOptionComparison === null &&
        !proposalPreviewBusy,
      proposalPending:
        pendingProposalReview !== null &&
        proposalOptionComparison === null &&
        !proposalPreviewBusy,
      stage,
    },
    {
      onApproveProposal: () => resolvePendingProposalReview('approve'),
      onDismissSheet: discardProposalOptions,
      onOpenFeedback: () => {
        focus.now({ target: 'feedbackField' });
      },
      onPreparePreview: prepareFromButton,
      onRequestRevision: () => resolvePendingProposalReview('revise'),
      onStopRun: stopOrClear,
    },
  );

  return (
    <section
      aria-busy={busy}
      aria-label="Interactive Agent Run"
      className={
        presentation === 'workspace'
          ? 'min-w-0 w-full overflow-hidden bg-panel'
          : 'min-w-0 w-full overflow-hidden rounded border border-border bg-input p-2'
      }
      data-agent-run={companionState}
      data-agent-run-presentation={presentation}
      data-automation-workspace-host="true"
      onKeyDown={keyboard.onKeyDown}
    >
      <div
        className={
          presentation === 'workspace'
            ? 'flex items-start justify-between gap-3 border-b border-border p-4'
            : 'flex items-start justify-between gap-2'
        }
      >
        <div className="min-w-0">
          <h2 className="text-[12px] font-medium text-primary">Agent Run</h2>
          <p className="mt-0.5 text-[11px] leading-4 text-muted">
            Describe an outcome, then review the exact preview and every edit.
          </p>
        </div>
        {/* IMP31 item 13 — the header's four control idioms, harmonized.
            The rail speaks one language in three weights: the mode control
            below is the heaviest, these two dialog openers are the reference
            tier, and the status readout is an indicator with no control
            chrome at all. See `AgentRunHeaderControls.tsx`. */}
        <AgentRunHeaderRail
          status={
            // ADR 0029: a ready hosted transport gets an honest provider pill —
            // an "On-device" pill would contradict the hosted source it offers.
            providerTransportKind === 'hosted' ? (
              <AgentRunHeaderStatus
                ariaLabel="Gemini available through the hosted service"
                tone="ready"
              >
                Hosted Gemini Ready
              </AgentRunHeaderStatus>
            ) : localAiCompanionEnabled ? (
              <AgentRunHeaderStatus
                ariaLabel={
                  companionState === 'ready'
                    ? 'Gemini companion connected'
                    : companionState === 'checking'
                      ? 'Checking Gemini companion'
                      : 'Gemini companion unavailable'
                }
                tone={
                  companionState === 'ready'
                    ? 'ready'
                    : companionState === 'checking'
                      ? 'checking'
                      : 'attention'
                }
              >
                {companionState === 'ready'
                  ? 'Gemini Ready'
                  : companionState === 'checking'
                    ? 'Checking…'
                    : 'Gemini Offline'}
              </AgentRunHeaderStatus>
            ) : (
              <AgentRunHeaderStatus
                ariaLabel="Local planner runs on this device"
                tone="ready"
              >
                On-device
              </AgentRunHeaderStatus>
            )
          }
        >
          <AgentRunHeaderDisclosure
            ariaLabel={
              !providerSourceOffered
                ? `Explore Local Planner: ${KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length} supported bounded edits, ${KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1.length} reviewed plans, and ${KEYLESS_LOCAL_PLANNER_STARTERS_V1.length} drafting starters`
                : draftRunSource === 'local-planner'
                  ? `Explore ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total} Capabilities. Local planner selected: ${KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length} supported bounded edits, ${KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1.length} reviewed plans, and ${KEYLESS_LOCAL_PLANNER_STARTERS_V1.length} drafting starters`
                  : `Explore ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total} Capabilities: ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.agentRun} ready in Agent Run and ${AGENT_CAPABILITY_STARTERS_V1.length} guided starters`
            }
            buttonRef={focus.bind('capabilityBrowserButton')}
            controls={
              providerSourceOffered ? undefined : GOAL_HELP_DISCLOSURE_ID
            }
            detail={
              !providerSourceOffered
                ? `${KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length} single edits · ${KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1.length} reviewed plans`
                : draftRunSource === 'local-planner'
                  ? `Local selected · ${KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length} single edits · ${KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1.length} reviewed plans`
                : `${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.agentRun} ready · ${AGENT_CAPABILITY_STARTERS_V1.length} guided starters`
            }
            expanded={
              providerSourceOffered ? capabilityBrowserOpen : startersOpen
            }
            label={
              providerSourceOffered
                ? `Explore ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total} Capabilities`
                : 'Explore Local Planner'
            }
            onClick={() => {
              if (!providerSourceOffered) {
                setStartersOpen(true);
                focus.afterFrame({
                  preventScroll: true,
                  scrollIntoView: { block: 'nearest' },
                  target: 'startersSummary',
                });
                return;
              }
              setCapabilityBrowserOpen(true);
            }}
            popup={providerSourceOffered ? 'dialog' : false}
          />
          <AgentRunHeaderDisclosure
            ariaLabel={`Agent Operation Policy: ${operationPolicySummary.tightenedCount} of ${operationPolicySummary.totalCount} classes tightened`}
            detail={
              operationPolicy.status === 'unreadable'
                ? 'Unreadable \u00b7 reviewing everything'
                : operationPolicySummary.tightenedCount === 0
                  ? 'No classes tightened'
                  : `${operationPolicySummary.tightenedCount} of ${operationPolicySummary.totalCount} tightened`
            }
            expanded={operationPolicyOpen}
            label="Agent Operation Policy"
            onClick={() => setOperationPolicyOpen(true)}
          />
        </AgentRunHeaderRail>
      </div>
      {/* Pre-run chrome: recovery notices, the authority profile, the
          Gemini/Procedure mode tabs, and the procedure mount. In the
          dedicated workspace the regions below supply their own 16 px
          padding, so this block supplies its own; in the boxed presentation
          the wrapper is `display: contents` and changes nothing. */}
      <div className={presentation === 'workspace' ? 'flex flex-col gap-3 border-b border-border p-4' : 'contents'}>
        <ReviewedProcedureRecoveryNotice
          busy={procedureRecoveryBusy}
          onRevert={() => void revertDetachedProcedure()}
          presentation={procedureRunPresentation}
        />
        <AgentAuthorityProfileNotice
          authorityProfile={authorityProfile}
          statusCode={statusCode}
        />
        {authorityProfile !== 'project-l' ? (
          <AgentRunModeTabList ariaLabel="Agent automation mode">
            <p className="sr-only" id="agent-run-mode-lease-reason">
              The other automation mode is unavailable while the current action
              holds the shared execution lease.
            </p>
            <AgentRunModeTab
              buttonRef={focus.bind('geminiTab')}
              controls="agent-run-gemini-workspace"
              describedBy={
                executionOwner === 'procedure'
                  ? 'agent-run-mode-lease-reason'
                  : undefined
              }
              disabled={executionOwner === 'procedure'}
              id="agent-run-gemini-tab"
              onClick={() => selectWorkspaceTab('gemini')}
              onKeyDown={onWorkspaceTabKeyDown}
              selected={workspaceMode === 'gemini'}
            >
              {/* The visible label names the MODE, not the vendor: every build
                  says "Interactive Run". ADR 0024's keyless build runs this
                  mode with the on-device local planner, and a configured
                  companion build runs it with Gemini — the run-source
                  disclosure and the header status pill carry that
                  distinction, so a vendor name here would contradict the
                  "On-device" pill for keyless users. The element id
                  `agent-run-gemini-tab`, the `geminiTab` focus name, and the
                  internal mode value "gemini" are wire/test identity, not
                  user-facing copy, and deliberately stay unchanged. */}
              Interactive Run
            </AgentRunModeTab>
            <AgentRunModeTab
              buttonRef={focus.bind('procedureTab')}
              controls="agent-run-procedure-workspace"
              describedBy={
                executionOwner === 'gemini'
                  ? 'agent-run-mode-lease-reason'
                  : undefined
              }
              disabled={executionOwner === 'gemini'}
              id="agent-run-procedure-tab"
              onClick={() => selectWorkspaceTab('procedure')}
              onKeyDown={onWorkspaceTabKeyDown}
              selected={workspaceMode === 'procedure'}
            >
              Reviewed Procedure
            </AgentRunModeTab>
          </AgentRunModeTabList>
        ) : (
          <section
            aria-label="Project L authority profile"
            className="mt-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-secondary"
            role="status"
          >
            Project L is a durable Jobs route. Interactive Gemini and Reviewed
            Procedure execution are unavailable here. Open Jobs to plan or monitor
            Batch Treatment.
          </section>
        )}
        <ReviewedProcedureWorkspaceMount
          acquireExecutionLease={acquireProcedureExecutionLease}
          authorityProfile={authorityProfile}
          executionAvailable={executionAvailable}
          executionOwner={executionOwner}
          workspaceMode={workspaceMode}
        />
      </div>
      {workspaceMode === 'gemini' && authorityProfile === 'interactive-s' ? (
        <div
          aria-labelledby="agent-run-gemini-tab"
          id="agent-run-gemini-workspace"
          role="tabpanel"
        >
          {/* Overlays, not a region: the capability browser and the operation
              policy editor are dialogs the regions open, so they sit above the
              three-region stack rather than inside any one of them. */}
          {capabilityBrowserOpen ? <AgentRunDeferredSurface><AgentCapabilityBrowser
            context={capabilityBrowserContext}
            onSelection={(selection: AgentCapabilityBrowserSelectionV1) => {
              const route = 'route' in selection ? selection.route : undefined;
              capabilityHandoffFocusRef.current =
                route === 'jobs'
                  ? 'external'
                  : route === 'candidate-comparison'
                    ? 'candidate'
                    : route === 'procedure-skill-library'
                      ? 'procedure'
                      : 'goal';
              if (selection.composerDraft) updateGoal(selection.composerDraft);
              setStarterRoute(route ?? null);
              setCandidateSession(null);
              if (route === 'local-region-review') {
                updateGoal(
                  'Blur the background after I approve the exact local mask.',
                );
                addTimeline('local-region-review-required', 'ok');
              } else if (route === 'jobs') {
                window.dispatchEvent(
                  new CustomEvent('gimpshop:open-automation-jobs', {
                    detail: { opener: 'agent-capability' },
                  }),
                );
              } else if (route === 'procedure-skill-library') {
                selectWorkspaceTab('procedure');
              }
            }}
            onOpenChange={(open) => {
              setCapabilityBrowserOpen(open);
              if (!open)
                focus.afterFrame(() => {
                  const handoff = capabilityHandoffFocusRef.current;
                  capabilityHandoffFocusRef.current = null;
                  if (handoff === 'goal')
                    return { preventScroll: true, target: 'goalInput' };
                  if (handoff === 'candidate')
                    return {
                      preventScroll: true,
                      scrollIntoView: { block: 'nearest' },
                      target: 'candidateGenerateButton',
                    };
                  if (handoff === 'procedure')
                    return { preventScroll: true, target: 'procedureTab' };
                  // A route that left this workspace ("external") keeps focus
                  // where that route put it; only an unrouted close returns.
                  if (!handoff)
                    return {
                      preventScroll: true,
                      target: 'capabilityBrowserButton',
                    };
                  return null;
                });
            }}
            open={capabilityBrowserOpen}
            policyStates={operationPolicyStates}
          /></AgentRunDeferredSurface> : null}
          {operationPolicyOpen ? <AgentRunDeferredSurface><AgentOperationPolicyEditor
            onChange={handleOperationPolicyChange}
            onOpenChange={setOperationPolicyOpen}
            onReset={handleOperationPolicyReset}
            open={operationPolicyOpen}
            resolution={operationPolicy}
          /></AgentRunDeferredSurface> : null}
          {/* INTAKE — what you are asking for, and how it will be reviewed.
              The goal field and the current primary action have to reach the
              first screen together (asserted by the browser canary at
              390 × 720), so the review, preview, and decision surfaces that
              used to be interleaved between them now live in their own
              regions below. Nothing was removed; only the grouping changed. */}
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
                  setCheckpointStatus(
                    candidateOpacityAppliedMessage(result.opacity),
                  );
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
              <AgentRunDeferredSurface><div className="mt-2">
                <AgentOutputWorkspace
                  runId={runIdRef.current ?? 'local-output'}
                  runtime={outputRuntime}
                  task={
                    starterRoute === 'output-export' ? 'export' : 'embedded-copy'
                  }
                />
              </div></AgentRunDeferredSurface>
            ) : null}
            {agentExportRequest && outputRuntime ? <AgentExportRequestCard request={agentExportRequest} runId={runIdRef.current ?? 'local-output'} runtime={outputRuntime} onResolved={(outcome) => { setAgentExportRequest(null); setCheckpointStatus(outcome === 'rejected' ? CHECKPOINT_STATUS_COPY['export-request-removed'] : outcome === 'approved' ? CHECKPOINT_STATUS_COPY['export-download-requested'] : CHECKPOINT_STATUS_COPY['export-request-unprepared']); }} /> : null}
            {/*
              IMP15 lane G: the same textarea (id, label, describedby, locked
              state, focus target, and `updateGoal` teardown) wrapped in local
              preflight, starter, and recent-goal chrome. The composer holds no
              run state and grants nothing; submitting still goes through the
              primary action's own gate below.
            */}
            {/*
              PENDING INTEGRATION EDIT (IMP30 lane A -> lane B). Add
              `runSource={activeRunSource}` to this call once lane B's branch
              merges: `GoalComposerProps` gains the prop there, and without it
              the composer's preflight ranks every goal against the provider
              capability catalog even when the run will go to the on-device
              planner's much smaller closed lexicon. `agentGoalPreflight.ts`
              already accepts `runSource`; only this call site is missing.
              It cannot land in this branch alone — the prop does not exist
              here yet, so passing it fails typecheck. Delete this comment
              when you apply it. Recorded in code because a hand-off that
              lives only in a message gets read once and then lost.
            */}
            <GoalComposer
              // IMP35 (ux lens #2): the goal-field chord performs the current
              // primary pipeline action, exactly as the buttons below present
              // it — recovery preview during renderer recovery, the
              // proposal-review wayfinder while a review is pending, Ask /
              // Review & Continue when a prepared preview allows it, and
              // Prepare Exact Preview (local, free, consentless) before a
              // preview exists. When none is available the chord stays dead
              // and the stated disabled reason below explains why.
              canSubmit={
                rendererRecoveryRequired
                  ? canPrepare
                  : pendingPlanReview || pendingProposalReview
                    ? true
                    : canRun || (!renderedPreview && canPrepare)
              }
              describedById={
                spatialGoal
                  ? 'agent-run-local-region-review-announcement'
                  : undefined
              }
              onChange={updateGoal}
              continuationSeed={continuationSeed}
              onDismissContinuationSeed={() => setContinuationSeed(null)}
              // Without this the preflight defaults to 'gemini' and ranks the
              // goal against the provider catalog, so the keyless build told
              // people a goal was supported when the on-device planner's much
              // smaller lexicon may not support it.
              runSource={draftRunSource}
              onSubmit={() => {
                if (rendererRecoveryRequired) {
                  prepareFromButton();
                  return;
                }
                if (pendingPlanReview || pendingProposalReview) {
                  // Wayfinding, not approval — the same handoff the Watch
                  // primary button makes. "steal" is safe: the chord is the
                  // operator's own gesture from inside the goal field.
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
            {planPreviewConsentLive ? (
              <div
                aria-label={
                  activeRunSource === 'local-planner'
                    ? 'Using reviewed previews on this device while this plan runs'
                    : 'Sharing previews while this plan runs'
                }
                className="mt-2 flex min-h-11 items-center justify-between gap-2 rounded border border-accent bg-accent-surface px-2 text-[11px] text-primary"
                data-testid="agent-run-plan-preview-consent-chip"
              >
                <span>
                  {activeRunSource === 'local-planner'
                    ? 'Using previews on this device · Stop'
                    : 'Sharing previews · Stop'}
                </span>
                <button
                  aria-label={
                    activeRunSource === 'local-planner'
                      ? 'Stop using reviewed previews'
                      : 'Stop sharing previews'
                  }
                  className="focus-ring min-h-11 rounded border border-border bg-panel px-2 text-[11px] text-primary hover:bg-hover"
                  onClick={revokePlanPreviewConsent}
                  type="button"
                >
                  Stop
                </button>
              </div>
            ) : null}
            {!spatialGoal &&
            statusCode !== 'profile-changed-recapture-required' ? (
              <>
                {/* IMP15 lane E — local-planner blocks. The local-intent block
                    is deliberately distinct from, and never inside, the ADR 0009
                    "Agent says" model block. The run-source selector itself is
                    rendered below the primary action: nothing may sit between
                    the goal and the current next action (see below). */}
                {localPlannerNotice && runSourceLive === 'local-planner' ? (
                  <>
                    <p
                      className="mt-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-secondary"
                      data-testid="agent-run-local-planner-notice"
                      role="status"
                    >
                      {localPlannerNotice}
                    </p>
                    {/*
                      IMP35 (ux lens #3): a refusal is a redirect, not a wall.
                      The starters that answer "then what CAN it do?" already
                      exist, one collapsed disclosure below — this secondary
                      button expands it, scrolls there, and hands focus to its
                      summary. Chrome around the closed refusal string above,
                      which is policy-tested and never rewritten here.
                    */}
                    <button
                      className="focus-ring mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover"
                      data-testid="agent-run-refusal-redirect"
                      onClick={() => {
                        setStartersOpen(true);
                        // After the frame that mounts the expanded content;
                        // a plain focus() lets the browser scroll it into
                        // view the way it normally would.
                        focus.afterFrame('startersSummary');
                      }}
                      type="button"
                    >
                      Show What It Can Do
                    </button>
                  </>
                ) : null}
                {localPlannerIntent && runSourceLive === 'local-planner' ? (
                  <section
                    aria-label="Local planner status, generated on this device"
                    className="mt-2 rounded border border-dashed border-border bg-panel p-2"
                    data-testid="agent-run-local-planner-intent"
                  >
                    <span className="text-[10px] font-medium uppercase tracking-wide text-muted">
                      Local planner · generated on this device
                    </span>
                    <p className="mt-1 text-[11px] leading-4 text-secondary">
                      {localPlannerIntent}
                    </p>
                  </section>
                ) : null}
                {!rendererRecoveryRequired ? (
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
                {prepareReason && runSourceReady ? (
                  <p
                    className="mt-1 text-[11px] leading-4 text-muted"
                    id="agent-run-prepare-reason"
                  >
                    {prepareReason}
                  </p>
                ) : null}
                {/*
                  IMP35 (ux lens #7): one quiet teaching line, only until this
                  session's first preview is prepared. It sits UNDER the
                  primary action on purpose — the 390 × 720 canary asserts the
                  goal and the current next action reach the first screen
                  together, and nothing may push the action down to make room
                  for a lesson about it.
                */}
                {!rendererRecoveryRequired && prepareTeachingVisible ? (
                  <p
                    className="mt-1 text-[11px] leading-4 text-muted"
                    data-testid="agent-run-prepare-teaching"
                  >
                    The agent works from an exact snapshot of your document
                    that you see before any proposed edit can run.
                  </p>
                ) : null}
                {/*
                  IMP52: the current next action belongs immediately after the
                  goal. Plan Mode changes review timing only, so its optional
                  arming control follows Prepare and keeps the complete
                  reversible-class envelope in its own disclosure.
                */}
                <PlanModeToggle
                  armed={planModeArmed}
                  disabled={goalLocked}
                  onChange={(next) => {
                    planModeArmedRef.current = next;
                    setPlanModeArmed(next);
                  }}
                />
                {/*
                  Secondary chrome sits AFTER the primary action on purpose. The
                  goal input and the current next action have to reach the first
                  screen together — the browser canary asserts it at 390 × 720,
                  the narrow drawer — so neither the run-source selector (lane E)
                  nor the drafting helpers (lane G) may come between them. Both
                  are collapsed disclosures; changing the source still tears down
                  preview and consent exactly as changing the goal does.
                */}
                <AgentRunSourceSelector
                  // ADR 0046: only sources this artifact compiled in AND the
                  // operator stored a key for. Empty in every default build.
                  browserProviderSources={storedBrowserProviders}
                  choice={runSourceChoice}
                  companionReady={companionReady}
                  disabled={goalLocked || Boolean(controllerRef.current)}
                  effective={draftRunSource}
                  onChoose={setRunSourceChoice}
                  // ADR 0029: the hosted transport is offered as the provider
                  // source with its own honest copy; the dev companion keeps
                  // its historical presentation whenever it is compiled in.
                  providerVariant={
                    providerTransportKind === 'hosted' ? 'hosted' : 'companion'
                  }
                  showCompanion={providerSourceOffered}
                />
                {agentBrowserProviderTurnAvailable() ? (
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
                        await forgetProviderKey(
                          AGENT_BROWSER_PROVIDER_FOR_SOURCE_V1[source],
                        );
                        // Forgetting a key must also withdraw any arming that
                        // was predicated on it, not just remove the source.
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
                          // The store refuses a malformed key and never echoes
                          // it back; surfacing the rejection is enough, and the
                          // value must not reach a log or a status string.
                          setStatusCode('provider-key-rejected');
                          return;
                        }
                        await refreshStoredBrowserProviders();
                      })();
                    }}
                    storedSources={storedBrowserProviders}
                  />
                ) : null}
              </>
            ) : null}
            {/*
              Keep this controlled disclosure mounted in spatial-handoff and
              profile-recapture states. The keyless header owns an explicit
              aria-controls/focus relationship to it, so unmounting it would
              leave a visible control pointing at nothing. Draft selection is
              still only a goal edit, and a live run keeps every row disabled.
            */}
            <GoalComposerHelpers
              goalIsBlank={goal.trim().length === 0}
              historyStore={historyStore ?? defaultAgentRunHistoryStore()}
              now={now}
              onChange={updateGoal}
              onDraftSelected={() => {
                // A first-run starter may sit far below the composer.
                // Collapse the catalog and return to the drafted goal so the
                // goal and Prepare remain together in the sheet.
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
          {/* STREAM — what the agent is doing, right now. */}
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
              />
            ) : null}
            {/* IMP15 lane D — burndown HUD replaces the plain meter row. */}
            {budgetMeterVisible && telemetryLive ? (
              <AgentRunBudgetHud
                budget={activeRunBudget}
                readElapsedMs={readTelemetryElapsedMs}
                telemetry={telemetryLive}
              />
            ) : null}
            {!spatialGoal &&
            statusCode !== 'profile-changed-recapture-required' ? (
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
                        {mutations > 0
                          ? 'Applied — Review Result'
                          : 'Review Required'}
                      </h3>
                    ) : null}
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
                    {previewTransferState === 'awaiting-consent' ? (
                      <>
                        {/* IMP15 lane E — consent copy is per run source. A
                            local run must never reuse remote-content consent
                            text: it states plainly that nothing leaves the
                            browser, and it never sets `allowRemoteContent`. */}
                        {activeRunSource === 'local-planner' ? (
                          <p className="mt-2 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-4 text-secondary">
                            The local planner runs entirely in this browser: this
                            exact preview, your goal, and observations are used
                            only on this device. No network request is made and
                            nothing is sent to any provider.
                          </p>
                        ) : renderedPreview.providerTransportKind ===
                          'hosted' ? (
                          /* ADR 0029 consent framing, verbatim in spirit: only
                             goal text and bounded observations cross — plus
                             this consented preview — through the hosted
                             service to the provider; the key stays on the
                             server and the browser never holds it. This is the
                             verbose provider-grade copy, never the shortened
                             keyless copy. */
                          <p className="mt-2 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-4 text-secondary">
                            Interactive S sends your displayed goal text,
                            provider-safe observations, bounded progress
                            receipts, and this exact preview to Google Gemini
                            through the GIMPshop hosted service for this
                            reviewed segment. The service holds the provider
                            key; this browser never does. Do not send sensitive
                            imagery.
                          </p>
                        ) : (
                          <p className="mt-2 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-4 text-secondary">
                            {/* ADR 0046: the recipient is derived from the
                                source this preview is bound to, never written
                                inline. A consent sentence that can name the
                                wrong company is worse than one that is vague. */}
                            Interactive S sends{' '}
                            {agentRunProviderRecipientLabelV1(
                              renderedPreview.runSource,
                            )}{' '}
                            this exact preview, your displayed goal,
                            provider-safe observations, and bounded progress
                            receipts for this reviewed segment.
                            {isAgentBrowserProviderSourceV1(
                              renderedPreview.runSource,
                            )
                              ? ' The request goes directly from this browser, billed to your stored API key.'
                              : ''}{' '}
                            Do not send sensitive imagery.
                          </p>
                        )}
                        {/* ADR 0033: the consent copy must NAME what rides.
                            When this review would carry labeled parts beside
                            the current image (pre-edit image, change heatmap,
                            requested close-up crop), enumerate them here —
                            they are one consented observation, not several. */}
                        {activeRunSource !== 'local-planner' ? (
                          <p
                            className="mt-1 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-4 text-secondary"
                            data-testid="agent-run-consent-parts"
                          >
                            {agentPreviewConsentPartsSentenceV1({
                              before: beforePreviewPartRef.current !== null,
                              diff: diffHeatmapPartRef.current !== null,
                              crop: pendingReviewCropRectRef.current,
                            } satisfies AgentPreviewConsentPartsV1)}
                          </p>
                        ) : null}
                        <label className="mt-2 flex min-h-11 items-center gap-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-primary">
                          <input
                            aria-describedby="agent-run-provider-consent-detail"
                            data-testid="agent-run-interactive-s-consent"
                            checked={consented}
                            className="h-4 w-4 shrink-0"
                            onChange={(event) => {
                              if (planConsentGenerationRef.current === renderedPreview.generation)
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
                              against this reviewed exact preview for a segment
                              of up to {activeRunBudget.maxTurns}{' '}
                              turns and {activeRunBudget.maxMutations}{' '}
                              edits. Nothing leaves the browser, and review is
                              required after every edit.
                            </>
                          ) : renderedPreview.providerTransportKind ===
                            'hosted' ? (
                            <>
                              I approve Interactive S sending this exact preview,
                              the displayed goal text, provider-safe
                              observations, and bounded run progress to Google
                              Gemini through the hosted service for this segment
                              of up to {activeRunBudget.maxTurns}{' '}
                              turns and {activeRunBudget.maxMutations}{' '}
                              edits. Review is required after every edit.
                            </>
                          ) : (
                            <>
                              I approve Interactive S sending this exact preview,
                              the displayed goal, provider-safe observations, and
                              bounded run progress to{' '}
                              {agentRunProviderRecipientLabelV1(
                                renderedPreview.runSource,
                              )}{' '}
                              for this segment of up to{' '}
                              {activeRunBudget.maxTurns} turns and{' '}
                              {activeRunBudget.maxMutations} edits.
                              Review is required after every edit.
                            </>
                          )}
                        </label>
                        <p
                          className="mt-1 text-[10px] leading-4 text-muted"
                          id="agent-run-provider-consent-detail"
                        >
                          {activeRunSource === 'local-planner' ? (
                            <>
                              This run makes no network request: the goal,
                              preview, observations, and progress stay on this
                              device. A fresh visual preview always requires
                              fresh review. This does not grant edit, region,
                              treatment, or UI authority.
                            </>
                          ) : (
                            <>
                              Until a new exact preview is prepared, the goal is
                              edited, you Stop, or this run ends, later turns may
                              send the displayed goal, provider-safe
                              observations, and sanitized progress receipts. If
                              you type mid-run feedback on a proposal, your typed
                              feedback text leaves the device to Gemini within
                              this consented segment and consumes one turn. A
                              fresh visual preview always requires fresh consent.
                              This does not grant edit, region, treatment, or UI
                              authority.
                            </>
                          )}
                        </p>
                      </>
                    ) : (
                      <p className="mt-1 text-[10px] leading-4 text-muted">
                        {previewTransferState === 'local-only'
                          ? renderedResultConversation || mutations > 0
                            ? 'Local-only final review. These preview bytes were not sent to any provider. Review the result and use Undo if you do not want to keep this local edit.'
                            : 'This exact preview stayed on this device. The on-device planner used it locally; nothing was sent to any provider.'
                          : `Provider dispatch began for this bounded turn. These preview bytes were sent or may have been sent to ${providerRecipientLabel}.`}
                      </p>
                    )}
                  </>
                ) : null}
                {renderedPreview ||
                rendererRecoveryRequired ||
                controllerRef.current ||
                runIdRef.current ? (
                  <div className="mt-2">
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
                          // Wayfinding, not approval: hand focus to the
                          // proposal card in the Decision region below, the
                          // same registered handoff its mount effect uses.
                          // `preventScroll` + the registry's implied
                          // `block: "nearest"` scroll is the gentlest move
                          // that still brings the card into view. "steal" is
                          // safe here: this is the operator's own click, so
                          // there is no composition to protect.
                          focus.now({
                            preventScroll: true,
                            scrollIntoView: { block: 'start' },
                            target: pendingPlanReview
                              ? 'planReviewHeading'
                              : [
                                  'proposalDetailsHeading',
                                  'decisionHeading',
                                ],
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
                    {!rendererRecoveryRequired ? (
                      <p
                        className="mt-1 text-[10px] leading-4 text-muted"
                        id="agent-run-run-detail"
                      >
                        {pendingPlanReview
                          ? activeRunSource === 'local-planner'
                            ? 'The reviewed plan is waiting in the Decision region below. Approve or decline it there before this local planner turn can continue.'
                            : `The reviewed plan is waiting in the Decision region below. Approve or decline it there before this ${providerShortLabel} turn can continue.`
                          : pendingProposalReview
                          ? activeRunSource === 'local-planner'
                            ? 'The exact proposal is waiting in the Decision region below. Approve or revise it there before this local planner turn can continue.'
                            : `The exact proposal is waiting in the Decision region below. Approve or revise it there before this ${providerShortLabel} turn can continue.`
                          : activeRunSource === 'local-planner'
                            ? 'After the local review above, Agent Run presents each proposed mutation for explicit local approval. An approved reversible edit then pauses at Applied — Review Result.'
                            : 'After preview-transfer consent, Agent Run presents each proposed mutation for explicit local approval. An approved reversible edit then pauses at Applied — Review Result.'}
                      </p>
                    ) : null}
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
                          {controllerRef.current
                            ? 'Stop'
                            : 'Clear Run & Receipts'}
                        </span>
                      </button>
                    </div>
                  </div>
                ) : null}
                {!controllerRef.current &&
                (runIdRef.current || renderedPreview) ? (
                  <p
                    className="mt-1 text-[10px] text-muted"
                    id="agent-run-clear-detail"
                  >
                    Clear Run & Receipts keeps applied edits, which remain
                    undoable. Use Undo to revert an edit.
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
            />
          </AgentRunRegion>
          {/* DECISION — what it produced, and what you do about it. Approve,
              keep, undo, repair, rewind. */}
          <AgentRunRegion
            region="decision"
            headingRef={focus.bind('decisionHeading')}
            summary="Every edit is reviewable and reversible from here."
          >
            {pendingPlanReview ? (
              <PlanReviewCard
                headingRef={focus.bind('planReviewHeading')}
                onApprove={() => resolvePendingPlanReview('approve')}
                onDecline={() => resolvePendingPlanReview('decline')}
                onSharePreviewsChange={(checked) => {
                  pendingPlanSharePreviewsRef.current = checked;
                  setPendingPlanReview((pending) =>
                    pending
                      ? Object.freeze({ ...pending, sharePreviews: checked })
                      : null,
                  );
                }}
                runSource={activeRunSource}
                sharePreviews={pendingPlanReview.sharePreviews}
                unservedClauses={pendingPlanReview.unservedClauses ?? undefined}
                view={pendingPlanReview.view}
              />
            ) : null}
            {pendingProposalReview ? (
              <>
                {pendingProposalReview.details ? (
                  <section
                    aria-label="Exact proposal review details"
                    className="mt-2 rounded border border-accent bg-accent-surface p-3"
                  >
                    <h3
                      className="focus-ring rounded text-[12px] font-medium text-primary"
                      data-agent-run-sheet-focus-target="true"
                      ref={focus.bind('proposalDetailsHeading')}
                      tabIndex={-1}
                    >
                      {pendingProposalReview.details.title}
                    </h3>
                    <dl className="mt-2 grid gap-1 text-[11px] leading-4 text-secondary">
                      <div>
                        <dt className="inline font-medium text-primary">
                          Target:{' '}
                        </dt>
                        <dd className="inline">
                          {pendingProposalReview.details.target}
                        </dd>
                      </div>
                      <div>
                        <dt className="inline font-medium text-primary">
                          Operation:{' '}
                        </dt>
                        <dd className="inline">
                          {pendingProposalReview.details.operation}
                        </dd>
                      </div>
                      {pendingProposalReview.details.values.length === 0 ? (
                        <div>
                          <dt className="inline font-medium text-primary">
                            Bounded values:{' '}
                          </dt>
                          <dd className="inline">none</dd>
                        </div>
                      ) : null}
                      {pendingProposalReview.details.values.map((detail) => (
                        <div key={detail.label}>
                          <dt className="inline font-medium text-primary">
                            {detail.label}:{' '}
                          </dt>
                          <dd className="break-words inline">{detail.value}</dd>
                        </div>
                      ))}
                    </dl>
                    <p className="mt-2 text-[11px] leading-4 text-secondary">
                      These exact bounded local values will be checked again
                      before this reversible edit can run.
                    </p>
                  </section>
                ) : null}
                <ProposalOutcomeMemoryNote presentation={proposalOutcomeMemory} />
                {pendingProposalReview.expectation ? (
                  <p
                    className="mt-2 rounded border border-border bg-input p-2 text-[11px] leading-4 text-secondary"
                    data-testid="agent-run-expectation"
                  >
                    {pendingProposalReview.expectation.ok
                      ? // IMP35 (slate 3.4): "Agent predicts", never "Expects"
                        // — the line is a planner-authored prediction rendered
                        // inside the validated details, so the label must not
                        // borrow the system's voice.
                        'Agent predicts: ' +
                        expectationSummaryLine(
                          pendingProposalReview.expectation.expectation,
                        )
                      : AGENT_OUTCOME_ASSERTION_COPY[
                          pendingProposalReview.expectation.reasonCode
                        ]}
                  </p>
                ) : null}
                {proposalOptionComparison ? (
                  <AgentRunDeferredSurface>
                    <ProposalOptionsSheet
                      initialOptionRef={focus.bind('proposalOptionInitial')}
                      key={proposalOptionComparison.generation}
                      onDiscard={discardProposalOptions}
                      onSelectVariant={selectStrengthVariant}
                      planRelation={pendingProposalReview.planRelation}
                      target={pendingProposalReview.details?.target ?? null}
                      variants={proposalOptionComparison.set.variants}
                    />
                  </AgentRunDeferredSurface>
                ) : (
                  <>
                    {pendingProposalReview.previewRequest ? (
                      <AgentRunDeferredSurface>
                        <ProposalPreviewControls
                          busy={proposalPreviewBusy}
                          compareOptionsRef={focus.bind(
                            'compareOptionsButton',
                          )}
                          image={proposalPreviewImage}
                          notice={proposalPreviewNotice}
                          onCompareOptions={compareProposalOptions}
                          onPreview={previewPendingProposal}
                        />
                      </AgentRunDeferredSurface>
                    ) : null}
                    {/* IMP15 lane I: derived, local, zero-authority "Why this
                        step?" disclosure. Collapsed by default; it approves
                        nothing. */}
                    <StepExplanationCard
                      allowlist={allowlistStateRef.current}
                      documentId={pendingProposalReview.document.id}
                      expectation={pendingProposalReview.expectation}
                      proposal={pendingProposalReview.proposal}
                      runId={runIdRef.current ?? ''}
                      trustMode={trustDialModeRef.current}
                    />
                    {!proposalPreviewBusy ? (
                      <AgentRunDeferredSurface>
                        <AgentConversationThread
                          conversation={pendingProposalReview.conversation}
                          feedbackFieldRef={focus.bind('feedbackField')}
                          feedbackNotice={feedbackNotice}
                          onApprove={() =>
                            resolvePendingProposalReview('approve')
                          }
                          onRevise={() =>
                            resolvePendingProposalReview('revise')
                          }
                          onSendFeedback={
                            activeRunSource === 'local-planner'
                              ? undefined
                              : submitOperatorFeedback
                          }
                          onStop={() => {
                            stopRequestedRef.current = true;
                            resolvePendingProposalReview('stop');
                            controllerRef.current?.abort();
                          }}
                        />
                      </AgentRunDeferredSurface>
                    ) : null}
                  </>
                )}
              </>
            ) : null}
            {renderedResultConversation && !pendingProposalReview ? (
              <>
                <AgentRunDeferredSurface><AgentConversationThread
                  conversation={renderedResultConversation}
                  milestoneDiff={resultDiff}
                  onKeepResult={() => {
                    void keepReviewedResult();
                  }}
                  onStop={stopOrClear}
                  onUndo={undoReviewedResult}
                /></AgentRunDeferredSurface>
                {resultVerdict ? (
                  <OutcomeVerdictBadge evaluation={resultVerdict} />
                ) : null}
              </>
            ) : null}
            {renderedResultConversation && !pendingProposalReview ? (
              <label className="mt-2 flex gap-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-secondary">
                <input
                  checked={rememberKeptResult}
                  className="focus-ring mt-0.5"
                  onChange={(event) =>
                    setRememberKeptResult(event.currentTarget.checked)
                  }
                  type="checkbox"
                />
                <span>
                  <span className="font-medium text-primary">
                    Save a local planning example
                  </span>
                  <br />
                  Optional and off by default. Stores only closed local
                  capability/action classifications and fixed result counts for
                  future local planning; never your goal, provider text, document
                  IDs, pixels, previews, or receipts.
                </span>
              </label>
            ) : null}
            {deferredResults.length > 0 && !controllerRef.current ? (
              <AgentRunDeferredSurface><DeferredMilestoneReview
                onKeep={keepDeferredResult}
                onUndo={undoDeferredResult}
                results={deferredResults}
              /></AgentRunDeferredSurface>
            ) : null}
            {/* ADR 0026 default-posture repair offer. Deliberately mounted BELOW
                the primary action: the goal input and the current next action
                have to reach the first screen together at 390 × 720, so a new
                block above the primary action would break that canary. */}
            {repairOffer && !controllerRef.current ? (
              <AgentRepairOfferCard
                attemptsUsed={repairOffer.attemptsUsed}
                maxAttempts={MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET}
                onKeepReviewing={declineRepairOffer}
                onUndoAndRetry={acceptRepairOffer}
                shortfall={repairOffer.shortfall}
              />
            ) : null}
            {/* The reverted attempt's signed per-metric shortfall. It stays on
                this device: the closed provider request schema has no field for
                it, and it is never folded into free-text steering. */}
            {!repairOffer && repairShortfall.length > 0 ? (
              <>
                {/* J1 presentation split (matches AgentRepairOfferCard): the
                    visible line speaks percent; the raw basis-point telemetry
                    stays in the `data-*` attributes and behind the collapsed
                    Measurement details disclosure, because bp is the audit
                    dialect, not decision copy. */}
                <ul
                  aria-label="Reverted attempt shortfall"
                  className="mt-2 space-y-1"
                  data-testid="agent-run-repair-shortfall"
                >
                  {repairShortfall.map((entry) => (
                    <li
                      className="rounded border border-border bg-panel px-2 py-1 text-[10px] leading-4 text-muted"
                      data-metric={entry.metric}
                      data-observed-bp={entry.observedBp ?? undefined}
                      data-shortfall-bp={entry.shortfallBp}
                      key={entry.metric}
                    >
                      {humanizeAgentOutcomeMetric(entry.metric)} ·{' '}
                      {agentShortfallSummary(entry.shortfallBp)}
                    </li>
                  ))}
                </ul>
                <details className="mt-1 rounded border border-border bg-panel px-2 py-1">
                  <summary className="focus-ring cursor-pointer text-[10px] leading-4 text-secondary">
                    Measurement details
                  </summary>
                  <ul
                    aria-label="Raw basis-point measurements"
                    className="mt-1 space-y-1"
                  >
                    {repairShortfall.map((entry) => (
                      <li
                        className="numeric text-[10px] leading-4 text-muted"
                        key={entry.metric}
                      >
                        {entry.metric} · {entry.comparator} ·{' '}
                        {entry.observedBp ?? 0} bp against {entry.targetBp[0]}–
                        {entry.targetBp[1]} bp ·{' '}
                        {entry.shortfallBp >= 0
                          ? `${entry.shortfallBp} bp short`
                          : `${-entry.shortfallBp} bp over`}
                      </li>
                    ))}
                  </ul>
                </details>
              </>
            ) : null}
            {showLocalRegionReview ? (
              <section
                className="mt-2 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-4"
                aria-labelledby="agent-run-local-review-title"
              >
                {spatialGoal ? (
                  <p
                    aria-live="polite"
                    className="sr-only"
                    id="agent-run-local-region-review-announcement"
                    role="status"
                  >
                    This goal requires Local Region Review; nothing was sent to
                    Gemini
                  </p>
                ) : null}
                <h3
                  className="font-medium text-primary"
                  id="agent-run-local-review-title"
                >
                  Continue in Local Region Review
                </h3>
                <p className="mt-1 text-secondary">
                  Region processing stays local. This workflow starts with no
                  mask, treatment, approval, or execution authority from Gemini.
                </p>
                {renderedSelectRectAdvisory ? (
                  <p
                    className="mt-1 text-secondary"
                    data-testid="agent-select-rect-suggestion"
                  >
                    Suggested review outline: x{' '}
                    {renderedSelectRectAdvisory.proposal.rect.x}, y{' '}
                    {renderedSelectRectAdvisory.proposal.rect.y}, width{' '}
                    {renderedSelectRectAdvisory.proposal.rect.width}, height{' '}
                    {renderedSelectRectAdvisory.proposal.rect.height}. Redraw or
                    explicitly accept it in Local Region Review before any
                    selection or treatment.
                  </p>
                ) : null}
                {statusCode === 'local-review-project-add-failed' ||
                statusCode === 'local-review-handoff-failed' ? (
                  <div
                    className="mt-2 rounded border border-danger bg-danger-surface p-2 text-primary"
                    ref={focus.bind('localRegionRecovery')}
                    role="alert"
                    tabIndex={-1}
                  >
                    {statusMessage(statusCode)} Review the selected project and
                    current document, then try capturing the snapshot again.
                  </div>
                ) : null}
                {libraryProjects.length > 0 ? (
                  <>
                    <label
                      className="mt-2 block text-secondary"
                      htmlFor="agent-run-local-review-project"
                    >
                      Capture the current editor state in a local project
                    </label>
                    <select
                      className="focus-ring mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary"
                      id="agent-run-local-review-project"
                      onChange={(event) =>
                        setHandoffProjectId(event.currentTarget.value)
                      }
                      value={handoffProjectId}
                    >
                      {libraryProjects.map((project) => (
                        <option key={project.id} value={project.id}>
                          {project.name}
                        </option>
                      ))}
                    </select>
                    <p className="mt-2 text-[10px] text-muted">
                      {selectedProjectUsesCloudBackup
                        ? 'Region processing stays local. Cloud backup is on for this project; after capture, backup will be attempted asynchronously.'
                        : 'Region processing stays local. Cloud backup is off for this project; this explicit snapshot stays on this device.'}
                    </p>
                    <button
                      aria-describedby={
                        localReviewReason
                          ? 'agent-run-local-review-reason'
                          : undefined
                      }
                      className="focus-ring mt-2 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                      disabled={handoffBusy || Boolean(localReviewReason)}
                      onClick={() =>
                        void addCurrentToProjectAndOpen(handoffProjectId)
                      }
                      type="button"
                    >
                      {handoffBusy
                        ? 'Preparing Current Snapshot…'
                        : 'Capture & Open Local Review'}
                    </button>
                    {localReviewReason ? (
                      <p
                        className="mt-1 text-[10px] leading-4 text-muted"
                        id="agent-run-local-review-reason"
                      >
                        {localReviewReason}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <>
                    <button
                      aria-describedby={
                        localReviewReason
                          ? 'agent-run-local-review-reason'
                          : undefined
                      }
                      className="focus-ring mt-2 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                      disabled={handoffBusy || Boolean(localReviewReason)}
                      onClick={() => void addCurrentToProjectAndOpen(null)}
                      type="button"
                    >
                      {handoffBusy
                        ? 'Creating Local Review Project…'
                        : 'Create Project, Capture Current Snapshot & Open Local Review'}
                    </button>
                    {localReviewReason ? (
                      <p
                        className="mt-1 text-[10px] leading-4 text-muted"
                        id="agent-run-local-review-reason"
                      >
                        {localReviewReason}
                      </p>
                    ) : null}
                    <p className="mt-1 text-[10px] text-muted">
                      Region processing stays local. This creates a new local-only
                      project and durable snapshot, then opens the human-only
                      region and treatment workflow.
                    </p>
                  </>
                )}
              </section>
            ) : null}
            {/* IMP15 lane A — human-gesture whole-run rollback.
                IMP18 lane D — plus the strictly partial checkpoints beneath it.
                A rehydrated offer has no receipt in this workspace instance, so
                the control also renders whenever a proven context exists. */}
            {hasRunReceipt || rollbackContext !== null ? (
              <>
                <AgentRunDeferredSurface><RunRollbackControl
                  key={rollbackContext?.firstMutationActionId ?? 'no-proven-run'}
                  onRollback={executeRunRollback}
                  plan={rollbackPlan}
                /></AgentRunDeferredSurface>
                <AgentRunDeferredSurface><RunCheckpointList
                  key={`${rollbackContext?.firstMutationActionId ?? 'no-proven-run'}-checkpoints`}
                  offers={rewindOffers}
                  onRewind={executeRunRewind}
                /></AgentRunDeferredSurface>
              </>
            ) : null}
            {/* IMP18 lane D — a stored rewind offer that cannot be proven in this
                page session says why, as a quiet line. Without it the two codes
                below would be unreachable and the offer would simply vanish. */}
            {!hasRunReceipt &&
            rollbackContext === null &&
            rewindRehydrationRefusal !== null ? (
              <p
                className="mt-2 text-[10px] leading-4 text-muted"
                data-testid="agent-run-rewind-rehydration-refusal"
              >
                {`Rewind unavailable: ${AGENT_RUN_ROLLBACK_REFUSAL_COPY[rewindRehydrationRefusal]}`}
              </p>
            ) : null}
            {/* IMP15 lane F */}
            {terminalStage && hasRunReceipt && deferredResults.length === 0 ? <AgentRunDeferredSurface><SaveRunAsProcedure
              allowLocalSkillSave={
                stage === 'finished' &&
                (statusCode === 'agent-completed' ||
                  statusCode === 'local-agent-completed') &&
                !rendererRecoveryRequired &&
                planUnservedClausesRef.current === null
              }
              ledger={acceptedMutationLedger}
              mutationsUsed={mutations}
              onOpenProcedureWorkspace={openProcedureSetup}
              visible
            /></AgentRunDeferredSurface> : null}
            {/* ADR 0028 — the settled-run → Jobs bridge. Renders only on a
                settled run; the card itself withholds the offer unless every
                committed edit is recipe-expressible, and every project-batch
                consent still happens inside the Automate Project workspace. */}
            {terminalStage && hasRunReceipt && deferredResults.length === 0 ? <AgentRunDeferredSurface><ApplyRunToProject
              busy={handoffBusy}
              ledger={acceptedMutationLedger}
              mutationsUsed={mutations}
              onOpenAutomateProject={openAutomateProjectForMintedRecipe}
              projects={libraryProjects}
              visible
            /></AgentRunDeferredSurface> : null}
          </AgentRunRegion>
          {/* LEDGER — the receipt for this run. It portals into the drawer
              when the workspace shell is mounted and renders in place when it
              is not, so the workspace still stands on its own. */}
          <AgentRunLedgerRegion>
            <RunReceiptTail
              copyBusy={receiptCopyBusy}
              feedback={receiptFeedback}
              hasReceipt={hasRunReceipt}
              journal={fullRawJournal}
              onCopy={copyRunReceipt}
              onDownload={downloadRunReceipt}
              receipt={runReceipt}
              runSource={activeRunSource}
              telemetry={telemetryLive}
              timeline={timeline}
            />
          </AgentRunLedgerRegion>
        </div>
      ) : null}
      <div className={presentation === 'workspace' ? 'border-t border-border p-4' : 'contents'}>
        {agentRunSettings}
      </div>
      <AgentRunLedgerRegion>
        <RunHistoryDisclosure
          now={now}
          onUseAsGoal={(goalText) => {
            // Drafting only: no run starts, no consent is granted, and a
            // live run's locked goal is never replaced from history.
            if (goalLocked) {
              setCheckpointStatus(CHECKPOINT_STATUS_COPY['goal-locked-by-live-run']);
              return;
            }
            updateGoal(goalText);
            focus.afterFrame({ preventScroll: true, target: 'goalInput' });
          }}
          store={historyStore ?? defaultAgentRunHistoryStore()}
        />
      </AgentRunLedgerRegion>
      {/* IMP15 lane H */}
      {/*
        PENDING INTEGRATION EDIT (IMP30 lane A -> lane G). Add
        `groups={keyboard.shortcutGroups}` to this mount once lane G's branch
        merges; `useAgentRunKeyboard` gains that field there and the dialog
        gains the prop. It cannot land in this branch alone — neither exists
        here yet, so passing it fails typecheck. Delete this comment when you
        apply it.
      */}
      {keyboard.shortcutsOpen ? <AgentRunDeferredSurface><AgentRunShortcutsDialog
        // The sheet's rows come from the same gate predicate the resolver
        // enforces, so the cheat sheet cannot claim a chord the keystroke
        // would refuse.
        groups={keyboard.shortcutGroups}
        onOpenChange={keyboard.setShortcutsOpen}
        open={keyboard.shortcutsOpen}
        platform={keyboard.platform}
      /></AgentRunDeferredSurface> : null}
      {/*
        Every predicate here is copied verbatim from the corresponding card's
        own mount condition, so the narration channel and the visible card can
        never disagree about whether the run is waiting on the operator. Three
        of these gates only ever arrive at a terminal stage, which is exactly
        why they used to be announced by nothing at all.
      */}
      <RunNarrationLiveRegion
        budgetPressure={
          budgetMeterVisible && telemetryLive
            ? agentRunNarrationBudgetPressureFromBurndownV1(
                projectAgentRunBurndown(telemetryLive, activeRunBudget).pressure,
              )
            : null
        }
        continuation={
          availableContinuationSeed
            ? availableContinuationSeed.outcomeCode === 'budget-exhausted'
              ? 'budget-exhausted'
              : 'input-needed'
            : null
        }
        milestoneReviewPending={deferredResults.length > 0 && !controllerRef.current}
        planReviewPending={pendingPlanReview !== null}
        proposalPending={pendingProposalReview !== null}
        repairOfferPending={Boolean(repairOffer) && !controllerRef.current}
        runSource={activeRunSource}
        stage={stage}
        verdict={resultVerdict?.verdict ?? null}
      />
    </section>
  );
}
