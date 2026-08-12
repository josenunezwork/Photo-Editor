import { getOpDefinition } from "@/engine/ops/registry";
import {
  aiTreatmentPlanLookPresetSnapshots,
  parseAiTreatmentPlanArtifact,
  type AiTreatmentPlanArtifact,
} from "@/lib/automation/project/aiTreatmentPlan";
import type { RunAiTreatmentCanaryRequest } from "@/lib/automation/project/aiTreatmentCanary";
import type { LookPresetSnapshotV1 } from "@/lib/automation/project/lookPresetSnapshots";
import {
  resolveGeminiPlanningProfile,
  type GeminiPlanningProfile,
} from "@/lib/automation/provider/providerDefaults";
import type {
  AiTreatmentCompanionImage,
  AiTreatmentCompanionImageRole,
} from "@/lib/automation/provider/aiTreatmentCompanion";
import type { AiTreatmentPlanningActivity } from "@/lib/automation/provider/aiTreatmentCompanion";
import { AUTOMATION_PHOTO_ACTIONS } from "@/lib/automation/recipe/recipes";
import { isBoundedLocalLibraryThumbnail } from "@/lib/library/thumbnailSizing";
import {
  buildAutomationPlanningReceiptFromLocalPlan,
  serializeAutomationPlanningReceipt,
} from "@/lib/automation/project/jobs/index";
import { type LocalPlanningFailure } from "@/lib/automation/provider/localPlanningFailure";
import { type ProjectMissionScopeV1 } from "@/lib/automation/project/projectMissionScope";
import {
  aiTreatmentApprovalProvenance,
  type AiTreatmentApprovalContext,
} from "./projectAutomationModel";
import {
  aiTreatmentComposeIssues,
  aiTreatmentExampleIssue,
  aiTreatmentGenerationBlockerCopy,
} from "./aiTreatmentComposeIssues";

export type AiTreatmentMode = "example" | "goal";
export type AiTreatmentStage =
  | "choose"
  | "compose"
  | "planning"
  | "plan-ready"
  | "canary-running"
  | "review";
export type AiTreatmentPlanningProfile = GeminiPlanningProfile;

/** This is display-only companion metadata; the companion remains authoritative. */
export interface AiTreatmentPlanningProfileOption {
  description: string;
  id: AiTreatmentPlanningProfile;
  label: string;
  model: string;
}

export const AI_TREATMENT_DEFAULT_PLANNING_PROFILE: AiTreatmentPlanningProfile =
  "fast";
export const AI_TREATMENT_REMOTE_DATA_DISCLOSURE =
  "GIMPshop Web does not persist raw provider material locally. Google project logging, retention, account terms, and abuse monitoring remain outside app control. On unpaid quota, content may be used to improve Google products, so do not send sensitive imagery.";
/** Consent covers one bounded planning attempt, not one transport round. */
export function aiTreatmentConsentLabel(
  profile: AiTreatmentPlanningProfile,
): string {
  const route = aiTreatmentPlanningRouteDetails(profile);
  return `Start one ${route.label} planning attempt with up to ${route.maxRounds} Google provider requests.`;
}

/** This text is visible and is also announced through the consent control. */
export function aiTreatmentConsentPolicyCopy(
  profile: AiTreatmentPlanningProfile,
): string {
  const route = aiTreatmentPlanningRouteDetails(profile);
  return `One ${route.label} planning attempt can make up to ${route.maxRounds} provider requests. The exact displayed preview bytes may be resent in each request or correction, with the displayed goal, bounded planning instructions/tool schema, and selected model route, through your local Gemini API key. Provider corrections stay within this attempt; they are not automatic retries. Provider charges may apply. Original project files and Library history remain on this device; the key is not exposed to browser code.`;
}
/** Provider-visible labels deliberately exclude local filenames and project titles. */
export const AI_TREATMENT_COMPANION_IMAGE_LABELS = {
  desired: "Desired result example",
  original: "Original example",
  target: "Planning target",
} as const;
/** Shared high-contrast focus contract for all selectable treatment cards. */
export const AI_TREATMENT_CHOICE_CARD_CLASS =
  "focus-ring-within forced-colors:focus-within:outline forced-colors:focus-within:outline-2";

/** Keep large local projects responsive while preserving their project order. */
export const AI_TREATMENT_TARGET_LIST_PAGE_SIZE = 50;

export function aiTreatmentTargetListPage<T>(
  items: readonly T[],
  page: number,
  pageSize = AI_TREATMENT_TARGET_LIST_PAGE_SIZE,
): { items: readonly T[]; page: number; pageCount: number } {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const clampedPage = Math.min(Math.max(0, page), pageCount - 1);
  const start = clampedPage * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    page: clampedPage,
    pageCount,
  };
}

export function aiTreatmentTargetListPageStatus(
  itemCount: number,
  page: number,
  pageSize = AI_TREATMENT_TARGET_LIST_PAGE_SIZE,
): string {
  if (itemCount === 0) return "No photos on this list.";
  const pageCount = Math.max(1, Math.ceil(itemCount / pageSize));
  const clampedPage = Math.min(Math.max(0, page), pageCount - 1);
  const first = clampedPage * pageSize + 1;
  const last = Math.min(first + pageSize - 1, itemCount);
  return `Showing photos ${first}–${last} of ${itemCount}. Page ${clampedPage + 1} of ${pageCount}.`;
}

export interface AiTreatmentProjectMissionMatchSet {
  readonly criteriaFingerprint: string;
  readonly locallyModified: boolean;
}

/** The matcher may sort for review; AI Treatment always stores its target set in project order. */
export function aiTreatmentProjectMissionTargetIds(
  selectedTargetIds: readonly string[],
  eligible: readonly string[],
): string[] {
  const selected = new Set(selectedTargetIds);
  return eligible.filter((id) => selected.has(id));
}

/** A manual scope edit must not continue to claim that it is the exact mission match set. */
export function aiTreatmentProjectMissionMatchSetAfterLocalEdit(
  matchSet: AiTreatmentProjectMissionMatchSet | null,
): AiTreatmentProjectMissionMatchSet | null {
  return matchSet ? { ...matchSet, locallyModified: true } : null;
}

/** Fixed UI copy: provider/transport messages are deliberately never rendered. */
export function aiTreatmentPlanningFailureCopy(
  failure: LocalPlanningFailure,
): string {
  const transfer =
    failure.transfer === "provider-not-contacted"
      ? "This attempt did not contact Gemini."
      : "The request was sent or may have been sent and cannot be retracted.";
  return `${failure.reason} ${transfer} No automatic retry will run. The exact preview is unchanged; review it and confirm fresh consent before another provider attempt.`;
}

export function aiTreatmentRecoveryPresentation(
  failure: LocalPlanningFailure | null,
  importError: string | null,
): { className: string; title: string } {
  if (failure?.code === "cancelled")
    return {
      // Semantic warn tokens, not a fixed palette hue: `yellow-400` is tuned for the dark theme and
      // measured ~1.5:1 on the light panel. `--warn` is theme-aware (light 6.17 / dark 7.01 on panel).
      className: "border-warn-border bg-warn-surface",
      title: "Planning Canceled",
    };
  if (importError)
    return {
      className: "border-danger bg-danger-surface",
      title: "Plan Import Needs Your Review",
    };
  return {
    className: "border-danger bg-danger-surface",
    title: "Planning Needs Your Review",
  };
}

export function aiTreatmentCanaryUnavailableCopy(
  executionReady: boolean,
  executionReason: string | undefined,
  hasCanaryRunner: boolean,
): string | null {
  if (executionReady && hasCanaryRunner) return null;
  return (
    executionReason ??
    "Disposable canary execution is unavailable in this workspace. Keep the downloaded plan and reopen it where local execution is available."
  );
}

/** The preview receipt follows the typed proof, never an HTTP status or activity gap. */
export function aiTreatmentPreviewTransferAfterPlanningFailure(
  previous: AiTreatmentPreviewTransferState,
  failure: LocalPlanningFailure,
): AiTreatmentPreviewTransferState {
  return previous === "sent-or-may-have-been-sent" ||
    failure.transfer !== "provider-not-contacted"
    ? "sent-or-may-have-been-sent"
    : "local-only";
}

export function aiTreatmentSendChecklistCopy(
  blockers: readonly string[],
): string {
  if (blockers.length === 0)
    return "Ready for one consented Gemini planning attempt. Review the plan before running a separate local disposable canary.";
  const items = blockers.map((blocker) => blocker.replace(/\.+$/u, ""));
  return `Before sending to Gemini: ${items.join(" · ")}.`;
}

export interface AiTreatmentFirstScreenConnectionInput {
  checking: boolean;
  profiles: readonly Pick<AiTreatmentPlanningProfileOption, "label">[];
  ready: boolean;
}

/** First-screen status deliberately exposes only safe companion capability metadata. */
export function aiTreatmentFirstScreenConnectionCopy(
  input: AiTreatmentFirstScreenConnectionInput,
): {
  action: "Check Connection" | "Recheck Connection";
  detail: string;
  title: string;
} {
  if (input.checking)
    return {
      action: "Check Connection",
      detail: "This local readiness check does not contact Gemini.",
      title: "Checking Local Gemini companion…",
    };
  if (!input.ready)
    return {
      action: "Check Connection",
      detail:
        "Importing a validated plan remains available and does not contact a provider.",
      title: "Setup needed",
    };

  if (input.profiles.length === 0)
    return {
      action: "Recheck Connection",
      detail:
        "The local companion is reachable, but it did not provide a usable Planning Quality. Recheck the connection or import a validated plan; this check does not contact Gemini.",
      title: "Planning Routes Unavailable",
    };

  const availableProfiles = input.profiles.map((profile) =>
    profile.label === "Fast"
      ? "Fast Plan"
      : profile.label === "Stronger Reasoning"
        ? "Detailed Plan"
        : profile.label,
  );
  return {
    action: "Recheck Connection",
    detail: `${availableProfiles.length ? `${availableProfiles.join(" and ")} ${availableProfiles.length === 1 ? "is" : "are"} available. ` : "Safe planning-profile availability is ready. "}Planning still waits for exact preview review and one-attempt consent.`,
    title: "Local Gemini companion ready",
  };
}

const PLANNING_PROFILE_COPY: Record<AiTreatmentPlanningProfile, string> = {
  fast: "Default, Lower Cost. The quickest plan with the lowest provider cost for straightforward visual direction.",
  reasoning:
    "Best for subtle matching or complex goals. Slower and may cost more.",
};

export interface AiTreatmentGenerationRequirements {
  hasExamplePair: boolean;
  hasGoal: boolean;
  hasSelectedTarget: boolean;
  previewsReady: boolean;
  hasConsent: boolean;
  companionReady: boolean;
  mode: AiTreatmentMode;
}

export type AiTreatmentConsentMaterialChange =
  | "example-content"
  | "goal"
  | "mode"
  | "planning-profile"
  | "representative-target";

export interface ProjectAiTreatmentCanaryRequest {
  documentRefId: string;
  /** Frozen reviewed definitions; explicit empty array for v2/standard plans. */
  lookPresetSnapshots: readonly LookPresetSnapshotV1[];
  projectId: string;
  projectUpdatedAt: number;
  recipe: RunAiTreatmentCanaryRequest["recipe"];
  /** Optional unchanged local Mission correlation; never provider input. */
  projectMissionScope?: ProjectMissionScopeV1;
}

export type LocalExample = { file: File; preview: string };
export type AiTreatmentPreviewTransferState =
  "local-only" | "sent-or-may-have-been-sent";
export const MAX_GOAL_CHARS = 12_000;

/** Keeps recovery navigation still when the user has requested reduced motion. */
export function aiTreatmentRecoveryScrollBehavior(
  reducedMotion: boolean,
): "auto" | "smooth" {
  return reducedMotion ? "auto" : "smooth";
}

export const AI_TREATMENT_GOAL_BUILDING_BLOCKS = [
  {
    label: "Add Result",
    fragment:
      "Apply the supported Dehaze and Denoise actions for a cleaner whole-image result.",
  },
  {
    label: "Add Constraints",
    fragment:
      "Use only supported whole-image photo actions; do not add a look, resize, or text layer.",
  },
  {
    label: "Add Order",
    fragment: "First apply Dehaze, then Denoise, then export the PNG copy.",
  },
] as const;

export const AI_TREATMENT_GOAL_STARTER_FEEDBACK = {
  added: "Added a local starting point.",
  alreadyPresent: "That starting point is already in the request.",
  full: "That starting point does not fit within the request limit.",
} as const;

export const AI_TREATMENT_GOAL_BUILDING_BLOCKS_BOUNDARY =
  "Review the exact editable sentence before adding it. Nothing is sent.";

export const AI_TREATMENT_GOAL_BUILDING_BLOCKS_TITLE =
  "Cleanup Request Starters";

export const AI_TREATMENT_GOAL_BUILDING_BLOCKS_PRESENTATION = [
  {
    actionLabel: "Add This Result",
    label: "Result",
    sentenceId: "ai-treatment-goal-starter-result",
  },
  {
    actionLabel: "Add These Constraints",
    label: "Constraints",
    sentenceId: "ai-treatment-goal-starter-constraints",
  },
  {
    actionLabel: "Add This Order",
    label: "Order",
    sentenceId: "ai-treatment-goal-starter-order",
  },
] as const;

export type AiTreatmentGoalBuildingBlockFragment =
  (typeof AI_TREATMENT_GOAL_BUILDING_BLOCKS)[number]["fragment"];

export interface AiTreatmentGoalBuildingBlockResult {
  readonly changed: boolean;
  readonly feedback: (typeof AI_TREATMENT_GOAL_STARTER_FEEDBACK)[keyof typeof AI_TREATMENT_GOAL_STARTER_FEEDBACK];
  readonly goal: string;
}

export interface AiTreatmentGoalStarterFeedbackEvent {
  readonly id: number;
  readonly text: string;
}

export function aiTreatmentNextGoalStarterFeedback(
  current: AiTreatmentGoalStarterFeedbackEvent | null,
  text: string,
): AiTreatmentGoalStarterFeedbackEvent {
  return { id: (current?.id ?? 0) + 1, text };
}

/** Local-only goal starter insertion preserves the complete request or rejects it. */
export function aiTreatmentAppendGoalBuildingBlock(
  goal: string,
  fragment: AiTreatmentGoalBuildingBlockFragment,
): AiTreatmentGoalBuildingBlockResult {
  if (goal.includes(fragment))
    return {
      changed: false,
      feedback: AI_TREATMENT_GOAL_STARTER_FEEDBACK.alreadyPresent,
      goal,
    };
  const nextGoal = goal.trim().length === 0 ? fragment : `${goal}\n${fragment}`;
  if (nextGoal.length > MAX_GOAL_CHARS)
    return {
      changed: false,
      feedback: AI_TREATMENT_GOAL_STARTER_FEEDBACK.full,
      goal,
    };
  return {
    changed: true,
    feedback: AI_TREATMENT_GOAL_STARTER_FEEDBACK.added,
    goal: nextGoal,
  };
}

export function aiTreatmentExampleError(
  original: LocalExample | null,
  desired: LocalExample | null,
): string | null {
  if (!original || !desired)
    return "Choose both an Original and a Desired Result image.";
  if (
    original.file.name === desired.file.name &&
    original.file.size === desired.file.size &&
    original.file.lastModified === desired.file.lastModified
  )
    return "Original and Desired Result must be different images.";
  return null;
}

/** Component-facing example validation keeps local duplicates blocking. */
export function aiTreatmentComposeExampleValidation(
  original: LocalExample | null,
  desired: LocalExample | null,
  hasProjectOriginal: boolean,
  hasProjectDesired: boolean,
): { error: string | null; issue: ReturnType<typeof aiTreatmentExampleIssue> } {
  const localError = aiTreatmentExampleError(original, desired);
  const issue = aiTreatmentExampleIssue({
    hasDesiredSource: Boolean(desired) || hasProjectDesired,
    hasDuplicateLocalUploads:
      Boolean(original && desired) && localError !== null,
    hasOriginalSource: Boolean(original) || hasProjectOriginal,
  });
  return {
    error:
      issue === "duplicate-local"
        ? localError
        : issue === "none"
          ? null
          : aiTreatmentExampleError(original, desired),
    issue,
  };
}

/** File controls must accept a corrected selection with the same filename. */
export function resetAiTreatmentImportInput(input: HTMLInputElement): void {
  input.value = "";
}

export function aiTreatmentCanApprove(
  canaryPlanFingerprint: string | null,
  artifact: AiTreatmentPlanArtifact | null,
  binding: AiTreatmentReviewBinding | null,
  reviewSessionId: number | null,
): boolean {
  return (
    artifact !== null &&
    canaryPlanFingerprint === artifact.planFingerprint &&
    aiTreatmentCanaryReviewBindingMatches(binding, reviewSessionId, artifact)
  );
}

/** Exact local review correlation; neither this nor a comparison grants authority. */
export interface AiTreatmentReviewBinding {
  readonly planFingerprint: string;
  readonly reviewSessionId: number;
}

export function aiTreatmentCanaryReviewBindingMatches(
  binding: AiTreatmentReviewBinding | null | undefined,
  reviewSessionId: number | null,
  artifact: AiTreatmentPlanArtifact | null,
): boolean {
  return Boolean(
    binding &&
    artifact &&
    reviewSessionId !== null &&
    binding.reviewSessionId === reviewSessionId &&
    binding.planFingerprint === artifact.planFingerprint,
  );
}

/** A failed local comparison never strands the planning screen or carries review authority. */
export function aiTreatmentComparisonFailureRecovery(
  source: "imported" | "local-companion",
  hasRestorablePriorPlan: boolean,
): {
  readonly stage: "compose" | "plan-ready";
  readonly usesImportRecovery: boolean;
  readonly restoresPriorReview: boolean;
} {
  return source === "local-companion" && hasRestorablePriorPlan
    ? {
        stage: "plan-ready",
        usesImportRecovery: false,
        restoresPriorReview: true,
      }
    : {
        stage: "compose",
        usesImportRecovery: source === "imported",
        restoresPriorReview: false,
      };
}

export function aiTreatmentReviewedPlanImportPresentation(busy: boolean): {
  readonly label: string;
  readonly status: string;
} {
  return busy
    ? {
        label: "Checking Another Gemini Plan…",
        status: "Checking the imported plan locally…",
      }
    : { label: "Import Another Gemini Plan", status: "" };
}

/** Busy ownership is independent from stale-file fencing: an invalidated import still settles its own spinner. */
export function aiTreatmentPlanImportOwnsBusy(
  operationToken: number,
  busyOwnerToken: number | null,
): boolean {
  return busyOwnerToken === operationToken;
}

export function aiTreatmentReviewedPlanImportFailureCopy(
  stage: "plan-ready" | "review",
): string {
  return stage === "review"
    ? "Couldn’t import that plan. The current plan and reviewed canary were kept. Check the file and try again."
    : "Couldn’t import that plan. The current plan was kept. Check the file and try again.";
}

export function aiTreatmentPlanFilename(projectName: string): string {
  const stem =
    projectName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 72) || "project";
  return stem + "-gemini-treatment-plan.json";
}

export function aiTreatmentGenerationBlockers(
  requirements: AiTreatmentGenerationRequirements,
): string[] {
  return aiTreatmentGenerationBlockerCopy(
    aiTreatmentComposeIssues({
      companionReady: requirements.companionReady,
      connectionChecking: false,
      hasCapabilityGap: false,
      hasComposeError: false,
      hasConsent: requirements.hasConsent,
      exampleIssue: requirements.hasExamplePair ? "none" : "missing-original",
      hasGoal: requirements.hasGoal,
      hasPlanningRecovery: false,
      hasPreviewableSelectedPhoto: requirements.hasSelectedTarget,
      hasAdvertisedPlanningRoute: requirements.companionReady,
      hasSelectedPhoto: requirements.hasSelectedTarget,
      isExampleMode: requirements.mode === "example",
      planningRouteAvailable: requirements.companionReady,
      previewsReady: requirements.previewsReady,
      representativePreviewAvailable: requirements.hasSelectedTarget,
      unsafeGoalMessage: null,
    }),
  );
}

/** Static builds intentionally offer plan import, never a disabled companion request. */
export function aiTreatmentUsesLocalCompanion(isDevelopment: boolean): boolean {
  return isDevelopment;
}

/** Static builds never strand a user on the development-only composer. */
export function aiTreatmentStageForBuild(
  stage: AiTreatmentStage,
  isDevelopment: boolean,
): AiTreatmentStage {
  return !isDevelopment && stage === "compose" ? "choose" : stage;
}

export function aiTreatmentRepresentativeTargetName(
  title: string | undefined,
): string {
  return title ? `“${title}”` : "the first selected target";
}

/** Keep the Planning Preview attached to a selected, runnable project target. */
export function aiTreatmentRepresentativeTargetSelection(
  selected: readonly string[],
  eligible: readonly string[],
  current: string | null,
): string | null {
  return current !== null &&
    selected.includes(current) &&
    eligible.includes(current)
    ? current
    : (eligible.find((id) => selected.includes(id)) ?? null);
}

/** A legacy ref may be runnable without carrying local bytes for provider planning. */
export function aiTreatmentPlanningPreviewIsAvailable(
  thumbnail: string | null | undefined,
): boolean {
  return isBoundedLocalLibraryThumbnail(thumbnail);
}

/** Toggle membership once, then return the project’s stable eligible order. */
export function aiTreatmentToggledSelectedTargets(
  current: readonly string[],
  id: string,
  eligible: readonly string[],
): string[] {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return eligible.filter((eligibleId) => next.has(eligibleId));
}

export interface AiTreatmentTeachingProjectRefs {
  desiredRefId: string | null;
  originalRefId: string | null;
}

/** Teaching sources must be previewable project documents and never overlap. */
export function aiTreatmentNormalizedTeachingProjectRefs(
  refs: AiTreatmentTeachingProjectRefs,
  previewableProjectRefIds: readonly string[],
): AiTreatmentTeachingProjectRefs {
  const available = new Set(previewableProjectRefIds);
  const originalRefId =
    refs.originalRefId !== null && available.has(refs.originalRefId)
      ? refs.originalRefId
      : null;
  const desiredRefId =
    refs.desiredRefId !== null &&
    refs.desiredRefId !== originalRefId &&
    available.has(refs.desiredRefId)
      ? refs.desiredRefId
      : null;
  return { originalRefId, desiredRefId };
}

/** Return teaching references in project order, rather than control-change order. */
export function aiTreatmentProjectTeachingRefIds(
  refs: AiTreatmentTeachingProjectRefs,
  projectRefIds: readonly string[],
): string[] {
  const teaching = new Set(
    [refs.originalRefId, refs.desiredRefId].filter(
      (id): id is string => id !== null,
    ),
  );
  return projectRefIds.filter((id) => teaching.has(id));
}

/** Project teaching images are examples, never rollout or canary candidates. */
export function aiTreatmentRolloutTargetIds(
  selected: readonly string[],
  eligible: readonly string[],
  teachingProjectRefIds: readonly string[],
): string[] {
  const selectedIds = new Set(selected);
  const teachingIds = new Set(teachingProjectRefIds);
  return eligible.filter((id) => selectedIds.has(id) && !teachingIds.has(id));
}

/** Local canary review identifies the document without widening provider metadata. */
export function aiTreatmentProjectTeachingReviewCopy(
  role: "original" | "desired",
  documentTitle: string,
): { alt: string; caption: string } {
  const roleLabel = role === "original" ? "Original" : "Desired Result";
  const altRole = role === "original" ? "original" : "desired result";
  return {
    alt: `Teaching example ${altRole}: ${documentTitle}`,
    caption: `${roleLabel} · ${documentTitle}`,
  };
}

/** Never surface an invented quality option: the local companion advertises its safe choices. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function safePlanningModel(value: unknown): string | null {
  return isRecord(value) &&
    typeof value.model === "string" &&
    value.model.trim().length > 0
    ? value.model.trim()
    : null;
}

/**
 * The companion's structured route status is narrowed before it can make a
 * control visible. The browser never invents a selectable planning role.
 */
export function aiTreatmentAdvertisedPlanningProfiles(
  value: unknown,
): AiTreatmentPlanningProfileOption[] {
  if (!isRecord(value)) return [];
  const fastModel = safePlanningModel(value.fast);
  const reasoningModel = safePlanningModel(value.reasoning);
  return [
    ...(fastModel
      ? [
          {
            description: "A faster planning route.",
            id: "fast" as const,
            label: "Fast",
            model: fastModel,
          },
        ]
      : []),
    ...(reasoningModel
      ? [
          {
            description: "A more deliberate planning route.",
            id: "reasoning" as const,
            label: "Stronger Reasoning",
            model: reasoningModel,
          },
        ]
      : []),
  ];
}

/** Status may never silently rewrite an explicit user route selection. */
export function aiTreatmentPlanningProfileSelection(
  requested: AiTreatmentPlanningProfile,
  _advertised: readonly AiTreatmentPlanningProfileOption[],
): AiTreatmentPlanningProfile {
  return requested;
}

export function aiTreatmentPlanningProfileCopy(
  profile: AiTreatmentPlanningProfile,
): string {
  return PLANNING_PROFILE_COPY[profile];
}

/** Keep the primary composer summary human-sized; route details live on demand. */
export function aiTreatmentPlanningQualitySummary(
  profile: AiTreatmentPlanningProfile,
): string {
  return profile === "reasoning"
    ? "Planning Quality · Detailed · Better for Subtle Matching"
    : "Planning Quality · Fast · Lower Cost";
}

/** A capability gap may suggest Detailed Plan, but never run it automatically. */
export function aiTreatmentCanTryDetailedPlan(
  capabilityGapProfile: AiTreatmentPlanningProfile | null,
  advertised: readonly AiTreatmentPlanningProfileOption[],
): boolean {
  return (
    capabilityGapProfile === "fast" &&
    advertised.some((profile) => profile.id === "reasoning")
  );
}

/**
 * A recognized regional request has a complete local route. More provider
 * planning cannot make planning-grid coordinates safe to execute, so do not
 * offer it as an escape hatch from the local review lane.
 */
export function aiTreatmentCapabilityGapCanTryDetailedPlan(
  capabilityGapProfile: AiTreatmentPlanningProfile | null,
  advertised: readonly AiTreatmentPlanningProfileOption[],
  hasRecognizedRegionalTreatment: boolean,
): boolean {
  return (
    !hasRecognizedRegionalTreatment &&
    aiTreatmentCanTryDetailedPlan(capabilityGapProfile, advertised)
  );
}

/** A generic provider gap must not be recast as a coordinate request. */
export function aiTreatmentCapabilityGapPresentation(
  hasRecognizedRegionalTreatment: boolean,
): {
  isRegional: boolean;
  title: "Choose a Regional Treatment" | "Use a Compatible Treatment";
} {
  return hasRecognizedRegionalTreatment
    ? { isRegional: true, title: "Choose a Regional Treatment" }
    : { isRegional: false, title: "Use a Compatible Treatment" };
}

/** First-screen batch status must describe local access without implying upload. */
export function aiTreatmentSelectedPhotosCopy(
  selectedCount: number,
  localReadAccessCount: number,
  hasSavedPlanningPreview: boolean,
): string {
  const photoLabel = selectedCount === 1 ? "photo" : "photos";
  const selected = `${selectedCount} ${photoLabel} selected.`;
  const planning = hasSavedPlanningPreview
    ? "You can prepare planning from a selected saved low-resolution preview first."
    : "Choose a selected photo with a saved local preview before planning.";
  if (localReadAccessCount === 0) return `${selected} ${planning}`;

  const originalLabel = localReadAccessCount === 1 ? "original" : "originals";
  const fullOriginalBoundary =
    localReadAccessCount === 1
      ? "This full original is never sent."
      : "These full originals are never sent.";
  return `${selected} ${planning} ${localReadAccessCount} local ${originalLabel} may ask for read access when you run the local test or approved batch. The browser may not prompt again if access is already granted. That read permission stays local. Of your image data, Google receives only the exact low-resolution previews you separately display, review, and consent to; the displayed goal, bounded planning instructions/tool schema, and selected model route are also sent. ${fullOriginalBoundary}`;
}

/** A canceled or superseded planner result must never update the workspace. */
export function aiTreatmentPlanningOperationIsCurrent(
  operationToken: number,
  activeToken: number,
  signal: AbortSignal,
): boolean {
  return operationToken === activeToken && !signal.aborted;
}

/** A canary activation owns the local runner until its own promise settles. */
export function aiTreatmentCanaryOperationIsCurrent(
  operationToken: number,
  activeToken: number | null,
): boolean {
  return operationToken === activeToken;
}

export function aiTreatmentPlanReadyLead(
  source: "imported" | "local-companion" | "project-intent-handoff" | null,
  hasPlanChanges: boolean,
): string {
  if (hasPlanChanges)
    return source === "imported" || source === "project-intent-handoff"
      ? "The imported plan changed after local comparison. Nothing has run locally; any earlier canary no longer applies. Running one disposable canary is a separate local action."
      : "Gemini returned an updated plan that passed local validation. Nothing has run locally; any earlier canary no longer applies. Running one disposable canary is a separate local action.";
  return source === "imported" || source === "project-intent-handoff"
    ? "This plan passed local validation for this project. Importing did not contact Gemini, and nothing has run locally. Running one disposable canary is a separate local action."
    : "Gemini returned a plan that passed local validation. Nothing has run locally. Running one disposable canary is a separate local action.";
}

export const AI_TREATMENT_REVISE_REQUEST_FEEDBACK =
  "Draft restored. Update the request, then review the exact previews and confirm fresh consent before sending again.";

export const AI_TREATMENT_REVISE_REQUEST_BOUNDARY =
  "Revise Request stayed local. It sent nothing, ran no canary, and changed neither the editor, Library, nor Jobs.";

export const AI_TREATMENT_PREVIOUS_ATTEMPT_ACTIVITY_COPY =
  "This plan was discarded. Nothing ran locally.";

export function aiTreatmentIsReviseRequestNotice(
  notice: string | null,
): boolean {
  return notice === AI_TREATMENT_REVISE_REQUEST_FEEDBACK;
}

export function aiTreatmentGoalDescribedBy(
  hasGoalSafetyIssue: boolean,
  isReviseRequestNotice: boolean,
): string | undefined {
  const ids = [
    hasGoalSafetyIssue ? "ai-treatment-goal-safety" : null,
    isReviseRequestNotice ? "ai-treatment-revise-request-status" : null,
  ].filter((id): id is string => id !== null);
  return ids.length ? ids.join(" ") : undefined;
}

export function aiTreatmentConsentDescribedBy(
  hasGoalSafetyIssue: boolean,
): string {
  return hasGoalSafetyIssue
    ? "ai-treatment-goal-safety ai-treatment-remote-data-disclosure ai-treatment-consent-policy"
    : "ai-treatment-remote-data-disclosure ai-treatment-consent-policy";
}

export function aiTreatmentShouldFocusStageHeading(
  skipForGoalRevision: boolean,
): boolean {
  return !skipForGoalRevision;
}

export const AI_TREATMENT_REVIEW_DECISION_QUESTION =
  "Does this plan match the requested result, constraints, and step order?";

export const AI_TREATMENT_REVIEW_DECISION_BOUNDARY =
  "Review the complete treatment steps above. Running one disposable canary is a separate local action; it does not contact Gemini, approve the plan, or queue the rollout.";

export function aiTreatmentReviewDecisionQuestion(
  source: "imported" | "local-companion" | "project-intent-handoff" | null,
): string {
  return source === "project-intent-handoff"
    ? "Does this replayable-batch boundary match the treatment steps shown here?"
    : AI_TREATMENT_REVIEW_DECISION_QUESTION;
}

export function aiTreatmentReviewDecisionBoundary(
  source: "imported" | "local-companion" | "project-intent-handoff" | null,
): string {
  return source === "project-intent-handoff"
    ? "This fresh local review contains only the replayable batch. Review excluded one-time actions, planning-only reads, and capability gaps in Project Intent. Running one disposable canary is separate; it does not contact Gemini, approve the plan, or queue the rollout."
    : AI_TREATMENT_REVIEW_DECISION_BOUNDARY;
}

/** A local handoff never inherits prior provider-attempt provenance. */
export function aiTreatmentProjectIntentHandoffReset(): {
  readonly previousAttemptActivity: false;
} {
  return Object.freeze({ previousAttemptActivity: false });
}

export function aiTreatmentProjectIntentHandoffHasDirtyCompose(value: {
  consent: boolean;
  consentNotice: string | null;
  desired: unknown;
  initialRepresentativeTargetId: string | null;
  initialSelectedTargetIds: readonly string[];
  mode: AiTreatmentMode;
  original: unknown;
  planningProfile: AiTreatmentPlanningProfile;
  preparedPreview: unknown;
  previousAttemptActivity: boolean;
  representativeTargetId: string | null;
  selectedTargetIds: readonly string[];
  teachingProjectRefs: AiTreatmentTeachingProjectRefs;
  goal: string;
}): boolean {
  return Boolean(
    value.goal.trim() ||
    value.original ||
    value.desired ||
    value.teachingProjectRefs.originalRefId ||
    value.teachingProjectRefs.desiredRefId ||
    value.preparedPreview ||
    value.consent ||
    value.consentNotice ||
    value.previousAttemptActivity ||
    value.mode !== "goal" ||
    value.planningProfile !== AI_TREATMENT_DEFAULT_PLANNING_PROFILE ||
    value.representativeTargetId !== value.initialRepresentativeTargetId ||
    value.selectedTargetIds.length !== value.initialSelectedTargetIds.length ||
    value.selectedTargetIds.some(
      (id, index) => id !== value.initialSelectedTargetIds[index],
    ),
  );
}

/** Only a companion-created plan can return to its retained local draft. */
export function aiTreatmentCanReviseRequest(
  source: "imported" | "local-companion" | "project-intent-handoff" | null,
): boolean {
  return source === "local-companion";
}

/** A stale companion-status response must never overwrite a newer readiness check. */
export function aiTreatmentCompanionStatusOperationIsCurrent(
  operationToken: number,
  activeToken: number,
): boolean {
  return operationToken === activeToken;
}

/** A slower file read must never replace a newer example or plan selection. */
export function aiTreatmentFileReadOperationIsCurrent(
  operationToken: number,
  activeToken: number,
): boolean {
  return operationToken === activeToken;
}

/** Each listed value changes content or a provider role covered by consent. */
export function aiTreatmentConsentRequiresReconfirmation(
  change: AiTreatmentConsentMaterialChange,
): boolean {
  return (
    change === "example-content" ||
    change === "goal" ||
    change === "mode" ||
    change === "planning-profile" ||
    change === "representative-target"
  );
}

/** Describe configured ceilings as ceilings, never as observed provider usage. */
export function aiTreatmentModelActivityBudgetCopy(
  profile: AiTreatmentPlanningProfile,
): string {
  const route = aiTreatmentPlanningRouteDetails(profile);
  return `${route.label} · ${route.model} · ${route.thinkingLevel} · up to ${route.maxRounds} provider rounds · ${route.maxOutputTokens.toLocaleString()} output-token cap per round`;
}

/** Browser-safe route ceilings: configured limits, not observed provider use. */
export function aiTreatmentPlanningRouteDetails(
  profile: AiTreatmentPlanningProfile,
): {
  label: "Fast" | "Detailed";
  maxOutputTokens: number;
  maxRounds: number;
  model: string;
  thinkingLevel: string;
} {
  const route = resolveGeminiPlanningProfile(profile);
  return {
    label: profile === "fast" ? "Fast" : "Detailed",
    maxOutputTokens: route.maxOutputTokens,
    maxRounds: route.maxRounds,
    model: route.model,
    thinkingLevel: route.thinkingLevel,
  };
}

export interface AiTreatmentGeminiRequestPreflight {
  canaryAndExports: string;
  consentAndTransfer: string;
  exactPreviews: string;
  planningPreview: string;
  providerBoundary: string;
  routeBudget: string;
}

/** Provider roles use generic labels plus their exact provider role IDs. */
export function aiTreatmentCompanionPreviewRoleLabel(
  role: AiTreatmentCompanionImageRole,
): string {
  return role === "before"
    ? `${AI_TREATMENT_COMPANION_IMAGE_LABELS.original} (before)`
    : role === "desired-after"
      ? `${AI_TREATMENT_COMPANION_IMAGE_LABELS.desired} (desired-after)`
      : role === "reference"
        ? "Reference example (reference)"
        : `${AI_TREATMENT_COMPANION_IMAGE_LABELS.target} (target)`;
}

/** Compact, factual handoff immediately before the provider send control. */
export function aiTreatmentGeminiRequestPreflight(input: {
  companionReady: boolean;
  consent: boolean;
  expectedPreviewCount: number;
  hasLocalCanaryRunner: boolean;
  preparedPreviewRoles: readonly AiTreatmentCompanionImageRole[];
  previewsReady: boolean;
  profile: AiTreatmentPlanningProfile;
  representativeTargetName: string;
  rolloutTargetCount: number;
  transferState: AiTreatmentPreviewTransferState;
  usesLocalCompanion: boolean;
}): AiTreatmentGeminiRequestPreflight {
  const route = aiTreatmentPlanningRouteDetails(input.profile);
  const preparedRoles = input.preparedPreviewRoles
    .map(aiTreatmentCompanionPreviewRoleLabel)
    .join(", ");
  const exactPreviews = input.previewsReady
    ? `${input.preparedPreviewRoles.length} of ${input.expectedPreviewCount} exact preview role${input.expectedPreviewCount === 1 ? "" : "s"} ready: ${preparedRoles}.`
    : `Review needed: ${input.preparedPreviewRoles.length} of ${input.expectedPreviewCount} exact preview role${input.expectedPreviewCount === 1 ? "" : "s"} ready.`;
  const rolloutAttempts = `${input.rolloutTargetCount.toLocaleString()} local render/export attempt${input.rolloutTargetCount === 1 ? "" : "s"} after approval`;
  const companion = input.usesLocalCompanion
    ? input.companionReady
      ? "Local Gemini companion ready."
      : "Local Gemini companion is not ready."
    : "This static build has no companion endpoint.";
  const transfer =
    input.transferState === "local-only"
      ? "Exact previews remain local until a consented provider request starts."
      : "Exact previews were sent or may have been sent during a prior attempt; confirm again before another request.";
  return {
    routeBudget: `${route.label} route · ${route.model} · ${route.thinkingLevel} thinking · up to ${route.maxRounds} provider rounds · ${route.maxOutputTokens.toLocaleString()} output-token cap per round.`,
    exactPreviews,
    planningPreview: `Planning Preview: ${input.representativeTargetName} (local title not sent). Google receives its reviewed gridded preview only as target. ${rolloutAttempts}.`,
    canaryAndExports: input.hasLocalCanaryRunner
      ? "A disposable local canary is available only after plan review and an explicit local action; it makes no provider request. Post-approval rollout attempts one new flattened PNG per target; originals remain unchanged."
      : "No local canary runner is available. Plan review and download remain available; a canary can run only after plan review and an explicit local action in a workspace with local execution. It makes no provider request.",
    consentAndTransfer: `${input.consent ? "Preview consent confirmed." : "Preview consent required."} ${transfer} ${companion}`,
    providerBoundary:
      "After consent, Google receives the displayed goal, reviewed gridded previews, and bounded planning instructions/tool schema only—never other rollout images or per-target Gemini calls.",
  };
}

/** Closed companion activity is intentionally summarized without provider prose. */
export function aiTreatmentPlanningActivityInlineCopy(
  activity: AiTreatmentPlanningActivity | null,
  elapsedSeconds: number,
): string {
  const stage =
    activity?.stage === "request-sent"
      ? "Sending reviewed previews"
      : activity?.stage === "provider-response"
        ? "Checking response"
        : activity?.stage === "correction"
          ? "Requesting a safe correction"
          : activity?.stage === "validating"
            ? "Validating proposed recipe"
            : activity?.stage === "plan-validated"
              ? "Plan validated"
              : activity?.stage === "failed"
                ? "Planning stopped"
                : "Preparing reviewed previews";
  const round =
    activity && activity.round > 0
      ? `Round ${activity.round} of ${activity.maxRounds}`
      : "Starting";
  return `Gemini planning · ${round} · ${stage} · ${Math.max(0, elapsedSeconds)}s elapsed`;
}

/** The preview is the exact encoded image passed to the companion, never a CSS reconstruction. */
export function aiTreatmentCompanionPreviewMimeType(dataUrl: string): string {
  return (
    /^data:([^;,]+)[;,]/i.exec(dataUrl)?.[1]?.toLowerCase() ??
    "unknown image format"
  );
}

export function aiTreatmentCompanionPreviewDetails(
  image: Pick<AiTreatmentCompanionImage, "dataUrl" | "height" | "width">,
): string {
  return `${image.width} × ${image.height} px · ${aiTreatmentCompanionPreviewMimeType(image.dataUrl)}`;
}

export function aiTreatmentCanaryScopeCopy(): string {
  return "This canary proves the exact recipe on one representative target, not identical appearance across heterogeneous targets. Remaining targets reuse the same reviewed steps; review the reports after rollout.";
}

export interface AiTreatmentPortableLookDetails {
  label: string;
  operationLabels: readonly string[];
}

/**
 * Presentation only. This reads the immutable artifact snapshot rather than
 * the mutable editor preset registry, so review text stays tied to the plan
 * that the user imported or approved.
 */
export function aiTreatmentPortableLookDetails(
  artifact: AiTreatmentPlanArtifact,
): AiTreatmentPortableLookDetails | null {
  const snapshots = aiTreatmentPlanLookPresetSnapshots(artifact);
  const step = artifact.recipeSnapshot.steps.find(
    (item) => item.type === "apply-look-preset",
  );
  if (artifact.version !== 3 || snapshots.length !== 1) return null;
  if (step?.type !== "apply-look-preset" || snapshots[0]?.id !== step.presetId)
    return null;
  return {
    label: snapshots[0].label,
    operationLabels: snapshots[0].nodes.map(
      (node) => getOpDefinition(node.type).label,
    ),
  };
}

export interface AiTreatmentRecipeStepReview {
  details: readonly string[];
  kind: "export" | "mutation";
  label: string;
  textContent?: string;
}

/** Structured, ordered evidence of the exact immutable recipe under review. */
export function aiTreatmentRecipeStepReview(
  artifact: AiTreatmentPlanArtifact,
): AiTreatmentRecipeStepReview[] {
  const lookSnapshots = new Map(
    aiTreatmentPlanLookPresetSnapshots(artifact).map((snapshot) => [
      snapshot.id,
      snapshot,
    ]),
  );
  return artifact.recipeSnapshot.steps.map((step) => {
    if (step.type === "resize-canvas")
      return {
        kind: "mutation",
        label: `Resize to ${step.width} × ${step.height}`,
        details: [
          `Dimensions: ${step.width} × ${step.height}`,
          `Anchor: ${step.anchor ?? "Unspecified (editor default)"}`,
        ],
      };
    if (step.type === "apply-look-preset") {
      const snapshot = lookSnapshots.get(step.presetId);
      return {
        kind: "mutation",
        label: `Apply Frozen ${snapshot?.label ?? "Look"}`,
        details: [
          `Operations: ${snapshot?.nodes.map((node) => getOpDefinition(node.type).label).join(", ") ?? "Captured adjustment stack"}`,
        ],
      };
    }
    if (step.type === "apply-photo-action")
      return {
        kind: "mutation",
        label: `Apply ${AUTOMATION_PHOTO_ACTIONS.find((action) => action.id === step.action)?.label ?? "Photo Adjustment"}`,
        details: ["Whole-image photo adjustment"],
      };
    if (step.type === "add-text-layer") {
      const style =
        [step.text.bold ? "bold" : null, step.text.italic ? "italic" : null]
          .filter((value): value is string => value !== null)
          .join(", ") || "regular";
      return {
        kind: "mutation",
        label: "Add Fixed Text",
        textContent: step.text.content,
        details: [
          `Position: ${step.text.position ? `${step.text.position.x}, ${step.text.position.y}` : "Unspecified (editor default)"}`,
          `Font size: ${step.text.fontSize ?? "Unspecified (editor default)"}`,
          `Alignment: ${step.text.align ?? "Unspecified (editor default)"}`,
          `Style: ${style}`,
          `Color: ${step.text.color ?? "Unspecified (editor default)"}`,
        ],
      };
    }
    if (step.type === "export")
      return {
        kind: "export",
        label: "Export Fixed Flattened PNG",
        details: [
          "Creates one new flattened PNG copy. Originals remain unchanged.",
        ],
      };
    return {
      kind: "mutation",
      label: "Apply Reviewed Treatment Step",
      details: [],
    };
  });
}

/** Human-readable label projection for compact callers and tests. */
export function aiTreatmentRecipeStepLabels(
  artifact: AiTreatmentPlanArtifact,
): string[] {
  return aiTreatmentRecipeStepReview(artifact).map((step) => step.label);
}

export function aiTreatmentPortableLookMutationCopy(
  details: AiTreatmentPortableLookDetails | null,
  fallback: readonly string[],
): string {
  return details
    ? "See the complete ordered recipe above"
    : fallback.join(", ");
}

/** The only UI-to-canary snapshot bridge; v2 and ordinary v3 plans carry []. */
export function aiTreatmentCanaryLookPresetSnapshots(
  artifact: AiTreatmentPlanArtifact,
): readonly LookPresetSnapshotV1[] {
  return aiTreatmentPlanLookPresetSnapshots(artifact);
}

/**
 * Every execution boundary reparses a detached plan. This prevents a caller
 * holding a mutable in-memory object from changing recipe, snapshots, or the
 * fingerprint after the import/planning validation completed.
 */
export function aiTreatmentReparseArtifactForAction(
  artifact: AiTreatmentPlanArtifact,
): ReturnType<typeof parseAiTreatmentPlanArtifact> {
  try {
    return parseAiTreatmentPlanArtifact(JSON.stringify(artifact));
  } catch {
    return {
      artifact: null,
      errors: [
        "AI treatment plan could not be safely detached for this action.",
      ],
    };
  }
}

/**
 * Builds a deliberately context-free planning receipt from the exact artifact
 * and final local activity currently under review. This is also repeated at
 * each export action, so a stale or mutable in-memory plan cannot be copied.
 */
export function aiTreatmentPlanningReceiptForAction(
  artifact: AiTreatmentPlanArtifact,
  approvalContext: AiTreatmentApprovalContext,
): string | null {
  const reparsed = aiTreatmentReparseArtifactForAction(artifact);
  if (!reparsed.artifact) return null;
  const receipt = buildAutomationPlanningReceiptFromLocalPlan(
    aiTreatmentApprovalProvenance(reparsed.artifact, approvalContext),
  );
  return receipt ? serializeAutomationPlanningReceipt(receipt) : null;
}

export function aiTreatmentPlanningReceiptFailureCopy(): string {
  return "This planning receipt is no longer available. Review or generate a fresh local plan before exporting it.";
}

export function aiTreatmentPlanningReceiptPendingCopy(
  action: "copy" | "download",
): string {
  return action === "copy"
    ? "Copying the planning receipt locally…"
    : "Preparing the planning receipt download locally…";
}

/** Later stream lifecycle events revoke any earlier validation receipt. */
export function aiTreatmentTerminalPlanningActivity(
  activity: AiTreatmentPlanningActivity,
): AiTreatmentPlanningActivity | null {
  return activity.stage === "plan-validated" ? activity : null;
}

export function aiTreatmentIsCapabilityGap(
  value: unknown,
): value is { code: "capability-gap" } {
  return isRecord(value) && value.code === "capability-gap";
}

export function aiTreatmentCapabilityGapGuidance(): string {
  return "This request needs target, selection, or UI-sensitive tools outside safe project replay. Narrow it to a safe whole-image treatment that may combine one audited Vivid, Matte Fade, or Sepia look, optional resize, and fixed text on compatible canvases.";
}
