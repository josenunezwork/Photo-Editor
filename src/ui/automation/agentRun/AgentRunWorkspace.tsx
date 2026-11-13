import { existingTextUpdateStopOutcome } from './workspace/existingTextUpdateOutcome';
import { RetainedDirectionsWorkspacePanel } from '@/ui/automation/agentRun/creative/instruments/RetainedDirectionsWorkspacePanel';
import { scheduleProposalFeedbackInspectionReturn, useProposalFeedbackDraft } from '@/ui/automation/agentRun/proposal/useProposalFeedbackDraft';
import type { ProposalFeedbackReviewIdentity } from '@/ui/automation/agentRun/workspace/types';
import { isCreativeSeriesOwnedTransientV1 } from '@/automationRuntime/agentProjectLookRolloutController';
import { createCreativePreferenceChoicesV1 } from '@/ui/automation/agentRun/creative/references/creativePreferenceChoices';
import { InstrumentDeck } from '@/ui/automation/agentRun/creative/instruments/InstrumentDeck';
import { createCreativeReferenceHostV1, CREATIVE_REFERENCE_HOST_COPY } from '@/ui/automation/agentRun/creative/references/creativeReferenceHost';
import { CreativeReferencesPanel } from '@/ui/automation/agentRun/creative/references/CreativeReferencesPanel';
import { getCreativeCandidateTemperaturePermilleV1 } from '@/lib/automation/agent/creative/instrumentCorrectionMappingV1';
import { CreativeSessionExperience } from '@/ui/automation/agentRun/creative/CreativeSessionExperience';
import { compileCreativeInitialIntentV1 } from '@/lib/automation/agent/creative/creativeCorrectionCompiler';
import { creativeDraftBindingsMatchV1, type CreativeWorkspaceSessionControllerV1 } from '@/automationRuntime/creativeSessionCoordinator';
import type { CreativeDraftBindingV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import type { AgentRunRecipeHandoffBinding, AgentRunRecipeProjectHandler, AgentRunRecipeProjectOutcome } from '@/ui/automation/agentRun/workspace/agentRunRecipeHandoffTypes';
import {
  type AutopilotRunStateV1,
  type AutopilotAvailabilityV1,
} from '@/ui/automation/agentRun/autopilot/AutopilotPanel';
import type { ReviewedProcedureAdmissionV1 } from '@/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspace';
import {
  advanceAgentAutopilotCommittedSuccessorV1,
  consumeAgentAutopilotCallProofV1,
  consumeAgentAutopilotVisualObservationV1,
  createAgentAutopilotTaskGrantV1,
  deriveAgentAutopilotCallProofV1,
  agentAutopilotProviderTurnRefusalOutcomeV1,
  reserveAgentAutopilotProviderTurnV1,
  settleAgentAutopilotProviderTurnV1,
  agentAutopilotTaskGrantBudgetV1,
  revokeAgentAutopilotTaskGrantV1,
  type AgentAutopilotCallProofInputV1,
  type AgentAutopilotProofRuleV1,
  type AgentAutopilotTaskGrantV1,
  type AgentAutopilotResolvedRouteV1,
  AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1,
} from '@/lib/automation/agent/trust/agentAutopilotTaskGrant';
import { classifyAgentAutopilotCallDomainV1 } from '@/lib/automation/agent/trust/agentAutopilotCallDomain';
import {
  AGENT_BROWSER_PROVIDER_MODELS_V1,
  agentBrowserProviderTurnAvailable,
} from '@/lib/automation/provider/agentBrowserProviderTurn';
import { GEMINI_AGENT_RUN_MODEL } from '@/lib/automation/provider/providerDefaults';
import { AGENT_AUTOPILOT_SETTLEMENT_VERSION_V1, AGENT_AUTOPILOT_AUTHORIZATION_BASIS_V1, projectAgentAutopilotSettlementV1 } from '@/lib/automation/agent/run/agentAutopilotSettlement';
import { createAgentAutopilotSettlementLatchV1 } from '@/lib/automation/agent/run/agentAutopilotSettlementPublication';
import {
  AUTOPILOT_COPY,
  agentIntakeBlockerV1,
  agentIntakeOutputLineV1,
  autopilotProviderLabel,
} from '@/ui/automation/agentRun/autopilot/autopilotCopy';
import {
  AGENT_INTAKE_DEFAULT_PACE_V1,
  agentIntakeEntryV1,
  agentIntakePlanArmedV1,
  deriveAgentIntakeProofRuleV1,
  type AgentIntakeInstantAvailabilityV1,
  type AgentIntakePaceV1,
  type AgentIntakeRouteV1,
} from '@/ui/automation/agentRun/autopilot/agentIntakeProofRule';
import {
  AGENT_RUN_REGION_PAUSE_OUTCOME_V1,
  agentRunDispatchReentryV1,
  agentRunPauseSettlementV1,
  openRegionPauseTargetV1,
  useRegionPause,
} from '@/ui/automation/agentRun/hooks/useRegionPause';
import {
  AGENT_RUN_STEPS_PAUSE_OUTCOME_V1,
  agentRunStepsDispatchSuppressionV1,
  agentRunStepsPauseSettlementV1,
  openStepsPauseTargetV1,
  useStepsPause,
  type AgentRunStepsIntakeOutcomeV1,
} from '@/ui/automation/agentRun/hooks/useStepsPause';

/**
 * OAS M2 (ADR 0088) — the region pause's satellite, reached only by a gesture
 * (a spatial goal in a run, or an AI Treatment entry). It stays a first-use
 * dynamic import so the eager Agent Run graph never carries the mask stores,
 * the segmentation panel or the four spatial receipt exporters.
 */
const LazyRegionPauseWorkspace = lazy(() =>
  import(
    '@/ui/automation/agentRun/autopilot/regions/LocalRegionCleanupWorkspace'
  ).then((module) => ({ default: module.LocalRegionCleanupWorkspace })),
);

/**
 * OAS M3 (ADR 0088) — the steps pause's satellite, reached only by a gesture
 * (opening Steps beside the prompt, or a run that paused on an admitted step
 * list). It stays a first-use dynamic import so the eager Agent Run graph
 * never carries the admission shell, the two runners or the skill library.
 */
const LazyStepsPauseWorkspace = lazy(() =>
  import('@/ui/automation/agentRun/autopilot/steps/StepsPauseWorkspace').then(
    (module) => ({ default: module.StepsPauseWorkspace }),
  ),
);

/**
 * OAS M3 (ADR 0088) — the settlement control, on the one-prompt run too. It is
 * the same module `AgentRunDecisionRegion` lazily loads for the reviewed
 * posture, so both postures share one chunk and one recorder.
 */

/** The Library identity a region pause was opened on; it carries no authority. */
interface RegionPauseTarget {
  readonly documentRefIds: readonly string[];
  readonly projectId: string;
}

/**
 * OAS M4c (ruling 5b) — who opened the region pause: M4's pre-run Mark with
 * no run live, or a spatial goal met inside a live run (reviewed or task).
 */
type RegionPauseHostV1 = 'pre-run' | 'run';

/** Supplied by the IMP24 build flag split (lane A). */
declare const __LOCAL_AI_COMPANION__: boolean;
const CreativePlannerWorkspace = typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__
  ? lazy(() => import('@/ui/automation/agentRun/creative/planner/CreativePlannerWorkspacePanel').then(module => ({ default: module.CreativePlannerWorkspacePanel }))) : null;

// Vite replaces the symbol in artifacts. Vitest does not apply Vite defines,
// so its existing dev-workspace fixtures retain the companion presentation.
const localAiCompanionEnabled =
  typeof __LOCAL_AI_COMPANION__ === 'undefined' || __LOCAL_AI_COMPANION__;

// The value import is already in this chunk's graph via `agentRun/workspace/copy.ts`;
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
} from '@/ui/automation/agentRun/provider/hostedProviderTransport';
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
  evaluateAgentOutcomeExpectationV1,
  outcomeExpectationInspectionGroupsV1,
  parseAgentOutcomeExpectationV1,
  type AgentOutcomeEvaluationV1,
  type AgentOutcomeExpectationParseV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { agentOutcomeRecordV1 } from '@/lib/automation/agent/review/agentOutcomeRecord';
import {
  evaluateAgentProposalReviewV1,
  type AgentTrustModeV1,
  type AgentTrustPolicyChangeV1,
} from '@/lib/automation/agent/trust/agentTrustPolicy';
import {
  isAllowlistableOperationClassV1,
  type AgentOperationAllowlistStateV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
// ADR 0026 — the outcome-driven repair loop. `agentRepairLoop` decides,
// `agentRepairLedger` counts, and this workspace is the only execution layer
// that may act on either. The decision module is deliberately powerless: the
// default posture below refuses its `retry` and asks a human instead.
import {
  agentOutcomeDistanceBpV1,
  agentRepairDecisionV1,
  agentRepairFailureContextV1,
  MAX_AGENT_REFUNDED_ATTEMPTS,
  type AgentRepairDecisionV1,
  type AgentRepairFailureContextEntryV1,
} from '@/lib/automation/agent/review/agentRepairLoop';
import {
  agentRepairTargetKeyV1,
  createAgentRepairLedgerV1,
  type AgentRepairLedgerV1,
} from '@/lib/automation/agent/review/agentRepairLedger';
// ADR 0062 (AX25 handoff H1-H3) — the pre-authorized-repair grant, minted
// from the opt-in checkbox at approve time and consumed at outcome time to
// decide whether the default posture's revert is auto-performed or falls
// through to today's offer. This module holds no authority of its own; see
// docs/adr/0062-preauthorized-repair-default-posture.md.
import {
  AGENT_PREAUTHORIZED_REPAIR_REVERT_ACTION_ID,
  agentPreauthorizedRepairConsumeV1,
  mintAgentPreauthorizedRepairGrantV1,
  type AgentPreauthorizedRepairGrantV1,
  type AgentRepairRetryOriginV1,
} from '@/lib/automation/agent/review/agentPreauthorizedRepair';
import { AGENT_STEP_TOOL_CLASS_V1 } from '@/lib/automation/agent/capability/agentStepExplanation';
import {
  admitAgentRunPlanV1,
  agentPlanStepMutatesV1,
  approvedAgentRunPlanPendingStepV1,
  agentRunPlanViewModelV1,
  approveAgentRunPlanV1,
  declineAgentRunPlanV1,
  evaluateAgentRunPlanProposalV1,
  tearDownAgentRunPlanV1,
  type AgentRunPlanPredictionTemplateV1,
  type AgentRunPlanStateV1,
} from '@/lib/automation/agent/run/agentRunPlan';
import {
  agentProviderTurnPlanDeclarationFitsV1,
} from '@/lib/automation/agent/agentProviderDeclarationBudget';
import {
  AGENT_SEGMENT_PREVIEW_CONSENT_MAX_OBSERVATIONS_V1,
  agentPlanPreviewConsentIsLiveV1,
  agentSegmentPreviewConsentIsLiveV1,
  agentSegmentPreviewConsentRemainingV1,
  grantAgentPlanPreviewConsentV1,
  grantAgentSegmentPreviewConsentV1,
  type AgentPlanPreviewConsentGrantV1,
  type AgentPreviewConsentScopeV1,
  type AgentSegmentPreviewConsentGrantV1,
} from '@/ui/automation/agentRun/run/agentPreviewConsent';
import {
  pendingPostCommitPreviewCaptureIsCurrent,
  retireCompletedPostCommitPreviewCapture,
  type PendingPostCommitPreviewCapture,
} from '@/ui/automation/agentRun/run/pendingPostCommitPreviewCapture';
import {
  evaluateAgentOperationPolicyV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import type {
  AgentImageInspectionMetric,
  AgentImageInspectionV1,
} from '@/lib/automation/agent/agentImageInspection';
import { executeAgentLocalToolV1 } from '@/lib/automation/agent/local/agentLocalToolExecution';
import { dispatchAgentSelectRectProposalV2 } from '@/lib/automation/agent/selection/agentSelectionProposalV2';
import {
  deriveAgentFanRefusalPresentationV1,
  type AgentFanRefusalPresentationV1,
} from '@/lib/automation/agent/local/agentFanCandidates';
import {
  AgentFanMountProvider,
  type AgentFanMountV1,
} from '@/ui/automation/agentRun/fan/AgentFanLazySurface';
import {
  captureAgentMutationCheckpoint,
  revertAgentMutationCheckpoint,
  verifyAgentMutationCheckpointTransition,
  type AgentMutationCheckpoint,
} from '@/lib/automation/agent/run/agentMutationCheckpoint';
import {
  agentObservationFenceStaleness,
  buildAgentObservationV1,
  type AgentObservationSnapshotInput,
} from '@/lib/automation/agent/review/agentObservation';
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
} from '@/lib/automation/agent/run/agentRunContinuation';
import {
  buildAgentSegmentHandoffV1,
  type AgentSegmentAssignmentLinkV1,
  type AgentSegmentHandoffV1,
} from '@/lib/automation/agent/run/agentSegmentTrain';
import {
  AGENT_RUN_OPERATIONAL_BUDGET,
  agentRunBudgetForProposalV1,
  waitForAgentRunDispatchSlot,
} from '@/lib/automation/agent/agentRunBudget';
import {
  AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1,
} from '@/lib/automation/agent/run/agentAutopilotLimits';
import { denseList, sha256Blob } from '@/lib/automation/core/index';
import type { AgentAuthorityProfileId } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import {
  buildAgentRunReceiptV1,
} from '@/lib/automation/agent/run/agentRunReceipt';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import type { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import type { Document as EditorDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import {
  publishEditorCoachKeylessSessionV1,
  useCanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import { useAutomationRuntime } from '@/automationRuntime/useAutomationRuntime';
import {
  reviewedProcedureV3RunCoordinator,
  useReviewedProcedureV3RunPresentation,
} from '@/automationRuntime/reviewedProcedureV3RunCoordinator';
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
} from '@/ui/automation/agentRun/run/agentTurnFeedback';
import {
  assembleAgentVerifyPreviewPartsV1,
  sha256OfPngDataUrlV1,
  type AgentVerifyPreviewAssemblyV1,
  type AgentVerifyPreviewPartInputV1,
} from '@/ui/automation/agentRun/run/verifyPreviewParts';
import { withAgentSelectionCoverageV1 } from '@/ui/automation/agentRun/workspace/statusSelectionCoverage';
import { parseAgentDocumentPixelRectV2 } from '@/lib/automation/agent/agentObservationContractV2';
import {
  createAgentSelectRectAdvisoryBindingV2,
  resolveAgentSelectRectAdvisoryBindingV2,
  type AgentSelectRectAdvisoryBindingV2,
  type AgentSelectRectAdvisoryLiveContextV2,
} from './agentSelectRectAdvisoryBinding';
import {
  AGENT_CONVERSATION_VERSION,
  type AgentConversationInputV1,
} from '@/lib/automation/agent/run/agentConversation';
import type { AgentCapabilityStarterSelectionV1 } from '@/lib/automation/agent/capability/agentCapabilityStarters';
import type { AgentExportRequestV1 } from '@/lib/automation/agent/agentExportRequest';
import {
  createProposalPreviewCoordinator,
  previewImageDataUrl,
  proposalStrengthContinuousEligibleV2,
  proposalStrengthVariantMatchesSource,
  type ProposalPreviewCoordinator,
  type ProposalPreviewableRequestV1,
  type ProposalStrengthVariantEntryV1,
} from '@/automationRuntime/proposalPreviewCoordinator';
import {
  createAgentRunTelemetry,
  type AgentRunTelemetryRecorder,
} from '@/lib/automation/agent/run/agentRunTelemetry';
import {
  AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP,
  consumeAgentWorkspaceGoalDraft,
  setAgentWorkspaceComposerOccupied,
  useAgentWorkspaceGoalDraftStore,
} from '@/lib/shell/agentWorkspaceGoalDraft';
import { acquireAgentAutopilotPreparationV1, useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import {
  clearUnsubmittedGoal,
  readUnsubmittedGoal,
  registerUnsubmittedGoalCapture,
  retainUnsubmittedGoal,
} from '@/ui/automation/agentRun/workspace/retainedGoalDraft';
import {
  defaultAgentRunHistoryStore,
} from '@/lib/automation/agent/run/agentRunHistoryStore';
import type { AgentRunRestorePointV1 } from '@/lib/automation/agent/run/agentRunRestorePoint';
import type { AgentCheckpointDiffImageResultV1 } from '@/lib/automation/agent/agentCheckpointDiffImage';
import { type ActiveLayerOpacityCandidateSession } from '@/automationRuntime/parameterCandidateCoordinator';
import { automationJobsDatabase } from '@/lib/automation/project/jobs';
import {
  buildInteractiveRunCheckpointV1,
  buildInteractiveRunJournalProjectionV1,
  deriveInteractiveRunMutationAccountingV1,
  type InteractiveRunJournalProjectionV1,
} from '@/lib/automation/project/jobs/interactiveRunCheckpoint';
import {
  AutomationMemoryDatabase,
} from '@/lib/automation/project/memory';
import {
  isInteractiveAgentRunRecoveryRequestCurrent,
  readInteractiveAgentRunRecoveryRequestToken,
  subscribeInteractiveAgentRunRecovery,
  type InteractiveAgentRunRecoveryLocator,
} from '@/automationRuntime/interactiveAgentRunRecoveryBridge';
import {
  consumeBoundAgentAssignmentSegment,
  recordAgentAssignmentSegmentOutcome,
  type AgentAssignmentSegmentBindingV1,
} from '@/automationRuntime/agentAssignmentSegmentBridge';
import {
  createAgentAssignmentV1,
  listAgentAssignmentsV1,
} from '@/lib/automation/agent/delegation/agentAssignmentStore';
import { MAX_AGENT_ASSIGNMENT_TITLE_CHARS } from '@/lib/automation/agent/delegation/agentAssignmentRecord';
import { digestCanonicalJson } from '@/lib/automation/core';
import {
  agentRunDocumentGeneration,
  agentRunHistoryCommandId,
  createAgentInstantVerdictLedgerV1,
  markAgentRunHistoryCommandV1,
  readAgentRunHistoryCommandIdV1,
  readAgentRunHistoryCommandProvenanceV1,
} from '@/automationRuntime/agentRunDocumentWitness';
// CR4 Half A — the Instant posture. Every import below is agent-lazy; nothing
// here reaches an eager module, and the canvas seams it uses are the generic,
// agent-agnostic ones Half B landed.
import {
  AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1,
  parseAgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import type { Command } from '@/state/history';
import {
  advanceAgentInstantGrantGenerationV1,
  advanceAgentInstantGrantPlanFenceV1,
  agentInstantGrantAdmitsMutationV1,
  agentInstantGrantAdmitsReadV1,
  agentInstantWindowExhaustedV1,
  spendAgentInstantWindowSlotV1,
  type AgentInstantAdmissionRefusalV1,
  type AgentInstantSessionGrantV1,
} from '@/lib/automation/agent/trust/agentInstantSession';
import { recordAgentTasteVerdictSerializedV2 } from '@/lib/automation/agent/operation/agentTasteLedgerStore';
import {
  AGENT_RUN_LIVE_REWIND_REFUSAL_COPY,
  admitAgentRunLiveRewindStepV1,
  planAgentRunLiveRewindV1,
  settleAgentRunLiveRewindV1,
  type AgentRunLiveRewindMarkV1,
} from '@/lib/automation/agent/run/agentRunLiveRewind';
import { assessProjectSnapshotCapacity } from '@/lib/library/projectDocuments';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { admitAgentInstantWindowV1 } from '@/ui/automation/agentRun/run/agentInstantRestoreCoordinator';
/*
  CR6b — Cut B's copy and mappers live in the agent-lazy bridge, NOT behind the
  `agent-look` root. This import is a value edge from the workspace chunk, and
  pointing it at `look/agentLookCopy.ts` instead would make the whole Look
  feature a static dependency of the workspace — fetched on open rather than on
  a Look gesture, which is the one property the bridge exists to keep.
*/
import {
  AGENT_LOOK_HOTSPOT_REGION_NAME_COPY,
  agentLookHotspotMarksV1,
  agentLookProvenanceMarkerLabel,
  agentLookProvenanceTargetV1,
} from '@/ui/automation/agentRun/run/agentLookEntry';
import {
  AGENT_INSTANT_RUN_HISTORY_BEFORE_FRAME_ID_V1,
  agentInstantRunHistoryFrameMeasurementsV1,
  agentInstantRunHistoryReadingV1,
  AgentInstantRunHistoryFrames,
  type AgentInstantRunHistoryEditV1,
  type AgentInstantRunHistoryEvidenceHalfV1,
} from '@/ui/automation/agentRun/run/AgentInstantRunHistoryFrames';
import type { TransientComparisonCheckpointHandleV1 } from '@/lib/effect/effectComparison';
import { automationTransientBranchActive } from '@/ui/canvas/transientDocumentLifecycle';
import type { ReviewedProcedureExecutionLease } from '@/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspace';
import {
  AGENT_INSTANT_TASTE_MEMORY_UNAVAILABLE_COPY,
  AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY,
  AGENT_INSTANT_EXIT_IMMEDIATE_COPY,
  AGENT_INSTANT_EXIT_IN_FLIGHT_COPY,
  AGENT_INSTANT_WINDOW_KEPT_COPY,
  CHECKPOINT_STATUS_COPY,
  AGENT_RUN_PREVIEW_NEEDS_DOCUMENT_COPY,
  OPERATOR_FEEDBACK_COPY,
  PROPOSAL_PREVIEW_COPY,
  fixedFailureCode,
  localPlannerRefusalExplanation,
  localMutationDetail,
  statusMessage,
} from '@/ui/automation/agentRun/workspace/copy';
import { AgentRunSettingsDisclosure } from '@/ui/automation/agentRun/run/AgentRunSettingsDisclosure';
import { AgentRunReferenceDisclosures, AgentRunWorkspaceHeader } from '@/ui/automation/agentRun/run/AgentRunWorkspaceHeader';
import { presentAgentRunSourceV1 } from '@/ui/automation/agentRun/run/agentRunSourcePresentation';
import {
  admitAgentPresetPlanStepsV1,
  agentPresetPlanActMatchesV1,
  agentPresetPlanReleasedResolutionV1,
  pinAgentPresetPlanEvaluationV1,
  type AgentPresetPlanResolutionV1,
} from '@/ui/automation/agentRun/plan/presetPlanAdmission';
import {
  agentPlanCanvasStagingV1,
} from '@/ui/automation/agentRun/plan/agentPlanCanvasStaging';
import { openProjectHub } from '@/lib/shell/projectHub';
import { useFocusHandoffs } from '@/ui/automation/agentRun/workspace/focusHandoff';
import { useResultExampleSaving } from '@/ui/automation/agentRun/workspace/useResultExampleSaving';
import { scheduleAgentRunProposalRevisionFocus } from '@/ui/automation/agentRun/run/scheduleAgentRunProposalRevisionFocus';
import {
  PendingDecisionNotice,
  usePendingDecisionNotice,
} from '@/ui/automation/agentRun/workspace/PendingDecisionNotice';
import { observedEffectStatesForPolicy } from '@/ui/automation/agentRun/workspace/observedEffectStates';
import {
  OUTCOME_TOOL_MAP,
  proposalOutcomeMemoryPresentationV1,
  proposalOutcomeMemoryQueryV1,
  type ProposalOutcomeMemoryPresentationV1,
} from '@/ui/automation/agentRun/workspace/outcomeProjection';
import {
  proposalConversation,
  proposalParameterDeltas,
  proposalPreviewableRequest,
  proposalReviewDetails,
} from '@/ui/automation/agentRun/proposal/proposalReview';
import {
  appendJournal,
  combinedRawJournal,
  documentMatchesConfirmedMutation,
  latestConfirmedMutation,
  nowRunId,
  statusFenceMatches,
} from '@/ui/automation/agentRun/run/runJournal';
import {
  CANVAS_REPLY_PROPOSED_SCALE_PERCENT_V1,
  agentRunStageNeedsCloseGuard,
  type AgentCanvasReplyFrameId,
  type AgentExecutionOwner,
  type AgentRepairOfferV1,
  type AgentRepairPlanCursorCheckpointV1,
  type AgentRunFocusTarget,
  type AgentRunStage,
  type AgentRunWorkspaceHistoryStore,
  type AgentToolCallProposalV1,
  type CanvasReplyOfferV1,
  type CompanionState,
  type DeferredMilestoneResult,
  type PendingPlanReview,
  type PendingProposalReview,
  type PlanStrengthReleaseV1,
  type PreparedPreview,
  type PreviewTransferState,
  type ProposalDecision,
  type ProposalOptionComparison,
  type ProposalPlanRelation,
  type ProposalReviewDetails,
  type ResultDiffPresentation,
  type TimelineEntry,
  type TimelineOutcome,
} from '@/ui/automation/agentRun/workspace/types';
// IMP15 lane E — provider-free local planner: run source + turn-source dispatch.
import {
  AGENT_BROWSER_PROVIDER_SOURCES_V1,
  AGENT_LOCAL_PLANNER_SOURCE,
  isAgentBrowserProviderSourceV1,
  planLocalTurn,
  resolveAgentRunSourceV1,
  type AgentBrowserProviderSourceV1,
  type AgentRunSourceChoiceV1,
  type AgentRunSourceV1,
} from '@/lib/automation/agent/local/agentLocalPlanner';
/*
  CR7 / ADR 0073 — Circle It. The compile is inert, the capability is minted
  only from an explicit approval of an exact preview, and the coordinator is
  the only thing that can spend it. None of these modules is reachable from a
  provider seat: every entry point takes the LIVE run source and refuses
  anything but the keyless planner.
*/
import {
  executeSelectionScopedAdjustmentV1,
  prepareReviewedRegionCompositeV1,
  type ReviewedRegionCompositePreparationV1,
} from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentExecution';
import {
  mintReviewedRegionAdjustmentCapabilityV1,
  revokeAllReviewedRegionAdjustmentCapabilitiesV1,
} from '@/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability';
import { captureReviewedSelectionAlpha8V1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { CircleItReviewStrip } from '@/ui/automation/agentRun/workspace/CircleItReviewStrip';
import {
  CIRCLE_IT_CHANGED_SELECTION_COPY,
  CIRCLE_IT_TITLE_COPY,
  circleItAppliedAnnouncement,
  circleItPartialResultCopy,
  circleItPlanChipCopy,
} from '@/ui/automation/agentRun/workspace/circleItReviewCopy';
// ADR 0046 — the BYO-key browser provider route. Every import below folds away
// with the __AGENTIC_PROVIDERS__ branch in a non-agentic build.
import {
  AGENT_BROWSER_PROVIDER_FOR_SOURCE_V1,
  browserProviderKeyStoredV1,
  resolveAgentBrowserProviderTransportV1,
  type AgentBrowserProviderTransportV1,
} from '@/ui/automation/agentRun/provider/browserProviderTransport';
import { readStoredProviderListing } from '@/lib/library/providerKeyStore';
import type { ProviderKeyListingStatus } from '@/ui/automation/agentRun/provider/providerKeyControlCopy';
import {
  AGENT_BROWSER_PROVIDER_GRANT_V1,
  digestAgentBrowserProviderGrantDescriptorV1,
  agentBrowserProviderGrantIsCurrentV1,
  mintAgentBrowserProviderGrantV1,
  mintAgentBrowserProviderReviewTokenV1,
  revokeAgentBrowserProviderGrantV1,
  type AgentBrowserProviderGrantDescriptorV1,
} from '@/lib/automation/agent/trust/agentBrowserProviderConsent';
// IMP15 lane A — whole-run rollback (human gesture only).
import {
  deriveAgentRunRollbackLedgerV1,
  planAgentRunRewindV1,
  planAgentRunRollbackV1,
  settleAgentRunRollbackOutcomeV1,
  type AgentRunRollbackMutationV1,
  type AgentRunRollbackOutcomeV1,
  type AgentRunRollbackRefusalCodeV1,
} from '@/lib/automation/agent/run/agentRunRollback';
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
} from '@/ui/automation/agentRun/run/runRollback';
import type { AvailableRunRollbackPlan } from '@/ui/automation/agentRun/run/RunRollbackControl';
// IMP18 lane D — step-level rewind.
import type { RunCheckpointOfferV1 } from '@/ui/automation/agentRun/run/RunCheckpointList';
import {
  agentRunRewindPageSessionIdV1,
  buildAgentRunRewindLedgerV1,
  proveAgentRunRewindLedgerV1,
  truncateAgentRunRewindLedgerV1,
  type AgentRunRewindLedgerV1,
} from '@/lib/automation/agent/run/agentRunRewindLedger';
import {
  EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  MAX_AGENT_RUN_PROCEDURE_LEDGER_ENTRIES,
  recordAcceptedAgentMutationV1,
  type AgentAcceptedMutationLedgerV1,
} from '@/lib/automation/agent/run/agentRunProcedureRecorder';
import { useAgentOperationPolicy } from '@/ui/automation/agentRun/hooks/useAgentOperationPolicy';
import { useAgentRunKeyboard } from '@/ui/automation/agentRun/hooks/useAgentRunKeyboard';
import { useParameterCandidates } from '@/ui/automation/agentRun/hooks/useParameterCandidates';
import { deriveAgentRunWorkspaceStateV1 } from '@/ui/automation/agentRun/run/runDerivedState';
import {
  agentRunReceiptModelFor,
  useAgentRunReceipt,
} from '@/ui/automation/agentRun/hooks/useAgentRunReceipt';
import { useAgentRunReceiptActions } from '@/ui/automation/agentRun/hooks/useAgentRunReceiptActions';
import { useInteractiveRecoveryOutcome } from '@/ui/automation/agentRun/hooks/useInteractiveRecoveryOutcome';
import {
  useInteractiveCheckpointScheduler,
  type InteractiveCheckpointLocator,
  type InteractiveCheckpointRequest,
  type InteractiveCheckpointWriteResult,
} from '@/ui/automation/agentRun/hooks/useInteractiveCheckpointScheduler';
import { InteractiveRecoveryOutcomeNotice } from '@/ui/automation/agentRun/run/InteractiveRecoveryOutcomeNotice';
import { AgentRunPreRunChrome } from '@/ui/automation/agentRun/run/AgentRunPreRunChrome';
// AX2 — the region seam: the ten facts every region reads travel over one
// published run core instead of thirty hand-drilled props.
import {
  AgentRunCoreContext,
  type AgentRunCoreV1,
} from '@/ui/automation/agentRun/run/agentRunCoreContext';
import { AgentRunWorkspaceOverlays } from '@/ui/automation/agentRun/run/AgentRunWorkspaceOverlays';
import { AgentRunIntakeRegion, type AgentOneIntakeV1 } from '@/ui/automation/agentRun/run/AgentRunIntakeRegion';
import type { CaptureLocalRequestComposerOwner } from '@/ui/automation/agentRun/workspace/useLocalRequestComposer';
import { AgentRunStreamRegion } from '@/ui/automation/agentRun/run/AgentRunStreamRegion';
import {
  agentInstantCanvasReplyHostV1,
  AgentRunDecisionRegion,
} from '@/ui/automation/agentRun/run/AgentRunDecisionRegion';
import { deriveAgentPlanPreviewDocumentV1 } from '@/lib/automation/agent/review/agentPlanPreviewDocument';
import { deriveAgentProposalPreviewDocumentV1 } from '@/lib/automation/agent/review/agentProposalPreviewDocument';
import {
  AGENT_CANVAS_REPLY_CLEARED_COPY,
  AGENT_CANVAS_REPLY_FALLBACK_TARGET,
  AGENT_CANVAS_REPLY_FALLBACK_TITLE,
  AGENT_CANVAS_REPLY_VERB_KEEP_COPY,
  AGENT_CANVAS_REPLY_VISUAL_LABEL_COPY,
  AGENT_LOOK_MARKS_PEEK_SUMMARY_COPY,
  AGENT_LOOK_MARKS_READ_COPY,
  AGENT_LOOK_MARKS_READ_TOOLTIP_COPY,
  agentCanvasReplyShownSentenceV1,
  agentPlanStrengthReleasedRowsV1,
} from '@/ui/automation/agentRun/workspace/copy';
import {
  useAgentWorkspacePeek,
  type AgentWorkspaceSheetMode,
} from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import type {
  AgentCanvasReplyFrameGroup,
  AgentCanvasReplyStatus,
} from '@/ui/automation/agentRun/proposal/AgentCanvasReplyControls';
import {
  loadAgentCriticInspectionGroupsV1,
  type CanvasReplyMeasuredFrameV1,
} from '@/ui/automation/agentRun/workspace/CriticFrameVoices';
import {
  AGENT_PROPOSAL_STRENGTH_SOURCE_V1,
  agentProposalStrengthOperationClassV1,
  agentProposalStrengthSourceAdmissibleV1,
  type AgentProposalStrengthBindingV1,
  type AgentProposalStrengthHandoffV1,
  type AgentProposalStrengthPlanCaptureV1,
} from '@/ui/automation/agentRun/proposal/agentProposalStrengthSession';
import {
  consumeAgentProposalStrengthReleaseV1,
  narrowAgentProposalStrengthExpectationV1,
  revokeAgentProposalStrengthReleaseV1,
  type AgentProposalStrengthReleaseV1,
} from '@/lib/automation/agent/trust/agentProposalStrengthRelease';
import { recordAgentTasteStrengthPermilleDurablyV2 } from '@/lib/automation/agent/operation/agentTasteLedgerStore';
import type { DisplayedTransientFrameV1 } from '@/ui/canvas/agent/agentDisplayedTransientFrameInspection';
import type { TransientDocumentPreviewActionResult } from '@/lib/shell/transientDocumentPreview';
import { AgentRunReceiptRegion } from '@/ui/automation/agentRun/run/AgentRunReceiptRegion';
import { AgentRunSettingsRegion } from '@/ui/automation/agentRun/run/AgentRunSettingsRegion';
import { AgentRunHistoryRegion } from '@/ui/automation/agentRun/run/AgentRunHistoryRegion';
import { useAgentRunHistoryRetention } from '@/ui/automation/agentRun/run/useAgentRunHistoryRetention';
import { AGENT_RUN_HISTORY_RETENTION_FAILURE_COPY } from '@/ui/automation/agentRun/run/agentRunHistoryRetentionCopy';
import { AgentRunAuxiliaryRegions } from '@/ui/automation/agentRun/run/AgentRunAuxiliaryRegions';
import { AGENT_INSTANT_READ_TOOLS_V1 } from '@/ui/automation/agentRun/run/agentInstantReadTools';
import { useAgentPlanReviewCandidate } from '@/ui/automation/agentRun/plan/useAgentPlanReviewCandidate';
import type { AgentApprovedPlanReviewV1 } from '@/ui/automation/agentRun/plan/agentPlanReviewCandidate';
import { exactAgentPlanReviewRequiredV1, advanceAgentPlanReviewV1, tightenAgentRunPlanEvaluationV1 } from '@/ui/automation/agentRun/plan/planPostureFilter';
import { restoreAgentRepairPlanCursorV1 } from '@/ui/automation/agentRun/run/agentRepairPlanCursor';
import {
  AGENT_AUTOPILOT_OPERATIONAL_BUDGET,
  type AutopilotTaskFacts,
  type AutopilotTaskMetrics,
} from '@/ui/automation/agentRun/run/agentRunAutopilotTask';
import {
  agentRunFirstPreviewPreparedV1,
  markAgentRunFirstPreviewPreparedV1,
  resetAgentRunPrepareTeachingSessionState,
} from '@/ui/automation/agentRun/run/agentRunPrepareTeaching';
import { canvasReplyMeasurementIsLiveV1 } from '@/ui/automation/agentRun/run/canvasReplyMeasurement';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Module contracts and test seams              — Provider loading, the contracts re-exported from workspace/types.ts and run/, and injectable seams define one closed runtime boundary.
//   2. Component state and authority ref belt       — Coupled run state and live authority refs must share one lifecycle.
//   3. Lifecycle, focus, and authority bridges      — Effects reconcile mounted UI, focus, and revocation around the same run state.
//   4. Exact preview preparation                    — Preview builders bind reviewed inputs to the current document and revision.
//   5. Proposal execution and mutation fencing      — Checked execution, operation tokens, and stale-result guards form one mutation boundary.
//   6. Serial run orchestration                     — Step scheduling, cancellation, budgets, and receipts share one ordered run machine.
//   7. Run controls and derived presentation state  — Visible actions and labels derive from the same current-run facts.
//   8. Result review, repair, variants, and deferred results — Outcome decisions and repairs close the same review loop.
//   9. Interactive checkpointing, parking, and recovery — Pause, park, and resume mechanisms preserve one run’s recoverable state.
//  10. Settings projection                         — Persisted options are projected into the same run configuration.
//  11. Rewind and whole-run rollback                — Human-only rollback controls consume the workspace’s checkpoint ledger.
//  12. Keyboard routing, run-core context, and region mounts — Final composition wires shortcuts, context, overlays, and extracted regions.
// Search for "── N." to jump. Readers that parse this file as text: src/ui/automation/agentRun/workspace/copy.checkpoint.policy.test.ts, src/ui/automation/shared/qr1ExhaustiveDeps.behavior.test.ts, src/lib/automation/agent/run/agentRunRollback.test.ts, src/ui/automation/agentRun/AgentRunWorkspace.regions.test.ts, src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts, src/lib/automation/agent/trust/agentAutopilotTaskGrant.authority.test.ts.
// 2026-09-16 (ADR 0068 §2 addendum): §1's types, its two pure functions, its session flag and
// its three constants are now workspace/types.ts and five run/ modules, re-exported above under
// the same names. A chmod-000 probe of this file failed 38 suites — 26 read it as text, 12 import
// it — where source-pins named 13, so run the probe before moving anything else out. The line
// numbers ADRs and lane specs cite for this file are unchanged above :62 and move up by 220
// below the component, which now opens at :731 rather than :951; nothing was renumbered.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Module contracts and test seams ──

/**
 * The browser may only import the route-bearing companion client in an
 * explicitly enabled dev server. This branch is compile-time-folded from
 * production builds, leaving the shipped local planner with no provider path.
 */
const loadAgentCompanion = __LOCAL_AI_COMPANION__
  ? () => import('@/lib/automation/provider/agentCompanion')
  : null;

/**
 * The module-scope contracts this workspace publishes, from their own homes.
 *
 * SHAPE2 lane C (2026-09-16) moved them under `workspace/` and `run/`: ADR 0068
 * §4.4 admits module scope outright, and the regions extracted from this file
 * already imported most of these names from it. Re-exported here under exactly
 * the names their importers take, so no importer changed and this module stays
 * the one published surface. The compile-time provider branches, the test seam
 * below, and everything inside the component stay where they are.
 */
export type {
  AgentRepairOfferV1,
  AgentRepairPlanCursorCheckpointV1,
  AgentRunFocusTarget,
  AgentRunWorkspaceHistoryStore,
  PendingPlanReview,
  PlanStrengthReleaseV1,
  ProposalOptionComparison,
} from '@/ui/automation/agentRun/workspace/types';
export {
  canvasReplyMeasurementIsLiveV1,
  resetAgentRunPrepareTeachingSessionState,
  restoreAgentRepairPlanCursorV1,
};

// jsdom fixtures explicitly pass `executionAvailable` while lacking Web
// Locks. Keep their checkpoint/content proof real, but replace only the lock
// transport in test artifacts. Vite folds this branch out of shipped builds.
const TEST_ONLY_AGENT_REPAIR_EXECUTION_GATE:
  | Pick<AutomationExecutionGate, 'runExclusive'>
  | undefined =
  import.meta.env.MODE === 'test'
    ? Object.freeze({
        runExclusive: async <T,>(work: () => Promise<T> | T): Promise<T> =>
          work(),
      })
    : undefined;

/**
 * The two status codes that stand for an explicit human Keep verdict.
 *
 * One list, two readers: the CR9b kept-canary witness below is derived from
 * it, and the mount route probe refuses to overwrite a code in it. They must
 * agree — a probe that could still clobber one of these codes would revoke the
 * witness by an event ADR 0075 Decision 3 does not list.
 */
const KEPT_CANARY_STATUS_CODES_V1: readonly string[] = Object.freeze([
  'result-kept',
  'instant-window-kept',
]);

function isKeptCanaryStatusCodeV1(code: string): boolean {
  return KEPT_CANARY_STATUS_CODES_V1.includes(code);
}

// ── 2. Component state and authority ref belt ──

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
  recipientActive = true,
  onViewAutopilotOutput,
}: {
  executionAvailable: boolean;
  /** A hidden legacy recipient retains its pending draft without taking composer focus. */
  recipientActive?: boolean;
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
   * 8 px padding, for a workspace hosted inside another panel's body.
   * `workspace` is the dedicated full-height agent column, where that frame
   * would be a second border drawn just inside the column's own — so the root
   * goes flush and each region supplies its own 16 px padding instead.
   *
   * Presentation only. Nothing about what the workspace does, gates, or grants
   * reads this prop.
   */
  presentation?: 'boxed' | 'workspace';
  /** Reveals the already active output through the host's ordinary close path. */
  onViewAutopilotOutput?: () => void;
}) {
  const procedureRunPresentation = useReviewedProcedureV3RunPresentation();
  const procedureRecoveryBlocksAcquisition =
    procedureRunPresentation.phase !== 'idle';
  const actions = useCanvasActions();
  const runtime = useAutomationRuntime();
  const currentDocument = useEditorStore((state) => state.document);
  const retentionStore = historyStore ?? defaultAgentRunHistoryStore();
  const {
    beginRun: beginHistoryRetentionRun,
    beginOutputPublication: beginHistoryRetentionPublication,
    captureAttempt: captureHistoryRetentionAttempt,
    finishOutputPublication: finishHistoryRetentionPublication,
    observeAppend: observeHistoryRetentionAppend,
    observeReplacement: observeHistoryRetentionReplacement,
    retire: retireHistoryRetention,
    retentionFailed,
  } = useAgentRunHistoryRetention(retentionStore);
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
  const [browserProviderKeyListing, setBrowserProviderKeyListing] = useState<
    Readonly<{
      listingStatus: ProviderKeyListingStatus;
      storedSources: readonly AgentBrowserProviderSourceV1[];
    }>
  >(() => ({ listingStatus: 'checking', storedSources: [] }));
  const browserProviderKeyListingGenerationRef = useRef(0);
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
  const draftSourceIdRef = useRef<string | null>(currentDocument?.id ?? null);
  const unboundDraftAdoptedRef = useRef(draftSourceIdRef.current !== null &&
    readUnsubmittedGoal(draftSourceIdRef.current) === null && readUnsubmittedGoal(null) !== null);
  const [goal, setGoal] = useState(() => readUnsubmittedGoal(draftSourceIdRef.current) ??
    (unboundDraftAdoptedRef.current ? readUnsubmittedGoal(null) : null) ?? '');
  const goalRef = useRef(goal);
  goalRef.current = goal;
  const acceptedGoalRef = useRef<Readonly<{ generation: object; text: string }>>(
    Object.freeze({ generation: Object.freeze({}), text: goal }),
  );
  const localRequestBridgeRef = useRef<{
    sourceGeneration: number;
    lifetime: object | null;
    write: ((next: string) => boolean) | null;
  }>({ sourceGeneration: 0, lifetime: null, write: null });
  const recoveryGoalOwnerRef = useRef<object | null>(null);
  const pendingRecoveryGoalRef = useRef<Readonly<{
    isCurrent: () => boolean;
    text: string;
  }> | null>(null);
  const [pendingRecoveryGoal, setPendingRecoveryGoal] = useState<Readonly<{
    isCurrent: () => boolean;
    text: string;
  }> | null>(null);
  const recoveryGoalFocusGatesRef = useRef({
    editable: false,
    recipientActive,
  });
  const unfinishedGoalRef = useRef(goal.trim().length > 0);
  useEffect(() => {
    if (unboundDraftAdoptedRef.current) clearUnsubmittedGoal(null);
  }, []);
  /**
   * ADR 0087 admission is deliberately separate from the runner controller.
   * The controller exists before native-output preparation begins, so Stop can
   * cancel the lazy copy operation as well as a later provider request.
   */
  const autopilotAdmissionControllerRef = useRef<AbortController | null>(null);
  const autopilotOutputRef = useRef<EditorDocument | null>(null);
  // Shared across workspace mounts; this lease contains no execution authority.
  const autopilotPreparationCount = useAgentWorkspaceStore(state => state.autopilotPreparationCount);
  const autopilotDeadlineRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Mode is a task posture, never inferred from a prepared ordinary preview. */
  const autopilotTaskRef = useRef<{
    readonly epoch: number;
    readonly startedAt: number;
    readonly runId: string;
    readonly route: AgentAutopilotResolvedRouteV1;
    readonly providerKind: typeof providerTransportKind;
    readonly hostedTransport: typeof hostedTransportRef.current;
    readonly metrics: AutopilotTaskMetrics;
    readonly goal: string;
    readonly source: EditorDocument | null;
    readonly output: EditorDocument;
    readonly runSource: AgentRunSourceV1;
    readonly providerRecipient: string | null;
    readonly operationPolicySnapshot: Readonly<{ policy: NonNullable<typeof operationPolicyRef.current> }>;
    readonly outputReceipt: unknown;
    readonly outputTabId: string;
    readonly sourceTabId: string | null;
    grant: AgentAutopilotTaskGrantV1 | null;
    initialPreviewStarted: boolean;
  } | null>(null);
  const autopilotExecutionEpochRef = useRef(0);
  const autopilotSettledEpochRef = useRef<number | null>(null);
  const autopilotFactsRef = useRef<AutopilotTaskFacts | null>(null);
  const [autopilotDispatchPending, setAutopilotDispatchPending] = useState(false);
  const [autopilotRun, setAutopilotRun] = useState<AutopilotRunStateV1>({ kind: 'idle' });
  const [autopilotDisclosure, setAutopilotDisclosure] = useState<AutopilotAvailabilityV1 | null>(null);
  /** Ends every task lease before presenting a terminal result. */
  const settleAutopilot = useCallback((outcome: Extract<AutopilotRunStateV1, { kind: 'terminal' }>['outcome'], expectedEpoch = autopilotExecutionEpochRef.current) => {
    const epoch = expectedEpoch;
    if (epoch !== autopilotExecutionEpochRef.current) return;
    if (autopilotSettledEpochRef.current === epoch) return;
    if (autopilotTaskRef.current === null && autopilotAdmissionControllerRef.current === null) return;
    autopilotSettledEpochRef.current = epoch;
    const outputAvailable = autopilotOutputRef.current !== null;
    const facts = autopilotFactsRef.current;
    const task = autopilotTaskRef.current;
    // A provider completion microtask can beat an overdue timer. The absolute
    // task ceiling still wins over a late finish; Stop and uncertain evidence
    // keep their factual precedence.
    if (outcome !== 'stopped' && outcome !== 'uncertain' && facts?.epoch === epoch &&
      now() >= facts.startedAt + AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1) outcome = 'budget';
    if ((outcome === 'created' || outcome === 'partial') && (!outputAvailable || !facts || facts.metrics.effectiveMutations === 0)) outcome = 'unsupported';
    if (facts?.epoch === epoch) {
      const budget = agentAutopilotTaskGrantBudgetV1(task?.grant, now());
      const metrics = { ...facts.metrics };
      const elapsedMs = Math.min(AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1, Math.max(0, Math.floor(now() - facts.startedAt)));
      const mutationAttempts = budget ? AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1 - budget.remainingMutations : 0;
      const endedAt = now();
      const retentionOwner = captureHistoryRetentionAttempt(facts.runId, retentionStore);
      facts.settlement.settle((outputDocumentId, publicationUncertain) => {
      const terminalOutcome = publicationUncertain ? 'uncertain' : outcome;
      const autopilot = projectAgentAutopilotSettlementV1({
        version: AGENT_AUTOPILOT_SETTLEMENT_VERSION_V1, authorizationBasis: AGENT_AUTOPILOT_AUTHORIZATION_BASIS_V1,
        outcome: terminalOutcome, outputDocumentId,
        finalEvidence: terminalOutcome === 'uncertain' ? 'none' : terminalOutcome === 'created' ? 'completed-verified' : metrics.effectiveMutations > 0 ? 'edit-checkpoint' : 'none',
        counts: { elapsedMs, mutationAttempts, provenMutationSuccesses: metrics.successes,
          providerRequestsObserved: metrics.pendingProvider ? null : metrics.providerObserved,
          providerRequestsUpperBound: metrics.providerUpper, turns: metrics.turns, visualObservations: metrics.visuals },
      });
      if (autopilot) {
        const status = 'autopilot-' + terminalOutcome;
        const telemetry = createAgentRunTelemetry({ now, budget: AGENT_AUTOPILOT_OPERATIONAL_BUDGET }).summary();
        const entry = {
          id: facts.runId, endedAt, terminalStatus: status, goalText: '', autopilot,
          receipt: {
            version: 'agent-run-receipt-v1' as const, model: facts.route.model, profile: AGENT_RUN_PROFILE,
            budget: AGENT_AUTOPILOT_OPERATIONAL_BUDGET,
            counts: { turns: metrics.turns, provenMutations: 0, mutationAuthorityConsumed: mutationAttempts, visualObservations: metrics.visuals, attemptsReverted: 0, mutationAuthorityRefunded: 0 },
            terminal: { stage: 'finished' as const, status }, journal: [], inspections: [],
          },
          telemetry: { ...telemetry, elapsedMs, turns: { used: metrics.turns, cap: 24 }, mutationAuthority: { used: mutationAttempts, cap: 8 }, provenMutations: metrics.successes, visualObservations: { used: metrics.visuals, cap: 12 } },
        };
        void observeHistoryRetentionAppend(retentionOwner, () => retentionStore.append(entry));
      }
      });
    }
    historyPersistRef.current.persisted = true;
    autopilotFactsRef.current = null;
    revokeAgentAutopilotTaskGrantV1(autopilotTaskRef.current?.grant);
    revokeAgentBrowserProviderGrantV1(runBrowserGrantRef.current);
    runBrowserGrantRef.current = null;
    runBrowserTransportRef.current = null;
    runHostedTransportRef.current = null;
    runProviderTransportKindRef.current = null;
    controllerRef.current?.abort();
    autopilotExecutionEpochRef.current += 1;
    autopilotAdmissionControllerRef.current?.abort();
    autopilotAdmissionControllerRef.current = null;
    if (autopilotDeadlineRef.current !== null) clearTimeout(autopilotDeadlineRef.current);
    autopilotDeadlineRef.current = null;
    autopilotTaskRef.current = null;
    autopilotOutputRef.current = null;
    runIdRef.current = null;
    runGoalRef.current = null;
    runDocumentRef.current = null;
    runBindingsRef.current = null;
    activeRunBudgetRef.current = AGENT_AUTOPILOT_OPERATIONAL_BUDGET;
    setActiveRunBudget(AGENT_AUTOPILOT_OPERATIONAL_BUDGET);
    setVisuals(0);
    setAutopilotDispatchPending(false);
    setAutopilotRun(outputAvailable && (outcome === 'created' || outcome === 'partial')
      ? { kind: 'terminal', outcome, outputAvailable: true }
      : { kind: 'terminal', outcome: outcome === 'created' || outcome === 'partial' ? 'unsupported' : outcome, outputAvailable });
  }, [captureHistoryRetentionAttempt, now, observeHistoryRetentionAppend, retentionStore]);
  useEffect(() => {
    setAgentWorkspaceComposerOccupied(goal.trim().length > 0);
  }, [goal]);
  useEffect(() => () => setAgentWorkspaceComposerOccupied(false), []);
  const [preview, setPreview] = useState<PreparedPreview | null>(null);
  const [previewTransferState, setPreviewTransferState] =
    useState<PreviewTransferState>('awaiting-consent');
  const [previewPreparationActive, setPreviewPreparationActive] = useState(false);
  const [consented, setConsented] = useState(false);
  // IMP15 lane E — run source. The identical pipeline (validation, review,
  // preview, execution, checkpoint, witness, telemetry, receipt, history)
  // runs either from the Gemini companion or from the deterministic local
  // planner; the source is locked per run and never switches mid-run.
  const [runSourceChoice, setRunSourceChoice] =
    useState<AgentRunSourceChoiceV1>('auto');
  /*
    CR8c-wire — the editor coach's one eligibility fact, published from the
    only place that knows it (north-star §11.37, CR8 §2.1 constraint 1).

    THE EXPRESSION IS THE LITERAL CHOICE, NOT A RESOLVED SOURCE. The rule the
    Guard is bound to is "the session retains an EXPLICITLY SELECTED literal
    `runSource === 'local-planner'`", and it forbids inferring keyless from a
    missing key, an absent companion, a transport failure, or a default. Three
    nearby expressions would each have broken that:

      · `effectiveRunSource === 'local-planner'` resolves `'auto'` through
        `resolveAgentRunSourceV1`, so it reads an unanswered probe or a build
        with no provider compiled in as a keyless CHOICE — the default and the
        absent companion, both named in the rule;
      · `instantAvailability !== null` is cr4's PROVEN-keyless seat, and proves
        something else: that no provider transport exists in this session. It
        is the right gate for offering a keyless posture and the wrong one for
        a fact about what the operator selected, and it additionally carries
        policy and Library conditions the coach has no business reading;
      · `runSourceRef.current` is the LIVE RUN's locked source. The Guard
        speaks about a hand edit made outside any run, so a value that only
        exists once a run has started cannot be its predicate.

    IT GRANTS NOTHING, AND IT LEAVES WITH THE WORKSPACE. The published boolean
    can only make a local, advisory, measurement-only line appear on the
    canvas; the seam it writes to holds no callback and no authority, and it is
    session state that is never persisted or serialised. The cleanup publishes
    `false`, so closing the workspace, unmounting it, or moving to any provider
    source removes the coach.

    WHY `useLayoutEffect`. §3.4 requires that clearing or changing the source
    "synchronously restores any preview and removes the line before provider UI
    mounts". A passive effect runs after paint, which would leave one painted
    frame carrying a provider intake and a keyless coach together; a layout
    effect publishes inside the same commit, so the canvas re-renders before
    the browser paints the new source.
  */
  useLayoutEffect(() => {
    publishEditorCoachKeylessSessionV1(runSourceChoice === 'local-planner');
    return () => { publishEditorCoachKeylessSessionV1(false); };
  }, [runSourceChoice]);
  const [runSourceLive, setRunSourceLive] = useState<AgentRunSourceV1>(
    localAiCompanionEnabled ? 'gemini' : 'local-planner',
  );
  const [localPlannerIntent, setLocalPlannerIntent] = useState<string | null>(
    null,
  );
  const [localPlannerNotice, setLocalPlannerNotice] = useState<string | null>(
    null,
  );
  /*
    CR5a — the refusal fan's local presentation wrapper (ADR 0071 decision 1).

    It is constructed ONLY from a finished keyless refusal whose reason is one
    of the two eligible codes, it nests the planner's exact refusal object
    rather than replacing it, and it carries a literal
    `executionAuthority: 'none'`. It is session state and nothing else: it never
    enters a request, a proposal, a receipt, a checkpoint, a saved run, or a
    durable job, and every path that clears the refusal notice clears it too.
  */
  const [fanPresentation, setFanPresentation] =
    useState<AgentFanRefusalPresentationV1 | null>(null);
  const dismissFan = useCallback(() => { setFanPresentation(null); }, []);
  const fanMount = useMemo<AgentFanMountV1 | null>(
    () => (fanPresentation === null
      ? null
      : Object.freeze({ onDismiss: dismissFan, presentation: fanPresentation })),
    [dismissFan, fanPresentation],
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
    () => !agentRunFirstPreviewPreparedV1(),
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
  const {
    begin: beginProposalFeedbackDraft,
    substitute: substituteProposalFeedbackDraft,
    retire: retireProposalFeedbackDraft,
    bind: bindProposalFeedbackDraft,
  } = useProposalFeedbackDraft();
  /**
   * CR7 — the one reviewed-region composite awaiting its exact preview.
   *
   * It is a *review*, not an approval: it carries the inert plan, the captured
   * region, and the two documents the preview is derived from, and nothing in
   * it can execute. Only `applyCircleItReview` below mints a capability, and
   * only from the strip's one labelled press.
   */
  const [circleItReview, setCircleItReview] =
    useState<ReviewedRegionCompositePreparationV1 | null>(null);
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
  /**
   * CR4-window § 11.24 — the acknowledgement of a decision the OPERATOR made,
   * on a live region the background auto-save never writes.
   *
   * `checkpointStatus` was one `role="status"` line multiplexing two purposes:
   * decision acknowledgements, and the recovery-checkpoint chatter. Because
   * every Keep ends with `addTimeline(...)` and `timeline.length` is a
   * dependency of the safe-boundary auto-checkpoint effect, Keep's own receipt
   * re-fired the save that overwrote Keep's own sentence about 20 ms later —
   * measured in a Playwright trace, and leaving "…nothing in your document
   * changed" standing directly after agent edits were settled. The one
   * settlement control in the product produced no durable confirmation.
   *
   * ADR 0023's rule is one live region per purpose, so the fix is a second
   * region rather than a race between two writers of one. Nothing but an
   * explicit decision writes here, and the auto-save cannot reach it at all.
   */
  const [decisionStatus, setDecisionStatus] = useState<string | null>(null);
  const [stage, setStageState] = useState<AgentRunStage>('idle');
  /** Mirror for callbacks that must read the live stage outside render. */
  const stageRef = useRef<AgentRunStage>('idle');
  /**
   * Stable `useCallback([])` identity over a ref plus a state setter; still
   * listed in every dependency array below so exhaustive-deps stays satisfiable.
   */
  const setStage = useCallback((next: AgentRunStage) => {
    // ADR 0046: arming acknowledges spending a stored browser-provider key on
    // one run only. A terminal transition withdraws that acknowledgement so a
    // later run cannot silently mint a fresh grant from the earlier gesture.
    if (
      (next === 'finished' || next === 'stopped') &&
      browserProviderArmedRef.current
    ) {
      browserProviderArmedRef.current = false;
      setBrowserProviderArmed(false);
    }
    stageRef.current = next;
    setStageState(next);
  }, []);
  const [continuationSeed, setContinuationSeed] =
    useState<AgentRunContinuationSeedV1 | null>(null);
  /**
   * AX19 — the delegation-posture carry beside the seed: prior run source and
   * composed provider identity, the plan-mode gesture, the ADR 0024 remainder
   * (display-only), and the AX6 Assignment link. Local-only; it never reaches
   * a request, and it never carries a preview, a generation, or a consent —
   * every segment prepares its own exact preview and takes its own consent.
   */
  const [segmentHandoff, setSegmentHandoff] =
    useState<AgentSegmentHandoffV1 | null>(null);
  const [statusCode, setStatusCode] = useState('checking-companion');
  const [timeline, setTimeline] = useState<readonly TimelineEntry[]>([]);
  const [turns, setTurns] = useState(0);
  const [mutations, setMutations] = useState(0);
  const [visuals, setVisuals] = useState(0);
  const [handoffProjectId, setHandoffProjectId] = useState('');
  const [handoffBusy, setHandoffBusy] = useState(false);
  /*
   * OAS M2 (ADR 0088) — the region pause. A spatial goal used to end an
   * Autopilot run `unsupported`; it now pauses the run in place. The pause
   * holds no counter, grant or limit of its own, so the run's identity, its
   * 24 / 2 / 8 / 12 ceilings and its task grant are the same objects before
   * and after it. The one-use mask capability the pause needs is minted and
   * consumed inside the satellite through the reviewed-mask canvas actions,
   * beside the grant and never widening it.
   */
  const regionPause = useRegionPause({
    onCancelled: () => {
      // Never silent, and never a settlement: the run is put back exactly
      // where the spatial goal found it — paused, with its identity, counters
      // and grant — and the person's own Stop control remains the only thing
      // that can end it. A pre-run Mark has no run to put back.
      if (regionPauseHostRef.current === 'run') setStage('paused');
      addTimeline('local-region-review-cancelled', 'skipped');
    },
    onSettled: () => {
      addTimeline('local-region-review-settled', 'ok');
      /*
       * OAS M4 (decision 9, rung C) — a pause settled with NO run live is the
       * pre-run Mark, and the one fact it leaves behind is this flag. Nothing
       * is minted here: the rung it declares is minted by Make It, at the one
       * site, from the derivation that reads it. A cancelled pause never
       * reaches this callback, so cancelling leaves nothing behind either.
       *
       * OAS M4c (ruling 5b) — a REVIEWED run pauses here too, with no task
       * grant live. Its settlement marks nothing: the regions were treated
       * inside the pause through the reviewed-mask canvas actions, and the
       * run stays `paused` where the spatial goal left it, so the person's
       * own Review & Continue and Stop remain the only ways on.
       */
      if (autopilotTaskRef.current === null) {
        if (regionPauseHostRef.current === 'pre-run') setRegionMarked(true);
        return;
      }
      // The pause consumed no turn, so the run resumes on the turn it paused
      // on, through the same dispatch flag Autopilot's own pause re-arms.
      setAutopilotDispatchPending(true);
    },
  });
  const [regionPauseProject, setRegionPauseProject] =
    useState<RegionPauseTarget | null>(null);
  /*
   * OAS M3 (ADR 0088) — the steps pause. Rung D of the consent ladder: the
   * person supplies a step list beside the prompt, the intake declares
   * `checked-local` at the single grant-minting site, and the run pauses on
   * the unchanged V3 runner instead of asking a model. The pause holds no
   * counter, grant or limit of its own, so the run's identity, its
   * 24 / 2 / 8 / 12 ceilings and its task grant are the same objects before
   * and after it. The one-use activation the runner needs is minted and
   * consumed inside it by the exact preview, beside the grant and never
   * widening it (ADR 0088 invariant 1).
   */
  const stepsPause = useStepsPause({
    onCancelled: () => {
      // Never silent, and never a settlement: the run is put back exactly
      // where the intake found it — paused, with its identity, counters and
      // grant — and the person's own Stop control remains the only thing that
      // can end it. Re-opening Steps continues the same run.
      setStage('paused');
      addTimeline('procedure-steps-review-cancelled', 'skipped');
    },
    // Reached only from the V3 runner's own terminal-outcome proof, and only
    // for a proof that states a complete, proven, human-accepted outcome: the
    // pause refuses every other proof and renders no control that could stand
    // in for one (ADR 0087 — none of the seven terminals is dressable as
    // success; ADR 0088 invariant 1 — authority stays with the runner).
    onSettled: () => {
      addTimeline('procedure-steps-review-settled', 'ok');
      // A `checked-local` run has no model turn to resume into (ADR 0088
      // invariant 1), so an observed terminal outcome ends the run rather than
      // arming the dispatch flag. See `useStepsPause`'s resume documentation.
      const task = autopilotTaskRef.current;
      if (task !== null) settleAutopilot('created', task.epoch);
    },
  });
  /**
   * What the person supplied beside the prompt, as ADR 0088 § Decision puts
   * it. The shell reports its own admission; nothing else may write this, and
   * the only reader is the `proofRule` argument at the single minting site.
   */
  const stepsAdmissionRef = useRef<ReviewedProcedureAdmissionV1 | null>(null);
  const [stepsIntakeOpen, setStepsIntakeOpen] = useState(false);
  /*
   * ── OAS M4 (ADR 0088, root's decisions 7–9 and 16) — the one intake ───────
   *
   * Three facts about what the person supplied beside the ONE prompt, and the
   * two latches the intake needs while a task is being admitted. Each is
   * render state because the seat's label, the disclosure's Output line and
   * the blocker sentence are all derived from them on every render.
   *
   * `stepsAdmission` mirrors `stepsAdmissionRef` deliberately: the ref is
   * what the minting site reads synchronously at the moment of the mint, and
   * state is what the render reads. One writer sets both in the same
   * statement, so the V3 settlement capability cannot disagree — and neither
   * is durable trust memory (decision 8: the pace is session-only and never
   * reaches `agentTrustPolicy.ts`).
   */
  const [stepsAdmission, setStepsAdmission] = useState<ReviewedProcedureAdmissionV1 | null>(null);
  const [regionMarked, setRegionMarked] = useState(false);
  const [intakePace, setIntakePace] = useState<AgentIntakePaceV1>(
    AGENT_INTAKE_DEFAULT_PACE_V1,
  );
  /**
   * ADR 0013 Plan Mode, as OAS M6 (decision 18) has it: a POSITION of the one
   * pace, never a checkbox beside it. `planModeArmed` grants nothing on its
   * own; with it off, a plan proposal is refused with a coded reason before
   * any review surface exists. The plan state itself is in-tab only and
   * scoped to one document and one run, so a stale plan fails
   * `agentRunPlanIsLiveV1` the moment the run identity is re-minted — there
   * is deliberately no separate teardown path to keep in sync. The ref is
   * what the dispatch loop reads between awaits; `choosePace` and the
   * segment handoff are its only writers, in the same statement as the pace.
   */
  const planModeArmed = agentIntakePlanArmedV1(intakePace);
  const planModeArmedRef = useRef(false);
  /** One gesture, one submission, held from the press until admission settles. */
  const [autopilotSubmitting, setAutopilotSubmitting] = useState(false);
  const [autopilotAdmissionFailed, setAutopilotAdmissionFailed] =
    useState(false);
  /**
   * The rung this task's grant DECLARED, frozen by the same expression that
   * mints the grant. The opaque grant token has no readable field, so the
   * intake fence reads this; nothing else writes it.
   */
  const autopilotProofRuleRef = useRef<AgentAutopilotProofRuleV1 | null>(null);
  /*
   * The opener is declared beside the other handoffs, far below the run
   * controllers that call it. Reaching it through a ref keeps those
   * controllers' dependency arrays unchanged, and a ref read cannot make the
   * pause a render input.
   */
  const openStepsPauseRef = useRef<
    ((goal: string) => AgentRunStepsIntakeOutcomeV1) | null
  >(null);
  /*
   * The opener is declared beside the other Library handoffs, far below the
   * run controllers that call it. Reaching it through a ref keeps those
   * controllers' dependency arrays — which `qr1ExhaustiveDeps.behavior.test.ts`
   * pins — unchanged, and a ref read cannot make the pause a render input.
   */
  const openRegionPauseRef = useRef<
    ((host: RegionPauseHostV1, isCurrent?: () => boolean) => Promise<boolean>) | null
  >(null);
  const pendingPreRunRegionPauseRef = useRef<{
    document: EditorDocument;
    retired: boolean;
  } | null>(null);
  /**
   * OAS M4c (ruling 5b) — who opened the pause. `'pre-run'` is M4's Mark with
   * no run live; `'run'` is a spatial goal met inside a live run, reviewed or
   * task. The settlement and cancel callbacks read it to tell the two apart,
   * because both have no task grant when the run is reviewed.
   */
  const regionPauseHostRef = useRef<RegionPauseHostV1>('pre-run');
  const [rendererRecoveryRequired, setRendererRecoveryRequired] =
    useState(false);
  const [capabilityBrowserOpen, setCapabilityBrowserOpen] = useState(false);
  const [operationPolicyOpen, setOperationPolicyOpen] = useState(false);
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
  const pendingInstantAuditionControllerRef = useRef<AbortController | null>(null);
  const retirePendingInstantAudition = useCallback(() => {
    const pending = pendingInstantAuditionControllerRef.current;
    pendingInstantAuditionControllerRef.current = null;
    pending?.abort();
  }, []);
  const commonRunAdmissionRef = useRef<{ pending: boolean } | null>(null);
  /** Mirrors deferredResults for the serial async run loop. */
  const deferredResultsRef = useRef<readonly DeferredMilestoneResult[]>([]);
  /** ADR 0010 session allowlist state mirrored from the trust dial. */
  const allowlistStateRef = useRef<AgentOperationAllowlistStateV1 | null>(null);

  /* ── CR4 Half A — the Instant window (ADR 0070) ──────────────────────────
   *
   * OAS M6 (decision 18): there is no posture state any more. Instant is what
   * the one pace's "Don't stop" position means on the proven keyless seat
   * (`agentIntakeEntryV1(proofRule, route) === 'instant-run'`), Make It begins
   * admission, and every revocation below hands the pace to "Review each
   * edit" — the position the retired "Ask before each edit" radio named.
   * Nothing persisted activates Instant: there is no codec, no storage key,
   * and no graduation path, so a reload opens with no window by construction.
   *
   * The grant lives in a ref because the dispatch loop reads it between
   * awaits, and in state because the intake renders from it; the ref is the
   * authority and the state is the picture of it.
   * ──────────────────────────────────────────────────────────────────────── */
  const [instantAdmitting, setInstantAdmitting] = useState(false);
  const [instantRefusal, setInstantRefusal] =
    useState<AgentInstantAdmissionRefusalV1 | null>(null);
  const [instantGrant, setInstantGrant] = useState<AgentInstantSessionGrantV1 | null>(null);
  const instantGrantRef = useRef<AgentInstantSessionGrantV1 | null>(null);
  /** Owns this admission's first internal preview preparation until it settles or retires. */
  const instantPreparationOwnerRef = useRef<AgentInstantSessionGrantV1 | null>(null);
  /** Bumped by every cancellation, so a late admission can see it is stale. */
  const instantAdmissionEpochRef = useRef(0);
  const instantParentSessionIdRef = useRef<string | null>(null);
  const instantWindowIndexRef = useRef(0);
  const instantCheckpointIndexRef = useRef(0);
  /**
   * The child run id this grant is bound to, latched at FIRST use.
   *
   * Admission happens before `run()` mints the run id, so the grant cannot
   * carry it. Latching it at the first proposal and requiring equality for
   * every later one is what actually answers the question the fence exists
   * to answer: is this still the same child run the operator admitted?
   */
  const instantChildRunIdRef = useRef<string | null>(null);
  /**
   * CR4-restore § 11.25 — the Library version this window's admission already
   * minted, and the one run id allowed to claim it.
   *
   * ADR 0070 decision 3 says exactly one editable version per run. § 3.3's
   * awaited coordinator writes it before any unreviewed edit; AX21's ordinary
   * per-run-id trigger then wrote a second for the same run, spending two of
   * five capacity slots. The trigger now adopts this one instead — but it fires
   * at stage `requesting`, AFTER `run()` mints the run id and BEFORE the first
   * proposal latches `instantChildRunIdRef`, so neither the grant's own
   * `childRunId` nor that latch can answer "is this that run?" at the moment
   * the question is asked. The FIRST run id to ask while the window is live
   * claims the proof; every other id is refused it and mints its own.
   */
  const instantAdmissionRestoreRef = useRef<{
    readonly point: AgentRunRestorePointV1;
    claimedByRunId: string | null;
  } | null>(null);
  /**
   * CR4-window — whether the LAST proposal decided was one this window
   * admitted, written by `instantWindowAdmitsProposal` and read by
   * `markInstantCommand` at the commit boundary.
   *
   * The two run several awaits apart, across the executor's commit, and the
   * document generation the admission fenced on has moved by then — so the
   * mark cannot re-decide, only remember. It is a memory of a decision, never
   * a decision: nothing here can make an unadmitted edit admissible.
   */
  const instantAdmittedProposalRef = useRef(false);
  /**
   * Selection only. The frame group's `onCommit`, its drag and its arrow keys
   * all land here and stop; nothing reads this ref to execute anything. Rewind
   * needs the labelled action AND its second explicit confirmation (§ 4.12).
   */
  const [instantSelectedCheckpoint, setInstantSelectedCheckpoint] =
    useState<number | null>(null);
  /**
   * The marked, still-applied edits of this window, in commit order — the
   * evidence the live-rewind proof is planned against. Kept beside
   * `instantEdits` because that presentation type carries no action id or
   * revision, and the proof refuses without both.
   */
  const instantMarksRef = useRef<readonly AgentRunLiveRewindMarkV1[]>([]);

  /**
   * CR4-mount — the admitted window's FIRST dispatch, armed here and fired by
   * the effect beside ADR 0023's auto-continue.
   *
   * `run()` reads the prepared preview out of React STATE (`const
   * reviewedPreview = preview;`). `runInstantly` prepares that preview and
   * then called `run()` inside the same closure, where `preview` is still the
   * pre-preparation value — `null` on the first window — so the dispatch fell
   * out of `run`'s own `!reviewedPreview` guard and an admitted window applied
   * nothing at all. Measured in the browser, not reasoned: the one entry into
   * `run()` reported `reviewedPreview: 'null'` with every other guard true.
   *
   * Arming a flag and dispatching from an effect is the shape the same file
   * already uses for the plan-consent auto-continue: the effect body runs on a
   * LATER render, so it reads the committed preview and fires the same
   * `run()` under the same `canRun` gate a click would meet. Nothing about the
   * authority changes — no guard is relaxed, and the flag is cleared by the
   * exit, by a lost grant, and by the dispatch itself.
   */
  const [instantDispatchGeneration, setInstantDispatchGeneration] =
    useState<number | null>(null);

  /** Set synchronously by the exit, before any new dispatch can be decided. */
  const instantRevokingRef = useRef(false);
  const instantVerdictLedgerRef = useRef(createAgentInstantVerdictLedgerV1());
  const [instantEdits, setInstantEdits] = useState<
    readonly AgentInstantRunHistoryEditV1[]
  >([]);
  const [instantFrameGroup, setInstantFrameGroup] =
    useState<AgentCanvasReplyFrameGroup | null>(null);
  /** The trust dial position last confirmed through its host boundary. */
  const trustDialModeRef = useRef<AgentTrustModeV1>('review-every-change');
  const planStateRef = useRef<AgentRunPlanStateV1 | null>(null);
  const approvedPlanReviewRef = useRef<AgentApprovedPlanReviewV1 | null>(null);
  /** The current segment budget: flat by default, replaced once on plan approval. */
  const activeRunBudgetRef = useRef(AGENT_RUN_OPERATIONAL_BUDGET);
  const [activeRunBudget, setActiveRunBudget] = useState(AGENT_RUN_OPERATIONAL_BUDGET);
  const [previewConsentScope, setPreviewConsentScope] =
    useState<AgentPreviewConsentScopeV1>('generation');
  const planPreviewConsentRef = useRef<AgentPlanPreviewConsentGrantV1 | null>(null);
  /** A plan grant can only auto-consent the generation it prepared. */
  const planConsentGenerationRef = useRef<number | null>(null);
  /**
   * ADR 0061 — the segment grant, its per-generation marker, and how many of
   * its counted observations have been auto-consented so far. Distinct from
   * the plan grant's refs above and NEVER cross-assigned: a segment grant
   * consents to the preview TRANSFER only and must never set
   * `planConsentGenerationRef`, which is what lets an approved plan also
   * skip the Review & Continue click.
   */
  const segmentPreviewConsentRef = useRef<AgentSegmentPreviewConsentGrantV1 | null>(null);
  const segmentConsentGenerationRef = useRef<number | null>(null);
  const segmentObservationsSpentRef = useRef(0);
  /** At most one plan proposal per run, whatever its outcome. */
  const planProposedRef = useRef<Readonly<{
    documentId: string;
    runId: string;
  }> | null>(null);
  /** The build-level plan-cap withdrawal is reported at most once per run. */
  const planDeclarationCappedReportedRef = useRef(false);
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
  const [pendingPlanReview, setPendingPlanReview] =
    useState<PendingPlanReview | null>(null);
  // Set by the local-planner branch when a partitioned plan arrives; consumed when the review
  // card is built. Display-only operator text (ADR 0024 amendment) — never steps, never wire.
  const planUnservedClausesRef = useRef<readonly { text: string; reason: string }[] | null>(null);
  // ADR 0034: index-aligned shipped-preset resolutions for the currently proposed plan (null
  // for steps that named no preset). Feeds the plan card's concrete-value rows and the drift
  // matcher's act pinning; replaced wholesale on each plan proposal, and cleared wherever the
  // run record is — a later run's plan must never be pinned to another run's shipped values.
  const planPresetResolutionsRef = useRef<readonly (AgentPresetPlanResolutionV1 | null)[]>([]);
  /**
   * ADR 0024 amendment follow-up: the remainder, RUN-scoped for the receipt.
   * The planner emits `unservedClauses` on the plan-proposal turn only and the
   * per-turn ref above is nulled by every later turn, so the durable record
   * needs this sticky copy: set when a partitioned plan turn arrives, cleared
   * wherever the run's journal record is cleared. State, not only a ref,
   * because the receipt memo and the history append depend on it. Cleared
   * wherever the run record is: the remainder is cleared with it.
   */
  const [runUnservedClauses, setRunUnservedClauses] = useState<
    readonly { text: string; reason: string }[] | null
  >(null);
  const pendingPlanReviewRef = useRef<PendingPlanReview | null>(null);
  /** Card-local, default-false checkbox state; never persisted or provider-visible. */
  const pendingPlanSharePreviewsRef = useRef(false);
  /**
   * ADR 0014 tighten-only operation policy — state, ref mirror, display
   * projections, and the explicit-gesture editor handlers (IMP61D E1).
   */
  const {
    handleAllowlistChange,
    handleOperationPolicyChange,
    handleOperationPolicyReset,
    operationPolicy,
    operationPolicyRef,
    operationPolicyStates,
    operationPolicySummary,
  } = useAgentOperationPolicy({ allowlistStateRef });
  /** A classified, consent-proven feedback turn staged by the review surface. */
  /** One-shot swap staged by an explicit strength-variant choice (this review only). */
  const approvedProposalOverrideRef = useRef<AgentToolCallProposalV1 | null>(
    null,
  );
  /**
   * CR3 — the atomic `{ proposal, release }` pair one strength release stages
   * for the run loop that is about to resume.
   *
   * It is deliberately a SECOND ref beside the fixed-options override above,
   * not a shared one. The two channels prove different things: the override is
   * a re-validated proposal with no numeric authority, while this pair carries
   * a one-use token. Both being non-null at once is an invariant breach — the
   * loop clears both and reaches no executor rather than picking a winner.
   */
  const approvedProposalStrengthHandoffRef = useRef<AgentProposalStrengthHandoffV1 | null>(
    null,
  );
  /**
   * CR3 — the exact plan transition captured before review, keyed to the action
   * it belongs to.
   *
   * The run loop's `livePlan` and its evaluated successor are locals that no
   * longer exist by the time the operator lets go of the handle, so the exact
   * objects a plan-bound release must be sealed against are snapshotted here
   * while they are still provably live and approved.
   */
  const strengthReleasePlanCaptureRef = useRef<Readonly<{
    actionId: string;
    capture: AgentProposalStrengthPlanCaptureV1;
  }> | null>(null);
  /**
   * CR3c — the action id of the plan proposal this run actually approved,
   * written by the run loop at the moment of approval.
   *
   * A plan-seat release is sealed to the plan card's own action, but it
   * executes on a LATER turn under a different action id, so `consume` cannot
   * compare against the turn it is validating. This ref is the loop's own
   * independent record of which plan it approved; the token is never allowed to
   * supply it. Cleared on every plan decline, so a declined card leaves nothing
   * for a later release to point at.
   */
  const approvedPlanActionIdRef = useRef<string | null>(null);
  /**
   * CR3c — one strength released on the plan card, staged until `Approve Plan`.
   *
   * Nothing here executes: the plan card re-displays these values on the step
   * row, and the labelled `Approve Plan` press is still the only thing that
   * approves. On the turn the matching step arrives, the run loop promotes this
   * into the same `approvedProposalStrengthHandoffRef` channel a proposal-seat
   * release uses, so there is exactly one consumption point.
   */
  const planStrengthReleaseRef = useRef<PlanStrengthReleaseV1 | null>(null);
  /** The same record, for paint: the plan card's released-values row. */
  const [planStrengthRelease, setPlanStrengthRelease] = useState<PlanStrengthReleaseV1 | null>(null);
  /**
   * Ends a staged plan-seat release: the token dies, the row disappears, and
   * the card returns to the shipped preset values it always displayed. Called
   * by Decline, by Stop/Clear/unmount, by any goal/document/revision change,
   * and by the rail itself whenever the handle moves again.
   */
  const discardPlanStrengthRelease = useCallback(() => {
    const staged = planStrengthReleaseRef.current;
    planStrengthReleaseRef.current = null;
    if (staged) revokeAgentProposalStrengthReleaseV1(staged.token);
    setPlanStrengthRelease(null);
  }, []);
  /**
   * CR3 — true only for the instant the strength rail replaces its OWN frame.
   * Without it, the outgoing frame's `replaced` notification would read as the
   * person releasing the canvas and collapse the review mid-drag.
   */
  const canvasReplyFrameSwapInFlightRef = useRef(false);
  /** Lazily created per review session; disposed whenever the review resolves. */
  const proposalPreviewCoordinatorRef = useRef<ProposalPreviewCoordinator | null>(
    null,
  );
  /** Exact currently rendered option set; state is presentation only. */
  const proposalOptionComparisonRef = useRef<ProposalOptionComparison | null>(
    null,
  );
  const proposalOptionFocusIntentRef = useRef<Readonly<{
    comparison: ProposalOptionComparison;
    origin: Element | null;
    review: PendingProposalReview;
    attachment: Readonly<{ node: HTMLInputElement; ticket: object }> | null;
  }> | null>(null);

  const retireProposalOptionFocusIntent = useCallback(() => {
    proposalOptionFocusIntentRef.current = null;
  }, []);

  /** Synchronous same-tick lock plus cooperative cancellation per request. */
  const proposalPreviewOperationRef = useRef<Readonly<{
    controller: AbortController;
    generation: number;
  }> | null>(null);
  const proposalPreviewOperationGenerationRef = useRef(0);
  /**
   * Per-run telemetry recorder (ADR-neutral: counters and latency only). Across
   * all three provider transports it observes only that a request is in flight
   * and how long it took — never request or response content — and a failed or
   * aborted dispatch records no latency sample.
   */
  const telemetryRef = useRef<AgentRunTelemetryRecorder | null>(null);
  /** One history append per run key; failures never affect the run. */
  const historyPersistRef = useRef<{
    runKey: string | null;
    persisted: boolean;
  }>({ runKey: null, persisted: false });
  /**
   * AX9/AX6. Which Assignment segment (if any) this run belongs to, consumed
   * one-shot from the segment bridge at run start. Correlation only, never
   * authority; a bridge failure never affects the run.
   */
  const assignmentSegmentRef = useRef<AgentAssignmentSegmentBindingV1 | null>(
    null,
  );
  /**
   * AX19 — the last consumed Assignment binding, retained past the receipt's
   * one-shot close so a continuation handoff can still display the chain
   * link. Correlation only, never authority; replaced (or nulled) whenever a
   * fresh run consumes the bridge.
   */
  const handoffAssignmentRef = useRef<AgentSegmentAssignmentLinkV1 | null>(
    null,
  );
  /**
   * AX19 — the composed provider identity this run's previews were bound to,
   * locked when the run source locks. The continuation handoff reads it so
   * the next segment refuses a silently changed recipient; it is never what
   * the selector would resolve now.
   */
  const runPreviewBindingKeyRef = useRef<string>('');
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
  /**
   * A checked commit publishes its exact successor before the local result
   * capture finishes. This one-slot token lets the document effect recognize
   * only that already-proven successor; every other generation, recovery, and
   * object-identity fence remains terminal.
   */
  const pendingPostCommitPreviewCaptureRef =
    useRef<PendingPostCommitPreviewCapture | null>(null);
  const previewGenerationRef = useRef(0);
  /** Consent is valid only for this exact prepared-preview generation. */
  const consentGenerationRef = useRef<number | null>(null);
  const consentProfileRef = useRef<AgentAuthorityProfileId | null>(null);
  const focus = useFocusHandoffs<AgentRunFocusTarget>();
  const currentReviewFocus = pendingProposalReview
    ? {
        key: pendingProposalReview,
        request: {
          preventScroll: true,
          target: ['proposalDetailsHeading', 'decisionHeading'] as const,
        },
      }
    : pendingPlanReview
      ? {
          key: pendingPlanReview.resolve,
          request: {
            preventScroll: true,
            scrollIntoView: { block: 'start' as const },
            target: 'planReviewHeading' as const,
          },
        }
      : preview && preview.document === currentDocument
        ? {
            key: preview,
            request: {
              preventScroll: true,
              scrollIntoView: { block: 'start' as const },
              scrollWithin: '[data-agent-workspace-body]',
              target: ['reviewRequiredHeading', 'reviewConsent'] as const,
            },
          }
        : null;
  const reviewWaiting = usePendingDecisionNotice(focus, currentReviewFocus);
  const observeReviewHandoff = reviewWaiting.observe;
  const capabilityHandoffFocusRef = useRef<
    'candidate' | 'goal' | 'procedure' | 'external' | null
  >(null);
  /**
   * A Jobs visit is an explicit UI handoff, not execution authority.  Keep a
   * fresh, component-local token so only the Project L visit we opened can
   * return focus here when that dialog closes.
   */
  const projectLJobsOpenerTokenRef = useRef<string | null>(null);
  const reviewFocusRequestedRef = useRef<number | null>(null);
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
    const task = autopilotTaskRef.current;
    if (task) return Object.freeze({ runSource: task.runSource, providerTransportKind: task.providerKind });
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
   * CR6b — the lease on the post-edit change marks (`.codex/cr6-marks-on-the-photo.md`
   * §3.10). Keyless seat only, presentation only, and scoped to one owner
   * token so a late clear can never erase a newer presentation. The marks
   * describe exactly the committed frame they were measured on, and the marks
   * host stops drawing them the moment the canvas shows any other frame.
   */
  const hotspotMarksOwnerToken = useRef<object>({}).current;
  const hotspotMarksLeaseRef = useRef<string | null>(null);
  /**
   * CR6c (north-star § 11.32) — the same publication, as RENDERABLE state.
   *
   * The lease above is a ref because the run loop clears it synchronously from
   * paths React has not rendered yet. The phone seat needs the opposite: a
   * value a render can read, so the workspace can ask CR1's peek registration
   * for a strip while — and only while — marks are actually on the photograph
   * for the frame that is actually on screen. It carries the document binding
   * for that second half; the marks host applies the identical rule to decide
   * whether to draw (`transientCanvasMarksAreCurrentV1`), and a seat that
   * outlived the pixels it describes would hold a strip over nothing.
   *
   * `firstMarkId` is what the strip's reading control addresses before anyone
   * has touched a pin. It is presentation, not authority.
   */
  const [hotspotMarksSeat, setHotspotMarksSeat] = useState<Readonly<{
    documentId: string;
    sourceRevision: number;
  }> | null>(null);
  /**
   * The pin the strip's reading control will open: the last one to take focus.
   *
   * Deliberately NOT carried on the published `onActivate` callback. That
   * callback's body is empty and stays empty — `agentLookBoundary.contract.test.ts`
   * reads it as source and Cut B's whole authority claim is that a pin does
   * nothing — so the focused pin is observed the way focus is observed
   * everywhere else, by listening for it, and only while this seat is live.
   */
  const hotspotReadMarkIdRef = useRef<string | null>(null);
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
  const {
    outcome: interactiveRecoveryOutcome,
    begin: beginInteractiveRecoveryOutcome,
    publish: publishInteractiveRecoveryOutcome,
    showSavedJob: showInteractiveRecoverySavedJob,
    dismiss: dismissInteractiveRecoveryOutcome,
  } = useInteractiveRecoveryOutcome(mountedRef);
  const pendingProposalReviewRef = useRef<PendingProposalReview | null>(null);
  /** The synchronous twin of `circleItReview`; the run loop reads this one. */
  const circleItReviewRef = useRef<ReviewedRegionCompositePreparationV1 | null>(null);
  const circleItLifetimeRef = useRef(false);
  /** The Apply owner stays occupied until its native cleanup has settled. */
  const circleItApplyingRef = useRef<{
    readonly preparation: ReviewedRegionCompositePreparationV1;
    readonly controller: AbortController;
    receiptRetired: boolean;
  } | null>(null);
  const retireCircleItApply = useCallback(() => {
    const owner = circleItApplyingRef.current;
    if (!owner) return;
    owner.receiptRetired = true;
    owner.controller.abort();
  }, []);
  const clearCircleItReview = useCallback(() => {
    circleItReviewRef.current = null;
    setCircleItReview(null);
    // Ending a review revokes every still-live stage token; the occupied
    // Apply owner retains responsibility for already-consumed native work.
    revokeAllReviewedRegionAdjustmentCapabilitiesV1();
  }, []);
  const retireCircleItReview = useCallback(() => {
    retireCircleItApply();
    clearCircleItReview();
  }, [clearCircleItReview, retireCircleItApply]);
  useEffect(() => {
    circleItLifetimeRef.current = true;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.automationIsolationQuarantine !== null)
        retireHistoryRetention();
      else if (previous.automationDocumentIsolationActive && !state.automationDocumentIsolationActive &&
        state.document !== (runDocumentRef.current ?? documentIdentityRef.current))
        retireHistoryRetention();
      else if (state.documentReplacementEpoch !== previous.documentReplacementEpoch &&
        !automationTransientBranchActive(state) &&
        !isCreativeSeriesOwnedTransientV1({ runId: runIdRef.current, sourceDocument: runDocumentRef.current, currentDocument: state.document }))
        observeHistoryRetentionReplacement(previous.documentReplacementEpoch, state.documentReplacementEpoch);
      if (state.documentReplacementEpoch !== previous.documentReplacementEpoch)
        retireCircleItReview();
    });
    return () => {
      circleItLifetimeRef.current = false;
      retireCircleItReview();
      unsubscribe();
    };
  }, [observeHistoryRetentionReplacement, retireCircleItReview, retireHistoryRetention]);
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
    readonly actionId: string;
    readonly checkpoint: AgentMutationCheckpoint;
    readonly document: EditorDocument;
    readonly predecessor: EditorDocument;
    readonly revision: number;
    readonly generation: number;
    readonly command: object;
    readonly planCursor: AgentRepairPlanCursorCheckpointV1 | null;
    readonly tool: string;
    readonly visualEvidence: boolean;
    used: boolean;
  } | null>(null);
  const {
    busy: resultSettlementBusy,
    begin: beginSavingResultExample,
    finish: finishSavingResultExample,
  } = useResultExampleSaving(
    resultEligibilityRef.current?.document === currentDocument
      ? resultEligibilityRef.current
      : null,
  );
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
  /**
   * ADR 0062 (AX25 handoff H1-H3). `preauthorizeRepairChecked` is the
   * opt-in's own display state, reset to false on every new pending
   * proposal review; the ref mirror is read synchronously inside the run
   * loop at approve time, exactly like `pendingPlanSharePreviewsRef`.
   * `preauthorizedRepairGrantRef` holds the one-use grant minted from it;
   * `repairOriginRef` records how the operator asked for a retry now
   * pending review, so the auto-preview predicate can answer honestly.
   * Both refs are cleared by `resetRepairState` — never persisted, never
   * spent by any other run.
   */
  const preauthorizeRepairCheckedRef = useRef(false);
  const [preauthorizeRepairChecked, setPreauthorizeRepairChecked] =
    useState(false);
  const preauthorizedRepairGrantRef =
    useRef<AgentPreauthorizedRepairGrantV1 | null>(null);
  const repairOriginRef = useRef<AgentRepairRetryOriginV1 | null>(null);
  if (!outcomeMemoryDatabaseRef.current)
    outcomeMemoryDatabaseRef.current = outcomeMemory ?? new AutomationMemoryDatabase();

  // ── 3. Lifecycle, focus, and authority bridges ──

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
  const workspaceHasLiveRun = agentRunStageNeedsCloseGuard(stage) || autopilotRun.kind === 'working' || autopilotPreparationCount > 0;
  useEffect(() => registerUnsubmittedGoalCapture(() => {
    if (stageRef.current !== 'idle' || !unfinishedGoalRef.current) return;
    retainUnsubmittedGoal(draftSourceIdRef.current, goalRef.current);
  }), []);
  useEffect(() => {
    if (!workspaceHasLiveRun) return;
    unfinishedGoalRef.current = false;
    clearUnsubmittedGoal(draftSourceIdRef.current);
  }, [workspaceHasLiveRun]);
  useEffect(() => {
    useAgentWorkspaceStore
      .getState()
      .setLiveRunGuard(workspaceHasLiveRun);
    return () => {
      useAgentWorkspaceStore.getState().setLiveRunGuard(false);
    };
  }, [workspaceHasLiveRun]);

  // AX9. The tab-close/reload door for the same stake the panel-close guard
  // above states: the app's only other unload prompt is the document's
  // (CanvasView, gated on dirty state) and knows nothing about a live run.
  // Registered exactly while a stage is nonterminal and removed otherwise.
  // Deliberately prompt-only: no custom text (browsers ignore it) and no
  // write (the unload window cannot await IndexedDB, and a checkpoint that
  // might exist is worse than none — the safe-boundary auto-save has already
  // written every boundary; this prompt buys the seconds to press Park).
  useEffect(() => {
    if (!workspaceHasLiveRun) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [workspaceHasLiveRun]);

  // AX5 handoff. Arm the queued-brief pump once per workspace mount so a
  // brief queued in a previous page session drains without a new enqueue.
  // Dynamic import keeps the agent-brief graph a first-use fetch; arming is
  // idempotent and promotes only through the pump's own three closed gates.
  useEffect(() => {
    let disposed = false;
    void import('@/lib/automation/agent/brief/agentBriefPump')
      .then((pump) => {
        if (!disposed) pump.armAgentBriefPumpV1();
      })
      .catch(() => {
        // The pump is a convenience; a failed load never affects the run.
      });
    return () => {
      disposed = true;
    };
  }, []);

  useEffect(() => {
    if (pendingProposalReview) {
      const request = {
        preventScroll: true,
        target: ['proposalDetailsHeading', 'decisionHeading'] as const,
      };
      observeReviewHandoff(
        { key: pendingProposalReview, request },
        focus.resolve(request),
      );
    }
  }, [focus, observeReviewHandoff, pendingProposalReview]);

  // IMP18 lane C — the plan card is a decision surface, so hand focus to its
  // heading when a new review mounts, exactly like the proposal review card
  // above. The resolver is the stable review identity: changing card-local
  // standing-preview consent must not steal focus back from its checkbox.
  const pendingPlanReviewResolver = pendingPlanReview?.resolve ?? null;
  useEffect(() => {
    if (pendingPlanReviewResolver) {
      const request = {
        preventScroll: true,
        scrollIntoView: { block: 'start' },
        target: 'planReviewHeading',
      } as const;
      observeReviewHandoff(
        { key: pendingPlanReviewResolver, request },
        focus.resolve(request),
      );
    }
  }, [focus, observeReviewHandoff, pendingPlanReviewResolver]);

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

  // ── CR9b — the two decision-region seam values, and nothing else ──────────
  //
  // CR9's Phase B refused its reachable branch because § 3B's eligibility
  // needs two facts this workspace holds privately: an EXPLICIT Keep verdict
  // on the canary, and which Assignment the run belongs to. Both are published
  // here, read-only, in one region, and neither carries authority: the branch
  // may use them to decide what to OFFER, and every mutation it later performs
  // still passes the counted grant, the coordinator gate, and the per-target
  // version reservation.
  //
  // The witness is derived from the run's own status code rather than set by a
  // new writer at the four Keep sites, because a value written beside a press
  // can drift from the press; this one cannot. Every code below is reached
  // only from a human press on a labelled Keep control — the result card's
  // Keep (`keepReviewedResult`), a deferred milestone's Keep
  // (`keepDeferredResult`), and the Instant host's Keep (`keepInstantWindow`,
  // through `settleInstantWindowKept`). An Instant *admission* is deliberately
  // not among them: admission is the operator agreeing to a window, not a
  // verdict on an edit, and CR9 § 3B condition 2 asks for the verdict.
  //
  // It is therefore self-clearing. `addTimeline` writes `statusCode` on every
  // subsequent event, so an undo (`result-undone`), a rewind
  // (`run-rewound-to-checkpoint`), a rollback (`run-rolled-back`), a Stop, or
  // any further turn replaces the witness with `null` on the same render that
  // records the event — which is exactly ADR 0075 Decision 3's revocation on
  // canary undo/rewind, without a second latch to keep in step. The one writer
  // that is NOT a run event — the asynchronous route probe — is held off these
  // two codes at its own call site, so the list it refuses to overwrite and the
  // list this derivation accepts are the same one.
  const keptCanaryWitnessV1 = isKeptCanaryStatusCodeV1(statusCode)
    ? `agent-run-keep:v1:${runIdRef.current ?? ''}:${statusCode}`
    : null;
  /**
   * Which Assignment this run was drafted from, for correlation only.
   *
   * A function rather than a value because the binding lives in two refs whose
   * hand-off happens at the receipt's one-shot close: `assignmentSegmentRef`
   * holds it during the run and is nulled when the segment outcome is
   * recorded, and AX19's `handoffAssignmentRef` retains the same pair past
   * that close. Reading both at call time is what makes the identity survive
   * into the terminal stage where CR9's branch renders.
   *
   * It returns ids only. The Assignment record — its scope, its lifecycle, its
   * digest — is parsed from the operator's own store by the branch that needs
   * it, so no Assignment content, and no ability to act on one, crosses this
   * seam.
   */
  const readAgentRunAssignmentIdentityV1 = useCallback(
    (): Readonly<{ assignmentId: string; segmentId: string }> | null => {
      const bound = assignmentSegmentRef.current;
      if (bound)
        return {
          assignmentId: bound.assignmentId,
          segmentId: bound.segmentId,
        };
      const retained = handoffAssignmentRef.current;
      return retained
        ? {
            assignmentId: retained.assignmentId,
            segmentId: retained.priorSegmentId,
          }
        : null;
    },
    [],
  );
  // ── end CR9b seam ────────────────────────────────────────────────────────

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

  /**
   * Commits the audit/accounting consequence of one opaque proven repair
   * revert before any later retry or plan-cursor decision. A successful
   * revert never disappears merely because the run must subsequently stop.
   */
  const recordProvenRepairRevert = useCallback(
    (input: {
      readonly actionId: string;
      readonly ledger: AgentRepairLedgerV1;
      readonly revisionAfter: number;
      readonly revisionBefore: number;
      readonly turn: number;
    }): boolean => {
      journalRef.current = appendJournal(
        journalRef.current,
        input.turn,
        'repair-revert-' + input.turn.toString() + '-' + input.actionId,
        'execution',
        'gimpshop.revert_last_agent_change',
        'ok',
        'mutation',
        input.revisionBefore,
        input.revisionAfter,
        'repair-attempt-reverted',
        null,
      );
      const refunded =
        input.ledger.refundedThisRun() < MAX_AGENT_REFUNDED_ATTEMPTS;
      if (refunded) {
        input.ledger.noteRefund();
        refundOneMutation();
      }
      return refunded;
    },
    [refundOneMutation],
  );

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
  /**
   * Drops the repair attempt ledger, the pending offer and the last shortfall.
   * Refunds are run-scoped (ADR 0026), so nothing here may survive into a
   * different run: every run-identity clear in this file calls it for that.
   */
  const resetRepairState = useCallback(() => {
    repairLedgerRef.current?.reset();
    commitRepairOffer(null);
    commitRepairShortfall([]);
    // ADR 0062: a pre-authorization grant and the retry-origin marker are
    // run-scoped exactly like everything else here — neither may survive
    // into a different run.
    preauthorizedRepairGrantRef.current = null;
    repairOriginRef.current = null;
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

  /** ADR 0061 — the segment grant's own revoke, matching the plan's shape. */
  const revokeSegmentPreviewConsent = useCallback(() => {
    segmentPreviewConsentRef.current = null;
    segmentConsentGenerationRef.current = null;
    segmentObservationsSpentRef.current = 0;
    setPreviewConsentScope('generation');
  }, []);

  /**
   * ADR 0061's central invariant: everything that voids consent today must
   * also void the segment grant. One function replaces every call site that
   * used to call `revokePlanPreviewConsent()` alone, so "every invalidation
   * clears every unconsumed grant" is a structural property of this function
   * rather than a checklist kept in sync by hand.
   */
  const revokePreviewConsentGrants = useCallback(() => {
    revokePlanPreviewConsent();
    revokeSegmentPreviewConsent();
  }, [revokePlanPreviewConsent, revokeSegmentPreviewConsent]);

  const restoreRepairPlanCursor = useCallback(
    (
      checkpoint: AgentRepairPlanCursorCheckpointV1 | null,
      actionId: string,
      predecessor: EditorDocument,
    ): boolean => {
      const restored = restoreAgentRepairPlanCursorV1({
        actionId,
        checkpoint,
        current: planStateRef.current,
        predecessor,
        runId: runIdRef.current,
      });
      if (restored === null) return false;
      if (restored === undefined) return true;
      const reviewed = approvedPlanReviewRef.current;
      approvedPlanReviewRef.current = reviewed && checkpoint && reviewed.state === checkpoint.after
        ? Object.freeze({ ...reviewed, state: restored })
        : null;
      planStateRef.current = restored;
      activeRunBudgetRef.current = restored.budget!;
      setActiveRunBudget(restored.budget!);
      return true;
    },
    [],
  );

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

  /** ADR 0061 — the segment grant's twin of `planPreviewConsentIsLive`. */
  const segmentPreviewConsentIsLive = useCallback(() => {
    const documentId = useEditorStore.getState().document?.id ?? '';
    const binding = currentPreviewSourceBinding();
    return agentSegmentPreviewConsentIsLiveV1(segmentPreviewConsentRef.current, {
      documentId,
      runId: runIdRef.current ?? '',
      authorityProfile,
      runSource: binding.runSource,
      providerTransportKind: binding.providerTransportKind,
      nowMs: Date.now(),
      observationsSpent: segmentObservationsSpentRef.current,
      terminal:
        stageRef.current === 'finished' ||
        stageRef.current === 'stopped' ||
        stageRef.current === 'idle',
    });
  }, [authorityProfile, currentPreviewSourceBinding]);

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
      // ADR 0061: the segment-grant mirror of the plan clause above — an
      // expired or revoked segment grant must not go on spending a
      // generation it already auto-consented.
      if (
        segmentConsentGenerationRef.current === candidate.generation &&
        !segmentPreviewConsentIsLive()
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
    [currentPreviewSourceBinding, planPreviewConsentIsLive, segmentPreviewConsentIsLive],
  );

  const setProviderTransport = useCallback(
    (
      kind: 'companion' | 'hosted' | null,
      hosted: HostedAgentRunTransportV1 | null,
    ) => {
      if (providerTransportKindRef.current !== kind ||
        hostedTransportRef.current !== (kind === 'hosted' ? hosted : null)) {
        localRequestBridgeRef.current.sourceGeneration += 1;
      }
      providerTransportKindRef.current = kind;
      hostedTransportRef.current = kind === 'hosted' ? hosted : null;
      setProviderTransportKind(kind);
    },
    [],
  );

  const checkCompanion = useCallback(async () => {
    localRequestBridgeRef.current.sourceGeneration += 1;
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
    /*
      FIX1 — the probe reports the ROUTE, never the run's verdict.

      Both awaits below can resolve long after the run they were started
      beside has ended: under load lane FLAKE measured this terminal write
      landing 658-841 ms after `addTimeline('result-kept')`. `statusCode` is
      one field, so that write used to replace the kept code, and with it the
      CR9b witness derived from it — revoking a Keep by a provider route
      probe, which is not one of ADR 0075 Decision 3's five revoking events,
      and closing the rollout gate for the rest of the session.

      The functional updater is what makes this race-free: it reads the code
      React is actually holding at commit time rather than the one this
      closure captured when the probe started. The companion's own state is
      published separately by `setCompanionState`, which is unguarded, so the
      provider surface still says exactly what the route answered.
    */
    const writeRouteProbeStatus = (code: string) =>
      setStatusCode((current) =>
        isKeptCanaryStatusCodeV1(current) ? current : code,
      );
    setCompanionState('checking');
    writeRouteProbeStatus('checking-companion');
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
          writeRouteProbeStatus(
            statusAfterRouteProbe('companion', 'companion-ready'),
          );
          return;
        }
        if (status.reason === 'incompatible') {
          setProviderTransport(null, null);
          setCompanionState('incompatible');
          writeRouteProbeStatus(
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
      writeRouteProbeStatus(statusAfterRouteProbe('hosted', 'companion-ready'));
    } else {
      setProviderTransport(null, null);
      setCompanionState('unavailable');
      writeRouteProbeStatus(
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
      if (!options?.preserveGeneration) reviewFocusRequestedRef.current = null;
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
      segmentConsentGenerationRef.current = null;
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
    if (autopilotTaskRef.current !== null || autopilotAdmissionControllerRef.current !== null) return;
    if (runSourceInvalidationRef.current === effectivePreviewBindingKey) return;
    runSourceInvalidationRef.current = effectivePreviewBindingKey;
    const retiresPendingInstant =
      instantAdmitting || instantPreparationOwnerRef.current !== null;
    if (retiresPendingInstant) instantAdmissionEpochRef.current += 1;
    if (controllerRef.current || runIdRef.current !== null) return;
    retireCircleItReview();
    if (!retiresPendingInstant) instantAdmissionEpochRef.current += 1;
    const hadPreparedPreview =
      previewPendingRef.current ||
      consentGenerationRef.current !== null ||
      previewPreparationRef.current;
    invalidatePreviewAuthority();
    // ADR 0061: a segment grant taken on a `runId === null` consent card
    // would otherwise survive past this effect's early return above (a plan
    // grant never can, since it always implies a live run). Close that hole
    // structurally rather than special-case it.
    revokePreviewConsentGrants();
    setLocalPlannerIntent(null);
    setLocalPlannerNotice(null);
    setFanPresentation(null);
    // ADR 0046: the arming acknowledgement described one specific route. A
    // changed source means it no longer describes what would be sent, so it is
    // withdrawn rather than carried over — the same reasoning that tears down
    // the preview consent above.
    setBrowserProviderArmed(false);
    if (hadPreparedPreview) {
      setStage('idle');
      setStatusCode('source-changed-recapture-required');
    }
  }, [
    effectivePreviewBindingKey,
    invalidatePreviewAuthority,
    instantAdmitting,
    retireCircleItReview,
    revokePreviewConsentGrants,
    settleAutopilot,
    setStage,
  ]);

  const refreshStoredBrowserProviders = useCallback(async () => {
    const generation = ++browserProviderKeyListingGenerationRef.current;
    setBrowserProviderKeyListing((previous) => ({
      listingStatus: 'checking',
      storedSources: previous.storedSources,
    }));
    if (!agentBrowserProviderTurnAvailable()) {
      if (
        mountedRef.current &&
        generation === browserProviderKeyListingGenerationRef.current
      ) {
        setBrowserProviderKeyListing({
          listingStatus: 'listed',
          storedSources: [],
        });
        setStoredBrowserProviders([]);
      }
      return;
    }
    const listing = await readStoredProviderListing();
    const offered: AgentBrowserProviderSourceV1[] = [];
    for (const source of AGENT_BROWSER_PROVIDER_SOURCES_V1) {
      if (await browserProviderKeyStoredV1(AGENT_BROWSER_PROVIDER_FOR_SOURCE_V1[source])) {
        offered.push(source);
      }
    }
    if (
      !mountedRef.current ||
      generation !== browserProviderKeyListingGenerationRef.current
    ) {
      return;
    }
    const listedSources: readonly AgentBrowserProviderSourceV1[] | null =
      listing.status === 'listed'
        ? Object.freeze(
            listing.providers.map((provider) =>
              provider === 'openai' ? 'openai-browser' : 'gemini-browser',
            ),
          )
        : null;
    setBrowserProviderKeyListing((previous) => ({
      listingStatus: listing.status,
      storedSources: listedSources ?? previous.storedSources,
    }));
    setStoredBrowserProviders(Object.freeze(offered));
  }, []);

  useEffect(() => {
    void refreshStoredBrowserProviders();
    return () => {
      browserProviderKeyListingGenerationRef.current += 1;
    };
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
      retireProposalFeedbackDraft();
      providerExecutionGenerationRef.current += 1;
      runIdRef.current = null;
      runGoalRef.current = null;
      runDocumentRef.current = options.runDocument;
      approvedPlanReviewRef.current = null;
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
      acceptedMutationLedgerRef.current =
        EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
      setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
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
    [invalidatePreviewAuthority, resetRepairState, retireProposalFeedbackDraft],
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
    retireProposalOptionFocusIntent();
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
  }, [retireProposalOptionFocusIntent]);

  /**
   * ADR 0013. Declining is the fail-closed outcome for a plan card that is
   * torn down rather than answered, so every Stop, abort, document switch, and
   * trust-dial change resolves it the safe way.
   */
  /**
   * CR2b — a render-time mirror of CR1's `clearCanvasReplyFrame`, assigned
   * where that callback is defined below.
   *
   * The plan resolver is declared above the lease it has to end (the proposal
   * resolver below it depends on this one), and moving CR1's lifecycle up to
   * satisfy a call order would be a rewrite of it. The ref is the same
   * function reached from above its definition; it holds no state of its own.
   */
  const clearCanvasReplyFrameRef = useRef<() => void>(() => {});

  const { resolvePendingPlanReview, awaitPlanReview, changePlanPreviewSharing } = useAgentPlanReviewCandidate({
    pendingRef: pendingPlanReviewRef,
    setPending: setPendingPlanReview,
    sharePreviewsRef: pendingPlanSharePreviewsRef,
    unservedClausesRef: planUnservedClausesRef,
    clearCanvasRef: clearCanvasReplyFrameRef,
    discardStrength: discardPlanStrengthRelease,
  });

  // ── CR1: the canvas is the reply ────────────────────────────────────────
  //
  // On the keyless seat a valid, non-destructive proposal is shown on the live
  // canvas the moment its review mounts. Nothing here executes: the derivation
  // is pure, the Canvas renders it at a negative transient revision, and the
  // store, History, receipts, checkpoints, and witnesses are untouched. Approve
  // still goes through the one unchanged resolver and checked executor.
  const canvasReplyLeaseRef = useRef<Readonly<{ ownerToken: string; leaseToken: string }> | null>(null);
  /**
   * The effective presentation as of the last render, so a release callback can
   * tell "the person left peek" from "the desktop row released the canvas"
   * without joining anything to a dependency list. Assigned where the peek
   * context is read; declared here because the resolver below reads it.
   */
  const canvasReplyPeekModeRef = useRef<AgentWorkspaceSheetMode>('review');
  /** Set by a release that happened in peek; consumed once review is back. */
  const canvasReplyPeekExitPendingRef = useRef(false);
  // The Canvas action is read through a ref so clearing stays a stable callback
  // that every teardown path can call without re-creating the resolver.
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const [canvasReply, setCanvasReply] = useState<Readonly<{
    ownerToken: string;
    status: AgentCanvasReplyStatus;
    frame: AgentCanvasReplyFrameId;
    title: string;
    target: string;
  }> | null>(null);
  /**
   * A render-time mirror of the presentation above, read by the admission
   * effect without joining its dependency list.
   *
   * The effect *writes* this state, so depending on it would loop; but it also
   * has to know whether the person has already released this owner's frame.
   * Without that knowledge the release ping-pongs on phone: `Back to Review`
   * drops the peek hold, leaving peek flips `canvasReplyReady` back to false,
   * the effect re-runs and re-arms `busy`, and `busy` asks for peek again.
   */
  const canvasReplyStateRef = useRef<typeof canvasReply>(null);
  canvasReplyStateRef.current = canvasReply;

  /*
    CR8a-feed § 3.2 — the evidence the critics speak from, for the ONE frame
    the host is displaying.

    ## Why the workspace produces it
    A voice is a reading of a before/after pair, and only this file holds both
    halves of the pair for a speculative frame: the committed source document
    the review was derived from, and the exact lease under which the Canvas is
    presenting the derived one. `CriticFrameVoices` is deliberately unable to
    capture it — `inspectImage` samples the INSTALLED document, so a component
    that measured on its own would label committed pixels as the frame's
    (§ 3.2), which is the one mistake this feed exists to make impossible.

    ## Both halves are existing ports, and neither is a new capability
    The `after` half is cr3b's displayed-frame readback, whose own module
    docblock names this consumer: it re-validates the lease four times and has
    no fallback to the store. The `before` half is the shipped store-bound
    `inspectImage` against the review's own source document, cached per
    document identity so scrubbing cr3b's rail re-reads only the half that
    actually moved. The metric groups are the evaluator's own
    `AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1`, asked for across the same
    memoised dynamic edge the voices use, so this file names no threshold, no
    metric, and no critic code.

    ## What it may never become
    It produces readings and nothing else. No branch here approves, keeps,
    undoes, reverts, retries, or resolves anything; a failed import, a refused
    inspection, or a frame that moved mid-capture publishes nothing and the
    surface says so. Every capture is fenced by a monotonic generation and by
    the live lease's owner token, so a late result can never describe a frame
    that has been replaced.
  */
  const [canvasReplyFrameMeasurements, setCanvasReplyFrameMeasurements] =
    useState<readonly CanvasReplyMeasuredFrameV1[]>([]);
  /** Monotonic; every capture checks it before it publishes. */
  const canvasReplyMeasurementGenerationRef = useRef(0);
  /**
   * The committed half, cached by the source document's own identity.
   *
   * The rail can settle a dozen frames over one review, and all of them are
   * derived from the same committed document — re-reading it each time would
   * pay for a readback that cannot have changed. A different document or
   * revision misses the cache and is read again.
   */
  const canvasReplyBeforeInspectionRef = useRef<Readonly<{
    key: string;
    inspection: AgentImageInspectionV1 | null;
  }> | null>(null);

  /**
   * Ends the speculative frame, guarded by the exact owner AND lease tokens, so
   * a late cleanup can never clear a frame a re-admission just installed.
   * Clearing never resolves the proposal.
   */
  const clearCanvasReplyFrame = useCallback((): void => {
    const lease = canvasReplyLeaseRef.current;
    canvasReplyLeaseRef.current = null;
    // CR8a-feed — the readings go with the frame they describe, before anything
    // else happens. Bumping the generation also strands any capture still in
    // flight, so a reading for pixels that have just left the screen can never
    // arrive after this.
    canvasReplyMeasurementGenerationRef.current += 1;
    if (mountedRef.current) setCanvasReplyFrameMeasurements([]);
    if (lease) {
      actionsRef.current?.previewTransientDocument?.({
        kind: 'clear',
        ownerToken: lease.ownerToken,
        leaseToken: lease.leaseToken,
      });
    }
    if (mountedRef.current) {
      setCanvasReply((current) => (current === null ? current : Object.freeze({ ...current, status: 'idle' as const, frame: 'committed' as const })));
    }
  }, []);
  // CR2b — see the ref's own note: the plan resolver above ends this exact
  // lease through here rather than through a duplicate of it.
  clearCanvasReplyFrameRef.current = clearCanvasReplyFrame;

  /**
   * Measures one exact displayed frame and publishes the reading, or nothing.
   *
   * Fire-and-forget on purpose: it is called from the admission effect and from
   * the rail's settle, and neither may wait on a readback. In particular the
   * rail's own duration fuse is measured around `showStrengthFrame`, so a
   * measurement that blocked it could withdraw the handle for the whole tab —
   * a reading must never cost the operator a control.
   */
  const measureCanvasReplyFrameV1 = useCallback((input: {
    /**
     * What the displayed frame IS, in § 3.2's closed vocabulary.
     *
     * The unscrubbed frame is the proposal at its own proposed magnitude — a
     * shipped derivation at 100% — and a scrubbed one is wherever the hand has
     * put the handle, which is opaque by construction and deliberately not
     * offerable as an alternative to anybody.
     */
    readonly choice: CanvasReplyMeasuredFrameV1['choice'];
    readonly frame: DisplayedTransientFrameV1;
    readonly ownerToken: string;
    readonly sourceDocument: EditorDocument;
  }): void => {
    const canvasActions = actionsRef.current;
    const inspectCommitted = canvasActions?.inspectImage;
    const inspectDisplayed = canvasActions?.inspectDisplayedTransientFrame;
    if (!inspectCommitted || !inspectDisplayed) return;
    const generation = (canvasReplyMeasurementGenerationRef.current += 1);
    // The readings on screen describe the frame that has just been replaced,
    // so they are withdrawn before this capture starts rather than left to be
    // overwritten. A short gap is honest; a stale reading beside new pixels is
    // not.
    if (mountedRef.current) setCanvasReplyFrameMeasurements([]);
    /**
     * Every await below is a place the frame can be replaced, the review
     * resolved, or the workspace unmounted, so each one is followed by this.
     */
    const stillLive = (): boolean => canvasReplyMeasurementIsLiveV1({
      capturedGeneration: generation,
      currentGeneration: canvasReplyMeasurementGenerationRef.current,
      leaseOwnerToken: canvasReplyLeaseRef.current?.ownerToken ?? null,
      measuredOwnerToken: input.ownerToken,
      mounted: mountedRef.current,
    });
    void (async () => {
      let metrics: readonly AgentImageInspectionMetric[];
      try {
        metrics = await loadAgentCriticInspectionGroupsV1();
      } catch {
        // Offline before first use, or a failed chunk. The surface says the
        // checks are not measured; editing and review are untouched.
        return;
      }
      if (!stillLive()) return;
      // The displayed half first. It is the half a newer frame replaces, and
      // cr3b's readback refuses outright rather than substituting the store's
      // committed pixels for the speculative ones.
      const afterInspection = await inspectDisplayed(input.frame, { metrics, scope: 'document' });
      if (!stillLive() || afterInspection === null) return;
      const sourceKey = input.sourceDocument.id
        + ':' + input.sourceDocument.revision.toString();
      let cached = canvasReplyBeforeInspectionRef.current;
      if (cached === null || cached.key !== sourceKey) {
        const inspection = await inspectCommitted({
          documentId: input.sourceDocument.id,
          expectedDocument: input.sourceDocument,
          expectedRevision: input.sourceDocument.revision,
          metrics,
          scope: 'document',
        });
        if (!stillLive()) return;
        cached = Object.freeze({ inspection, key: sourceKey });
        canvasReplyBeforeInspectionRef.current = cached;
      }
      const beforeInspection = cached.inspection;
      if (!stillLive() || beforeInspection === null) return;
      setCanvasReplyFrameMeasurements([Object.freeze({
        afterInspection,
        beforeInspection,
        // The perceptual pair needs the ADR 0031 checkpoint diff, and the one
        // capability slot belongs to the run's own observation loop. Absent, the
        // two perceptual critics report "not measured" — cr8b's same reading of
        // the same shared capability.
        checkpointDiff: null,
        choice: input.choice,
        documentGeneration: agentRunDocumentGeneration(input.sourceDocument),
        documentId: input.sourceDocument.id,
        documentRevision: input.sourceDocument.revision,
        // CR1's frame id for the speculative option in its own group. The host
        // renders readings only for the frame it is displaying, so this is the
        // key it looks the evidence up by.
        frameId: 'proposal' as AgentCanvasReplyFrameId,
        // The offer's own token: it names run, action, document and revision,
        // which is exactly the lineage a reading may not cross.
        proposalFingerprint: input.ownerToken,
        reportGeneration: generation,
      })]);
    })();
  }, []);

  const resolvePendingProposalReview = useCallback(
    (decision: ProposalDecision, expected?: ProposalFeedbackReviewIdentity) => {
      const pending = pendingProposalReviewRef.current;
      if (expected && (!pending || pending.reviewIdentity !== expected.reviewIdentity ||
        pending.proposalVersion !== expected.proposalVersion || !mountedRef.current || stopRequestedRef.current ||
        controllerRef.current === null || controllerRef.current.signal.aborted || runIdRef.current === null ||
        runDocumentRef.current !== pending.document || proposalPreviewOperationRef.current !== null ||
        proposalOptionComparisonRef.current !== null || useEditorStore.getState().document !== pending.document)) return;
      retireProposalFeedbackDraft(pending?.reviewIdentity);
      if (decision === 'stop') approvedPlanReviewRef.current = null;
      // A pending plan card is a review surface too, and the two are never
      // pending at once, so this runs before the early return below.
      resolvePendingPlanReview('decline');
      if (!pending || pendingProposalReviewRef.current !== pending) return;
      let revisionSettled = false;
      if (decision === 'revise') {
        scheduleAgentRunProposalRevisionFocus({
          eligible: () =>
            revisionSettled &&
            stageRef.current === 'idle' &&
            controllerRef.current === null &&
            runIdRef.current === null &&
            pendingProposalReviewRef.current === null &&
            useEditorStore.getState().document === pending.document,
          focus,
          goalInput: 'goalInput',
        });
      }
      retireProposalOptionFocusIntent();
      pendingProposalReviewRef.current = null;
      // A staged strength-variant swap belongs to this review alone.
      if (decision !== 'approve') approvedProposalOverrideRef.current = null;
      // CR3 — and so does a staged release. Every non-approve decision revokes
      // the token outright: it is never retained for a later review, retry, or
      // repair, and a revoked token cannot be consumed even if it is found.
      if (decision !== 'approve') {
        const staged = approvedProposalStrengthHandoffRef.current;
        approvedProposalStrengthHandoffRef.current = null;
        if (staged) revokeAgentProposalStrengthReleaseV1(staged.release);
      }
      // CR1 — the speculative frame goes first, synchronously, so the checked
      // executor never runs while uncommitted pixels are on screen.
      clearCanvasReplyFrame();
      setCanvasReply(null);
      // A decision is not a peek exit: §4.2 gives the next stage's existing
      // focus policy the last word, so the pending review handoff is dropped.
      canvasReplyPeekExitPendingRef.current = false;
      teardownProposalPreview();
      setProposalOutcomeMemory(null);
      setPendingProposalReview(null);
      setFeedbackNotice(null);
      revisionSettled = pending.resolve(decision);
    },
    [
      clearCanvasReplyFrame,
      focus,
      resolvePendingPlanReview,
      retireProposalFeedbackDraft,
      retireProposalOptionFocusIntent,
      teardownProposalPreview,
    ],
  );

  const awaitProposalReview = useCallback(
    (
      actionId: string,
      conversation: AgentConversationInputV1,
      details: ProposalReviewDetails | null,
      expectation: AgentOutcomeExpectationParseV1 | null,
      proposal: AgentProposalV1,
      planRelation: ProposalPlanRelation,
      reviewDocument: EditorDocument,
      signal: AbortSignal,
    ): Promise<ProposalDecision> =>
      new Promise((resolve) => {
        const reviewIdentity = Symbol();
        const proposalVersion = Symbol();
        let settled = false;
        const finish = (decision: ProposalDecision) => {
          if (settled) return false;
          settled = true;
          retireProposalFeedbackDraft(reviewIdentity);
          signal.removeEventListener('abort', abort);
          resolve(decision);
          return true;
        };
        const abort = () => {
          if (pendingProposalReviewRef.current?.resolve === finish) {
            resolvePendingProposalReview('stop');
          } else {
            finish('stop');
          }
        };
        // Install this before rendering the actionable review UI. Abort/Stop wins
        // even if a click and a late provider completion occur in the same tick.
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) return abort();
        const pending: PendingProposalReview = Object.freeze({
          actionId,
          reviewIdentity,
          proposalVersion,
          conversation,
          details,
          expectation,
          proposal,
          planRelation,
          document: reviewDocument,
          previewRequest: proposalPreviewableRequest(proposal, reviewDocument),
          resolve: finish,
        });
        retireCircleItReview();
        retireProposalOptionFocusIntent();
        beginProposalFeedbackDraft({ reviewIdentity, proposalVersion });
        pendingProposalReviewRef.current = pending;
        // ADR 0062: the opt-in is card-local and default-unchecked, exactly
        // like the plan card's share-previews checkbox above.
        preauthorizeRepairCheckedRef.current = false;
        setPreauthorizeRepairChecked(false);
        setPendingProposalReview(pending);
      }),
    [beginProposalFeedbackDraft, resolvePendingProposalReview, retireCircleItReview, retireProposalFeedbackDraft, retireProposalOptionFocusIntent],
  );

  /** ADR 0062 — the opt-in's onChange; consumed at approve time, below. */
  const onPreauthorizeRepairChange = useCallback((checked: boolean) => {
    preauthorizeRepairCheckedRef.current = checked;
    setPreauthorizeRepairChecked(checked);
  }, []);

  /**
   * CR6b — retires the post-edit change marks. Idempotent, and lease-scoped:
   * both the owner token and the lease token must still match, so a late clear
   * cannot take down a presentation published after it.
   */
  const clearHotspotMarks = useCallback(() => {
    const lease = hotspotMarksLeaseRef.current;
    hotspotMarksLeaseRef.current = null;
    // CR6c — the phone seat ends wherever the marks end, and this is the ONE
    // retirement: Keep on the strip, the next commit, Stop, Clear, a document
    // replacement and closing the workspace all arrive here. The seat is
    // dropped unconditionally, ahead of the early return, because a seat with
    // no lease is a strip over nothing.
    setHotspotMarksSeat(null);
    hotspotReadMarkIdRef.current = null;
    if (!lease) return;
    actionsRef.current?.presentTransientCanvasMarks({
      kind: 'clear',
      leaseToken: lease,
      ownerToken: hotspotMarksOwnerToken,
    });
  }, [hotspotMarksOwnerToken]);

  const clearRunForDocumentChange = useCallback(() => {
    retireProposalOptionFocusIntent();
    retirePendingInstantAudition();
    const pendingPreRunRegionPause = pendingPreRunRegionPauseRef.current;
    if (pendingPreRunRegionPause) pendingPreRunRegionPause.retired = true;
    if (autopilotTaskRef.current !== null)
      settleAutopilot('uncertain');
    revokePreviewConsentGrants();
    // A same-id/revision replacement is still a different authority object.
    // Detach every live-run witness before the new document can prepare or
    // dispatch a provider turn; the redacted Jobs record remains durable.
    providerExecutionGenerationRef.current += 1;
    stopRequestedRef.current = true;
    // CR6b: a document replacement means the measured frame is gone.
    clearHotspotMarks();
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
    setRunUnservedClauses(null);
    planPresetResolutionsRef.current = [];
    approvedPlanReviewRef.current = null;
    // CR3c: and so is any strength released on that run's plan card. The token
    // would refuse at consume anyway — it is sealed to the exact document
    // object, revision and generation — but a dead row must not outlive the
    // document it described.
    approvedPlanActionIdRef.current = null;
    discardPlanStrengthRelease();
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
    acceptedMutationLedgerRef.current = EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
    setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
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
    // Both additions are useCallback([]) identities over refs/setters; listing
    // them cannot change when this document-boundary callback is recreated.
    clearHotspotMarks,
    clearModelFeedbackState,
    commitDeferredResults,
    discardPlanStrengthRelease,
    invalidatePreviewAuthority,
    resetRepairState,
    retirePendingInstantAudition,
    retireProposalOptionFocusIntent,
    resolvePendingProposalReview,
    revokePreviewConsentGrants,
    settleAutopilot,
    setStage,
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
    if (automationTransientBranchActive(useEditorStore.getState())
      || isCreativeSeriesOwnedTransientV1({ runId: runIdRef.current, sourceDocument: runDocumentRef.current, currentDocument })) return;
    const changed = documentIdentityRef.current !== currentDocument;
    if (!changed) return;
    const pendingPreRunRegionPause = pendingPreRunRegionPauseRef.current;
    if (
      pendingPreRunRegionPause &&
      pendingPreRunRegionPause.document !== currentDocument
    )
      pendingPreRunRegionPause.retired = true;
    if (
      runDocumentRef.current !== null &&
      runDocumentRef.current !== currentDocument
    ) {
      documentIdentityRef.current = currentDocument;
      clearRunForDocumentChange();
      return;
    }
    const pendingCapture = pendingPostCommitPreviewCaptureRef.current;
    const liveDocument = useEditorStore.getState().document;
    const recoveryWitness = localReviewRecoveryRef.current;
    if (
      pendingCapture &&
      pendingPostCommitPreviewCaptureIsCurrent({
        currentGeneration: previewGenerationRef.current,
        currentToken: pendingPostCommitPreviewCaptureRef.current,
        effectDocument: currentDocument,
        liveDocument,
        recoveryWitness,
        token: pendingCapture,
      })
    ) {
      documentIdentityRef.current = currentDocument;
      return;
    }
    documentIdentityRef.current = currentDocument;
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
      reviewFocusRequestedRef.current !== preview?.generation ||
      preview?.document !== currentDocument
    )
      return;
    const request = {
      preventScroll: true,
      scrollIntoView: { block: 'start' as const },
      scrollWithin: '[data-agent-workspace-body]',
      target: previewPendingRef.current
        ? ['reviewRequiredHeading', 'reviewConsent'] as const
        : 'reviewRequiredHeading' as const,
    };
    const outcome = focus.resolve(request);
    if (outcome === 'no-target') return;
    observeReviewHandoff({ key: preview, request }, outcome);
    reviewFocusRequestedRef.current = null;
  }, [currentDocument, focus, observeReviewHandoff, preview, previewTransferState, stage, statusCode]);

  useEffect(() => {
    if (rendererRecoveryRequired) focus.now('rendererWarning');
  }, [focus, rendererRecoveryRequired]);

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
      retireProposalOptionFocusIntent();
      retirePendingInstantAudition();
      const pendingPreRunRegionPause = pendingPreRunRegionPauseRef.current;
      if (pendingPreRunRegionPause) pendingPreRunRegionPause.retired = true;
      settleAutopilot('stopped');
      mountedRef.current = false;
      instantAdmissionEpochRef.current += 1;
      const instantTeardownGrant =
        instantPreparationOwnerRef.current ?? instantGrantRef.current;
      instantPreparationOwnerRef.current = null;
      instantGrantRef.current = null;
      instantAdmissionRestoreRef.current = null;
      if (instantTeardownGrant) {
        actionsRef.current?.releaseTransientComparisonCheckpoint(
          instantTeardownGrant.comparisonHandle,
        );
      }
      previewGenerationRef.current += 1;
      consentGenerationRef.current = null;
      consentProfileRef.current = null;
      localReviewRecoveryRef.current = null;
      selectRectReviewProposalRef.current = null;
      selectRectReviewLiveRef.current = null;
      controllerRef.current?.abort();
      revokeAgentAutopilotTaskGrantV1(autopilotTaskRef.current?.grant);
      autopilotExecutionEpochRef.current += 1;
      autopilotAdmissionControllerRef.current?.abort();
      autopilotAdmissionControllerRef.current = null;
      if (autopilotDeadlineRef.current !== null) clearTimeout(autopilotDeadlineRef.current);
      autopilotDeadlineRef.current = null;
      autopilotTaskRef.current = null;
      autopilotOutputRef.current = null;
      providerExecutionGenerationRef.current += 1;
      candidateGenerationRef.current += 1;
      procedureExecutionGenerationRef.current += 1;
      executionOwnerRef.current = null;
      approvedProposalOverrideRef.current = null;
      // CR3 — Stop, Clear, and unmount all kill a staged release, on either
      // seat: the proposal review's handoff and the plan card's staged row.
      {
        const staged = approvedProposalStrengthHandoffRef.current;
        approvedProposalStrengthHandoffRef.current = null;
        if (staged) revokeAgentProposalStrengthReleaseV1(staged.release);
      }
      approvedPlanActionIdRef.current = null;
      approvedPlanReviewRef.current = null;
      discardPlanStrengthRelease();
      // Unmount teardown: the coordinator cancels its live branch
      // cooperatively and proves restore before resolving.
      proposalPreviewCoordinatorRef.current?.dispose();
      proposalPreviewCoordinatorRef.current = null;
      // CR6b: the change marks are transient and workspace-scoped, so closing
      // the workspace takes them off the photograph. The clear needs BOTH
      // tokens, so a stale one can never erase a newer presentation.
      clearHotspotMarks();
    },
    [
      clearHotspotMarks,
      discardPlanStrengthRelease,
      retirePendingInstantAudition,
      retireProposalOptionFocusIntent,
      settleAutopilot,
    ],
  );

  // ── 4. Exact preview preparation ──

  const prepareExactPreview = useCallback(
    async (
      options: {
        resetVisualBudget?: boolean;
        requestReviewFocus?: boolean;
        purpose?: 'provider-review' | 'post-commit-review' | 'local-recovery';
        preRunRegionPauseOrigin?: NonNullable<
          typeof pendingPreRunRegionPauseRef.current
        > | null;
      } = {},
    ): Promise<PreparedPreview | null> => {
      if (previewPreparationRef.current) return null;
      retireCircleItReview();
      const purpose = options.purpose ?? 'provider-review';
      let pendingCapture: PendingPostCommitPreviewCapture | null = null;
      // Revoke an older checked preview synchronously, before the first await.
      // A late capture can only publish if this exact generation remains live.
      const generation = invalidatePreviewAuthority({
        preserveLocalRecovery: purpose !== 'provider-review',
      });
      reviewFocusRequestedRef.current = options.requestReviewFocus ? generation : null;
      previewPreparationRef.current = true;
      previewPreparationPurposeRef.current = purpose;
      setPreviewPreparationActive(true);
      const api = window.gimpshopAutomation;
      const expectedDocument = useEditorStore.getState().document;
      const captureTask = autopilotTaskRef.current;
      const previewSourceBinding = currentPreviewSourceBinding();
      let releaseAutopilotPreparation: (() => void) | null = null;
      const releasePreparation = () => {
        releaseAutopilotPreparation?.();
        releaseAutopilotPreparation = null;
        previewPreparationPurposeRef.current = null;
        previewPreparationRef.current = false;
        if (mountedRef.current) setPreviewPreparationActive(false);
      };
      const previewCaptureIdentityIsCurrent = () =>
        mountedRef.current &&
        previewGenerationRef.current === generation &&
        useEditorStore.getState().document === expectedDocument &&
        currentPreviewSourceBinding().runSource === previewSourceBinding.runSource &&
        currentPreviewSourceBinding().providerTransportKind === previewSourceBinding.providerTransportKind;
      let before: AutomationEditorStatus | undefined;
      try {
        before = api?.getStatus();
      } catch {
        setStage('stopped');
        addTimeline('exact-preview-unavailable', 'failed');
        releasePreparation();
        return null;
      }
      const visualCount = options.resetVisualBudget ? 0 : visuals;
      if (visualCount >= activeRunBudgetRef.current.maxVisualObservations) {
        setStage('finished');
        addTimeline('visual-budget-exhausted', 'rejected');
        releasePreparation();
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
        releasePreparation();
        return null;
      }
      const beforeDocument = before.document;
      const preRunRegionPauseOrigin = options.preRunRegionPauseOrigin;
      if (
        preRunRegionPauseOrigin !== null &&
        preRunRegionPauseOrigin !== undefined &&
        pendingPreRunRegionPauseRef.current === preRunRegionPauseOrigin
      )
        preRunRegionPauseOrigin.retired = true;
      const recoveryWitness = localReviewRecoveryRef.current;
      if (
        purpose === 'post-commit-review' &&
        recoveryWitness?.document === expectedDocument &&
        recoveryWitness.revision === beforeDocument.revision
      ) {
        pendingCapture = Object.freeze({
          document: expectedDocument,
          generation,
        });
        pendingPostCommitPreviewCaptureRef.current = pendingCapture;
      }
      setStage('preparing-preview');
      setStatusCode('preparing-exact-preview');
      releaseAutopilotPreparation = captureTask ? acquireAgentAutopilotPreparationV1() : null;
      try {
        const previewIsCurrent = () => {
          if (!previewCaptureIdentityIsCurrent()) return false;
          const after = api.getStatus();
          return previewCaptureIdentityIsCurrent() && statusFenceMatches(before, after);
        };
        const adaptiveCapture = await captureAdaptiveAgentPreview({
          capture: async () => {
            if (captureTask) {
              if (captureTask.epoch !== autopilotExecutionEpochRef.current || autopilotAdmissionControllerRef.current?.signal.aborted
                || !expectedDocument || !consumeAgentAutopilotVisualObservationV1(captureTask.grant, {
                  runId: captureTask.runId, executionEpoch: captureTask.epoch, nowMs: now(),
                  outputDocument: { id: expectedDocument.id, revision: expectedDocument.revision, generation: agentRunDocumentGeneration(expectedDocument) },
                  outputDocumentObject: expectedDocument,
                })) {
                settleAutopilot('budget', captureTask.epoch);
                throw new Error('autopilot-visual-allowance-unavailable');
              }
              captureTask.metrics.visuals += 1;
              setVisuals(captureTask.metrics.visuals);
            }
            return actions.snapshotComposite({
              documentId: beforeDocument.id,
              expectedDocument,
              expectedRevision: beforeDocument.revision,
              includeDataUrl: true,
              maxBytes: AGENT_PREVIEW_MAX_BYTES,
              // ADR 0033 fidelity raise: capture at the 1024 protocol ceiling.
              maxEdge: AGENT_PREVIEW_INITIAL_EDGE,
              minEdge: AGENT_PREVIEW_MIN_EDGE,
            });
          },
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
        const planAutoConsented = !localOnly && planPreviewConsentIsLive();
        // ADR 0061: a segment grant consents to the TRANSFER only. It
        // deliberately does not set `planConsentGenerationRef`, which is
        // what makes an approved plan also skip Review & Continue at the
        // auto-continue effect. Consent is not approval.
        const segmentAutoConsented =
          !localOnly && !planAutoConsented && segmentPreviewConsentIsLive();
        const autoConsented = planAutoConsented || segmentAutoConsented;
        setPreview(prepared);
        setPreviewTransferState(localOnly ? 'local-only' : 'awaiting-consent');
        previewPendingRef.current = !localOnly;
        consentGenerationRef.current = autoConsented ? generation : null;
        consentProfileRef.current = autoConsented ? 'interactive-s' : null;
        planConsentGenerationRef.current = planAutoConsented ? generation : null;
        segmentConsentGenerationRef.current = segmentAutoConsented
          ? generation
          : null;
        if (segmentAutoConsented) segmentObservationsSpentRef.current += 1;
        setConsented(autoConsented);
        if (!captureTask) setVisuals((count) => (options.resetVisualBudget ? 1 : count + 1));
        if (localOnly) {
          setStage('stopped');
          addTimeline('final-preview-prepared-locally', 'ok');
        } else {
          setStage('awaiting-consent');
          addTimeline('exact-preview-prepared', 'ok');
        }
        return prepared;
      } catch {
        if (!previewCaptureIdentityIsCurrent()) {
          if (mountedRef.current) {
            if (stageRef.current === 'preparing-preview') setStage('idle');
            setStatusCode((current) =>
              current === 'preparing-exact-preview'
                ? 'preview-cancelled'
                : current,
            );
          }
          return null;
        }
        setStage('stopped');
        if (purpose !== 'provider-review') {
          rendererRecoveryRequiredRef.current = true;
          setRendererRecoveryRequired(true);
        }
        addTimeline('exact-preview-unavailable', 'failed');
        return null;
      } finally {
        if (
          pendingCapture
        ) {
          pendingPostCommitPreviewCaptureRef.current =
            retireCompletedPostCommitPreviewCapture(
              pendingPostCommitPreviewCaptureRef.current,
              pendingCapture,
            );
        }
        releasePreparation();
      }
    },
    [
      actions,
      addTimeline,
      now,
      settleAutopilot,
      currentPreviewSourceBinding,
      invalidatePreviewAuthority,
      retireCircleItReview,
      planPreviewConsentIsLive,
      segmentPreviewConsentIsLive,
      setStage,
      visuals,
    ],
  );

  // ── 5. Proposal execution and mutation fencing ──

  const executeProposal = useCallback(
    async (
      proposal: AgentProposalV1,
      actionId: string,
      actionDigest: string,
      basedOnObservationDigest: string,
      turn: number,
      runGoal: string,
      observedStatus: AutomationEditorStatus,
      observedDocument: EditorDocument,
      observation: Awaited<ReturnType<typeof buildAgentObservationV1>>,
      signal: AbortSignal,
      approvedPlanStep: AgentExecutionPolicyOptions['approvedPlanStep'],
      /*
        CR3d / ADR 0069 — the consumed unplanned-keyless release, or `null`.

        It is an explicit PARAMETER rather than a ref on purpose: the reader of
        this function must be able to see, from the signature alone, that a
        numeric authority can arrive here, and the parity and consent scans read
        this file as text. A ref would hide the authority's path from both.

        The run loop is its only supplier, and it supplies it only after
        `consumeAgentProposalStrengthReleaseV1` returned `ok` for an
        `unplanned-keyless` token on the run's recorded keyless source. Passing
        it makes exactly one term provable — the exact numeric args — and every
        other policy check below runs unchanged.
      */
      operatorReleasedProposal: AgentProposalStrengthReleaseV1 | null,
      /*
        OAS M2 (ADR 0088) — `region-pause` is a fourth non-terminal outcome,
        distinct from `pause` because the driver settles an ordinary Autopilot
        pause and must never settle this one. `agentRunPauseSettlementV1` holds
        the difference.
      */
    ): Promise<'continue' | 'continue-after-uncommitted-failure' | 'pause' | 'region-pause' | 'finish' | 'stop'> => {
      // Capture before async fences so an old result cannot adopt a newer checkpoint.
      const proposalCheckpointEpoch = checkpointEpochRef.current;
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
      const regionPauseCurrent = () =>
        mountedRef.current &&
        assertRunStillActive() &&
        useEditorStore.getState().document === observedDocument;
      if (stoppedBeforeExecution()) return 'stop';
      const revisionBefore = observedStatus.document?.revision ?? 0;
      /*
        OAS M4c (ruling 5b) — the REVIEWED run's spatial path pauses in place
        exactly as M2 made the task run's do: the same opener, the same
        retained advice, the same `region-pause` outcome the settlement rule
        answers `null` for. The reviewed-mask execution runs inside the pause
        through the reviewed-mask canvas actions; on settlement or cancel the
        run is still `paused` here, and the person's own Review & Continue and
        Stop are the ways on. When the pause cannot open (no Library target)
        the run still pauses, with the failure named in the timeline, rather
        than settling or offering a control that would refuse.
      */
      const pauseReviewedRunForLocalRegionReview = async (): Promise<
        'pause' | 'region-pause' | 'stop'
      > => {
        if (!regionPauseCurrent()) return 'stop';
        addTimeline('local-region-review-required', 'ok', turn);
        const opened = (await openRegionPauseRef.current?.('run', regionPauseCurrent)) ?? false;
        if (!regionPauseCurrent()) return 'stop';
        setStage('paused');
        return opened ? AGENT_RUN_REGION_PAUSE_OUTCOME_V1 : 'pause';
      };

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
        const prepared = await prepareExactPreview({ requestReviewFocus: true });
        if (
          !mountedRef.current || checkpointEpochRef.current !== proposalCheckpointEpoch ||
          useEditorStore.getState().document !== observedDocument
        ) return 'finish';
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
          addTimeline('turn-budget-exhausted', 'ok', turn);
          if (prepared) {
            previewPendingRef.current = false;
            setPreviewTransferState('local-only');
            setConsented(false);
            addTimeline('final-preview-prepared-locally', 'ok', turn);
          }
          setStage('finished');
          return 'finish';
        }
        if (autopilotTaskRef.current !== null) {
          if (!prepared) {
            settleAutopilot('uncertain');
            return 'finish';
          }
          setAutopilotRun({ kind: 'working', operation: 'inspect-document', stage: 'checking-output' });
          setAutopilotDispatchPending(true);
        }
        return 'pause';
      };

      if (agentGoalRequiresLocalRegionReview(runGoal)) {
        if (autopilotTaskRef.current !== null) {
          // ADR 0088: the run pauses in place instead of settling. Nothing is
          // spent here — no turn, request, observation or mutation attempt —
          // and the task grant is neither revoked nor widened. The stage moves
          // only once the pause has actually opened; when it cannot, the base
          // `unsupported` settlement stands rather than a run left waiting for
          // a surface that will not mount.
          const opened = (await openRegionPauseRef.current?.('run', regionPauseCurrent)) ?? false;
          if (!regionPauseCurrent()) return 'stop';
          if (!opened) {
            settleAutopilot('unsupported');
            return 'finish';
          }
          setStage('paused');
          return AGENT_RUN_REGION_PAUSE_OUTCOME_V1;
        }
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
        return pauseReviewedRunForLocalRegionReview();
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
        if (autopilotTaskRef.current !== null) {
          settleAutopilot('unsupported');
          return 'finish';
        }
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
        return pauseReviewedRunForLocalRegionReview();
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
        if (autopilotTaskRef.current !== null) {
          const hasProvenMutation = agentJournalHasPostMutationVisualEvidenceV1(
            combinedRawJournal(cumulativeRawJournalRef.current, journalRef.current),
          );
          settleAutopilot(
            proposal.outcomeCode === 'completed' && hasProvenMutation && mutationsRef.current > 0 ? 'created'
              : proposal.outcomeCode === 'completed' ? 'unsupported'
              : proposal.outcomeCode === 'budget-exhausted' ? 'budget'
                : hasProvenMutation ? 'partial' : 'unsupported',
          );
        }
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
        if (autopilotTaskRef.current !== null) {
          settleAutopilot('partial');
        }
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
      const task = autopilotTaskRef.current;
      // Export is intentionally outside the Autopilot domain. Refuse before
      // deriving a call proof so it reports the truthful unsupported clause.
      if (task !== null && proposal.tool === 'gimpshop.request_export') {
        settleAutopilot('unsupported');
        return 'finish';
      }
      const autopilotProofInput: AgentAutopilotCallProofInputV1 | null =
        task?.grant && task.output === observedDocument && runIdRef.current
          ? {
              actionDigest,
              actionId,
              basedOnObservationDigest,
              executionEpoch: autopilotExecutionEpochRef.current,
              initialGoal: task.goal,
              nowMs: now(),
              operationPolicySnapshot: task.operationPolicySnapshot,
              outputDocument: {
                generation: agentRunDocumentGeneration(observedDocument),
                id: observedDocument.id,
                revision: observedDocument.revision,
              },
              outputDocumentObject: observedDocument,
              providerRecipient: task.providerRecipient,
              runId: runIdRef.current,
              runSource: task.runSource,
              sourceDocument: task.source ? {
                generation: agentRunDocumentGeneration(task.source),
                id: task.source.id,
                revision: task.source.revision,
              } : null,
              sourceDocumentObject: task.source,
              toolCall: call,
            }
          : null;
      const autopilotProof = autopilotProofInput
        ? deriveAgentAutopilotCallProofV1(task?.grant, autopilotProofInput)
        : null;
      if (autopilotTaskRef.current !== null && (!autopilotProofInput || !autopilotProof)) {
        settleAutopilot('uncertain');
        setStage('stopped');
        return 'stop';
      }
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
          /*
            CR3d / ADR 0069 — the two halves of one fence, stated together.

            `runSource` is the RUN's recorded locked source, never the
            provisional `effectiveRunSource`: the policy option must key on the
            seat that actually ran, and a resolved-from-`'auto'` value would
            read an unanswered companion probe as a keyless choice. The token
            carries its own `'local-planner'` from mint and was consumed against
            this same recorded source, so a provider run fails all three.
          */
          runSource: runSourceRef.current,
          operatorReleasedProposal,
          ...(autopilotProof && autopilotProofInput
            ? { autopilotCallProof: autopilotProof, autopilotCallProofContext: (() => {
              const { toolCall: _toolCall, ...context } = autopilotProofInput;
              return context;
            })() }
            : {}),
          status: currentStatus,
        });
      } catch {
        addTimeline('execution-policy-check-failed', 'failed', turn);
        setStage('stopped');
        return 'stop';
      }
      if (policy.disposition === 'local-region-review-required') {
        if (autopilotTaskRef.current !== null) {
          settleAutopilot('unsupported');
          return 'finish';
        }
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
        return pauseReviewedRunForLocalRegionReview();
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
        return 'continue-after-uncommitted-failure';
      }

      if (proposal.tool === 'gimpshop.request_export') {
        if (autopilotTaskRef.current !== null) {
          settleAutopilot('unsupported');
          return 'finish';
        }
        setAgentExportRequest(proposal.args as unknown as AgentExportRequestV1);
        journalRef.current = appendJournal(journalRef.current, turn, actionId, 'execution', proposal.tool, 'ok', 'none', revisionBefore, revisionBefore, 'review-required', null);
        addTimeline('agent-export-review-requested', 'ok', turn);
        setStage('paused');
        return 'pause';
      }

      if (stoppedBeforeExecution()) return 'stop';
      setStage('executing');
      if (task) {
        const operationClass = classifyAgentAutopilotCallDomainV1(call)?.operationClass;
        setAutopilotRun({ kind: 'working', stage: 'applying-edit',
          operation: operationClass === 'text-creation' ? 'create-text'
            : operationClass === 'portable-looks' ? 'apply-look'
            : operationClass === 'non-destructive-effects' ? 'apply-adjustment'
            : operationClass === 'canvas-size' ? 'resize-canvas'
            : operationClass === 'selection-algebra' ? 'update-selection'
            : operationClass === 'layer-transform' || operationClass === 'raster-layer-flip' ? 'transform-layer'
            : operationClass === 'inspect-document' ? 'inspect-document' : 'edit-layer' });
      }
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
      let takenCheckpoint: AgentMutationCheckpoint | null = null;
      const takePriorCheckpoint = (): AgentMutationCheckpoint | null => {
        const checkpoint = mutationCheckpointRef.current;
        mutationCheckpointRef.current = null;
        takenCheckpoint = checkpoint;
        return checkpoint;
      };
      const acceptedSuccessorRef: {
        current: {
          document: EditorDocument;
          revision: number;
          ledger: AgentAcceptedMutationLedgerV1;
        } | null;
      } = { current: null };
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
        acceptedSuccessorRef.current = {
          document: successor,
          revision: successor.revision,
          ledger: acceptedMutationLedgerRef.current,
        };
        runDocumentRef.current = successor;
      };
      // Capture the exact pre-execution history in this owner too. The local
      // executor normally returns the same opaque checkpoint, but rebuilding
      // it here means the repair driver never has to trust an unchecked token
      // supplied across its call boundary (and the capture simply fails if a
      // reentrant history change occurred before publication).
      const stateBeforeExecution = useEditorStore.getState();
      if (proposalConsumesMutationV1(proposal) && autopilotProof && autopilotProofInput && !consumeAgentAutopilotCallProofV1(autopilotProof, autopilotProofInput)) {
        revokeAgentAutopilotTaskGrantV1(task?.grant);
        settleAutopilot('uncertain');
        setStage('stopped');
        return 'stop';
      }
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
      const acceptedPublication = acceptedSuccessorRef.current;
      const acceptedSuccessor = acceptedPublication?.document ?? null;
      if (
        result.kind === 'committed' &&
        (acceptedSuccessor === null ||
          documentAfterExecution !== acceptedSuccessor ||
          result.revisionAfter !== acceptedPublication?.revision ||
          acceptedSuccessor.revision !== acceptedPublication.revision ||
          acceptedMutationLedgerRef.current !== acceptedPublication.ledger)
      ) {
        clearRunForDocumentChange();
        return 'stop';
      }
      if (result.kind === 'committed' && proposalConsumesMutationV1(proposal) && autopilotProof && task?.grant && acceptedSuccessor) {
        const checkpoint = result.priorCheckpointConsumed ? takenCheckpoint : result.checkpoint;
        if (!advanceAgentAutopilotCommittedSuccessorV1(task.grant, {
          checkpoint,
          executionEpoch: autopilotExecutionEpochRef.current,
          nowMs: now(),
          predecessorObject: observedDocument,
          proof: autopilotProof,
          runId: runIdRef.current ?? '',
          successorGeneration: agentRunDocumentGeneration(acceptedSuccessor),
          successorObject: acceptedSuccessor,
        })) {
          revokeAgentAutopilotTaskGrantV1(task.grant);
          clearRunForDocumentChange();
          return 'stop';
        }
        // The grant itself advances its exact output fence. Keep the task's
        // public identity in lockstep so the next preview/request/proof binds
        // to that successor rather than the initial clone.
        if (autopilotTaskRef.current === task) {
          task.metrics.successes += 1;
          task.metrics.effectiveMutations += proposal.tool === 'gimpshop.revert_last_agent_change' ? -1 : 1;
          autopilotTaskRef.current = { ...task, output: acceptedSuccessor };
          autopilotOutputRef.current = acceptedSuccessor;
        } else {
          revokeAgentAutopilotTaskGrantV1(task.grant);
          return 'stop';
        }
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
        if (!result.priorCheckpointConsumed) {
          if (autopilotProof) {
            mutationCheckpointRef.current = result.checkpoint;
          } else {
          const committedState = useEditorStore.getState();
          const expectedCommand =
            committedState.history.undoStack[
              committedState.history.undoStack.length - 1
            ];
          const recaptured =
            acceptedSuccessor && expectedCommand
              ? captureAgentMutationCheckpoint({
                  beforeDocument: observedDocument,
                  afterDocument: acceptedSuccessor,
                  beforeHistory: stateBeforeExecution.history,
                  state: committedState,
                  expectedCommand,
                  actionDigest,
                })
              : null;
          mutationCheckpointRef.current =
            recaptured?.ok === true
              ? recaptured.checkpoint
              : verifyAgentMutationCheckpointTransition(
                    result.checkpoint,
                    observedDocument,
                    acceptedSuccessor ?? observedDocument,
                    committedState.history,
                  )
                ? result.checkpoint
                : null;
          }
        }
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
        // AC1: acceptance must agree with the exact publication captured before
        // the executor yielded. The ledger alone never identifies a successor.
        // ADR 0026 refunds can outlive the bounded recorder: overflow still
        // poisons only exports, never changes the run's mutation authority.
        // Its exact pre-append identity was checked above even in that case.
        const ledgerBefore = acceptedPublication?.ledger;
        const ledgerAfter = acceptedMutationLedgerRef.current;
        const acceptedEntry = ledgerAfter.entries.at(-1);
        const ledgerMatches = ledgerBefore && (ledgerAfter.overflowed
          ? ledgerBefore.overflowed
            ? ledgerAfter === ledgerBefore
            : ledgerBefore.entries.length === MAX_AGENT_RUN_PROCEDURE_LEDGER_ENTRIES &&
              ledgerAfter.entries === ledgerBefore.entries
          : ledgerAfter.entries.length === ledgerBefore.entries.length + 1 &&
            acceptedEntry?.tool === proposal.tool &&
            acceptedEntry.revisionBefore === result.revisionBefore &&
            acceptedEntry.revisionAfter === acceptedPublication.revision);
        if (
          !ledgerMatches ||
          useEditorStore.getState().document !== acceptedSuccessor ||
          runDocumentRef.current !== acceptedSuccessor
        ) {
          clearRunForDocumentChange();
          return 'stop';
        }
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
        const textStop = existingTextUpdateStopOutcome(proposal.tool, result);
        if (textStop) {
          journalRef.current = appendJournal(journalRef.current, turn, actionId, 'execution', proposal.tool,
            textStop.satisfied ? 'ok' : 'failed', 'none', revisionBefore, result.revision,
            textStop.satisfied ? 'validated' : 'no-safe-action', textStop.satisfied ? null : 'execution-failed');
          addTimeline(textStop.code, textStop.satisfied ? 'ok' : 'rejected', turn);
          setStage('stopped');
          return 'stop';
        }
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
        return 'continue-after-uncommitted-failure';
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
      // Both additions are useCallback([]) identities over refs/setters; they
      // make the authority callback complete without changing its identity.
      clearModelFeedbackState,
      clearRunForDocumentChange,
      consumeRemainingMutationAuthority,
      now,
      prepareExactPreview,
      recordOneMutation,
      runtime,
      setStage,
      settleAutopilot,
    ],
  );

  // ── 6. Serial run orchestration ──

  const run = useCallback(async () => {
    const api = window.gimpshopAutomation;
    const reviewedPreview = preview;
    const needsConsent = previewPendingRef.current;
    const autopilotTask = autopilotTaskRef.current;
    const settleThisAutopilot = (outcome: Extract<AutopilotRunStateV1, { kind: 'terminal' }>['outcome']) => settleAutopilot(outcome, autopilotTask?.epoch ?? -1);
    /*
     * OAS M4 (ADR 0088, root's decision 9): this keys on the RUNG, never on
     * the grant's presence. It is the switch for every autopilot-only branch
     * in the run loop — the task transport, the autopilot budget, the
     * `interactionMode` on the wire, the settlement rows — and all of them
     * describe ADR 0087's one-prompt run, which is rung A alone. Today no
     * other rung can reach this loop (a `checked-local` grant pauses at the
     * intake fence, and no non-task grant can reserve a provider turn at
     * all), so the clause changes no behaviour; it makes the property
     * structural instead of a consequence of where the other fences happen to
     * sit — the same correction item 8a made at the reservation sites.
     */
    const autopilotActive =
      autopilotTask !== null &&
      autopilotProofRuleRef.current === 'task' &&
      reviewedPreview?.document === autopilotTask.output;
    // IMP15 lane E — a continuing run keeps its locked source; a fresh run
    // resolves the selector. Only the Gemini source needs a ready companion.
    const sourceForRun = autopilotTask?.runSource ??
      (runIdRef.current !== null ? runSourceRef.current : effectiveRunSource);
    const providerVariantForRun =
      sourceForRun === 'gemini'
        ? autopilotTask ? autopilotTask.providerKind : runIdRef.current !== null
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
      autopilotTask !== null || sourceForRun === 'local-planner' ||
      (isAgentBrowserProviderSourceV1(sourceForRun)
        ? runIdRef.current !== null
          ? runBrowserTransportRef.current !== null
          : (autopilotTask !== null || browserProviderArmedRef.current) &&
            storedBrowserProvidersRef.current.includes(sourceForRun)
        : companionState === 'ready' &&
          providerVariantForRun !== null &&
          providerTransportKindRef.current === providerVariantForRun);
    const autopilotPreviewAuthority = autopilotActive &&
      (autopilotTask?.grant !== null || runIdRef.current === null) &&
      currentDocument === autopilotTask.output &&
      reviewedPreview?.runSource === autopilotTask.runSource &&
      reviewedPreview.providerTransportKind === autopilotTask.providerKind &&
      !autopilotAdmissionControllerRef.current?.signal.aborted;
    if (controllerRef.current || executionOwnerRef.current !== null || commonRunAdmissionRef.current?.pending) return;
    if (
      !api ||
      !sourceForRunReady ||
      !executionAvailable ||
      !(autopilotTask?.goal ?? goal).trim() ||
      !reviewedPreview ||
      controllerRef.current ||
      executionOwnerRef.current !== null ||
      !(autopilotTask ? autopilotPreviewAuthority && previewAuthorityMatches(reviewedPreview, false) : previewAuthorityMatches(reviewedPreview, needsConsent))
    ) {
      if (autopilotTask) settleThisAutopilot('unsupported');
      return;
    }
    const continuingRun = runIdRef.current !== null;
    // A rejected recipient mismatch clears both carry records, so the next
    // attempt starts a fresh run on the source now selected.
    if (
      !autopilotTask && !continuingRun &&
      segmentHandoff !== null &&
      effectivePreviewBindingKey !== segmentHandoff.previewBindingKey
    ) {
      setContinuationSeed(null);
      setSegmentHandoff(null);
      addTimeline('segment-source-changed', 'rejected');
      return;
    }
    // IMP15 lane E — lock the source and provider route for this run before
    // anything dispatches. A later availability probe may update what a NEW
    // run can choose; it cannot rewrite this run's transport truth.
    runSourceRef.current = sourceForRun;
    setRunSourceLive(sourceForRun);
    if (!continuingRun) {
      // AX19 — freeze this run's composed provider identity beside the
      // source lock; the continuation handoff reads it at terminal time.
      runPreviewBindingKeyRef.current = autopilotTask?.providerRecipient ?? effectivePreviewBindingKey;
      planDeclarationCappedReportedRef.current = false;
      runProviderTransportKindRef.current = autopilotTask?.providerKind ??
        (sourceForRun === 'gemini' ? providerTransportKindRef.current : null);
      runHostedTransportRef.current =
        runProviderTransportKindRef.current === 'hosted'
          ? autopilotTask?.hostedTransport ?? hostedTransportRef.current
          : null;
      // ADR 0046: any previous run's key authorization dies with its run. The
      // new grant is minted further down, once this run's identity is final.
      revokeAgentBrowserProviderGrantV1(runBrowserGrantRef.current);
      runBrowserGrantRef.current = null;
      runBrowserTransportRef.current = null;
    }
    setLocalPlannerNotice(null);
    setFanPresentation(null);
    if (continuingRun && runDocumentRef.current !== reviewedPreview.document) {
      invalidatePreviewAuthority();
      setStatusCode('document-changed-during-action');
      if (autopilotTask) settleThisAutopilot('uncertain');
      return;
    }
    const runGoal = autopilotTask?.goal ?? (continuingRun ? runGoalRef.current : goal.trim());
    if (!runGoal) return;
    const commonRunAdmission = { pending: true };
    retireCircleItReview();
    commonRunAdmissionRef.current = commonRunAdmission;
    const commonRunPreparationCurrent = () =>
      mountedRef.current &&
      commonRunAdmissionRef.current === commonRunAdmission &&
      previewGenerationRef.current === reviewedPreview.generation;
    let locallyMintedBrowserGrant: object | null = null;
    let locallyResolvedBrowserTransport: AgentBrowserProviderTransportV1 | null = null;
    let browserGrantTransferred = false;
    let continuationContext: ReturnType<typeof agentRunContinuationContextFromSeedV1> | null = null;
    let resumingHydrated = false;
    try {
      // ADR 0020: a continuation supplies closed prior-segment context to the
      // first fresh observation only. It is neither a budget debit nor a waiver
      // of the new run's initial exact preview and consent.
      continuationContext =
        !continuingRun && continuationSeed
          ? agentRunContinuationContextFromSeedV1(continuationSeed)
          : null;
      resumingHydrated =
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
        if (!commonRunPreparationCurrent()) return;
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
        approvedPlanReviewRef.current = null;
        runGoalRef.current = runGoal;
        hydratedCheckpointRef.current = null;
      }
      if (!continuingRun) {
        runDocumentRef.current = reviewedPreview.document;
        if (!resumingHydrated) {
          runIdRef.current = autopilotTask?.runId ?? nowRunId();
          approvedPlanReviewRef.current = null;
          runGoalRef.current = runGoal;
        }
        if (!autopilotTask && runIdRef.current !== null)
          beginHistoryRetentionRun(runIdRef.current);
        // These bindings are fixed for a run.  They are local integrity
        // metadata, not a replayable goal or provider payload.
        if (!resumingHydrated) {
          const pendingBindings = {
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
          if (!commonRunPreparationCurrent()) return;
          if (autopilotTask && (autopilotTask.epoch !== autopilotExecutionEpochRef.current || autopilotAdmissionControllerRef.current?.signal.aborted)) return;
          runBindingsRef.current = pendingBindings;
        }
        if (!resumingHydrated) {
          interactiveCheckpointRef.current = null;
          checkpointEpochRef.current += 1;
          journalRef.current = [];
          cumulativeRawJournalRef.current = [];
          setRunUnservedClauses(null);
          planPresetResolutionsRef.current = [];
          approvedPlanReviewRef.current = null;
          persistedCheckpointJournalRef.current = [];
          setContinuationSeed(null);
          setSegmentHandoff(null);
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
          activeRunBudgetRef.current = autopilotActive
            ? AGENT_AUTOPILOT_OPERATIONAL_BUDGET
            : AGENT_RUN_OPERATIONAL_BUDGET;
          setActiveRunBudget(activeRunBudgetRef.current);
          mutationsRef.current = 0;
          setTurns(0);
          setMutations(0);
        }
        if (autopilotActive && (!autopilotTask.grant || autopilotTask.runId !== runIdRef.current)) {
          settleThisAutopilot('uncertain');
          return;
        }
        // IMP15 lane F: a new run identity starts an empty accepted-mutation
        // ledger. A hydrated resume also starts empty: its pre-reload mutations
        // are unrecoverable in-tab, so the recorder's mutations-used check
        // refuses a partial export for the resumed run.
        acceptedMutationLedgerRef.current =
          EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
        setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
        resetRepairState();
        // A freshly minted run identity gets fresh telemetry (counters and
        // provider latency only — never text) and a fresh history-append key.
        telemetryRef.current = createAgentRunTelemetry({ now });
        historyPersistRef.current = {
          runKey: runIdRef.current,
          persisted: false,
        };
        // AX9/AX6 handoff. One-shot: bind this fresh run identity to the
        // Assignment segment that drafted its goal, when one did. Correlation
        // only — the binding carries no authority and a bridge failure must
        // never affect the run.
        try {
          assignmentSegmentRef.current = consumeBoundAgentAssignmentSegment();
        } catch {
          assignmentSegmentRef.current = null;
        }
        // AX19 — retain the link past the receipt's one-shot close so the
        // continuation handoff can display which Assignment segment preceded
        // this run. Display-only correlation; nothing reads it for authority.
        handoffAssignmentRef.current = assignmentSegmentRef.current
          ? {
              assignmentId: assignmentSegmentRef.current.assignmentId,
              priorSegmentId: assignmentSegmentRef.current.segmentId,
            }
          : null;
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
          locallyMintedBrowserGrant = grant;
          const transport =
            grant === null || descriptor === null
              ? null
              : await resolveAgentBrowserProviderTransportV1({
                  documentId: descriptor.documentId,
                  grant,
                  provider: browserProviderForRun,
                  runId: descriptor.runId,
                });
          locallyResolvedBrowserTransport = transport;
          if (!commonRunPreparationCurrent()) return;
          if (autopilotTask && (autopilotTask.epoch !== autopilotExecutionEpochRef.current || autopilotAdmissionControllerRef.current?.signal.aborted)) {
            revokeAgentBrowserProviderGrantV1(grant);
            return;
          }
          if (transport === null) {
            // Fail closed and visibly. An arming gesture that cannot produce a
            // binding must stop the run, never fall through to another route.
            revokeAgentBrowserProviderGrantV1(grant);
            runIdRef.current = null;
            setStatusCode('companion-unavailable');
            if (autopilotTask) settleThisAutopilot('unsupported');
            return;
          }
          runBrowserGrantRef.current = grant;
          runBrowserTransportRef.current = transport;
        }
      }
      if (!commonRunPreparationCurrent()) return;
      telemetryRef.current ??= createAgentRunTelemetry({ now });
      if (
        runDocumentRef.current !== reviewedPreview.document ||
        useEditorStore.getState().document !== reviewedPreview.document ||
        !(autopilotPreviewAuthority || previewAuthorityMatches(reviewedPreview, needsConsent))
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
        if (autopilotTask) settleThisAutopilot('uncertain');
        return;
      }
      const regionPauseRunId = runIdRef.current;
      const regionPauseCurrent = () =>
        regionPauseRunId !== null &&
        mountedRef.current &&
        commonRunAdmissionRef.current === commonRunAdmission &&
        runIdRef.current === regionPauseRunId &&
        runDocumentRef.current === reviewedPreview.document &&
        useEditorStore.getState().document === reviewedPreview.document;
      pauseRequestedRef.current = false;
      stopRequestedRef.current = false;

      // The motivating remove/redact/blur class is a local human-review lane.
      // Route it before provider dispatch so no terminal response or alternative
      // provider proposal can bypass the region and treatment authority boundary.
      if (agentGoalRequiresLocalRegionReview(runGoal)) {
        if (autopilotActive) {
          // ADR 0088: pause in place before any provider dispatch. The run is
          // not settled, so its counters and grant survive the pause. The stage
          // moves only after the pause has opened; an opener that cannot mount
          // leaves the base `unsupported` settlement in place. The opener names
          // the opening in the timeline, so this branch adds no second entry.
          const opened = (await openRegionPauseRef.current?.('run', regionPauseCurrent)) ?? false;
          if (!regionPauseCurrent()) return;
          if (!opened) {
            settleThisAutopilot('unsupported');
            return;
          }
          browserGrantTransferred = true;
          previewPendingRef.current = false;
          setPreviewTransferState('local-only');
          setConsented(false);
          setStage('paused');
          return;
        }
        // OAS M4c (ruling 5b): the reviewed run pauses in place through the
        // same opener. It has no grant to settle, so an opener that cannot
        // mount leaves the run paused with the failure named in the timeline.
        previewPendingRef.current = false;
        setPreviewTransferState('local-only');
        setConsented(false);
        addTimeline('local-region-review-required', 'ok');
        await openRegionPauseRef.current?.('run', regionPauseCurrent);
        if (!regionPauseCurrent()) return;
        browserGrantTransferred = true;
        setStage('paused');
        return;
      }
      browserGrantTransferred = true;
    } finally {
      const localGrant = locallyMintedBrowserGrant;
      const localTransport = locallyResolvedBrowserTransport;
      if (localGrant !== null) {
        const liveRunId = runIdRef.current;
        const retained =
          browserGrantTransferred &&
          runBrowserGrantRef.current === localGrant &&
          runBrowserTransportRef.current === localTransport &&
          commonRunAdmissionRef.current === commonRunAdmission &&
          runDocumentRef.current === reviewedPreview.document &&
          liveRunId !== null &&
          browserProviderForRun !== null &&
          agentBrowserProviderGrantIsCurrentV1(localGrant, {
            documentId: reviewedPreview.document.id,
            provider: browserProviderForRun,
            runId: liveRunId,
          });
        if (!retained) {
          const ownsLocalPair =
            runBrowserGrantRef.current === localGrant &&
            runBrowserTransportRef.current === localTransport;
          revokeAgentBrowserProviderGrantV1(localGrant);
          if (ownsLocalPair) {
            runBrowserGrantRef.current = null;
            runBrowserTransportRef.current = null;
          }
        }
      }
      if (commonRunAdmissionRef.current === commonRunAdmission) {
        commonRunAdmission.pending = false;
      }
    }

    const providerRunId = runIdRef.current;
    const providerBindings = runBindingsRef.current;
    const providerCheckpointEpoch = checkpointEpochRef.current;
    if (providerRunId === null || providerBindings === null) return;
    type ProviderFinalReviewScope = Readonly<{
      epoch: number;
      document: EditorDocument;
    }>;
    const scopeCurrent = (scope: ProviderFinalReviewScope | null) =>
      scope !== null &&
      mountedRef.current &&
      checkpointEpochRef.current === scope.epoch &&
      useEditorStore.getState().document === scope.document;
    const providerRunCurrent = () => {
      const document = runDocumentRef.current;
      return mountedRef.current &&
        runIdRef.current === providerRunId &&
        runBindingsRef.current === providerBindings &&
        checkpointEpochRef.current === providerCheckpointEpoch &&
        document !== null &&
        useEditorStore.getState().document === document;
    };
    let retainedReviewScope: ProviderFinalReviewScope | null =
      providerRunCurrent() && runDocumentRef.current === reviewedPreview.document
        ? { epoch: providerCheckpointEpoch, document: reviewedPreview.document }
        : null;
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
      const reviewEpoch = checkpointEpochRef.current;
      const confirmedDocument = lastConfirmedMutationDocument;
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
        !confirmedDocument ||
        current !== confirmedDocument ||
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
      const reviewScope = { epoch: reviewEpoch, document: confirmedDocument };
      if (!scopeCurrent(reviewScope)) return false;
      // This exact object/revision proof is deliberately installed immediately
      // before the automatic local capture. Stop may retain only this one
      // already-started capture; it cannot revive transport or mutation power.
      localReviewRecoveryRef.current = Object.freeze({
        document: confirmedDocument,
        revision: mutation.revisionAfter,
      });

      const prepared = await prepareExactPreview({
        purpose: 'post-commit-review',
      });
      if (!scopeCurrent(reviewScope)) return false;
      if (
        !prepared ||
        prepared.document !== confirmedDocument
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
        if (!scopeCurrent(reviewScope)) return false;
        setPreview(null);
        setPreviewTransferState('awaiting-consent');
        previewPendingRef.current = false;
        setConsented(false);
        rendererRecoveryRequiredRef.current = true;
        setRendererRecoveryRequired(true);
        return false;
      }
      if (!scopeCurrent(reviewScope)) return false;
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
        const nextTurn = turn + 1;
        if (
          sourceForRun !== 'local-planner' &&
          planModeArmedRef.current === true &&
          !planDeclarationCappedReportedRef.current &&
          !agentProviderTurnPlanDeclarationFitsV1()
        ) {
          planDeclarationCappedReportedRef.current = true;
          addTimeline('agent-plan-declaration-capped', 'skipped');
        }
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
        if (providerRunCurrent() && runDocumentRef.current === observedDocument) {
          retainedReviewScope = {
            epoch: providerCheckpointEpoch,
            document: observedDocument,
          };
        }
        // ADR 0062 (AX25 handoff H3): captured once, here, and reused for
        // both the mint and the consume call below. `agentRunDocumentGeneration`
        // is a publish-order counter keyed by `document.id`; re-deriving it a
        // second time on this same `observedDocument` reference, after the
        // executed mutation's successor has since published its own
        // generation under the same id, would read as a spurious ABA and
        // never match — the fix is to read it exactly once per turn.
        const observedDocumentGeneration =
          agentRunDocumentGeneration(observedDocument);
        const documentGraph = await buildAgentDocumentGraphV1(observedDocument);
        if (status.document && !documentGraph)
          throw new Error('agent-document-graph-unavailable');
        const includePreview = previewPendingRef.current;
        if (
          !previewAuthorityMatches(reviewedPreview, autopilotActive ? false : includePreview) ||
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
        // Requesting progress mounts the streamed-narration subscriber before
        // a responder can publish. Only Autopilot starts its visible turn here.
        setStage('requesting');
        setStatusCode(
          runSourceRef.current === 'local-planner'
            ? 'local-planner-turn-requested'
            : 'provider-turn-requested',
        );
        if (autopilotActive) {
          turn = nextTurn;
          setTurns(turn);
        }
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
                  actionId: `checkpoint-${nextTurn}`,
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
        const outgoingOperatorFeedback: AgentOperatorFeedbackV1 | null =
          operatorFeedbackForNextTurn;
        // ADR 0031 one-shot staging: each feedback record teaches exactly the
        // turn after the event that produced it. Harness-computed, closed,
        // numeric — an information channel with zero authority.
        const outgoingOutcomeFeedback = outcomeFeedbackForNextTurnRef.current;
        const outgoingPolicyFeedback = policyFeedbackForNextTurnRef.current;
        const outgoingBaselineReadResults = baselineReadResultsRef.current;
        if (autopilotActive) {
          if (operatorFeedbackForNextTurn === outgoingOperatorFeedback) {
            operatorFeedbackForNextTurn = null;
          }
          if (outcomeFeedbackForNextTurnRef.current === outgoingOutcomeFeedback) {
            outcomeFeedbackForNextTurnRef.current = null;
          }
          if (policyFeedbackForNextTurnRef.current === outgoingPolicyFeedback) {
            policyFeedbackForNextTurnRef.current = null;
          }
        }
        // A local-planner run never constructs the outbound request envelope:
        // there is nothing to send, and its literal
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
            ...(nextTurn === 1 && continuationContext
              ? { continuation: continuationContext }
              : {}),
            runId: runIdRef.current,
            turn: nextTurn,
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
            ...(autopilotActive ? { interactionMode: 'autopilot' as const } : {}),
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
        if (!(autopilotActive
          ? autopilotTaskRef.current?.output === observedDocument &&
            autopilotTaskRef.current.grant !== null &&
            !autopilotAdmissionControllerRef.current?.signal.aborted
          : previewAuthorityMatches(reviewedPreview, includePreview))) {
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
        if (!(autopilotActive
          ? autopilotTaskRef.current?.output === observedDocument &&
            autopilotTaskRef.current.grant !== null &&
            !autopilotAdmissionControllerRef.current?.signal.aborted
          : previewAuthorityMatches(reviewedPreview, false))) {
          throw new Error('agent-preview-authority-lost');
        }
        runPhase = 'provider-turn';
        const commitOrdinaryTurnAtInvocation = () => {
          turn = nextTurn;
          setTurns(turn);
          // Stop clears all run-scoped feedback deliberately. A pre-dispatch
          // attempt may not erase a newly queued replacement value.
          if (operatorFeedbackForNextTurn === outgoingOperatorFeedback) {
            operatorFeedbackForNextTurn = null;
          }
          if (outcomeFeedbackForNextTurnRef.current === outgoingOutcomeFeedback) {
            outcomeFeedbackForNextTurnRef.current = null;
          }
          if (policyFeedbackForNextTurnRef.current === outgoingPolicyFeedback) {
            policyFeedbackForNextTurnRef.current = null;
          }
        };
        let response: AgentTurnResponseV1;
        const requestAutopilot = async (dispatch: () => Promise<import('@/lib/automation/provider/agentCompanion').AutopilotAgentTurnResultV1>): Promise<AgentTurnResponseV1> => {
          const task = autopilotTaskRef.current;
          if (!task?.grant || task.epoch !== autopilotTask?.epoch || task.output !== observedDocument
            || task.epoch !== autopilotExecutionEpochRef.current || task.runId !== runIdRef.current
            || useEditorStore.getState().document !== observedDocument || runDocumentRef.current !== observedDocument
            || !previewAuthorityMatches(reviewedPreview, false)
            || task.route.source !== runSourceRef.current || operationPolicyRef.current.status !== 'ready')
            throw new AgentCompanionFailureError('cancelled', 0);
          const reservation = reserveAgentAutopilotProviderTurnV1(task.grant, {
            runId: task.runId, executionEpoch: task.epoch, route: task.route, turn, nowMs: now(),
          });
          /*
           * OAS M4 (ADR 0088, root's decision-16 note i) — the honest terminal
           * for a refused turn. A `task` grant is refused here because a
           * ceiling is spent; a non-task grant is refused by the rung itself,
           * before anything is spent, and never had a model turn to exhaust.
           * `agentAutopilotProviderTurnRefusalOutcomeV1` is the one place that
           * distinction is written down.
           */
          if (!reservation) {
            settleThisAutopilot(
              agentAutopilotProviderTurnRefusalOutcomeV1(
                autopilotProofRuleRef.current,
              ),
            );
            throw new AgentCompanionFailureError('cancelled', 0);
          }
          task.metrics.turns = turn;
          task.metrics.providerUpper += 2;
          task.metrics.pendingProvider = true;
          let resolved = false;
          const record = (count: 0 | 1 | 2 | 'unknown') => {
            if (resolved) return;
            resolved = true;
            task.metrics.pendingProvider = false;
            const result = settleAgentAutopilotProviderTurnV1(reservation, count);
            if (!result) throw new Error('autopilot-provider-reservation-stale');
            task.metrics.providerUpper += result.chargedRequests - 2;
            task.metrics.providerObserved = task.metrics.providerObserved === null || result.observedRequests === null
              ? null : task.metrics.providerObserved + result.observedRequests;
            if (result.terminal) settleThisAutopilot('uncertain');
          };
          setAutopilotRun({ kind: 'working', stage: 'requesting-model', operation: null });
          try {
            const result = await dispatch();
            record(result.providerRequestCount);
            return result.proposal;
          } catch (error) {
            const count = error instanceof AgentCompanionFailureError ? error.providerRequestCount : undefined;
            record(count === 0 || count === 1 || count === 2 ? count : 'unknown');
            throw error;
          }
        };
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
          if (!autopilotActive) commitOrdinaryTurnAtInvocation();
          const planned = await planLocalTurn({
            goal: runGoal,
            runId: runIdRef.current ?? nowRunId(),
            turn: nextTurn,
            budget: activeRunBudgetRef.current,
            observation,
            journal: combinedRawJournal(
              cumulativeRawJournalRef.current,
              journalRef.current,
            ),
            readResults: readResultsRef.current,
            planArmed: !autopilotActive && planModeArmedRef.current === true,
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
            /*
              CR5a — the one place the fan is offered.

              The refusal above is untouched: same object, same reason code,
              same sentence, same terminal status. This adds a local wrapper
              beside it, and only for the two eligible reasons on the keyless
              seat with a live document and active layer. Every other refusal —
              unsafe, negated, ambiguous, too many steps, plan decision,
              observation, capability, budget — answers `null` here, because a
              friendlier surface cannot obscure why those boundaries stopped.
            */
            setFanPresentation(
              observedDocument === null || observedDocument.activeLayerId === null
                ? null
                : deriveAgentFanRefusalPresentationV1({
                  activeLayerId: observedDocument.activeLayerId,
                  documentId: observedDocument.id,
                  goal: runGoal,
                  revision: observedDocument.revision,
                  runId: runIdRef.current ?? '',
                  runSource: 'local-planner',
                  turn: planned,
                }),
            );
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
          if (!autopilotActive) commitOrdinaryTurnAtInvocation();
          lastProviderDispatchStartedAtRef.current = Date.now();
          telemetryRef.current?.providerRequestStarted();
          try {
            response = autopilotActive ? await requestAutopilot(() => {
              if (!browser.requestAutopilotTurn) throw new AgentCompanionFailureError('companion-unavailable', 0);
              return browser.requestAutopilotTurn(parsedOutgoingRequest, { signal: controller.signal });
            }) : await browser.requestTurn(parsedOutgoingRequest, {
              planArmed: !autopilotActive && planModeArmedRef.current === true,
              signal: controller.signal,
            });
            telemetryRef.current?.providerRequestSettled();
          } catch (error) {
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
          if (!autopilotActive) commitOrdinaryTurnAtInvocation();
          lastProviderDispatchStartedAtRef.current = Date.now();
          telemetryRef.current?.providerRequestStarted();
          try {
            response = autopilotActive ? await requestAutopilot(() => {
              if (!hosted.requestAutopilotTurn) throw new AgentCompanionFailureError('companion-unavailable', 0);
              return hosted.requestAutopilotTurn(parsedOutgoingRequest, { signal: controller.signal });
            }) : await hosted.requestTurn(parsedOutgoingRequest, {
              planArmed: !autopilotActive && planModeArmedRef.current === true,
              signal: controller.signal,
            });
            telemetryRef.current?.providerRequestSettled();
          } catch (error) {
            telemetryRef.current?.providerRequestAbandoned();
            throw error;
          }
        } else {
          const loadCompanion = loadAgentCompanion;
          if (loadCompanion === null)
            throw new Error('local-ai-companion-disabled');
          const companion = await loadCompanion();
          if (controller.signal.aborted || stopRequestedRef.current) return;
          if (!(autopilotActive
            ? autopilotTaskRef.current?.output === observedDocument &&
              autopilotTaskRef.current.grant !== null &&
              !autopilotAdmissionControllerRef.current?.signal.aborted
            : previewAuthorityMatches(reviewedPreview, false))) {
            throw new Error('agent-preview-authority-lost');
          }
          if (!autopilotActive) commitOrdinaryTurnAtInvocation();
          lastProviderDispatchStartedAtRef.current = Date.now();
          telemetryRef.current?.providerRequestStarted();
          try {
            response = autopilotActive ? await requestAutopilot(() => companion.requestAutopilotAgentCompanionTurn(parsedOutgoingRequest, { signal: controller.signal })) : await companion.requestAgentCompanionTurn(parsedOutgoingRequest, {
              signal: controller.signal,
              // ADR 0013 Plan Mode arming. The operator's toggle is the only
              // thing that can set this, it rides a local header rather than
              // the request body, and it grants nothing on its own: it decides
              // only whether turn one is OFFERED the plan function. Admission
              // below re-checks the same gesture, the first turn, and the
              // zero-mutation precondition before any review card exists.
              planArmed: !autopilotActive && planModeArmedRef.current === true,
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
          if (autopilotActive) {
            // Autopilot requests disable plan declaration. A provider that
            // nevertheless emits one cannot mint an ordinary approval card.
            settleThisAutopilot('unsupported');
            setStage('finished');
            return;
          }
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
          const planAdmissionInput = {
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
          };
          const admission = admitAgentRunPlanV1(planAdmissionInput);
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
          setStatusCode('plan-review-ready');
          // ADR 0034: index-aligned shipped-preset displays ride the view so
          // the card shows the concrete values the operator is approving.
          const planView =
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
            );
          const planDecision = await awaitPlanReview(
            planView,
            // Instant keeps its original staging; ordinary review stages the
            // admitted candidate in useAgentPlanReviewCandidate.
            runSourceRef.current === 'local-planner' && instantGrantRef.current !== null
              ? agentPlanCanvasStagingV1(
                  response.actionId,
                  planView,
                  presetAdmission.resolutions,
                  observedDocument,
                  admission.state,
                )
              : null,
            controller.signal,
            instantGrantRef.current === null && !autopilotActive
              ? Object.freeze({
                  input: planAdmissionInput,
                  proposed: admission.state,
                  view: planView,
                  resolutions: presetAdmission.resolutions,
                  actionId: response.actionId,
                  document: observedDocument,
                  stageCanvas: runSourceRef.current === 'local-planner',
                })
              : null,
          );
          if (controller.signal.aborted || stopRequestedRef.current) return;
          const approved = planDecision.kind === 'approve';
          const candidate = planDecision.kind === 'approve' ? planDecision.candidate : null;
          const reviewedPlan = candidate?.state ?? admission.state;
          planPresetResolutionsRef.current = candidate?.resolutions ?? presetAdmission.resolutions;
          // CR3c — the loop's own record of which plan card it approved, and
          // the point a declined card drops any strength released on it. A
          // Decline ends the frame, the row, and the token together.
          approvedPlanActionIdRef.current = approved ? response.actionId : null;
          if (!approved) discardPlanStrengthRelease();
          planStateRef.current = approved
            ? approveAgentRunPlanV1(reviewedPlan, Date.now)
            : declineAgentRunPlanV1(reviewedPlan);
          approvedPlanReviewRef.current = approved && candidate
            ? Object.freeze({ actionId: response.actionId, state: planStateRef.current, edit: candidate.edit })
            : null;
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
          // CR4-window § 11.23 — an admitted Instant window re-fences onto the
          // plan the operator just accepted. Admission necessarily precedes any
          // plan (§ 3.3 awaits the durable restore before the child's first
          // turn), so the window is minted fenced to the goal; without this
          // move its own first plan step would fail the fence it was admitted
          // with. The transition itself refuses a second plan and refuses any
          // window that has already spent a slot, and it grants nothing new:
          // the classes, the four slots and the document fence are untouched.
          if (approved && instantGrantRef.current && !instantRevokingRef.current) {
            const rebound = advanceAgentInstantGrantPlanFenceV1(
              instantGrantRef.current,
              { acceptedPlanDigest: instantPlanDigest() },
            );
            instantGrantRef.current = rebound;
            setInstantGrant(rebound);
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
          approvedPlanReviewRef.current = null;
          if (!autopilotActive) {
            activeRunBudgetRef.current = AGENT_RUN_OPERATIONAL_BUDGET;
            setActiveRunBudget(AGENT_RUN_OPERATIONAL_BUDGET);
          }
          revokePreviewConsentGrants();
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
          if (autopilotActive) {
            settleThisAutopilot('budget');
            setStage('finished');
            return;
          }
          if (!proposalUsesPlanAllowance) {
            activeRunBudgetRef.current = AGENT_RUN_OPERATIONAL_BUDGET;
            setActiveRunBudget(AGENT_RUN_OPERATIONAL_BUDGET);
            revokePreviewConsentGrants();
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
              if (!scopeCurrent(retainedReviewScope)) return;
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
        /*
          CR7 / ADR 0073 — the reviewed-region door.

          A keyless goal like "raise exposure by 0.4" over a live selection is
          refused everywhere today: an ordinary effect carries no immutable
          selection scope, so `goalExplicitlyAllowsAdjustment` will not admit
          it and the exact executor refuses `selection-active` at its acquired
          fence. Circle It answers the same sentence differently — the region
          the person already drew becomes the reviewed region, and the result
          is a masked duplicate carrying the adjustment, as three ordinary
          History steps.

          Three things happen here and nothing else: the composite is compiled
          from live facts (inert — no capability, no bytes on the GPU yet), the
          UNCHANGED execution policy is asked whether it admits the call, and
          the run pauses on its own exact review. No mutation, no preview
          lease, and no token exists until the strip below is mounted and the
          person presses its one labelled control.
        */
        if (
          runSourceRef.current === AGENT_LOCAL_PLANNER_SOURCE &&
          response.proposal.kind === 'tool-call' &&
          response.proposal.tool === 'gimpshop.add_adjustment' &&
          circleItReviewRef.current === null
        ) {
          const prepared = prepareReviewedRegionCompositeV1({
            runSource: runSourceRef.current,
            tool: response.proposal.tool,
            args: response.proposal.args,
            observedDocument,
            activeLayerHandle: observation.documentGraph?.activeHandle ?? '',
            reviewToken: (runIdRef.current ?? 'no-run') + ':' + response.actionId,
          });
          if (prepared.ok) {
            const preparation = prepared.preparation;
            let admitted = false;
            try {
              admitted = classifyAgentExecutionCall(
                // The COMPILED call — the one the coordinator will execute —
                // never the raw proposal. Classifying anything else would be
                // asking the policy about a call this route does not make.
                { arguments: preparation.callArguments, name: 'gimpshop.add_adjustment' },
                {
                  activeLayerHandle: preparation.activeLayerHandle,
                  approvedPlanStep: preparation.approvedPlanStep,
                  basedOnStatus: status,
                  goal: runGoal,
                  // The LIVE seat, read from the run's own state. A plan object
                  // declaring `source: 'local-planner'` proves nothing.
                  runSource: runSourceRef.current,
                  selectionScopedAdjustmentPlan: preparation.plan,
                  status: api.getStatus(),
                },
              ).disposition === 'reversible-recipe-auto-executable';
            } catch {
              admitted = false;
            }
            if (admitted) {
              retireCircleItReview();
              journalRef.current = appendJournal(
                journalRef.current,
                turn,
                response.actionId,
                'validation',
                response.proposal.tool,
                'ok',
                'local-region-review',
                observedDocument.revision,
                observedDocument.revision,
                'review-required',
                null,
              );
              circleItReviewRef.current = preparation;
              setCircleItReview(preparation);
              addTimeline('circle-it-review-required', 'ok', turn);
              setStage('paused');
              return;
            }
          }
        }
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
        const autopilotDomain = autopilotActive && response.proposal.kind === 'tool-call'
          ? classifyAgentAutopilotCallDomainV1({ name: response.proposal.tool, arguments: response.proposal.tool === 'gimpshop.apply_recipe' ? { recipe: response.proposal.args } : response.proposal.args }) : null;
        if (autopilotActive && response.proposal.kind === 'tool-call' && autopilotDomain === null) { settleThisAutopilot('unsupported'); return; }
        const policyOperationClass = autopilotDomain?.operationClass ?? (response.proposal.kind === 'tool-call'
          ? AGENT_STEP_TOOL_CLASS_V1[response.proposal.tool] : null);
        const livePolicyDecision = evaluateAgentOperationPolicyV1(operationPolicyRef.current, policyOperationClass);
        if (autopilotActive && operationPolicyRef.current.status !== 'ready') { settleThisAutopilot('unsupported'); return; }
        const frozenPolicyDecision = autopilotTask ? evaluateAgentOperationPolicyV1(autopilotTask.operationPolicySnapshot.policy, policyOperationClass) : 'no-policy-opinion';
        const policyDecision = frozenPolicyDecision === 'policy-blocked' ? frozenPolicyDecision : livePolicyDecision;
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
            if (autopilotActive) settleThisAutopilot('partial');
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
        //
        // CR3c — and when the operator released a strength on the plan card
        // for exactly this step, the values they saw ARE the released ones, so
        // that is what this check compares against (ADR 0034 second amendment:
        // "the rail's exact-value readout supersedes the plan card's displayed
        // preset values"). The preset act still has to arrive unchanged from
        // the planner first — the release rescales the act the operator
        // scrubbed from, never whatever turns up.
        let planReleasedArgs: unknown = null;
        let planReleaseUnresolvable = false;
        const stagedPlanRelease = planStrengthReleaseRef.current;
        //
        // Bound by CONTENT, not by object identity: `freezeState` clones every
        // plan step on approval and on every cursor advance, so the frozen step
        // the card rendered is provably not the object this turn holds. The
        // identity that does survive is the approved plan's action id, which
        // this loop recorded itself, and which `consume` re-checks.
        const stagedStep = stagedPlanRelease?.step ?? null;
        const liveStep = livePlan?.steps[livePlan.cursor] ?? null;
        const planReleaseBoundHere =
          stagedPlanRelease !== null &&
          stagedStep !== null &&
          liveStep !== null &&
          !preflightPlanTeardownCommitted &&
          response.proposal.kind === 'tool-call' &&
          livePlan !== null &&
          approvedPlanStep !== undefined &&
          approvedPlanStep === liveStep &&
          approvedPlanActionIdRef.current === stagedPlanRelease.actionId &&
          livePlan.cursor === stagedPlanRelease.stepIndex &&
          liveStep.tool === stagedStep.tool &&
          liveStep.targetKind === stagedStep.targetKind &&
          liveStep.operation === stagedStep.operation;
        if (
          !preflightPlanTeardownCommitted &&
          response.proposal.kind === 'tool-call'
        ) {
          let resolutions = planPresetResolutionsRef.current;
          if (planReleaseBoundHere && stagedPlanRelease && livePlan) {
            const base = resolutions[livePlan.cursor] ?? null;
            const released = base
              ? agentPresetPlanReleasedResolutionV1(base, {
                release: stagedPlanRelease.token,
                args: stagedPlanRelease.proposal,
                strengthPermille: stagedPlanRelease.strengthPermille,
              })
              : null;
            if (
              base &&
              released &&
              agentPresetPlanActMatchesV1(
                base,
                response.proposal.tool,
                response.proposal.args,
                planScope.activeLayerHandle,
              )
            ) {
              const cursor = livePlan.cursor;
              resolutions = resolutions.map((entry, index) => (index === cursor ? released : entry));
              planReleasedArgs = released.act.args;
            } else {
              // A staged release that cannot be honoured must never fall back
              // to the preset: the card is displaying the released values, so
              // executing the shipped ones would be a lie. Drop to review.
              planReleaseUnresolvable = true;
            }
          }
          const pinnedEvaluation = pinAgentPresetPlanEvaluationV1(
            planEvaluation,
            livePlan,
            resolutions,
            response.proposal.tool,
            planReleasedArgs ?? response.proposal.args,
            planScope.activeLayerHandle,
          );
          if (pinnedEvaluation !== planEvaluation) {
            approvedPlanStep = undefined;
            planEvaluation = pinnedEvaluation;
            planReleasedArgs = null;
          }
        }
        if (planReleaseUnresolvable && livePlan) {
          discardPlanStrengthRelease();
          approvedPlanStep = undefined;
          planReleasedArgs = null;
          planEvaluation = Object.freeze({
            outcome: 'plan-torn-down' as const,
            timing: 'review-now' as const,
            state: tearDownAgentRunPlanV1(livePlan, 'plan-drift'),
            teardownCode: 'plan-drift' as const,
          });
        }
        const exactPlanReviewRequired = exactAgentPlanReviewRequiredV1(
          approvedPlanReviewRef.current,
          livePlan,
          planEvaluation,
          runIdRef.current,
          approvedPlanActionIdRef.current,
        );
        if (exactPlanReviewRequired) {
          planEvaluation = tightenAgentRunPlanEvaluationV1(
            planEvaluation, livePlan, approvedPlanReviewRef.current?.edit ?? null,
          );
        }
        approvedPlanReviewRef.current = advanceAgentPlanReviewV1(
          approvedPlanReviewRef.current, livePlan, planEvaluation,
        );
        if (planEvaluation.state !== planStateRef.current) {
          planStateRef.current = planEvaluation.state;
          if (!planPreviewConsentIsLive()) revokePreviewConsentGrants();
        }
        if (planEvaluation.teardownCode) {
          if (!autopilotActive) {
            activeRunBudgetRef.current = AGENT_RUN_OPERATIONAL_BUDGET;
            setActiveRunBudget(AGENT_RUN_OPERATIONAL_BUDGET);
          }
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
          if (!autopilotActive) {
            activeRunBudgetRef.current = AGENT_RUN_OPERATIONAL_BUDGET;
            setActiveRunBudget(AGENT_RUN_OPERATIONAL_BUDGET);
          }
        }
        // CR3c — promote the plan card's released strength into the ONE
        // handoff channel a release is consumed from, now that the plan proof
        // has survived the pin. Nothing is spent here: the loop below still
        // validates and consumes the token before any executor attempt, and a
        // token that fails there takes the same plan-drift teardown a
        // proposal-seat release does. The staged row is cleared in the same
        // breath, so `Approve Plan` can never carry it twice.
        if (
          planReleasedArgs !== null &&
          stagedPlanRelease !== null &&
          planEvaluation.teardownCode === null &&
          approvedPlanStep !== undefined
        ) {
          planStrengthReleaseRef.current = null;
          setPlanStrengthRelease(null);
          approvedProposalStrengthHandoffRef.current = Object.freeze({
            proposal: stagedPlanRelease.proposal,
            release: stagedPlanRelease.token,
            strengthPermille: stagedPlanRelease.strengthPermille,
            operationClass: stagedPlanRelease.operationClass,
          });
        }
        const matchedPlanCursorCheckpoint: AgentRepairPlanCursorCheckpointV1 | null =
          approvedPlanStep !== undefined &&
          livePlan !== null &&
          planEvaluation.state !== null &&
          planEvaluation.teardownCode === null &&
          (planEvaluation.outcome === 'plan-step-matched' ||
            planEvaluation.outcome === 'plan-completed') &&
          planStateRef.current === planEvaluation.state &&
          approvedPlanStep === livePlan.steps[livePlan.cursor] &&
          runIdRef.current !== null
            ? Object.freeze({
                actionId: response.actionId,
                before: livePlan,
                after: planEvaluation.state,
                documentId: observedDocument.id,
                runId: runIdRef.current,
              })
            : null;
        const restoreMatchedPlanCursorOrStop = (
          matchedCheckpoint: AgentRepairPlanCursorCheckpointV1 | null,
          checkpoint: AgentRepairPlanCursorCheckpointV1 | null,
        ): boolean => {
          if (matchedCheckpoint === null) return true;
          const predecessor = useEditorStore.getState().document;
          if (
            checkpoint === null ||
            predecessor === null ||
            predecessor !== observedDocument ||
            predecessor.revision !== status.document?.revision ||
            runDocumentRef.current !== observedDocument ||
            controllerRef.current !== controller ||
            controller.signal.aborted ||
            stopRequestedRef.current ||
            !restoreRepairPlanCursor(
              checkpoint,
              response.actionId,
              predecessor,
            )
          ) {
            detachRunAuthority({
              runDocument: predecessor,
              resetInteractionFlags: false,
            });
            addTimeline('agent-plan-step-recovery-failed', 'failed', turn);
            setCheckpointStatus(statusMessage('agent-plan-step-recovery-failed'));
            setStage('stopped');
            return false;
          }
          return true;
        };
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
          !exactPlanReviewRequired &&
          proposalConsumesMutation &&
          // CR4 — the Instant relief source, placed INSIDE the ADR 0014 policy
          // guard exactly as the comment above requires, so a Block or an Ask
          // the operator can see still wins over an admitted window.
          //
          // CR4-window § 11.23 — it is asked FIRST among the three, because it
          // is the only one whose answer is also RECORDED. `||` short-circuits,
          // and every plan step is plan-deferrable by construction
          // (`agentRunPlan.ts` refuses `plan-step-forbidden` otherwise), so
          // behind the plan's own arm this call never ran on a plan run: the
          // window never latched its child run id, `markInstantCommand`
          // therefore returned early, and the ledger observer then read the
          // window's own unmarked edit as a hand edit and revoked it. Measured
          // in Chromium against a four-step keyless plan. The three arms are
          // pure booleans, so asking them in a different order cannot change
          // the value of the disjunction — only which of them is evaluated.
          (instantWindowAdmitsProposal(observedDocument, policyOperationClass) ||
            evaluateAgentProposalReviewV1(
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
        let proposalReviewAccepted = false;
        // CR3 — snapshot the exact plan transition a plan-bound release will be
        // sealed against, while it is still provably live and approved. The
        // objects are locals of this iteration; by the time the operator lets
        // go of the handle they are gone, and a release that had to *rebuild*
        // them would be proving something it constructed rather than something
        // that happened. The guard is the same one `repairPlanCursor` uses
        // below, because it answers the same question: is this proposal really
        // the one that advanced this cursor?
        strengthReleasePlanCaptureRef.current =
          runSourceRef.current === AGENT_PROPOSAL_STRENGTH_SOURCE_V1
          && approvedPlanStep !== undefined
          && livePlan !== null
          && planEvaluation.state !== null
          && planEvaluation.teardownCode === null
          && (planEvaluation.outcome === 'plan-step-matched'
            || planEvaluation.outcome === 'plan-completed')
          && planStateRef.current === planEvaluation.state
          && approvedPlanStep === livePlan.steps[livePlan.cursor]
            ? Object.freeze({
              actionId: response.actionId,
              capture: Object.freeze({
                planBefore: livePlan,
                planAfter: planEvaluation.state,
                step: approvedPlanStep,
                cursorBefore: livePlan.cursor,
                cursorAfter: planEvaluation.state.cursor,
              }),
            })
            : null;
        /*
          CR4 § 3.4 — a CLOSED inspect read that the accepted plan itself lists
          may auto-approve inside an admitted window. Every other read still
          pauses: a read outside the plan is not covered by the gesture that
          admitted the plan's own steps, and the fail-closed default is the
          shipped review. Nothing here creates file, network, UI or spatial
          authority — the local planner's returned value stays the only result
          source, with no DOM scraping and no fixed delay.
        */
        const instantReadAutoApproved =
          policyDecision === 'no-policy-opinion' &&
          !proposalConsumesMutation &&
          response.proposal.kind === 'tool-call' &&
          instantWindowAdmitsReadOfPlanStep(
            observedDocument,
            response.proposal.tool,
            livePlan,
            approvedPlanStep,
          );
        if (
          !autopilotActive &&
          !deferredToMilestone &&
          !instantReadAutoApproved &&
          !visualCheckCoveredByPlanConsent &&
          !finishCoveredByCompletedPlan
        ) {
          setStage('paused');
          setStatusCode('proposal-review-ready');
          decision = await awaitProposalReview(
            response.actionId,
            proposalConversation(runGoal, response.proposal, agentIntent),
            proposalReviewDetails(response.proposal, reviewedPreview.document),
            responseExpectation,
            response.proposal,
            proposalUsesPlanAllowance ? 'matched' : 'none',
            observedDocument,
            controller.signal,
          );
          proposalReviewAccepted = decision === 'approve';
        }
        // A staged strength-variant swap is consumed exactly once, by the
        // review it was created for; any non-approve outcome discards it.
        const overrideProposal = approvedProposalOverrideRef.current;
        approvedProposalOverrideRef.current = null;
        // CR3 — and the single strength handoff, read and cleared in the same
        // breath. Both channels staged at once is not a preference to resolve:
        // it means two surfaces each believe they authored this call, which is
        // exactly the state where the wrong value executes. Clear both, revoke
        // the token, and reach no executor.
        strengthReleasePlanCaptureRef.current = null;
        const strengthHandoff = approvedProposalStrengthHandoffRef.current;
        approvedProposalStrengthHandoffRef.current = null;
        if (strengthHandoff && overrideProposal) {
          revokeAgentProposalStrengthReleaseV1(strengthHandoff.release);
          const planForBreach = planStateRef.current ?? livePlan;
          if (planForBreach) planStateRef.current = tearDownAgentRunPlanV1(planForBreach, 'plan-drift');
          approvedPlanReviewRef.current = null;
          activeRunBudgetRef.current = AGENT_RUN_OPERATIONAL_BUDGET;
          setActiveRunBudget(AGENT_RUN_OPERATIONAL_BUDGET);
          revokePreviewConsentGrants();
          addTimeline('agent-plan-drift', 'rejected', turn);
          setStage('finished');
          return;
        }
        if (decision === 'feedback') {
          const feedback = pendingOperatorFeedbackRef.current;
          pendingOperatorFeedbackRef.current = null;
          if (strengthHandoff)
            revokeAgentProposalStrengthReleaseV1(strengthHandoff.release);
          if (
            !feedback ||
            controller.signal.aborted ||
            stopRequestedRef.current ||
            !restoreMatchedPlanCursorOrStop(
              matchedPlanCursorCheckpoint,
              matchedPlanCursorCheckpoint,
            )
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
          // CR3 — an abort or a Stop that raced the release kills the token
          // outright. It is never retained for a later review, retry, or repair.
          if (strengthHandoff) revokeAgentProposalStrengthReleaseV1(strengthHandoff.release);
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
            setRunUnservedClauses(null);
            planPresetResolutionsRef.current = [];
            approvedPlanReviewRef.current = null;
            readResultsRef.current = Object.freeze([]);
            clearModelFeedbackState();
            checkpointDiffResultsRef.current = Object.freeze([]);
            pendingCheckpointDiffRef.current = false;
            mutationCheckpointRef.current = null;
            rejectedProposalRef.current = null;
            resultEligibilityRef.current = null;
            mutationsRef.current = 0;
            acceptedMutationLedgerRef.current =
              EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
            setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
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
        /**
         * CR3 — validate and consume the staged release HERE: before the plan
         * proof, before the baseline read, before any executor attempt.
         *
         * The token is spent whether or not it validates. There is no
         * probe-then-retry and no fallback from a failed gesture proof to the
         * preset or to ordinary numeric proof — a release that cannot prove
         * itself is plan drift, and this call reaches no executor.
         */
        let releasedStrength: AgentProposalStrengthHandoffV1 | null = null;
        /*
          CR3d / ADR 0069 — the consumed unplanned-keyless token, and the only
          thing that ever reaches the execution policy's numeric term.

          It is non-null ONLY on the branch below that consumed an
          `unplanned-keyless` release successfully. A plan-bound release leaves
          it null: that seat is proved by its plan step, and the policy option
          refuses plan members outright, so handing one down would be noise
          pretending to be authority.
        */
        let operatorReleasedProposal: AgentProposalStrengthReleaseV1 | null = null;
        if (strengthHandoff) {
          const capture = strengthHandoff.release.authority;
          if (capture.kind === 'unplanned-keyless') {
            /*
              CR3d / ADR 0069 — the unplanned keyless seat.

              There is no plan step here and the token must not be allowed to
              behave as though there were: every plan field is left OFF the
              consume request, which `consume` requires of this member (a
              stated transition refuses `release-plan-transition-invalid`).
              `approvedPlanStep === undefined` is then re-asserted below, so a
              turn that DID match a plan step can never spend this token and
              quietly keep its step, budget relief and standing consent.

              The seat itself is proved twice over: `source` is the run's
              recorded locked source, which `consume` requires to be the keyless
              planner, and the token's own `source` was fixed at mint. A
              provider run reaches neither.
            */
            const consumed = consumeAgentProposalStrengthReleaseV1({
              token: strengthHandoff.release,
              source: runSourceRef.current,
              runId: runIdRef.current ?? '',
              actionId: response.actionId,
              documentId: observedDocument.id,
              currentDocument: observedDocument,
              currentRevision: observedDocument.revision,
              documentGeneration: observedDocumentGeneration,
              approvedProposal: strengthHandoff.proposal,
              sourceProposalFingerprint: strengthHandoff.release.sourceProposalFingerprint,
              displayedFrameProof: strengthHandoff.release.displayedFrameProof,
            });
            if (
              !consumed.ok
              || response.proposal.kind !== 'tool-call'
              || approvedPlanStep !== undefined
            ) {
              const planForRefusal = planStateRef.current ?? livePlan;
              if (planForRefusal) planStateRef.current = tearDownAgentRunPlanV1(planForRefusal, 'plan-drift');
              approvedPlanReviewRef.current = null;
              activeRunBudgetRef.current = AGENT_RUN_OPERATIONAL_BUDGET;
              setActiveRunBudget(AGENT_RUN_OPERATIONAL_BUDGET);
              revokePreviewConsentGrants();
              addTimeline('agent-plan-drift', 'rejected', turn);
              setStage('finished');
              return;
            }
            releasedStrength = strengthHandoff;
            operatorReleasedProposal = strengthHandoff.release;
          } else {
            // CR3c — the plan seat seals no before→after transition, because at
            // release time `Approve Plan` had not happened. Its transition is
            // therefore stated from the LIVE facts of this turn and proved
            // against the sealed card inside `consume`; the proposal seat keeps
            // stating the transition its token already carries, unchanged.
            const planSeat = capture.kind === 'proposed-plan-step';
            const consumed = livePlan === null || planEvaluation.state === null
              ? Object.freeze({ ok: false as const, code: 'release-drifted' as const })
              : consumeAgentProposalStrengthReleaseV1({
                token: strengthHandoff.release,
                source: runSourceRef.current,
                runId: runIdRef.current ?? '',
                actionId: response.actionId,
                planActionId: approvedPlanActionIdRef.current ?? '',
                documentId: observedDocument.id,
                currentDocument: observedDocument,
                currentRevision: observedDocument.revision,
                documentGeneration: observedDocumentGeneration,
                planBefore: planSeat ? livePlan : capture.planBefore,
                planAfter: planSeat ? planEvaluation.state : capture.planAfter,
                step: planSeat ? (approvedPlanStep ?? capture.step) : capture.step,
                cursorBefore: planSeat ? livePlan.cursor : capture.cursorBefore,
                cursorAfter: planSeat ? planEvaluation.state.cursor : capture.cursorAfter,
                approvedProposal: strengthHandoff.proposal,
                sourceProposalFingerprint: strengthHandoff.release.sourceProposalFingerprint,
                displayedFrameProof: strengthHandoff.release.displayedFrameProof,
              });
            if (
              !consumed.ok
              || response.proposal.kind !== 'tool-call'
              || approvedPlanStep === undefined
              || livePlan === null
              || (planSeat
                ? planStateRef.current !== planEvaluation.state
                : capture.planBefore !== livePlan
                  || capture.step !== approvedPlanStep
                  || planStateRef.current !== capture.planAfter)
            ) {
              const planForRefusal = planStateRef.current ?? livePlan;
              if (planForRefusal) planStateRef.current = tearDownAgentRunPlanV1(planForRefusal, 'plan-drift');
              approvedPlanReviewRef.current = null;
              activeRunBudgetRef.current = AGENT_RUN_OPERATIONAL_BUDGET;
              setActiveRunBudget(AGENT_RUN_OPERATIONAL_BUDGET);
              revokePreviewConsentGrants();
              addTimeline('agent-plan-drift', 'rejected', turn);
              setStage('finished');
              return;
            }
            releasedStrength = strengthHandoff;
          }
        }
        // The approved proposal may be a human-chosen strength variant. The
        // swap grants nothing: it was derived locally from the validated
        // proposal, re-validated by the same closed family parser, and still
        // passes through every execution-policy and executor check below.
        const approvedProposal: AgentProposalV1 =
          decision === 'approve' && releasedStrength
            ? Object.freeze({
              kind: 'tool-call' as const,
              tool: (response.proposal as AgentToolCallProposalV1).tool,
              args: releasedStrength.proposal as Record<string, unknown>,
            })
            : decision === 'approve' && overrideProposal
              ? overrideProposal
              : response.proposal;
        const proposalWasSwapped = approvedProposal !== response.proposal;
        // ADR 0062 (AX25 handoff H3): mint the pre-authorization grant, if
        // the operator opted in on this exact reviewed proposal, using the
        // same six identity fields `agentPreauthorizedRepairConsumeV1` will
        // check at outcome time below. A swapped strength variant or a
        // non-mutating proposal drops the expectation exactly like
        // `expectationForEvaluation` does later — there is nothing to
        // converge toward, so no grant is minted. One grant per proposal;
        // the checkbox itself is consumed here and cannot be re-read.
        preauthorizedRepairGrantRef.current =
          preauthorizeRepairCheckedRef.current &&
          !proposalWasSwapped &&
          responseExpectation?.ok === true &&
          proposalConsumesMutationV1(approvedProposal)
            ? mintAgentPreauthorizedRepairGrantV1({
                actionId: response.actionId,
                documentId: observedDocument.id,
                expectationKey: agentRepairTargetKeyV1(
                  responseExpectation.expectation,
                ),
                generation: observedDocumentGeneration,
                revision: observedDocument.revision,
                runId: runIdRef.current ?? '',
              })
            : null;
        preauthorizeRepairCheckedRef.current = false;
        setPreauthorizeRepairChecked(false);
        // A plan approved the exact proposal that advanced its cursor, not a
        // locally derived value chosen later from Compare Options. Treating
        // that choice as though it retained the original plan step would let
        // a different value borrow the plan's proof, expanded budget, and
        // standing preview consent. Fail closed: the chosen proposal remains
        // reviewed and may still pass the ordinary goal/policy checks below,
        // but it executes with no plan proof and no plan-scoped relief.
        //
        // CR3 — the ADR 0034 second amendment's ONE exception, and its whole
        // extent: a validated, consumed release for this exact plan transition
        // keeps the captured step. It bypasses this teardown and nothing else.
        // The original ADR 0034 comparator above still ran, unchanged, on the
        // original response; budgets, consent, checkpoint, witness, History and
        // result review are all still ahead. Every other swap still tears down.
        if (proposalWasSwapped && approvedPlanStep !== undefined && releasedStrength === null) {
          const planForTeardown = planStateRef.current ?? livePlan;
          if (planForTeardown)
            planStateRef.current = tearDownAgentRunPlanV1(
              planForTeardown,
              'plan-drift',
            );
          approvedPlanReviewRef.current = null;
          approvedPlanStep = undefined;
          activeRunBudgetRef.current = AGENT_RUN_OPERATIONAL_BUDGET;
          setActiveRunBudget(AGENT_RUN_OPERATIONAL_BUDGET);
          revokePreviewConsentGrants();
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
        //
        // CR3 — a released strength keeps only DIRECTION. Rescaling the model's
        // or preset's magnitude band would launder a prediction about their
        // number into evidence about a human's, so the narrowing drops every
        // `within`, `unchanged`, and diff-sourced assertion, widens each
        // surviving `increase`/`decrease` to the direction-only band, and drops
        // everything at 0 per mille — where the registry-neutral value may move
        // the document in either direction. It is outcome evidence, never
        // admission.
        const expectationForEvaluation =
          releasedStrength && proposalConsumesMutationV1(approvedProposal)
            ? narrowAgentProposalStrengthExpectationV1(
              responseExpectation?.ok === true ? responseExpectation.expectation : null,
              releasedStrength.strengthPermille,
            )
            : !proposalWasSwapped &&
              responseExpectation?.ok === true &&
              proposalConsumesMutationV1(approvedProposal)
              ? responseExpectation.expectation
              : null;
        const expectationGroups = expectationForEvaluation
          ? outcomeExpectationInspectionGroupsV1(expectationForEvaluation)
          : [];
        /*
          ── CR8-evidence: the run loop's capture gate, widened (§ 3.3) ──────

          The critics read five metric groups the outcome expectation does not
          ask for, and cr8a-feed refused the run-history seat rather than print
          "8 checks not measured" under every frame. Widening is what makes an
          honest reading possible, and it is deliberately a UNION rather than a
          second readback: the evaluator's own docblock says "a capture host
          unions these with whatever the outcome expectation already requests,
          so the critics ride the same single readback rather than adding one".

          Three properties this must not lose, and does not:

           * the OUTCOME baseline is unchanged. `expectationBaseline` is still
             assigned only under the exact condition it always was, so a turn
             with no expectation still evaluates against `null` and a widened
             capture can never turn an unverifiable verdict into a graded one.
             The extra groups ride along in the same object; the evaluator
             reads the assertions it was given and ignores the rest.
           * nothing is captured for a seat that cannot use it. The critic half
             is asked for only while a live Instant window could mark the edit
             that is about to be executed — no window, no import, no readback,
             and every provider seat is untouched.
           * the capture carries the identity it read. `revision` and
             `documentId` travel with the pixels so the mark below can prove
             the pair describes ITS command rather than assuming the last
             capture belongs to the next mark.
        */
        if (proposalReviewAccepted) {
          setStage('executing');
          setStatusCode('approved-proposal-preparing');
        }
        const criticGroups = await instantCriticInspectionGroups();
        const captureGroups: readonly AgentImageInspectionMetric[] =
          criticGroups.length === 0
            ? expectationGroups
            : Object.freeze([...new Set([...expectationGroups, ...criticGroups])]);
        instantCriticEvidenceRef.current = { after: null, before: null };
        let expectationBaseline: AgentImageInspectionV1 | null = null;
        if (
          ((expectationForEvaluation && expectationGroups.length > 0) ||
            criticGroups.length > 0) &&
          actions?.inspectImage &&
          !controller.signal.aborted &&
          !stopRequestedRef.current
        ) {
          let captured: AgentImageInspectionV1 | null = null;
          try {
            captured = await actions.inspectImage({
              documentId: observedDocument.id,
              expectedDocument: observedDocument,
              expectedRevision: observedDocument.revision,
              metrics: captureGroups,
              scope: 'document',
            });
          } catch {
            captured = null;
          }
          expectationBaseline =
            expectationForEvaluation && expectationGroups.length > 0 ? captured : null;
          instantCriticEvidenceRef.current = {
            after: null,
            before: criticGroups.length > 0 && captured !== null
              ? Object.freeze({
                documentId: observedDocument.id,
                inspection: captured,
                revision: observedDocument.revision,
              })
              : null,
          };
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
        const repairPlanCursor: AgentRepairPlanCursorCheckpointV1 | null =
          approvedProposal === response.proposal
            ? matchedPlanCursorCheckpoint
            : null;
        const executionCheckpointEpoch = providerCheckpointEpoch;
        const executionInputDocument = observedDocument;
        const next = await executeProposal(
          approvedProposal,
          response.actionId,
          response.actionDigest,
          response.basedOnObservationDigest,
          turn,
          runGoal,
          status,
          observedDocument,
          observation,
          controller.signal,
          approvedPlanStep,
          // CR3d / ADR 0069 — null for every call but a consumed unplanned
          // keyless release; see the consume point above.
          operatorReleasedProposal,
        );
        if (
          !mountedRef.current ||
          checkpointEpochRef.current !== executionCheckpointEpoch
        ) return;
        const executionDocument = runDocumentRef.current ??
          (next === 'stop' || next === 'finish' ? executionInputDocument : null);
        if (!executionDocument) return;
        const executionScope = {
          epoch: executionCheckpointEpoch,
          document: executionDocument,
        };
        if (!scopeCurrent(executionScope)) return;
        retainedReviewScope = executionScope;
        rememberLatestConfirmedMutationDocument(executionDocument);
        if (next === 'stop') {
          if (autopilotTaskRef.current !== null) settleThisAutopilot('uncertain');
          await prepareLocalFinalReviewAfterConfirmedMutation();
          if (!scopeCurrent(executionScope)) return;
          setStage('stopped');
          return;
        }
        if (
          next === 'continue-after-uncommitted-failure' &&
          !restoreMatchedPlanCursorOrStop(
            matchedPlanCursorCheckpoint,
            repairPlanCursor,
          )
        )
          return;
        // Count any proven local revision change rather than relying on an
        // asynchronous React state update or on the provider's tool label.
        const mutationApplied =
          api.getStatus().document?.revision !== status.document?.revision;
        if (autopilotActive && mutationApplied) {
          const prepared = await prepareExactPreview({ purpose: 'post-commit-review' });
          if (!prepared || controller.signal.aborted || autopilotOutputRef.current !== useEditorStore.getState().document) {
            settleThisAutopilot('uncertain');
            setStage('stopped');
            return;
          }
          const revision = useEditorStore.getState().document?.revision ?? 0;
          journalRef.current = appendJournal(
            journalRef.current, turn, 'autopilot-visual-' + turn.toString(),
            'validation', 'none', 'ok', 'visual-observation', revision, revision,
            'review-required', null,
          );
          setAutopilotRun({ kind: 'working', operation: 'inspect-document', stage: 'checking-output' });
          setAutopilotDispatchPending(true);
          return;
        }
        // No committed transition — the retained pre-mutation preview has no
        // `after` to pair with; drop the one-slot retention.
        if (!mutationApplied) beforePreviewPartRef.current = null;
        // CR3 — one bounded taste sample, best effort, only for a release the
        // executor actually committed. A refused, declined, stale, failed, or
        // no-op release records nothing: the row would then claim the operator
        // chose a strength that never landed. It is preference evidence only —
        // it can move where the next handle STARTS and can never approve,
        // execute, reorder, or satisfy a token. A storage failure is swallowed
        // on purpose: a durable-write problem must not affect a run.
        if (releasedStrength && mutationApplied) {
          recordAgentTasteStrengthPermilleDurablyV2(
            releasedStrength.operationClass,
            releasedStrength.strengthPermille,
          );
        }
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
            requestReviewFocus: true,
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
                  // CR6b: the connected-component pass is asked for ONLY on the
                  // keyless seat, and `runSourceRef` is the live run's own
                  // source rather than the provisional `effectiveRunSource` a
                  // companion probe may still be resolving. On every other seat
                  // the field is absent, no components are computed, and the
                  // post-commit surface is byte-for-byte the pre-CR6 one.
                  hotspots: runSourceRef.current === 'local-planner',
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
            /*
              CR6b Cut B — the photograph points at what just changed.

              Three gates, all of them live reads: the keyless seat, the exact
              committed document still on screen, and at least one component
              that survived the threshold and minimum-area policy. A zero diff
              publishes nothing rather than inventing a zone. The provenance
              sidecar is derived from the exact before/after DOCUMENTS, never
              from the proposal's arguments, and is omitted entirely when the
              change is not one it can name exactly.

              Nothing here can mutate: `presentTransientCanvasMarks` shows
              bounded rectangles over an already-committed frame, and every
              hotspot carries `executionAuthority: 'none'`.
            */
            if (
              runSourceRef.current === 'local-planner' &&
              visualDiff &&
              visualDiff.hotspots.length > 0 &&
              actions?.presentTransientCanvasMarks &&
              committedDocument &&
              committedDocument === useEditorStore.getState().document
            ) {
              const provenanceTarget = agentLookProvenanceTargetV1(
                observedDocument,
                committedDocument,
              );
              const shown = actions.presentTransientCanvasMarks({
                activeMarkId: null,
                documentId: committedDocument.id,
                kind: 'show',
                marks: agentLookHotspotMarksV1(visualDiff.hotspots),
                onActivate: () => {
                  // A post-edit pin explains; it never applies, keeps or
                  // reverts. The canvas host opens the human-only provenance
                  // reading when the sidecar below is present.
                },
                ownerToken: hotspotMarksOwnerToken,
                regionLabel: AGENT_LOOK_HOTSPOT_REGION_NAME_COPY,
                sourceRevision: committedDocument.revision,
                ...(provenanceTarget
                  ? {
                      inspectProvenance: {
                        actionId: response.actionId,
                        stepOrdinal: mutationsRef.current,
                        toolOrFixId:
                          approvedProposal.kind === 'tool-call'
                            ? approvedProposal.tool
                            : approvedProposal.kind,
                        revisionBefore: observedDocument.revision,
                        revisionAfter: committedDocument.revision,
                        checkpointDigest: response.actionDigest,
                        publicationGeneration: observedDocumentGeneration,
                        markerLabel: agentLookProvenanceMarkerLabel(
                          mutationsRef.current,
                          observedDocumentGeneration,
                        ),
                        target: provenanceTarget,
                      },
                    }
                  : {}),
              });
              hotspotMarksLeaseRef.current =
                shown.code === 'presented' ? shown.leaseToken : null;
              // CR6c — the seat exists only for a presentation the canvas
              // actually accepted, and it carries the exact frame the marks
              // were measured on. Nothing about the published request changes:
              // the seat is a second, renderable record of the same fact.
              if (shown.code === 'presented') {
                setHotspotMarksSeat(Object.freeze({
                  documentId: committedDocument.id,
                  sourceRevision: committedDocument.revision,
                }));
              }
            }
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
            /*
              ── CR8-evidence: the after half, on the same widened gate ───────

              The mirror of the baseline above. One readback of the committed
              document serves both readers, the outcome half is still assigned
              only under its original condition, and the critic half is kept
              only when the before half exists — a lone after is not a
              measurement of anything and must never be paired with a stale
              baseline from an earlier turn.

              It runs before `markInstantCommand` below, which is the boundary
              where the mutation checkpoint and the commit witness have proven
              this exact published command; that is why the pair can be bound
              to the mark rather than to a guess about which edit it was.
            */
            let criticAfterCapture: AgentImageInspectionV1 | null = null;
            const criticBeforeCapture = instantCriticEvidenceRef.current.before;
            if (
              ((expectationForEvaluation && expectationGroups.length > 0) ||
                criticBeforeCapture !== null) &&
              committedDocument &&
              actions?.inspectImage &&
              committedDocument === useEditorStore.getState().document
            ) {
              try {
                criticAfterCapture = await actions.inspectImage({
                  documentId: committedDocument.id,
                  expectedDocument: committedDocument,
                  expectedRevision: committedDocument.revision,
                  metrics: captureGroups,
                  scope: 'document',
                });
              } catch {
                criticAfterCapture = null;
              }
            }
            instantCriticEvidenceRef.current = {
              after: criticBeforeCapture !== null && criticAfterCapture !== null && committedDocument
                ? Object.freeze({
                  documentId: committedDocument.id,
                  inspection: criticAfterCapture,
                  revision: committedDocument.revision,
                })
                : null,
              before: criticBeforeCapture,
            };
            let outcomeEvaluation: AgentOutcomeEvaluationV1 | null = null;
            if (expectationForEvaluation && committedDocument) {
              const afterInspection: AgentImageInspectionV1 | null =
                expectationGroups.length > 0 ? criticAfterCapture : null;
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
            // ADR 0062 (AX25 handoff H3): consume the held pre-authorization
            // grant, if any, against this exact outcome's identity. Every
            // mismatch is a distinct closed refusal and falls through
            // unchanged to today's offer below — a refused pre-authorization
            // degrades to the ordinary ask, never to silence. The consumption
            // is skipped (stays `null`) under the milestone posture itself,
            // which already auto-reverts for a different, older reason.
            const preauthorizedConsumption =
              !deferredToMilestone &&
              repairTargetKey &&
              outcomeEvaluation?.verdict === 'fail'
                ? agentPreauthorizedRepairConsumeV1(
                    preauthorizedRepairGrantRef.current,
                    {
                      actionId: response.actionId,
                      deferredToMilestone,
                      documentId: observedDocument.id,
                      expectationKey: repairTargetKey,
                      generation: observedDocumentGeneration,
                      retryEligible: repairRetryEligible,
                      revision: observedDocument.revision,
                      runId: runIdRef.current ?? '',
                    },
                  )
                : null;
            const autoRevertTriggered =
              preauthorizedConsumption === 'auto-revert';
            // A terminal repair outcome in the milestone posture leaves the
            // document somewhere the run cannot vouch for (`revert-failed`) or
            // out of attempts; either way the run stops rather than pausing
            // for a continuation it has already decided against.
            let repairClosesRun = false;
            if (
              (deferredToMilestone || autoRevertTriggered) &&
              outcomeEvaluation?.verdict === 'fail'
            ) {
              // ADR 0062: this exact path is also how a preauthorized
              // default-posture retry auto-reverts — the milestone branch's
              // proven revert, refund, and plan-cursor-restore mechanics are
              // identical either way. The only difference is which decision
              // authorized it, which the journal records by actionId below.
              if (autoRevertTriggered) repairOriginRef.current = 'preauthorized';
              // ADR 0010 + assertions: in milestone-deferred mode a failed
              // expectation forces the existing OPAQUE checkpoint Undo path.
              // Revision arithmetic and a redo label are not content proof.
              let undone = false;
              let revertedRevision: number | null = null;
              const repairCheckpoint = mutationCheckpointRef.current;
              if (
                mutation &&
                committedDocument !== null &&
                repairCheckpoint !== null &&
                useEditorStore.getState().document === committedDocument &&
                committedDocument.revision === mutation.revisionAfter &&
                controllerRef.current === controller &&
                !controller.signal.aborted &&
                !stopRequestedRef.current
              ) {
                mutationCheckpointRef.current = null;
                const reverted = await revertAgentMutationCheckpoint(
                  repairCheckpoint,
                  {
                    assertActive: () =>
                      controllerRef.current === controller &&
                      !controller.signal.aborted &&
                      !stopRequestedRef.current &&
                      runDocumentRef.current === committedDocument,
                    getState: () => useEditorStore.getState(),
                    executionGate: TEST_ONLY_AGENT_REPAIR_EXECUTION_GATE,
                    signal: controller.signal,
                    onCheckedDocumentSuccessor: (successor) => {
                      runDocumentRef.current = successor;
                    },
                  },
                );
                undone = reverted.outcome === 'reverted';
                revertedRevision =
                  reverted.outcome === 'reverted'
                    ? reverted.revisionAfter
                    : null;
              }
              // ADR 0026 milestone posture. The auto-undo above already
              // happened — extending it to undo → refund → re-attempt takes
              // nothing away from the operator, because in this posture they
              // had delegated the per-edit Keep/Undo decision already.
              const milestoneDecision = decideRepair(undone ? 'proven' : 'failed');
              let repairRevertRecorded = false;
              if (
                undone &&
                repairLedger &&
                mutation &&
                revertedRevision !== null
              ) {
                // Audit/account first. A later terminal decision or exact-plan
                // refusal cannot make a system-proven revert disappear.
                recordProvenRepairRevert({
                  actionId: autoRevertTriggered
                    ? AGENT_PREAUTHORIZED_REPAIR_REVERT_ACTION_ID
                    : response.actionId,
                  ledger: repairLedger,
                  revisionAfter: revertedRevision,
                  revisionBefore: mutation.revisionAfter,
                  turn,
                });
                repairRevertRecorded = true;
              }
              if (
                repairRevertRecorded &&
                milestoneDecision?.kind === 'retry' &&
                repairTargetKey &&
                repairLedger &&
                mutation &&
                revertedRevision !== null
              ) {
                const predecessor = useEditorStore.getState().document;
                if (
                  predecessor === null ||
                  !restoreRepairPlanCursor(
                    repairPlanCursor,
                    response.actionId,
                    predecessor,
                  )
                ) {
                  detachRunAuthority({
                    runDocument: predecessor,
                    resetInteractionFlags: false,
                  });
                  addTimeline('agent-plan-cursor-moved', 'failed', turn);
                  setCheckpointStatus(
                    statusMessage('agent-plan-cursor-moved'),
                  );
                  setStage('stopped');
                  return;
                }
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
                runDocumentRef.current = predecessor;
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
              // CR4 § 3.7 — the provenance mark, at the ONE boundary where the
              // mutation checkpoint and the commit witness have just proven
              // this exact newly published top command. Marking grants nothing
              // and changes no document state; it is what later lets History
              // label an agent row from a read-only lookup instead of from a
              // label, an id spelling, or a guess.
              //
              // A hand command can never acquire a mark, because nothing but
              // this proven branch calls `markAgentRunHistoryCommandV1`.
              markInstantCommand(
                latestCommand,
                response.actionId,
                policyOperationClass,
                mutation.revisionAfter,
                committedDocument,
              );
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
              /*
                CR4-window § 11.23 — the SECOND pause cause, and the one the
                fence alone does not remove.

                A deferred milestone edit has just prepared a fresh exact
                preview (`purpose: 'post-commit-review'`, above) and then parks
                at `paused` waiting for the operator's Review & Continue —
                because that preview is unconsented. On an Ask run that press
                is the point. Between the window's own edits it is not: ADR
                0070 decision 5 makes the Run Instantly gesture the consent for
                this exact keyless child window, and the ADR 0023 / 0061
                amendment counts that consent "to one child window and at most
                four mutations", which is only true if the window's own next
                step rides it. So the window arms its next dispatch the same
                way `runInstantly` armed its first: the exact generation it
                just prepared, spent one render later by the effect beside ADR
                0023's plan-consent auto-continue, under the same `canRun`.

                Every conjunct is a re-proof, not a memory. The window must have
                ADMITTED the edit that just landed (so a plan- or
                allowlist-deferred edit outside the window arms nothing), the
                grant must still be live and un-revoked, it must still hold a
                slot — the fifth proposal therefore pauses for the ordinary
                review exactly as today — the child run must still be this one,
                and the preview must still be the newest.

                And the window must have a NEXT STEP of its own: the pending
                step of the plan the operator approved must still be a mutating
                one. Without that term the arm carried the run past its last
                edit into the planner's own verify/finish turn — which pauses
                for its own review, so a one-edit window traded the pause this
                clause removes for a different one and lost the § 11.22
                run-history seat (which exists only while nothing is pending)
                in the bargain. Measured: the phone strip came back carrying
                `Back to Review`. A plan-less window has no next step by
                construction, and neither does a plan on its last, so both park
                exactly as they did before this lane.
              */
              const instantPendingPlanStep = planStateRef.current;
              if (
                instantAdmittedProposalRef.current &&
                instantGrantRef.current !== null &&
                !instantRevokingRef.current &&
                !agentInstantWindowExhaustedV1(instantGrantRef.current) &&
                instantChildRunIdRef.current === runIdRef.current &&
                previewGenerationRef.current === prepared.generation &&
                instantPendingPlanStep !== null &&
                instantPendingPlanStep.status === 'approved' &&
                instantPendingPlanStep.teardownCode === null &&
                agentPlanStepMutatesV1(
                  instantPendingPlanStep.steps[instantPendingPlanStep.cursor]?.tool,
                )
              ) {
                armInstantWindowDispatch(prepared.generation);
              }
              setStage('paused');
              return;
            }
            const resultCheckpoint = mutationCheckpointRef.current;
            if (
              latestCommand &&
              mutation &&
              committedDocument !== null &&
              committedDocument === useEditorStore.getState().document &&
              committedDocument.revision === mutation.revisionAfter &&
              verifyAgentMutationCheckpointTransition(
                resultCheckpoint,
                observedDocument,
                committedDocument,
                useEditorStore.getState().history,
              ) &&
              resultCheckpoint !== null
            ) {
              resultEligibilityRef.current = {
                actionId: response.actionId,
                checkpoint: resultCheckpoint,
                document: committedDocument,
                predecessor: observedDocument,
                revision: committedDocument.revision,
                generation: agentRunDocumentGeneration(committedDocument),
                command: latestCommand,
                planCursor: repairPlanCursor,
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
              // ADR 0062: a preauthorized auto-revert that was attempted but
              // could not be proven already fell through the widened branch
              // above with its own terminal/stopped handling. It must never
              // ALSO reach the ordinary offer — that would double-process one
              // outcome as two distinct repair decisions.
              !autoRevertTriggered &&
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
                    previousDistanceBp:
                      repairLedger?.previousDistanceBp(repairTargetKey) ??
                      null,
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
        if (next === 'finish') {
          if (autopilotTaskRef.current !== null)
            settleThisAutopilot(turn >= activeRunBudgetRef.current.maxTurns ? 'budget' : 'partial');
          return;
        }
        if (next === 'pause' || next === AGENT_RUN_REGION_PAUSE_OUTCOME_V1) {
          // The sole Autopilot pause is the fresh-preview effect above, which
          // has armed its dispatch flag. Every legacy review pause is terminal
          // in the one-prompt posture — and a region pause (ADR 0088) is not a
          // terminal at all, so the rule answers `null` for it and nothing is
          // latched, revoked or written to run history here.
          const pauseSettlement = agentRunPauseSettlementV1(next, {
            autopilotActive: autopilotTaskRef.current !== null,
            dispatchPending: autopilotDispatchPending,
          });
          if (pauseSettlement !== null) settleThisAutopilot(pauseSettlement);
          return;
        }
      }
      if (pauseRequestedRef.current) {
        addTimeline('paused-after-bounded-action', 'ok', turn);
        setStage('paused');
      } else if (turn >= activeRunBudgetRef.current.maxTurns) {
        // Name the cause before any final-preview consequence. `addTimeline`
        // is last-writer-wins for the banner, so a prepared final preview still
        // owns that surface while the receipt tail retains both facts.
        addTimeline('turn-budget-exhausted', 'ok', turn);
        if (
          !agentJournalHasPostMutationVisualEvidenceV1(
            combinedRawJournal(
              cumulativeRawJournalRef.current,
              journalRef.current,
            ),
          )
        ) {
          const prepared = await prepareExactPreview();
          if (!scopeCurrent(retainedReviewScope)) return;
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
        if (autopilotActive) {
          settleThisAutopilot('budget');
        }
      }
    } catch (error) {
      if (!controller.signal.aborted && providerRunCurrent()) {
        const failureDocument = runDocumentRef.current;
        if (failureDocument !== null) {
          retainedReviewScope = {
            epoch: providerCheckpointEpoch,
            document: failureDocument,
          };
        }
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
        if (controller.signal.aborted || !providerRunCurrent()) return;
        addTimeline(
          code === 'local-action-failed' ? runPhase + '-failed' : code,
          'failed',
          turn,
        );
        if (autopilotActive) {
          settleThisAutopilot('failed');
        }
        setStage('stopped');
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        if (
          stopRequestedRef.current &&
          (providerRunCurrent() || scopeCurrent(retainedReviewScope))
        ) {
          addTimeline('run-stopped', 'ok', turn);
          setStage('stopped');
          if (autopilotActive) settleThisAutopilot('stopped');
        }
      }
      releaseProviderExecution();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- State values intentionally re-enter only through explicit buttons; the loop itself is serial.
  }, [
    addTimeline,
    beginHistoryRetentionRun,
    commitDeferredResults,
    companionState,
    continuationSeed,
    consented,
    detachRunAuthority,
    effectivePreviewBindingKey,
    effectiveRunSource,
    segmentHandoff,
    executionAvailable,
    executeProposal,
    awaitProposalReview,
    invalidatePreviewAuthority,
    goal,
    retireCircleItReview,
    now,
    prepareExactPreview,
    preview,
    previewAuthorityMatches,
    publishAgentSaysLive,
    recordProvenRepairRevert,
    restoreRepairPlanCursor,
    settleAutopilot,
    turns,
    visuals,
  ]);

  // ── 7. Run controls and derived presentation state ──

  /* ── CR4 Half A — admission, revocation, and settlement ──────────────────
   *
   * Everything below is an ADDITIVE fork (ADR 0068): the ordinary Prepare →
   * consent → Run path above is untouched, and no provider seat can reach a
   * single line of it. `admitsAgentInstantWindowV1` is still the only thing
   * that can say yes; this is the wiring around it.
   * ──────────────────────────────────────────────────────────────────────── */

  /**
   * The fence Instant is bound to when no ADR 0013 plan is live.
   *
   * A keyless single-goal run has no plan object to digest, and the thing the
   * operator actually approved is the goal text they typed, so that is what
   * the window is fenced to. This is a fence, not a cryptographic digest, and
   * nothing reads it as one.
   *
   * CR4-window § 11.23 — when a plan IS live the fence is the plan's IDENTITY,
   * not its progress. Half A joined the status and the cursor, so every step
   * the operator approved drifted the fence and the window refused its own
   * second edit; measured in Chromium, a four-step keyless plan under an
   * admitted window marked nothing and was then revoked by its own first edit.
   * A plan advancing through the steps on its card is the plan doing exactly
   * what was approved, and completing is not drift either. What IS drift is
   * `agentRunPlan.ts` tearing the plan down, which the teardown code carries —
   * and a torn-down plan changes this string, so the window refuses and the
   * proposal takes the ordinary review.
   */
  const instantPlanDigest = useCallback((): string => {
    const live = planStateRef.current;
    const text = (runGoalRef.current ?? goalRef.current).trim().slice(0, 200);
    // Sliced to the 256 the grant's own `boundedText` admits, identity first,
    // so a long goal can never push the plan's identity out of the fence.
    return live
      ? (
          'plan:' +
          live.runId +
          ':' +
          live.proposedAtMs.toString() +
          ':' +
          (live.teardownCode ?? 'live') +
          ':' +
          text
        ).slice(0, 256)
      : 'goal:' + text;
  }, []);

  /** Releases this window's GPU checkpoint and drops the grant. Idempotent. */
  const releaseInstantWindow = useCallback(() => {
    retirePendingInstantAudition();
    const held = instantGrantRef.current;
    instantGrantRef.current = null;
    if (instantPreparationOwnerRef.current === held) {
      instantPreparationOwnerRef.current = null;
    }
    setInstantGrant(null);
    // CR4-restore § 11.25 — the admission's restore proof dies with the window
    // that minted it. A later ordinary run gets no adopted point and mints its
    // own, which is exactly AX21's shipped behaviour.
    instantAdmissionRestoreRef.current = null;
    // A window that is gone dispatches nothing, so an armed first dispatch
    // dies with it rather than waiting for a `canRun` that arrives later.
    setInstantDispatchGeneration(null);
    if (held && actions) actions.releaseTransientComparisonCheckpoint(held.comparisonHandle);
  }, [actions, retirePendingInstantAudition]);

  /**
   * CR4-restore § 11.25 — the restore point AX21's trigger may adopt for `runId`.
   *
   * The claim is once and by identity: the first run id to ask while a live
   * window's proof is standing takes it, and any other id gets `null` and mints
   * its own version. That is what makes "the version this run's OWN admission
   * saved" checkable at stage `requesting`, where the grant's `childRunId` is a
   * pre-run id and `instantChildRunIdRef` has not latched yet.
   *
   * It hands out no authority and cannot cause a write: the only thing that can
   * be returned is a point a capacity-safe Library write already produced, and
   * the trigger still proves it against the live document before adopting it.
   * Stable identity (no deps), so passing it down re-runs no effect.
   */
  const readAdmittedInstantRestorePoint = useCallback(
    (runId: string): AgentRunRestorePointV1 | null => {
      const held = instantAdmissionRestoreRef.current;
      if (!held) return null;
      if (held.claimedByRunId === null) held.claimedByRunId = runId;
      return held.claimedByRunId === runId ? held.point : null;
    },
    [],
  );

  /**
   * The always-visible exit. It marks the parent session revoking
   * SYNCHRONOUSLY, before any following proposal can be decided, which is what
   * makes "no next edit dispatches" true rather than eventually true.
   *
   * A witnessed command already mid-flight may finish — stopping between the
   * mutation and its commit witness would leave History half-published, which
   * is a worse outcome than one more reviewed edit.
   */
  const exitInstantToAsk = useCallback(() => {
    instantRevokingRef.current = true;
    instantAdmissionEpochRef.current += 1;
    setIntakePace('review');
    const inFlight = executionOwnerRef.current !== null || controllerRef.current !== null;
    releaseInstantWindow();
    /*
      The window is not the only thing the Run Instantly gesture bought.
      `runInstantly` prepares the exact preview internally and then writes
      `consentGenerationRef` / `consentProfileRef` and `setConsented(true)` —
      the ordinary consent state — because the gesture IS the consent for that
      exact keyless window. Leaving it standing after the revocation handed the
      Ask posture a preview the operator never pressed Prepare for and a consent
      they never ticked: the intake came back reading "Refresh Exact Preview"
      over an already-consented generation, so the next ordinary run would have
      spent an Instant-scoped decision. Ask has to be Ask again, from the top.

      Only when nothing is in flight. § 3.6 lets one already-witnessed command
      finish rather than leave History half-published, and that command owns the
      live preview generation it was dispatched under; bumping the generation
      underneath it would break the very publication the exit promises to allow.
      The grant is revoked either way, so no following proposal auto-approves —
      the in-flight case pauses for ordinary review at its next boundary.
    */
    if (!inFlight) invalidatePreviewAuthority();
    // CR4-window § 11.24 — the exit is a decision too, and its IN-FLIGHT branch
    // has the same defect Keep had: it does not call
    // `invalidatePreviewAuthority`, so `preview` survives, so the safe boundary
    // stays true and the auto-save overwrites the sentence. The immediate
    // branch escaped only by that side effect. Both now say it on the channel
    // the auto-save cannot write.
    setDecisionStatus(
      inFlight ? AGENT_INSTANT_EXIT_IN_FLIGHT_COPY : AGENT_INSTANT_EXIT_IMMEDIATE_COPY,
    );
    addTimeline(inFlight ? 'instant-exit-after-current-edit' : 'instant-exit', 'ok');
  }, [addTimeline, invalidatePreviewAuthority, releaseInstantWindow]);

  /**
   * Drains the verdict ledger and writes each settled class row through the
   * serialized adapter.
   *
   * Fire-and-forget on purpose: a refused Web Lock is a visible diagnostic and
   * never a reason to hold up the operator's Keep. The ledger has already
   * moved those marks to `settled`, so a refused write loses an aggregate
   * count, not a decision.
   * Refused writes can announce only within the captured checkpoint epoch and
   * admission; settlement still persists after that presentation retires.
   */
  const flushInstantVerdicts = useCallback(
    (writes: readonly { readonly operationClass: string; readonly verdict: 'kept' | 'undone' }[]) => {
      const checkpointEpoch = checkpointEpochRef.current;
      const admission = commonRunAdmissionRef.current;
      for (const write of writes) {
        void recordAgentTasteVerdictSerializedV2(write.operationClass, write.verdict)
          .then((result) => {
            if (!result.ok && mountedRef.current &&
              checkpointEpochRef.current === checkpointEpoch &&
              commonRunAdmissionRef.current === admission) {
              setCheckpointStatus(AGENT_INSTANT_TASTE_MEMORY_UNAVAILABLE_COPY);
            }
          });
      }
    },
    [],
  );

  /**
   * CR4 § 3.6's settlement, as one function.
   *
   * Explicit Keep settles a WINDOW rather than ending the conversation: every
   * still-applied mark is recorded `kept` exactly once, the window index
   * advances so the next child can be admitted, the grant and its comparison
   * checkpoint are released, and the child run id is cleared. It returns
   * whether this session actually was an Instant parent, which is the same
   * boolean `keepReviewedResult` has always computed before doing this work —
   * extracted here, not duplicated, so the host's Keep and the result card's
   * Keep are one settlement path with one meaning (CR4-mount).
   *
   * A no-op with no live grant, so a second Keep settles nothing twice.
   */
  const settleInstantWindowKept = useCallback((): boolean => {
    if (instantGrantRef.current === null) return false;
    flushInstantVerdicts(instantVerdictLedgerRef.current.settleKept());
    instantWindowIndexRef.current += 1;
    releaseInstantWindow();
    instantChildRunIdRef.current = null;
    return true;
  }, [flushInstantVerdicts, releaseInstantWindow]);

  /**
   * CR4-mount — Keep, pressed on the one chip host rather than on a result
   * card (north-star § 11.21).
   *
   * It is the settlement above and nothing else. It approves no pending
   * proposal, publishes no witness, mutates no document, and touches no
   * outcome-memory row: the edits it settles were each already proven at their
   * own commit boundary, and the only thing this press decides is that the
   * person is done with this window.
   */
  const keepInstantWindow = useCallback(() => {
    if (!settleInstantWindowKept()) return;
    setInstantSelectedCheckpoint(null);
    // CR4-window § 11.24 — the decision channel, not the shared line. The
    // `addTimeline` below is this Keep's own receipt, and it re-fires the
    // safe-boundary auto-checkpoint save; on one line those two raced and the
    // save won every time.
    setDecisionStatus(AGENT_INSTANT_WINDOW_KEPT_COPY);
    addTimeline('instant-window-kept', 'ok');
  }, [addTimeline, settleInstantWindowKept]);

  /**
   * Why Instant is or is not offered, for the exact draft source on screen.
   *
   * `null` means ABSENT, not disabled: every provider seat renders the intake
   * it renders today, byte for byte. The two `unavailable` cases are the ones
   * an operator can act on — free a policy row, or add the document to a
   * Library project. Version capacity is deliberately not among them: it is
   * decided inside the atomic write, never guessed at render time.
   */
  const instantAvailability: AgentIntakeInstantAvailabilityV1 | null = (() => {
    if (effectiveRunSource !== 'local-planner') return null;
    /*
      A seat is not keyless because a provider probe has not answered yet.
      `resolveAgentRunSourceV1` reads an unfinished probe as "not ready" and so
      resolves `auto` to local-planner PROVISIONALLY, which on a companion or
      hosted build is a value the operator never selected and which flips to
      `gemini` a moment later. Rendering the posture on that provisional value
      flashed a keyless control into a provider intake for the length of the
      probe — visible, and 245 px tall at the phone width, which is enough to
      push the goal field under the fold and make the workspace's own
      focus-then-scrollIntoView scroll the first screen away (it broke the
      landed first-screen pin, tests/e2e/agent-run.browser.spec.ts:1169).
      § 4.1's "byte-identical provider intake" is a claim about every frame,
      not just the settled one: while the answer is unknown, Instant is absent.
      `companionState` always leaves 'checking' — ready, incompatible, or
      unavailable — so this withholds the control, it does not withhold it
      forever, and a build with no provider source at all never enters here.
    */
    if (providerSourceOffered && companionState === 'checking') return null;
    if (providerTransportKind !== null || browserProviderArmed) return null;
    const policy = operationPolicyRef.current;
    if (policy?.status === 'unreadable') {
      return { kind: 'unavailable', reason: 'policy-unreadable' };
    }
    if (policy?.status === 'ready') {
      for (const operationClass of AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1) {
        const state = policy.policy.classes[operationClass];
        if (state === 'block') return { kind: 'unavailable', reason: 'policy-blocked' };
        if (state === 'ask') {
          return { kind: 'unavailable', reason: 'persisted-ask-not-overridable' };
        }
      }
    }
    if (!currentDocument) return { kind: 'unavailable', reason: 'document-not-in-library' };
    const link = getProjectDocumentLink(currentDocument.id);
    if (!link) return { kind: 'unavailable', reason: 'document-not-in-library' };
    const ref = libraryProjects
      .find((project) => project.id === link.projectId)
      ?.documents.find((candidate) => candidate.id === link.refId);
    if (!ref || ref.source.kind !== 'snapshot') {
      return { kind: 'unavailable', reason: 'document-source-not-snapshot' };
    }
    return { kind: 'available' };
  })();

  /**
   * CR4-window — one arming, used by both of the window's dispatches.
   *
   * `runInstantly` wrote these four lines inline for the window's FIRST edit
   * (Half A / CR4-mount); its own next step needs exactly the same four, so
   * they are one function rather than two copies that could drift. It writes
   * the ordinary consent state for one exact preview generation and arms the
   * dispatch effect — it proves nothing and decides nothing. Every eligibility
   * question is the caller's, and the effect re-proves the grant, the
   * revocation flag, the generation and `canRun` before it spends the arm, so
   * an arm can only ever buy one dispatch of the preview it was minted for.
   */
  const armInstantWindowDispatch = useCallback((generation: number): void => {
    consentGenerationRef.current = generation;
    consentProfileRef.current = 'interactive-s';
    setConsented(true);
    setInstantDispatchGeneration(generation);
  }, []);

  /**
   * `Run Instantly`: begin admission, and dispatch only if it succeeds.
   *
   * The visible Prepare button and the consent checkbox are omitted for an
   * admitted child, but nothing they PROVE is omitted: `prepareExactPreview`
   * still runs as an internal awaited step, so the capture, hash, preview
   * manifest, document binding, parser clamps, checkpoint epoch and commit
   * witness are all exactly the ones an Ask run produces (§ 3.4).
   */
  const runInstantly = useCallback(async () => {
    if (instantAdmitting || instantGrantRef.current || !actions) return;
    if (!goal.trim()) return;
    const admissionActions = actions;
    instantRevokingRef.current = false;
    setInstantRefusal(null);
    setInstantAdmitting(true);
    const admissionEpoch = (instantAdmissionEpochRef.current += 1);
    const parentSessionId = instantParentSessionIdRef.current ?? nowRunId();
    instantParentSessionIdRef.current = parentSessionId;
    const childRunId = nowRunId();
    const windowIndex = instantWindowIndexRef.current;
    const library = useLibraryStore.getState();
    let admittedGrant: AgentInstantSessionGrantV1 | null = null;
    try {
      const admission = await admitAgentInstantWindowV1({
        mintDeps: {
          findLink: getProjectDocumentLink,
          readProjects: () => useLibraryStore.getState().projects,
          assessCapacity: assessProjectSnapshotCapacity,
          capture: actions.captureLibrarySnapshot,
          now,
        },
        pushVersionIfCapacity: library.pushDocumentVersionIfCapacity,
        readFence: () => {
          const document = useEditorStore.getState().document;
          return {
            document,
            documentGeneration: document ? agentRunDocumentGeneration(document) : -1,
            runSource: effectiveRunSourceRef.current,
            providerTransportsPresent:
              providerTransportKindRef.current !== null ||
              runBrowserTransportRef.current !== null,
            planDigest: instantPlanDigest(),
          };
        },
        readPolicy: () => operationPolicyRef.current ?? null,
        captureComparisonCheckpoint: (document) =>
          actions.captureTransientComparisonCheckpoint({
            expectedDocument: document,
            expectedRevision: document.revision,
            windowId: parentSessionId,
          }),
        releaseComparisonCheckpoint: (handle: TransientComparisonCheckpointHandleV1) => {
          actions.releaseTransientComparisonCheckpoint(handle);
        },
        admissionEpoch,
        currentAdmissionEpoch: () => instantAdmissionEpochRef.current,
        parentSessionId,
        childRunId,
        windowIndex,
      });
      if (
        !mountedRef.current ||
        instantAdmissionEpochRef.current !== admissionEpoch ||
        instantRevokingRef.current
      ) {
        if (admission.eligible) {
          admissionActions.releaseTransientComparisonCheckpoint(admission.grant.comparisonHandle);
        }
        return;
      }
      if (!admission.eligible) {
        // Every refusal applies ZERO edits and lands on "Review each edit".
        // It is not a warning to click past, and no compensation deletes a
        // version that may have been written by a late success.
        setIntakePace('review');
        setInstantRefusal(admission.reason);
        addTimeline('instant-admission-refused', 'rejected');
        return;
      }
      const grant = admission.grant;
      admittedGrant = grant;
      instantGrantRef.current = grant;
      instantPreparationOwnerRef.current = grant;
      setInstantGrant(grant);
      instantCheckpointIndexRef.current = 0;
      instantChildRunIdRef.current = null;
      // CR4-restore § 11.25 — this window's ONE Library version, published for
      // the run that is about to start so AX21's per-run trigger adopts it
      // rather than writing a second (ADR 0070 decision 3). Unclaimed until a
      // run asks; the grant is the only thing that mints it, so publishing it
      // here grants nothing that admission did not already prove.
      instantAdmissionRestoreRef.current = {
        claimedByRunId: null,
        point: grant.restorePoint,
      };
      addTimeline('instant-admitted', 'ok');
    } finally {
      if (mountedRef.current) setInstantAdmitting(false);
    }
    if (!admittedGrant) return;
    const grant = admittedGrant;
    const retireGrant = () => {
      if (instantPreparationOwnerRef.current !== grant) return;
      instantPreparationOwnerRef.current = null;
      if (instantGrantRef.current === grant) {
        instantGrantRef.current = null;
        instantAdmissionRestoreRef.current = null;
        if (mountedRef.current) {
          setInstantGrant(null);
          setInstantDispatchGeneration(null);
        }
      }
      admissionActions.releaseTransientComparisonCheckpoint(grant.comparisonHandle);
    };
    try {
      // Dispatch only after the grant is published: the internal preparation
      // below is the same call the Prepare button makes, so an admitted child
      // never runs on less proof than an Ask run does.
      const prepared = await prepareExactPreview();
      if (
        !mountedRef.current ||
        instantAdmissionEpochRef.current !== admissionEpoch ||
        instantRevokingRef.current ||
        instantGrantRef.current !== grant ||
        instantPreparationOwnerRef.current !== grant
      ) {
        retireGrant();
        return;
      }
      if (!prepared) return;
      // ARM, never call: `run()` reads the preview from state, and this closure
      // predates the preview just prepared. The arm carries that preview's exact
      // generation, so it can only ever spend the one it was minted for.
      armInstantWindowDispatch(prepared.generation);
    } finally {
      if (instantPreparationOwnerRef.current === grant) {
        if (
          !mountedRef.current ||
          instantAdmissionEpochRef.current !== admissionEpoch ||
          instantRevokingRef.current ||
          instantGrantRef.current !== grant
        ) {
          retireGrant();
        } else {
          instantPreparationOwnerRef.current = null;
        }
      }
    }
  }, [
    actions,
    addTimeline,
    armInstantWindowDispatch,
    goal,
    instantAdmitting,
    instantPlanDigest,
    now,
    operationPolicyRef,
    prepareExactPreview,
  ]);

  /**
   * Whether an admitted window auto-approves this exact closed inspect READ.
   *
   * Deliberately narrower than the mutation arm: the read must be the step the
   * operator's own accepted plan is currently on. With no live approved plan
   * there is no list, so `listedByAcceptedPlan` is false and the read pauses —
   * which is exactly today's behaviour, and exactly what ADR 0070 decision 2
   * says ("closed inspect reads needed by the accepted plan").
   */
  const instantWindowAdmitsReadOfPlanStep = useCallback(
    (
      observed: EditorDocument,
      toolId: string,
      livePlan: { readonly steps: readonly { readonly tool: string }[]; readonly cursor: number } | null,
      approvedStep: { readonly tool: string } | undefined,
    ): boolean => {
      const grant = instantGrantRef.current;
      if (!grant || instantRevokingRef.current) return false;
      const runId = runIdRef.current;
      if (!runId || instantChildRunIdRef.current !== runId) return false;
      const step = approvedStep ?? livePlan?.steps[livePlan.cursor] ?? null;
      return agentInstantGrantAdmitsReadV1(grant, {
        toolId,
        sideEffect: AGENT_INSTANT_READ_TOOLS_V1.has(toolId) ? 'visual-inspection' : 'other',
        listedByAcceptedPlan: approvedStep !== undefined && step?.tool === toolId,
        documentId: observed.id,
        documentGeneration: agentRunDocumentGeneration(observed),
        planDigest: instantPlanDigest(),
        childRunId: grant.childRunId,
        admissionEpoch: instantAdmissionEpochRef.current,
        policyBlocksRead: false,
      });
    },
    [instantPlanDigest],
  );

  /**
   * Whether the live Instant window relieves this exact proposal of its pause.
   *
   * Every term is re-proven rather than remembered — the grant could have been
   * minted several edits ago and the document, plan or window may have moved
   * since. A `false` here is the shipped review, never an error.
   */
  const instantWindowAdmitsProposal = useCallback(
    (observed: EditorDocument, operationClass: unknown): boolean => {
      const admitted = ((): boolean => {
        const grant = instantGrantRef.current;
        if (!grant || instantRevokingRef.current) return false;
        const runId = runIdRef.current;
        if (!runId) return false;
        if (instantChildRunIdRef.current === null) instantChildRunIdRef.current = runId;
        if (instantChildRunIdRef.current !== runId) return false;
        if (agentInstantWindowExhaustedV1(grant)) return false;
        return agentInstantGrantAdmitsMutationV1(grant, {
          operationClass,
          documentId: observed.id,
          documentGeneration: agentRunDocumentGeneration(observed),
          planDigest: instantPlanDigest(),
          childRunId: grant.childRunId,
          admissionEpoch: instantAdmissionEpochRef.current,
        });
      })();
      // CR4-window — the answer, recorded for the mark that comes later.
      // `markInstantCommand` runs at the commit boundary, several awaits after
      // this decision, by which time the document generation this call fenced
      // on has already moved. Re-deciding there would either have to re-fence
      // (and so admit an edit this window refused) or guess. It reads this
      // instead: the mark is exactly the set of edits the window ADMITTED, and
      // an edit some other relief source deferred gets no mark, no slot and no
      // frame — which is what Half A's own comment asked for.
      instantAdmittedProposalRef.current = admitted;
      return admitted;
    },
    [instantPlanDigest],
  );

  /*
    ══ CR8-evidence (north-star § 11.36, spec § 3.3) ════════════════════════

    Everything this lane adds to the run loop, in one place: the memoised
    request for the critics' metric groups, the two evidence halves the
    widened capture gate above fills in, and — at the mark below — the one
    call that binds them to the command that was just proven to be the
    agent's own.

    ## Why the mark is the boundary
    A reading is only honest if it names the edit it describes, and this file
    has exactly one place where an edit's identity is proven rather than
    assumed: the branch where the mutation checkpoint and the commit witness
    have both confirmed a newly published top command, which is the branch
    that calls `markInstantCommand`. An edit some other relief source deferred
    gets no mark — and therefore no reading, no frame and no slot.

    ## What it may never become
    Readings only. No branch here approves, keeps, undoes, reverts, rewinds,
    retries, grades, or resolves anything; the critics' evidence never reaches
    the outcome evaluator, the repair driver, the trust ledger, or a receipt.
    A failed import, a refused inspection or a pair that does not fence
    publishes nothing, and the frame then shows no reading line at all.
  */

  /**
   * The metric groups the critics read, over the memoised dynamic edge.
   *
   * Asked for only while a live Instant window could mark the edit about to be
   * executed, so a provider seat, a run with no window, and a session that
   * never opens Agent Run all issue zero fetches and zero readbacks. The
   * groups are the evaluator's own — this file names no metric, no threshold
   * and no critic code — and a failed chunk answers with an empty list, which
   * leaves the capture gate exactly as it was before this lane.
   */
  const instantCriticGroupsRef = useRef<readonly AgentImageInspectionMetric[] | null>(null);
  const instantCriticInspectionGroups = useCallback(async (): Promise<
    readonly AgentImageInspectionMetric[]
  > => {
    if (!instantGrantRef.current || instantRevokingRef.current) return [];
    const cached = instantCriticGroupsRef.current;
    if (cached !== null) return cached;
    try {
      const groups = await loadAgentCriticInspectionGroupsV1();
      instantCriticGroupsRef.current = groups;
      return groups;
    } catch {
      // Offline before first use, or a failed chunk. The frames say nothing;
      // editing, the run and its review are untouched.
      return [];
    }
  }, []);

  /**
   * The turn's two captured halves, each carrying the identity it read.
   *
   * Rewritten at the start of every capture, so a turn that never commits
   * cannot leave a baseline behind for the next turn's mark to adopt. The
   * pairing fence proves the revisions anyway; this is the belt to its braces.
   */
  const instantCriticEvidenceRef = useRef<Readonly<{
    after: AgentInstantRunHistoryEvidenceHalfV1 | null;
    before: AgentInstantRunHistoryEvidenceHalfV1 | null;
  }>>({ after: null, before: null });

  /**
   * The run-history group's readings, and the one array the host reads.
   *
   * Derived from the witnessed-edit records, so the readings are retired
   * exactly when the window is: every path that clears `instantEdits` — the
   * exit, a revoked grant, a document replacement, a rewind — takes the
   * readings with it, and there is no second lifetime to keep in step. They
   * are session-only by construction: nothing here writes to the Library, a
   * receipt, a recipe or a project file.
   */
  const instantFrameMeasurements = useMemo(
    () => agentInstantRunHistoryFrameMeasurementsV1(instantEdits),
    [instantEdits],
  );
  const canvasReplyAndInstantMeasurements = useMemo(
    () => (instantFrameMeasurements.length === 0
      ? canvasReplyFrameMeasurements
      : [...canvasReplyFrameMeasurements, ...instantFrameMeasurements]),
    [canvasReplyFrameMeasurements, instantFrameMeasurements],
  );

  /**
   * Marks one proven Instant commit, spends its window slot, and projects it
   * into the run-history frame group.
   *
   * A no-op unless a live grant admitted this exact edit: `markInstantCommand`
   * is called from the proven commit branch for EVERY deferred milestone edit,
   * including ADR 0010 allowlist and ADR 0013 plan deferrals that have nothing
   * to do with Instant, and those must not gain a mark.
   */
  const markInstantCommand = useCallback(
    (
      command: Command,
      actionId: string,
      operationClass: unknown,
      revisionAfter: number,
      publishedDocument: EditorDocument,
    ): void => {
      const grant = instantGrantRef.current;
      if (!grant || instantRevokingRef.current) return;
      // CR4-window — the window ADMITTED this exact proposal. Half A's own
      // comment says an ADR 0010 allowlist or ADR 0013 plan deferral "must not
      // gain a mark", and the child-run latch was standing in for that; it is
      // now stated directly, because § 11.23's fence makes the difference
      // observable (an edit the fence refused still lands through the plan's
      // deferral, and it must not enter the window's ledger, its slot count or
      // its rewind proof).
      if (!instantAdmittedProposalRef.current) return;
      if (instantChildRunIdRef.current !== runIdRef.current) return;
      const parsedClass = parseAgentOperationClassV1(operationClass);
      if (!parsedClass || !grant.allowedClasses.includes(parsedClass)) return;
      const checkpointIndex = (instantCheckpointIndexRef.current += 1);
      const marked = markAgentRunHistoryCommandV1(command, {
        version: 1,
        parentSessionId: grant.parentSessionId,
        childRunId: grant.childRunId,
        windowIndex: grant.windowIndex,
        actionId,
        checkpointIndex,
        operationClass: parsedClass,
        // Derived from the proven transition itself — the exact command's
        // opaque local identity plus the revision the witness confirmed —
        // never from provider content or a label.
        commitWitnessDigest:
          agentRunHistoryCommandId(command) + ':' + revisionAfter.toString(),
      });
      if (marked === null) return;
      instantVerdictLedgerRef.current.noteWitnessedCommit(command);
      // This command is ours after all; the latch the observer took on it has
      // nothing left to judge.
      if (instantForeignCandidateRef.current === command)
        instantForeignCandidateRef.current = null;
      // The live-rewind proof plans against action ids and revisions, neither
      // of which the presentation type below carries. Recorded here, at the one
      // boundary where both are proven.
      instantMarksRef.current = [
        ...instantMarksRef.current,
        Object.freeze({
          actionId,
          historyCommandId: marked,
          revisionBefore: revisionAfter - 1,
          revisionAfter,
        }),
      ];
      // CR4-window § 11.23 — the slot is spent AND the generation fence is
      // re-armed, in that order, on the one grant object. The mark is the
      // proof this edit was the agent's own, so it is exactly here — and
      // nowhere else — that the window may fence on the generation this edit
      // published. An unmarked generation change reaches no line of this
      // function, so § 3.11's foreign-commit revocation is untouched.
      const spent = advanceAgentInstantGrantGenerationV1(
        spendAgentInstantWindowSlotV1(grant),
        {
          documentId: publishedDocument.id,
          markedGeneration: agentRunDocumentGeneration(publishedDocument),
        },
      );
      instantGrantRef.current = spent;
      setInstantGrant(spent);
      // CR8-evidence — the readings, bound to the command this branch has just
      // proven. The fence is the pure pairing rule: the after must be this
      // published revision and the before exactly the revision below it, in
      // this same document, or the edit carries none. Consumed here and
      // cleared, so no later mark can adopt this turn's capture.
      const reading = agentInstantRunHistoryReadingV1({
        after: instantCriticEvidenceRef.current.after,
        before: instantCriticEvidenceRef.current.before,
        documentGeneration: agentRunDocumentGeneration(publishedDocument),
        documentId: publishedDocument.id,
        revisionAfter,
      });
      instantCriticEvidenceRef.current = { after: null, before: null };
      setInstantEdits((edits) => [
        ...edits,
        Object.freeze({
          historyLabel: command.label,
          historyCommandId: marked,
          pastHandBoundary: false,
          thumbnailStatus: 'pending' as const,
          ...(reading === null ? {} : { reading }),
        }),
      ]);
    },
    [],
  );

  /**
   * Previews this window's exact before-source. Shows; never selects, keeps,
   * approves or undoes anything.
   */
  const auditionInstantCheckpoint = useCallback(() => {
    retirePendingInstantAudition();
    const grant = instantGrantRef.current;
    if (!grant || !actions) return;
    actions.showTransientComparisonCheckpoint(grant.comparisonHandle);
  }, [actions, retirePendingInstantAudition]);

  /**
   * Previews one marked History state through the EXISTING scrub path.
   *
   * It captures the exact currently-installed state for the requested entry
   * and displays it above the canvas without publishing a document, so a
   * missing thumbnail is a missing preview and never a neighbouring frame
   * standing in for the one that is gone.
   */
  const auditionInstantEdit = useCallback(
    (checkpointIndex: number) => {
      retirePendingInstantAudition();
      if (!actions) return;
      const live = useEditorStore.getState();
      const entryIndex = live.history.undoStack.length - instantEdits.length + checkpointIndex - 1;
      const label = instantEdits[checkpointIndex - 1]?.historyLabel ?? '';
      if (entryIndex < 0 || !label) return;
      const controller = new AbortController();
      pendingInstantAuditionControllerRef.current = controller;
      void (async () => {
        try {
          const captured = await actions.captureHistoryThumbnail({
            entryIndex,
            signal: controller.signal,
          });
          if (
            !mountedRef.current ||
            pendingInstantAuditionControllerRef.current !== controller ||
            controller.signal.aborted ||
            !captured
          ) return;
          actions.previewHistorySnapshot({ dataUrl: captured.dataUrl, label });
        } finally {
          if (pendingInstantAuditionControllerRef.current === controller)
            pendingInstantAuditionControllerRef.current = null;
        }
      })();
    },
    [actions, instantEdits, retirePendingInstantAudition],
  );

  /**
   * Records a rewind TARGET and stops there.
   *
   * AX33 § 3.5 and § 4.12: no hover, focus, arrow key, drag, tap or host
   * `onCommit` may resolve a reversal. Rewind is the labelled action plus a
   * second explicit confirmation, and this lane ships neither — Half B's
   * copy and proof are landed and the host has no slot to render them in yet
   * (north-star § 11.16, lane cr4-host).
   */
  const selectInstantRewindTarget = useCallback((checkpointIndex: number) => {
    setInstantSelectedCheckpoint(checkpointIndex);
  }, []);

  /** Stops showing whatever before-source the hold or the audition put up. */
  const releaseInstantComparison = useCallback(() => {
    retirePendingInstantAudition();
    if (!actions) return;
    actions.showTransientComparisonCheckpoint(null);
    actions.previewHistorySnapshot(null);
  }, [actions, retirePendingInstantAudition]);

  /**
   * The SECOND explicit press. Everything before this point previewed or
   * selected; this is the only path that presses native Undo.
   *
   * It re-plans against the live store at press time — the rendered plan is
   * display state, never execution authority — and re-admits every single step
   * immediately before pressing it, so a foreign undo interleaved with ours
   * stops the sequence rather than eating one more edit.
   */
  const confirmInstantRewind = useCallback(
    (checkpointIndex: number) => {
      const grant = instantGrantRef.current;
      const live = useEditorStore.getState();
      const document = live.document;
      if (!grant || !document) return;
      const marks = instantMarksRef.current;
      const observedCommand = (index: number) => {
        const stack = useEditorStore.getState().history.undoStack;
        const command = stack[stack.length - marks.length + index];
        const provenance = command
          ? readAgentRunHistoryCommandProvenanceV1(command)
          : null;
        return {
          historyCommandId: command ? readAgentRunHistoryCommandIdV1(command) : null,
          provenance: provenance
            ? {
                actionId: provenance.actionId,
                childRunId: provenance.childRunId,
                parentSessionId: provenance.parentSessionId,
                windowIndex: provenance.windowIndex,
              }
            : null,
        };
      };
      const proof = planAgentRunLiveRewindV1(
        {
          current: {
            childRunId: grant.childRunId,
            documentEpoch: grant.admissionEpoch,
            documentGeneration: agentRunDocumentGeneration(document),
            documentId: document.id,
            revision: document.revision,
            windowIndex: grant.windowIndex,
          },
          executionOwnerActive: executionOwnerRef.current !== null,
          fence: {
            childRunId: grant.childRunId,
            documentEpoch: grant.admissionEpoch,
            documentGeneration: grant.documentGeneration,
            documentId: grant.documentId,
            parentSessionId: grant.parentSessionId,
            windowIndex: grant.windowIndex,
          },
          history: {
            redoDepth: live.history.redoStack.length,
            topCommands: marks.map((_mark, index) => observedCommand(index)),
            undoDepth: live.history.undoStack.length,
          },
          marks,
          posture: instantRevokingRef.current ? 'ask' : 'instant',
          quiescent:
            controllerRef.current === null &&
            executionOwnerRef.current === null &&
            pendingProposalReviewRef.current === null,
        },
        checkpointIndex,
      );
      if (proof.status !== 'available') {
        setCheckpointStatus(AGENT_RUN_LIVE_REWIND_REFUSAL_COPY[proof.reason]);
        return;
      }
      let taken = 0;
      for (let step = 0; step < proof.undoSteps; step += 1) {
        const store = useEditorStore.getState();
        const topIndex = marks.length - 1 - step;
        const top = observedCommand(topIndex);
        const admission = admitAgentRunLiveRewindStepV1(proof.token, {
          executionOwnerActive: executionOwnerRef.current !== null,
          redoDepthBeforeStep: store.history.redoStack.length,
          topCommand: top,
          topCommandActionId: top.provenance?.actionId ?? null,
        });
        if (admission.status !== 'undo') {
          setCheckpointStatus(AGENT_RUN_LIVE_REWIND_REFUSAL_COPY[admission.reason]);
          break;
        }
        store.undo();
        taken += 1;
      }
      const after = useEditorStore.getState();
      const outcome = settleAgentRunLiveRewindV1(proof.token, {
        documentId: after.document?.id ?? null,
        expectedDocumentId: grant.documentId,
        revision: after.document?.revision ?? null,
        undoStepsTaken: taken,
      });
      if (outcome.status !== 'rewound') {
        setCheckpointStatus(AGENT_RUN_LIVE_REWIND_REFUSAL_COPY[outcome.reason]);
      }
      // `settleAgentRunLiveRewindV1` consumes the one-use proof on every path,
      // success and drift alike, so no token can outlive this call and
      // `discardAgentRunLiveRewindProofV1` has nothing to clean up here.
      // Success or drift, a live rewind ENDS Instant. Native Redo still holds
      // every command that came off, which is the recovery this leaves behind.
      instantRevokingRef.current = true;
      instantAdmissionEpochRef.current += 1;
      setIntakePace('review');
      releaseInstantComparison();
      releaseInstantWindow();
      instantMarksRef.current = [];
      setInstantEdits([]);
      setInstantSelectedCheckpoint(null);
      addTimeline(
        outcome.status === 'rewound' ? 'instant-live-rewound' : 'instant-live-rewind-drifted',
        outcome.status === 'rewound' ? 'ok' : 'rejected',
      );
    },
    [addTimeline, releaseInstantComparison, releaseInstantWindow],
  );


  /**
   * CR4-mount — the one revocation the § 3.11 foreign-commit rule performs,
   * written once so the observer and the deferred verdict below cannot drift.
   */
  const revokeInstantOnForeignCommit = useCallback(() => {
    flushInstantVerdicts(instantVerdictLedgerRef.current.settleKept());
    instantRevokingRef.current = true;
    instantAdmissionEpochRef.current += 1;
    setIntakePace('review');
    releaseInstantWindow();
    setInstantEdits((edits) =>
      edits.map((edit) => Object.freeze({ ...edit, pastHandBoundary: true })),
    );
  }, [flushInstantVerdicts, releaseInstantWindow]);

  /**
   * CR4-mount — a top command that landed while THIS run's own dispatch held
   * the flight, still waiting to be judged foreign or ours.
   *
   * § 3.11 reads an unmarked top command as a hand edit, and that is true only
   * once the run has had its chance to mark it. It has not: a command reaches
   * the undo stack — and this subscription — during the executor's commit,
   * while `markInstantCommand` runs later, at the proven boundary where the
   * mutation checkpoint and the commit witness agree. Judging at push time
   * therefore read the window's OWN first edit as a hand edit and revoked the
   * grant before its mark could land, which is why an admitted window applied
   * one edit and then showed no run-history group at all. Measured, not
   * reasoned: the observer reported `foreign: true` for `Set Layer Properties`
   * with the grant still live, and `markInstantCommand` then found a null
   * grant and a revoking window.
   *
   * So an in-flight arrival is LATCHED rather than judged, and the verdict is
   * taken later — on the next History change, and on every flight boundary —
   * when "unmarked" finally means what § 3.11 says it means. Nothing is
   * forgiven: a command still unmarked when the flight ends still revokes.
   */
  const instantForeignCandidateRef = useRef<Command | null>(null);

  /** Whether this workspace's own dispatch currently owns a commit. */
  const instantDispatchInFlight = useCallback(
    (): boolean => controllerRef.current !== null || executionOwnerRef.current !== null,
    [],
  );

  /**
   * Judges a latched arrival once the flight that excused it is over. Ours
   * (marked) clears; still unmarked and still on top revokes exactly as the
   * observer would have.
   */
  const settleLatchedForeignCommit = useCallback(() => {
    const candidate = instantForeignCandidateRef.current;
    if (candidate === null || instantDispatchInFlight()) return;
    instantForeignCandidateRef.current = null;
    if (readAgentRunHistoryCommandProvenanceV1(candidate) !== null) return;
    if (instantGrantRef.current === null) return;
    const undo = useEditorStore.getState().history.undoStack;
    if (undo[undo.length - 1] !== candidate) return;
    revokeInstantOnForeignCommit();
  }, [instantDispatchInFlight, revokeInstantOnForeignCommit]);

  /**
   * The flight boundary. `stage` and `executionOwner` are the two rendered
   * values that move when this run acquires or releases its commit, so a
   * latched arrival is judged there even if History never changes again.
   */
  useEffect(() => {
    settleLatchedForeignCommit();
  }, [executionOwner, settleLatchedForeignCommit, stage]);

  /*
   * CR4 § 3.11 — the ledger observer.
   *
   * It watches native History and does exactly three things, all of them
   * consequences of an event the OPERATOR caused:
   *
   * - a foreign commit (a hand edit, or another automation) settles every
   *   still-applied mark as `kept` and revokes Instant — the operator moved
   *   on, and the edits they left standing are the ones they kept;
   * - a native Undo of an exact marked command makes that mark *pending*, and
   *   a native Redo of the same object cancels it. Nothing durable is written
   *   while Redo can still make the record false;
   * - a divergent commit that retires the redo branch makes `undone` durable.
   *
   * No timer reaches this code, and abandonment writes nothing.
   */
  useEffect(() => {
    let previousUndo = useEditorStore.getState().history.undoStack;
    let previousRedo = useEditorStore.getState().history.redoStack;
    return useEditorStore.subscribe((state) => {
      const undo = state.history.undoStack;
      const redo = state.history.redoStack;
      if (undo === previousUndo && redo === previousRedo) return;
      // Any earlier in-flight arrival is judged first, on the state that now
      // exists, before this change is interpreted at all.
      settleLatchedForeignCommit();
      const ledger = instantVerdictLedgerRef.current;
      const shrank = undo.length < previousUndo.length;
      const grew = undo.length > previousUndo.length;

      if (shrank) {
        // Every command that left the undo stack. An Undo of a marked command
        // is provisional; an Undo of anything else is not ours to interpret.
        for (const command of previousUndo.slice(undo.length)) {
          ledger.observeUndo(command);
        }
      }
      if (grew) {
        const added = undo.slice(previousUndo.length);
        const restored = added.filter(
          (command) => ledger.stateOf(command)?.state === 'pending-undone',
        );
        for (const command of restored) ledger.observeRedo(command);
        // A commit is DIVERGENT when it is not one of the redone commands and
        // the redo branch it replaced is gone. That retirement is what makes a
        // pending `undone` finally true.
        const divergent = added.length > restored.length;
        if (divergent && redo.length === 0) {
          flushInstantVerdicts(ledger.settleUndoneOnDivergentCommit());
        }
        // A foreign top command ends Instant: the operator has taken the
        // document somewhere the window's proof no longer describes.
        const top = undo[undo.length - 1];
        const foreign =
          top !== undefined && readAgentRunHistoryCommandProvenanceV1(top) === null;
        if (foreign && instantGrantRef.current !== null) {
          // Not yet, if this run is mid-commit: its own mark lands after this
          // subscription returns. Latched and judged at the flight boundary.
          if (instantDispatchInFlight()) instantForeignCandidateRef.current = top;
          else revokeInstantOnForeignCommit();
        }
      }
      previousUndo = undo;
      previousRedo = redo;
    });
  }, [
    flushInstantVerdicts,
    instantDispatchInFlight,
    revokeInstantOnForeignCommit,
    settleLatchedForeignCommit,
  ]);

  /**
   * Stop, unmount, pagehide and abandonment write NOTHING. The ledger is
   * discarded rather than settled, because a session nobody finished is not a
   * preference anybody expressed.
   */
  useEffect(() => {
    const ledger = instantVerdictLedgerRef.current;
    return () => { ledger.discard(); };
  }, []);

  /**
   * CR4-window § 11.23 — whether an admitted window can still relieve anything.
   *
   * Half A suppressed the Prepare control and the consent checkbox for the life
   * of the grant, which was indistinguishable from "while the window has slots"
   * only because the landed window could never spend more than one. It can now
   * spend four, and a window at zero relieves nothing: § 3.5 says the fifth
   * proposal "remains unexecuted and the UI falls back to Ask", and an operator
   * whose ordinary controls were still hidden could not do that — measured in
   * Chromium as a disabled `Review & Continue` over a run that could go no
   * further. The exit stays visible either way (ADR 0070 decision 6); this is
   * only about the two surfaces the window's own consent was standing in for.
   */
  const instantChildRelieving =
    instantGrant !== null && !agentInstantWindowExhaustedV1(instantGrant);

  const pause = () => {
    if (pendingPlanReviewRef.current || pendingProposalReviewRef.current) return;
    pauseRequestedRef.current = true;
    addTimeline('pause-requested', 'ok', turns);
  };
  const stopOrClear = (cleanupIntent: 'retire-history' | 'autopilot-stop' = 'retire-history') => {
    approvedPlanReviewRef.current = null;
    retireCircleItReview();
    retireProposalOptionFocusIntent();
    retirePendingInstantAudition();
    const pendingPreRunRegionPause = pendingPreRunRegionPauseRef.current;
    if (pendingPreRunRegionPause) pendingPreRunRegionPause.retired = true;
    revokeAgentBrowserProviderGrantV1(runBrowserGrantRef.current);
    // CR6b: Stop and Clear both retire the change marks. They describe a frame
    // the operator is no longer being told anything about.
    clearHotspotMarks();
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
    if (cleanupIntent !== 'autopilot-stop') retireHistoryRetention();
    resolvePendingProposalReview('stop');
    setLocalPlannerIntent(null);
    setLocalPlannerNotice(null);
    setFanPresentation(null);
    runIdRef.current = null;
    runGoalRef.current = null;
    runDocumentRef.current = null;
    runBindingsRef.current = null;
    interactiveCheckpointRef.current = null;
    persistedCheckpointJournalRef.current = [];
    checkpointEpochRef.current += 1;
    journalRef.current = [];
    cumulativeRawJournalRef.current = [];
    setRunUnservedClauses(null);
    planPresetResolutionsRef.current = [];
    approvedPlanReviewRef.current = null;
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
    acceptedMutationLedgerRef.current = EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
    setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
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
  const prepareFromButtonForOrigin = (
    preRunRegionPauseOrigin: NonNullable<
      typeof pendingPreRunRegionPauseRef.current
    > | null,
  ) => {
    // IMP35 (ux lens #7): the first preparation of the session retires the
    // teaching line under the primary action.
    if (!agentRunFirstPreviewPreparedV1()) {
      markAgentRunFirstPreviewPreparedV1();
      setPrepareTeachingVisible(false);
    }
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
      setRunUnservedClauses(null);
      planPresetResolutionsRef.current = [];
      approvedPlanReviewRef.current = null;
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
      acceptedMutationLedgerRef.current =
        EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
      setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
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
    // The requested review takes focus only after its exact preview mounts.
    void prepareExactPreview({
      preRunRegionPauseOrigin,
      requestReviewFocus: true,
      resetVisualBudget: startNewRun,
      purpose: recoveryPreview
        ? stoppedRecovery
          ? 'local-recovery'
          : 'post-commit-review'
        : 'provider-review',
    })
      .then((prepared) => {
        if (!prepared) {
          if (mountedRef.current) {
            const canRestoreFocus = () => {
              const active = document.activeElement;
              return active === null || active === document.body || !active.isConnected;
            };
            if (stageRef.current === 'finished') {
              focus.afterFrame(() => {
                if (stageRef.current !== 'finished' || !canRestoreFocus()) return null;
                return {
                  preventScroll: true,
                  target: ['continuationAction', 'prepareButton'],
                };
              });
            } else if (canRestoreFocus()) {
              focus.now('prepareButton');
            }
          }
          return;
        }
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
      });
  };
  const prepareFromButton = () => {
    prepareFromButtonForOrigin(pendingPreRunRegionPauseRef.current);
  };

  /**
   * OAS M2 (ADR 0088) — open the region pause on the document this run is
   * working on. It adds the current document to a local project, exactly as
   * the retired "Continue in Local Region Review" handoff did, but it stops
   * one step short of leaving: instead of `openProjectAutomation`, the
   * satellite mounts here, inside this run.
   *
   * OAS M4c (ruling 5b) — every host reaches the pause through this one door:
   * M4's pre-run Mark (`'pre-run'`), the task run's spatial sites (M2) and the
   * reviewed run's spatial sites (`'run'`). A provider `select_rect` review
   * proposal retained for this run rides along as the pause's display-only
   * suggested region — the same bound advice the retired affordance carried —
   * and is consumed here so the next pause starts without stale coordinates.
   *
   * Everything this touches is Library state and display-only advice. It
   * never reads or writes a turn, request, observation or mutation counter,
   * never revokes or re-mints the task grant, and never settles the run.
   */
  const openRegionPauseForCurrentDocument = async (
    host: RegionPauseHostV1,
    isCurrent: () => boolean = () => true,
  ): Promise<boolean> => {
    if (!isCurrent() || !currentDocument || !actions || handoffBusy) return false;
    let pendingPreRunRegionPause: {
      document: EditorDocument;
      retired: boolean;
    } | null = null;
    if (host === 'pre-run') {
      if (
        pendingPreRunRegionPauseRef.current ||
        !mountedRef.current ||
        useEditorStore.getState().document !== currentDocument
      )
        return false;
      pendingPreRunRegionPause = { document: currentDocument, retired: false };
      pendingPreRunRegionPauseRef.current = pendingPreRunRegionPause;
    }
    const regionPauseCurrent = () =>
      isCurrent() &&
      (pendingPreRunRegionPause === null ||
        (pendingPreRunRegionPauseRef.current === pendingPreRunRegionPause &&
          !pendingPreRunRegionPause.retired &&
          mountedRef.current &&
          useEditorStore.getState().document === pendingPreRunRegionPause.document));
    setHandoffBusy(true);
    try {
      if (!regionPauseCurrent()) return false;
      const reviewedGoal = goal.trim();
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
      selectRectReviewProposalRef.current = null;
      selectRectReviewLiveRef.current = null;
      const suggestedRegion = advisory
        ? dispatchAgentSelectRectProposalV2(advisory.proposal, {
            width: currentDocument.width,
            height: currentDocument.height,
          })
        : null;
      const target = await openRegionPauseTargetV1({
        addDocumentToProject: (projectId) =>
          addCurrentDocument({
            actions,
            addDocumentToProject:
              useLibraryStore.getState().addDocumentToProject,
            document: currentDocument,
            projectId,
          }),
        listProjectIds: () =>
          useLibraryStore.getState().projects.map((candidate) => candidate.id),
        resolveProject: async () => {
          const library = useLibraryStore.getState();
          return handoffProjectId
            ? (library.projects.find(
                (candidate) => candidate.id === handoffProjectId,
              ) ?? null)
            : await library.createProject(
                (currentDocument.name.trim() || 'Untitled') + ' Local Review',
              );
        },
      });
      if (!regionPauseCurrent()) return false;
      if (target.code !== 'opened') {
        addTimeline('local-review-project-add-failed', 'failed');
        return false;
      }
      regionPauseHostRef.current = host;
      setRegionPauseProject({
        documentRefIds: target.documentRefIds,
        projectId: target.projectId,
      });
      regionPause.openPause({
        reviewedGoal: reviewedGoal || null,
        // The retired handoff seeded the optional suggestion query with the
        // reviewed goal; the pause's advice carries the same seed.
        suggestionQuery: reviewedGoal || null,
        suggestedRegion: suggestedRegion
          ? { rect: suggestedRegion.rect, selectionMutation: false }
          : null,
      });
      addTimeline('local-region-review-opened', 'ok');
      return true;
    } finally {
      setHandoffBusy(false);
      if (
        pendingPreRunRegionPause !== null &&
        pendingPreRunRegionPauseRef.current === pendingPreRunRegionPause
      )
        pendingPreRunRegionPauseRef.current = null;
    }
  };
  openRegionPauseRef.current = openRegionPauseForCurrentDocument;

  /**
   * OAS M3 (ADR 0088) — open the steps pause on the run this task published.
   *
   * It answers `'steps-pause'` only when every precondition the V3 runner
   * needs has resolved: the task still holds its output document, execution
   * is available to this workspace, and the run coordinator is idle so the
   * shell's first `acquireExecutionLease` can succeed. Otherwise it answers
   * `'steps-unavailable'` and the caller settles the task `unsupported`
   * rather than stranding it at `paused` in front of a surface that will not
   * mount. It never reads or writes a turn, request, observation or mutation
   * counter, never revokes or re-mints the task grant, and never settles.
   */
  const openStepsPauseForCurrentRun = (
    runGoal: string,
  ): AgentRunStepsIntakeOutcomeV1 => {
    const target = openStepsPauseTargetV1({
      coordinatorPhase: () => procedureRunPresentation.phase,
      executionAvailable: () =>
        executionAvailable && executionOwnerRef.current === null,
      outputDocument: () => autopilotTaskRef.current?.output ?? null,
    });
    if (target.code !== 'opened') {
      addTimeline('procedure-steps-review-unavailable', 'failed');
      return 'steps-unavailable';
    }
    setStage('paused');
    addTimeline('procedure-steps-review-opened', 'ok');
    stepsPause.openPause({ reviewedGoal: runGoal.trim() || null });
    return AGENT_RUN_STEPS_PAUSE_OUTCOME_V1;
  };
  openStepsPauseRef.current = openStepsPauseForCurrentRun;

  /**
   * ADR 0028 — the settled-run → Jobs bridge handoff. The card has already
   * saved the minted recipe draft into the device-local custom recipe
   * library; this adds the reviewed current document to the chosen (or a
   * fresh) project and opens the existing Automate Project workspace, where
   * every project-batch consent — project review, target selection, test
   * photo, explicit queue gesture — still happens. Nothing is queued here,
   * and no local-region handoff is staged.
   */
  const isRecipeHandoffCurrent = (binding: AgentRunRecipeHandoffBinding): boolean => {
    const workspace = useAgentWorkspaceStore.getState();
    const editor = useEditorStore.getState();
    return mountedRef.current && !stopRequestedRef.current &&
      runIdRef.current === binding.runId &&
      acceptedMutationLedgerRef.current === binding.ledger.deref() &&
      mutationsRef.current === binding.mutationsUsed &&
      workspace.open && workspace.surface === 'legacy' && !workspace.editorPanelsVisible &&
      !editor.hubOpen && !editor.zenMode &&
      editor.documentReplacementEpoch === binding.replacementEpoch &&
      runDocumentRef.current === editor.document &&
      editor.document !== null && editor.document.id === binding.documentId &&
      editor.document.revision === binding.documentRevision;
  };

  const openAutomateProjectForMintedRecipe: AgentRunRecipeProjectHandler = async (request) => {
    let projectId: string | null = null;
    let photo: AgentRunRecipeProjectOutcome['photo'] = 'not-issued';
    const current = () => request.isCurrent() && isRecipeHandoffCurrent(request.binding);
    if (!current()) return { projectId, photo, navigation: 'retired' };
    if (!currentDocument || !actions || handoffBusy)
      return { projectId, photo, navigation: 'unavailable' };
    setHandoffBusy(true);
    try {
      if (!current()) return { projectId, photo, navigation: 'retired' };
      const library = useLibraryStore.getState();
      const project = request.projectId
        ? (library.projects.find((candidate) => candidate.id === request.projectId) ??
          null)
        : await library.createProject(
            (currentDocument.name.trim() || 'Untitled') + ' Batch',
          );
      if (!project) return { projectId, photo, navigation: current() ? 'unavailable' : 'retired' };
      projectId = project.id;
      if (!current()) return { projectId, photo, navigation: 'retired' };
      photo = 'unconfirmed';
      await addCurrentDocument({
        actions,
        addDocumentToProject: useLibraryStore.getState().addDocumentToProject,
        document: currentDocument,
        projectId: project.id,
      });
      // Library's void append return cannot certify that its durable row was written.
      photo = 'returned-unconfirmed';
      if (!current()) return { projectId, photo, navigation: 'retired' };
      if (!useLibraryStore.getState().projects.some((candidate) => candidate.id === projectId))
        return { projectId, photo, navigation: 'unavailable' };
      useLibraryStore.getState().openProjectAutomation(project.id);
      return { projectId, photo, navigation: !current() ? 'retired' :
        useLibraryStore.getState().projectAutomationProjectId === projectId ? 'opened' : 'unconfirmed' };
    } catch {
      return { projectId, photo, navigation: !current() ? 'retired' : 'unconfirmed' };
    } finally {
      setHandoffBusy(false);
    }
  };

  /** Navigation recovery never replays recipe persistence or native photo capture. */
  const navigateAutomateProjectForMintedRecipe: AgentRunRecipeProjectHandler = async (request) => {
    const projectId = request.projectId;
    const photo = 'not-issued' as const;
    const current = () => request.isCurrent() && isRecipeHandoffCurrent(request.binding);
    if (!current()) return { projectId, photo, navigation: 'retired' };
    if (!projectId || handoffBusy || !useLibraryStore.getState().projects.some((project) => project.id === projectId))
      return { projectId, photo, navigation: 'unavailable' };
    try {
      useLibraryStore.getState().openProjectAutomation(projectId);
      return { projectId, photo, navigation: !current() ? 'retired' :
        useLibraryStore.getState().projectAutomationProjectId === projectId ? 'opened' : 'unconfirmed' };
    } catch {
      return { projectId, photo, navigation: !current() ? 'retired' : 'unconfirmed' };
    }
  };

  /**
   * The scalar run-source and stage derivations (IMP61D E4). Ref-held
   * run-locked facts are sampled here, in the same render pass that always
   * read them, and handed to the pure module as one explicit snapshot.
   */
  const {
    activeCapabilityLayer,
    activeProviderVariant,
    activeRunSource,
    browserProviderNeedsArming,
    companionReady,
    draftRunSource,
    goalLocked,
    providerRecipientLabel,
    providerShortLabel,
    receiptStage,
    runSourceReady,
    terminalStage,
  } = deriveAgentRunWorkspaceStateV1({
    browserProviderArmed,
    browserTransportBound: runBrowserTransportRef.current !== null,
    companionState,
    controllerLive: controllerRef.current !== null,
    currentDocument,
    effectiveRunSource,
    localAiCompanionEnabled,
    lockedProviderTransportKind: runProviderTransportKindRef.current,
    lockedRunSource: runSourceRef.current,
    providerTransportKind,
    runId: runIdRef.current,
    stage,
    storedBrowserProviders,
  });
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
  /** The receipt/telemetry projections over the run journal (IMP61D E2). */
  const {
    budgetMeterVisible,
    fullRawJournal,
    hasRunReceipt,
    runReceipt,
    telemetryLive,
  } = useAgentRunReceipt({
    activeRunBudgetRef,
    cumulativeRawJournalRef,
    journalRef,
    mutations,
    readResultsRef,
    receiptStage,
    runIdRef,
    runSourceLive,
    runUnservedClauses,
    stage,
    statusCode,
    telemetryRef,
    terminalStage,
    turns,
    visuals,
  });
  const {
    copyRunReceipt,
    downloadRunReceipt,
    receiptCopyBusy,
    receiptFeedback,
  } = useAgentRunReceiptActions(runReceipt, runIdRef);
  /** Fresh elapsed read for the meter's self-ticking child. */
  const readTelemetryElapsedMs = useCallback(
    () => telemetryRef.current?.liveView().elapsedMs ?? 0,
    [],
  );
  const hasGoal = goal.trim().length > 0;
  const planPreviewConsentLive =
    previewConsentScope === 'plan' && planPreviewConsentIsLive();
  /** ADR 0061 — the segment grant's twin of `planPreviewConsentLive`. */
  const segmentPreviewConsentLive =
    previewConsentScope === 'segment' && segmentPreviewConsentIsLive();
  const segmentPreviewConsentRemaining = agentSegmentPreviewConsentRemainingV1(
    segmentPreviewConsentRef.current,
    segmentObservationsSpentRef.current,
  );
  /**
   * ADR 0061 risk #7 — the offer's `{n}` must be recomputed at render time,
   * never cached: if another observation lands before the tick, a stale
   * higher number would misstate what the operator is about to consent to.
   * `null` means "nothing left to offer", and the offer renders nothing.
   */
  const segmentPreviewConsentOfferAllowance = (() => {
    const remaining =
      activeRunBudgetRef.current.maxVisualObservations - visuals;
    if (remaining < 1) return null;
    return Math.min(remaining, AGENT_SEGMENT_PREVIEW_CONSENT_MAX_OBSERVATIONS_V1);
  })();
  const grantSegmentPreviewConsent = useCallback(
    (checkboxChecked: boolean) => {
      if (!checkboxChecked) {
        revokeSegmentPreviewConsent();
        return;
      }
      const runId = runIdRef.current;
      const documentId = useEditorStore.getState().document?.id ?? '';
      const binding = currentPreviewSourceBinding();
      const remaining =
        activeRunBudgetRef.current.maxVisualObservations - visuals;
      if (!runId) return;
      const grant = grantAgentSegmentPreviewConsentV1(true, {
        primaryConsentGiven: consented,
        documentId,
        runId,
        authorityProfile: 'interactive-s',
        runSource: binding.runSource,
        providerTransportKind: binding.providerTransportKind,
        nowMs: Date.now(),
        remainingObservationBudget: remaining,
      });
      if (!grant) return;
      segmentPreviewConsentRef.current = grant;
      segmentObservationsSpentRef.current = 0;
      // The granting generation is manually consented already (the primary
      // checkbox is required first) and does not spend the new allowance.
      segmentConsentGenerationRef.current = null;
      setPreviewConsentScope('segment');
    },
    [consented, currentPreviewSourceBinding, revokeSegmentPreviewConsent, visuals],
  );
  /**
   * ADR 0062 (AX25 handoff H3) — the opt-in's two gate props, recomputed
   * pre-approval from the pending proposal so a destructive or external
   * command never sees the control even by mistake.
   *
   * `deferredToMilestone` here reads the trust dial alone. The run loop narrows
   * it further (ADR 0013 plan relief, ADR 0014 policy, the proposal's own
   * operation class), so this read can only ever be too cautious, never too
   * permissive.
   *
   * Being too cautious is safe. A box checked under the coarse read still
   * cannot mint a grant — `proposalConsumesMutationV1` / `responseExpectation`
   * gate the mint — and a grant that somehow reached a milestone-deferred
   * outcome reads `posture-mismatch` and falls through to the unaffected offer.
   */
  const preauthorizeRepairDeferredToMilestone =
    trustDialModeRef.current === 'review-at-milestones';
  const preauthorizeRepairRetryEligible = Boolean(
    pendingProposalReview &&
      proposalConsumesMutationV1(pendingProposalReview.proposal) &&
      isAllowlistableOperationClassV1(
        pendingProposalReview.proposal.kind === 'tool-call'
          ? AGENT_STEP_TOOL_CLASS_V1[pendingProposalReview.proposal.tool]
          : null,
      ),
  );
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
    !previewPreparationActive &&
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
  /**
   * CR4-mount — the admitted Instant window's FIRST dispatch.
   *
   * `runInstantly` cannot fire it itself. `run()` reads the reviewed preview
   * out of React state, and the closure `runInstantly` holds was built on the
   * render BEFORE `prepareExactPreview` published one, so calling it there met
   * `run`'s own `!reviewedPreview` guard and returned having dispatched
   * nothing: the window saved its Library restore point, prepared its exact
   * preview, wrote its consent — and then applied no edit at all, forever.
   *
   * So `runInstantly` arms the exact generation it prepared and this effect
   * spends it one render later, when that preview has committed. It is the
   * same shape as the plan-consent auto-continue directly above, and it
   * relaxes nothing: `canRun` is strictly stronger than `run`'s own entry
   * guards, the arm dies with the grant, with the exit's revocation flag, and
   * with any newer preview generation, and it is cleared before dispatch so
   * one gesture can only ever buy one dispatch.
   */
  useEffect(() => {
    if (instantDispatchGeneration === null) return;
    if (
      instantGrantRef.current === null ||
      instantRevokingRef.current ||
      previewGenerationRef.current !== instantDispatchGeneration
    ) {
      setInstantDispatchGeneration(null);
      return;
    }
    if (!consented || !canRun) return;
    setInstantDispatchGeneration(null);
    void run();
  }, [canRun, consented, instantDispatchGeneration, run]);
  const availableContinuationSeed = useMemo(() => {
    const outcomeCode = agentRunContinuationOutcomeFromStatusV1(statusCode);
    if (stage !== 'finished' || !outcomeCode) return null;
    return buildAgentRunContinuationSeedV1({
      goal,
      journal: fullRawJournal,
      outcomeCode,
    });
  }, [fullRawJournal, goal, stage, statusCode]);
  const continuationActionAvailable = availableContinuationSeed !== null;
  /**
   * AX19 — the posture a continuation may carry, offered only beside a seed:
   * a handoff without a seed is never offered, and a seed whose handoff fails
   * to build simply carries no posture. Reads the run-locked refs (source
   * identity as the run actually ran), never the live selector.
   */
  const availableSegmentHandoff = useMemo(() => {
    if (!availableContinuationSeed) return null;
    return buildAgentSegmentHandoffV1({
      runSource: runSourceLive,
      previewBindingKey: runPreviewBindingKeyRef.current,
      planModeArmed,
      unservedClauses: runUnservedClauses,
      assignment: handoffAssignmentRef.current,
    });
  }, [
    availableContinuationSeed,
    planModeArmed,
    runSourceLive,
    runUnservedClauses,
  ]);
  const writeGoal = (
    nextGoal: string,
    recoveryCurrent?: () => boolean,
  ): boolean => {
    if (recoveryCurrent && !recoveryCurrent()) return false;
    retireCircleItReview();
    const acceptedGoal = acceptedGoalRef.current;
    if (recoveryCurrent) {
      acceptedGoalRef.current = Object.freeze({
        generation: acceptedGoal.generation,
        text: nextGoal,
      });
    } else if (nextGoal !== acceptedGoal.text) {
      acceptedGoalRef.current = Object.freeze({
        generation: Object.freeze({}),
        text: nextGoal,
      });
      recoveryGoalOwnerRef.current = null;
      const pending = pendingRecoveryGoalRef.current;
      if (pending) {
        pendingRecoveryGoalRef.current = null;
        setPendingRecoveryGoal((current) => current === pending ? null : current);
      }
    }
    if (nextGoal !== goalRef.current) instantAdmissionEpochRef.current += 1;
    const sourceId = currentDocument?.id ?? null;
    if (!goalLocked && sourceId !== draftSourceIdRef.current) {
      // A completed task may have switched to its new editable output while
      // its old run was still on screen. The first new edit claims that output
      // before the goal edit returns the stage to idle.
      if (unfinishedGoalRef.current) retainUnsubmittedGoal(draftSourceIdRef.current, goalRef.current);
      draftSourceIdRef.current = sourceId;
    }
    unfinishedGoalRef.current = nextGoal.trim().length > 0;
    clearUnsubmittedGoal(draftSourceIdRef.current);
    setAgentWorkspaceComposerOccupied(nextGoal.trim().length > 0);
    // CR1 — a goal edit revokes the canvas frame with the rest of the derived
    // run state; it is not a decision, so the pending proposal is untouched.
    clearCanvasReplyFrame();
    setCanvasReply(null);
    revokePreviewConsentGrants();
    invalidatePreviewAuthority();
    readResultsRef.current = Object.freeze([]);
    clearModelFeedbackState();
    checkpointDiffResultsRef.current = Object.freeze([]);
    pendingCheckpointDiffRef.current = false;
    mutationCheckpointRef.current = null;
    if (!goalLocked) {
      if (
        nextGoal !== goalRef.current &&
        localPlannerRefusalExplanation(statusCode) !== null
      ) {
        setLocalPlannerIntent(null);
        setLocalPlannerNotice(null);
        setFanPresentation(null);
      }
      runIdRef.current = null;
      runGoalRef.current = null;
      runDocumentRef.current = null;
      runBindingsRef.current = null;
      interactiveCheckpointRef.current = null;
      persistedCheckpointJournalRef.current = [];
      checkpointEpochRef.current += 1;
      journalRef.current = [];
      cumulativeRawJournalRef.current = [];
      setRunUnservedClauses(null);
      planPresetResolutionsRef.current = [];
      approvedPlanReviewRef.current = null;
      rejectedProposalRef.current = null;
      resultEligibilityRef.current = null;
      rendererRecoveryRequiredRef.current = false;
      setRendererRecoveryRequired(false);
      mutationsRef.current = 0;
      acceptedMutationLedgerRef.current =
        EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
      setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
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
    return true;
  };
  const updateGoal = (nextGoal: string) => {
    void writeGoal(nextGoal);
  };

  const localRequestLifetime = useMemo(() => ({}),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Each context transition mints a new composer owner even when the same values later return.
    [recipientActive, presentation, currentDocument, draftRunSource, runSourceChoice,
    effectivePreviewBindingKey, goalLocked, candidateGenerating, instantAdmitting,
    procedureRecoveryBlocksAcquisition, procedureRecoveryBusy]);
  useLayoutEffect(() => {
    const bridge = localRequestBridgeRef.current;
    bridge.lifetime = localRequestLifetime;
    return () => {
      bridge.lifetime = null;
      bridge.write = null;
    };
  }, [localRequestLifetime]);
  useLayoutEffect(() => {
    localRequestBridgeRef.current.write = writeGoal;
  });
  useLayoutEffect(() => {
    // Store transitions can leave and return before React commits. Keep only
    // an epoch, so observing source identity never retains a document graph.
    const bridge = localRequestBridgeRef.current;
    const stopEditor = useEditorStore.subscribe((state, previous) => {
      if (state.document !== previous.document ||
        state.document?.revision !== previous.document?.revision ||
        state.documentReplacementEpoch !== previous.documentReplacementEpoch ||
        state.automationIsolationQuarantine !== previous.automationIsolationQuarantine ||
        automationTransientBranchActive(state) !== automationTransientBranchActive(previous)) {
        bridge.sourceGeneration += 1;
      }
    });
    const stopWorkspace = useAgentWorkspaceStore.subscribe((state, previous) => {
      if (state.open !== previous.open || state.surface !== previous.surface ||
        state.editorPanelsVisible !== previous.editorPanelsVisible ||
        state.focusRequest !== previous.focusRequest ||
        state.autopilotPreparationCount !== previous.autopilotPreparationCount) {
        bridge.sourceGeneration += 1;
      }
    });
    return () => {
      bridge.sourceGeneration += 1;
      stopEditor();
      stopWorkspace();
    };
  }, []);
  const localRequestRenderedGoal = acceptedGoalRef.current;
  const localRequestSourceGeneration = localRequestBridgeRef.current.sourceGeneration;
  const localRequestTargetEpoch = useEditorStore.getState().documentReplacementEpoch;
  const localRequestKeyGeneration = browserProviderKeyListingGenerationRef.current;

  const localRequestUnavailable = () =>
    !mountedRef.current || !recipientActive || goalLocked || candidateGenerating ||
    instantAdmitting || procedureRecoveryBlocksAcquisition || procedureRecoveryBusy ||
    (stageRef.current !== 'idle' && stageRef.current !== 'finished' && stageRef.current !== 'stopped') ||
    controllerRef.current !== null || executionOwnerRef.current !== null ||
    previewPreparationRef.current || commonRunAdmissionRef.current?.pending === true ||
    autopilotAdmissionControllerRef.current !== null || autopilotTaskRef.current !== null ||
    instantPreparationOwnerRef.current !== null || instantGrantRef.current !== null ||
    circleItApplyingRef.current !== null || pendingPreRunRegionPauseRef.current !== null;

  const captureLocalRequestOwner: CaptureLocalRequestComposerOwner = (expectedGoal, expectedSource) => {
    const acceptedGoal = acceptedGoalRef.current;
    const editor = useEditorStore.getState();
    const workspace = useAgentWorkspaceStore.getState();
    if (localRequestBridgeRef.current.lifetime !== localRequestLifetime ||
      localRequestBridgeRef.current.sourceGeneration !== localRequestSourceGeneration ||
      browserProviderKeyListingGenerationRef.current !== localRequestKeyGeneration ||
      acceptedGoal !== localRequestRenderedGoal || editor.documentReplacementEpoch !== localRequestTargetEpoch ||
      providerTransportKindRef.current !== providerTransportKind ||
      expectedGoal !== goal ||
      expectedGoal !== acceptedGoal.text || expectedSource !== draftRunSource ||
      expectedSource !== effectiveRunSourceRef.current || editor.document !== currentDocument ||
      (presentation === 'workspace' && (!workspace.open || workspace.surface !== 'legacy' || workspace.editorPanelsVisible))) {
      return { kind: 'refused', reason: 'stale' };
    }
    if (companionState === 'checking' || browserProviderKeyListing.listingStatus === 'checking' ||
      localRequestUnavailable()) return { kind: 'refused', reason: 'busy' };

    // Weak native identity plus the replacement epoch rejects same-id reentry
    // without retaining a document graph. acceptedGoal is the synchronous writer's record.
    const target = currentDocument ? new WeakRef(currentDocument) : null;
    const revision = currentDocument?.revision ?? null;
    const replacementEpoch = editor.documentReplacementEpoch;
    const focusRequest = workspace.focusRequest;
    const previewGeneration = previewGenerationRef.current;
    const checkpointEpoch = checkpointEpochRef.current;
    const instantEpoch = instantAdmissionEpochRef.current;
    const autopilotEpoch = autopilotExecutionEpochRef.current;
    const procedureGeneration = procedureExecutionGenerationRef.current;
    const candidateGeneration = candidateGenerationRef.current;
    const stopRequested = stopRequestedRef.current;
    const providerKind = providerTransportKindRef.current;
    let retired = false;
    const isCurrent = () => {
      const live = useEditorStore.getState();
      const shell = useAgentWorkspaceStore.getState();
      const document = target === null ? null : target.deref();
      if (retired || localRequestBridgeRef.current.lifetime !== localRequestLifetime ||
        localRequestBridgeRef.current.sourceGeneration !== localRequestSourceGeneration || localRequestUnavailable() ||
        browserProviderKeyListingGenerationRef.current !== localRequestKeyGeneration ||
        acceptedGoalRef.current !== acceptedGoal || goalRef.current !== expectedGoal ||
        effectiveRunSourceRef.current !== expectedSource || providerTransportKindRef.current !== providerKind ||
        document === undefined || live.document !== document || (document?.revision ?? null) !== revision ||
        live.documentReplacementEpoch !== replacementEpoch ||
        live.automationIsolationQuarantine !== null || automationTransientBranchActive(live) ||
        shell.autopilotPreparationCount > 0 || shell.focusRequest !== focusRequest ||
        (presentation === 'workspace' && (!shell.open || shell.surface !== 'legacy' || shell.editorPanelsVisible)) ||
        previewGenerationRef.current !== previewGeneration || checkpointEpochRef.current !== checkpointEpoch ||
        instantAdmissionEpochRef.current !== instantEpoch || autopilotExecutionEpochRef.current !== autopilotEpoch ||
        procedureExecutionGenerationRef.current !== procedureGeneration || candidateGenerationRef.current !== candidateGeneration ||
        stopRequestedRef.current !== stopRequested) retired = true;
      return !retired;
    };
    if (!isCurrent()) return { kind: 'refused', reason: 'stale' };
    return {
      kind: 'accepted',
      owner: {
        isCurrent,
        replace: (next) => {
          const write = localRequestBridgeRef.current.write;
          if (!write || !isCurrent()) return false;
          retired = true;
          // Ordinary goal editing owns teardown. Recovery's generation-preserving
          // writer argument is deliberately absent; this is a new human draft.
          return write(next);
        },
      },
    };
  };

  // An idle draft belongs to the document it was written beside. Switching
  // documents parks those words in this tab and reveals only the new source's
  // own draft; opening the first document binds an unbound draft to it.
  useEffect(() => {
    const sourceId = currentDocument?.id ?? null;
    const priorId = draftSourceIdRef.current;
    if (sourceId === priorId || stageRef.current !== 'idle' || goalLocked || autopilotRun.kind !== 'idle') return;
    if (priorId === null && sourceId !== null && unfinishedGoalRef.current &&
      readUnsubmittedGoal(sourceId) === null) {
      draftSourceIdRef.current = sourceId;
      clearUnsubmittedGoal(null);
      return;
    }
    if (unfinishedGoalRef.current) retainUnsubmittedGoal(priorId, goalRef.current);
    draftSourceIdRef.current = sourceId;
    updateGoal(readUnsubmittedGoal(sourceId) ?? '');
    // The goal edit path is intentionally render-local. Source identity and
    // lifecycle are the only triggers; adding it would re-run on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The render-local updateGoal changes identity on every render.
  }, [currentDocument?.id, goalLocked, stage, autopilotRun.kind]);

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
    if (!recipientActive || pendingGoalDraftSeq === 0 || goalLocked) return;
    const drafted = consumeAgentWorkspaceGoalDraft();
    if (drafted === null) return;
    updateGoal(drafted);
    focus.afterFrame({ preventScroll: true, target: 'goalInput' });
    // `updateGoal` is stable by content over refs/setters and `focus` is the
    // stable registry; sequence and lock changes are the only mailbox triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Adding render-local updateGoal would consume the same pending draft again after unrelated renders.
  }, [pendingGoalDraftSeq, goalLocked, recipientActive]);
  const startContinuation = () => {
    if (!availableContinuationSeed) return;
    const origin = document.activeElement;
    const handoff = availableSegmentHandoff;
    // This must remain the workspace's ordinary goal-edit path: it revokes
    // the prior preview and consent before clearing the prior run identity.
    setContinuationSeed(availableContinuationSeed);
    setSegmentHandoff(handoff);
    updateGoal(availableContinuationSeed.goal);
    if (handoff) {
      // AX19 — restore the delegation posture AFTER the teardown above, so
      // the goal-edit reset can never silently undo it. Only posture is
      // restored: the prior preview and its consent stay revoked, and the
      // next segment prepares a fresh exact preview and takes fresh consent.
      setRunSourceChoice(handoff.runSource);
      // OAS M6 — Plan Mode is a position of the pace. A handoff that armed
      // it lands on that position; one that did not leaves the pace where it
      // was, except that an armed plan position steps back to the reviewed
      // tempo it was a refinement of.
      planModeArmedRef.current = handoff.planModeArmed;
      setIntakePace((pace) =>
        handoff.planModeArmed ? 'plan' : pace === 'plan' ? 'review' : pace,
      );
    }
    focus.afterFrame(() => {
      const active = document.activeElement;
      if (
        active !== null &&
        active !== document.body &&
        active.isConnected &&
        active !== origin
      )
        return null;
      return { preventScroll: true, target: 'goalInput' };
    });
  };
  useLayoutEffect(() => {
    recoveryGoalFocusGatesRef.current = {
      editable: !goalLocked,
      recipientActive,
    };
  }, [goalLocked, recipientActive]);

  useEffect(() => {
    const pending = pendingRecoveryGoal;
    if (!pending) return;
    if (pendingRecoveryGoalRef.current !== pending) {
      setPendingRecoveryGoal((current) => current === pending ? null : current);
      return;
    }
    if (!pending.isCurrent()) {
      pendingRecoveryGoalRef.current = null;
      setPendingRecoveryGoal((current) => current === pending ? null : current);
      return;
    }
    if (!recipientActive || goalLocked || runIdRef.current !== null) return;
    pendingRecoveryGoalRef.current = null;
    setPendingRecoveryGoal((current) => current === pending ? null : current);
    if (!writeGoal(pending.text, pending.isCurrent)) return;
    if (!pending.isCurrent()) return;
    setCheckpointStatus(CHECKPOINT_STATUS_COPY['checkpoint-resumed-with-goal']);
    focus.afterFrame(() => {
      const gates = recoveryGoalFocusGatesRef.current;
      if (!pending.isCurrent() || !gates.recipientActive || !gates.editable)
        return null;
      return { preventScroll: true, target: 'goalInput' };
    });
    // Pending identity and recipient gates trigger this committed drain;
    // the current render supplies its ordinary writer.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Pending identity and recipient gates own delivery.
  }, [goalLocked, pendingRecoveryGoal, recipientActive]);

  const prepareReason = milestoneReviewBlocking
    ? 'Keep or undo each deferred edit in the milestone review before starting a new run.'
    : !rendererRecoveryRequired && !runSourceReady
      ? `Connect ${providerRecipientLabel} before preparing a preview, or switch the run source to the local planner.`
      : browserProviderNeedsArming && renderedPreview
        ? `Approve sending this run to ${providerRecipientLabel} with your stored key — tick the box under Provider keys.`
      : !executionAvailable
        ? AUTOPILOT_COPY.executionUnavailable
        : !hasGoal
          ? 'Describe the outcome you want to continue.'
          : !currentDocument || !actions
            ? AGENT_RUN_PREVIEW_NEEDS_DOCUMENT_COPY
            : null;
  const latestTimeline = timeline[timeline.length - 1] ?? null;
  const busy =
    stage === 'requesting' ||
    stage === 'executing' ||
    stage === 'preparing-preview';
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
  /*
   * OAS M4c (ruling 5c) — the Procedure tab is gone; a step list is opened
   * from the prompt. Every route that used to select the tab (the trust
   * dial's "set up a procedure", the settled run's "Review Saved Skill", the
   * capability browser's skill-library handoff) now opens the intake's Steps
   * host and hands it focus. `procedure-m` is declared by an admitted step
   * list at the one minting site (M3), never chosen here. Stable so the trust
   * dial's callback effects never churn on unrelated workspace re-renders.
   */
  const openStepsFromIntake = useCallback(() => {
    setStepsIntakeOpen(true);
    focus.afterFrame({ preventScroll: true, target: 'stepsHost', whileTyping: 'steal' });
  }, [focus]);
  const handleTrustPolicyChange = useCallback(
    (change: AgentTrustPolicyChangeV1) => {
      trustDialModeRef.current = change.availability.available
        ? change.requested
        : 'review-every-change';
      resolvePendingProposalReview('stop');
      invalidatePreviewAuthority();
      // ADR 0061: `agentTrustPolicy.ts`'s `invalidates.unconsumedGrants`
      // contract applies to the segment grant exactly as it does to preview
      // and consent — a trust-dial movement must void any standing grant.
      revokePreviewConsentGrants();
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
    [
      invalidatePreviewAuthority,
      resolvePendingProposalReview,
      revokePreviewConsentGrants,
    ],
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
    // ADR 0061: an authority-profile change is a hazard this lane closes
    // structurally — a segment (or plan) grant must never auto-consent
    // back in under a profile switch it never named.
    revokePreviewConsentGrants();
    addTimeline('profile-changed-recapture-required', 'ok');
    setAuthorityProfile(next);
    if (next === 'project-l') openProjectLJobs();
  };
  // ── 8. Result review, repair, variants, and deferred results ──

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
    if (eligibility?.used) return;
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
      setDecisionStatus(CHECKPOINT_STATUS_COPY['keep-result-ineligible']);
      setResultConversation(null);
      return;
    }
    eligibility.used = true;
    commitRepairOffer(null);
    // CR4 § 3.6 — explicit Keep is a SETTLEMENT event, and in Instant it
    // settles a window rather than ending the conversation. It records `kept`
    // exactly once for each unresolved applied mark and then, if this is an
    // Instant parent session, skips the two Keep-owned `finished` transitions
    // below so the next child window can be admitted. The other eleven
    // terminal transitions in this file keep their meanings untouched.
    //
    // A proposal that never produced a witnessed native command is not in the
    // ledger, so it is neither kept nor counted: Keep is not blanket approval.
    //
    // CR4-mount extracted the four statements this used to inline into
    // `settleInstantWindowKept`, byte-for-byte and in the same order, so the
    // host's Keep and this one are the same act rather than two.
    const instantParent = settleInstantWindowKept();
    if (!rememberKeptResult) {
      if (mountedRef.current)
        setDecisionStatus(CHECKPOINT_STATUS_COPY['result-kept-memory-off']);
      if (!mountedRef.current) return;
      setResultConversation(null);
      if (!instantParent) setStage('finished');
      addTimeline('result-kept', 'ok');
      return;
    }
    const resultIsCurrent = () =>
      mountedRef.current &&
      resultEligibilityRef.current === eligibility &&
      useEditorStore.getState().document === eligibility.document;
    beginSavingResultExample(eligibility);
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
      if (!resultIsCurrent()) return;
      setDecisionStatus(
        outcome.status === 'created'
          ? CHECKPOINT_STATUS_COPY['result-kept-example-saved']
          : CHECKPOINT_STATUS_COPY['result-kept-example-ineligible'],
      );
    } catch {
      if (resultIsCurrent())
        setDecisionStatus(
          CHECKPOINT_STATUS_COPY['result-kept-example-save-failed'],
        );
    } finally {
      if (mountedRef.current) finishSavingResultExample(eligibility);
    }
    if (!resultIsCurrent()) return;
    setResultConversation(null);
    if (!instantParent) setStage('finished');
    addTimeline('result-kept', 'ok');
  }, [
    addTimeline,
    beginSavingResultExample,
    commitRepairOffer,
    finishSavingResultExample,
    rememberKeptResult,
    // CR4-mount: the two Instant dependencies moved inside
    // `settleInstantWindowKept`, whose own identity now stands for both.
    settleInstantWindowKept,
    setStage,
  ]);

  const undoReviewedResult = useCallback(() => {
    const eligibility = resultEligibilityRef.current;
    if (eligibility?.used) return;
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
  }, [
    addTimeline,
    commitRepairOffer,
    detachRunAuthority,
    setStage,
  ]);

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
  const acceptRepairOffer = useCallback(async () => {
    const offer = repairOfferRef.current;
    const ledger = repairLedgerRef.current;
    const eligibility = resultEligibilityRef.current;
    if (eligibility?.used) return;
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
      mutationCheckpointRef.current !== eligibility.checkpoint ||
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
    mutationCheckpointRef.current = null;
    const reverted = await revertAgentMutationCheckpoint(
      eligibility.checkpoint,
      {
        assertActive: () =>
          resultEligibilityRef.current === eligibility &&
          eligibility.used &&
          repairOfferRef.current === offer &&
          runDocumentRef.current === eligibility.document &&
          controllerRef.current === null &&
          executionOwnerRef.current === null,
        getState: () => useEditorStore.getState(),
        executionGate: TEST_ONLY_AGENT_REPAIR_EXECUTION_GATE,
        onCheckedDocumentSuccessor: (successor) => {
          runDocumentRef.current = successor;
        },
      },
    );
    if (!mountedRef.current || resultEligibilityRef.current !== eligibility) return;
    const after = useEditorStore.getState();
    const predecessor = after.document;
    const proven =
      reverted.outcome === 'reverted' &&
      predecessor !== null &&
      predecessor.revision === reverted.revisionAfter;
    resultEligibilityRef.current = null;
    commitRepairOffer(null);
    setResultConversation(null);
    setResultVerdict(null);
    setResultDiff(null);
    if (!proven) {
      // The revert could not be proven, so nothing is refunded and no further
      // attempt is made. The document may not be where the run believes it is.
      detachRunAuthority({ runDocument: null, resetInteractionFlags: true });
      setCheckpointStatus(
        reverted.outcome === 'not-reverted' &&
          (reverted.reason === 'undo-threw-or-state-uncertain' ||
            reverted.reason === 'undo-postcondition-failed')
          ? CHECKPOINT_STATUS_COPY['revert-unverified']
          : CHECKPOINT_STATUS_COPY['repair-revert-refused'],
      );
      addTimeline('repair-revert-failed', 'failed', offer.turn);
      setStage('stopped');
      return;
    }
    // Commit the exact revert evidence and capped refund before asking whether
    // the approved plan cursor can be restored. Plan authority may fail
    // closed; already-proven document history may not disappear with it.
    recordProvenRepairRevert({
      actionId: 'offer',
      ledger,
      revisionAfter: reverted.revisionAfter,
      revisionBefore: eligibility.revision,
      turn: offer.turn,
    });
    if (
      !restoreRepairPlanCursor(
        eligibility.planCursor,
        eligibility.actionId,
        predecessor,
      )
    ) {
      // The edit itself is proven gone, but reviving anything except the exact
      // plan object that advanced for this action would manufacture plan
      // allowance. Keep that plan closed while retaining the exact revert
      // evidence and the ADR 0026 refund already committed above.
      detachRunAuthority({ runDocument: predecessor, resetInteractionFlags: true });
      setCheckpointStatus(statusMessage('agent-plan-cursor-moved'));
      addTimeline('agent-plan-cursor-moved', 'failed', offer.turn);
      setStage('stopped');
      return;
    }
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
    // ADR 0062 (AX25 handoff H1): the operator's own click asked for this
    // retry, exactly like a preauthorization grant asks for one in advance.
    // Recording which one it was lets the auto-preview predicate answer
    // honestly once it is wired to read this.
    repairOriginRef.current = 'offer-accepted';
    setStage('paused');
  }, [
    addTimeline,
    commitRepairOffer,
    commitRepairShortfall,
    detachRunAuthority,
    invalidatePreviewAuthority,
    recordProvenRepairRevert,
    restoreRepairPlanCursor,
    setStage,
  ]);

  /** Declines the offer. Nothing is undone; the ordinary review card stays. */
  const declineRepairOffer = useCallback(() => {
    const eligibility = resultEligibilityRef.current;
    if (repairOfferRef.current && eligibility?.used) {
      const live = useEditorStore.getState();
      const latest = live.history.undoStack[live.history.undoStack.length - 1];
      if (
        live.document === eligibility.document &&
        live.document.revision === eligibility.revision &&
        agentRunDocumentGeneration(live.document) === eligibility.generation &&
        latest === eligibility.command &&
        runDocumentRef.current === eligibility.document
      ) {
        resultEligibilityRef.current = { ...eligibility, used: false };
      }
    }
    commitRepairOffer(null);
  }, [commitRepairOffer]);

  const feedbackReviewIdentity = pendingProposalReview === null ? null : {
    reviewIdentity: pendingProposalReview.reviewIdentity,
    proposalVersion: pendingProposalReview.proposalVersion,
  };
  const returnFromProposalInspection = (
    { reviewIdentity, proposalVersion }: ProposalFeedbackReviewIdentity,
    target: AgentRunFocusTarget,
    origin: Element | null,
  ) => scheduleProposalFeedbackInspectionReturn({
    focus, target, origin,
    isCurrent: () => {
      const pending = pendingProposalReviewRef.current;
      return mountedRef.current && pending !== null && pending.reviewIdentity === reviewIdentity &&
        pending.proposalVersion === proposalVersion && !stopRequestedRef.current &&
        useEditorStore.getState().document === pending.document;
    },
  });
  const proposalFeedbackDraft = feedbackReviewIdentity === null ? null : bindProposalFeedbackDraft(
    feedbackReviewIdentity,
    () => {
      const pending = pendingProposalReviewRef.current;
      return mountedRef.current && pending !== null &&
        pending.reviewIdentity === feedbackReviewIdentity.reviewIdentity &&
        pending.proposalVersion === feedbackReviewIdentity.proposalVersion &&
        !stopRequestedRef.current && controllerRef.current !== null &&
        !controllerRef.current.signal.aborted && runIdRef.current !== null &&
        runDocumentRef.current === pending.document &&
        useEditorStore.getState().document === pending.document &&
        proposalPreviewOperationRef.current === null && proposalOptionComparisonRef.current === null;
    },
  );

  /**
   * ADR 0009 steering without teardown. The typed text is classified through
   * the closed operator-feedback policy with the protocol's literal consent
   * flag; a rejection surfaces only enum copy and resolves nothing. Consent is
   * acknowledged exactly when this reviewed segment's provider-transfer
   * consent was consumed and has not been broken since.
   */
  const submitOperatorFeedback = (text: string, expected: ProposalFeedbackReviewIdentity) => {
    const pending = pendingProposalReviewRef.current;
    if (!pending || pending.reviewIdentity !== expected.reviewIdentity ||
      pending.proposalVersion !== expected.proposalVersion ||
      !proposalFeedbackDraft?.canSend(text)) return;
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
    resolvePendingProposalReview('feedback', expected);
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
    const proposalOptionFocusOrigin = document.activeElement;
    retireProposalOptionFocusIntent();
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
          proposalOptionFocusIntentRef.current = Object.freeze({
            attachment: null,
            comparison,
            origin: proposalOptionFocusOrigin,
            review: pending,
          });
          proposalOptionComparisonRef.current = comparison;
          setProposalOptionComparison(comparison);
        } else {
          proposalOptionComparisonRef.current = null;
          setProposalOptionComparison(null);
          setProposalPreviewNotice(PROPOSAL_PREVIEW_COPY[outcome.code]);
        }
      },
    );
  };

  const onProposalOptionInitialAttachment = useCallback(
    (
      comparison: ProposalOptionComparison,
      node: HTMLInputElement | null,
      ticket: object,
    ) => {
      const intent = proposalOptionFocusIntentRef.current;
      if (
        intent === null ||
        intent.comparison !== comparison ||
        intent.review !== pendingProposalReviewRef.current
      )
        return;
      if (node === null) {
        if (intent.attachment?.ticket !== ticket) return;
        proposalOptionFocusIntentRef.current = Object.freeze({
          ...intent,
          attachment: null,
        });
        return;
      }
      const attachment = Object.freeze({ node, ticket });
      const nextIntent = Object.freeze({ ...intent, attachment });
      proposalOptionFocusIntentRef.current = nextIntent;
      focus.afterFrame(() => {
        const current = proposalOptionFocusIntentRef.current;
        if (
          !mountedRef.current ||
          current !== nextIntent ||
          proposalOptionComparisonRef.current !== comparison ||
          pendingProposalReviewRef.current !== nextIntent.review ||
          current.attachment !== attachment ||
          !node.isConnected ||
          focus.peek('proposalOptionInitial') !== node
        )
          return null;
        proposalOptionFocusIntentRef.current = null;
        const ownerDocument = node.ownerDocument;
        const active = ownerDocument.activeElement;
        if (
          active !== nextIntent.origin &&
          active !== null &&
          active !== ownerDocument.body &&
          active.isConnected
        )
          return null;
        if (
          node.closest(
            '[hidden], [inert], [aria-hidden="true"], [data-agent-workspace-preserved="hidden"]',
          )
        )
          return null;
        return {
          preventScroll: true,
          scrollIntoView: { block: 'start' as const },
          target: 'proposalOptionInitial' as const,
        };
      });
    },
    [focus],
  );

  const discardProposalOptions = () => {
    const origin = document.activeElement;
    retireProposalOptionFocusIntent();
    const comparison = proposalOptionComparisonRef.current;
    if (comparison)
      proposalPreviewCoordinatorRef.current?.discardStrengthVariants(
        comparison.set,
      );
    proposalOptionComparisonRef.current = null;
    setProposalOptionComparison(null);
    if (comparison) returnFromProposalInspection(comparison.review, 'compareOptionsButton', origin);
  };

  /*
    ── CR7 / ADR 0073: the reviewed-region composite's one consent boundary ──

    Everything above this point is inert. The plan is a routing artifact, the
    preview is compositor input, and neither can mutate a pixel. `applyCircleIt`
    is where a person's labelled press becomes a capability, and it is written
    so that the press proves the world has not moved since they looked at it:
    the live selection is re-captured and re-digested here, the mint refuses on
    any drift, and every stage re-proves the same digest again before it spends
    its own token.
  */
  const circleItSelectionDigest = useCallback((preparation: ReviewedRegionCompositePreparationV1): string | null => {
    const live = useEditorStore.getState().document;
    if (!live || live.id !== preparation.plan.documentId) return null;
    // Always the ORIGINAL raster's grid, so the digest means the same thing
    // before stage 1 and after stage 2. The duplicate is a different layer.
    const layer = live.layers.find((candidate) => candidate.id === preparation.sourceLayerId);
    if (!layer || layer.type !== 'raster') return null;
    return captureReviewedSelectionAlpha8V1(live.selection, layer)?.digest ?? null;
  }, []);

  const cancelCircleItReview = useCallback(() => {
    circleItApplyingRef.current?.controller.abort();
    clearCircleItReview();
    addTimeline('circle-it-cancelled', 'ok');
    setStage('finished');
  }, [addTimeline, clearCircleItReview, setStage]);

  const applyCircleItReview = useCallback(() => {
    const preparation = circleItReviewRef.current;
    if (!preparation || circleItApplyingRef.current) return;
    const owner = {
      preparation,
      controller: new AbortController(),
      receiptRetired: false,
    };
    circleItApplyingRef.current = owner;
    const isActive = () =>
      circleItLifetimeRef.current &&
      circleItApplyingRef.current === owner &&
      !owner.controller.signal.aborted &&
      circleItReviewRef.current === owner.preparation &&
      useEditorStore.getState().documentReplacementEpoch === preparation.canvasGeneration;
    void (async () => {
      try {
        if (!isActive()) return;
        const state = useEditorStore.getState();
        const digest = circleItSelectionDigest(preparation);
        const minted = digest === null
          ? { ok: false as const, code: 'selection-changed' as const }
          : mintReviewedRegionAdjustmentCapabilityV1({
            plan: preparation.plan,
            runSource: runSourceRef.current,
            sourceDocument: state.document ?? preparation.sourceDocument,
            canvasGeneration: state.documentReplacementEpoch,
            activeLayerHandle: preparation.activeLayerHandle,
            selectionWidth: preparation.capture.width,
            selectionHeight: preparation.capture.height,
            selectionDigest: digest,
            adjustment: preparation.adjustment,
          });
        if (!minted.ok) {
          if (!isActive()) return;
          clearCircleItReview();
          setLocalPlannerNotice(CIRCLE_IT_CHANGED_SELECTION_COPY);
          addTimeline('circle-it-' + minted.code, 'rejected');
          setStage('finished');
          return;
        }
        const outcome = await executeSelectionScopedAdjustmentV1({
          capability: minted.capability,
          runSource: runSourceRef.current,
          canvasGeneration: preparation.canvasGeneration,
          activeLayerHandle: preparation.activeLayerHandle,
          layerBinding: preparation.layerBinding,
          selectionWidth: preparation.capture.width,
          selectionHeight: preparation.capture.height,
          approvedAlpha8: preparation.capture.alpha8,
          approvedDigest: preparation.capture.digest,
          adjustment: preparation.adjustment,
          actionDigest: preparation.ownerToken,
          currentSelectionDigest: () => circleItSelectionDigest(preparation),
          signal: owner.controller.signal,
          assertActive: isActive,
        });
        if (!isActive()) {
          if (circleItLifetimeRef.current &&
            circleItApplyingRef.current === owner &&
            owner.controller.signal.aborted &&
            !owner.receiptRetired &&
            useEditorStore.getState().documentReplacementEpoch === preparation.canvasGeneration &&
            outcome.completedStages > 0) {
            setLocalPlannerNotice(circleItPartialResultCopy(outcome.completedStages));
          }
          return;
        }
        clearCircleItReview();
        if (outcome.code === 'committed') {
          setLocalPlannerNotice(circleItAppliedAnnouncement(preparation.adjustmentLabel));
          addTimeline('circle-it-applied', 'ok');
        } else {
          // Three native commands can partially complete. The product says how
          // many landed and offers ordinary Undo; it never claims a rollback
          // it cannot perform.
          setLocalPlannerNotice(circleItPartialResultCopy(outcome.completedStages));
          addTimeline('circle-it-' + (outcome.failure ?? 'refused'), 'failed');
        }
        setStage('finished');
      } finally {
        if (circleItApplyingRef.current === owner)
          circleItApplyingRef.current = null;
      }
    })();
  }, [
    addTimeline,
    circleItSelectionDigest,
    clearCircleItReview,
    setStage,
  ]);

  // ── CR1: derive, admit, and revoke the speculative canvas frame ──────────

  const canvasReplyPeek = useAgentWorkspacePeek();
  const [creativeSession, setCreativeSession] = useState<CreativeWorkspaceSessionControllerV1 | null>(null);
  const [creativeDraft, setCreativeDraft] = useState('');
  const [creativeDraftBinding, setCreativeDraftBinding] = useState<CreativeDraftBindingV1 | null>(null);
  const [, refreshCreativeView] = useState(0);
  const creativeStartingRef = useRef(false);
  const creativeComposerRef = useRef<HTMLTextAreaElement>(null);
  const creativeView = creativeSession?.getView() ?? null;
  const registerCreativePeek = canvasReplyPeek.registerPeek;
  useEffect(() => {
    if (!creativeSession) return;
    const unsubscribe = creativeSession.subscribe(() => refreshCreativeView(value => value + 1));
    const releasePeek = registerCreativePeek({ kind: 'creative-session', ownerToken: 'creative-session-workspace', active: true });
    return () => { unsubscribe(); releasePeek(); creativeSession.dispose(); };
  }, [creativeSession, registerCreativePeek]);
  const tryCreativeRequest = (): boolean => {
    if (creativeStartingRef.current || creativeSession) return true;
    if (draftRunSource !== 'local-planner' || !currentDocument || !actions?.createCreativeSession
      || compileCreativeInitialIntentV1(goal).code !== 'compiled') return false;
    const preRunRegionPauseOrigin = pendingPreRunRegionPauseRef.current;
    creativeStartingRef.current = true;
    const initialText = goal;
    void actions.createCreativeSession({ expectedDocument: currentDocument, initialText }).then(async (session) => {
      if (!mountedRef.current) { session?.dispose(); return; }
      if (!session) { prepareFromButtonForOrigin(preRunRegionPauseOrigin); return; }
      setCreativeSession(session); setCreativeDraft(''); setCreativeDraftBinding(null);
      await session.dispatch({ type: 'submit-initial', text: initialText });
      refreshCreativeView(value => value + 1);
      creativeComposerRef.current?.focus({ preventScroll: true });
    }).catch(() => { if (mountedRef.current) prepareFromButtonForOrigin(preRunRegionPauseOrigin); }).finally(() => { creativeStartingRef.current = false; });
    return true;
  };
  const dispatchCreativeIntent = (intent: Parameters<CreativeWorkspaceSessionControllerV1['dispatch']>[0]): Promise<void> | undefined => {
    if (!creativeSession) return;
    const before = creativeSession.getView().displayedBinding;
    return creativeSession.dispatch(intent).then((accepted) => {
      if (intent.type === 'cancel') { setCreativeSession(null); return; }
      if (accepted && (intent.type === 'submit-correction' || intent.type === 'submit-initial')) { setCreativeDraft(''); setCreativeDraftBinding(null); }
      if (accepted && intent.type === 'accept-region') {
        const after = creativeSession.getView().displayedBinding;
        if (after && creativeDraftBinding?.regionAcceptanceId === null && creativeDraftBindingsMatchV1(creativeDraftBinding, before)) setCreativeDraftBinding(after);
      }
      refreshCreativeView(value => value + 1);
      if (accepted && (intent.type === 'accept-region' || intent.type === 'keep')) requestAnimationFrame(() => creativeComposerRef.current?.focus({ preventScroll: true }));
    });
  };
  const creativeReferenceHostRef = useRef<ReturnType<typeof createCreativeReferenceHostV1> | null>(null);
  const creativeReferences = useMemo(() => creativeSession ? createCreativeReferenceHostV1({
    getSaveContext: () => {
      const context = creativeSession.getContext();
      if (!handoffProjectId || !context.candidate || !context.treatment || !['preview-ready', 'kept'].includes(creativeSession.getView().phase)) return null;
      return { projectId: handoffProjectId, assignmentId: null, sourceDigest: context.sourceDigest, sourceGeneration: context.source.generation,
        candidateId: context.candidate.identity.candidateId, treatment: context.treatment };
    },
    onWithdrawalFailure: () => actionsRef.current?.showToast(CREATIVE_REFERENCE_HOST_COPY.withdrawalFailed, 'error'),
    getPreferenceBinding: () => handoffProjectId ? { projectId: handoffProjectId, assignmentId: creativeSession.getContext().assignmentId } : null,
    onPreferenceRecording: event => {
      const context = creativeSession.getContext();
      const settled = context.lastSettlement;
      const inspected = creativeReferenceHostRef.current?.getSnapshot().inspectedExampleId;
      if (!handoffProjectId || !settled || event.settlementId !== settled.outcome.commandId || event.exampleId !== inspected || event.sourceDigest !== settled.sourceDigest) return false;
      const binding = { projectId: handoffProjectId, assignmentId: context.assignmentId };
      const capturedHost = creativeReferenceHostRef.current;
      return !!capturedHost && creativeSession.observeSettlementUndo(event.settlementId, () => { void capturedHost.revoke(event.settlementId, binding); });
    },
    captureCurrentPreview: async () => (await creativeSession.captureImage('candidate'))?.blob ?? null,
    onPropose: treatment => creativeSession.previewTreatment(treatment),
    getBorrowContext: () => creativeSession.getContext().correctionContext,
    borrowPort: {
      resolveBorrowSource: (id, context) => {
        const current = creativeSession.getContext();
        if (!['preview-ready', 'kept'].includes(creativeSession.getView().phase) || current.correctionContext?.parent !== context.parent
          || current.correctionContext.ownership !== context.ownership || current.correctionContext.region !== context.region) return null;
        return current.retainedCandidates.find(candidate => candidate.identity.candidateId === id) ?? null;
      },
      readTemperature: getCreativeCandidateTemperaturePermilleV1,
    },
    onBorrow: intent => creativeSession.previewCorrection(intent),
  }) : null, [creativeSession, handoffProjectId]);
  creativeReferenceHostRef.current = creativeReferences;
  useEffect(() => () => creativeReferences?.dispose(), [creativeReferences]);
  useEffect(() => creativeReferences?.subscribe(() => refreshCreativeView(value => value + 1)), [creativeReferences]);
  const creativeBorrowChoices = creativeSession?.getContext().retainedCandidates.filter(candidate => getCreativeCandidateTemperaturePermilleV1(candidate) !== null)
    .map((candidate, index) => ({ candidateId: candidate.identity.candidateId, label: CREATIVE_REFERENCE_HOST_COPY.versionLabel(index + 1) })) ?? [];
  const creativeContext = creativeSession?.getContext() ?? null;
  const creativeDirectionReferenceId = creativeContext?.reference?.identity.candidateId;
  const creativeDirectionSourceId = creativeContext?.source.snapshotId;
  const creativeDirections = useMemo(() => creativeDirectionReferenceId && creativeDirectionSourceId ? creativeSession?.createDirectionsHost() ?? null : null, [creativeSession, creativeDirectionReferenceId, creativeDirectionSourceId]);
  const creativeReferenceSnapshot = creativeReferences?.getSnapshot();
  const creativeInspectedExample = creativeReferenceSnapshot?.examples.find(example => example.id === creativeReferenceSnapshot.inspectedExampleId && example.projectId === handoffProjectId);
  const creativePreference = creativeContext?.lastSettlement && creativeInspectedExample ? createCreativePreferenceChoicesV1({ ...creativeContext.lastSettlement,
    example: creativeInspectedExample, assignmentId: creativeContext.assignmentId }) : null;
  const creativeInstrument = creativeContext?.correctionContext && creativeView?.displayedBinding ? { kind: 'light-balance' as const, target: 'both-regions' as const,
    balanceMillistops: creativeContext.lightBalance?.balanceMillistops ?? 0, liftMillistops: creativeContext.lightBalance?.liftMillistops ?? 0,
    semanticEditId: creativeContext.correctionContext.ownership.semanticEditId, regionAcceptanceId: creativeContext.correctionContext.region.acceptanceId,
    parentCandidateId: creativeContext.correctionContext.parent.identity.candidateId, referenceCandidateId: creativeContext.correctionContext.parent.identity.referenceCandidateId } : null;
  const creativeExperience = creativeSession && creativeView ? (
    <CreativeSessionExperience compact={canvasReplyPeek.effectiveSheetMode === 'peek'} comparing={creativeContext?.comparing ?? false} view={{ ...creativeView, draftBinding: creativeDraftBinding }} draft={creativeDraft}
      onDraftChange={(text, binding) => { setCreativeDraft(text); setCreativeDraftBinding(binding); }}
      onIntent={dispatchCreativeIntent} composerRef={creativeComposerRef}
      fallback={<>{CreativePlannerWorkspace && <Suspense fallback={null}><CreativePlannerWorkspace controller={creativeSession} goal={creativeDraft.trim() || goal} /></Suspense>}{creativeDirections && <RetainedDirectionsWorkspacePanel host={creativeDirections} disabled={creativeView.phase === 'computing' || creativeView.phase === 'accepting'} />}{creativeInstrument && <InstrumentDeck value={creativeInstrument} disabled={!creativeView.actions['submit-correction'].enabled} pending={creativeView.phase === 'computing'} onChange={value => { if (creativeView.displayedBinding) void dispatchCreativeIntent({ type: 'change-light-balance', binding: creativeView.displayedBinding, balanceMillistops: value.balanceMillistops, liftMillistops: value.liftMillistops }); }} />}{creativeReferences && <CreativeReferencesPanel host={creativeReferences} projectId={handoffProjectId || null} borrowChoices={creativeView.regionStatus === 'accepted' ? creativeBorrowChoices : []} preferenceChoices={creativePreference?.choices ?? []} />}</>} />
  ) : null;

  const [canvasReplyAttempt, setCanvasReplyAttempt] = useState(0);
  canvasReplyPeekModeRef.current = canvasReplyPeek.effectiveSheetMode;

  /**
   * The keyless fork. It reads the run's actual source, never a build flag or
   * a default: in companion builds the default source is Gemini, and provider
   * seats stay byte-identical.
   */
  const canvasReplyOffer = useMemo<CanvasReplyOfferV1 | null>(() => {
    if (runSourceLive !== 'local-planner') return null;
    const pending = pendingProposalReview;
    const request = pending?.previewRequest ?? null;
    if (pending && request)
      return Object.freeze({
        kind: 'proposal' as const,
        // Identifies the proposal/source lineage. It is not a lease, is never
        // persisted, and never leaves the device.
        ownerToken: `canvas-reply:${runIdRef.current ?? 'no-run'}:${pending.actionId}:${pending.document.id}:${pending.document.revision.toString()}`,
        pending,
        request,
        plan: null,
        title: pending.details?.title ?? AGENT_CANVAS_REPLY_FALLBACK_TITLE,
        target: pending.details?.target ?? AGENT_CANVAS_REPLY_FALLBACK_TARGET,
      });
    // CR2b — the plan card is a review surface too, and the two are never
    // pending at once, so this is an else-branch rather than a second slot:
    // one occupant of CR1's one speculative source, one lease, one host.
    const plan = pendingPlanReview?.canvas ?? null;
    if (!plan) return null;
    return Object.freeze({
      kind: 'plan' as const,
      ownerToken: `canvas-reply-plan:${runIdRef.current ?? 'no-run'}:${plan.actionId}:${plan.document.id}:${plan.document.revision.toString()}${pendingPlanReview?.candidate ? `:candidate-${pendingPlanReview.candidateRevision}` : ''}`,
      pending: null,
      request: null,
      plan,
      title: plan.title,
      target: plan.target,
    });
  }, [pendingPlanReview, pendingProposalReview, runSourceLive]);

  // On phone the canvas is behind a modal backdrop until peek commits, so the
  // frame waits for that transition rather than announcing pixels nobody can
  // reach. On desktop there is nothing to wait for.
  const canvasReplyReady =
    !canvasReplyPeek.sheetPresentation || canvasReplyPeek.effectiveSheetMode === 'peek';

  /**
   * Presented only while the state still describes the proposal currently under
   * review: a stale card can never claim the canvas is showing something.
   */
  const canvasReplyPresentation = useMemo(
    () => (canvasReply !== null && canvasReplyOffer !== null && canvasReply.ownerToken === canvasReplyOffer.ownerToken
      ? Object.freeze({
        // CR2b — which review surface the frame belongs to, so the decision
        // region mounts one host beside one card with that card's own verb.
        kind: canvasReplyOffer.kind,
        status: canvasReply.status,
        frame: canvasReply.frame,
        title: canvasReply.title,
        target: canvasReply.target,
      })
      : null),
    [canvasReply, canvasReplyOffer],
  );

  const selectCommittedCanvasFrame = useCallback(() => {
    // §4.2's ordered exit: releasing the frame in effective peek is what
    // restores the review presentation, so remember that focus owes the review
    // subtree a landing place once it is out of `inert`/`aria-hidden` again.
    if (canvasReplyPeekModeRef.current === 'peek') canvasReplyPeekExitPendingRef.current = true;
    clearCanvasReplyFrame();
  }, [clearCanvasReplyFrame]);

  const selectProposalCanvasFrame = useCallback(() => {
    // Re-derive and re-admit against the still-current fence. The Canvas mints
    // a new lease; a delayed cleanup holding the old one is refused as stale.
    //
    // Re-arming the presentation is what lifts the released-owner guard below:
    // a released frame is never re-admitted on its own, only when the person
    // asks for it here.
    canvasReplyPeekExitPendingRef.current = false;
    setCanvasReply((current) => (
      current === null
        ? current
        : Object.freeze({ ...current, status: 'busy' as const, frame: 'proposal' as const })
    ));
    setCanvasReplyAttempt((attempt) => attempt + 1);
  }, []);

  const canvasReplyOfferKind = canvasReplyOffer?.kind ?? null;
  const approveFromCanvasReply = useCallback(() => {
    // Exactly today's approval path: the resolver clears the frame first and
    // the checked executor remains the only way to apply anything. CR2b routes
    // a plan frame to the plan card's own unchanged resolver — the same
    // gesture the card's `Approve Plan` button makes, never a second one.
    if (canvasReplyOfferKind === 'plan') {
      resolvePendingPlanReview('approve', pendingPlanReview);
      return;
    }
    resolvePendingProposalReview('approve');
  }, [canvasReplyOfferKind, pendingPlanReview, resolvePendingPlanReview, resolvePendingProposalReview]);

  /**
   * The frame wants the canvas until the person releases it (Committed canvas,
   * Back to Review, Escape) or it cannot be shown. `idle` and `failed` both
   * hand the phone back to the ordinary modal review rather than holding a
   * non-modal strip over pixels that are not the proposal.
   */
  const canvasReplyHoldsCanvas = canvasReplyOffer !== null
    && canvasReplyPresentation?.status !== 'idle'
    && canvasReplyPresentation?.status !== 'failed';

  const registerCanvasReplyPeek = canvasReplyPeek.registerPeek;
  useEffect(() => {
    const offer = canvasReplyOffer;
    if (!offer) return;
    return registerCanvasReplyPeek({
      kind: 'canvas-reply',
      ownerToken: offer.ownerToken,
      leaseToken: canvasReplyLeaseRef.current?.leaseToken ?? null,
      title: offer.title,
      target: offer.target,
      active: canvasReplyHoldsCanvas,
      approve: approveFromCanvasReply,
      requestCommittedFrame: selectCommittedCanvasFrame,
      requestProposalFrame: selectProposalCanvasFrame,
      returnToReview: selectCommittedCanvasFrame,
    });
  }, [
    approveFromCanvasReply,
    canvasReplyHoldsCanvas,
    canvasReplyOffer,
    registerCanvasReplyPeek,
    selectCommittedCanvasFrame,
    selectProposalCanvasFrame,
  ]);

  /*
    ── CR4-peek: the second peek owner (north-star § 11.22) ─────────────────

    CR4-mount put CR1's one chip host on screen for a live run-history group,
    but the phone strip never appeared there: peek was requested only through
    the canvas-reply registration above, and this seat is by definition the
    state with no such offer. So on a phone during ordinary Instant work the
    person could compare and rewind from the chip but could not press Keep from
    it, and the exit lived in the review column the sheet was covering.

    The condition is not re-derived here. It is `agentInstantCanvasReplyHostV1`
    — the same exported rule the decision region's render gate calls with the
    same three values — so the owner that asks for the strip and the seat that
    renders into it can never disagree about whether this seat exists. A window
    with no witnessed edit, a settled window, a revoked grant and an unproven
    keyless seat all answer `null` there, which is also the whole release rule:
    Keep, the exit, a foreign-commit revocation and a rewind that empties the
    group each drop one of those three facts.
  */
  const instantStripKeep = instantAvailability !== null
    && instantGrant !== null
    && instantEdits.length > 0
    ? keepInstantWindow
    : null;
  const instantStripSeat = agentInstantCanvasReplyHostV1({
    canvasReply: canvasReplyPresentation,
    instantFrameGroup,
    instantKeep: instantStripKeep,
  });
  // The rule mints a fresh frozen object per call, so the effects below key off
  // the two plain values instead: an object dependency would re-register — and
  // therefore re-render — on every single render.
  const instantStripActive = instantStripSeat !== null;
  const instantStripOwnerToken = instantStripSeat === null
    ? ''
    : 'agent-instant-run-history:' + (runIdRef.current ?? 'no-run') + ':' + instantStripSeat.group.id;

  useEffect(() => {
    if (!instantStripActive) return;
    return registerCanvasReplyPeek({
      kind: 'run-history',
      ownerToken: instantStripOwnerToken,
      active: true,
    });
  }, [instantStripActive, instantStripOwnerToken, registerCanvasReplyPeek]);

  /*
    CR7 — the reviewed-region review asks for peek for the same reason CR1's
    proposal does: the pixels under review are on the canvas, and a full-height
    modal sheet would put them behind a backdrop, inert, and outside the focus
    trap. It registers under CR1's own `canvas-reply` kind because that is
    exactly what it is; the two are never live at once, since the run pauses on
    this review instead of producing a proposal card.
  */
  const circleItOwnerToken = circleItReview?.ownerToken ?? '';
  const circleItTitle = circleItReview === null
    ? ''
    : circleItPlanChipCopy(circleItReview.adjustmentLabel);
  useEffect(() => {
    if (circleItOwnerToken === '') return;
    return registerCanvasReplyPeek({
      kind: 'canvas-reply',
      ownerToken: circleItOwnerToken,
      leaseToken: null,
      title: CIRCLE_IT_TITLE_COPY,
      target: circleItTitle,
      active: true,
      approve: applyCircleItReview,
      requestCommittedFrame: cancelCircleItReview,
      requestProposalFrame: () => undefined,
      returnToReview: cancelCircleItReview,
    });
  }, [
    applyCircleItReview,
    cancelCircleItReview,
    circleItOwnerToken,
    circleItTitle,
    registerCanvasReplyPeek,
  ]);

  /*
    ── CR6c: the third peek owner — Look's post-edit marks (north-star §11.32) ─

    CR6b published the change hotspots and Chromium then measured what a phone
    could do with them: nothing at all. At 375 × 812 the workspace sheet is
    `aria-modal` again after a keyless commit and covers the photograph outright,
    so `isolateAgentWorkspaceModalBackground` has marked every sibling branch
    `inert`; each pin sat in an inert subtree, `elementFromPoint` at a pin's own
    centre returned a control inside the sheet, and the only exit was Close —
    which retires the marks with the workspace. The isolation is CORRECT. What
    was missing is an owner that asks for the non-modal strip, which §11.22 made
    a table row rather than a paragraph precisely so this lane could add one.

    Three live reads gate it, and they are the same three §11.32 names:

      1. a presentation the canvas accepted, still describing the frame on
         screen — the marks host's own currency rule, applied here so the seat
         cannot outlive the pixels it annotates;
      2. the keyless seat, read from the live run's own recorded source rather
         than the provisional `effectiveRunSource` a companion probe may still
         be resolving (CR6b's gate, unchanged);
      3. nothing pending and no Instant window — which the precedence table
         also enforces, so a review can never be pushed aside by an
         explanation of an edit that already landed.
  */
  const hotspotSeatCurrent = hotspotMarksSeat !== null
    && currentDocument !== null
    && currentDocument.id === hotspotMarksSeat.documentId
    && currentDocument.revision === hotspotMarksSeat.sourceRevision;
  const lookMarksSeatActive = hotspotSeatCurrent
    && runSourceLive === 'local-planner'
    && canvasReplyOffer === null
    && !instantStripActive;
  const lookMarksOwnerToken = hotspotMarksSeat === null
    ? ''
    : 'agent-look-marks:' + hotspotMarksSeat.documentId + ':' + hotspotMarksSeat.sourceRevision.toString();
  useEffect(() => {
    if (!lookMarksSeatActive) return;
    return registerCanvasReplyPeek({
      kind: 'look-marks',
      ownerToken: lookMarksOwnerToken,
      active: true,
      // The seat's ONE verb, and it is the retirement every other route
      // already uses. A second settlement path here would be a second
      // decision surface over an edit that has already landed.
      settle: clearHotspotMarks,
    });
  }, [clearHotspotMarks, lookMarksOwnerToken, lookMarksSeatActive, registerCanvasReplyPeek]);

  /**
   * The strip's reading control, as a forwarded press.
   *
   * The provenance reading is started by the canvas host's own marks-activation
   * handler and by nothing else — that is what keeps it a human-only, one-shot
   * inspection with no port an automation could call. So this control does not
   * open a reading: it presses the pin, which is a labelled `type="button"` the
   * operator could equally press themselves, and the canvas host does the rest.
   * Nothing is bypassed and no second route exists; the strip simply addresses
   * a 44 px target on a photograph for someone holding a phone.
   */
  const readActiveHotspot = useCallback(() => {
    const markId = hotspotReadMarkIdRef.current;
    const focused = markId === null
      ? null
      : window.document.querySelector<HTMLElement>('[data-transient-canvas-mark-id="' + markId + '"]');
    // With nothing focused yet the reading opens on the first pin in the
    // region, which is rank 1 — the largest measured change.
    const pin = focused ?? window.document.querySelector<HTMLElement>(
      '[data-transient-canvas-marks="true"] [data-transient-canvas-mark-id]',
    );
    pin?.click();
  }, []);

  /**
   * Which pin the reading control addresses, observed rather than published.
   *
   * A tap focuses the pin it lands on and so does Tab, so one `focusin` listener
   * — live only while this seat is — is the whole mechanism. It records a string
   * id and nothing else; it cannot activate, publish, or move an active mark.
   */
  useEffect(() => {
    if (!lookMarksSeatActive) return;
    const remember = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const markId = target.getAttribute('data-transient-canvas-mark-id');
      if (markId !== null) hotspotReadMarkIdRef.current = markId;
    };
    window.document.addEventListener('focusin', remember);
    return () => window.document.removeEventListener('focusin', remember);
  }, [lookMarksSeatActive]);

  /**
   * The peek hand-off, on this seat. CR1's rule is unchanged and is the whole
   * point of copying it rather than inventing one: focus goes to the host
   * REGION, never to a control, so a key still finishing its press cannot
   * resolve anything the strip carries.
   *
   * A separate effect from CR1's and CR4-peek's because the three seats are
   * mutually exclusive by construction — this one requires `canvasReplyOffer`
   * and the Instant seat to be absent — and because a shared effect would have
   * to re-derive which of them is live, which is exactly the second opinion
   * `agentWorkspacePeekOwnerV1` exists to prevent.
   */
  const lookMarksPeekHost = canvasReplyPeek.peekHost;
  const lookMarksEffectiveSheetMode = canvasReplyPeek.effectiveSheetMode;
  useEffect(() => {
    if (lookMarksEffectiveSheetMode !== 'peek' || !lookMarksPeekHost) return;
    if (!lookMarksSeatActive) return;
    if (lookMarksPeekHost.contains(window.document.activeElement)) return;
    lookMarksPeekHost.focus({ preventScroll: true });
  }, [lookMarksEffectiveSheetMode, lookMarksPeekHost, lookMarksSeatActive]);

  /**
   * And the hand-back, on the falling edge. Keep, the next commit, Stop, Clear
   * and a document replacement all end this seat, and every one of them ends it
   * while the strip that carries them holds focus. CR1's ordered exit does the
   * rest: it waits for the render in which peek is gone and for the frame after
   * it, because the review subtree loses `inert` in the Shell's own effect.
   */
  const lookMarksSeatActiveRef = useRef(false);
  useEffect(() => {
    const held = lookMarksSeatActiveRef.current;
    lookMarksSeatActiveRef.current = lookMarksSeatActive;
    if (!held || lookMarksSeatActive) return;
    if (canvasReplyPeekModeRef.current === 'peek') canvasReplyPeekExitPendingRef.current = true;
  }, [lookMarksSeatActive]);

  /*
    ── CR6c: the fourth peek owner — an armed Circle It ring (north-star §11.39)

    cr7c measured the same shape one lane earlier and could not fix it inside
    its ownership: at 375 px the sheet covers the canvas, `canvas.hover()` times
    out naming the goal textarea as the intercepting element, and dismissing the
    sheet unmounts `GoalComposer`, whose cleanup aborts the request and disarms
    the ring. A settled noun starts no run, so CR1's peek never opened.

    The registration is made by the composer, which is where the offer's state
    and its AbortController live; this is only the workspace's record of why a
    fourth kind exists, kept beside the other three so the whole precedence
    story is readable in one place.
  */

  /**
   * Peek entry deliberately moves focus out of the soon-inert review subtree —
   * to the peek host region, never to Approve, so a key still being pressed to
   * dismiss the on-screen keyboard cannot resolve consent. Approve stays one
   * Tab away and is reached only by native activation.
   */
  const canvasReplyPeekHost = canvasReplyPeek.peekHost;
  const canvasReplyEffectiveSheetMode = canvasReplyPeek.effectiveSheetMode;
  useEffect(() => {
    if (canvasReplyEffectiveSheetMode !== 'peek' || !canvasReplyPeekHost) return;
    if (canvasReplyPresentation?.status !== 'showing') return;
    if (canvasReplyPeekHost.contains(window.document.activeElement)) return;
    canvasReplyPeekHost.focus({ preventScroll: true });
  }, [canvasReplyEffectiveSheetMode, canvasReplyPeekHost, canvasReplyPresentation?.status]);

  /**
   * CR4-peek — the same hand-off, on the seat CR1 has no presentation for.
   *
   * A separate effect rather than a second clause in CR1's, because the two are
   * mutually exclusive by construction (this seat exists only while
   * `canvasReplyPresentation` is null) and because CR1's rule — focus the host
   * region, never a decision control — is the one thing § 11.22 says must not
   * change. Without it the Shell marks the review column `inert` under whatever
   * had focus and strands it on `<body>`.
   */
  useEffect(() => {
    if (canvasReplyEffectiveSheetMode !== 'peek' || !canvasReplyPeekHost) return;
    if (!instantStripActive) return;
    if (canvasReplyPeekHost.contains(window.document.activeElement)) return;
    canvasReplyPeekHost.focus({ preventScroll: true });
  }, [canvasReplyEffectiveSheetMode, canvasReplyPeekHost, instantStripActive]);

  /**
   * CR4-peek — and the hand-back, on the falling edge of the same seat.
   *
   * Keep, the "Ask before each edit" exit, a foreign-commit revocation and a
   * rewind that empties the group all end this seat, and every one of them ends
   * it while the strip that carries them holds focus. One place flags all four:
   * the seat was there on the previous render and is not there now. CR1's
   * ordered exit does the rest — it already waits for the render in which peek
   * is gone and for the frame after it, because the review subtree loses
   * `inert` in the Shell's own (parent) effect.
   */
  const instantStripActiveRef = useRef(false);
  useEffect(() => {
    const held = instantStripActiveRef.current;
    instantStripActiveRef.current = instantStripActive;
    if (!held || instantStripActive) return;
    if (canvasReplyPeekModeRef.current === 'peek') canvasReplyPeekExitPendingRef.current = true;
  }, [instantStripActive]);

  /**
   * §4.2's ordered exit, second half. The release itself restores the review
   * presentation; this hands focus back once that has actually happened.
   *
   * It waits for the render in which `effectiveSheetMode` is no longer `peek`,
   * and then for the following frame, because the review subtree loses `inert`
   * and `aria-hidden` in the Shell's own effect — a parent effect, which React
   * runs after this one. Focusing a still-inert heading would silently fail and
   * strand focus on `<body>`. The peek host is never the destination: the
   * proposal heading is, exactly as an ordinary desktop review arrival.
   */
  useEffect(() => {
    if (canvasReplyEffectiveSheetMode === 'peek') return;
    if (!canvasReplyPeekExitPendingRef.current) return;
    canvasReplyPeekExitPendingRef.current = false;
    // CR2b — `planReviewHeading` is the plan card's own heading and is mounted
    // only while that card is. Focus lands on the first mounted candidate, so
    // a proposal exit is unchanged and a plan exit stops stranding focus on
    // the region heading of a card that has its own.
    focus.afterFrame({
      preventScroll: true,
      target: ['proposalDetailsHeading', 'planReviewHeading', 'decisionHeading'],
    });
  }, [canvasReplyEffectiveSheetMode, focus]);

  useEffect(() => {
    const offer = canvasReplyOffer;
    if (!offer) return;
    const preview = actionsRef.current?.previewTransientDocument;
    const describe = (status: AgentCanvasReplyStatus, frame: AgentCanvasReplyFrameId) => Object.freeze({
      ownerToken: offer.ownerToken,
      status,
      frame,
      title: offer.title,
      target: offer.target,
    });
    if (!preview) {
      setCanvasReply(describe('failed', 'committed'));
      return;
    }
    // A frame the person released (`Back to Review`, `Committed canvas`,
    // strip Escape) or one the Canvas refused is never re-armed on its own.
    // Only `selectProposalCanvasFrame` lifts this, and §3.2 is explicit that
    // the seam never auto-reasserts over an explicit choice. On phone this is
    // also what stops the release from ping-ponging: leaving peek flips
    // `canvasReplyReady` back to false and re-runs this effect.
    const released = canvasReplyStateRef.current;
    if (
      released !== null &&
      released.ownerToken === offer.ownerToken &&
      (released.status === 'idle' || released.status === 'failed')
    )
      return;
    if (!canvasReplyReady) {
      setCanvasReply(describe('busy', 'proposal'));
      return;
    }
    if (canvasReplyLeaseRef.current?.ownerToken === offer.ownerToken) return;

    // CR2b — a plan stages its ordered mutating steps through the sibling fold,
    // which is this same mapper applied step by step; a proposal derives
    // through the mapper directly. Both produce the one speculative document
    // the single admission below installs.
    const sourceDocument = offer.kind === 'plan' ? offer.plan.document : offer.pending.document;
    const derived = offer.kind === 'plan'
      ? deriveAgentPlanPreviewDocumentV1(offer.plan.document, offer.plan.requests)
      : deriveAgentProposalPreviewDocumentV1(offer.pending.document, offer.request);
    if (derived.code !== 'derived') {
      // A semantic rejection is terminal for display. There is deliberately no
      // fallback into the disposable branch: that would reacquire the very
      // gate this route removes, and could turn a refusal into a mutation.
      setCanvasReply(describe('failed', 'committed'));
      return;
    }

    const outcome = preview({
      kind: 'show',
      ownerToken: offer.ownerToken,
      sourceDocument,
      previewDocument: derived.document,
      affectedEffectNodeIds: derived.affectedEffectNodeIds,
      presentation: Object.freeze({
        announceCleared: AGENT_CANVAS_REPLY_CLEARED_COPY,
        announceShown: agentCanvasReplyShownSentenceV1(offer.title, offer.target),
        visualLabel: AGENT_CANVAS_REPLY_VISUAL_LABEL_COPY,
      }),
      onCleared: () => {
        // The Canvas ended the frame — drift, a manual audition taking the
        // slot, or a lost renderer. Return to review and offer "Show on
        // Canvas" again; never silently reassert over the person's own choice.
        canvasReplyLeaseRef.current = null;
        // CR3 — except when this owner is replacing its OWN frame with the
        // next strength position. That is one continuous presentation of one
        // proposal, not the person releasing the canvas, so it must not
        // collapse the review back to the committed frame mid-drag.
        if (canvasReplyFrameSwapInFlightRef.current) return;
        // Leaving peek this way strands focus on a host that is about to
        // unmount, so it owes the review subtree the same landing place an
        // explicit `Back to Review` does.
        if (canvasReplyPeekModeRef.current === 'peek') canvasReplyPeekExitPendingRef.current = true;
        if (!mountedRef.current) return;
        setCanvasReply((current) => (
          current === null || current.ownerToken !== offer.ownerToken
            ? current
            : Object.freeze({ ...current, status: 'idle' as const, frame: 'committed' as const })
        ));
      },
    });

    if (outcome.code === 'shown') {
      canvasReplyLeaseRef.current = Object.freeze({ ownerToken: offer.ownerToken, leaseToken: outcome.leaseToken });
      setCanvasReply(describe('showing', 'proposal'));
      // CR8a-feed § 3.2 — measure the pixels once the compositor has actually
      // presented them. `awaitDisplayedTransientFrame` resolves with this exact
      // lease's frame or `null`; a refused or replaced presentation measures
      // nothing rather than describing the committed canvas.
      const awaitFrame = actionsRef.current?.awaitDisplayedTransientFrame;
      if (awaitFrame) {
        void awaitFrame(offer.ownerToken, outcome.leaseToken).then(
          (frame) => {
            if (frame === null) return;
            measureCanvasReplyFrameV1({
              choice: Object.freeze({
                id: offer.ownerToken,
                kind: 'shipped-scale' as const,
                scalePercent: CANVAS_REPLY_PROPOSED_SCALE_PERCENT_V1,
              }),
              frame,
              ownerToken: offer.ownerToken,
              sourceDocument,
            });
          },
          () => undefined,
        );
      }
      return;
    }
    // `occupied` is not a failure: a History scrub or a Before/After
    // comparison owns the canvas, and the person can ask again.
    setCanvasReply(describe(outcome.code === 'occupied' ? 'idle' : 'failed', 'committed'));
  }, [canvasReplyAttempt, canvasReplyOffer, canvasReplyReady, measureCanvasReplyFrameV1]);

  // The proposal was resolved, replaced, or the source stopped being keyless.
  useEffect(() => {
    if (canvasReplyOffer) return;
    clearCanvasReplyFrame();
    setCanvasReply(null);
  }, [canvasReplyOffer, clearCanvasReplyFrame]);

  // Unmount and workspace close.
  useEffect(() => () => clearCanvasReplyFrame(), [clearCanvasReplyFrame]);

  // ── CR3: the strength handle's binding into this run loop ────────────────

  const canvasReplyOfferRef = useRef(canvasReplyOffer);
  canvasReplyOfferRef.current = canvasReplyOffer;

  /**
   * Swaps the one speculative slot to one strength frame, under the SAME owner
   * token, and resolves only once the compositor has actually presented it.
   *
   * This is not a second slot and not a second lease: it is the same
   * occupant re-admitting its own proposal at a different magnitude. The Canvas
   * still mints every lease, still owns the fence, and still refuses while a
   * History scrub or Before/After comparison holds the canvas.
   */
  const showCanvasReplyStrengthDocument = useCallback((
    ownerToken: string,
    previewDocument: EditorDocument,
    affectedEffectNodeIds: readonly string[],
    announceShown: string,
  ): Promise<DisplayedTransientFrameV1 | null> => {
    const offer = canvasReplyOfferRef.current;
    const actions = actionsRef.current;
    const preview = actions?.previewTransientDocument;
    const awaitFrame = actions?.awaitDisplayedTransientFrame;
    if (!offer || offer.ownerToken !== ownerToken) return Promise.resolve(null);
    if (!preview || !awaitFrame) return Promise.resolve(null);
    // CR3c — the plan seat swaps against the plan's own observed source, which
    // is the document the staged fold was derived from and the document the
    // Canvas fences the lease against. One occupant, one lease, either way.
    const sourceDocument = offer.kind === 'plan' ? offer.plan.document : offer.pending.document;
    canvasReplyFrameSwapInFlightRef.current = true;
    let outcome: TransientDocumentPreviewActionResult;
    try {
      outcome = preview({
        kind: 'show',
        ownerToken,
        sourceDocument,
        previewDocument,
        affectedEffectNodeIds,
        presentation: Object.freeze({
          announceCleared: AGENT_CANVAS_REPLY_CLEARED_COPY,
          announceShown,
          visualLabel: AGENT_CANVAS_REPLY_VISUAL_LABEL_COPY,
        }),
        onCleared: () => {
          if (canvasReplyFrameSwapInFlightRef.current) return;
          canvasReplyLeaseRef.current = null;
        },
      });
    } finally {
      canvasReplyFrameSwapInFlightRef.current = false;
    }
    if (outcome.code !== 'shown') return Promise.resolve(null);
    canvasReplyLeaseRef.current = Object.freeze({ ownerToken, leaseToken: outcome.leaseToken });
    return awaitFrame(ownerToken, outcome.leaseToken).then((frame) => {
      // CR8a-feed — the readings follow the handle. Scheduling is deliberately
      // OUTSIDE the promise this returns: the rail measures its own settle
      // duration around this call and withdraws for the tab when it is slow, so
      // a reading may add a microtask and must never add a readback.
      if (frame !== null) {
        measureCanvasReplyFrameV1({
          // A scrubbed frame is where the hand is, not a scale anybody may be
          // offered: § 3.2's alternative rule admits shipped scales and presets
          // only, and this is neither.
          choice: Object.freeze({
            fingerprint: frame.leaseToken + ':' + frame.frameSequence.toString(),
            kind: 'human-handle' as const,
          }),
          frame,
          ownerToken,
          sourceDocument,
        });
      }
      return frame;
    });
  }, [measureCanvasReplyFrameV1]);

  /**
   * Stages the atomic pair and resolves the review as an ordinary approve.
   *
   * The token is NOT consumed here. The UI callback's job ends at staging: the
   * run loop that `resolvePendingProposalReview` resumes is the only place that
   * may validate and spend it, immediately before the plan-proof exception and
   * before any baseline read or executor attempt.
   */
  const releaseProposalStrength = useCallback((handoff: AgentProposalStrengthHandoffV1) => {
    if (pendingProposalReviewRef.current === null) {
      revokeAgentProposalStrengthReleaseV1(handoff.release);
      return;
    }
    approvedProposalStrengthHandoffRef.current = handoff;
    resolvePendingProposalReview('approve');
  }, [resolvePendingProposalReview]);

  /**
   * The rail's binding, or `null`.
   *
   * Eligibility keys on the run's ACTUAL source, never a build flag: in
   * companion builds the default is Gemini, and a provider seat must keep
   * today's Preview / Compare Options surface byte-for-byte.
   */
  const proposalStrengthBinding = useMemo<AgentProposalStrengthBindingV1 | null>(() => {
    if (runSourceLive !== AGENT_PROPOSAL_STRENGTH_SOURCE_V1) return null;
    const offer = canvasReplyOffer;
    if (!offer || offer.kind !== 'proposal') return null;
    const pending = offer.pending;
    if (pending.proposal.kind !== 'tool-call') return null;
    const runId = runIdRef.current;
    if (!runId) return null;
    // The device fuse's source half, checked before a lease is opened or the
    // rail module is imported — an oversized document pays for neither.
    if (!agentProposalStrengthSourceAdmissibleV1(pending.document)) return null;
    if (!proposalStrengthContinuousEligibleV2(offer.request)) return null;
    const operationClass = agentProposalStrengthOperationClassV1(offer.request.family);
    if (!operationClass) return null;
    const captured = strengthReleasePlanCaptureRef.current;
    return Object.freeze({
      review: pending,
      runSource: runSourceLive,
      runId,
      actionId: pending.actionId,
      document: pending.document,
      generation: agentRunDocumentGeneration(pending.document),
      operationClass,
      ownerToken: offer.ownerToken,
      previewRequest: offer.request,
      // The sentence CR1 already announced for this exact frame. The rail
      // re-uses it at 100% instead of overwriting the name of the edit.
      proposedAnnouncement: agentCanvasReplyShownSentenceV1(offer.title, offer.target),
      // Cut 1 is plan-bound. With no captured approved step there is no lawful
      // authority for a CHANGED value — ADR 0069 is not minted — so the rail
      // auditions, says so in words, and can approve only the proposed value.
      plan: captured && captured.actionId === pending.actionId ? captured.capture : null,
      planSeat: null,
      planFold: null,
      showStrengthFrame: showCanvasReplyStrengthDocument,
      releaseStrength: releaseProposalStrength,
      approveProposedStrength: () => resolvePendingProposalReview('approve'),
    });
  }, [
    canvasReplyOffer,
    releaseProposalStrength,
    resolvePendingProposalReview,
    runSourceLive,
    showCanvasReplyStrengthDocument,
  ]);

  /**
   * CR3c — one released strength, staged against the plan card that is still
   * on screen.
   *
   * Nothing is resolved here, and that is the whole point: `Approve Plan` is
   * still the only press that approves a plan. This records the token and the
   * exact values so the card can re-display them on the step row, which is what
   * the ADR 0034 second amendment requires before any commit.
   */
  const releasePlanStrength = useCallback((handoff: AgentProposalStrengthHandoffV1) => {
    const pending = pendingPlanReviewRef.current;
    const seat = pending?.canvas?.strength ?? null;
    const authority = handoff.release.authority;
    if (
      !pending
      || !seat
      || authority.kind !== 'proposed-plan-step'
      || authority.planProposed !== seat.planProposed
      || authority.step !== seat.step
      || authority.stepIndex !== seat.stepIndex
    ) {
      revokeAgentProposalStrengthReleaseV1(handoff.release);
      return;
    }
    // One staged release at a time: a second release replaces the first, and
    // the first token dies rather than lingering as a second grant.
    discardPlanStrengthRelease();
    const staged = Object.freeze({
      actionId: pending.canvas?.actionId ?? '',
      stepIndex: seat.stepIndex,
      step: seat.step,
      planProposed: seat.planProposed,
      token: handoff.release,
      proposal: handoff.proposal,
      strengthPermille: handoff.strengthPermille,
      operationClass: handoff.operationClass,
      // The rail's own settled readout, verbatim: the row must say exactly what
      // the operator was looking at when they let go, not a re-derivation of it.
      percentText: handoff.percentText ?? '',
      display: agentPlanStrengthReleasedRowsV1(handoff.exactValues ?? []),
    });
    planStrengthReleaseRef.current = staged;
    setPlanStrengthRelease(staged);
  }, [discardPlanStrengthRelease]);

  /**
   * The plan card seat's binding, or `null`.
   *
   * Every gate cr2b applied to the staged frame applies here too, plus two of
   * this lane's own: exactly one mutating step, and a family the closed
   * operation-class map knows. A provider seat never reaches this code at all —
   * `canvasReplyOffer` is already keyless-only.
   */
  const planStrengthBinding = useMemo<AgentProposalStrengthBindingV1 | null>(() => {
    if (runSourceLive !== AGENT_PROPOSAL_STRENGTH_SOURCE_V1) return null;
    const offer = canvasReplyOffer;
    if (!offer || offer.kind !== 'plan') return null;
    const seat = offer.plan.strength;
    if (!seat) return null;
    const runId = runIdRef.current;
    if (!runId) return null;
    // The device fuse's source half, checked before the rail module is
    // imported — an oversized document pays for neither.
    if (!agentProposalStrengthSourceAdmissibleV1(offer.plan.document)) return null;
    const request = offer.plan.requests[seat.requestIndex];
    if (!request) return null;
    return Object.freeze({
      // Identity is the staging record, not the pending review object: the
      // review is re-frozen whenever the share-previews checkbox moves, and a
      // checkbox must not look like a different plan mid-drag.
      review: offer.plan,
      runSource: runSourceLive,
      runId,
      actionId: offer.plan.actionId,
      document: offer.plan.document,
      generation: agentRunDocumentGeneration(offer.plan.document),
      operationClass: seat.operationClass,
      ownerToken: offer.ownerToken,
      previewRequest: request,
      proposedAnnouncement: agentCanvasReplyShownSentenceV1(offer.title, offer.target),
      // Cut 1's other seat: no approved step exists yet, and that is exactly
      // what `proposed-plan-step` is sealed against.
      plan: null,
      planSeat: Object.freeze({
        planProposed: seat.planProposed,
        step: seat.step,
        stepIndex: seat.stepIndex,
      }),
      planFold: Object.freeze({ requests: offer.plan.requests, index: seat.requestIndex }),
      showStrengthFrame: showCanvasReplyStrengthDocument,
      releaseStrength: releasePlanStrength,
      // A release at exactly 100% means "the shipped preset values": the card
      // returns to its preset row and nothing is approved. Only the labelled
      // `Approve Plan` press approves a plan.
      approveProposedStrength: discardPlanStrengthRelease,
      discardReleasedStrength: discardPlanStrengthRelease,
    });
  }, [
    canvasReplyOffer,
    discardPlanStrengthRelease,
    releasePlanStrength,
    runSourceLive,
    showCanvasReplyStrengthDocument,
  ]);

  /**
   * CR3c — the released row the plan card re-displays before commit.
   *
   * Presented only while the staged release still belongs to the plan card on
   * screen: a row that outlived its card would be describing an act nobody can
   * see any more.
   */
  const planReleasedStrengthRow = useMemo(() => {
    const staged = planStrengthRelease;
    const seat = pendingPlanReview?.canvas?.strength ?? null;
    if (!staged || !seat) return null;
    if (seat.planProposed !== staged.planProposed || seat.step !== staged.step) return null;
    return Object.freeze({
      stepIndex: staged.stepIndex,
      values: staged.display,
      percentText: staged.percentText,
    });
  }, [pendingPlanReview, planStrengthRelease]);



  /**
   * Swaps the pending review card to the human-chosen concrete local option.
   * Selection applies nothing and consumes no budget: the swapped
   * proposal (already re-validated by the same closed family parser, with its
   * own fresh fingerprint) simply becomes what Approve would execute through
   * the unchanged policy and executor checks. The model's expectation is
   * dropped because it predicted the original strength.
   */
  const selectStrengthVariant = (variant: ProposalStrengthVariantEntryV1) => {
    const origin = document.activeElement;
    retireProposalOptionFocusIntent();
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
      returnFromProposalInspection(pending, 'compareOptionsButton', origin);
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
      returnFromProposalInspection(pending, 'proposalDetailsHeading', origin);
      return;
    }
    const swapped: AgentToolCallProposalV1 = Object.freeze({
      kind: 'tool-call',
      tool: pending.proposal.tool,
      args: selectedVariant.proposal as Record<string, unknown>,
    });
    const next: PendingProposalReview = Object.freeze({
      actionId: pending.actionId,
      reviewIdentity: pending.reviewIdentity,
      proposalVersion: Symbol(),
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
    retireCircleItReview();
    substituteProposalFeedbackDraft(pending, next.proposalVersion);
    setFeedbackNotice(null);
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
    returnFromProposalInspection(next, 'proposalDetailsHeading', origin);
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

  /** The output runtime and opacity candidate generator (IMP61D E3). */
  const { generateCandidates, outputRuntime } = useParameterCandidates({
    actions,
    candidateGenerating,
    candidateGenerationRef,
    candidateSession,
    mountedRef,
    setCandidateGenerating,
    setCandidateSession,
    setCheckpointStatus,
  });

  // ── 9. Interactive checkpointing, parking, and recovery ──

  /**
   * AX9. The one predicate for "no safe checkpoint can be written right
   * now": never checkpoint an active transport/executor. A proposal held
   * for review is safe only as the existing redacted journal
   * projection. The scheduler may coalesce while a write is occupied, but
   * native dispatch still refuses reentry. Park uses readCheckpointRequest
   * to await that same writer only at a currently safe boundary.
   */
  const interactiveCheckpointUnavailable = useCallback(
    (includeWriting = true) =>
      ((!preview || preview.generation !== previewGenerationRef.current) &&
        !journalRef.current.some(
          (entry) => entry.sideEffect === 'mutation' && entry.outcome !== 'ok',
        )) ||
      !runBindingsRef.current ||
      (includeWriting && checkpointWritingRef.current) ||
      Boolean(controllerRef.current && !pendingProposalReviewRef.current) ||
      executionOwnerRef.current !== null ||
      stageRef.current === 'executing' ||
      stageRef.current === 'requesting',
    [preview],
  );

  const checkpointRequestIsCurrent = useCallback((request: InteractiveCheckpointRequest) => {
    const live = useEditorStore.getState();
    // Match the document-change effect's native transient exceptions. A temporary
    // review branch cannot retire a source checkpoint that is already writing.
    return mountedRef.current && checkpointEpochRef.current === request.epoch &&
      runBindingsRef.current === request.bindings &&
      stopRequestedRef.current === request.stopped &&
      (runDocumentRef.current === null || live.document === runDocumentRef.current ||
        automationTransientBranchActive(live) ||
        isCreativeSeriesOwnedTransientV1({
          runId: runIdRef.current,
          sourceDocument: runDocumentRef.current,
          currentDocument: live.document,
        }));
  }, []);

  const readCheckpointRequest = useCallback((): InteractiveCheckpointRequest | null => {
    const bindings = runBindingsRef.current;
    const currentStage = stageRef.current;
    if (!bindings || !mountedRef.current || interactiveCheckpointUnavailable(false) ||
      (runDocumentRef.current !== null &&
        useEditorStore.getState().document !== runDocumentRef.current) ||
      mutations !== mutationsRef.current ||
      (currentStage !== 'paused' && currentStage !== 'finished' &&
        currentStage !== 'stopped' && currentStage !== 'awaiting-consent')) return null;
    const request: InteractiveCheckpointRequest = {
      bindings,
      epoch: checkpointEpochRef.current,
      stopped: stopRequestedRef.current,
      previewGeneration: previewGenerationRef.current,
      providerGeneration: providerExecutionGenerationRef.current,
      turns,
      mutations,
      visuals,
      journalLength: persistedCheckpointJournalRef.current.length + journalRef.current.length,
    };
    return checkpointRequestIsCurrent(request) ? request : null;
  }, [checkpointRequestIsCurrent, interactiveCheckpointUnavailable, mutations, turns, visuals]);

  const writeInteractiveCheckpoint = useCallback(async (
    request: InteractiveCheckpointRequest,
    isCurrent: () => boolean,
    coversCurrent: () => boolean,
    replacement?: InteractiveCheckpointLocator,
  ): Promise<InteractiveCheckpointWriteResult> => {
    const { bindings, mutations, turns, visuals } = request;
    if (!isCurrent() || !coversCurrent() || interactiveCheckpointUnavailable() ||
      mutationsRef.current !== mutations)
      return false;
    const replacementMatches = () => !replacement ||
      (interactiveCheckpointRef.current?.jobId === replacement.jobId &&
        interactiveCheckpointRef.current.digest === replacement.digest);
    if (!replacementMatches()) return false;
    checkpointWritingRef.current = true;
    try {
      setCheckpointStatus(CHECKPOINT_STATUS_COPY['checkpoint-saving']);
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
      const mutationAccounting = deriveInteractiveRunMutationAccountingV1(
        journal,
      );
      const uncertainMutation = journal.some(
        (entry) =>
          entry.sideEffect === 'mutation' &&
          entry.settlement === 'outcome-uncertain',
      );
      if (
        !mutationAccounting ||
        (!uncertainMutation &&
          mutationAccounting.mutationAuthorityCurrent !== mutations)
      )
        throw new Error('unsafe-mutation-accounting');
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
          // Durable monotonic high-water mark. The current net is derived from
          // the journal on hydrate and for every provider/receipt boundary.
          mutationAuthorityConsumed:
            uncertainMutation
              ? mutations
              : mutationAccounting.mutationAuthorityPeak,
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
      if (!isCurrent() || !replacementMatches()) return false;
      if (replacement) {
        const verified = await automationJobsDatabase.loadInteractiveRunJob(replacement.jobId);
        if (!isCurrent() || !replacementMatches()) return false;
        if (verified.status !== 'missing') {
          setCheckpointStatus(CHECKPOINT_STATUS_COPY['checkpoint-save-refused']);
          return false;
        }
        if (!coversCurrent()) return false;
      }
      const prior = interactiveCheckpointRef.current;
      const saved = prior && !replacement
        ? await automationJobsDatabase.updateInteractiveRunCheckpoint(
            prior.jobId,
            prior.digest,
            checkpoint,
          )
        : await automationJobsDatabase.createInteractiveRunJob(checkpoint);
      if (!isCurrent()) return false;
      if (
        (saved.status === 'created' ||
          saved.status === 'deduped' ||
          saved.status === 'updated') &&
        'run' in saved &&
        saved.run.checkpoint.checkpointDigest === checkpoint.checkpointDigest
      ) {
        interactiveCheckpointRef.current = {
          jobId: saved.run.job.id,
          digest: saved.run.checkpoint.checkpointDigest,
        };
        persistedCheckpointJournalRef.current = saved.run.checkpoint.journal;
        // A new segment may have appended while IndexedDB was writing. Remove
        // only the exact captured prefix, never a later local receipt.
        const prefixConfirmed =
          journalRef.current.length >= capturedJournal.length &&
          capturedJournal.every(
            (entry, index) => journalRef.current[index] === entry,
          );
        if (prefixConfirmed) {
          cumulativeRawJournalRef.current = combinedRawJournal(
            cumulativeRawJournalRef.current,
            capturedJournal,
          );
          journalRef.current = journalRef.current.slice(capturedJournal.length);
        }
        setCheckpointStatus(coversCurrent() && prefixConfirmed
          ? CHECKPOINT_STATUS_COPY['checkpoint-saved']
          : CHECKPOINT_STATUS_COPY['checkpoint-saved-earlier-progress']);
        return prefixConfirmed;
      } else {
        if (saved.status === 'missing' && prior && !replacement) {
          setCheckpointStatus(CHECKPOINT_STATUS_COPY['checkpoint-missing']);
          return { status: 'missing', locator: prior };
        }
        setCheckpointStatus(CHECKPOINT_STATUS_COPY['checkpoint-save-refused']);
        return false;
      }
    } catch {
      if (isCurrent())
        setCheckpointStatus(CHECKPOINT_STATUS_COPY['checkpoint-save-failed']);
      return false;
    } finally {
      checkpointWritingRef.current = false;
    }
  }, [interactiveCheckpointUnavailable]);

  const {
    request: saveInteractiveCheckpoint,
    coversCurrent: checkpointCoversCurrent,
    replaceMissing: replaceMissingInteractiveCheckpoint,
    missing: missingInteractiveCheckpoint,
    replacementAvailable: checkpointReplacementAvailable,
  } = useInteractiveCheckpointScheduler({
    readRequest: readCheckpointRequest,
    isCurrent: checkpointRequestIsCurrent,
    write: writeInteractiveCheckpoint,
  });

  // Safe boundaries only: an accepted proposal before execution is excluded,
  // as are active mutation/external-effect windows. This is intentionally
  // metadata-only; it never hydrates a proposal or authority back into state.
  useEffect(() => {
    if (readCheckpointRequest()) void saveInteractiveCheckpoint();
  }, [
    preview,
    readCheckpointRequest,
    resultConversation,
    saveInteractiveCheckpoint,
    stage,
    timeline.length,
  ]);

  /**
   * AX9. The deliberate Park door behind the shell's close confirm. A park is
   * a save, not a grant (ADR 0058): it writes the same safe-boundary
   * checkpoint the auto-save writes, through the same writer, and resolves
   * 'parked' only after the current checkpoint save is confirmed. It also retains —
   * best-effort, in the local Assignment store — the operator's own goal
   * text, so an explicit resume can draft the same sentence back; that record
   * is structurally authority-free, never uploaded, and deletable. Nothing
   * here closes anything: the shell owns the close, and only after 'parked'.
   */
  const parkInteractiveRunForClose = useCallback(async (): Promise<
    'parked' | 'unavailable'
  > => {
    const bindings = runBindingsRef.current;
    const checkpointEpoch = checkpointEpochRef.current;
    if (!bindings || !mountedRef.current || !readCheckpointRequest())
      return 'unavailable';
    const stopped = stopRequestedRef.current;
    const isCurrent = () =>
      mountedRef.current &&
      checkpointEpochRef.current === checkpointEpoch &&
      runBindingsRef.current === bindings && stopRequestedRef.current === stopped;
    const parkedCheckpoint = await saveInteractiveCheckpoint();
    if (!parkedCheckpoint || !isCurrent() || !checkpointCoversCurrent(parkedCheckpoint))
      return 'unavailable';
    const parkedGoal = runGoalRef.current;
    if (parkedGoal) {
      try {
        const listed = await listAgentAssignmentsV1();
        if (!isCurrent()) return 'unavailable';
        if (
          listed.status === 'ready' &&
          !listed.assignments.some((record) => record.brief === parkedGoal)
        ) {
          const flattened = parkedGoal.replace(/\s+/gu, ' ').trim();
          const bounded = flattened.slice(0, MAX_AGENT_ASSIGNMENT_TITLE_CHARS);
          // Never end a title on a dangling half of a surrogate pair.
          const title = /[\ud800-\udbff]$/u.test(bounded)
            ? bounded.slice(0, -1)
            : bounded;
          if (title.length > 0) {
            if (!isCurrent()) return 'unavailable';
            await createAgentAssignmentV1(
              {
                title,
                brief: parkedGoal,
                constraints: [],
                successChecks: [],
                scope: { kind: 'active-document' },
              },
              { now: now() },
            );
          }
        }
      } catch {
        // Best-effort: the checkpoint is the load-bearing save, and a refused
        // goal-text write only means the redacted resume stands.
      }
    }
    return isCurrent() && checkpointCoversCurrent(parkedCheckpoint) ? 'parked' : 'unavailable';
  }, [checkpointCoversCurrent, now, readCheckpointRequest, saveInteractiveCheckpoint]);

  // AX9. Publish Park's callback and availability for the shell's close
  // confirm, on the model of the liveRunGuard channel: presentation state
  // only, never authority — the callback can cause nothing the safe-boundary
  // auto-save would not do on its own, and the availability comes from the
  // exact predicate the checkpoint writer refuses on.
  const parkAvailable = readCheckpointRequest() !== null;
  useEffect(() => {
    const workspaceStore = useAgentWorkspaceStore.getState();
    workspaceStore.setParkRun(parkInteractiveRunForClose);
    workspaceStore.setParkable(parkAvailable);
    return () => {
      const cleanupStore = useAgentWorkspaceStore.getState();
      cleanupStore.setParkRun(null);
      cleanupStore.setParkable(false);
    };
  }, [parkAvailable, parkInteractiveRunForClose]);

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
  // the optional bounded checkpoint rewind ledger plus locally evaluated
  // outcome record.
  // Retention feedback belongs to the exact presentation captured before
  // scheduling; store failure never changes the run outcome.
  useEffect(() => {
    /*
     * OAS M4 (ADR 0088, decision 9) — this skip keys on the RUNG, not on the
     * presence of a grant. ADR 0087's one-prompt run writes its own terminal
     * receipt through the Autopilot settlement, so appending a second reviewed
     * history row for it would double-count the run; every other rung settles
     * through the reviewed path this effect is the history for. Before this
     * milestone the skip keyed on a posture (a whole surface) plus "any task
     * live at all", which swallowed the rows of the rungs that need them.
     */
    if (autopilotProofRuleRef.current === 'task' && autopilotTaskRef.current)
      return;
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
    const store = retentionStore;
    // Conditionally spread: an `undefined`-valued own name would break the
    // exact-record round trip the history store depends on. A ledger witnessed
    // for a different run key is not this run's evidence and is dropped.
    const runKey = pending.runKey;
    const retentionOwner = captureHistoryRetentionAttempt(runKey, store);
    const captured = rewindPersistRef.current;
    const rewind =
      captured && captured.runKey === runKey ? captured.ledger : null;
    const outcome = resultVerdict
      ? agentOutcomeRecordV1(resultVerdict)
      : null;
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
      ...(outcome ? { outcome } : {}),
    };
    try {
      void Promise.resolve()
        .then(() => observeHistoryRetentionAppend(retentionOwner, () => store.append(entry)))
        .catch(() => undefined);
    } catch {
      // History unavailable; the run outcome is unaffected.
    }
    // AX9, honouring the AX6 handoff: close this run's Assignment segment
    // beside the history append. Best-effort and one-shot — the bridge
    // swallows every store failure, so nothing here can affect the run.
    const segmentBinding = assignmentSegmentRef.current;
    if (segmentBinding) {
      assignmentSegmentRef.current = null;
      try {
        recordAgentAssignmentSegmentOutcome({
          assignmentId: segmentBinding.assignmentId,
          segmentId: segmentBinding.segmentId,
          runKey,
          terminalStatus: statusCode,
          endedAt: entry.endedAt,
        });
      } catch {
        // Best-effort by contract; the run outcome is unaffected.
      }
    }
  }, [
    goal,
    captureHistoryRetentionAttempt,
    mutations,
    now,
    observeHistoryRetentionAppend,
    retentionStore,
    resultVerdict,
    runSourceLive,
    runUnservedClauses,
    stage,
    statusCode,
    turns,
    visuals,
  ]);

  /**
   * AX9 (ADR 0058 clauses 1 and 3). After an explicit resume clears the run,
   * offer back the operator's own goal text — and nothing else. The text
   * comes from the local Assignment store and is admitted only when its
   * digest equals the checkpoint's own plan digest, so a superseded or
   * edited sentence can never masquerade as this checkpoint's goal. It
   * re-enters through private owned delivery and the ordinary goal-edit path,
   * exactly like a hand-typed goal: the run identity stays
   * cleared, the stage stays idle, and every preview and consent step still
   * stands between the redrafted goal and any edit.
   */
  const restoreParkedGoalDraft = useCallback(async (planDigest: string, isCurrent: () => boolean) => {
    if (!isCurrent()) return;
    try {
      const listed = await listAgentAssignmentsV1();
      if (!isCurrent() || listed.status !== 'ready') return;
      for (const record of listed.assignments) {
        const briefDigest = await digestCanonicalJson(
          { goal: record.brief },
          {
            maxDepth: 2,
            maxNodes: 8,
            maxStringCodeUnits: 2048,
            maxUtf8Bytes: 4096,
          },
          { domain: 'gimpshop/interactive-run-goal/v1' },
        );
        if (!isCurrent()) return;
        if (briefDigest !== planDigest) continue;
        if (!isCurrent() || runIdRef.current !== null) return;
        const text = record.brief
          .trim()
          .slice(0, AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP);
        if (text.length === 0) return;
        const pending = Object.freeze({ isCurrent, text });
        pendingRecoveryGoalRef.current = pending;
        setPendingRecoveryGoal(pending);
        return;
      }
    } catch {
      // Draft restoration is best-effort; the redacted resume stands.
    }
  }, []);

  useEffect(() => {
    const resume = (detail: InteractiveAgentRunRecoveryLocator) => {
      const recoveryRequestToken = readInteractiveAgentRunRecoveryRequestToken();
      const recoveryAdmission = commonRunAdmissionRef.current;
      if (detail.authorityGranted !== false) return;
      const recoveryOwner = Object.freeze({});
      const acceptedGoalGeneration = acceptedGoalRef.current.generation;
      recoveryGoalOwnerRef.current = recoveryOwner;
      const priorPending = pendingRecoveryGoalRef.current;
      if (priorPending) {
        pendingRecoveryGoalRef.current = null;
        setPendingRecoveryGoal((current) =>
          current === priorPending ? null : current,
        );
      }
      const isCurrent = () =>
        mountedRef.current &&
        recoveryGoalOwnerRef.current === recoveryOwner &&
        acceptedGoalRef.current.generation === acceptedGoalGeneration &&
        isInteractiveAgentRunRecoveryRequestCurrent(recoveryRequestToken) &&
        commonRunAdmissionRef.current === recoveryAdmission;
      if (!isCurrent()) return;
      const recoveryAttempt = beginInteractiveRecoveryOutcome(detail.jobId, recoveryRequestToken);
      // Do not race a live transport/executor with a hydration request. The
      // person can Stop, wait for settlement, then Continue from Jobs.
      if (
        controllerRef.current ||
        executionOwnerRef.current !== null ||
        pendingProposalReviewRef.current
      ) {
        if (!isCurrent()) return;
        publishInteractiveRecoveryOutcome(recoveryAttempt, 'blocked-by-live-work');
        return;
      }
      if (recoveryAdmission?.pending) {
        if (!isCurrent()) return;
        publishInteractiveRecoveryOutcome(recoveryAttempt, 'blocked-by-preparation');
        return;
      }
      void automationJobsDatabase
        .loadInteractiveRunForExplicitResume(
          detail.jobId,
          detail.checkpointDigest,
          true,
        )
        .then((loaded) => {
          if (!isCurrent()) return;
          if (loaded.status !== 'loaded') {
            publishInteractiveRecoveryOutcome(recoveryAttempt, 'checkpoint-unconfirmed');
            return;
          }
          publishInteractiveRecoveryOutcome(recoveryAttempt, null);
          if (!isCurrent()) return;
          retireCircleItReview();
          resolvePendingProposalReview('stop');
          if (!isCurrent()) return;
          invalidatePreviewAuthority();
          if (!isCurrent()) return;
          retireHistoryRetention();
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
          setRunUnservedClauses(null);
          planPresetResolutionsRef.current = [];
          approvedPlanReviewRef.current = null;
          // IMP15 lane F: hydration restores redacted counters only; the
          // accepted-mutation ledger stays empty so a resumed run can never
          // export a partial procedure.
          acceptedMutationLedgerRef.current =
            EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
          setAcceptedMutationLedger(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1);
          if (!isCurrent()) return;
          resetRepairState();
          if (!isCurrent()) return;
          setTurns(loaded.run.checkpoint.counters.turns);
          const mutationAccounting =
            deriveInteractiveRunMutationAccountingV1(
              loaded.run.checkpoint.journal,
            );
          // The checkpoint parser already required this derivation. Keep the
          // fallback conservative in case an in-memory implementation is
          // swapped underneath this callback during a test or hot update.
          const currentMutationAuthority =
            loaded.run.checkpoint.reload.uncertainQuarantine ||
            !mutationAccounting
              ? loaded.run.checkpoint.counters.mutationAuthorityConsumed
              : mutationAccounting.mutationAuthorityCurrent;
          mutationsRef.current = currentMutationAuthority;
          setMutations(currentMutationAuthority);
          if (!isCurrent()) return;
          setVisuals(loaded.run.checkpoint.counters.visualObservations);
          if (!isCurrent()) return;
          runIdRef.current = null;
          runGoalRef.current = null;
          runDocumentRef.current = null;
          unfinishedGoalRef.current = false;
          acceptedGoalRef.current = Object.freeze({
            generation: acceptedGoalGeneration,
            text: '',
          });
          goalRef.current = '';
          clearUnsubmittedGoal(draftSourceIdRef.current);
          if (!isCurrent()) return;
          setGoal('');
          setAgentWorkspaceComposerOccupied(false);
          if (!isCurrent()) return;
          setResultConversation(null);
          setStage('idle');
          setStatusCode('run-cleared');
          if (!isCurrent()) return;
          setCheckpointStatus(
            CHECKPOINT_STATUS_COPY['checkpoint-resumed-redacted'],
          );
          if (!isCurrent()) return;
          // AX9: the person's own words may come back — as a draft, after
          // the clear above, and only on an exact plan-digest match. The
          // redacted status just set stands unless the draft really lands.
          void restoreParkedGoalDraft(loaded.run.checkpoint.digests.plan, isCurrent);
          if (!isCurrent()) return;
          focus.afterFrame(() => {
            if (!isCurrent()) return null;
            return {
              preventScroll: true,
              target: ['reviewRequiredHeading', 'checkpointStatus'],
            };
          });
        }, () => {
          if (!isCurrent()) return;
          publishInteractiveRecoveryOutcome(recoveryAttempt, 'checkpoint-unconfirmed');
        });
    };
    return subscribeInteractiveAgentRunRecovery(resume);
  }, [
    beginInteractiveRecoveryOutcome,
    focus,
    invalidatePreviewAuthority,
    publishInteractiveRecoveryOutcome,
    retireCircleItReview,
    retireHistoryRetention,
    resetRepairState,
    resolvePendingProposalReview,
    restoreParkedGoalDraft,
    setStage,
  ]);

  // ── 10. Settings projection ──

  /*
   * ── OAS M4 (ADR 0088, decisions 7-9 and 16) / OAS M6 (decision 18) ────────
   *
   * The rung this intake WOULD declare, the route it is on, and where the seat
   * sends it. The rung is derived from render state here and from the refs at
   * the press (`deriveIntakeProofRule`); both readings run the same pure
   * function, so the label a person reads and the rule the grant is minted
   * with cannot disagree. It is computed here, ahead of the settings
   * projection, because the Run Settings & Privacy footer reads the entry too.
   *
   * The route, as one fact: cr4 Half A's PROVEN keyless seat is
   * `instantAvailability !== null` (exact local-planner, no provider
   * transport, the companion probe answered), and every other seat —
   * including the frames in which the probe has not replied — is the model
   * route. `agentIntakeEntryV1` derives `instant-run` from it and the rung;
   * nothing chooses Instant separately.
   */
  const intakeProofRule = deriveAgentIntakeProofRuleV1({
    pace: intakePace,
    procedure: stepsAdmission?.canSettleCheckedLocal === true,
    region: regionMarked,
  });
  const intakeRoute: AgentIntakeRouteV1 =
    instantAvailability !== null ? 'local' : 'model';
  const intakeEntry = agentIntakeEntryV1(intakeProofRule, intakeRoute);

  const authorityProfileLabel =
    authorityProfile === 'interactive-s'
      ? 'Interactive S'
      : authorityProfile === 'procedure-m'
        ? 'Procedure M'
        : 'Project L';
  const activeSourcePresentation = presentAgentRunSourceV1({
    providerVariant: activeProviderVariant,
    runSource: activeRunSource,
  });
  const activeProviderConnected =
    activeProviderVariant !== null &&
    companionState === 'ready' &&
    providerTransportKind === activeProviderVariant;
  const activeProviderChecking =
    activeProviderVariant === 'companion' &&
    companionState === 'checking';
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
        missingInteractiveCheckpoint !== null ||
        !renderedPreview ||
        !runBindingsRef.current ||
        Boolean(controllerRef.current) ||
        Boolean(pendingProposalReview)
      }
      documentId={currentDocument?.id}
      hasActiveLease={executionOwner !== null || Boolean(controllerRef.current)}
      intakeEntry={intakeEntry}
      mutations={mutations}
      onAllowlistChange={handleAllowlistChange}
      onOpenProcedureSetup={openStepsFromIntake}
      onRecheckCompanion={() => void checkCompanion()}
      onSaveCheckpoint={() => void saveInteractiveCheckpoint()}
      missingCheckpoint={missingInteractiveCheckpoint}
      checkpointReplacementDisabled={!checkpointReplacementAvailable}
      onReplaceMissingCheckpoint={() => void replaceMissingInteractiveCheckpoint()}
      onSelectAuthorityProfile={selectAuthorityProfile}
      onTrustPolicyChange={handleTrustPolicyChange}
      operationPolicyDegradedCode={
        operationPolicy.status === 'unreadable' ? operationPolicy.code : undefined
      }
      operationPolicySummary={operationPolicySummary}
      providerConnected={activeProviderConnected}
      recheckDisabled={Boolean(controllerRef.current)}
      runId={runIdRef.current ?? undefined}
      sourcePresentation={activeSourcePresentation}
      spatialGoal={spatialGoal}
      turns={turns}
      visuals={visuals}
    />
  );

  // ── 11. Rewind and whole-run rollback ──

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
  // IMP18 lane D — restores the offer after a workspace remount. The Automation
  // panel defaults to collapsed and unmounts its children, which is what
  // destroys a live offer. The persisted ledger proves itself against the live
  // document: a foreign page session, a different document, a different
  // generation, or commands History would no longer undo all refuse. Nothing
  // here presses anything.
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
      setStage,
      stage,
    ],
  );
  /** Checkpoint 0 — the whole-run rollback, over the same single port. */
  const executeRunRollback = useCallback(
    (plan: AvailableRunRollbackPlan): Promise<AgentRunRollbackOutcomeV1> =>
      executeRunRewind(plan, 0),
    [executeRunRewind],
  );

  /**
   * The initial Autopilot gesture prepares its own editable destination before
   * any preview, request, or native editor command. It deliberately does not
   * reuse the reviewed-run controller: that controller is created at dispatch,
   * while this admission controller must let Stop win during output setup.
   */
  const startAutopilot = async (
    prompt: string,
    /*
     * OAS M4 (ADR 0088, decision 9). The rung the ONE intake derived, handed
     * in rather than re-derived here: the derivation is a pure function of
     * what the person supplied beside the prompt, and the seat that pressed
     * Make It is the only place that knows the whole of that. This value
     * reaches the grant unchanged, at the single minting site below.
     */
    proofRule: AgentAutopilotProofRuleV1,
  ) => {
    const source = effectiveRunSource;
    const sourceReady =
      source === 'gemini'
        ? companionState === 'ready' && providerTransportKind !== null
        : isAgentBrowserProviderSourceV1(source)
          ? storedBrowserProvidersRef.current.includes(source)
          : false;
    if (
      !actions?.prepareAgentAutopilotOutputV1 ||
      !executionAvailable ||
      operationPolicy.status !== 'ready' ||
      !sourceReady ||
      useAgentWorkspaceStore.getState().autopilotPreparationCount > 0 ||
      autopilotAdmissionControllerRef.current !== null ||
      controllerRef.current !== null ||
      executionOwnerRef.current !== null
    )
      return;
    const livePolicy = operationPolicyRef.current;
    if (livePolicy.status !== 'ready') return;
    retireCircleItReview();
    const startedAt = now();
    const taskRunId = nowRunId();
    beginHistoryRetentionRun(taskRunId);
    const route: AgentAutopilotResolvedRouteV1 = Object.freeze({
      source, provider: isAgentBrowserProviderSourceV1(source) ? AGENT_BROWSER_PROVIDER_FOR_SOURCE_V1[source] : 'gemini',
      model: isAgentBrowserProviderSourceV1(source) ? AGENT_BROWSER_PROVIDER_MODELS_V1[AGENT_BROWSER_PROVIDER_FOR_SOURCE_V1[source]] : GEMINI_AGENT_RUN_MODEL,
      profile: AGENT_RUN_PROFILE, recipient: effectivePreviewBindingKey,
    });
    const controller = new AbortController();
    const taskEpoch = autopilotExecutionEpochRef.current + 1;
    autopilotExecutionEpochRef.current = taskEpoch;
    autopilotAdmissionControllerRef.current = controller;
    const metrics: AutopilotTaskMetrics = { turns: 0, providerObserved: 0, providerUpper: 0, pendingProvider: false, visuals: 0, successes: 0, effectiveMutations: 0 };
    const settlement = createAgentAutopilotSettlementLatchV1();
    autopilotFactsRef.current = { epoch: taskEpoch, startedAt, runId: taskRunId, route, metrics, settlement };
    setAutopilotDisclosure({ sourceDocumentName: currentDocument?.name ?? null,
      providerLabel: autopilotProviderLabel(source === 'gemini' ? providerTransportKind ?? 'unavailable' : isAgentBrowserProviderSourceV1(source) ? source : 'unavailable', route.model), unavailableReason: null });
    // The fixed active-time budget begins with the submit itself, not once a
    // provider is eventually contacted. It therefore covers native copy,
    // preview preparation, and every following asynchronous continuation.
    if (autopilotDeadlineRef.current !== null)
      clearTimeout(autopilotDeadlineRef.current);
    autopilotDeadlineRef.current = setTimeout(() => {
      if (autopilotExecutionEpochRef.current !== taskEpoch) return;
      settleAutopilot('budget', taskEpoch);
      // The regular runner owns its own transport controller. The task limit
      // covers both phases, so expire both even if the handoff has completed.
      controllerRef.current?.abort();
    }, AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1);
    autopilotOutputRef.current = null;
    setAutopilotDispatchPending(false);
    setAutopilotRun({
      kind: 'working',
      operation: null,
      stage: 'preparing-output',
    });
    const sourceDocument = currentDocument;
    const sourceTabId = sourceDocument === null ? null : actions.activeDocumentTabId;
    const retentionPublication = beginHistoryRetentionPublication(
      taskRunId,
      useEditorStore.getState().documentReplacementEpoch,
    );
    // Freeze every authority-relevant route fact before the asynchronous copy.
    // A new task can use a newly selected provider; this one cannot drift to it.
    const operationPolicySnapshot = Object.freeze({ policy: Object.freeze({ ...livePolicy, policy: Object.freeze({ ...livePolicy.policy, classes: Object.freeze({ ...livePolicy.policy.classes }) }) }) });
    const providerRecipient = effectivePreviewBindingKey;
    const initialHostedTransport = source === 'gemini' && providerTransportKind === 'hosted' ? hostedTransportRef.current : null;
    const releaseOutputPreparation = acquireAgentAutopilotPreparationV1();
    try {
      const { consumeAgentAutopilotOutputReceiptV1 } = await import('@/ui/canvas/agent/agentAutopilotOutputPublication');
      if (controller.signal.aborted || autopilotExecutionEpochRef.current !== taskEpoch) return;
      const output = await actions.prepareAgentAutopilotOutputV1({
        signal: controller.signal,
        sourceDocument,
        sourceTabId,
      });
      const outputDocumentId = output.code === 'prepared' ? output.document.id
        : output.code === 'recovery-required' ? output.outputDocument?.id ?? null : null;
      const published = output.code === 'prepared' && consumeAgentAutopilotOutputReceiptV1(output.receipt, {
        document: output.document, sourceDocument, sourceTabId, tabId: output.tabId,
      });
      finishHistoryRetentionPublication(
        retentionPublication,
        output.code === 'prepared' ? 'prepared' : output.code === 'recovery-required' ? 'uncertain' : 'unpublished',
        published,
        useEditorStore.getState().documentReplacementEpoch,
      );
      const publicationUncertain = output.code === 'recovery-required' || (output.code === 'prepared' && !published);
      settlement.resolveOutput(outputDocumentId, publicationUncertain);
      // A completed publication can outlive Stop or unmount. Correct only this
      // epoch's terminal facts; its revoked authority never restarts.
      if (autopilotAdmissionControllerRef.current !== controller) {
        if (mountedRef.current && autopilotSettledEpochRef.current === taskEpoch && autopilotExecutionEpochRef.current === taskEpoch + 1)
          setAutopilotRun(current => {
            if (current.kind !== 'terminal' || current.outcome === 'created' || current.outcome === 'partial') return current;
            return { kind: 'terminal', outcome: publicationUncertain ? 'uncertain' : current.outcome, outputAvailable: outputDocumentId !== null };
          });
        return;
      }
      if (controller.signal.aborted || output.code !== 'prepared') {
        if (output.code === 'recovery-required' && output.outputDocument !== null)
          autopilotOutputRef.current = output.outputDocument;
        settleAutopilot(output.code === 'recovery-required' ? 'uncertain' : controller.signal.aborted || output.code === 'cancelled' ? 'stopped' : 'failed', taskEpoch);
        return;
      }
      // The canvas action already made this exact independently editable tab
      // active. The effect below waits for React/store publication before it
      // obtains the normal exact preview and enters the existing run loop.
      autopilotOutputRef.current = output.document;
      // Consume and mint synchronously at the publisher's returned state,
      // before React starts preview/layout work on the fresh output.
      if (!published) { settleAutopilot('uncertain', taskEpoch); return; }
      if (output.stopped) { settleAutopilot('stopped', taskEpoch); return; }
      const fence = (document: EditorDocument) => ({ generation: agentRunDocumentGeneration(document), id: document.id, revision: document.revision });
      const grant = createAgentAutopilotTaskGrantV1({
        executionEpoch: taskEpoch, initialGoal: prompt, nowMs: startedAt, resolvedRoute: route,
        operationPolicySnapshot, outputDocument: fence(output.document), outputDocumentObject: output.document,
        /*
         * ADR 0088: the intake declares the rung, derived from what the person
         * supplied beside the ONE prompt — a step list, a marked region, a
         * slower pace, or nothing. This is the ONE production site that sets
         * the field (M1's authority scan pins that), and the value arrives
         * from `deriveAgentIntakeProofRuleV1` and is read, never widened:
         * every rung but `task` refuses `deriveAgentAutopilotCallProofV1`
         * outright and cannot reserve a provider turn at all, so declaring one
         * can only narrow what this run may do.
         */
        proofRule: (autopilotProofRuleRef.current = proofRule),
        providerRecipient, runId: taskRunId, runSource: source,
        sourceDocument: sourceDocument ? fence(sourceDocument) : null, sourceDocumentObject: sourceDocument,
      });
      if (!grant) { settleAutopilot('uncertain', taskEpoch); return; }
      autopilotTaskRef.current = {
        epoch: taskEpoch, startedAt, runId: taskRunId, route, providerKind: source === 'gemini' ? providerTransportKind : null,
        hostedTransport: initialHostedTransport,
        metrics,
        goal: prompt,
        output: output.document,
        source: sourceDocument,
        runSource: source,
        providerRecipient,
        operationPolicySnapshot,
        grant, initialPreviewStarted: false,
        outputReceipt: output.receipt,
        outputTabId: output.tabId,
        sourceTabId,
      };
      updateGoal(prompt);
      setAutopilotRun({
        kind: 'working',
        operation: 'verify-output',
        stage: 'checking-output',
      });
    } catch {
      if (autopilotAdmissionControllerRef.current !== controller) return;
      settleAutopilot('failed');
    } finally {
      finishHistoryRetentionPublication(retentionPublication, 'unpublished', false, useEditorStore.getState().documentReplacementEpoch);
      settlement.resolveOutput(null);
      releaseOutputPreparation();
      if (
        autopilotAdmissionControllerRef.current === controller &&
        autopilotOutputRef.current === null
      )
        autopilotAdmissionControllerRef.current = null;
    }
  };

  useEffect(() => {
    const output = autopilotOutputRef.current;
    const taskController = autopilotAdmissionControllerRef.current;
    if (autopilotTaskRef.current && runIdRef.current === null && useEditorStore.getState().document !== autopilotTaskRef.current.output) {
      settleAutopilot('uncertain', autopilotTaskRef.current.epoch);
      return;
    }
    if (!output || !taskController || taskController.signal.aborted || currentDocument !== output || autopilotDispatchPending) return;
    void (async () => {
      const task = autopilotTaskRef.current;
      if (!task || task.output !== output || !task.grant || task.initialPreviewStarted) return;
      task.initialPreviewStarted = true;
      activeRunBudgetRef.current = AGENT_AUTOPILOT_OPERATIONAL_BUDGET;
      setActiveRunBudget(AGENT_AUTOPILOT_OPERATIONAL_BUDGET);
      setVisuals(0);
      const prepared = await prepareExactPreview({ resetVisualBudget: true });
      if (taskController.signal.aborted || autopilotTaskRef.current !== task || autopilotOutputRef.current !== output) return;
      if (!prepared || prepared.document !== output) {
        settleAutopilot('failed', task.epoch);
        return;
      }
      /*
       * OAS M3 (ADR 0088) — the intake fence. This is the only place an
       * Autopilot task becomes a provider turn, and a `checked-local` grant
       * may never reach one (invariant 1). Instead the run pauses in place on
       * its steps: no turn, no request, no observation and no mutation
       * attempt is spent, the epoch is not latched, no receipt is written and
       * the grant stays alive — `agentRunStepsPauseSettlementV1` answers null
       * for this outcome under every run state. A steps surface that cannot
       * mount is NOT left at `paused`: the same rule settles the task
       * `unsupported`, because there is no model turn to fall back to.
       */
      if (agentRunStepsDispatchSuppressionV1(autopilotProofRuleRef.current)) {
        const intake: AgentRunStepsIntakeOutcomeV1 =
          openStepsPauseRef.current?.(task.goal) ?? 'steps-unavailable';
        const settlement = agentRunStepsPauseSettlementV1(intake, {
          autopilotActive: autopilotTaskRef.current !== null,
          dispatchPending: false,
        });
        if (settlement !== null) settleAutopilot(settlement, task.epoch);
        return;
      }
      // Autopilot has its own task grant. Do not mutate ordinary preview/plan
      // consent here: the initial image transfer is consumed only at the real
      // provider dispatch boundary in the mode branch below.
      setAutopilotDispatchPending(true);
      setAutopilotRun({ kind: 'working', operation: 'inspect-document', stage: 'interpreting-task' });
    })();
  }, [autopilotDispatchPending, currentDocument, prepareExactPreview, settleAutopilot]);

  useEffect(() => {
    const output = autopilotOutputRef.current;
    // OAS M2 (ADR 0088): this is the effect that resumes a run after a settled
    // region pause. Its condition is `agentRunDispatchReentryV1`, exported and
    // documented beside the pause hook so the resume can be read and tested.
    if (!agentRunDispatchReentryV1({ controllerActive: controllerRef.current !== null, dispatchPending: autopilotDispatchPending, executionOwner, output, previewDocument: preview?.document ?? null })) return;
    setAutopilotDispatchPending(false);
    void run();
  }, [autopilotDispatchPending, executionOwner, preview, run]);

  const stopAutopilot = () => {
    const stoppingAutopilot = autopilotTaskRef.current !== null || autopilotAdmissionControllerRef.current !== null;
    settleAutopilot('stopped');
    stopOrClear(stoppingAutopilot ? 'autopilot-stop' : 'retire-history');
  };

  /*
   * ── OAS M4 (ADR 0088, root's decisions 9 and 16) — THE DISPATCHER ─────────
   *
   * One derivation, one seat, two entries. `deriveAgentIntakeProofRuleV1`
   * answers the rung from the three facts the person supplied beside the one
   * prompt, and `agentIntakeEntryV1` answers where that rung goes:
   *
   *   · `reviewed-run` (`each-mutation`) — ADR 0004/0024's reviewed run on the
   *     OPEN document, verbatim. Nothing is minted; this is the same
   *     `prepareFromButton` the Prepare control has always called, which is
   *     why the seat under this rung IS that control and why no reviewed
   *     assertion changes.
   *   · `autopilot-task` (`task`, `marked-region`, `checked-local`) — one
   *     gesture: mint through the ONE site with the derived rule, then enter
   *     the run. The rung governs what happens next and this function does
   *     not: a `checked-local` grant pauses on its steps at the intake fence,
   *     and no non-task grant can buy a provider turn at all.
   *
   * The rung is derived from the refs and state at the moment of the press, so
   * a step list admitted or a region marked after the render still counts.
   */
  const deriveIntakeProofRule = (): AgentAutopilotProofRuleV1 =>
    deriveAgentIntakeProofRuleV1({
      pace: intakePace,
      procedure: stepsAdmissionRef.current?.canSettleCheckedLocal === true,
      region: regionMarked,
    });
  const makeIt = () => {
    const proofRule = deriveIntakeProofRule();
    const entry = agentIntakeEntryV1(proofRule, intakeRoute);
    if (entry === 'reviewed-run') {
      prepareFromButton();
      return;
    }
    if (entry === 'instant-run') {
      // ADR 0070 verbatim: the press BEGINS admission — a capacity-safe
      // Library restore point and an exact fence re-read — and dispatches
      // only if it succeeds. No task grant is minted for this entry.
      void runInstantly();
      return;
    }
    const task = goal.trim();
    if (!task || autopilotSubmitting) return;
    setAutopilotSubmitting(true);
    setAutopilotAdmissionFailed(false);
    // Admission is asynchronous; the latch above makes one gesture one
    // submission even before the run has rendered `working`. An admission
    // failure is presented beside the prompt — never left as an unhandled
    // rejection from an event listener.
    void Promise.resolve(startAutopilot(task, proofRule))
      .catch(() => {
        setAutopilotAdmissionFailed(true);
      })
      .finally(() => {
        setAutopilotSubmitting(false);
      });
  };

  // ── 12. Keyboard routing, run-core context, and region mounts ──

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
        !continuationActionAvailable &&
        statusCode !== 'profile-changed-recapture-required',
      // IMP35 (ux lens #2): mirrors the Prepare button's own primary-action
      // marker condition (the regions test pins that attribute to the render
      // tree, so it is not named here), so the layered Cmd/Ctrl+Enter chord
      // prepares only while Prepare is the primary pipeline action and can
      // never re-prepare over a live preview.
      preparePrimary: !continuationActionAvailable && !renderedPreview,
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
      /*
        CR4-hold (north-star § 11.26) — the gate for the held Backslash.

        The checkpoint IS the grant. `releaseInstantWindow` releases the GPU
        texture with the grant that owns it, and the only other release is of a
        checkpoint whose admission went stale before it was ever published — so
        a live grant is exactly the state in which an exact before-source
        exists to show, and an exhausted window still holds one (it is no
        longer relieving, but its marks are unsettled and comparing them is
        what the operator is about to decide on). Whether the texture still
        MATCHES the canvas is the presentation fence's question, asked at show
        time inside the port; a gate cannot answer it and must not pretend to.
      */
      runCheckpointComparisonAvailable: instantGrant !== null,
      stage,
    },
    {
      onApproveProposal: () => {
        if (feedbackReviewIdentity && proposalFeedbackDraft?.canInspect())
          resolvePendingProposalReview('approve', feedbackReviewIdentity);
      },
      onDismissSheet: discardProposalOptions,
      onOpenFeedback: () => {
        focus.now({ target: 'feedbackField' });
      },
      onPreparePreview: prepareFromButton,
      onRequestRevision: () => {
        if (feedbackReviewIdentity && proposalFeedbackDraft?.canInspect())
          resolvePendingProposalReview('revise', feedbackReviewIdentity);
      },
      onStopRun: stopOrClear,
      /*
        The same two callbacks the chip's press-and-hold uses (§ 3.8's
        `onAuditionCheckpoint` / `onReleaseCheckpoint`), so the key and the
        pointer cannot drift into showing different things. Both only display:
        neither selects a rewind target, keeps, approves, or undoes anything.
      */
      onCompareRunCheckpoint: auditionInstantCheckpoint,
      onReleaseRunCheckpoint: releaseInstantComparison,
    },
  );

  /*
   * ── OAS M4 (ADR 0088, decisions 7-9 and 16) — the one intake's record ─────
   *
   * Everything the intake region needs to render itself for the rung derived
   * above. The blocker sentence replaces the five-way ternary that used to be
   * written inline in this prop: `agentIntakeBlockerV1` holds the order, and
   * the order is the whole of the message.
   */
  const intakeBlocker = agentIntakeBlockerV1({
    checkedLocalAdmissionBlocker:
      stepsAdmission !== null && !stepsAdmission.canSettleCheckedLocal,
    entry: intakeEntry,
    executionReady: executionAvailable,
    finishingPrevious: executionOwner !== null || autopilotPreparationCount > 0,
    operationPolicyReady: operationPolicy.status === 'ready',
    outputServiceReady: Boolean(actions?.prepareAgentAutopilotOutputV1),
    providerConfigured:
      effectiveRunSource !== 'local-planner' &&
      !(
        effectiveRunSource === 'gemini' &&
        (companionState !== 'ready' || providerTransportKind === null)
      ),
    restorePointBlocker:
      currentDocument === null
        ? AUTOPILOT_COPY.localDocumentRequired
        : instantAvailability?.kind === 'unavailable'
          ? AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY[instantAvailability.reason]
          : null,
  });
  /*
   * OAS M6 (decision 18) — the ONE tempo control's setter. Moving the pace
   * off "Don't stop" while an Instant window is live IS the exit (the
   * retired exit button's press, verbatim: revoke synchronously, let an
   * in-flight witnessed edit finish); `planModeArmedRef` follows the pace in
   * the same statement so the dispatch loop and the render cannot disagree.
   */
  const choosePace = (next: AgentIntakePaceV1) => {
    setInstantRefusal(null);
    if (next !== 'dont-stop' && instantGrantRef.current !== null) exitInstantToAsk();
    planModeArmedRef.current = agentIntakePlanArmedV1(next);
    setIntakePace(next);
  };
  const oneIntake: AgentOneIntakeV1 = {
    admissionFailed: autopilotAdmissionFailed,
    availability: autopilotDisclosure ?? {
      providerLabel:
        effectiveRunSource === 'gemini'
          ? autopilotProviderLabel(providerTransportKind ?? 'unavailable', GEMINI_AGENT_RUN_MODEL)
          : isAgentBrowserProviderSourceV1(effectiveRunSource)
            ? autopilotProviderLabel(effectiveRunSource, AGENT_BROWSER_PROVIDER_MODELS_V1[AGENT_BROWSER_PROVIDER_FOR_SOURCE_V1[effectiveRunSource]])
            : null,
      sourceDocumentName: currentDocument?.name ?? null,
      unavailableReason: intakeBlocker,
    },
    canMakeIt:
      intakeBlocker === null &&
      goal.trim().length > 0 &&
      !autopilotSubmitting &&
      autopilotRun.kind === 'idle' &&
      (intakeEntry !== 'instant-run' ||
        // ADR 0070's Run Instantly gate, verbatim: a goal, a ready source, no
        // admission in flight, no window live, no run live, no lock.
        (runSourceReady &&
          !instantAdmitting &&
          instantGrant === null &&
          !goalLocked &&
          controllerRef.current === null)),
    // Offered only while the model is what is in the way; the intake region
    // owns where it sends focus, because the control it sends it to is there.
    configureModel:
      intakeBlocker === AUTOPILOT_COPY.providerUnavailable ? () => undefined : undefined,
    prerequisiteAction:
      intakeEntry === 'instant-run' && executionAvailable &&
      executionOwner === null && autopilotPreparationCount === 0 &&
      operationPolicy.status === 'ready' &&
      instantAvailability?.kind === 'unavailable' &&
      instantAvailability.reason === 'document-not-in-library'
        ? currentDocument === null
          ? { kind: 'document', onOpen: () => openProjectHub({ section: 'start' }) }
          : { kind: 'project', onOpen: () => openProjectHub({ section: 'projects' }) }
        : undefined,
    entry: intakeEntry,
    // Gated on the ROUTE, not the entry: a refused admission hands the pace to
    // "Review each edit" and its sentence must still be read there.
    instant:
      intakeRoute === 'local'
        ? {
            admitting: instantAdmitting,
            refusal: instantRefusal,
            windowLive: instantGrant !== null,
          }
        : null,
    makeIt,
    markRegion: () => {
      void openRegionPauseRef.current?.('pre-run');
    },
    openSteps:
      stepsIntakeOpen || stepsPause.open
        ? undefined
        : openStepsFromIntake,
    outputLine: agentIntakeOutputLineV1(
      { entry: intakeEntry, pace: intakePace, proofRule: intakeProofRule },
      currentDocument?.name ?? null,
    ),
    pace: intakePace,
    proofRule: intakeProofRule,
    regionMarked,
    run: autopilotRun,
    setPace: choosePace,
    startAnother: (clearPrompt) => {
      stopOrClear();
      setAutopilotDisclosure(null);
      setAutopilotRun({ kind: 'idle' });
      setAutopilotAdmissionFailed(false);
      if (clearPrompt) updateGoal('');
      focus.afterFrame({ preventScroll: true, target: 'goalInput' });
    },
    stepsAdmitted: stepsAdmission?.canSettleCheckedLocal === true,
    stop: stopAutopilot,
    submitting: autopilotSubmitting,
    viewOutput:
      autopilotPreparationCount === 0 ? onViewAutopilotOutput : undefined,
  };

  // AX2 — published once per render, deliberately not memoised: no region
  // below is memo-wrapped, so a fresh object per render is render-identical
  // to the prop drilling it replaces, while a stabilised identity would
  // freeze every consumer (docs/agents/e2e-discipline.md §3 entry 6).
  const runCore: AgentRunCoreV1 = {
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
  };

  /*
   * OAS M2 (ADR 0088) — the pause renders in place of the run's own chrome,
   * and only that. The run is not unmounted: its refs, counters, grant and
   * controller are the same objects when the pause settles or is cancelled.
   */
  const regionPauseProjectRecord = regionPauseProject
    ? (libraryProjects.find(
        (candidate) => candidate.id === regionPauseProject.projectId,
      ) ?? null)
    : null;
  if (regionPause.open && regionPauseProjectRecord) {
    return (
      <Suspense fallback={null}>
        <LazyRegionPauseWorkspace
          advisoryTreatment={regionPause.advice.advisoryTreatment}
          initialRegionSuggestionQuery={regionPause.advice.suggestionQuery}
          initialSuggestedRegion={regionPause.advice.suggestedRegion}
          onPauseCancelled={regionPause.cancelPause}
          onPauseSettled={regionPause.settlePause}
          project={regionPauseProjectRecord}
          reviewedLocalGoal={regionPause.advice.reviewedGoal}
          selectedDocumentRefIds={regionPauseProject?.documentRefIds ?? []}
          settleLabel="Return to This Run"
        />
      </Suspense>
    );
  }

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
      /*
        CR4-hold — the release half of the one held binding, on the same
        element as the press. Without it a Backslash held here would never end
        by keyup, and the operator would be left reading the saved point as the
        current canvas until focus happened to leave the tab.
      */
      onKeyUp={keyboard.onKeyUp}
    >
      <AgentRunWorkspaceHeader
        presentation={presentation}
        providerConnected={activeProviderConnected}
        providerChecking={activeProviderChecking}
        sourcePresentation={activeSourcePresentation}
      />
      <PendingDecisionNotice
        onGoToReview={reviewWaiting.goToReview}
        waiting={reviewWaiting.waiting}
      />
      {/*
        OAS M4 (ADR 0088, root's decision 7) — the steps surface, on the ONE
        surface. Before a run this is M3's intake route: admitting a step list
        here is the fact `deriveAgentIntakeProofRuleV1` reads to declare rung D
        at the single grant-minting site. During a run it is the pause itself,
        rendered in place on the same shell and the same unchanged V3 runner.
        Until this milestone it lived on the far side of a posture ternary; the
        surface it renders and the runner it drives are unchanged.
      */}
      {/*
        OAS M4c (ruling 5c) — the host stays mounted, hidden and inert until
        Steps is opened, exactly as the retired Procedure tab kept its mount
        while the interactive workspace was active. The admission shell's
        skill-library receiver claims a "Review Saved Skill" handoff
        synchronously at dispatch (`SaveRunAsProcedure.tsx`), so it has to be
        listening before the person asks for Steps, not after.
      */}
      <div
        hidden={!(stepsIntakeOpen || stepsPause.open)}
        {...(stepsIntakeOpen || stepsPause.open ? {} : { inert: '' })}
      >
        <Suspense fallback={null}>
          <LazyStepsPauseWorkspace
            acquireExecutionLease={acquireProcedureExecutionLease}
            executionAvailable={executionAvailable && executionOwner !== 'gemini'}
            hostRef={focus.bind('stepsHost')}
            onCloseIntake={() => {
              setStepsIntakeOpen(false);
              focus.afterFrame({ preventScroll: true, target: ['stepsIntakeButton', 'goalInput'] });
            }}
            onAdmissionChange={(admission) => {
              stepsAdmissionRef.current = admission;
              setStepsAdmission(admission);
            }}
            onPauseCancelled={stepsPause.cancelPause}
            onTerminalOutcomeProof={stepsPause.settlePause}
            phase={stepsPause.open ? 'paused' : 'intake'}
          />
        </Suspense>
      </div>
      {/* Pre-run chrome: recovery notices, the authority profile and the
          Project L route notice. In the dedicated workspace the regions
          below supply their own 16 px padding, so this block supplies its
          own; in the boxed presentation the wrapper is `display: contents`
          and changes nothing. */}
      <AgentRunPreRunChrome
        authorityProfile={authorityProfile}
        presentation={presentation}
        procedureRecoveryBusy={procedureRecoveryBusy}
        procedureRunPresentation={procedureRunPresentation}
        revertDetachedProcedure={revertDetachedProcedure}
        statusCode={statusCode}
      />
      <InteractiveRecoveryOutcomeNotice
        outcome={interactiveRecoveryOutcome}
        onShowSavedJob={showInteractiveRecoverySavedJob}
        onDismiss={dismissInteractiveRecoveryOutcome}
        presentation={presentation}
      />
      {authorityProfile === 'interactive-s' ? (
        <AgentRunCoreContext.Provider value={runCore}>
          {/*
            CR5a — the fan's mount, published rather than drilled.

            The refusal is rendered five files down, inside the intake's own
            local-planner presentation; the wrapper that decorates it is derived
            here, where the goal, the run id and the observed document live. A
            context carries it the whole way rather than five new props, and it
            mints nothing: the value is one frozen `executionAuthority: 'none'`
            record plus the callback that closes the surface. With no eligible
            refusal it is `null` and the intake renders exactly what it renders
            today.
          */}
          <AgentFanMountProvider value={fanMount}>
          <AgentRunWorkspaceOverlays
            addTimeline={addTimeline}
            capabilityBrowserContext={capabilityBrowserContext}
            capabilityBrowserOpen={capabilityBrowserOpen}
            capabilityHandoffFocusRef={capabilityHandoffFocusRef}
            focus={focus}
            handleOperationPolicyChange={handleOperationPolicyChange}
            handleOperationPolicyReset={handleOperationPolicyReset}
            operationPolicy={operationPolicy}
            operationPolicyOpen={operationPolicyOpen}
            operationPolicyStates={operationPolicyStates}
            openSteps={openStepsFromIntake}
            setCandidateSession={setCandidateSession}
            setCapabilityBrowserOpen={setCapabilityBrowserOpen}
            setOperationPolicyOpen={setOperationPolicyOpen}
            setStarterRoute={setStarterRoute}
            updateGoal={updateGoal}
          >
            {/*
              CR4 Half A — the run-history frame group and the History row
              badge. It renders NO DOM of its own: it publishes the frozen
              group for whoever renders CR1's one chip host, and keeps the
              agent-agnostic History annotation installed for as long as this
              surface is mounted. A visit that never opens Agent Run renders
              History exactly as it always has.
            */}
            {instantGrant !== null || instantEdits.length > 0 ? (
              <AgentInstantRunHistoryFrames
                edits={instantEdits}
                onAuditionCheckpoint={auditionInstantCheckpoint}
                onAuditionEdit={auditionInstantEdit}
                onConfirmRewind={confirmInstantRewind}
                onGroupChange={setInstantFrameGroup}
                onReleaseCheckpoint={releaseInstantComparison}
                onSelectRewindTarget={selectInstantRewindTarget}
                selectedCheckpointIndex={instantSelectedCheckpoint}
              />
            ) : null}
            {creativeExperience ? (canvasReplyPeek.effectiveSheetMode === 'peek' && canvasReplyPeek.peekHost
              ? createPortal(creativeExperience, canvasReplyPeek.peekHost) : creativeExperience) : <AgentRunIntakeRegion
              oneIntake={oneIntake}
              tryCreativeRequest={tryCreativeRequest}
              activeRunBudget={activeRunBudget}
              /*
                CR4 Half A / OAS M6 — the Instant window's one presentation
                flag. Everything else about Instant reaches the intake through
                `oneIntake` (the entry, the admission latch, the refusal), so
                a provider seat renders no Instant element at all.
              */
              admittedInstantChild={instantChildRelieving}
              agentExportRequest={agentExportRequest}
              browserProviderArmed={browserProviderArmed}
              browserProviderKeyListing={browserProviderKeyListing}
              canPrepare={canPrepare}
              canRun={canRun}
              captureLocalRequestOwner={captureLocalRequestOwner}
              candidateGenerating={candidateGenerating}
              candidateSession={candidateSession}
              clearSegmentHandoff={() => setSegmentHandoff(null)}
              companionReady={companionReady}
              continuationActionAvailable={continuationActionAvailable}
              continuationSeed={continuationSeed}
              continuationUnservedClauses={
                segmentHandoff?.unservedClauses ?? null
              }
              draftRunSource={draftRunSource}
              generateCandidates={generateCandidates}
              goal={goal}
              goalLocked={goalLocked}
              historyStore={historyStore}
              /*
                CR6 — the Look door's seat proof is cr4 Half A's, by name, not
                a second copy of it: `instantAvailability !== null` is exactly
                "this seat is PROVEN exact local-planner" (it answers `null`
                for every provider seat and for the frames in which a companion
                probe has not replied yet, and an `unavailable` REASON — never
                `null` — for a keyless seat whose policy or Library row is in
                the way). Look needs the seat proof and none of the Instant
                preconditions, so it reads the same value and adds only whether
                a document is open.
              */
              lookAvailable={instantAvailability !== null}
              lookDocumentOpen={currentDocument !== null}
              localPlannerIntent={localPlannerIntent}
              localPlannerNotice={localPlannerNotice}
              now={now}
              outputRuntime={outputRuntime}
              planPreviewConsentLive={planPreviewConsentLive}
              prepareFromButton={prepareFromButton}
              prepareReason={prepareReason}
              prepareTeachingVisible={prepareTeachingVisible}
              providerSourceOffered={
                providerSourceOffered || (goalLocked && draftRunSource === 'gemini')
              }
              providerTransportKind={
                goalLocked && draftRunSource === 'gemini'
                  ? activeProviderVariant
                  : providerTransportKind
              }
              refreshStoredBrowserProviders={refreshStoredBrowserProviders}
              renderedPreview={renderedPreview}
              revokePlanPreviewConsent={revokePreviewConsentGrants}
              revokePreviewConsentGrants={revokePreviewConsentGrants}
              run={run}
              runSourceChoice={runSourceChoice}
              runSourceLive={runSourceLive}
              segmentPreviewConsentLive={segmentPreviewConsentLive}
              segmentPreviewConsentRemaining={segmentPreviewConsentRemaining}
              setAgentExportRequest={setAgentExportRequest}
              setBrowserProviderArmed={setBrowserProviderArmed}
              setCandidateSession={setCandidateSession}
              setCheckpointStatus={setCheckpointStatus}
              setContinuationSeed={setContinuationSeed}
              setRunSourceChoice={(next) => {
                localRequestBridgeRef.current.sourceGeneration += 1;
                setRunSourceChoice(next);
              }}
              setStartersOpen={setStartersOpen}
              setStatusCode={setStatusCode}
              starterRoute={starterRoute}
              startersOpen={startersOpen}
              storedBrowserProviders={storedBrowserProviders}
              updateGoal={updateGoal}
            />}
            {!creativeSession && <>
            <AgentRunStreamRegion
              admittedInstantChild={instantChildRelieving}
              decisionStatus={
                resultSettlementBusy
                  ? CHECKPOINT_STATUS_COPY['result-kept-example-saving']
                  : decisionStatus
              }
              activeRunBudget={activeRunBudget}
              availableContinuationSeed={availableContinuationSeed}
              availableSegmentHandoff={availableSegmentHandoff}
              beforePreviewPartRef={beforePreviewPartRef}
              budgetMeterVisible={budgetMeterVisible}
              canPrepare={canPrepare}
              canRun={canRun}
              checkCompanion={checkCompanion}
              checkpointStatus={checkpointStatus}
              companionState={companionState}
              consentGenerationRef={consentGenerationRef}
              consentProfileRef={consentProfileRef}
              consented={consented}
              diffHeatmapPartRef={diffHeatmapPartRef}
              grantSegmentPreviewConsent={grantSegmentPreviewConsent}
              latestTimeline={latestTimeline}
              localAiCompanionEnabled={localAiCompanionEnabled}
              mutations={mutations}
              pause={pause}
              pausePending={pausePending}
              pendingReviewCropRectRef={pendingReviewCropRectRef}
              planConsentGenerationRef={planConsentGenerationRef}
              prepareFromButton={prepareFromButton}
              previewAuthorityMatches={previewAuthorityMatches}
              previewPendingRef={previewPendingRef}
              previewTransferState={previewTransferState}
              primaryActionLabel={primaryActionLabel}
              providerRecipientLabel={providerRecipientLabel}
              readTelemetryElapsedMs={readTelemetryElapsedMs}
              renderedPreview={renderedPreview}
              renderedResultConversation={renderedResultConversation}
              revokePlanPreviewConsent={revokePreviewConsentGrants}
              run={run}
              segmentConsentGenerationRef={segmentConsentGenerationRef}
              segmentPreviewConsentLive={segmentPreviewConsentLive}
              segmentPreviewConsentOfferAllowance={
                segmentPreviewConsentOfferAllowance
              }
              setConsented={setConsented}
              startContinuation={startContinuation}
              stopOrClear={stopOrClear}
              stopRequestedRef={stopRequestedRef}
              streamStage={streamStage}
              subscribeAgentSaysLive={subscribeAgentSaysLive}
              telemetryLive={telemetryLive}
            />
            <AgentRunDecisionRegion
              acceptRepairOffer={acceptRepairOffer}
              /*
                CR4 Half A — the run-history group, appended to CR1's ONE chip
                host as a second option group. CR4 renders no trigger, no
                listbox and no accessible name of its own; the host's button
                and listbox semantics are unchanged.
              */
              instantFrameGroup={instantFrameGroup}
              /*
                The listbox's selected option follows CR4's rewind target while
                one is selected, and otherwise stays CR1's own frame. Selecting
                still executes nothing — it is a target, and the group's action
                is the only thing that can act on it.
              */
              instantSelectedFrameId={
                instantSelectedCheckpoint === null
                  ? null
                  : instantSelectedCheckpoint === 0
                    ? AGENT_INSTANT_RUN_HISTORY_BEFORE_FRAME_ID_V1
                    : 'agent-instant-run-history-edit-' +
                      instantSelectedCheckpoint.toString()
              }
              /*
                CR4-mount — the two strip slots that turn the run-history group
                into a seat the one host can render on its own (north-star
                § 11.21). `instantStripKeep` carries the WHOLE admissibility
                proof, decided in the run loop above where the window lives, and
                CR4-peek reads that same value to decide who owns the phone
                strip — one expression, two readers, so the seat and its strip
                cannot disagree:

                  · `instantAvailability !== null` — the seat is PROVEN
                    keyless. It is the same predicate Half A's posture is gated
                    on, including its withhold while a provider probe is
                    unanswered, so a provider intake never grows an Instant
                    control for the length of that probe;
                  · a live grant — the only state in which this group's hold,
                    its checkpoint audition and its rewind action are actually
                    live, because every path that drops the grant also releases
                    the comparison checkpoint they all read;
                  · at least one witnessed edit — a window that has applied
                    nothing has nothing to keep, compare, or rewind, and shows
                    no host at all.
              */
              instantKeep={instantStripKeep}
              instantExit={instantGrant !== null ? exitInstantToAsk : null}
              acceptedMutationLedger={acceptedMutationLedger}
              allowlistStateRef={allowlistStateRef}
              canvasReply={canvasReplyPresentation}
              canvasReplyApprove={approveFromCanvasReply}
              /*
                CR8-evidence — one array, two kinds of frame, and the host
                looks each one up by the id of the frame it is displaying.

                cr8a-feed's speculative reading describes the frame a pending
                review is showing; the run-history entries describe committed
                edits this window marked. They never collide, because a
                proposal frame and a history frame have different ids and only
                one frame is ever displayed. Concatenation is deliberate: a
                merge would have to decide which reading wins for an id, and
                there is no id for which both exist.
              */
              canvasReplyFrameMeasurements={canvasReplyAndInstantMeasurements}
              canvasReplySelectCommittedFrame={selectCommittedCanvasFrame}
              canvasReplySelectProposalFrame={selectProposalCanvasFrame}
              compareProposalOptions={async () => {
                if (proposalFeedbackDraft?.canInspect()) await compareProposalOptions();
              }}
              declineRepairOffer={declineRepairOffer}
              deferredResults={deferredResults}
              discardProposalOptions={discardProposalOptions}
              feedbackNotice={feedbackNotice}
              proposalFeedbackDraft={proposalFeedbackDraft}
              handoffBusy={handoffBusy}
              hasRunReceipt={hasRunReceipt}
              /* ── CR9b seam — the two published values, side by side ── */
              keptCanaryWitness={keptCanaryWitnessV1}
              readAssignmentIdentity={readAgentRunAssignmentIdentityV1}
              keepDeferredResult={keepDeferredResult}
              keepReviewedResult={keepReviewedResult}
              resultSettlementBusy={resultSettlementBusy}
              libraryProjects={libraryProjects}
              mutations={mutations}
              onPreauthorizeRepairChange={onPreauthorizeRepairChange}
              onRewind={executeRunRewind}
              onRollback={executeRunRollback}
              openAutomateProjectForMintedRecipe={
                openAutomateProjectForMintedRecipe
              }
              navigateAutomateProjectForMintedRecipe={navigateAutomateProjectForMintedRecipe}
              isRecipeHandoffCurrent={isRecipeHandoffCurrent}
              openProcedureSetup={openStepsFromIntake}
              changePlanPreviewSharing={changePlanPreviewSharing}
              planUnservedClausesRef={planUnservedClausesRef}
              preauthorizeRepairChecked={preauthorizeRepairChecked}
              preauthorizeRepairDeferredToMilestone={
                preauthorizeRepairDeferredToMilestone
              }
              preauthorizeRepairRetryEligible={
                preauthorizeRepairRetryEligible
              }
              previewPendingProposal={async () => {
                if (proposalFeedbackDraft?.canInspect()) await previewPendingProposal();
              }}
              proposalOptionComparison={proposalOptionComparison}
              onProposalOptionInitialAttachment={
                onProposalOptionInitialAttachment
              }
              proposalOutcomeMemory={proposalOutcomeMemory}
              proposalPreviewBusy={proposalPreviewBusy}
              proposalPreviewImage={proposalPreviewImage}
              proposalPreviewNotice={proposalPreviewNotice}
              rememberKeptResult={rememberKeptResult}
              renderedResultConversation={renderedResultConversation}
              repairOffer={repairOffer}
              repairShortfall={repairShortfall}
              resolvePendingPlanReview={resolvePendingPlanReview}
              resolvePendingProposalReview={resolvePendingProposalReview}
              resultDiff={resultDiff}
              resultVerdict={resultVerdict}
              rewindOffers={rewindOffers}
              rewindRehydrationRefusal={rewindRehydrationRefusal}
              rollbackContext={rollbackContext}
              rollbackPlan={rollbackPlan}
              selectStrengthVariant={selectStrengthVariant}
              planReleasedStrength={planReleasedStrengthRow}
              planStrengthBinding={planStrengthBinding}
              strengthBinding={proposalStrengthBinding}
              setRememberKeptResult={setRememberKeptResult}
              stopOrClear={stopOrClear}
              submitOperatorFeedback={submitOperatorFeedback}
              terminalStage={terminalStage}
              trustDialModeRef={trustDialModeRef}
              undoDeferredResult={undoDeferredResult}
              undoReviewedResult={undoReviewedResult}
            />
            </>}
            {/*
              CR7 — Circle It's own review surface, mounted beside the decision
              region rather than inside it: this composite is not a proposal
              card and does not borrow one. It admits its own exact preview (a
              Document lease plus the transient resource plane, in that order)
              and carries the one labelled control that can spend a token. On a
              phone it renders into the Shell's peek host instead, because the
              column around it is `inert` there.
            */}
            {circleItReview ? (
              <CircleItReviewStrip
                key={circleItReview.ownerToken}
                adjustmentLabel={circleItReview.adjustmentLabel}
                onApply={applyCircleItReview}
                onBackToReview={cancelCircleItReview}
                onCancel={cancelCircleItReview}
                ownerToken={circleItReview.ownerToken}
                preview={{
                  affectedEffectNodeIds: circleItReview.affectedEffectNodeIds,
                  previewDocument: circleItReview.previewDocument,
                  resources: circleItReview.resources,
                  sourceDocument: circleItReview.sourceDocument,
                }}
              />
            ) : null}
            {/*
              CR6c — Look's post-edit marks, on a phone (north-star §11.32).

              Peek-only, deliberately. On the desktop column the marks sit on a
              photograph the review never covered, and the result card beside
              them already carries this run's controls; a second Keep there
              would be the second decision surface §11.22 refused. On a phone
              the sheet covered the photograph outright, so this strip is the
              only place the seat can say what it is and the only place its one
              settlement can be pressed.

              It renders into the Shell's peek host — a SIBLING of the review
              subtree — because the column around it is `inert` in peek.
            */}
            {lookMarksSeatActive
              && lookMarksEffectiveSheetMode === 'peek'
              && lookMarksPeekHost
              ? createPortal(
                <div
                  className="flex flex-col gap-2 rounded border border-border bg-panel p-3"
                  data-agent-look-marks-strip="true"
                >
                  <p className="text-xs font-medium text-primary" data-agent-look-marks-summary="true">
                    {AGENT_LOOK_MARKS_PEEK_SUMMARY_COPY}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 text-xs font-medium text-white hover:bg-action-hover"
                      data-agent-look-marks-action="keep"
                      onClick={clearHotspotMarks}
                      type="button"
                    >
                      {AGENT_CANVAS_REPLY_VERB_KEEP_COPY}
                    </button>
                    <button
                      className="focus-ring min-h-11 rounded border border-border px-3 text-xs text-primary hover:bg-hover"
                      data-agent-look-marks-action="read"
                      onClick={readActiveHotspot}
                      title={AGENT_LOOK_MARKS_READ_TOOLTIP_COPY}
                      type="button"
                    >
                      {AGENT_LOOK_MARKS_READ_COPY}
                    </button>
                  </div>
                </div>,
                lookMarksPeekHost,
              )
              : null}
            {/* LEDGER — the receipt for this run. It portals into the drawer
                when the workspace shell is mounted and renders in place when it
                is not, so the workspace still stands on its own. */}
            <AgentRunReceiptRegion
              activeRunSource={activeRunSource}
              copyRunReceipt={copyRunReceipt}
              downloadRunReceipt={downloadRunReceipt}
              fullRawJournal={fullRawJournal}
              hasRunReceipt={hasRunReceipt}
              journalRunKey={historyPersistRef.current.runKey}
              receiptCopyBusy={receiptCopyBusy}
              receiptFeedback={receiptFeedback}
              runReceipt={runReceipt}
              telemetryLive={telemetryLive}
              timeline={timeline}
            />
          </AgentRunWorkspaceOverlays>
          </AgentFanMountProvider>
        </AgentRunCoreContext.Provider>
      ) : null}
      {/*
        OAS M6 (root's decision 18 review, finding 2) — the two reference
        disclosures sit below the regions, beside Run Settings & Privacy, so
        the prompt is the first thing on the screen. Reference, not intake:
        nothing here changes what the next press does.
      */}
      <AgentRunReferenceDisclosures
        capabilityBrowserButtonRef={focus.bind('capabilityBrowserButton')}
        capabilityBrowserOpen={capabilityBrowserOpen}
        draftRunSource={draftRunSource}
        onExploreCapabilities={() => {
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
        onOpenOperationPolicy={() => setOperationPolicyOpen(true)}
        operationPolicyOpen={operationPolicyOpen}
        operationPolicySummary={operationPolicySummary}
        operationPolicyUnreadable={operationPolicy.status === 'unreadable'}
        presentation={presentation}
        providerSourceOffered={providerSourceOffered}
        startersOpen={startersOpen}
      />
      <AgentRunSettingsRegion
        agentRunSettings={agentRunSettings}
        presentation={presentation}
      />
      <p
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className={retentionFailed ? 'mx-2 my-2 rounded border border-warn-border bg-warn-surface px-2 py-1.5 text-xs text-primary' : undefined}
      >
        {retentionFailed ? AGENT_RUN_HISTORY_RETENTION_FAILURE_COPY : ''}
      </p>
      <AgentRunHistoryRegion
        captureLibrarySnapshot={actions?.captureLibrarySnapshot}
        focus={focus}
        goalLocked={goalLocked}
        historyStore={historyStore}
        now={now}
        readAdmittedRestorePoint={readAdmittedInstantRestorePoint}
        runIdRef={runIdRef}
        setCheckpointStatus={setCheckpointStatus}
        stage={stage}
        updateGoal={updateGoal}
      />
      <AgentRunAuxiliaryRegions
        activeRunBudget={activeRunBudget}
        activeRunSource={activeRunSource}
        availableContinuationSeed={availableContinuationSeed}
        budgetMeterVisible={budgetMeterVisible}
        controllerRef={controllerRef}
        deferredResults={deferredResults}
        keyboard={keyboard}
        pendingPlanReview={pendingPlanReview}
        pendingProposalReview={pendingProposalReview}
        repairOffer={repairOffer}
        resultVerdict={resultVerdict}
        stage={stage}
        telemetryLive={telemetryLive}
      />
    </section>
  );
}
