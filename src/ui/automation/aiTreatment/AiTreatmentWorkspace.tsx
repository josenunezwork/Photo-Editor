import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ImagePlus, Sparkles, Upload, WandSparkles } from 'lucide-react';
import {
  parseAiTreatmentPlanArtifact,
  serializeAiTreatmentPlanArtifact,
  type AiTreatmentPlanArtifact,
} from '@/lib/automation/project/aiTreatmentPlan';
import type { AiTreatmentCanaryResult } from '@/lib/automation/project/aiTreatmentCanary';
import type {
  AiTreatmentCompanionImage,
  AiTreatmentCompanionImageRole,
} from '@/lib/automation/provider/aiTreatmentCompanion';
import type { AgentLocalRegionHandoffV1 } from '@/lib/automation/agent/local/agentLocalRegionHandoff';
import type { AiTreatmentPlanningActivity } from '@/lib/automation/provider/aiTreatmentCompanion';
import { saveTextFile } from '@/lib/export/encode';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { automationPlanningReceiptFilename } from '@/lib/automation/project/jobs/index';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import type { LibraryProject } from '@/lib/library/types';
import {
  LocalPlanningFailureError,
  localPlanningFailure,
  type LocalPlanningFailure,
} from '@/lib/automation/provider/localPlanningFailure';
import { inspectPlanningGoalSafety } from '@/lib/automation/core/planningGoalSafety';
import { fingerprintProjectTargetCriteriaV1 } from '@/lib/automation/project/projectTargetCriteria';
import { countNoun } from '@/lib/shell/copyFormat';
import {
  validateProjectMissionScopeV1,
  type ProjectMissionScopeV1,
} from '@/lib/automation/project/projectMissionScope';
import {
  inspectLocalSpatialTreatmentPreflight,
  type LocalSpatialTreatment,
} from '@/lib/automation/spatial/localSpatialGoalPreflight';
import { importProjectIntentTreatmentHandoffToAiTreatmentPlan } from '@/ui/automation/projectMission/projectIntentTreatmentImportModel';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import {
  aiTreatmentPlanningActivityProvenance,
  projectAutomationEligibleDocumentRefIds,
  summarizeProjectAutomationSources,
  validateAiTreatmentPlanForProject,
  type AiTreatmentApprovalContext,
} from '@/ui/automation/projectMission/projectAutomationModel';
import {
  compareAiTreatmentPlanSnapshots,
  createAiTreatmentPlanComparisonSession,
  prepareAiTreatmentPlanComparisonSnapshot,
  type AiTreatmentPlanComparisonResult,
  type AiTreatmentPlanComparisonSession,
  type AiTreatmentPlanComparisonSnapshot,
} from './aiTreatmentPlanChanges';
import { AiTreatmentPlanChangesCard } from './AiTreatmentPlanChangesCard';
import {
  LocalRegionCleanupWorkspace,
  type LocalRegionCleanupWorkspaceState,
} from '@/ui/automation/agentRun/autopilot/regions/LocalRegionCleanupWorkspace';
import { useRegionPause } from '@/ui/automation/agentRun/hooks/useRegionPause';
import {
  reviewedGoalCarryoverQuery,
  validRegionSuggestionQuery,
} from '@/ui/automation/agentRun/autopilot/regions/regionSuggestionUiModel';
import {
  aiTreatmentComposeIssues,
  aiTreatmentGenerationBlockerCopy,
  type AiTreatmentComposeIssue,
} from './aiTreatmentComposeIssues';
import type { ProjectMissionHandoff } from '@/ui/automation/projectMission/ProjectMissionWorkspace';
import { LazyProjectMissionWorkspace } from '@/ui/automation/projectMission/ProjectMissionWorkspaceBoundary';
import { normalizeProjectMissionGoal } from '@/ui/automation/projectMission/projectMissionModel';
import { BatchTreatmentJourney } from '@/ui/automation/shared/BatchTreatmentJourney';

import {
  AI_TREATMENT_CHOICE_CARD_CLASS,
  AI_TREATMENT_COMPANION_IMAGE_LABELS,
  AI_TREATMENT_DEFAULT_PLANNING_PROFILE,
  AI_TREATMENT_GOAL_BUILDING_BLOCKS,
  AI_TREATMENT_GOAL_BUILDING_BLOCKS_BOUNDARY,
  AI_TREATMENT_GOAL_BUILDING_BLOCKS_PRESENTATION,
  AI_TREATMENT_GOAL_BUILDING_BLOCKS_TITLE,
  AI_TREATMENT_PREVIOUS_ATTEMPT_ACTIVITY_COPY,
  AI_TREATMENT_REMOTE_DATA_DISCLOSURE,
  AI_TREATMENT_REVISE_REQUEST_BOUNDARY,
  AI_TREATMENT_REVISE_REQUEST_FEEDBACK,
  AI_TREATMENT_TARGET_LIST_PAGE_SIZE,
  type AiTreatmentConsentMaterialChange,
  type AiTreatmentGoalBuildingBlockFragment,
  type AiTreatmentGoalStarterFeedbackEvent,
  type AiTreatmentMode,
  type AiTreatmentPlanningProfile,
  type AiTreatmentPortableLookDetails,
  type AiTreatmentPreviewTransferState,
  type AiTreatmentProjectMissionMatchSet,
  type AiTreatmentReviewBinding,
  type AiTreatmentStage,
  type AiTreatmentTeachingProjectRefs,
  type LocalExample,
  MAX_GOAL_CHARS,
  type ProjectAiTreatmentCanaryRequest,
  aiTreatmentAdvertisedPlanningProfiles,
  aiTreatmentAppendGoalBuildingBlock,
  aiTreatmentCanApprove,
  aiTreatmentCanReviseRequest,
  aiTreatmentCanaryLookPresetSnapshots,
  aiTreatmentCanaryOperationIsCurrent,
  aiTreatmentCanaryScopeCopy,
  aiTreatmentCanaryUnavailableCopy,
  aiTreatmentCapabilityGapCanTryDetailedPlan,
  aiTreatmentCapabilityGapGuidance,
  aiTreatmentCapabilityGapPresentation,
  aiTreatmentCompanionPreviewDetails,
  aiTreatmentCompanionPreviewRoleLabel,
  aiTreatmentCompanionStatusOperationIsCurrent,
  aiTreatmentComparisonFailureRecovery,
  aiTreatmentComposeExampleValidation,
  aiTreatmentConsentDescribedBy,
  aiTreatmentConsentLabel,
  aiTreatmentConsentPolicyCopy,
  aiTreatmentConsentRequiresReconfirmation,
  aiTreatmentFileReadOperationIsCurrent,
  aiTreatmentFirstScreenConnectionCopy,
  aiTreatmentGeminiRequestPreflight,
  aiTreatmentGoalDescribedBy,
  aiTreatmentIsCapabilityGap,
  aiTreatmentIsReviseRequestNotice,
  aiTreatmentModelActivityBudgetCopy,
  aiTreatmentNextGoalStarterFeedback,
  aiTreatmentNormalizedTeachingProjectRefs,
  aiTreatmentPlanFilename,
  aiTreatmentPlanImportOwnsBusy,
  aiTreatmentPlanReadyLead,
  aiTreatmentPlanningActivityInlineCopy,
  aiTreatmentPlanningFailureCopy,
  aiTreatmentPlanningOperationIsCurrent,
  aiTreatmentPlanningPreviewIsAvailable,
  aiTreatmentPlanningProfileCopy,
  aiTreatmentPlanningProfileSelection,
  aiTreatmentPlanningQualitySummary,
  aiTreatmentPlanningReceiptFailureCopy,
  aiTreatmentPlanningReceiptForAction,
  aiTreatmentPlanningReceiptPendingCopy,
  aiTreatmentPlanningRouteDetails,
  aiTreatmentPortableLookDetails,
  aiTreatmentPortableLookMutationCopy,
  aiTreatmentPreviewTransferAfterPlanningFailure,
  aiTreatmentProjectIntentHandoffHasDirtyCompose,
  aiTreatmentProjectIntentHandoffReset,
  aiTreatmentProjectMissionMatchSetAfterLocalEdit,
  aiTreatmentProjectMissionTargetIds,
  aiTreatmentProjectTeachingRefIds,
  aiTreatmentProjectTeachingReviewCopy,
  aiTreatmentRecipeStepReview,
  aiTreatmentRecoveryPresentation,
  aiTreatmentRecoveryScrollBehavior,
  aiTreatmentReparseArtifactForAction,
  aiTreatmentRepresentativeTargetName,
  aiTreatmentRepresentativeTargetSelection,
  aiTreatmentReviewDecisionBoundary,
  aiTreatmentReviewDecisionQuestion,
  aiTreatmentReviewedPlanImportFailureCopy,
  aiTreatmentReviewedPlanImportPresentation,
  aiTreatmentRolloutTargetIds,
  aiTreatmentSelectedPhotosCopy,
  aiTreatmentSendChecklistCopy,
  aiTreatmentShouldFocusStageHeading,
  aiTreatmentStageForBuild,
  aiTreatmentTargetListPage,
  aiTreatmentTargetListPageStatus,
  aiTreatmentTerminalPlanningActivity,
  aiTreatmentToggledSelectedTargets,
  aiTreatmentUsesLocalCompanion,
  resetAiTreatmentImportInput,
} from './aiTreatmentWorkspaceModel';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Mission correlation and public contracts    — Mission handoff invariants define the workspace’s public treatment boundary.
//   2. File admission and shared review helpers    — Local validation and review projections share one accepted-input grammar.
//   3. Workspace state, operation tokens, and derived policy — Coordinator state and operation nonces jointly fence stale work.
//   4. Planning receipts, plan acceptance, and approval binding — Planning proof and consent share one accepted-plan lifecycle.
//   5. Recovery, companion status, cancellation, and lifecycle fences — Async recovery and cancellation reconcile through one workspace lifecycle.
//   6. Scope, file, and handoff mutations with consent invalidation — Every input mutation invalidates the same approval boundary.
//   7. Provider planning, exact previews, and disposable canary — Reviewed planning and bounded evaluation use one operation fence.
//   8. Compose recovery and stage-transition helpers — Recovery and stage changes advance the same treatment workflow.
//   9. Local sub-workspaces and first-screen routes — Local subflows mount beneath one treatment scope and route state.
//  10. Compose, plan, activity, and canary review UI — The final JSX projects the coordinator into the complete review flow.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Mission correlation and public contracts ──

type ProjectMissionReturnTarget = 'entry' | 'review';

type AiTreatmentCompanionState = {
  label: string;
  planningProfiles?: unknown;
  ready: boolean;
};

/**
 * A confirmed Project Mission is an exact local match, not a suggestion for
 * the ordinary target picker. Its target set and representative remain frozen
 * until the person explicitly reopens local matching through Edit Scope.
 */
export function aiTreatmentProjectMissionScopeIsFrozen(
  handoff: ProjectMissionHandoff | null,
  matchSet: AiTreatmentProjectMissionMatchSet | null,
): boolean {
  return Boolean(handoff && matchSet && !matchSet.locallyModified);
}

/**
 * Returns detached Mission correlation only for the unchanged local Mission
 * handoff. This is deliberately not provider input or execution authority.
 *
 * Ordinary UI divergence (a changed target, teaching example, or canary) is
 * simply no longer Mission-correlated and omits the optional record. A
 * supposedly unchanged Mission with malformed or stale provenance is an
 * integrity failure instead: callers must stop before a canary or queue can
 * observe it.
 */
export function aiTreatmentProjectMissionScopeForHandoff(value: {
  readonly artifactTargetIds: readonly string[];
  readonly canaryDocumentRefId?: string | null;
  readonly handoff: ProjectMissionHandoff | null;
  readonly matchSet: AiTreatmentProjectMissionMatchSet | null;
  readonly planSource:
    'imported' | 'local-companion' | 'project-intent-handoff' | null;
  readonly project: LibraryProject;
  readonly representativeTargetId: string | null;
  readonly rolloutTargetIds: readonly string[];
  readonly teachingProjectRefIds: readonly string[];
}): ProjectMissionScopeV1 | null {
  const { handoff, matchSet } = value;
  if (
    value.planSource !== 'local-companion' ||
    !handoff ||
    !matchSet ||
    matchSet.locallyModified ||
    value.teachingProjectRefIds.length > 0
  )
    return null;

  // A retained handoff is exact, closed correlation material. Treat a mismatch
  // inside that claimed-exact state as forged/stale rather than silently
  // dropping evidence that the UI says is still current.
  const scope = validateProjectMissionScopeV1(
    handoff.scope,
    value.project.documents,
  );
  const exact = (left: readonly string[], right: readonly string[]) =>
    left.length === right.length &&
    left.every((id, index) => id === right[index]);
  if (
    handoff.criteriaFingerprint !== scope.criteriaFingerprint ||
    matchSet.criteriaFingerprint !== scope.criteriaFingerprint ||
    !exact(handoff.selectedTargetIds, scope.documentRefIds) ||
    handoff.representativeTargetId !== scope.representativeDocumentRefId
  )
    throw new TypeError(
      'The retained Project Mission provenance is inconsistent.',
    );

  // These are intentional later-local choices, so they only omit correlation.
  if (
    !exact(value.rolloutTargetIds, scope.documentRefIds) ||
    !exact(value.artifactTargetIds, scope.documentRefIds) ||
    value.representativeTargetId !== scope.representativeDocumentRefId ||
    (value.canaryDocumentRefId !== undefined &&
      value.canaryDocumentRefId !== scope.representativeDocumentRefId)
  )
    return null;
  return scope;
}

/** A reopened matcher only resets planning proof when its effective handoff changes. */
export function aiTreatmentProjectMissionHasMaterialChange(
  current: {
    goal: string;
    representativeTargetId: string | null;
    targetIds: readonly string[];
  },
  handoff: Pick<
    ProjectMissionHandoff,
    'goal' | 'representativeTargetId' | 'selectedTargetIds'
  >,
): boolean {
  const currentGoal = normalizeProjectMissionGoal(current.goal);
  return (
    currentGoal !== handoff.goal ||
    current.representativeTargetId !== handoff.representativeTargetId ||
    current.targetIds.length !== handoff.selectedTargetIds.length ||
    current.targetIds.some(
      (id, index) => id !== handoff.selectedTargetIds[index],
    )
  );
}

export interface AiTreatmentWorkspaceProps {
  /** Retained hidden workspaces keep their state but must not poll the companion. */
  active?: boolean;
  project: LibraryProject;
  /** One-shot, memory-only Agent Run handoff. It carries no treatment authority. */
  initialAgentLocalRegionHandoff?: AgentLocalRegionHandoffV1 | null;
  /** Called only after an explicit approval; importing a plan never queues work. */
  onApprove: (
    artifact: AiTreatmentPlanArtifact,
    canary: AiTreatmentCanaryResult,
    context: AiTreatmentApprovalContext,
    projectMissionScope?: ProjectMissionScopeV1,
  ) => Promise<void>;
  onUseRecipe: () => void;
  /** Opens the planning-only broad project request; it does not authorize execution. */
  onUseFullProjectRequest: (reason?: 'review-excluded-items') => void;
  /** Returns to the current project so a photo can be opened and re-added locally. */
  onReturnToProject?: () => void;
  /** Host owns runtime/materialization and resolves this reviewed project reference. */
  onRunCanary?: (
    request: ProjectAiTreatmentCanaryRequest,
  ) => Promise<AiTreatmentCanaryResult>;
  /** Lets the containing dialog retain the in-memory canary review until it settles. */
  onCanaryRunningChange?: (running: boolean) => void;
  /** Lets the containing dialog keep a consented provider request mounted until it settles or is cancelled. */
  onPlanningChange?: (planning: boolean) => void;
  /** Local-only cleanup state lets the host protect its dialog boundary. */
  onLocalCleanupStateChange?: (state: LocalRegionCleanupWorkspaceState) => void;
  /** One-shot, memory-only local Project Intent handoff. It carries no authority. */
  onProjectIntentTreatmentHandoff?: {
    id: number;
    canonicalText: string;
  } | null;
  /** Acknowledges that this exact one-shot handoff was kept or settled locally. */
  onProjectIntentTreatmentHandoffSettled?: (
    id: number,
    outcome?: 'applied' | 'kept' | 'unavailable',
  ) => void;
  executionReady: boolean;
  executionReason?: string;
}

// ── 2. File admission and shared review helpers ──

const MAX_EXAMPLE_BYTES = 20 * 1024 * 1024;
const MAX_PLAN_BYTES = 1024 * 1024;
const EXAMPLE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function scrollAiTreatmentRecoveryTargetIntoView(
  target: HTMLElement | null,
  block: ScrollLogicalPosition,
): void {
  target?.scrollIntoView({
    behavior: aiTreatmentRecoveryScrollBehavior(
      typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    ),
    block,
  });
}

function readPreview(file: File): Promise<LocalExample> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(new Error('The selected image could not be read.'));
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve({ file, preview: reader.result })
        : reject(new Error('The selected image could not be previewed.'));
    reader.readAsDataURL(file);
  });
}

function isImage(file: File): boolean {
  return EXAMPLE_TYPES.has(file.type);
}

const FRESH_PLAN_GUIDANCE =
  'This treatment plan changed or is invalid. Import or generate a fresh plan before continuing.';

function portableLookDisclosure(
  details: AiTreatmentPortableLookDetails | null,
) {
  if (!details) return null;
  return (
    <p className="mt-3 rounded border border-border bg-input p-3 text-[12px] leading-5 text-secondary">
      <span className="font-medium text-primary">
        Frozen {details.label} look
      </span>
      <br />
      Includes {details.operationLabels.join(', ')}. GIMPshop Web renders these
      as non-destructive adjustments, then exports each approved target as a
      flattened PNG copy.
    </p>
  );
}

function orderedRecipeSteps(artifact: AiTreatmentPlanArtifact) {
  const steps = aiTreatmentRecipeStepReview(artifact);
  const mutations = steps.filter((step) => step.kind === 'mutation');
  const exportStep = steps.find((step) => step.kind === 'export');
  return (
    <section
      aria-label="Complete treatment steps"
      className="rounded border border-border bg-input p-3 text-[12px]"
    >
      <h3 className="font-medium text-primary">Complete Treatment Steps</h3>
      <h4 className="mt-2 font-medium text-primary">Mutation Steps</h4>
      <ol className="mt-2 list-decimal space-y-3 pl-5 text-secondary">
        {mutations.map((step, index) => (
          <li key={index}>
            <p className="font-medium text-primary">{step.label}</p>
            {step.details.map((detail) => (
              <p className="mt-1" key={detail}>
                {detail}
              </p>
            ))}
            {step.textContent !== undefined ? (
              step.textContent.length > 160 ? (
                <details className="mt-2">
                  <summary className="cursor-pointer text-primary">
                    Show fixed text ({step.textContent.length.toLocaleString()}{' '}
                    characters)
                  </summary>
                  <pre className="mt-2 whitespace-pre-wrap break-words rounded bg-panel p-2 font-sans text-secondary">
                    {step.textContent}
                  </pre>
                </details>
              ) : (
                <>
                  <p className="mt-2 text-primary">Fixed text:</p>
                  <pre className="mt-1 whitespace-pre-wrap break-words rounded bg-panel p-2 font-sans text-secondary">
                    {step.textContent}
                  </pre>
                </>
              )
            ) : null}
          </li>
        ))}
      </ol>
      {exportStep ? (
        <div className="mt-3 rounded border border-accent bg-accent-surface p-3">
          <h4 className="font-medium text-primary">Final Export</h4>
          <p className="mt-1 text-primary">{exportStep.label}</p>
          {exportStep.details.map((detail) => (
            <p className="mt-1 text-secondary" key={detail}>
              {detail}
            </p>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function downloadPlan(
  artifact: AiTreatmentPlanArtifact,
  projectName: string,
): void {
  saveTextFile(
    aiTreatmentPlanFilename(projectName),
    serializeAiTreatmentPlanArtifact(artifact),
    'application/json;charset=utf-8',
  );
}

function AiTreatmentPlanningReceiptCard({
  busy,
  feedback,
  pendingAction,
  onCopy,
  onDownload,
}: {
  busy: boolean;
  feedback: { id: number; text: string } | null;
  pendingAction: 'copy' | 'download' | null;
  onCopy: () => void;
  onDownload: () => void;
}) {
  return (
    <section
      aria-busy={busy}
      aria-label="Planning Receipt"
      className="rounded border border-border bg-input p-3 text-[12px]"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium text-primary">Planning Receipt</h3>
        <span className="rounded border border-warn-border bg-warn-surface px-2 py-0.5 text-[11px] text-primary">
          Unverified Reported Planner
        </span>
        <span className="rounded border border-border px-2 py-0.5 text-[11px] text-secondary">
          Local Only
        </span>
      </div>
      <p className="mt-2 leading-5 text-secondary">
        Records the reported model route and observed/configured planning
        rounds. Actual token and billing usage are unavailable.
      </p>
      <p className="mt-1 leading-5 text-muted">
        Excludes goal, images, raw provider output, hidden reasoning, provider
        IDs, tool arguments, and credentials. It does not approve execution or
        bypass the disposable canary.
      </p>
      <div aria-busy={busy} className="mt-3 flex flex-wrap gap-2">
        <button
          className="focus-ring min-h-11 flex-1 rounded border border-border px-3 text-[12px] hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45 sm:flex-none"
          disabled={busy}
          onClick={onCopy}
          type="button"
        >
          {pendingAction === 'copy'
            ? 'Copying Planning Receipt…'
            : 'Copy Planning Receipt'}
        </button>
        <button
          className="focus-ring min-h-11 flex-1 rounded border border-border px-3 text-[12px] hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45 sm:flex-none"
          disabled={busy}
          onClick={onDownload}
          type="button"
        >
          {pendingAction === 'download'
            ? 'Preparing Planning Receipt Download…'
            : 'Download Planning Receipt'}
        </button>
      </div>
      {feedback ? (
        <p
          aria-atomic="true"
          className="mt-2 text-[11px] text-secondary"
          key={feedback.id}
          role="status"
        >
          {feedback.text}
        </p>
      ) : null}
    </section>
  );
}

// ── 3. Workspace state, operation tokens, and derived policy ──

/** Intent-first, browser-local UI. Planning network work stays in the companion/import boundary. */
export function AiTreatmentWorkspace({
  active = true,
  executionReady,
  executionReason,
  initialAgentLocalRegionHandoff = null,
  project,
  onApprove: submitApprovedTreatment,
  onCanaryRunningChange,
  onPlanningChange,
  onLocalCleanupStateChange,
  onProjectIntentTreatmentHandoff,
  onProjectIntentTreatmentHandoffSettled,
  onReturnToProject,
  onRunCanary,
  onUseFullProjectRequest,
  onUseRecipe,
}: AiTreatmentWorkspaceProps) {
  const [stage, setStage] = useState<AiTreatmentStage>('choose');
  const [mode, setMode] = useState<AiTreatmentMode>('goal');
  const [goal, setGoal] = useState('');
  const [original, setOriginal] = useState<LocalExample | null>(null);
  const [desired, setDesired] = useState<LocalExample | null>(null);
  const [teachingProjectRefs, setTeachingProjectRefs] =
    useState<AiTreatmentTeachingProjectRefs>({
      originalRefId: null,
      desiredRefId: null,
    });
  const [selected, setSelected] = useState<string[]>(() => {
    const eligible = projectAutomationEligibleDocumentRefIds(project);
    return initialAgentLocalRegionHandoff &&
      eligible.includes(initialAgentLocalRegionHandoff.documentRefId)
      ? [initialAgentLocalRegionHandoff.documentRefId]
      : eligible;
  });
  const [representativeTargetId, setRepresentativeTargetId] = useState<
    string | null
  >(() => projectAutomationEligibleDocumentRefIds(project)[0] ?? null);
  const [photosToProcessPage, setPhotosToProcessPage] = useState(0);
  const [testPhotoPage, setTestPhotoPage] = useState(0);
  const [consent, setConsent] = useState(false);
  const [goalStarterFeedback, setGoalStarterFeedback] =
    useState<AiTreatmentGoalStarterFeedbackEvent | null>(null);
  const [artifact, setArtifact] = useState<AiTreatmentPlanArtifact | null>(
    null,
  );
  const [planSource, setPlanSource] = useState<
    'imported' | 'local-companion' | 'project-intent-handoff' | null
  >(null);
  const [projectIntentHandoffPending, setProjectIntentHandoffPending] =
    useState<{ id: number; canonicalText: string } | null>(null);
  const [projectIntentHandoffMeta, setProjectIntentHandoffMeta] = useState<{
    excludedLaneCounts: {
      capabilityGaps: number;
      oneOffActions: number;
      planningOnlyReads: number;
    };
    handoffFingerprint: string;
  } | null>(null);
  const [plannedProfile, setPlannedProfile] =
    useState<AiTreatmentPlanningProfile | null>(null);
  const [canary, setCanary] = useState<AiTreatmentCanaryResult | null>(null);
  const [canaryPlanFingerprint, setCanaryPlanFingerprint] = useState<
    string | null
  >(null);
  const [planComparison, setPlanComparison] =
    useState<AiTreatmentPlanComparisonResult | null>(null);
  const [companion, setCompanion] = useState<AiTreatmentCompanionState>({
    ready: false,
    label: 'Setup or import required',
  });
  const [companionChecking, setCompanionChecking] = useState(() =>
    aiTreatmentUsesLocalCompanion(import.meta.env.DEV),
  );
  const [planningProfile, setPlanningProfile] =
    useState<AiTreatmentPlanningProfile>(AI_TREATMENT_DEFAULT_PLANNING_PROFILE);
  const [error, setError] = useState<string | null>(null);
  const [planningFailure, setPlanningFailure] =
    useState<LocalPlanningFailure | null>(null);
  const [importRecoveryError, setImportRecoveryError] = useState<string | null>(
    null,
  );
  const [exampleInputError, setExampleInputError] = useState<string | null>(
    null,
  );
  const [capabilityGap, setCapabilityGap] = useState(false);
  const [capabilityGapProfile, setCapabilityGapProfile] =
    useState<AiTreatmentPlanningProfile | null>(null);
  /*
   * OAS M2 (ADR 0088) — AI Treatment's four "Mark Regions Locally" entries no
   * longer open a takeover of their own: they open the same region pause the
   * Agent Run opens, through the same hook. What each entry supplies is
   * display-only advice; the marking, treatment, preview, approval, receipt
   * and execution stay inside the satellite exactly as before.
   */
  const regionPause = useRegionPause({
    initiallyOpen:
      initialAgentLocalRegionHandoff !== null &&
      projectAutomationEligibleDocumentRefIds(project).includes(
        initialAgentLocalRegionHandoff.documentRefId,
      ),
    /*
     * Every field base initialised from the handoff is RETAINED, not merely
     * initial. Base held the reviewed goal, the suggestion query and the
     * suggested region in its own state and cleared all three only in the
     * surface's `onClose`, so a handoff whose document was not eligible for
     * the staged open still carried them into a pause opened later from one
     * of the four buttons. `advisoryTreatment` is absent because base never
     * initialised it from the handoff: it starts null and each button sets it.
     * A button's own `openPause` argument still overrides what it names —
     * `suggestionQuery` — exactly as base's setter overwrote that state.
     */
    retainedAdvice: {
      reviewedGoal: initialAgentLocalRegionHandoff?.reviewedGoal ?? null,
      suggestedRegion: initialAgentLocalRegionHandoff?.suggestion ?? null,
      suggestionQuery:
        initialAgentLocalRegionHandoff &&
        validRegionSuggestionQuery(initialAgentLocalRegionHandoff.reviewedGoal)
          ? initialAgentLocalRegionHandoff.reviewedGoal
          : null,
    },
    onCancelled: () => {
      returnFocusToRegionPauseEntry();
    },
    onSettled: () => {
      returnFocusToRegionPauseEntry();
    },
  });
  const [projectMissionOpen, setProjectMissionOpen] = useState(false);
  const [
    projectMissionReturnFocusRequest,
    setProjectMissionReturnFocusRequest,
  ] = useState(0);
  const [projectMissionMatchSet, setProjectMissionMatchSet] =
    useState<AiTreatmentProjectMissionMatchSet | null>(null);
  const [projectMissionDraft, setProjectMissionDraft] =
    useState<ProjectMissionHandoff | null>(null);
  const [projectMissionCriteriaPlanning, setProjectMissionCriteriaPlanning] =
    useState(false);
  const [consentNotice, setConsentNotice] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [preparedPreview, setPreparedPreview] = useState<{
    images: readonly AiTreatmentCompanionImage[];
    sources: readonly {
      dataUrl: string;
      label: string;
      role: AiTreatmentCompanionImageRole;
    }[];
  } | null>(null);
  const [preparingPreview, setPreparingPreview] = useState(false);
  const [modelActivity, setModelActivity] = useState<
    AiTreatmentPlanningActivity[]
  >([]);
  const [modelActivityOpen, setModelActivityOpen] = useState(false);
  const [previousAttemptActivity, setPreviousAttemptActivity] = useState(false);
  const [finalPlanningActivity, setFinalPlanningActivity] =
    useState<AiTreatmentPlanningActivity | null>(null);
  const [planningReceiptFeedback, setPlanningReceiptFeedback] = useState<{
    id: number;
    text: string;
  } | null>(null);
  const [planningReceiptCopyBusy, setPlanningReceiptCopyBusy] = useState(false);
  const [planningReceiptPendingAction, setPlanningReceiptPendingAction] =
    useState<'copy' | 'download' | null>(null);
  const [planImportBusy, setPlanImportBusy] = useState(false);
  const [planImportStatus, setPlanImportStatus] = useState('');
  const [reviewedPlanImportError, setReviewedPlanImportError] = useState<
    string | null
  >(null);
  const planningReceiptActionTokenRef = useRef(0);
  const invalidatePlanningReceiptAction = useCallback(() => {
    planningReceiptActionTokenRef.current += 1;
    setPlanningReceiptFeedback(null);
    setPlanningReceiptCopyBusy(false);
    setPlanningReceiptPendingAction(null);
  }, []);
  const [planningStartedAt, setPlanningStartedAt] = useState<number | null>(
    null,
  );
  const [planningElapsedSeconds, setPlanningElapsedSeconds] = useState(0);
  useEffect(() => {
    if (stage !== 'planning' || planningStartedAt === null) return;
    const timer = window.setInterval(
      () =>
        setPlanningElapsedSeconds(
          Math.max(0, Math.floor((Date.now() - planningStartedAt) / 1000)),
        ),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [planningStartedAt, stage]);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewTransferState, setPreviewTransferState] =
    useState<AiTreatmentPreviewTransferState>('local-only');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const skipComposeHeadingFocusRef = useRef(false);
  const exactPreviewRef = useRef<HTMLElement>(null);
  const recoveryCardRef = useRef<HTMLElement>(null);
  const canonicalConnectionControlRef = useRef<HTMLButtonElement>(null);
  const connectionStatusRef = useRef<HTMLDivElement>(null);
  const nextStepRef = useRef<HTMLElement>(null);
  const latestComposeIssueRef = useRef<AiTreatmentComposeIssue | null>(null);
  const canonicalPlanImportInputRef = useRef<HTMLInputElement>(null);
  const reviewedPlanImportControlRef = useRef<HTMLLabelElement>(null);
  const reviewedPlanImportErrorRef = useRef<HTMLParagraphElement>(null);
  const planComparisonRef = useRef<HTMLElement>(null);
  const focusPlanComparisonAfterAcceptRef = useRef(false);
  const composeErrorAlertRef = useRef<HTMLParagraphElement>(null);
  const [shouldFocusComposeError, setShouldFocusComposeError] = useState(false);
  const [recoveryFocusRequest, setRecoveryFocusRequest] = useState(0);
  const goalRef = useRef<HTMLTextAreaElement>(null);
  const originalExampleInputRef = useRef<HTMLInputElement>(null);
  const desiredExampleInputRef = useRef<HTMLInputElement>(null);
  const photosToProcessRef = useRef<HTMLFieldSetElement>(null);
  const testPhotoRef = useRef<HTMLFieldSetElement>(null);
  const returnToProjectRef = useRef<HTMLButtonElement>(null);
  const planningQualitySummaryRef = useRef<HTMLElement>(null);
  const consentRef = useRef<HTMLInputElement>(null);
  const capabilityGapRef = useRef<HTMLElement>(null);
  const localRegionCleanupButtonRef = useRef<HTMLButtonElement>(null);
  // Both pause outcomes return to the same entry affordance. A settled pause
  // and a discarded one differ in what the satellite already did, never in
  // where this host puts focus afterwards.
  const returnFocusToRegionPauseEntry = () => {
    window.requestAnimationFrame(() =>
      localRegionCleanupButtonRef.current?.focus(),
    );
  };
  const projectMissionButtonRef = useRef<HTMLButtonElement>(null);
  const projectMissionReviewButtonRef = useRef<HTMLButtonElement>(null);
  const projectMissionReturnTargetRef =
    useRef<ProjectMissionReturnTarget>('entry');
  const projectMissionMatchSetHeadingRef = useRef<HTMLHeadingElement>(null);
  const planningAbortControllerRef = useRef<AbortController | null>(null);
  const planningOperationTokenRef = useRef(0);
  const canaryOperationTokenRef = useRef(0);
  const activeCanaryOperationTokenRef = useRef<number | null>(null);
  const previewOperationTokenRef = useRef(0);
  const inputOperationTokenRef = useRef(0);
  const providerDispatchStartedRef = useRef(false);
  const exampleReadOperationTokenRef = useRef({ desired: 0, original: 0 });
  const planImportOperationTokenRef = useRef(0);
  const consumedProjectIntentHandoffIdsRef = useRef(new Set<number>());
  const settledProjectIntentHandoffIdsRef = useRef(new Set<number>());
  const planImportBusyOwnerTokenRef = useRef<number | null>(null);
  const companionStatusOperationTokenRef = useRef(0);
  const comparisonSessionRef = useRef<AiTreatmentPlanComparisonSession>(
    createAiTreatmentPlanComparisonSession(),
  );
  const comparisonBaselineRef =
    useRef<AiTreatmentPlanComparisonSnapshot | null>(null);
  const reviewSessionIdRef = useRef(0);
  const activeReviewSessionIdRef = useRef<number | null>(null);
  const canaryReviewBindingRef = useRef<AiTreatmentReviewBinding | null>(null);
  const acceptedReviewRef = useRef<{
    fingerprint: string;
    projectId: string;
    projectUpdatedAt: number;
    reviewSessionId: number;
  } | null>(null);
  const mountedRef = useRef(true);
  const sentPreviewSourcesRef = useRef<
    | readonly {
        dataUrl: string;
        label: string;
        role: AiTreatmentCompanionImageRole;
      }[]
    | null
  >(null);
  const currentProjectRef = useRef({
    id: project.id,
    updatedAt: project.updatedAt,
  });
  currentProjectRef.current = { id: project.id, updatedAt: project.updatedAt };
  const observedProjectRevisionRef = useRef(currentProjectRef.current);
  const eligible = useMemo(
    () => projectAutomationEligibleDocumentRefIds(project),
    [project],
  );
  const summary = useMemo(
    () => summarizeProjectAutomationSources(project.documents),
    [project],
  );
  const projectDocumentsById = useMemo(
    () => new Map(project.documents.map((document) => [document.id, document])),
    [project.documents],
  );
  const previewableProjectRefIds = useMemo(
    () =>
      project.documents
        .filter((document) =>
          aiTreatmentPlanningPreviewIsAvailable(document.thumbnail),
        )
        .map((document) => document.id),
    [project.documents],
  );
  const normalizedTeachingProjectRefs = useMemo(
    () =>
      aiTreatmentNormalizedTeachingProjectRefs(
        teachingProjectRefs,
        previewableProjectRefIds,
      ),
    [previewableProjectRefIds, teachingProjectRefs],
  );
  const teachingProjectRefIds = useMemo(
    () =>
      aiTreatmentProjectTeachingRefIds(
        normalizedTeachingProjectRefs,
        project.documents.map((document) => document.id),
      ),
    [normalizedTeachingProjectRefs, project.documents],
  );
  const rolloutTargetIds = useMemo(
    () =>
      aiTreatmentRolloutTargetIds(selected, eligible, teachingProjectRefIds),
    [eligible, selected, teachingProjectRefIds],
  );
  const selectedTargetIds = useMemo(
    () => new Set(rolloutTargetIds),
    [rolloutTargetIds],
  );
  const projectMissionScopeFrozen = aiTreatmentProjectMissionScopeIsFrozen(
    projectMissionDraft,
    projectMissionMatchSet,
  );
  const selectedSummary = useMemo(
    () => summary.filter((item) => selectedTargetIds.has(item.refId)),
    [selectedTargetIds, summary],
  );
  const selectedOriginalReadAccessCount = useMemo(
    () =>
      selectedSummary.reduce(
        (count, item) =>
          count + (item.status === 'verification-needed' ? 1 : 0),
        0,
      ),
    [selectedSummary],
  );
  const photosToProcessPageResult = useMemo(
    () => aiTreatmentTargetListPage(summary, photosToProcessPage),
    [photosToProcessPage, summary],
  );
  const testPhotoPageResult = useMemo(
    () => aiTreatmentTargetListPage(selectedSummary, testPhotoPage),
    [selectedSummary, testPhotoPage],
  );
  const selectedSavedPlanningPreviewAvailable = useMemo(
    () =>
      project.documents.some(
        (document) =>
          selectedTargetIds.has(document.id) &&
          aiTreatmentPlanningPreviewIsAvailable(document.thumbnail),
      ),
    [project.documents, selectedTargetIds],
  );
  const representativeTarget = useMemo(
    () =>
      selectedSummary.find((item) => item.refId === representativeTargetId) ??
      selectedSummary[0],
    [representativeTargetId, selectedSummary],
  );
  const originalProjectDocument = useMemo(
    () =>
      projectDocumentsById.get(
        normalizedTeachingProjectRefs.originalRefId ?? '',
      ) ?? null,
    [normalizedTeachingProjectRefs.originalRefId, projectDocumentsById],
  );
  const desiredProjectDocument = useMemo(
    () =>
      projectDocumentsById.get(
        normalizedTeachingProjectRefs.desiredRefId ?? '',
      ) ?? null,
    [normalizedTeachingProjectRefs.desiredRefId, projectDocumentsById],
  );
  const representativeTargetDocument = useMemo(
    () => projectDocumentsById.get(representativeTargetId ?? '') ?? null,
    [projectDocumentsById, representativeTargetId],
  );
  useEffect(() => {
    setPhotosToProcessPage(
      (current) => aiTreatmentTargetListPage(summary, current).page,
    );
  }, [summary]);
  useEffect(() => {
    setTestPhotoPage((current) => {
      const representativeIndex = selectedSummary.findIndex(
        (source) => source.refId === representativeTargetId,
      );
      return representativeIndex >= 0
        ? Math.floor(representativeIndex / AI_TREATMENT_TARGET_LIST_PAGE_SIZE)
        : aiTreatmentTargetListPage(selectedSummary, current).page;
    });
  }, [representativeTargetId, selectedSummary]);
  const originalProjectThumbnail = isBoundedLocalLibraryThumbnail(
    originalProjectDocument?.thumbnail,
  )
    ? originalProjectDocument.thumbnail
    : null;
  const desiredProjectThumbnail = isBoundedLocalLibraryThumbnail(
    desiredProjectDocument?.thumbnail,
  )
    ? desiredProjectDocument.thumbnail
    : null;
  const representativeTargetThumbnail = isBoundedLocalLibraryThumbnail(
    representativeTargetDocument?.thumbnail,
  )
    ? representativeTargetDocument.thumbnail
    : null;
  const originalTeachingReview = originalProjectThumbnail
    ? {
        ...aiTreatmentProjectTeachingReviewCopy(
          'original',
          originalProjectDocument?.title ?? 'Project image',
        ),
        dataUrl: originalProjectThumbnail,
      }
    : original
      ? {
          alt: 'Teaching example original: ' + original.file.name,
          caption: 'Original · ' + original.file.name,
          dataUrl: original.preview,
        }
      : null;
  const desiredTeachingReview = desiredProjectThumbnail
    ? {
        ...aiTreatmentProjectTeachingReviewCopy(
          'desired',
          desiredProjectDocument?.title ?? 'Project image',
        ),
        dataUrl: desiredProjectThumbnail,
      }
    : desired
      ? {
          alt: 'Teaching example desired result: ' + desired.file.name,
          caption: 'Desired Result · ' + desired.file.name,
          dataUrl: desired.preview,
        }
      : null;
  const exampleValidation = aiTreatmentComposeExampleValidation(
    original,
    desired,
    originalProjectDocument !== null,
    desiredProjectDocument !== null,
  );
  const exampleIssue = exampleValidation.issue;
  const exampleError = exampleValidation.error;
  const effectiveGoal =
    goal.trim() ||
    (mode === 'example'
      ? 'Match the supplied desired result while preserving the subject.'
      : '');
  const goalSafety = useMemo(() => inspectPlanningGoalSafety(goal), [goal]);
  // Advisory only: this local classifier never changes consent, goal text, or the provider request.
  const localSpatialTreatmentPreflight = useMemo(
    () => inspectLocalSpatialTreatmentPreflight(goal),
    [goal],
  );
  const representativeTargetName = aiTreatmentRepresentativeTargetName(
    representativeTarget?.title,
  );
  const representativeTargetPreviewAvailable =
    aiTreatmentPlanningPreviewIsAvailable(representativeTargetThumbnail);
  const companionPreviewSources = useMemo(
    (): readonly {
      dataUrl: string;
      label: string;
      role: AiTreatmentCompanionImageRole;
    }[] => [
      ...(mode === 'example' && (originalProjectThumbnail ?? original?.preview)
        ? [
            {
              dataUrl: originalProjectThumbnail ?? original!.preview,
              label: AI_TREATMENT_COMPANION_IMAGE_LABELS.original,
              role: 'before' as const,
            },
          ]
        : []),
      ...(mode === 'example' && (desiredProjectThumbnail ?? desired?.preview)
        ? [
            {
              dataUrl: desiredProjectThumbnail ?? desired!.preview,
              label: AI_TREATMENT_COMPANION_IMAGE_LABELS.desired,
              role: 'desired-after' as const,
            },
          ]
        : []),
      ...(representativeTargetThumbnail
        ? [
            {
              dataUrl: representativeTargetThumbnail,
              label: AI_TREATMENT_COMPANION_IMAGE_LABELS.target,
              role: 'target' as const,
            },
          ]
        : []),
    ],
    [
      desired,
      desiredProjectThumbnail,
      mode,
      original,
      originalProjectThumbnail,
      representativeTargetThumbnail,
    ],
  );
  const expectedPreviewCount = mode === 'example' ? 3 : 1;
  const currentPreviewSourcesRef = useRef(companionPreviewSources);
  currentPreviewSourcesRef.current = companionPreviewSources;
  const previewsReady =
    preparedPreview?.sources === companionPreviewSources &&
    preparedPreview.images.length === expectedPreviewCount;
  const isDevelopment = aiTreatmentUsesLocalCompanion(import.meta.env.DEV);
  const advertisedPlanningProfiles = aiTreatmentAdvertisedPlanningProfiles(
    companion.planningProfiles,
  );
  const capabilityGapCanTryDetailedPlan =
    aiTreatmentCapabilityGapCanTryDetailedPlan(
      capabilityGapProfile,
      advertisedPlanningProfiles,
      localSpatialTreatmentPreflight.recommendation !== 'none',
    );
  const capabilityGapPresentation = aiTreatmentCapabilityGapPresentation(
    localSpatialTreatmentPreflight.recommendation !== 'none',
  );
  const selectedPlanningProfile = aiTreatmentPlanningProfileSelection(
    planningProfile,
    advertisedPlanningProfiles,
  );
  const selectedPlanningProfileAvailable = advertisedPlanningProfiles.some(
    (profile) => profile.id === selectedPlanningProfile,
  );
  const firstScreenConnection = aiTreatmentFirstScreenConnectionCopy({
    checking: companionChecking,
    profiles: advertisedPlanningProfiles,
    ready: companion.ready,
  });
  const geminiRequestPreflight = aiTreatmentGeminiRequestPreflight({
    companionReady: companion.ready,
    consent,
    expectedPreviewCount,
    hasLocalCanaryRunner: executionReady && Boolean(onRunCanary),
    preparedPreviewRoles:
      preparedPreview?.images.map((image) => image.role) ?? [],
    previewsReady,
    profile: selectedPlanningProfile,
    representativeTargetName,
    rolloutTargetCount: rolloutTargetIds.length,
    transferState: previewTransferState,
    usesLocalCompanion: isDevelopment,
  });
  const planReadyLead = aiTreatmentPlanReadyLead(
    planSource,
    planComparison !== null,
  );
  const approvalContext = useMemo<AiTreatmentApprovalContext>(() => {
    if (planSource !== 'local-companion') {
      return {
        planSource: 'imported-plan',
        intentMode: 'unknown',
        plannerRole: 'unknown',
      };
    }
    const planningActivity = aiTreatmentPlanningActivityProvenance(
      plannedProfile ?? selectedPlanningProfile,
      finalPlanningActivity,
    );
    return {
      planSource: 'local-companion',
      intentMode: mode === 'example' ? 'teach-by-example' : 'describe-goal',
      plannerRole: plannedProfile ?? selectedPlanningProfile,
      ...(planningActivity ? { planningActivity } : {}),
    };
  }, [
    // These are the direct scalar/immutable inputs to the derived context;
    // memoization changes identity only when receipt content can change.
    finalPlanningActivity,
    mode,
    plannedProfile,
    planSource,
    selectedPlanningProfile,
  ]);

  // ── 4. Planning receipts, plan acceptance, and approval binding ──

  const announcePlanningReceipt = useCallback((token: number, text: string) => {
    if (token !== planningReceiptActionTokenRef.current) return;
    setPlanningReceiptFeedback((current) => ({
      id: (current?.id ?? 0) + 1,
      text,
    }));
  }, []);
  const planningReceiptText = useCallback(() => {
    if (!artifact) return null;
    return aiTreatmentPlanningReceiptForAction(artifact, approvalContext);
  }, [approvalContext, artifact]);
  const copyPlanningReceipt = useCallback(async () => {
    const token = planningReceiptActionTokenRef.current + 1;
    planningReceiptActionTokenRef.current = token;
    setPlanningReceiptCopyBusy(true);
    setPlanningReceiptPendingAction('copy');
    announcePlanningReceipt(
      token,
      aiTreatmentPlanningReceiptPendingCopy('copy'),
    );
    try {
      const serialized = planningReceiptText();
      if (!serialized) {
        announcePlanningReceipt(token, aiTreatmentPlanningReceiptFailureCopy());
        return;
      }
      await navigator.clipboard.writeText(serialized);
      announcePlanningReceipt(
        token,
        'Planning receipt copied. Planner metadata is unverified; actual usage is unavailable.',
      );
    } catch {
      announcePlanningReceipt(
        token,
        'Could not copy the planning receipt. Download the local JSON instead.',
      );
    } finally {
      if (token === planningReceiptActionTokenRef.current) {
        setPlanningReceiptCopyBusy(false);
        setPlanningReceiptPendingAction(null);
      }
    }
  }, [announcePlanningReceipt, planningReceiptText]);
  const downloadPlanningReceipt = useCallback(() => {
    const token = planningReceiptActionTokenRef.current + 1;
    planningReceiptActionTokenRef.current = token;
    setPlanningReceiptCopyBusy(true);
    setPlanningReceiptPendingAction('download');
    announcePlanningReceipt(
      token,
      aiTreatmentPlanningReceiptPendingCopy('download'),
    );
    try {
      const serialized = planningReceiptText();
      if (!serialized) {
        announcePlanningReceipt(token, aiTreatmentPlanningReceiptFailureCopy());
        return;
      }
      saveTextFile(
        automationPlanningReceiptFilename(),
        serialized,
        'application/json;charset=utf-8',
      );
      announcePlanningReceipt(
        token,
        'Planning receipt download started. Planner metadata is unverified; actual usage is unavailable.',
      );
    } catch {
      announcePlanningReceipt(
        token,
        'Could not download the planning receipt. Try Copy Planning Receipt instead.',
      );
    } finally {
      if (token === planningReceiptActionTokenRef.current) {
        setPlanningReceiptCopyBusy(false);
        setPlanningReceiptPendingAction(null);
      }
    }
  }, [announcePlanningReceipt, planningReceiptText]);
  const planningReceiptAvailable =
    planSource !== 'project-intent-handoff' && Boolean(planningReceiptText());
  const clearReviewAuthority = useCallback(() => {
    canaryReviewBindingRef.current = null;
    setCanary(null);
    setCanaryPlanFingerprint(null);
    setApproving(false);
    invalidatePlanningReceiptAction();
  }, [invalidatePlanningReceiptAction]);
  const clearComparisonSession = useCallback(() => {
    comparisonSessionRef.current = createAiTreatmentPlanComparisonSession();
    comparisonBaselineRef.current = null;
    activeReviewSessionIdRef.current = null;
    acceptedReviewRef.current = null;
    setPlanComparison(null);
    clearReviewAuthority();
  }, [clearReviewAuthority]);
  const acceptPlan = useCallback(
    (
      candidate: AiTreatmentPlanArtifact,
      source: 'imported' | 'local-companion' | 'project-intent-handoff',
      profile: AiTreatmentPlanningProfile | null,
      representativeId: string | null,
      intentMode: AiTreatmentMode,
    ): AiTreatmentReviewBinding | null => {
      const previous = comparisonBaselineRef.current;
      const failComparison = (message: string): null => {
        const hasRestorablePriorPlan =
          previous !== null &&
          artifact !== null &&
          planSource !== null &&
          artifact.projectId === project.id &&
          artifact.projectUpdatedAt === project.updatedAt;
        const recovery = aiTreatmentComparisonFailureRecovery(
          source === 'project-intent-handoff' ? 'imported' : source,
          hasRestorablePriorPlan,
        );
        clearReviewAuthority();
        activeReviewSessionIdRef.current = null;
        acceptedReviewRef.current = null;
        setPlanComparison(null);
        setFinalPlanningActivity(null);
        if (recovery.usesImportRecovery) {
          setError(null);
          setImportRecoveryError(
            'The Gemini plan could not be imported for this project.',
          );
        } else {
          setError(message);
        }
        if (recovery.restoresPriorReview && artifact) {
          reviewSessionIdRef.current += 1;
          activeReviewSessionIdRef.current = reviewSessionIdRef.current;
          acceptedReviewRef.current = {
            fingerprint: artifact.planFingerprint,
            projectId: project.id,
            projectUpdatedAt: project.updatedAt,
            reviewSessionId: reviewSessionIdRef.current,
          };
        }
        setStage(recovery.stage);
        return null;
      };
      const origin =
        source === 'imported' || source === 'project-intent-handoff'
          ? {
              plan: 'imported' as const,
              prompt: 'unknown' as const,
              effort: 'unknown' as const,
            }
          : {
              plan: 'local-companion' as const,
              prompt: intentMode,
              effort:
                profile === 'reasoning'
                  ? ('detailed' as const)
                  : ('fast' as const),
            };
      const prepared = prepareAiTreatmentPlanComparisonSnapshot(
        comparisonSessionRef.current,
        candidate,
        {
          project,
          origin,
          ...(representativeId
            ? { representativeTargetId: representativeId }
            : {}),
        },
      );
      if (!prepared.snapshot) {
        return failComparison(
          'The current plan could not be prepared for local review.',
        );
      }
      const comparison = previous
        ? compareAiTreatmentPlanSnapshots(previous, prepared.snapshot)
            .comparison
        : null;
      if (previous && !comparison) {
        return failComparison(
          'The current plan could not be compared locally.',
        );
      }
      comparisonBaselineRef.current = prepared.snapshot;
      reviewSessionIdRef.current += 1;
      activeReviewSessionIdRef.current = reviewSessionIdRef.current;
      const binding = {
        planFingerprint: candidate.planFingerprint,
        reviewSessionId: reviewSessionIdRef.current,
      };
      acceptedReviewRef.current = {
        fingerprint: candidate.planFingerprint,
        projectId: project.id,
        projectUpdatedAt: project.updatedAt,
        reviewSessionId: binding.reviewSessionId,
      };
      clearReviewAuthority();
      setPlanComparison(comparison);
      focusPlanComparisonAfterAcceptRef.current = comparison !== null;
      setArtifact(candidate);
      setPlanSource(source);
      // Imported plans and Project Intent handoffs begin an independent review
      // boundary. Do not let a later local plan inherit an older Mission.
      if (source === 'imported' || source === 'project-intent-handoff') {
        setProjectMissionDraft(null);
        setProjectMissionMatchSet(null);
      }
      if (source !== 'project-intent-handoff')
        setProjectIntentHandoffMeta(null);
      setPlannedProfile(profile);
      if (source === 'imported' || source === 'project-intent-handoff')
        setFinalPlanningActivity(null);
      setStage('plan-ready');
      return binding;
    },
    [artifact, clearReviewAuthority, planSource, project],
  );
  const onApprove = async (
    candidate: AiTreatmentPlanArtifact,
    candidateCanary: AiTreatmentCanaryResult,
  ) => {
    const reparsed = aiTreatmentReparseArtifactForAction(candidate);
    const reviewedArtifact = reparsed.artifact;
    const issues = reviewedArtifact
      ? validateAiTreatmentPlanForProject(project, reviewedArtifact)
      : reparsed.errors;
    if (
      !reviewedArtifact ||
      !aiTreatmentCanApprove(
        canaryPlanFingerprint,
        reviewedArtifact,
        canaryReviewBindingRef.current,
        activeReviewSessionIdRef.current,
      ) ||
      issues.length
    ) {
      invalidatePlanningReceiptAction();
      setArtifact(null);
      setCanary(null);
      setCanaryPlanFingerprint(null);
      setError(
        reviewedArtifact && issues.length
          ? issues.join(' ')
          : FRESH_PLAN_GUIDANCE,
      );
      setStage('compose');
      throw new Error(FRESH_PLAN_GUIDANCE);
    }
    setArtifact(reviewedArtifact);
    const projectMissionScope = aiTreatmentProjectMissionScopeForHandoff({
      artifactTargetIds: reviewedArtifact.selectedProjectRefIds,
      canaryDocumentRefId: candidateCanary.document.documentRefId,
      handoff: projectMissionDraft,
      matchSet: projectMissionMatchSet,
      planSource,
      project,
      representativeTargetId,
      rolloutTargetIds,
      teachingProjectRefIds,
    });
    return submitApprovedTreatment(
      reviewedArtifact,
      candidateCanary,
      approvalContext,
      projectMissionScope ?? undefined,
    );
  };
  const composeIssues = aiTreatmentComposeIssues({
    companionReady: companion.ready,
    connectionChecking: companionChecking,
    hasCapabilityGap: capabilityGap,
    hasComposeError: error !== null,
    hasConsent: consent,
    exampleIssue,
    hasGoal: goal.trim().length > 0,
    hasPlanningRecovery:
      planningFailure !== null || importRecoveryError !== null,
    hasPreviewableSelectedPhoto: selectedSavedPlanningPreviewAvailable,
    hasAdvertisedPlanningRoute: advertisedPlanningProfiles.length > 0,
    hasSelectedPhoto: rolloutTargetIds.length > 0,
    isExampleMode: mode === 'example',
    planningRouteAvailable: selectedPlanningProfileAvailable,
    previewsReady,
    representativePreviewAvailable: representativeTargetPreviewAvailable,
    unsafeGoalMessage: goalSafety.safe ? null : goalSafety.message,
  });
  const blockers = aiTreatmentGenerationBlockerCopy(composeIssues);

  // ── 5. Recovery, companion status, cancellation, and lifecycle fences ──

  const showImportRecovery = (message: string) => {
    setPlanningFailure(null);
    setImportRecoveryError(message);
    setShouldFocusComposeError(false);
    setError(null);
    setRecoveryFocusRequest((current) => current + 1);
  };

  const refreshCompanionStatus = useCallback(async () => {
    if (!active || !isDevelopment) return;
    const operationToken = companionStatusOperationTokenRef.current + 1;
    companionStatusOperationTokenRef.current = operationToken;
    setCompanionChecking(true);
    try {
      const { getAiTreatmentCompanionStatus } =
        await import('@/lib/automation/provider/aiTreatmentCompanion');
      const status = await getAiTreatmentCompanionStatus();
      if (
        !aiTreatmentCompanionStatusOperationIsCurrent(
          operationToken,
          companionStatusOperationTokenRef.current,
        )
      )
        return;
      setCompanion(
        status.ready
          ? {
              ready: true,
              label: `${status.provider ?? 'Local Gemini'} · ${status.model ?? 'ready'}`,
              planningProfiles: status.planningProfiles,
            }
          : { ready: false, label: 'Setup or import required' },
      );
    } catch {
      if (
        !aiTreatmentCompanionStatusOperationIsCurrent(
          operationToken,
          companionStatusOperationTokenRef.current,
        )
      )
        return;
      setCompanion({ ready: false, label: 'Setup or import required' });
    } finally {
      if (
        aiTreatmentCompanionStatusOperationIsCurrent(
          operationToken,
          companionStatusOperationTokenRef.current,
        )
      )
        setCompanionChecking(false);
    }
  }, [active, isDevelopment]);

  const abandonPlanning = () => {
    planningOperationTokenRef.current += 1;
    planningAbortControllerRef.current?.abort();
    planningAbortControllerRef.current = null;
  };
  const cancelPlanning = () => {
    sentPreviewSourcesRef.current =
      preparedPreview?.sources ?? companionPreviewSources;
    setPreviewTransferState('sent-or-may-have-been-sent');
    abandonPlanning();
    invalidatePlanningReceiptAction();
    providerDispatchStartedRef.current = false;
    setConsent(false);
    setConsentNotice(
      'The prior request was sent or may have been sent. Confirm again before another provider attempt.',
    );
    setArtifact(null);
    setPlanSource(null);
    setProjectIntentHandoffMeta(null);
    setPlannedProfile(null);
    clearReviewAuthority();
    setFinalPlanningActivity(null);
    setModelActivityOpen(true);
    setError(null);
    setImportRecoveryError(null);
    setPlanningFailure(localPlanningFailure('cancelled'));
    setRecoveryFocusRequest((current) => current + 1);
    setCapabilityGap(false);
    setStage('compose');
  };
  const clearProviderConsent = (change: AiTreatmentConsentMaterialChange) => {
    if (!consent || !aiTreatmentConsentRequiresReconfirmation(change)) return;
    setConsent(false);
    setConsentNotice('Review and confirm the updated provider consent.');
  };

  useEffect(() => {
    if (projectMissionOpen || projectMissionReturnFocusRequest === 0) return;
    // The parent dialog restores its own focus while the mission screen
    // unmounts. Wait for that render and its queued focus work before placing
    // focus on the exact opener that launched this local sub-workflow.
    let innerFrame: number | null = null;
    const outerFrame = window.requestAnimationFrame(() => {
      innerFrame = window.requestAnimationFrame(() =>
        (projectMissionReturnTargetRef.current === 'review'
          ? projectMissionReviewButtonRef.current
          : projectMissionButtonRef.current
        )?.focus({ preventScroll: true }),
      );
    });
    return () => {
      window.cancelAnimationFrame(outerFrame);
      if (innerFrame !== null) window.cancelAnimationFrame(innerFrame);
    };
  }, [projectMissionOpen, projectMissionReturnFocusRequest]);
  useEffect(() => {
    if (!aiTreatmentShouldFocusStageHeading(skipComposeHeadingFocusRef.current))
      return;
    headingRef.current?.focus();
  }, [stage]);
  useEffect(() => {
    if (
      stage !== 'plan-ready' ||
      !planComparison ||
      !focusPlanComparisonAfterAcceptRef.current
    )
      return;
    focusPlanComparisonAfterAcceptRef.current = false;
    planComparisonRef.current?.focus();
  }, [planComparison, stage]);
  useEffect(() => {
    if (stage !== 'compose' || !error || !shouldFocusComposeError) return;
    composeErrorAlertRef.current?.focus();
    setShouldFocusComposeError(false);
  }, [error, shouldFocusComposeError, stage]);
  useEffect(() => {
    if (recoveryFocusRequest === 0) return;
    recoveryCardRef.current?.focus();
  }, [recoveryFocusRequest]);
  useEffect(() => {
    if (!reviewedPlanImportError) return;
    if (reviewedPlanImportErrorRef.current) {
      reviewedPlanImportErrorRef.current.focus();
      return;
    }
    reviewedPlanImportControlRef.current?.focus();
  }, [reviewedPlanImportError]);
  useEffect(() => {
    onCanaryRunningChange?.(stage === 'canary-running');
    return () => onCanaryRunningChange?.(false);
  }, [onCanaryRunningChange, stage]);
  useEffect(() => {
    onPlanningChange?.(stage === 'planning' || projectMissionCriteriaPlanning);
    return () => onPlanningChange?.(false);
  }, [onPlanningChange, projectMissionCriteriaPlanning, stage]);
  useEffect(() => {
    if (capabilityGap) capabilityGapRef.current?.focus();
  }, [capabilityGap]);
  useLayoutEffect(() => {
    const allowedStage = aiTreatmentStageForBuild(stage, isDevelopment);
    if (allowedStage !== stage) setStage(allowedStage);
  }, [isDevelopment, stage]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      mountedRef.current = false;
      abandonPlanning();
      invalidatePlanningReceiptAction();
      previewOperationTokenRef.current += 1;
      exampleReadOperationTokenRef.current.original += 1;
      exampleReadOperationTokenRef.current.desired += 1;
      planImportOperationTokenRef.current += 1;
      comparisonBaselineRef.current = null;
      activeReviewSessionIdRef.current = null;
      canaryReviewBindingRef.current = null;
      acceptedReviewRef.current = null;
    },
    [invalidatePlanningReceiptAction],
  );
  useEffect(() => {
    // A project revision changes the proof boundary. Delayed file reads and
    // planner responses from the prior revision must not populate this view.
    const previous = observedProjectRevisionRef.current;
    const revised =
      previous.id !== project.id || previous.updatedAt !== project.updatedAt;
    observedProjectRevisionRef.current = {
      id: project.id,
      updatedAt: project.updatedAt,
    };
    if (!revised) return;
    // A mission match is correlation-only to one local project snapshot. Never
    // present it as current after the project itself changes.
    setProjectMissionMatchSet(null);
    setProjectMissionDraft(null);
    setProjectMissionOpen(false);
    clearComparisonSession();
    setArtifact(null);
    setPlanSource(null);
    setProjectIntentHandoffMeta(null);
    setPlannedProfile(null);
    setFinalPlanningActivity(null);
    setError(null);
    const providerDispatchStarted = providerDispatchStartedRef.current;
    planImportOperationTokenRef.current += 1;
    inputOperationTokenRef.current += 1;
    abandonPlanning();
    if (stage !== 'planning') {
      setStage((current) =>
        current === 'plan-ready' ||
        current === 'review' ||
        current === 'canary-running'
          ? 'compose'
          : current,
      );
      return;
    }
    providerDispatchStartedRef.current = false;
    setConsent(false);
    setConsentNotice(
      providerDispatchStarted
        ? 'The prior request was sent or may have been sent. Confirm again before another provider attempt.'
        : 'The project changed while planning. Review the current preview and confirm again before another provider attempt.',
    );
    if (providerDispatchStarted) {
      sentPreviewSourcesRef.current ??= companionPreviewSources;
      setPreviewTransferState('sent-or-may-have-been-sent');
    }
    setPlanningFailure(localPlanningFailure('cancelled'));
    setRecoveryFocusRequest((current) => current + 1);
    setStage('compose');
  }, [
    clearComparisonSession,
    companionPreviewSources,
    project.id,
    project.updatedAt,
    stage,
  ]);
  // A project update can replace the representative thumbnail without a
  // local input event. Clear it before paint so stale bytes are never shown,
  // consented to, or reused while React reconciles that update.
  useLayoutEffect(() => {
    const providerDispatchStarted = providerDispatchStartedRef.current;
    if (planningAbortControllerRef.current) {
      abandonPlanning();
      providerDispatchStartedRef.current = false;
      setStage((current) => (current === 'planning' ? 'compose' : current));
      if (providerDispatchStarted) {
        setConsentNotice(
          'The prior request was sent or may have been sent. Confirm again before another provider attempt.',
        );
      }
    }
    previewOperationTokenRef.current += 1;
    planImportOperationTokenRef.current += 1;
    inputOperationTokenRef.current += 1;
    setPreparedPreview(null);
    setPreparingPreview(false);
    setPreviewError(null);
    if (sentPreviewSourcesRef.current !== companionPreviewSources)
      sentPreviewSourcesRef.current = null;
    setPreviewTransferState(
      providerDispatchStarted ||
        sentPreviewSourcesRef.current === companionPreviewSources
        ? 'sent-or-may-have-been-sent'
        : 'local-only',
    );
    setConsent(false);
  }, [companionPreviewSources]);
  useEffect(() => {
    const nextRepresentativeTargetId = aiTreatmentRepresentativeTargetSelection(
      rolloutTargetIds,
      eligible,
      representativeTargetId,
    );
    if (representativeTargetId !== nextRepresentativeTargetId)
      setRepresentativeTargetId(nextRepresentativeTargetId);
  }, [eligible, representativeTargetId, rolloutTargetIds]);
  useEffect(() => {
    if (!active || !import.meta.env.DEV) return;
    void refreshCompanionStatus();
    const recheckOnFocus = () => {
      void refreshCompanionStatus();
    };
    window.addEventListener('focus', recheckOnFocus);
    return () => {
      companionStatusOperationTokenRef.current += 1;
      window.removeEventListener('focus', recheckOnFocus);
    };
  }, [active, refreshCompanionStatus]);
  useEffect(() => {
    if (
      stage !== 'planning' &&
      consent &&
      advertisedPlanningProfiles.length > 0 &&
      !selectedPlanningProfileAvailable
    ) {
      setConsent(false);
      setConsentNotice(
        'The selected planning route is no longer available. Review the exact preview and confirm a currently available route before another provider attempt.',
      );
    }
  }, [
    advertisedPlanningProfiles.length,
    consent,
    selectedPlanningProfileAvailable,
    stage,
  ]);

  // ── 6. Scope, file, and handoff mutations with consent invalidation ──

  const invalidatePreparedPreview = useCallback(() => {
    previewOperationTokenRef.current += 1;
    planImportOperationTokenRef.current += 1;
    inputOperationTokenRef.current += 1;
    sentPreviewSourcesRef.current = null;
    setPreparedPreview(null);
    setPreparingPreview(false);
    setPreviewError(null);
    setPreviewTransferState('local-only');
    // Every captured identity is a ref or useState setter, so the invalidator
    // remains stable while still reading the live operation tokens.
  }, []);
  const invalidate = () => {
    abandonPlanning();
    clearReviewAuthority();
    activeReviewSessionIdRef.current = null;
    acceptedReviewRef.current = null;
    setPlanComparison(null);
    planImportOperationTokenRef.current += 1;
    inputOperationTokenRef.current += 1;
    setArtifact(null);
    setPlanSource(null);
    setProjectIntentHandoffMeta(null);
    setPlannedProfile(null);
    setFinalPlanningActivity(null);
    setShouldFocusComposeError(false);
    setError(null);
    setPlanningFailure(null);
    setCapabilityGap(false);
    setCapabilityGapProfile(null);
    if (stage === 'review' || stage === 'plan-ready') setStage('compose');
  };
  const markProjectMissionLocallyModified = () => {
    setProjectMissionMatchSet((current) =>
      aiTreatmentProjectMissionMatchSetAfterLocalEdit(current),
    );
  };
  const openProjectMission = (returnTarget: ProjectMissionReturnTarget) => {
    projectMissionReturnTargetRef.current = returnTarget;
    setProjectMissionOpen(true);
  };
  const confirmProjectMission = (handoff: ProjectMissionHandoff) => {
    const targetIds = aiTreatmentProjectMissionTargetIds(
      handoff.selectedTargetIds,
      eligible,
    );
    const representativeId = aiTreatmentRepresentativeTargetSelection(
      targetIds,
      eligible,
      handoff.representativeTargetId,
    );
    if (!representativeId) return;
    const materialChange = aiTreatmentProjectMissionHasMaterialChange(
      {
        goal,
        representativeTargetId,
        targetIds: rolloutTargetIds,
      },
      { ...handoff, representativeTargetId: representativeId },
    );
    // Project Mission is a local scope handoff. A changed scope deliberately
    // clears teaching sources because the new match set is now the only input
    // scope for the later, separately consented representative preview.
    if (materialChange) {
      clearProviderConsent('mode');
      setConsent(false);
      setConsentNotice(null);
      invalidatePreparedPreview();
      invalidate();
      setOriginal(null);
      setDesired(null);
      setTeachingProjectRefs({ originalRefId: null, desiredRefId: null });
      setMode('goal');
      setGoal(handoff.goal);
      setSelected(targetIds);
      setRepresentativeTargetId(representativeId);
    }
    setProjectMissionDraft({
      ...handoff,
      representativeTargetId: representativeId,
      selectedTargetIds: targetIds,
    });
    setProjectMissionMatchSet({
      criteriaFingerprint: fingerprintProjectTargetCriteriaV1(handoff.criteria),
      locallyModified: false,
    });
    setProjectMissionOpen(false);
    if (materialChange) setStage('compose');
    window.requestAnimationFrame(() =>
      (projectMissionMatchSetHeadingRef.current ?? headingRef.current)?.focus(),
    );
  };
  const toggle = (id: string) => {
    if (projectMissionScopeFrozen) return;
    // Non-representative batch membership never leaves the device. It changes
    // the later approval target set, not provider content, so preserve both the
    // exact preview and provider consent. A representative removal does change
    // provider bytes and must invalidate both before paint.
    if (id === representativeTargetId) {
      clearProviderConsent('representative-target');
      invalidatePreparedPreview();
    }
    invalidate();
    markProjectMissionLocallyModified();
    setSelected((current) =>
      aiTreatmentToggledSelectedTargets(current, id, eligible),
    );
  };
  const selectTeachingProjectRef = (
    role: 'originalRefId' | 'desiredRefId',
    refId: string | null,
  ) => {
    const next = aiTreatmentNormalizedTeachingProjectRefs(
      { ...normalizedTeachingProjectRefs, [role]: refId },
      previewableProjectRefIds,
    );
    if (
      next.originalRefId === normalizedTeachingProjectRefs.originalRefId &&
      next.desiredRefId === normalizedTeachingProjectRefs.desiredRefId
    )
      return;
    clearProviderConsent('example-content');
    invalidatePreparedPreview();
    invalidate();
    markProjectMissionLocallyModified();
    setTeachingProjectRefs(next);
    // A project source replaces only its matching external slot. This keeps
    // each role unambiguous while preserving the other external example.
    if (role === 'originalRefId' && next.originalRefId !== null)
      setOriginal(null);
    if (role === 'desiredRefId' && next.desiredRefId !== null) setDesired(null);
  };
  const selectRepresentativeTarget = (id: string) => {
    if (projectMissionScopeFrozen) return;
    if (id === representativeTargetId) return;
    clearProviderConsent('representative-target');
    invalidatePreparedPreview();
    invalidate();
    markProjectMissionLocallyModified();
    setRepresentativeTargetId(id);
  };
  const chooseFile = async (
    role: 'original' | 'desired',
    file: File | null,
    input: HTMLInputElement,
  ) => {
    if (!file) return;
    const operationToken = exampleReadOperationTokenRef.current[role] + 1;
    exampleReadOperationTokenRef.current[role] = operationToken;
    // A replacement attempt changes disclosed content even when it is rejected.
    // Clear the old slot first so an invalid replacement cannot silently reuse it.
    clearProviderConsent('example-content');
    invalidatePreparedPreview();
    if (role === 'original') {
      setOriginal(null);
      setTeachingProjectRefs((current) => ({
        ...current,
        originalRefId: null,
      }));
    } else {
      setDesired(null);
      setTeachingProjectRefs((current) => ({ ...current, desiredRefId: null }));
    }
    invalidate();
    input.value = '';
    setExampleInputError(null);
    if (!isImage(file)) {
      setExampleInputError(
        'Choose a PNG, JPEG, or WebP image for the example.',
      );
      return;
    }
    if (file.size > MAX_EXAMPLE_BYTES) {
      setExampleInputError('Choose an example image smaller than 20 MiB.');
      return;
    }
    let headerVerified = false;
    try {
      // Probe encoded dimensions before FileReader or any browser image decoder
      // sees the payload. A small compressed file can otherwise expand into an
      // unsafe raster while still passing the byte-size limit.
      await probeAiExampleEncodedDimensions(file, file.type);
      headerVerified = true;
      if (
        !aiTreatmentFileReadOperationIsCurrent(
          operationToken,
          exampleReadOperationTokenRef.current[role],
        )
      )
        return;
      const value = await readPreview(file);
      if (
        !aiTreatmentFileReadOperationIsCurrent(
          operationToken,
          exampleReadOperationTokenRef.current[role],
        )
      )
        return;
      if (role === 'original') setOriginal(value);
      else setDesired(value);
    } catch (fileError) {
      if (
        !aiTreatmentFileReadOperationIsCurrent(
          operationToken,
          exampleReadOperationTokenRef.current[role],
        )
      )
        return;
      setExampleInputError(
        headerVerified
          ? fileError instanceof Error
            ? fileError.message
            : 'The image could not be previewed.'
          : 'The example image header is invalid or exceeds the safe limit of 16,384 px per side and 64 million pixels.',
      );
    }
  };
  const importPlan = async (file: File | null, input: HTMLInputElement) => {
    if (!file) return;
    if (
      planImportBusyOwnerTokenRef.current !== null ||
      approving ||
      stage === 'canary-running' ||
      stage === 'planning'
    )
      return;
    setPlanImportBusy(true);
    setPlanImportStatus('Checking the imported plan locally…');
    setReviewedPlanImportError(null);
    const operationToken = planImportOperationTokenRef.current + 1;
    planImportOperationTokenRef.current = operationToken;
    planImportBusyOwnerTokenRef.current = operationToken;
    const projectAtStart = { id: project.id, updatedAt: project.updatedAt };
    const inputOperationAtStart = inputOperationTokenRef.current;
    const isCurrent = () =>
      aiTreatmentFileReadOperationIsCurrent(
        operationToken,
        planImportOperationTokenRef.current,
      ) &&
      inputOperationAtStart === inputOperationTokenRef.current &&
      projectAtStart.id === currentProjectRef.current.id &&
      projectAtStart.updatedAt === currentProjectRef.current.updatedAt;
    try {
      setCapabilityGap(false);
      setImportRecoveryError(null);
      if (file.size > MAX_PLAN_BYTES) {
        showImportRecovery('Choose a Gemini plan smaller than 1 MiB.');
        setPlanImportStatus('The imported plan was not changed.');
        if (stage === 'plan-ready' || stage === 'review')
          setReviewedPlanImportError(
            aiTreatmentReviewedPlanImportFailureCopy(stage),
          );
        return;
      }
      const fileText = await file.text();
      if (!isCurrent()) return;
      const parsed = parseAiTreatmentPlanArtifact(fileText);
      const issues = parsed.artifact
        ? validateAiTreatmentPlanForProject(project, parsed.artifact)
        : parsed.errors;
      if (!parsed.artifact || issues.length) {
        showImportRecovery(
          'The Gemini plan could not be imported for this project.',
        );
        setPlanImportStatus('The imported plan was not changed.');
        if (stage === 'plan-ready' || stage === 'review')
          setReviewedPlanImportError(
            aiTreatmentReviewedPlanImportFailureCopy(stage),
          );
        return;
      }
      exampleReadOperationTokenRef.current.original += 1;
      exampleReadOperationTokenRef.current.desired += 1;
      setSelected(parsed.artifact.selectedProjectRefIds);
      setRepresentativeTargetId(
        parsed.artifact.selectedProjectRefIds[0] ?? null,
      );
      setGoal(parsed.artifact.goal);
      // An imported artifact is self-contained. It must not appear to have
      // learned from arbitrary local examples chosen before the import.
      setMode('goal');
      setOriginal(null);
      setDesired(null);
      setTeachingProjectRefs({ originalRefId: null, desiredRefId: null });
      setExampleInputError(null);
      setConsent(false);
      setConsentNotice(null);
      invalidatePreparedPreview();
      invalidatePlanningReceiptAction();
      if (
        !acceptPlan(
          parsed.artifact,
          'imported',
          null,
          parsed.artifact.selectedProjectRefIds[0] ?? null,
          'goal',
        )
      ) {
        setPlanImportStatus('The imported plan was not changed.');
        if (stage === 'plan-ready' || stage === 'review')
          setReviewedPlanImportError(
            aiTreatmentReviewedPlanImportFailureCopy(stage),
          );
        return;
      }
      setError(null);
      setPlanningFailure(null);
      setImportRecoveryError(null);
      setModelActivity([]);
      setModelActivityOpen(false);
      setPlanImportStatus('Imported plan is ready for review.');
    } catch {
      if (isCurrent())
        showImportRecovery('The Gemini plan could not be imported.');
      if (isCurrent())
        setPlanImportStatus('The imported plan was not changed.');
      if (isCurrent() && (stage === 'plan-ready' || stage === 'review'))
        setReviewedPlanImportError(
          aiTreatmentReviewedPlanImportFailureCopy(stage),
        );
    } finally {
      resetAiTreatmentImportInput(input);
      if (
        aiTreatmentPlanImportOwnsBusy(
          operationToken,
          planImportBusyOwnerTokenRef.current,
        )
      ) {
        planImportBusyOwnerTokenRef.current = null;
        setPlanImportBusy(false);
      }
    }
  };
  const settleProjectIntentHandoff = useCallback(
    (id: number, outcome: 'applied' | 'kept' | 'unavailable' = 'applied') => {
      if (settledProjectIntentHandoffIdsRef.current.has(id)) return;
      settledProjectIntentHandoffIdsRef.current.add(id);
      onProjectIntentTreatmentHandoffSettled?.(id, outcome);
    },
    [onProjectIntentTreatmentHandoffSettled],
  );
  const applyProjectIntentHandoff = useCallback(
    (handoff: { id: number; canonicalText: string }): boolean => {
      // Re-parse exact bytes at the action boundary. This converter is pure and
      // binds the handoff to the current project; it never contacts a provider.
      const imported = importProjectIntentTreatmentHandoffToAiTreatmentPlan(
        handoff.canonicalText,
        project,
      );
      if (
        imported.kind !== 'success' ||
        validateAiTreatmentPlanForProject(project, imported.artifact).length
      ) {
        setProjectIntentHandoffPending(null);
        setError('Project Intent treatment import is unavailable.');
        settleProjectIntentHandoff(handoff.id, 'unavailable');
        return false;
      }
      const preflight = prepareAiTreatmentPlanComparisonSnapshot(
        createAiTreatmentPlanComparisonSession(),
        imported.artifact,
        {
          project,
          origin: { plan: 'imported', prompt: 'unknown', effort: 'unknown' },
          representativeTargetId: imported.representativeTargetId,
        },
      );
      if (!preflight.snapshot) {
        setProjectIntentHandoffPending(null);
        setError('Project Intent treatment import is unavailable.');
        settleProjectIntentHandoff(handoff.id, 'unavailable');
        return false;
      }
      exampleReadOperationTokenRef.current.original += 1;
      exampleReadOperationTokenRef.current.desired += 1;
      clearComparisonSession();
      invalidatePreparedPreview();
      setSelected(imported.artifact.selectedProjectRefIds);
      setRepresentativeTargetId(imported.representativeTargetId);
      setGoal(imported.artifact.goal);
      setMode('goal');
      setOriginal(null);
      setDesired(null);
      setTeachingProjectRefs({ originalRefId: null, desiredRefId: null });
      setExampleInputError(null);
      setConsent(false);
      setConsentNotice(null);
      setError(null);
      setPlanningFailure(null);
      setImportRecoveryError(null);
      setCapabilityGap(false);
      setCapabilityGapProfile(null);
      setModelActivity([]);
      setModelActivityOpen(false);
      setFinalPlanningActivity(null);
      setPreviousAttemptActivity(
        aiTreatmentProjectIntentHandoffReset().previousAttemptActivity,
      );
      setPlanImportStatus('');
      setReviewedPlanImportError(null);
      if (
        !acceptPlan(
          imported.artifact,
          'project-intent-handoff',
          null,
          imported.representativeTargetId,
          'goal',
        )
      ) {
        setProjectIntentHandoffPending(null);
        setError('Project Intent treatment import is unavailable.');
        settleProjectIntentHandoff(handoff.id, 'unavailable');
        return false;
      }
      setProjectIntentHandoffMeta({
        excludedLaneCounts: { ...imported.excludedLaneCounts },
        handoffFingerprint: imported.handoffFingerprint,
      });
      setProjectIntentHandoffPending(null);
      settleProjectIntentHandoff(handoff.id);
      return true;
    },
    [
      acceptPlan,
      clearComparisonSession,
      invalidatePreparedPreview,
      project,
      settleProjectIntentHandoff,
    ],
  );
  useEffect(() => {
    const handoff = onProjectIntentTreatmentHandoff;
    if (!handoff || consumedProjectIntentHandoffIdsRef.current.has(handoff.id))
      return;
    if (
      planImportBusy ||
      approving ||
      stage === 'planning' ||
      stage === 'canary-running'
    )
      return;
    consumedProjectIntentHandoffIdsRef.current.add(handoff.id);
    const hasDraftedComposeInput =
      aiTreatmentProjectIntentHandoffHasDirtyCompose({
        consent,
        consentNotice,
        desired,
        goal,
        initialRepresentativeTargetId:
          projectAutomationEligibleDocumentRefIds(project)[0] ?? null,
        initialSelectedTargetIds:
          projectAutomationEligibleDocumentRefIds(project),
        mode,
        original,
        planningProfile,
        preparedPreview,
        previousAttemptActivity,
        representativeTargetId,
        selectedTargetIds: selected,
        teachingProjectRefs,
      });
    const hasPriorAuthority =
      artifact !== null ||
      canary !== null ||
      canaryReviewBindingRef.current !== null ||
      hasDraftedComposeInput;
    if (hasPriorAuthority) {
      setProjectIntentHandoffPending(handoff);
      return;
    }
    applyProjectIntentHandoff(handoff);
  }, [
    applyProjectIntentHandoff,
    approving,
    artifact,
    canary,
    consent,
    consentNotice,
    desired,
    goal,
    mode,
    onProjectIntentTreatmentHandoff,
    original,
    planImportBusy,
    planningProfile,
    preparedPreview,
    previousAttemptActivity,
    project,
    representativeTargetId,
    selected,
    stage,
    teachingProjectRefs,
  ]);

  // ── 7. Provider planning, exact previews, and disposable canary ──

  const planWithCompanion = async () => {
    const frozenPreview = previewsReady ? preparedPreview : null;
    if (
      !goalSafety.safe ||
      !canGenerate ||
      companionChecking ||
      !selectedPlanningProfileAvailable ||
      !import.meta.env.DEV ||
      !frozenPreview
    )
      return;
    const attemptPlanningProfile = selectedPlanningProfile;
    const transferBeforeAttempt = previewTransferState;
    abandonPlanning();
    invalidatePlanningReceiptAction();
    const controller = new AbortController();
    const operationToken = planningOperationTokenRef.current + 1;
    planningOperationTokenRef.current = operationToken;
    planningAbortControllerRef.current = controller;
    providerDispatchStartedRef.current = false;
    const inputOperationAtStart = inputOperationTokenRef.current;
    const projectAtStart = { id: project.id, updatedAt: project.updatedAt };
    const isCurrent = () =>
      aiTreatmentPlanningOperationIsCurrent(
        operationToken,
        planningOperationTokenRef.current,
        controller.signal,
      ) &&
      inputOperationAtStart === inputOperationTokenRef.current &&
      projectAtStart.id === currentProjectRef.current.id &&
      projectAtStart.updatedAt === currentProjectRef.current.updatedAt;
    setError(null);
    setPlanningFailure(null);
    setImportRecoveryError(null);
    setCapabilityGap(false);
    setModelActivity([]);
    setModelActivityOpen(true);
    setPreviousAttemptActivity(false);
    setFinalPlanningActivity(null);
    setPlanningStartedAt(Date.now());
    setPlanningElapsedSeconds(0);
    setStage('planning');
    try {
      // The companion is intentionally lazy-loaded only in development; the
      // static product never ships its local endpoint/provider seam.
      const { requestAiTreatmentCompanionPlan } =
        await import('@/lib/automation/provider/aiTreatmentCompanion');
      const images = frozenPreview.images;
      if (!isCurrent()) return;
      if (
        frozenPreview.sources !== currentPreviewSourcesRef.current ||
        images.length !== expectedPreviewCount
      )
        throw new Error(
          'The exact grid previews changed. Show What Gemini Sees again before planning.',
        );
      providerDispatchStartedRef.current = true;
      sentPreviewSourcesRef.current = frozenPreview.sources;
      setPreviewTransferState('sent-or-may-have-been-sent');
      // Provider consent is one attempt, not a reusable session grant. Consume
      // it before transport so every later retry requires an explicit check.
      setConsent(false);
      setConsentNotice(
        'This consent covered one provider attempt. Confirm again before another provider attempt.',
      );
      const artifact = await requestAiTreatmentCompanionPlan(
        {
          allowRemoteContent: true,
          goal: effectiveGoal,
          images: [...images],
          mode: mode === 'example' ? 'teach-by-example' : 'describe-goal',
          planningProfile: attemptPlanningProfile,
          project: { id: project.id, updatedAt: project.updatedAt },
          selectedProjectRefIds: rolloutTargetIds,
          version: 1,
        },
        {
          signal: controller.signal,
          onActivity: (activity) => {
            if (isCurrent()) {
              // A receipt is allowed only when validation is the terminal
              // stream activity. Any later lifecycle event revokes it.
              setFinalPlanningActivity(
                aiTreatmentTerminalPlanningActivity(activity),
              );
              setModelActivity((current) => {
                const previous = current[current.length - 1];
                return previous?.stage === activity.stage &&
                  previous.round === activity.round
                  ? current
                  : [...current, activity];
              });
            }
          },
        },
      );
      if (!isCurrent()) return;
      const issues = validateAiTreatmentPlanForProject(project, artifact);
      if (issues.length) throw new Error(issues.join(' '));
      if (!isCurrent()) return;
      if (
        !acceptPlan(
          artifact,
          'local-companion',
          attemptPlanningProfile,
          representativeTargetId,
          mode,
        )
      )
        return;
    } catch (planningError) {
      if (!isCurrent()) return;
      setConsent(false);
      setConsentNotice(
        'This attempt requires fresh consent before another provider attempt.',
      );
      if (aiTreatmentIsCapabilityGap(planningError)) {
        setCapabilityGap(true);
        setCapabilityGapProfile(attemptPlanningProfile);
        setError(null);
        setStage('compose');
        return;
      }
      const failure =
        planningError instanceof LocalPlanningFailureError
          ? planningError
          : localPlanningFailure('provider-unavailable');
      setPlanningFailure(failure);
      setPreviewTransferState((_previous) =>
        aiTreatmentPreviewTransferAfterPlanningFailure(
          transferBeforeAttempt,
          failure,
        ),
      );
      setShouldFocusComposeError(false);
      setError(null);
      setImportRecoveryError(null);
      setRecoveryFocusRequest((current) => current + 1);
      setStage('compose');
    } finally {
      if (planningOperationTokenRef.current === operationToken) {
        planningAbortControllerRef.current = null;
        providerDispatchStartedRef.current = false;
        // Keep the safe progress ledger available after a failure/cancel.
      }
    }
  };
  const prepareCompanionPreview = async () => {
    if (
      !isDevelopment ||
      companionPreviewSources.length !== expectedPreviewCount
    )
      return;
    const operationToken = previewOperationTokenRef.current + 1;
    previewOperationTokenRef.current = operationToken;
    const inputSources = companionPreviewSources;
    providerDispatchStartedRef.current = false;
    setPreparedPreview(null);
    setPreparingPreview(true);
    setPreviewError(null);
    setPreviewTransferState(
      sentPreviewSourcesRef.current === inputSources
        ? 'sent-or-may-have-been-sent'
        : 'local-only',
    );
    setConsent(false);
    try {
      // This is a local, lazy-loaded canvas operation. It prepares the exact
      // encoded bytes rendered below; it does not contact the companion.
      const { prepareAiTreatmentCompanionImage } =
        await import('@/lib/automation/provider/aiTreatmentCompanion');
      const images = await Promise.all(
        companionPreviewSources.map((source) =>
          prepareAiTreatmentCompanionImage(source),
        ),
      );
      if (
        operationToken !== previewOperationTokenRef.current ||
        inputSources !== currentPreviewSourcesRef.current
      )
        return;
      if (
        images.some((image) => image === null) ||
        images.length !== expectedPreviewCount
      ) {
        setPreviewError(
          'GIMPshop Web could not prepare every exact grid preview. This preview attempt did not contact Gemini.',
        );
        return;
      }
      setPreparedPreview({
        images: images as AiTreatmentCompanionImage[],
        sources: inputSources,
      });
    } catch {
      if (
        operationToken === previewOperationTokenRef.current &&
        inputSources === currentPreviewSourcesRef.current
      )
        setPreviewError(
          'GIMPshop Web could not prepare the exact grid previews. This preview attempt did not contact Gemini.',
        );
    } finally {
      if (operationToken === previewOperationTokenRef.current)
        setPreparingPreview(false);
    }
  };
  const runCanaryArtifact = async (
    candidate: AiTreatmentPlanArtifact,
    expectedBinding: AiTreatmentReviewBinding | null = null,
  ) => {
    if (!onRunCanary || !representativeTargetId) return;
    if (activeCanaryOperationTokenRef.current !== null) return;
    const operationToken = canaryOperationTokenRef.current + 1;
    canaryOperationTokenRef.current = operationToken;
    activeCanaryOperationTokenRef.current = operationToken;
    const accepted = acceptedReviewRef.current;
    const reviewSessionId =
      expectedBinding?.reviewSessionId ?? accepted?.reviewSessionId;
    const fingerprint =
      expectedBinding?.planFingerprint ?? accepted?.fingerprint;
    if (reviewSessionId === undefined || !fingerprint) {
      activeCanaryOperationTokenRef.current = null;
      return;
    }
    const projectAtStart = { id: project.id, updatedAt: project.updatedAt };
    const isCurrent = () =>
      mountedRef.current &&
      aiTreatmentCanaryOperationIsCurrent(
        operationToken,
        activeCanaryOperationTokenRef.current,
      ) &&
      reviewSessionId !== null &&
      fingerprint === candidate.planFingerprint &&
      acceptedReviewRef.current?.reviewSessionId === reviewSessionId &&
      acceptedReviewRef.current?.fingerprint === fingerprint &&
      acceptedReviewRef.current?.projectId === projectAtStart.id &&
      acceptedReviewRef.current?.projectUpdatedAt ===
        projectAtStart.updatedAt &&
      currentProjectRef.current.id === projectAtStart.id &&
      currentProjectRef.current.updatedAt === projectAtStart.updatedAt;
    try {
      if (!isCurrent()) return;
      const reparsed = aiTreatmentReparseArtifactForAction(candidate);
      const reviewedArtifact = reparsed.artifact;
      const freshErrors = reviewedArtifact
        ? validateAiTreatmentPlanForProject(project, reviewedArtifact)
        : reparsed.errors;
      if (!reviewedArtifact || freshErrors.length) {
        if (!isCurrent()) return;
        invalidatePlanningReceiptAction();
        setArtifact(null);
        setCanary(null);
        setCanaryPlanFingerprint(null);
        setError(
          reviewedArtifact ? freshErrors.join(' ') : FRESH_PLAN_GUIDANCE,
        );
        setStage('compose');
        return;
      }
      clearReviewAuthority();
      setStage('canary-running');
      setError(null);
      const projectMissionScope = aiTreatmentProjectMissionScopeForHandoff({
        artifactTargetIds: reviewedArtifact.selectedProjectRefIds,
        handoff: projectMissionDraft,
        matchSet: projectMissionMatchSet,
        planSource,
        project,
        representativeTargetId,
        rolloutTargetIds,
        teachingProjectRefIds,
      });
      const result = await onRunCanary({
        documentRefId: representativeTargetId!,
        lookPresetSnapshots:
          aiTreatmentCanaryLookPresetSnapshots(reviewedArtifact),
        projectId: project.id,
        projectUpdatedAt: project.updatedAt,
        recipe: reviewedArtifact.recipeSnapshot,
        ...(projectMissionScope ? { projectMissionScope } : {}),
      });
      if (!isCurrent() || reviewedArtifact.planFingerprint !== fingerprint)
        return;
      setArtifact(reviewedArtifact);
      setCanary(result);
      setCanaryPlanFingerprint(reviewedArtifact.planFingerprint);
      canaryReviewBindingRef.current = {
        planFingerprint: reviewedArtifact.planFingerprint,
        reviewSessionId,
      };
      setStage('review');
    } catch (canaryError) {
      if (!isCurrent()) return;
      setError(
        canaryError instanceof Error
          ? canaryError.message
          : 'The disposable canary could not be generated.',
      );
      setStage('plan-ready');
    } finally {
      if (
        aiTreatmentCanaryOperationIsCurrent(
          operationToken,
          activeCanaryOperationTokenRef.current,
        )
      )
        activeCanaryOperationTokenRef.current = null;
    }
  };
  const runCanary = async () => {
    if (artifact) await runCanaryArtifact(artifact);
  };

  // ── 8. Compose recovery and stage-transition helpers ──

  const reviseRequest = () => {
    if (!aiTreatmentCanReviseRequest(planSource)) return;
    clearReviewAuthority();
    activeReviewSessionIdRef.current = null;
    acceptedReviewRef.current = null;
    setPlanComparison(null);
    setArtifact(null);
    setPlanSource(null);
    setProjectIntentHandoffMeta(null);
    setPlannedProfile(null);
    setFinalPlanningActivity(null);
    setError(null);
    setPlanningFailure(null);
    setImportRecoveryError(null);
    setCapabilityGap(false);
    setCapabilityGapProfile(null);
    setConsent(false);
    setConsentNotice(AI_TREATMENT_REVISE_REQUEST_FEEDBACK);
    setModelActivityOpen(false);
    setPreviousAttemptActivity(true);
    skipComposeHeadingFocusRef.current = true;
    setStage('compose');
    window.requestAnimationFrame(() => {
      try {
        const input = goalRef.current;
        if (!input) return;
        input.focus();
        const end = input.value.length;
        input.setSelectionRange(end, end);
      } finally {
        skipComposeHeadingFocusRef.current = false;
      }
    });
  };
  const addGoalBuildingBlock = (
    fragment: AiTreatmentGoalBuildingBlockFragment,
  ) => {
    const result = aiTreatmentAppendGoalBuildingBlock(goal, fragment);
    setGoalStarterFeedback((current) =>
      aiTreatmentNextGoalStarterFeedback(current, result.feedback),
    );
    if (!result.changed) return;
    clearProviderConsent('goal');
    setGoal(result.goal);
    invalidate();
    window.requestAnimationFrame(() => {
      const input = goalRef.current;
      if (!input) return;
      input.focus();
      const end = input.value.length;
      input.setSelectionRange(end, end);
    });
  };
  const canGenerate = blockers.length === 0;
  const composeNextStep = composeIssues[0] ?? null;
  // Keep the focus-only recovery action aligned with committed UI state. A
  // render that React abandons must not publish a future issue to an event
  // handler belonging to the currently visible tree.
  useLayoutEffect(() => {
    latestComposeIssueRef.current = composeNextStep;
  }, [composeNextStep]);
  const composeNextStepIsDedicated =
    composeNextStep?.kind === 'compose-error' ||
    composeNextStep?.kind === 'planning-recovery' ||
    composeNextStep?.kind === 'capability-gap';
  const focusComposeNextStep = () => {
    const currentIssue = latestComposeIssueRef.current;
    if (!currentIssue) return;
    const target: HTMLElement | null = (() => {
      switch (currentIssue.kind) {
        case 'compose-error':
          return composeErrorAlertRef.current;
        case 'planning-recovery':
          return recoveryCardRef.current;
        case 'capability-gap':
          return capabilityGapRef.current;
        case 'unsafe-goal':
        case 'goal':
          return goalRef.current;
        case 'missing-original':
          return originalExampleInputRef.current;
        case 'missing-desired':
        case 'duplicate-local-examples':
          return desiredExampleInputRef.current;
        case 'photos':
          return photosToProcessRef.current;
        case 'open-or-readd-preview-photo':
          return returnToProjectRef.current ?? photosToProcessRef.current;
        case 'choose-preview-photo':
          return testPhotoRef.current;
        case 'planning-quality':
          return planningQualitySummaryRef.current;
        case 'connection':
          return canonicalConnectionControlRef.current;
        case 'connection-checking':
          return connectionStatusRef.current;
        case 'preview':
          return exactPreviewRef.current;
        case 'consent':
          return consentRef.current;
      }
    })();
    const focusTarget =
      target && !target.matches(':disabled') ? target : nextStepRef.current;
    if (!focusTarget) return;
    scrollAiTreatmentRecoveryTargetIntoView(focusTarget, 'center');
    focusTarget.focus({ preventScroll: true });
  };
  const canaryUnavailableCopy = aiTreatmentCanaryUnavailableCopy(
    executionReady,
    executionReason,
    Boolean(onRunCanary),
  );
  const reviewedPlanImport =
    aiTreatmentReviewedPlanImportPresentation(planImportBusy);
  const returnToExactPreview = () => {
    scrollAiTreatmentRecoveryTargetIntoView(exactPreviewRef.current, 'start');
    exactPreviewRef.current?.focus({ preventScroll: true });
  };
  const selectMode = (nextMode: AiTreatmentMode) => {
    if (nextMode !== mode) {
      clearProviderConsent('mode');
      invalidatePreparedPreview();
      invalidate();
    }
    abandonPlanning();
    setCapabilityGap(false);
    setExampleInputError(null);
    setMode(nextMode);
  };
  const tryDetailedPlan = () => {
    clearProviderConsent('planning-profile');
    invalidate();
    setConsent(false);
    setConsentNotice('Review and confirm the Detailed Plan provider consent.');
    setPlanningProfile('reasoning');
    setStage('compose');
    goalRef.current?.focus();
  };
  const discardTreatment = () => {
    abandonPlanning();
    clearComparisonSession();
    setArtifact(null);
    setPlanSource(null);
    setProjectIntentHandoffMeta(null);
    setPlannedProfile(null);
    setFinalPlanningActivity(null);
    setError(null);
    setCapabilityGap(false);
    setCapabilityGapProfile(null);
    setStage('choose');
  };
  const openLocalRegionCleanup = (
    advisoryTreatment: LocalSpatialTreatment | null,
  ) => {
    regionPause.openPause({
      advisoryTreatment,
      // Carry only an exact strict-treatment goal, never generic recovery or
      // an advisory without a treatment. This is a copied in-memory draft, not
      // a provider request, treatment selection, or persisted artifact.
      suggestionQuery: reviewedGoalCarryoverQuery(
        goal,
        advisoryTreatment !== null &&
          localSpatialTreatmentPreflight.recommendation === 'suggest-treatment',
      ),
    });
  };
  const firstScreenImportRecovery = importRecoveryError ? (
    <section
      aria-labelledby="ai-treatment-first-screen-import-recovery-title"
      className="focus-ring rounded border border-danger bg-danger-surface p-3 text-[12px] leading-5 text-primary"
      ref={recoveryCardRef}
      role="alert"
      tabIndex={-1}
    >
      <h3
        className="font-medium"
        id="ai-treatment-first-screen-import-recovery-title"
      >
        Plan Import Needs Your Review
      </h3>
      <p className="mt-1">{importRecoveryError}</p>
      <p className="mt-2 text-secondary">
        Importing a local plan file does not contact Gemini or retry planning.
      </p>
      <button
        className="focus-ring mt-3 min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover"
        onClick={() => {
          canonicalPlanImportInputRef.current?.focus({ preventScroll: true });
        }}
        type="button"
      >
        Choose Another Plan
      </button>
    </section>
  ) : null;

  // ── 9. Local sub-workspaces and first-screen routes ──

  if (regionPause.open) {
    return (
      <LocalRegionCleanupWorkspace
        advisoryTreatment={regionPause.advice.advisoryTreatment}
        initialRegionSuggestionQuery={regionPause.advice.suggestionQuery}
        initialSuggestedRegion={regionPause.advice.suggestedRegion}
        onPauseCancelled={regionPause.cancelPause}
        onPauseSettled={regionPause.settlePause}
        onStateChange={onLocalCleanupStateChange}
        project={project}
        reviewedLocalGoal={regionPause.advice.reviewedGoal}
        selectedDocumentRefIds={rolloutTargetIds}
      />
    );
  }

  if (projectMissionOpen) {
    return (
      <LazyProjectMissionWorkspace
        onBack={() => {
          setProjectMissionOpen(false);
          setProjectMissionReturnFocusRequest((current) => current + 1);
        }}
        onConfirm={confirmProjectMission}
        onPlanningChange={setProjectMissionCriteriaPlanning}
        initialHandoff={projectMissionDraft}
        project={project}
        showCriteriaPlanner={isDevelopment}
      />
    );
  }

  if (stage === 'choose' && !isDevelopment)
    return (
      <section aria-labelledby="ai-treatment-title" className="space-y-5">
        <div>
          <h2
            className="rounded focus:ring-2 focus:ring-accent focus:ring-offset-2 focus:ring-offset-app text-base font-semibold"
            id="ai-treatment-title"
            ref={headingRef}
            tabIndex={-1}
          >
            Run an Imported Treatment Plan
          </h2>
          <p className="mt-1 text-[12px] leading-5 text-secondary">
            This static build runs only validated Gemini Plan JSON. It never
            contains a companion endpoint, provider key, or remote-planning
            form.
          </p>
        </div>
        <div className="rounded border border-accent bg-accent-surface p-4 text-[12px] leading-5 text-secondary">
          <p className="font-medium text-primary">Import a validated plan</p>
          <p className="mt-1">
            Import a portable Gemini Plan JSON, review one disposable canary,
            then approve new PNG copies. Originals remain unchanged.
          </p>
          <label className="focus-ring-within mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded border border-border bg-panel-raised px-3 text-primary hover:bg-hover">
            <Upload aria-hidden="true" className="h-4 w-4" />
            Import Gemini Plan JSON
            <input
              accept="application/json,.json"
              className="sr-only"
              onChange={(event) =>
                void importPlan(
                  event.target.files?.[0] ?? null,
                  event.currentTarget,
                )
              }
              ref={canonicalPlanImportInputRef}
              type="file"
            />
          </label>
        </div>
        {firstScreenImportRecovery}
        <ol
          aria-label="AI treatment safety steps"
          className="grid gap-2 rounded border border-border bg-input p-3 text-[12px] leading-5 text-secondary sm:grid-cols-3"
        >
          <li>
            <span className="font-medium text-primary">1. Import a plan</span>
            <br />
            The plan is validated for this project.
          </li>
          <li>
            <span className="font-medium text-primary">
              2. Review one canary
            </span>
            <br />
            GIMPshop Web creates one disposable preview.
          </li>
          <li>
            <span className="font-medium text-primary">
              3. Export new copies
            </span>
            <br />
            Approval writes new PNGs; originals remain unchanged.
          </li>
        </ol>
        <div className="flex flex-wrap gap-3">
          <button
            className="focus-ring min-h-11 text-[12px] text-secondary underline decoration-border underline-offset-4 hover:text-primary"
            onClick={() => openLocalRegionCleanup(null)}
            ref={localRegionCleanupButtonRef}
            type="button"
          >
            Mark Regions Locally
          </button>
          <button
            className="focus-ring min-h-11 text-[12px] text-secondary underline decoration-border underline-offset-4 hover:text-primary"
            onClick={onUseRecipe}
            type="button"
          >
            Use a Recipe Instead
          </button>
          <button
            className="focus-ring min-h-11 text-[12px] text-secondary underline decoration-border underline-offset-4 hover:text-primary"
            onClick={() => onUseFullProjectRequest()}
            type="button"
          >
            Full Project Request
          </button>
        </div>
      </section>
    );

  if (stage === 'choose')
    return (
      <section aria-labelledby="ai-treatment-title" className="space-y-5">
        <div>
          <h2
            className="rounded focus:ring-2 focus:ring-accent focus:ring-offset-2 focus:ring-offset-app text-base font-semibold"
            id="ai-treatment-title"
            ref={headingRef}
            tabIndex={-1}
          >
            What result do you want?
          </h2>
          <p className="mt-1 text-[12px] leading-5 text-secondary">
            Start with the outcome you want. GIMPshop Web shows the complete
            plan before you explicitly run one disposable local canary, then
            waits for approval before exporting project copies.
          </p>
        </div>
        <section
          aria-labelledby="ai-treatment-project-mission-title"
          className="rounded border border-accent bg-accent-surface p-4 text-[12px] leading-5 shadow-sm shadow-black/20"
        >
          <h3
            className="text-sm font-semibold text-primary"
            id="ai-treatment-project-mission-title"
          >
            Batch Treatment
          </h3>
          <p className="mt-1 text-secondary">
            Choose photos by local rules, then let Gemini plan one reviewed
            treatment for the frozen match set.
          </p>
          <p className="mt-1 text-[11px] text-secondary">
            Matching stays in this Library project—not a watched folder—and
            makes no provider request.
          </p>
          <button
            className="focus-ring mt-3 min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white hover:bg-action-hover"
            onClick={() => openProjectMission('entry')}
            ref={projectMissionButtonRef}
            type="button"
          >
            Start Batch Treatment
          </button>
        </section>
        <div
          className="grid gap-3 sm:grid-cols-2"
          role="radiogroup"
          aria-label="AI treatment approach"
        >
          <label
            className={
              AI_TREATMENT_CHOICE_CARD_CLASS +
              ' min-h-28 cursor-pointer rounded border p-4 text-left transition-colors ' +
              (mode === 'example'
                ? 'border-accent bg-accent-surface'
                : 'border-border bg-input hover:bg-hover')
            }
          >
            <input
              checked={mode === 'example'}
              className="sr-only"
              name="ai-treatment-mode"
              onChange={() => selectMode('example')}
              type="radio"
              value="example"
            />
            <ImagePlus aria-hidden="true" className="h-5 w-5 text-accent" />
            <span className="mt-3 block text-sm font-semibold">
              Match a Before &amp; After
            </span>
            <span className="mt-1 block text-[12px] leading-5 text-secondary">
              Show the result you want. GIMPshop Web transfers compatible color
              and tone treatment, not subjects or composition.
            </span>
          </label>
          <label
            className={
              AI_TREATMENT_CHOICE_CARD_CLASS +
              ' min-h-28 cursor-pointer rounded border p-4 text-left transition-colors ' +
              (mode === 'goal'
                ? 'border-accent bg-accent-surface'
                : 'border-border bg-input hover:bg-hover')
            }
          >
            <input
              checked={mode === 'goal'}
              className="sr-only"
              name="ai-treatment-mode"
              onChange={() => selectMode('goal')}
              type="radio"
              value="goal"
            />
            <WandSparkles aria-hidden="true" className="h-5 w-5 text-accent" />
            <span className="mt-3 block text-sm font-semibold">
              Describe the Outcome
            </span>
            <span className="mt-1 block text-[12px] leading-5 text-secondary">
              No Before/After images are required. Describe the finished result
              in your own words; GIMPshop Web plans compatible steps and flags
              anything it cannot run safely.
            </span>
          </label>
        </div>
        <section
          aria-labelledby="ai-treatment-import-title"
          className="rounded border border-border bg-input p-3 text-[12px] leading-5"
        >
          <p
            className="font-medium text-primary"
            id="ai-treatment-import-title"
          >
            Have a local plan already?
          </p>
          <p className="mt-1 text-secondary">
            Import a validated Gemini Plan JSON to review its complete steps,
            then run a disposable local canary. Importing never contacts a
            provider.
          </p>
          <label className="focus-ring-within mt-3 inline-flex min-h-11 max-w-full cursor-pointer items-center gap-2 rounded border border-border px-3 text-primary hover:bg-hover">
            <Upload aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span>Import Gemini Plan JSON</span>
            <input
              accept="application/json,.json"
              className="sr-only"
              onChange={(event) =>
                void importPlan(
                  event.target.files?.[0] ?? null,
                  event.currentTarget,
                )
              }
              ref={canonicalPlanImportInputRef}
              type="file"
            />
          </label>
        </section>
        {firstScreenImportRecovery}
        <section aria-labelledby="ai-treatment-broader-plan-title">
          <h3
            className="text-[12px] font-medium text-secondary"
            id="ai-treatment-broader-plan-title"
          >
            Need a broader plan?
          </h3>
          <button
            className={
              AI_TREATMENT_CHOICE_CARD_CLASS +
              ' mt-2 min-h-11 w-full rounded border border-border bg-input p-4 text-left transition-colors hover:bg-hover'
            }
            onClick={() => onUseFullProjectRequest()}
            type="button"
          >
            <Sparkles aria-hidden="true" className="h-5 w-5 text-accent" />
            <span className="mt-3 block text-sm font-semibold">
              Full Project Request
            </span>
            <span className="mt-1 block text-[12px] leading-5 text-secondary">
              Plan and review a broad project request. It does not execute or
              edit anything.
            </span>
          </button>
        </section>
        <section
          aria-labelledby="ai-treatment-local-cleanup-title"
          className="rounded border border-border bg-input p-3 text-[12px] leading-5"
        >
          <h3
            className="font-medium text-primary"
            id="ai-treatment-local-cleanup-title"
          >
            Need exact local cleanup?
          </h3>
          <p className="mt-1 text-secondary">
            Mark exact regions on each local source. No Before/After examples or
            Gemini upload are required.
          </p>
          <button
            className="focus-ring mt-3 min-h-11 rounded border border-border px-3 hover:bg-hover"
            onClick={() => openLocalRegionCleanup(null)}
            ref={localRegionCleanupButtonRef}
            type="button"
          >
            Mark Regions Locally
          </button>
        </section>
        <button
          className="focus-ring min-h-11 rounded bg-primary px-4 text-[12px] font-medium text-app hover:bg-secondary"
          onClick={() => {
            planImportOperationTokenRef.current += 1;
            inputOperationTokenRef.current += 1;
            setStage('compose');
          }}
          type="button"
        >
          Continue
        </button>
        <section
          aria-label="Local Gemini companion status"
          aria-live="polite"
          className="rounded border border-border bg-panel-raised p-3 text-[12px] leading-5"
          role="status"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-medium text-primary">
                {firstScreenConnection.title}
              </p>
              <p className="mt-1 text-secondary">
                {firstScreenConnection.detail}
              </p>
            </div>
            <button
              aria-label={`${firstScreenConnection.action} for Local Gemini companion`}
              className="focus-ring min-h-11 shrink-0 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-wait disabled:opacity-60"
              disabled={companionChecking}
              onClick={() => void refreshCompanionStatus()}
              type="button"
            >
              {companionChecking ? 'Checking…' : firstScreenConnection.action}
            </button>
          </div>
        </section>
        <ol
          aria-label="AI treatment steps"
          className="grid gap-2 rounded border border-border bg-input p-3 text-[12px] leading-5 text-secondary sm:grid-cols-2 lg:grid-cols-4"
        >
          <li>
            <span className="font-medium text-primary">
              1. Describe or teach
            </span>
            <br />
            Choose the change for {rolloutTargetIds.length} photo
            {rolloutTargetIds.length === 1 ? '' : 's'}.
          </li>
          <li>
            <span className="font-medium text-primary">2. Review the plan</span>
            <br />
            Gemini proposes bounded steps; nothing runs yet.
          </li>
          <li>
            <span className="font-medium text-primary">
              3. Test one photo locally
            </span>
            <br />
            You explicitly start one disposable test; the canary is the audit
            record for it.
          </li>
          <li>
            <span className="font-medium text-primary">
              4. Approve new copies
            </span>
            <br />
            Approval queues local PNG exports; originals remain unchanged.
          </li>
        </ol>
        <button
          className="focus-ring min-h-11 text-[12px] text-secondary underline decoration-border underline-offset-4 hover:text-primary"
          onClick={onUseRecipe}
          type="button"
        >
          Use a Recipe Instead
        </button>
      </section>
    );

  // ── 10. Compose, plan, activity, and canary review UI ──

  return (
    <section aria-labelledby="ai-treatment-stage-title" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            aria-describedby={
              stage === 'plan-ready'
                ? 'ai-treatment-plan-ready-lead'
                : undefined
            }
            className="rounded focus:ring-2 focus:ring-accent focus:ring-offset-2 focus:ring-offset-app text-base font-semibold"
            id="ai-treatment-stage-title"
            ref={headingRef}
            tabIndex={-1}
          >
            {stage === 'review'
              ? 'Review Disposable Canary'
              : stage === 'plan-ready'
                ? 'Treatment Plan Ready'
                : stage === 'planning'
                  ? 'Planning Treatment'
                  : stage === 'canary-running'
                    ? 'Applying Disposable Canary'
                    : mode === 'example'
                      ? 'Match a Before & After'
                      : 'Describe the Outcome'}
          </h2>
          {stage === 'plan-ready' ? (
            <p
              className="mt-1 text-[12px] leading-5 text-secondary"
              id="ai-treatment-plan-ready-lead"
            >
              {planReadyLead}
            </p>
          ) : null}
          <p className="mt-1 text-[12px] leading-5 text-secondary">
            {aiTreatmentSelectedPhotosCopy(
              rolloutTargetIds.length,
              selectedOriginalReadAccessCount,
              selectedSavedPlanningPreviewAvailable,
            )}
          </p>
        </div>
        {stage === 'planning' ? (
          <button
            className="focus-ring min-h-11 text-[12px] text-secondary underline underline-offset-4 hover:text-primary"
            onClick={cancelPlanning}
            type="button"
          >
            Cancel Planning
          </button>
        ) : stage === 'canary-running' ? (
          <span className="pt-3 text-[11px] text-secondary">
            Canary finishing…
          </span>
        ) : (
          <button
            className="focus-ring min-h-11 text-[12px] text-secondary underline underline-offset-4 hover:text-primary"
            onClick={() => {
              invalidate();
              setStage('choose');
            }}
            type="button"
          >
            Change Approach
          </button>
        )}
      </div>
      {projectMissionDraft ? (
        <BatchTreatmentJourney
          current={
            stage === 'canary-running' || stage === 'review' ? 'test' : 'plan'
          }
          targetCount={rolloutTargetIds.length}
        />
      ) : null}
      {stage === 'compose' && composeNextStep && !composeNextStepIsDedicated ? (
        <section
          aria-atomic="true"
          aria-live="polite"
          aria-labelledby="ai-treatment-next-step-title"
          className="rounded border border-accent bg-accent-surface p-3 text-[12px] leading-5 text-primary"
          ref={nextStepRef}
          role="status"
          tabIndex={-1}
        >
          <h3 className="font-medium" id="ai-treatment-next-step-title">
            Next Step
          </h3>
          <p className="mt-1 text-secondary">{composeNextStep.message}</p>
          <button
            className="focus-ring mt-3 min-h-11 rounded border border-border bg-panel-raised px-3 text-primary hover:bg-hover"
            onClick={focusComposeNextStep}
            type="button"
          >
            {composeNextStep.actionLabel}
          </button>
        </section>
      ) : null}
      {stage === 'compose' && error ? (
        <p
          className="rounded border border-danger bg-danger-surface p-3 text-[12px] text-primary"
          ref={composeErrorAlertRef}
          role="alert"
          tabIndex={-1}
        >
          {error}
        </p>
      ) : null}
      {stage === 'compose' ? (
        <>
          {mode === 'example' ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <fieldset className="rounded border border-border bg-input p-3 text-[12px]">
                  <legend className="px-1 font-medium">Original</legend>
                  <p className="text-[11px] text-muted">
                    Before treatment · PNG, JPEG, or WebP · up to 20 MiB
                  </p>
                  <label
                    className="mt-3 block text-[11px] text-secondary"
                    htmlFor="ai-treatment-upload-original"
                  >
                    Upload Original
                  </label>
                  <input
                    accept="image/png,image/jpeg,image/webp"
                    className="focus-ring mt-1 block min-h-11 w-full text-[12px]"
                    id="ai-treatment-upload-original"
                    ref={originalExampleInputRef}
                    onChange={(event) =>
                      void chooseFile(
                        'original',
                        event.target.files?.[0] ?? null,
                        event.currentTarget,
                      )
                    }
                    type="file"
                  />
                  <label
                    className="mt-3 block text-[11px] text-secondary"
                    htmlFor="ai-treatment-project-original"
                  >
                    Choose Original from This Project
                  </label>
                  <select
                    className="focus-ring mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary"
                    id="ai-treatment-project-original"
                    onChange={(event) =>
                      selectTeachingProjectRef(
                        'originalRefId',
                        event.target.value || null,
                      )
                    }
                    value={normalizedTeachingProjectRefs.originalRefId ?? ''}
                  >
                    <option value="">Choose a project image</option>
                    {project.documents.map((document) => (
                      <option
                        disabled={
                          !aiTreatmentPlanningPreviewIsAvailable(
                            document.thumbnail,
                          ) ||
                          document.id ===
                            normalizedTeachingProjectRefs.desiredRefId
                        }
                        key={document.id}
                        value={document.id}
                      >
                        {document.title}
                      </option>
                    ))}
                  </select>
                  {originalProjectThumbnail ? (
                    <img
                      alt={
                        'Original project teaching image: ' +
                        (originalProjectDocument?.title ?? 'Project image')
                      }
                      className="mt-3 aspect-video w-full rounded object-contain"
                      src={originalProjectThumbnail}
                    />
                  ) : original ? (
                    <img
                      alt={'Original example: ' + original.file.name}
                      className="mt-3 aspect-video w-full rounded object-contain"
                      src={original.preview}
                    />
                  ) : null}
                </fieldset>
                <fieldset className="rounded border border-border bg-input p-3 text-[12px]">
                  <legend className="px-1 font-medium">Desired Result</legend>
                  <p className="text-[11px] text-muted">
                    After treatment · PNG, JPEG, or WebP · up to 20 MiB
                  </p>
                  <label
                    className="mt-3 block text-[11px] text-secondary"
                    htmlFor="ai-treatment-upload-desired"
                  >
                    Upload Desired Result
                  </label>
                  <input
                    accept="image/png,image/jpeg,image/webp"
                    className="focus-ring mt-1 block min-h-11 w-full text-[12px]"
                    id="ai-treatment-upload-desired"
                    ref={desiredExampleInputRef}
                    onChange={(event) =>
                      void chooseFile(
                        'desired',
                        event.target.files?.[0] ?? null,
                        event.currentTarget,
                      )
                    }
                    type="file"
                  />
                  <label
                    className="mt-3 block text-[11px] text-secondary"
                    htmlFor="ai-treatment-project-desired"
                  >
                    Choose Desired Result from This Project
                  </label>
                  <select
                    className="focus-ring mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary"
                    id="ai-treatment-project-desired"
                    onChange={(event) =>
                      selectTeachingProjectRef(
                        'desiredRefId',
                        event.target.value || null,
                      )
                    }
                    value={normalizedTeachingProjectRefs.desiredRefId ?? ''}
                  >
                    <option value="">Choose a project image</option>
                    {project.documents.map((document) => (
                      <option
                        disabled={
                          !aiTreatmentPlanningPreviewIsAvailable(
                            document.thumbnail,
                          ) ||
                          document.id ===
                            normalizedTeachingProjectRefs.originalRefId
                        }
                        key={document.id}
                        value={document.id}
                      >
                        {document.title}
                      </option>
                    ))}
                  </select>
                  {desiredProjectThumbnail ? (
                    <img
                      alt={
                        'Desired result project teaching image: ' +
                        (desiredProjectDocument?.title ?? 'Project image')
                      }
                      className="mt-3 aspect-video w-full rounded object-contain"
                      src={desiredProjectThumbnail}
                    />
                  ) : desired ? (
                    <img
                      alt={'Desired-result example: ' + desired.file.name}
                      className="mt-3 aspect-video w-full rounded object-contain"
                      src={desired.preview}
                    />
                  ) : null}
                </fieldset>
              </div>
              <p
                className="rounded border border-accent bg-accent-surface p-3 text-[11px] leading-4 text-secondary"
                role="status"
              >
                {teachingProjectRefIds.length} project teaching image
                {teachingProjectRefIds.length === 1 ? '' : 's'} ·{' '}
                {rolloutTargetIds.length} photo
                {rolloutTargetIds.length === 1 ? '' : 's'} to process · Teaching
                images will not be changed.
              </p>
              {exampleInputError ||
              ((original ||
                desired ||
                originalProjectDocument ||
                desiredProjectDocument) &&
                exampleError) ? (
                <p
                  className="rounded border border-danger bg-danger-surface p-3 text-[12px] text-primary"
                  role="alert"
                >
                  {exampleInputError ?? exampleError}
                </p>
              ) : null}
            </>
          ) : null}
          {projectMissionMatchSet ? (
            <section
              aria-labelledby="ai-treatment-project-mission-match-set-title"
              className="rounded border border-accent bg-accent-surface p-3 text-[11px] leading-4 text-secondary"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3
                    className="font-medium text-primary"
                    id="ai-treatment-project-mission-match-set-title"
                    ref={projectMissionMatchSetHeadingRef}
                    tabIndex={-1}
                  >
                    {projectMissionMatchSet.locallyModified
                      ? 'Batch Treatment Scope Locally Modified'
                      : 'Batch Treatment Frozen Scope'}
                  </h3>
                  <p className="mt-1">
                    {rolloutTargetIds.length} selected photo
                    {rolloutTargetIds.length === 1 ? '' : 's'} · Exact local
                    criteria correlation retained internally
                    {projectMissionMatchSet.locallyModified
                      ? '. The original criteria no longer describes this exact selection.'
                      : '; not authentication or authority.'}
                  </p>
                  <p className="mt-1">
                    Current Library project only—not a watched folder. Matching
                    and this scope handoff stay local until you separately
                    review and consent to one representative planning preview.
                  </p>
                  {!projectMissionMatchSet.locallyModified ? (
                    <p
                      className="mt-2 text-primary"
                      id="ai-treatment-project-mission-frozen-scope"
                    >
                      This exact target set and test photo are frozen. Edit
                      Scope reopens local matching; confirm a new scope to
                      freeze it again.
                    </p>
                  ) : null}
                </div>
                <button
                  className="focus-ring min-h-11 shrink-0 rounded border border-border bg-panel px-3 text-[12px] text-primary hover:bg-hover"
                  onClick={() => openProjectMission('review')}
                  ref={projectMissionReviewButtonRef}
                  type="button"
                >
                  Edit Scope
                </button>
              </div>
            </section>
          ) : null}
          <section
            aria-labelledby="ai-treatment-supported-scope"
            className="rounded border border-border bg-input p-3 text-[11px] leading-4 text-secondary"
          >
            <h3
              className="font-medium text-primary"
              id="ai-treatment-supported-scope"
            >
              Supported scope
            </h3>
            <p className="mt-1">
              One treatment may combine safe whole-image photo adjustments, one
              audited frozen Vivid, Matte Fade, or Sepia look, an optional
              pre-treatment resize, and fixed text on compatible canvases, then
              export flattened PNG copies. When fixed text is used, resize
              normalizes the canvas before that text is added. Subject or
              composition replacement and selections are not supported.
            </p>
            <p className="mt-2">
              Any grid is planning evidence only. It never supplies click,
              selection, mask, or canvas coordinates.
            </p>
          </section>
          <label
            className="block text-[12px] font-medium"
            htmlFor="ai-treatment-goal"
          >
            {mode === 'example' ? 'Optional Goal' : 'What should change?'}
            <textarea
              className="focus-ring mt-2 min-h-32 w-full rounded border border-border bg-input p-3 text-[13px] font-normal text-primary placeholder:text-muted"
              id="ai-treatment-goal"
              aria-describedby={aiTreatmentGoalDescribedBy(
                !goalSafety.safe,
                aiTreatmentIsReviseRequestNotice(consentNotice),
              )}
              maxLength={MAX_GOAL_CHARS}
              onChange={(event) => {
                setGoalStarterFeedback(null);
                clearProviderConsent('goal');
                setGoal(event.target.value);
                invalidate();
              }}
              placeholder="Reduce haze and noise while preserving natural texture and product detail."
              ref={goalRef}
              value={goal}
            />
            {aiTreatmentIsReviseRequestNotice(consentNotice) ? (
              <>
                <p
                  className="mt-2 rounded border border-warn-border bg-warn-surface p-3 text-[12px] font-normal text-primary"
                  id="ai-treatment-revise-request-status"
                  role="status"
                >
                  {consentNotice}
                </p>
                <p className="mt-2 text-[11px] font-normal leading-4 text-secondary">
                  {AI_TREATMENT_REVISE_REQUEST_BOUNDARY}
                </p>
              </>
            ) : null}
            <span className="mt-1 block text-[11px] font-normal leading-4 text-muted">
              Write naturally—describe the result, constraints, and order you
              care about. Unsupported steps are flagged before editing.
            </span>
            {goal.length >= MAX_GOAL_CHARS - 1_000 ? (
              <p className="mt-1 text-[11px] font-normal text-secondary">
                {goal.length.toLocaleString()} /{' '}
                {MAX_GOAL_CHARS.toLocaleString()} characters. Keep the treatment
                brief focused.
              </p>
            ) : null}
          </label>
          {mode === 'goal' &&
          localSpatialTreatmentPreflight.recommendation !== 'none' ? (
            <section
              aria-labelledby="ai-treatment-local-region-preflight-title"
              aria-live="polite"
              className="rounded border border-accent bg-accent-surface p-3 text-[12px] leading-5 text-primary"
              id="ai-treatment-local-region-preflight"
              role="status"
            >
              <h3
                className="font-medium"
                id="ai-treatment-local-region-preflight-title"
              >
                {localSpatialTreatmentPreflight.title}
              </h3>
              <p className="mt-1 text-secondary">
                {localSpatialTreatmentPreflight.message}
              </p>
              <button
                className="focus-ring mt-3 min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover"
                id="ai-treatment-local-region-preflight-open"
                onClick={() =>
                  openLocalRegionCleanup(
                    localSpatialTreatmentPreflight.suggestedTreatment,
                  )
                }
                ref={localRegionCleanupButtonRef}
                type="button"
              >
                Mark Regions Locally
              </button>
            </section>
          ) : null}
          {mode === 'goal' ? (
            <section
              aria-labelledby="ai-treatment-goal-building-blocks-title"
              className="rounded border border-border bg-input p-3"
            >
              <h3
                className="text-[12px] font-medium text-primary"
                id="ai-treatment-goal-building-blocks-title"
              >
                {AI_TREATMENT_GOAL_BUILDING_BLOCKS_TITLE}
              </h3>
              <p className="mt-1 text-[11px] leading-4 text-secondary">
                {AI_TREATMENT_GOAL_BUILDING_BLOCKS_BOUNDARY}
              </p>
              <div className="mt-3 space-y-2">
                {AI_TREATMENT_GOAL_BUILDING_BLOCKS.map((block, index) => {
                  const presentation =
                    AI_TREATMENT_GOAL_BUILDING_BLOCKS_PRESENTATION[index];
                  return (
                    <article
                      className="rounded border border-border bg-panel p-2"
                      key={block.label}
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <h4 className="text-[11px] font-medium text-primary">
                            {presentation.label}
                          </h4>
                          <p
                            className="mt-1 text-[11px] leading-4 text-secondary"
                            id={presentation.sentenceId}
                          >
                            {block.fragment}
                          </p>
                        </div>
                        <button
                          aria-describedby={presentation.sentenceId}
                          className="focus-ring min-h-11 shrink-0 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover"
                          onClick={() => addGoalBuildingBlock(block.fragment)}
                          type="button"
                        >
                          {presentation.actionLabel}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
              <p
                aria-atomic="true"
                aria-live="polite"
                className="mt-2 min-h-5 text-[11px] text-secondary"
                role="status"
              >
                {goalStarterFeedback ? (
                  <span key={goalStarterFeedback.id}>
                    {goalStarterFeedback.text}
                  </span>
                ) : null}
              </p>
            </section>
          ) : null}
          <fieldset
            aria-describedby={
              projectMissionScopeFrozen
                ? 'ai-treatment-project-mission-frozen-scope'
                : undefined
            }
            aria-readonly={projectMissionScopeFrozen || undefined}
            className="rounded border border-border bg-input p-3"
            ref={photosToProcessRef}
            tabIndex={-1}
          >
            <legend className="px-1 text-[12px] font-medium">
              Photos to Process
            </legend>
            <p className="text-[11px] leading-4 text-muted">
              Select photos in their current project order. Project teaching
              images are excluded automatically.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                className="focus-ring min-h-11 rounded border border-border px-3 text-[11px] text-primary hover:bg-hover"
                disabled={projectMissionScopeFrozen}
                onClick={() => {
                  if (projectMissionScopeFrozen) return;
                  invalidate();
                  markProjectMissionLocallyModified();
                  setSelected([...eligible]);
                }}
                type="button"
              >
                All Eligible
              </button>
              <button
                className="focus-ring min-h-11 rounded border border-border px-3 text-[11px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                disabled={
                  projectMissionScopeFrozen || rolloutTargetIds.length === 0
                }
                onClick={() => {
                  if (projectMissionScopeFrozen) return;
                  clearProviderConsent('representative-target');
                  invalidatePreparedPreview();
                  invalidate();
                  markProjectMissionLocallyModified();
                  setSelected([]);
                  setRepresentativeTargetId(null);
                }}
                type="button"
              >
                Clear
              </button>
            </div>
            <div className="mt-2 max-h-44 space-y-1 overflow-y-auto">
              {photosToProcessPageResult.items.map((source) => {
                const isTeaching = teachingProjectRefIds.includes(source.refId);
                return (
                  <label
                    className="flex min-h-11 items-center gap-2 text-[12px]"
                    key={source.refId}
                  >
                    <input
                      checked={selectedTargetIds.has(source.refId)}
                      disabled={
                        projectMissionScopeFrozen ||
                        source.status === 'skipped' ||
                        isTeaching
                      }
                      onChange={() => toggle(source.refId)}
                      type="checkbox"
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {source.title}
                    </span>
                    <span className="text-[10px] text-muted">
                      {isTeaching
                        ? 'Teaching image'
                        : source.status === 'skipped'
                          ? 'Unavailable'
                          : source.status === 'ready'
                            ? 'Ready'
                            : 'Local read access at test/run'}
                    </span>
                  </label>
                );
              })}
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <p
                aria-atomic="true"
                aria-live="polite"
                className="text-[11px] text-muted"
                role="status"
              >
                {aiTreatmentTargetListPageStatus(
                  summary.length,
                  photosToProcessPageResult.page,
                )}
              </p>
              {photosToProcessPageResult.pageCount > 1 ? (
                <div className="flex shrink-0 gap-1">
                  <button
                    aria-label="Previous photos to process page"
                    className="focus-ring min-h-11 rounded border border-border px-2 text-[11px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={photosToProcessPageResult.page === 0}
                    onClick={() =>
                      setPhotosToProcessPage((current) => current - 1)
                    }
                    type="button"
                  >
                    Previous
                  </button>
                  <button
                    aria-label="Next photos to process page"
                    className="focus-ring min-h-11 rounded border border-border px-2 text-[11px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={
                      photosToProcessPageResult.page ===
                      photosToProcessPageResult.pageCount - 1
                    }
                    onClick={() =>
                      setPhotosToProcessPage((current) => current + 1)
                    }
                    type="button"
                  >
                    Next
                  </button>
                </div>
              ) : null}
            </div>
            {rolloutTargetIds.length === 0 ? (
              <p
                className="mt-3 rounded border border-warn-border bg-warn-surface p-3 text-[11px] leading-4 text-primary"
                role="alert"
              >
                No photos remain to process. Uploading an Original or Desired
                example returns that project image to the photo list. You can
                also choose different project teaching images or add another
                runnable photo before planning or running a local test.
              </p>
            ) : null}
          </fieldset>
          <fieldset
            aria-describedby={
              projectMissionScopeFrozen
                ? 'ai-treatment-project-mission-frozen-scope'
                : undefined
            }
            aria-readonly={projectMissionScopeFrozen || undefined}
            className="rounded border border-border bg-input p-3"
            ref={testPhotoRef}
            tabIndex={-1}
          >
            <legend className="px-1 text-[12px] font-medium">Test Photo</legend>
            <p className="text-[11px] leading-4 text-muted">
              Choose one selected photo. Its exact saved low-resolution preview
              can be separately reviewed and consented to for Gemini planning;
              you can test its full source locally later. Photos to process stay
              above.
            </p>
            <div
              aria-label="Selected planning targets"
              className="mt-2 max-h-64 overflow-y-auto pr-1"
              role="region"
            >
              <div
                className="grid gap-2"
                role="radiogroup"
                aria-label="Test Photo"
              >
                {testPhotoPageResult.items.map((source) => {
                  const document = projectDocumentsById.get(source.refId);
                  const previewThumbnail = isBoundedLocalLibraryThumbnail(
                    document?.thumbnail,
                  )
                    ? document.thumbnail
                    : undefined;
                  const previewAvailable = Boolean(previewThumbnail);
                  return (
                    <label
                      className={
                        'focus-ring-within forced-colors:focus-within:outline forced-colors:focus-within:outline-2 flex min-h-11 cursor-pointer items-center gap-3 rounded border p-2 text-[12px] ' +
                        (representativeTargetId === source.refId
                          ? 'border-accent bg-accent-surface'
                          : 'border-border bg-panel hover:bg-hover')
                      }
                      key={source.refId}
                    >
                      <input
                        checked={representativeTargetId === source.refId}
                        disabled={projectMissionScopeFrozen}
                        name="ai-treatment-representative-target"
                        onChange={() =>
                          selectRepresentativeTarget(source.refId)
                        }
                        type="radio"
                        value={source.refId}
                      />
                      {previewAvailable ? (
                        <img
                          alt=""
                          className="h-9 w-12 rounded object-cover"
                          src={previewThumbnail}
                        />
                      ) : null}
                      <span className="min-w-0 flex-1 truncate">
                        {source.title}
                      </span>
                      {representativeTargetId === source.refId ? (
                        <span className="text-[10px] text-accent-hover">
                          {previewAvailable
                            ? 'Test photo'
                            : 'Preview unavailable'}
                        </span>
                      ) : null}
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p
                  aria-atomic="true"
                  aria-live="polite"
                  className="text-[11px] text-muted"
                  role="status"
                >
                  {aiTreatmentTargetListPageStatus(
                    selectedSummary.length,
                    testPhotoPageResult.page,
                  )}
                </p>
                {representativeTarget ? (
                  <p className="truncate text-[11px] text-secondary">
                    Current test photo: {representativeTarget.title}
                  </p>
                ) : null}
              </div>
              {testPhotoPageResult.pageCount > 1 ? (
                <div className="flex shrink-0 gap-1">
                  <button
                    aria-label="Previous test photo page"
                    className="focus-ring min-h-11 rounded border border-border px-2 text-[11px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={testPhotoPageResult.page === 0}
                    onClick={() => setTestPhotoPage((current) => current - 1)}
                    type="button"
                  >
                    Previous
                  </button>
                  <button
                    aria-label="Next test photo page"
                    className="focus-ring min-h-11 rounded border border-border px-2 text-[11px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={
                      testPhotoPageResult.page ===
                      testPhotoPageResult.pageCount - 1
                    }
                    onClick={() => setTestPhotoPage((current) => current + 1)}
                    type="button"
                  >
                    Next
                  </button>
                </div>
              ) : null}
            </div>
            {rolloutTargetIds.length > 0 &&
            !selectedSavedPlanningPreviewAvailable ? (
              <div className="mt-3 rounded border border-warn-border bg-warn-surface p-3 text-[11px] leading-4 text-primary">
                <p>
                  Open the photo in this project and re-add it so a saved local
                  preview exists before planning.
                </p>
                <button
                  className="focus-ring mt-3 min-h-11 rounded border border-border bg-panel-raised px-3 text-primary hover:bg-hover disabled:opacity-45"
                  disabled={!onReturnToProject}
                  onClick={onReturnToProject}
                  ref={returnToProjectRef}
                  type="button"
                >
                  Return to Project
                </button>
              </div>
            ) : null}
          </fieldset>
          {isDevelopment && advertisedPlanningProfiles.length > 0 ? (
            <details className="rounded border border-border bg-input p-3 text-[12px]">
              <summary
                className="focus-ring flex min-h-11 cursor-pointer items-center font-medium"
                ref={planningQualitySummaryRef}
              >
                {aiTreatmentPlanningQualitySummary(selectedPlanningProfile)}
              </summary>
              <p className="mt-1 leading-5 text-secondary">
                Choose a task role for the treatment plan. This changes the plan
                only; it never bypasses the disposable canary.
              </p>
              <div
                aria-label="Planning Quality options"
                className="mt-3 grid gap-2"
                role="radiogroup"
              >
                {advertisedPlanningProfiles.map((profile) => {
                  const route = aiTreatmentPlanningRouteDetails(profile.id);
                  return (
                    <label
                      className={
                        AI_TREATMENT_CHOICE_CARD_CLASS +
                        ' flex min-h-11 cursor-pointer items-start gap-2 rounded border p-3 transition-colors ' +
                        (selectedPlanningProfile === profile.id
                          ? 'border-accent bg-accent-surface'
                          : 'border-border bg-panel hover:bg-hover')
                      }
                      key={profile.id}
                    >
                      <input
                        checked={selectedPlanningProfile === profile.id}
                        name="ai-treatment-planning-profile"
                        onChange={() => {
                          clearProviderConsent('planning-profile');
                          if (profile.id !== planningProfile) {
                            clearProviderConsent('planning-profile');
                            invalidate();
                            setPlanningProfile(profile.id);
                          }
                          invalidate();
                        }}
                        type="radio"
                        value={profile.id}
                      />
                      <span>
                        <span className="font-medium text-primary">
                          {profile.id === 'fast'
                            ? 'Fast Plan (Default, Lower Cost)'
                            : 'Detailed Plan (Best for subtle matching or complex goals)'}
                        </span>
                        <span className="block text-[11px] leading-4 text-secondary">
                          {aiTreatmentPlanningProfileCopy(profile.id)}
                        </span>
                        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-[10px] leading-4 text-muted">
                          <dt>Model</dt>
                          <dd className="text-secondary">{route.model}</dd>
                          <dt>Thinking</dt>
                          <dd className="text-secondary">
                            {route.thinkingLevel}
                          </dd>
                          <dt>Provider rounds</dt>
                          <dd className="text-secondary">
                            Up to {route.maxRounds}
                          </dd>
                          <dt>Output-token cap per round</dt>
                          <dd className="text-secondary">
                            {route.maxOutputTokens.toLocaleString()} tokens
                          </dd>
                        </dl>
                      </span>
                    </label>
                  );
                })}
              </div>
            </details>
          ) : null}
          {isDevelopment && !selectedPlanningProfileAvailable ? (
            <p
              className="rounded border border-warn-border bg-warn-surface p-3 text-[12px] text-primary"
              role="status"
            >
              The selected{' '}
              {selectedPlanningProfile === 'reasoning'
                ? 'Detailed Plan'
                : 'Fast Plan'}{' '}
              route is not currently available. Your route selection was kept;
              choose an available route and review consent before planning.
            </p>
          ) : null}
          {mode === 'example' &&
          advertisedPlanningProfiles.some(
            (profile) => profile.id === 'reasoning',
          ) ? (
            <p className="rounded border border-accent bg-accent-surface p-3 text-[11px] leading-4 text-secondary">
              <b className="text-primary">For subtle matching:</b> Detailed Plan
              is best when the desired result depends on fine color, texture, or
              multi-step visual changes.
            </p>
          ) : null}
          {isDevelopment ? (
            <section
              aria-labelledby="ai-treatment-outbound-preview-title"
              className="focus-ring rounded border border-accent bg-accent-surface p-3 text-[12px]"
              id="ai-treatment-exact-preview"
              ref={exactPreviewRef}
              tabIndex={-1}
            >
              <h3
                className="font-medium text-primary"
                id="ai-treatment-outbound-preview-title"
              >
                What Gemini Sees
              </h3>
              <p className="mt-1 leading-5 text-secondary">
                Prepare the exact low-resolution images locally before consent.
                The grid is painted into each image; it is never recreated with
                CSS. Preparing a preview does not contact Gemini.
              </p>
              <button
                className="focus-ring mt-3 inline-flex min-h-11 items-center justify-center rounded border border-accent px-3 text-[12px] font-medium text-primary hover:bg-accent-surface disabled:cursor-not-allowed disabled:opacity-45"
                disabled={
                  preparingPreview ||
                  companionPreviewSources.length !== expectedPreviewCount
                }
                onClick={() => void prepareCompanionPreview()}
                type="button"
              >
                {preparingPreview
                  ? 'Preparing Exact Grid Previews…'
                  : 'Show What Gemini Sees'}
              </button>
              {!representativeTargetPreviewAvailable ? (
                <p className="mt-2 text-[11px] leading-4 text-secondary">
                  This selected target has no local planning preview. Choose
                  another planning target, or open and re-add this document to
                  create one locally. Nothing has been sent to Gemini.
                </p>
              ) : companionPreviewSources.length !== expectedPreviewCount ? (
                <p className="mt-2 text-[11px] leading-4 text-secondary">
                  Add both example images to prepare the exact preview.
                </p>
              ) : null}
              {previewError ? (
                <p
                  className="mt-2 rounded border border-danger bg-danger-surface p-2 text-[11px] text-primary"
                  role="alert"
                >
                  {previewError}
                </p>
              ) : null}
              {previewsReady ? (
                <div className="mt-3 space-y-3">
                  <div className="rounded border border-border bg-input p-2 text-[11px] leading-4">
                    <p className="font-medium text-primary">Displayed goal</p>
                    <p className="mt-1 whitespace-pre-wrap text-secondary">
                      {effectiveGoal}
                    </p>
                  </div>
                  <p
                    className="text-[11px] leading-4 text-secondary"
                    role="status"
                  >
                    {previewTransferState === 'local-only'
                      ? 'These exact bytes are prepared only in memory. Reviewing them has not started a new provider request.'
                      : 'These exact bytes were sent or may have been sent during the prior planning attempt. Confirm again before another provider attempt.'}
                  </p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {preparedPreview?.images.map((image) => (
                      <figure
                        className="rounded border border-border bg-input p-2"
                        key={image.role}
                      >
                        <img
                          alt={`${image.label ?? image.role}: exact gridded provider preview`}
                          className="aspect-video w-full rounded object-contain"
                          src={image.dataUrl}
                        />
                        <figcaption className="mt-2 text-[11px] leading-4">
                          <span className="block font-medium text-primary">
                            {image.label ?? image.role}
                          </span>
                          <span className="block text-secondary">
                            Provider role:{' '}
                            {aiTreatmentCompanionPreviewRoleLabel(image.role)} ·{' '}
                            {aiTreatmentCompanionPreviewDetails(image)}
                          </span>
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                  <div className="grid gap-3 text-[11px] leading-4 sm:grid-cols-2">
                    <div>
                      <p className="font-medium text-primary">
                        Sent after consent
                      </p>
                      <ul className="mt-1 list-disc space-y-1 pl-4 text-secondary">
                        <li>The displayed treatment goal.</li>
                        <li>
                          These exact gridded preview images, which may be
                          resent in each provider request or correction.
                        </li>
                        <li>
                          Bounded planning instructions, tool schema, and the
                          selected model route.
                        </li>
                      </ul>
                    </div>
                    <div>
                      <p className="font-medium text-primary">Not Sent</p>
                      <ul className="mt-1 list-disc space-y-1 pl-4 text-secondary">
                        <li>Every other project image.</li>
                        <li>
                          Project title, filenames, local project or document
                          IDs, and paths.
                        </li>
                        <li>Library history or your Gemini API key.</li>
                      </ul>
                    </div>
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}
          {planningFailure || importRecoveryError ? (
            <section
              aria-labelledby="ai-treatment-planning-recovery-title"
              className={`focus-ring rounded border p-3 text-[12px] leading-5 text-primary ${aiTreatmentRecoveryPresentation(planningFailure, importRecoveryError).className}`}
              ref={recoveryCardRef}
              role="alert"
              tabIndex={-1}
            >
              <h3
                className="font-medium"
                id="ai-treatment-planning-recovery-title"
              >
                {
                  aiTreatmentRecoveryPresentation(
                    planningFailure,
                    importRecoveryError,
                  ).title
                }
              </h3>
              <p className="mt-1">
                {planningFailure
                  ? aiTreatmentPlanningFailureCopy(planningFailure)
                  : importRecoveryError}
              </p>
              <p className="mt-2 text-secondary">
                Reviewing the exact preview, checking local readiness, and
                importing a local plan file stay on this device. None contacts
                Gemini or automatically retries planning.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover"
                  onClick={() => {
                    scrollAiTreatmentRecoveryTargetIntoView(
                      canonicalConnectionControlRef.current,
                      'center',
                    );
                    canonicalConnectionControlRef.current?.focus({
                      preventScroll: true,
                    });
                  }}
                  type="button"
                >
                  Go to Connection Controls
                </button>
                <button
                  className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover"
                  onClick={returnToExactPreview}
                  type="button"
                >
                  Review Exact Preview
                </button>
                <button
                  className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover"
                  onClick={() => {
                    scrollAiTreatmentRecoveryTargetIntoView(
                      canonicalPlanImportInputRef.current,
                      'center',
                    );
                    canonicalPlanImportInputRef.current?.focus({
                      preventScroll: true,
                    });
                  }}
                  type="button"
                >
                  Go to Plan Import
                </button>
              </div>
            </section>
          ) : null}
          {!goalSafety.safe ? (
            <p
              className="rounded border border-danger bg-danger-surface p-3 text-[12px] leading-5 text-primary"
              id="ai-treatment-goal-safety"
              role="status"
            >
              {goalSafety.message} This stays local and was not sent. GIMPshop
              Web does not redact planning goals; remove it before provider
              consent.
            </p>
          ) : null}
          <p
            className="rounded border border-border bg-input p-3 text-[11px] leading-4 text-secondary"
            id="ai-treatment-remote-data-disclosure"
          >
            {AI_TREATMENT_REMOTE_DATA_DISCLOSURE}
          </p>
          <label className="flex items-start gap-2 rounded border border-warn-border bg-warn-surface p-3 text-[12px] leading-5 text-primary">
            <input
              aria-describedby={aiTreatmentConsentDescribedBy(!goalSafety.safe)}
              checked={consent}
              className="mt-1 shrink-0"
              disabled={
                !previewsReady ||
                !goalSafety.safe ||
                companionChecking ||
                !selectedPlanningProfileAvailable
              }
              ref={consentRef}
              onChange={(event) => {
                setConsent(event.target.checked);
                setConsentNotice(null);
                invalidate();
              }}
              type="checkbox"
            />
            <span>{aiTreatmentConsentLabel(selectedPlanningProfile)}</span>
          </label>
          <p
            className="mt-1 text-[11px] leading-4 text-muted"
            id="ai-treatment-consent-policy"
          >
            {aiTreatmentConsentPolicyCopy(selectedPlanningProfile)}
            {!previewsReady
              ? ' Show What Gemini Sees to prepare and review the exact grid previews before consenting.'
              : ''}
          </p>
          {consentNotice && !aiTreatmentIsReviseRequestNotice(consentNotice) ? (
            <p
              className="rounded border border-warn-border bg-warn-surface p-3 text-[12px] text-primary"
              role="status"
            >
              {consentNotice}
            </p>
          ) : null}
          <div
            className="rounded border border-border bg-panel-raised p-3 text-[12px]"
            ref={connectionStatusRef}
            tabIndex={-1}
          >
            <p className="font-medium">Local Gemini companion</p>
            <p className="mt-1 leading-5 text-secondary">
              {isDevelopment
                ? companion.ready
                  ? `Ready: ${companion.label}. Low-resolution, gridded previews are sent only after your consent.`
                  : `${companion.label}. This browser build never contains a provider key.`
                : 'This static build uses validated Gemini plan imports. It never contains a provider key or a companion endpoint.'}
            </p>
            {isDevelopment ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  className="focus-ring min-h-11 rounded border border-border px-2 text-[11px] text-primary hover:bg-hover disabled:cursor-wait disabled:opacity-60"
                  disabled={companionChecking}
                  onClick={() => void refreshCompanionStatus()}
                  ref={canonicalConnectionControlRef}
                  type="button"
                >
                  {companionChecking
                    ? 'Checking…'
                    : companion.ready
                      ? 'Recheck Connection'
                      : 'Check Connection'}
                </button>
                <span aria-live="polite" className="text-[11px] text-secondary">
                  {companionChecking
                    ? 'Checking connection'
                    : companion.ready
                      ? 'Connected'
                      : 'Connection unavailable'}
                </span>
              </div>
            ) : null}
            {isDevelopment && !companion.ready ? (
              <details className="mt-2 text-[11px] text-secondary">
                <summary className="cursor-pointer">Local setup</summary>
                <p className="mt-1 leading-4">
                  Run{' '}
                  <code className="select-all rounded bg-input px-1 text-primary">
                    npm run automation:ai-companion
                  </code>{' '}
                  in a local terminal, then use Check Connection. Keep provider
                  credentials outside the browser.
                </p>
              </details>
            ) : null}
            <label className="focus-ring-within mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded border border-border px-3 hover:bg-hover">
              <Upload aria-hidden="true" className="h-4 w-4" />
              Import Gemini Plan JSON
              <input
                accept="application/json,.json"
                className="sr-only"
                onChange={(event) =>
                  void importPlan(
                    event.target.files?.[0] ?? null,
                    event.currentTarget,
                  )
                }
                ref={canonicalPlanImportInputRef}
                type="file"
              />
            </label>
          </div>
          {capabilityGap ? (
            <section
              aria-labelledby="ai-treatment-capability-gap-title"
              className="rounded border border-warn-border bg-warn-surface p-4 text-[12px] leading-5 text-primary"
              ref={capabilityGapRef}
              role="alert"
              tabIndex={-1}
            >
              <h3
                className="font-medium text-primary"
                id="ai-treatment-capability-gap-title"
              >
                {capabilityGapPresentation.title}
              </h3>
              <p className="mt-1">
                {capabilityGapPresentation.isRegional
                  ? 'Low-resolution planning-grid coordinates are planning-only, not authoritative for a local region. Mark exact regions against each local source, then choose Content-Aware Fill, Opaque Cover, or Regional Blur locally before previewing. Regional Blur is cosmetic only, not secure redaction: details may remain recognizable or recoverable. Use Opaque Cover for sensitive information.'
                  : aiTreatmentCapabilityGapGuidance()}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {capabilityGapPresentation.isRegional ? (
                  <button
                    className="focus-ring inline-flex min-h-11 items-center justify-center rounded bg-primary px-4 text-[12px] font-medium text-app hover:bg-secondary"
                    onClick={() => openLocalRegionCleanup(null)}
                    ref={localRegionCleanupButtonRef}
                    type="button"
                  >
                    Mark Regions Locally
                  </button>
                ) : null}
                <button
                  className={`focus-ring inline-flex min-h-11 items-center justify-center rounded px-4 text-[12px] font-medium ${capabilityGapPresentation.isRegional ? 'border border-border bg-panel-raised text-primary hover:bg-hover' : 'bg-primary text-app hover:bg-secondary'}`}
                  onClick={() => goalRef.current?.focus()}
                  type="button"
                >
                  Revise Goal
                </button>
                {capabilityGapCanTryDetailedPlan ? (
                  <button
                    className="focus-ring inline-flex min-h-11 items-center justify-center rounded border border-accent bg-accent-surface px-4 text-[12px] font-medium text-primary hover:bg-accent-surface-strong"
                    onClick={tryDetailedPlan}
                    type="button"
                  >
                    Try Detailed Plan
                  </button>
                ) : null}
                <button
                  className="focus-ring inline-flex min-h-11 items-center justify-center rounded border border-border bg-panel-raised px-4 text-[12px] font-medium text-primary hover:bg-hover"
                  onClick={onUseRecipe}
                  type="button"
                >
                  Use a Whole-Image Recipe Instead
                </button>
              </div>
            </section>
          ) : null}
          {!executionReady && executionReason ? (
            <section
              aria-labelledby="ai-treatment-local-canary-unavailable-title"
              className="rounded border border-warn-border bg-warn-surface p-3 text-[12px] leading-5 text-primary"
              role="status"
            >
              <h3
                className="font-medium text-primary"
                id="ai-treatment-local-canary-unavailable-title"
              >
                Local Canary Unavailable
              </h3>
              <p className="mt-1 text-secondary">{executionReason}</p>
              <p className="mt-1 text-secondary">
                You can still send this planning request, review the returned
                plan, and download it. A local canary and approval require a
                browser session that can coordinate edits across tabs.
              </p>
            </section>
          ) : null}
          {isDevelopment ? (
            <section
              aria-labelledby="ai-treatment-request-preflight-title"
              className="rounded border border-accent bg-accent-surface p-3 text-[12px]"
            >
              <h3
                className="font-medium text-primary"
                id="ai-treatment-request-preflight-title"
              >
                Gemini Request Preflight
              </h3>
              <dl className="mt-2 grid gap-x-3 gap-y-2 sm:grid-cols-[9rem_1fr]">
                <dt className="font-medium text-primary">Selected route</dt>
                <dd className="text-secondary">
                  {geminiRequestPreflight.routeBudget}
                </dd>
                <dt className="font-medium text-primary">Exact previews</dt>
                <dd className="text-secondary">
                  {geminiRequestPreflight.exactPreviews}
                </dd>
                <dt className="font-medium text-primary">Planning Preview</dt>
                <dd className="text-secondary">
                  {geminiRequestPreflight.planningPreview}
                </dd>
                <dt className="font-medium text-primary">Canary and exports</dt>
                <dd className="text-secondary">
                  {geminiRequestPreflight.canaryAndExports}
                </dd>
                <dt className="font-medium text-primary">
                  Consent and transfer
                </dt>
                <dd className="text-secondary">
                  {geminiRequestPreflight.consentAndTransfer}
                </dd>
                <dt className="font-medium text-primary">Provider boundary</dt>
                <dd className="text-secondary">
                  {geminiRequestPreflight.providerBoundary}
                </dd>
              </dl>
              <button
                className="focus-ring mt-3 inline-flex min-h-11 items-center justify-center rounded border border-border px-3 text-[12px] text-primary hover:bg-hover"
                onClick={returnToExactPreview}
                type="button"
              >
                Review Exact Previews
              </button>
            </section>
          ) : null}
          {isDevelopment ? (
            <>
              <div
                aria-live="polite"
                className="rounded border border-border bg-input p-3 text-[12px]"
                id="ai-treatment-send-blockers"
              >
                <p className="font-medium">Send to Gemini &amp; Review Plan</p>
                <p className="mt-1 text-secondary">
                  {aiTreatmentSendChecklistCopy(blockers)}
                </p>
              </div>
              <button
                aria-describedby={
                  !canGenerate ? 'ai-treatment-send-blockers' : undefined
                }
                className="focus-ring inline-flex min-h-11 w-full items-center justify-center rounded bg-primary px-4 text-[12px] font-medium text-app hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto"
                disabled={!canGenerate}
                onClick={() => void planWithCompanion()}
                type="button"
              >
                <Sparkles aria-hidden="true" className="mr-2 h-4 w-4" />
                Send to Gemini &amp; Review Plan
              </button>
            </>
          ) : (
            <p className="rounded border border-accent bg-accent-surface p-3 text-[12px] leading-5 text-secondary">
              To create a canary in this static build, import a validated Gemini
              Plan JSON above. Imported plans still run one disposable canary
              before approval.
            </p>
          )}
        </>
      ) : null}
      {stage === 'plan-ready' && artifact ? (
        <>
          <div className="min-w-0 rounded border border-accent bg-accent-surface p-4">
            <p className="text-[12px] font-medium">
              {planSource === 'local-companion'
                ? 'Planned by Local Gemini companion'
                : planSource === 'project-intent-handoff'
                  ? 'Project Intent Handoff'
                  : 'Imported validated recipe'}
            </p>
            {planSource === 'imported' ? (
              <p className="mt-1 text-[12px] text-secondary">
                Imported plans are validated artifacts, not instructions learned
                from any Before &amp; After uploads in this session.
              </p>
            ) : null}
            {planSource === 'project-intent-handoff' ? (
              <>
                <p className="mt-1 text-[12px] text-secondary">
                  Local Only · Unverified Proposal · Fresh Canary Required. This
                  local replayable-batch handoff did not contact Gemini and
                  carries no consent, canary, approval, or Jobs authority.
                </p>
                {projectIntentHandoffMeta ? (
                  <p className="mt-1 text-[11px] text-muted">
                    {projectIntentHandoffMeta.excludedLaneCounts.oneOffActions}{' '}
                    one-time action
                    {projectIntentHandoffMeta.excludedLaneCounts
                      .oneOffActions === 1
                      ? ''
                      : 's'}
                    ,{' '}
                    {
                      projectIntentHandoffMeta.excludedLaneCounts
                        .planningOnlyReads
                    }{' '}
                    planning-only read
                    {projectIntentHandoffMeta.excludedLaneCounts
                      .planningOnlyReads === 1
                      ? ''
                      : 's'}
                    , and{' '}
                    {projectIntentHandoffMeta.excludedLaneCounts.capabilityGaps}{' '}
                    capability gap
                    {projectIntentHandoffMeta.excludedLaneCounts
                      .capabilityGaps === 1
                      ? ''
                      : 's'}{' '}
                    remain in Project Intent review.
                  </p>
                ) : null}
                {projectIntentHandoffMeta ? (
                  <details className="mt-2 text-[10px] text-muted">
                    <summary className="focus-ring min-h-11 cursor-pointer py-2">
                      Correlation Details
                    </summary>
                    <p className="break-all">
                      Correlation only; not approval or authority:{' '}
                      {projectIntentHandoffMeta.handoffFingerprint}
                    </p>
                  </details>
                ) : null}
              </>
            ) : null}
            <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere] text-[12px] text-secondary">
              {artifact.goal || effectiveGoal}
            </p>
            {portableLookDisclosure(aiTreatmentPortableLookDetails(artifact))}
            <ol className="mt-3 list-decimal space-y-1 pl-5 text-[12px]">
              {artifact.toolCallSummaries.map((step, index) => (
                <li key={index}>
                  {step.tool}: {step.stepCount} treatment step
                  {step.stepCount === 1 ? '' : 's'}
                </li>
              ))}
            </ol>
            <details className="mt-3 text-[11px] text-muted">
              <summary className="focus-ring flex min-h-11 cursor-pointer items-center">
                Planner Details
              </summary>
              <p className="mt-1">
                {artifact.providerLabel} · {artifact.modelLabel}
              </p>
            </details>
          </div>
          {error ? (
            <p
              className="rounded border border-danger bg-danger-surface p-3 text-[12px] text-primary"
              role="alert"
            >
              {error}
            </p>
          ) : null}
          {planComparison ? (
            <AiTreatmentPlanChangesCard
              comparison={planComparison}
              ref={planComparisonRef}
              stage="plan-ready"
            />
          ) : null}
          {orderedRecipeSteps(artifact)}
          <section
            aria-labelledby="ai-treatment-review-decision"
            className="space-y-3"
          >
            <h3
              className="text-[12px] font-medium text-primary"
              id="ai-treatment-review-decision"
            >
              Review Decision
            </h3>
            <p className="text-[12px] leading-5 text-secondary">
              {aiTreatmentReviewDecisionQuestion(planSource)}
            </p>
            <p className="rounded border border-border bg-panel-raised p-3 text-[11px] leading-4 text-secondary">
              {aiTreatmentReviewDecisionBoundary(planSource)}
            </p>
            {canaryUnavailableCopy ? (
              <p
                className="rounded border border-warn-border bg-warn-surface p-3 text-[12px] leading-5 text-primary"
                id="ai-treatment-canary-unavailable"
                role="status"
              >
                {canaryUnavailableCopy}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {planSource === 'project-intent-handoff' ? (
                <button
                  className="focus-ring inline-flex min-h-11 items-center justify-center rounded border border-border px-4 text-[12px] hover:bg-hover"
                  disabled={planImportBusy || approving}
                  onClick={() =>
                    onUseFullProjectRequest('review-excluded-items')
                  }
                  type="button"
                >
                  Review Excluded Items in Project Intent
                </button>
              ) : null}
              {aiTreatmentCanReviseRequest(planSource) ? (
                <button
                  className="focus-ring inline-flex min-h-11 items-center justify-center rounded border border-border px-4 text-[12px] hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                  disabled={planImportBusy || approving}
                  onClick={reviseRequest}
                  type="button"
                >
                  Revise Request
                </button>
              ) : null}
              <button
                aria-describedby={
                  canaryUnavailableCopy
                    ? 'ai-treatment-canary-unavailable'
                    : undefined
                }
                className="focus-ring inline-flex min-h-11 items-center justify-center rounded bg-primary px-4 text-[12px] font-medium text-app hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-45"
                disabled={
                  canaryUnavailableCopy !== null || planImportBusy || approving
                }
                onClick={() => void runCanary()}
                type="button"
              >
                Run 1 Disposable Local Canary
              </button>
              <button
                className="focus-ring inline-flex min-h-11 items-center justify-center rounded border border-border px-4 text-[12px] hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                disabled={planImportBusy}
                onClick={() => downloadPlan(artifact, project.name)}
                type="button"
              >
                Download Plan JSON
              </button>
              <label
                className="focus-ring-within relative inline-flex min-h-11 cursor-pointer items-center justify-center overflow-hidden rounded border border-border px-4 text-[12px] hover:bg-hover has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-45"
                ref={reviewedPlanImportControlRef}
              >
                <span>{reviewedPlanImport.label}</span>
                <input
                  accept="application/json,.json"
                  aria-label="Import Another Gemini Plan"
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  disabled={planImportBusy || approving}
                  onChange={(event) => {
                    void importPlan(
                      event.currentTarget.files?.[0] ?? null,
                      event.currentTarget,
                    );
                  }}
                  type="file"
                />
              </label>
            </div>
          </section>
          <p
            aria-live="polite"
            className="min-h-5 text-[11px] text-secondary"
            role="status"
          >
            {reviewedPlanImport.status || planImportStatus}
          </p>
          {reviewedPlanImportError ? (
            <p
              className="focus-ring rounded border border-danger bg-danger-surface p-3 text-[12px] text-primary"
              ref={reviewedPlanImportErrorRef}
              role="alert"
              tabIndex={-1}
            >
              {reviewedPlanImportError}
            </p>
          ) : null}
          {planningReceiptAvailable ? (
            <AiTreatmentPlanningReceiptCard
              busy={planningReceiptCopyBusy}
              feedback={planningReceiptFeedback}
              pendingAction={planningReceiptPendingAction}
              onCopy={() => void copyPlanningReceipt()}
              onDownload={downloadPlanningReceipt}
            />
          ) : null}
        </>
      ) : null}
      {stage === 'planning' ? (
        <p
          aria-live="polite"
          className="rounded border border-accent bg-accent-surface p-3 text-[12px] text-primary"
          role="status"
        >
          {aiTreatmentPlanningActivityInlineCopy(
            modelActivity[modelActivity.length - 1] ?? null,
            planningElapsedSeconds,
          )}
        </p>
      ) : null}
      {stage === 'planning' ||
      modelActivity.length > 0 ||
      planningFailure ||
      previousAttemptActivity ? (
        <details
          className="rounded border border-border bg-input p-3 text-[12px]"
          onToggle={(event) => setModelActivityOpen(event.currentTarget.open)}
          open={modelActivityOpen}
        >
          <summary className="focus-ring block min-h-11 w-full cursor-pointer py-2 font-medium">
            {previousAttemptActivity
              ? 'Previous Attempt Activity'
              : 'Model Activity'}
          </summary>
          {previousAttemptActivity ? (
            <p className="mt-2 text-secondary">
              {AI_TREATMENT_PREVIOUS_ATTEMPT_ACTIVITY_COPY}
            </p>
          ) : null}
          <p className="mt-2 text-secondary">
            Remote Planning only. Hidden reasoning and raw provider output are
            not recorded or shown. Local Canary and Local Batch Execution are
            separate local steps.
          </p>
          <p className="mt-2 text-muted">
            {aiTreatmentModelActivityBudgetCopy(selectedPlanningProfile)}
            {planningStartedAt ? ` · elapsed ${planningElapsedSeconds}s` : ''}
          </p>
          <ol className="mt-2 space-y-1 text-secondary">
            <li>Preparing reviewed previews</li>
            {modelActivity.map((activity, index) => (
              <li key={index}>
                {activity.stage === 'request-sent'
                  ? `Request sent · Provider round ${activity.round}/${activity.maxRounds}`
                  : activity.stage === 'validating'
                    ? 'Validating proposed recipe'
                    : activity.stage === 'correction'
                      ? 'Safe correction requested'
                      : activity.stage === 'plan-validated'
                        ? 'Plan validated'
                        : activity.stage === 'failed'
                          ? 'Planning failed'
                          : activity.stage === 'provider-response'
                            ? `Provider round ${activity.round}/${activity.maxRounds} received`
                            : 'Preparing reviewed previews'}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      {stage === 'planning' ? (
        <p className="rounded border border-border bg-input p-4 text-[12px] text-secondary">
          Planning the treatment with the Local Gemini companion. Cancel
          Planning stops local waiting, cannot retract content already sent to
          Google, and never retries automatically. No project image is being
          edited yet.
        </p>
      ) : null}
      {stage === 'canary-running' ? (
        <p className="rounded border border-border bg-input p-4 text-[12px] text-secondary">
          The disposable canary is finishing and cannot be canceled. The
          remaining {countNoun(Math.max(0, rolloutTargetIds.length - 1), 'target')} {rolloutTargetIds.length === 2 ? 'is' : 'are'} held.
        </p>
      ) : null}
      {stage === 'review' && canary && artifact ? (
        <p className="rounded border border-border bg-input p-3 text-[11px] leading-4 text-secondary">
          {aiTreatmentCanaryScopeCopy()}
        </p>
      ) : null}
      {stage === 'review' && canary && artifact ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <h3 className="sm:col-span-2 text-[12px] font-medium text-primary">
              Canary · Before → Result
            </h3>
            <figure className="rounded border border-border bg-input p-2">
              <img
                alt={'Before canary: ' + canary.document.title}
                className="aspect-video w-full rounded object-contain"
                src={canary.before.dataUrl}
              />
              <figcaption className="mt-2 text-[12px]">
                Canary Before · {canary.document.title}
              </figcaption>
            </figure>
            <figure className="rounded border border-success-border bg-input p-2">
              <img
                alt={'Disposable canary result: ' + canary.document.title}
                className="aspect-video w-full rounded object-contain"
                src={canary.after.dataUrl}
              />
              <figcaption className="mt-2 text-[12px]">
                Canary Result · {canary.document.title}
              </figcaption>
            </figure>
          </div>
          {planComparison ? (
            <AiTreatmentPlanChangesCard
              comparison={planComparison}
              stage="review"
            />
          ) : null}
          {orderedRecipeSteps(artifact)}
          {mode === 'example' &&
          originalTeachingReview &&
          desiredTeachingReview ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <h3 className="sm:col-span-2 text-[12px] font-medium text-primary">
                Teaching Example · Original → Desired
              </h3>
              <figure className="rounded border border-border bg-input p-2">
                <img
                  alt={originalTeachingReview.alt}
                  className="aspect-video w-full rounded object-contain"
                  src={originalTeachingReview.dataUrl}
                />
                <figcaption className="mt-2 text-[12px]">
                  {originalTeachingReview.caption}
                </figcaption>
              </figure>
              <figure className="rounded border border-accent bg-input p-2">
                <img
                  alt={desiredTeachingReview.alt}
                  className="aspect-video w-full rounded object-contain"
                  src={desiredTeachingReview.dataUrl}
                />
                <figcaption className="mt-2 text-[12px]">
                  {desiredTeachingReview.caption}
                </figcaption>
              </figure>
            </div>
          ) : null}
          {mode === 'example' ? (
            <p className="rounded border border-accent bg-accent-surface p-3 text-[11px] leading-4 text-secondary">
              The planner transfers color and tone treatment from the example,
              not the subject or composition.
            </p>
          ) : null}
          <div className="rounded border border-border bg-panel-raised p-3 text-[12px]">
            <p>
              <b>Goal:</b> {artifact.goal}
            </p>
            {portableLookDisclosure(aiTreatmentPortableLookDetails(artifact))}
            <p className="mt-2">
              <b>Mutation steps:</b>{' '}
              {aiTreatmentPortableLookMutationCopy(
                aiTreatmentPortableLookDetails(artifact),
                canary.mutations.map((step) => step.label),
              )}
            </p>
          </div>
          {error ? (
            <p
              className="rounded border border-danger bg-danger-surface p-3 text-[12px] text-primary"
              role="alert"
            >
              {error}
            </p>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              className="focus-ring min-h-11 rounded border border-border px-4 text-[12px] hover:bg-hover disabled:opacity-45"
              disabled={approving || planImportBusy}
              onClick={() => {
                invalidate();
                setStage('compose');
              }}
              type="button"
            >
              Adjust Goal
            </button>
            <button
              className="focus-ring min-h-11 rounded border border-danger bg-danger-surface px-4 text-[12px] text-primary hover:bg-danger-surface-strong disabled:opacity-45"
              disabled={approving || planImportBusy}
              onClick={discardTreatment}
              type="button"
            >
              Discard Treatment
            </button>
            <button
              className="focus-ring min-h-11 flex-1 rounded bg-primary px-4 text-[12px] font-medium text-app hover:bg-secondary disabled:opacity-45"
              disabled={
                approving ||
                planImportBusy ||
                !aiTreatmentCanApprove(
                  canaryPlanFingerprint,
                  artifact,
                  canaryReviewBindingRef.current,
                  activeReviewSessionIdRef.current,
                )
              }
              onClick={() =>
                void (async () => {
                  const issues = validateAiTreatmentPlanForProject(
                    project,
                    artifact,
                  );
                  if (
                    !aiTreatmentCanApprove(
                      canaryPlanFingerprint,
                      artifact,
                      canaryReviewBindingRef.current,
                      activeReviewSessionIdRef.current,
                    ) ||
                    issues.length
                  ) {
                    invalidatePlanningReceiptAction();
                    setArtifact(null);
                    setCanary(null);
                    setCanaryPlanFingerprint(null);
                    setError(
                      issues.length
                        ? issues.join(' ')
                        : 'Run a fresh disposable local canary before approval.',
                    );
                    setStage('compose');
                    return;
                  }
                  setApproving(true);
                  setError(null);
                  try {
                    await onApprove(artifact, canary);
                  } catch (approvalError) {
                    setError(
                      approvalError instanceof Error
                        ? approvalError.message
                        : 'The approved treatment could not be queued.',
                    );
                  } finally {
                    setApproving(false);
                  }
                })()
              }
              type="button"
            >
              {approving
                ? 'Queueing…'
                : `Approve & Queue ${rolloutTargetIds.length} Target${rolloutTargetIds.length === 1 ? '' : 's'}`}
            </button>
            <button
              className="focus-ring min-h-11 rounded border border-border px-4 text-[12px] hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
              disabled={planImportBusy}
              onClick={() => downloadPlan(artifact, project.name)}
              type="button"
            >
              Download Plan JSON
            </button>
            <label
              className="focus-ring-within relative inline-flex min-h-11 cursor-pointer items-center justify-center overflow-hidden rounded border border-border px-4 text-[12px] hover:bg-hover has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-45"
              ref={reviewedPlanImportControlRef}
            >
              <span>{reviewedPlanImport.label}</span>
              <input
                accept="application/json,.json"
                aria-label="Import Another Gemini Plan"
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                disabled={planImportBusy || approving}
                onChange={(event) => {
                  void importPlan(
                    event.currentTarget.files?.[0] ?? null,
                    event.currentTarget,
                  );
                }}
                type="file"
              />
            </label>
          </div>
          <p
            aria-live="polite"
            className="min-h-5 text-[11px] text-secondary"
            role="status"
          >
            {reviewedPlanImport.status || planImportStatus}
          </p>
          {reviewedPlanImportError ? (
            <p
              className="focus-ring rounded border border-danger bg-danger-surface p-3 text-[12px] text-primary"
              ref={reviewedPlanImportErrorRef}
              role="alert"
              tabIndex={-1}
            >
              {reviewedPlanImportError}
            </p>
          ) : null}
          <p className="text-[11px] leading-4 text-muted">
            The canary was discarded, so it is safely rerun with the approved
            target subset. The queued job attempts one flattened PNG copy per
            target; originals remain unchanged.
          </p>
          {planningReceiptAvailable ? (
            <AiTreatmentPlanningReceiptCard
              busy={planningReceiptCopyBusy}
              feedback={planningReceiptFeedback}
              pendingAction={planningReceiptPendingAction}
              onCopy={() => void copyPlanningReceipt()}
              onDownload={downloadPlanningReceipt}
            />
          ) : null}
        </>
      ) : null}
      <ConfirmDialog
        body="This starts a fresh AI Treatment review from the local replayable batch. It clears the current canary, approval, comparison, provider consent, examples, previews, receipt, and activity. Nothing is sent, run, approved, or queued."
        cancelLabel="Keep Current Review"
        confirmLabel="Start Fresh Review"
        onConfirm={() => {
          const handoff = projectIntentHandoffPending;
          if (handoff) applyProjectIntentHandoff(handoff);
        }}
        onOpenChange={(open) => {
          if (!open && projectIntentHandoffPending) {
            settleProjectIntentHandoff(projectIntentHandoffPending.id, 'kept');
            setProjectIntentHandoffPending(null);
          }
        }}
        open={projectIntentHandoffPending !== null}
        title="Start a Fresh AI Treatment Review?"
      />
    </section>
  );
}
