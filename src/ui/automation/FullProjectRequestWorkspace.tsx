import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Download, Upload } from "lucide-react";
import { ConfirmDialog } from "@/ui/primitives/ConfirmDialog";
import { AI_TREATMENT_REMOTE_DATA_DISCLOSURE } from "./AiTreatmentWorkspace";

import {
  resolveGeminiPlanningProfile,
  type GeminiPlanningProfile,
} from "@/lib/automation/provider/providerDefaults";

import {
  PROJECT_INTENT_PLAN_V1_MAX_BYTES,
  parseProjectIntentPlanV1Json,
  serializeProjectIntentPlanV1,
  type ProjectIntentCapabilityClassification,
  type ProjectIntentPlanV1,
} from "@/lib/automation/project/projectIntentPlan";
import type { ProjectIntentCapabilityIndexEntry } from "@/lib/automation/project/projectIntentPlanningContract";
import { saveTextFile } from "@/lib/export/encode";
import { isBoundedLocalLibraryThumbnail } from "@/lib/library/thumbnailSizing";
import type { LibraryProject } from "@/lib/library/types";
import {
  LocalPlanningFailureError,
  localPlanningFailure,
  type LocalPlanningFailure,
} from "@/lib/automation/provider/localPlanningFailure";
import { inspectPlanningGoalSafety } from "@/lib/automation/core/planningGoalSafety";
import type { ProjectIntentCompanionPlanRequest } from "@/lib/automation/provider/projectIntentCompanion";
import {
  AutomationMemoryDatabase,
  providerOutcomeExemplarProjectionV1,
  type OutcomeTaskProfileV1,
  type ProviderOutcomeExemplarV1,
} from "@/lib/automation/project/memory";
import {
  rankProcedureSkillsForGoalV1,
  type RankedProcedureSkillV1,
  type ProcedureSkillProviderSummaryV1,
} from "@/lib/automation/project/memory/procedureSkillRetrieval";
import { AGENT_LAYER_BLEND_MODE_IDS } from "@/lib/automation/agent/agentDocumentGraph";
import {
  createProcedureSkillHandoffV1,
  dispatchProcedureSkillHandoffV1,
  PROCEDURE_SKILL_HANDOFF_ACK_EVENT,
} from "@/app/procedureSkillHandoff";
import {
  PROJECT_VISUAL_ANALYSIS_MAX_CANDIDATES,
  PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_REVEALS,
  createProjectVisualAnalysisSelection,
  renderProjectVisualAnalysisBundle,
  type ProjectVisualAnalysisBundle,
  type ProjectVisualAnalysisSelection,
} from "@/lib/automation/project/projectVisualAnalysis";

import {
  projectIntentPlanFilename,
  projectIntentPlanningContextForProject,
  projectIntentReviewLanes,
  validateProjectIntentPlanForProject,
  type ProjectIntentReviewAction,
} from "./projectIntentPlanningModel";
import {
  PROJECT_INTENT_REVIEW_SUMMARY_FILENAME,
  projectIntentReviewSummary,
  projectIntentSafeStepLabel,
  serializeProjectIntentReviewSummary,
  type ProjectIntentReviewOrigin,
} from "./projectIntentReviewSummary";
import {
  createProjectIntentReviewerSession,
  projectIntentReviewerDecisionSummary,
  projectIntentNextUnreviewedSubjectKey,
  updateProjectIntentReviewerDisposition,
  updateProjectIntentReviewerNote,
  type ProjectIntentReviewerDecisionSession,
  type ProjectIntentReviewerDisposition,
  type ProjectIntentReviewerSubject,
} from "./projectIntentReviewerDecisions";
import {
  prepareProjectIntentTreatmentHandoffReviewDraft,
  validateProjectIntentTreatmentHandoffReviewDraft,
  type ProjectIntentTreatmentHandoffReviewDraft,
} from "./projectIntentTreatmentHandoffReviewModel";
import {
  prepareProjectIntentPlanComparisonDraft,
  serializeProjectIntentPlanComparisonSummary,
  validateProjectIntentPlanReplacementDraft,
  type ProjectIntentPlanComparisonDraft,
} from "./projectIntentPlanComparisonModel";
import {
  ProjectIntentCandidateReviewDialog,
  type ProjectIntentCandidateReviewSource,
} from "./ProjectIntentCandidateReviewDialog";
import {
  DEFAULT_OUTCOME_MEMORY_PROFILE,
  OutcomeMemoryDisclosure,
} from "./OutcomeMemoryDisclosure";

export const PROJECT_INTENT_TREATMENT_HANDOFF_FILENAME =
  "gimpshop-project-intent-treatment-handoff.json";
export const PROJECT_INTENT_CANDIDATE_REVIEW_FILENAME =
  "gimpshop-project-intent-candidate.json";
export const PROJECT_INTENT_PLAN_COMPARISON_SUMMARY_FILENAME =
  "gimpshop-project-plan-comparison.md";

/** Kept structural here so static source maps never name the dev-only module. */
type ProcedureSkillCompanionResponseV1 = Readonly<{
  readonly applicability: "applicable" | "not-applicable";
  readonly assignments: readonly Readonly<{
    readonly ref: string;
    readonly value: boolean | number | string;
  }>[];
}>;

export function fullProjectRequestCandidateReviewUnavailableCopy(): string {
  return "This local candidate review is no longer current. The current plan was kept; stage a fresh candidate to review it.";
}

export function fullProjectRequestCandidateReviewDownloadFailureCopy(): string {
  return "The candidate JSON could not be downloaded. The current plan and local candidate review remain unchanged.";
}

export function fullProjectRequestCandidateReviewDownloadSuccessCopy(): string {
  return "Candidate JSON download started locally.";
}

export function fullProjectRequestCandidateReviewCopyFailureCopy(): string {
  return "The candidate JSON could not be copied. The current plan and local candidate review remain unchanged.";
}

export function fullProjectRequestCandidateReviewCopySuccessCopy(): string {
  return "Candidate JSON copied locally.";
}

/** The review disclosure, download, and clipboard handoff share these exact canonical bytes. */
export function fullProjectRequestCandidateReviewCanonicalJson(
  candidate: ProjectIntentPlanV1,
): string {
  return serializeProjectIntentPlanV1(candidate);
}

export function fullProjectRequestComparisonSummaryUnavailableCopy(): string {
  return "This local comparison is no longer current. The current plan was kept; stage a fresh candidate to compare it.";
}

export function fullProjectRequestComparisonSummaryFailureCopy(
  kind: "copying" | "downloading",
): string {
  return kind === "copying"
    ? "The comparison summary could not be copied. The current plan and candidate comparison remain unchanged."
    : "The comparison summary could not be downloaded. The current plan and candidate comparison remain unchanged.";
}

export function fullProjectRequestComparisonSummarySuccessCopy(
  kind: "copying" | "downloading",
): string {
  return kind === "copying"
    ? "Comparison summary copied locally."
    : "Comparison summary download started locally.";
}

export function fullProjectRequestRevisionBaselineSourceLabel(
  origin: ProjectIntentReviewOrigin | null,
): "Local Companion Proposal" | "Imported Plan" {
  return origin?.kind === "generated-locally"
    ? "Local Companion Proposal"
    : "Imported Plan";
}

export const PROJECT_INTENT_REVISION_BASELINE_COPY =
  "The retained current comparison baseline is stored locally, unverified, and not approved. A revision is staged only for comparison; opening it sends nothing and a fresh preview and consent are required before any companion request.";

export const FULL_PROJECT_REQUEST_REMOTE_DATA_DISCLOSURE_ID =
  "full-project-remote-data-disclosure";

/** Keeps provider consent descriptions in their visible, DOM reading order. */
export function fullProjectRequestConsentDescribedBy(
  hasGoalSafetyIssue: boolean,
): string {
  return hasGoalSafetyIssue
    ? `full-project-goal-safety ${FULL_PROJECT_REQUEST_REMOTE_DATA_DISCLOSURE_ID}`
    : FULL_PROJECT_REQUEST_REMOTE_DATA_DISCLOSURE_ID;
}

type TreatmentHandoffPendingKind =
  "preparing" | "copying" | "downloading" | "reviewing";
type ReviewSummaryPendingKind = "copying" | "downloading";

export const PROJECT_INTENT_REVIEWER_ANNOTATIONS_BOUNDARY =
  "Reviewer annotations stay in this local review. “Agree” is not approval, does not change the plan, and cannot run a canary, queue Jobs, or authorize execution.";
export const PROJECT_INTENT_REVIEWER_NEXT_UNAVAILABLE_COPY =
  "The next unreviewed item is unavailable in this local review.";

export function fullProjectRequestReviewerNextScrollBehavior(
  reducedMotion: boolean,
): "auto" | "smooth" {
  return reducedMotion ? "auto" : "smooth";
}
export const PROJECT_INTENT_TREATMENT_HANDOFF_ANNOTATIONS_EXCLUSION =
  "Reviewer annotations are not included.";

export function fullProjectRequestReviewerNoteByteLength(note: string): number {
  return new TextEncoder().encode(note).byteLength;
}

export const PROJECT_INTENT_REVIEWER_NOTE_RECOVERY_COPY =
  "Use no more than 256 UTF-8 bytes and remove credentials, opaque encoded payloads, or unsafe control formatting.";

export function fullProjectRequestReviewerNoteRecoveryCopy(
  rejection: string,
): string {
  return `${rejection} ${PROJECT_INTENT_REVIEWER_NOTE_RECOVERY_COPY}`;
}

export function fullProjectRequestReviewerSessionIsCurrent(
  session: ProjectIntentReviewerDecisionSession | null,
  plan: ProjectIntentPlanV1 | null,
  origin: ProjectIntentReviewOrigin | null,
): boolean {
  try {
    return Boolean(
      session &&
      plan &&
      origin &&
      projectIntentReviewerDecisionSummary(session) !== null &&
      session.planJson === serializeProjectIntentPlanV1(plan) &&
      session.planFingerprint === plan.planFingerprint &&
      session.origin === origin.kind,
    );
  } catch {
    return false;
  }
}

export function fullProjectRequestSafeReviewSummary(
  plan: ProjectIntentPlanV1 | null,
  origin: ProjectIntentReviewOrigin | null,
  session: ProjectIntentReviewerDecisionSession | null,
) {
  try {
    return plan &&
      origin &&
      fullProjectRequestReviewerSessionIsCurrent(session, plan, origin)
      ? projectIntentReviewSummary(plan, origin, session)
      : null;
  } catch {
    return null;
  }
}

export function fullProjectRequestReviewSummaryActionIsCurrent(
  action: number,
  activeAction: number,
): boolean {
  return action === activeAction;
}

export function fullProjectRequestReviewSummaryEditToken(
  action: number,
): number {
  return action + 1;
}

export function fullProjectRequestComparisonIsCurrent(
  operation: number,
  activeOperation: number,
): boolean {
  return operation === activeOperation;
}

/** A clipboard completion may update feedback only for the disclosure action that started it. */
export function fullProjectRequestCandidateReviewCopyIsCurrent(
  operation: number,
  activeOperation: number,
): boolean {
  return operation === activeOperation;
}

export function fullProjectRequestComparisonReviewReferencesLabel(
  changed: boolean,
): string {
  return changed
    ? "Local review references changed"
    : "Local review references unchanged";
}

export function fullProjectRequestRevisionSeed(
  plan: ProjectIntentPlanV1,
  origin: ProjectIntentReviewOrigin,
): { goal: string; representativeId: string; selectedIds: string[] } {
  return {
    goal: origin.kind === "generated-locally" ? origin.requestedOutcome : "",
    representativeId: plan.representativeTargetId,
    selectedIds: plan.targets.map((target) => target.id),
  };
}

/** One monotonic token fences every local handoff action and its stale completion. */
export function fullProjectRequestTreatmentHandoffActionIsCurrent(
  action: number,
  activeAction: number,
): boolean {
  return action === activeAction;
}

export function fullProjectRequestTreatmentHandoffEligible(
  project: unknown,
  plan: ProjectIntentPlanV1 | null,
  origin: ProjectIntentReviewOrigin | null,
): boolean {
  return Boolean(
    plan?.replayableBatch &&
    origin &&
    prepareProjectIntentTreatmentHandoffReviewDraft(
      project,
      plan,
      origin,
      "1970-01-01T00:00:00.000Z",
    ).draft,
  );
}

export function fullProjectRequestTreatmentHandoffSourceLabel(
  draft: ProjectIntentTreatmentHandoffReviewDraft,
): string {
  return draft.sourceOrigin === "local-companion-unverified"
    ? "Local companion proposal · Unverified"
    : "Imported plan · Unverified";
}

export function fullProjectRequestTreatmentHandoffProposalSplit(
  oneTimeProposalCount: number,
  planningOnlyProposalCount: number,
  recordedOneTimeProposalCount: number,
  recordedPlanningOnlyProposalCount: number,
): { oneTimeProposalCount: number; planningOnlyProposalCount: number } | null {
  return Number.isSafeInteger(oneTimeProposalCount) &&
    oneTimeProposalCount >= 0 &&
    Number.isSafeInteger(planningOnlyProposalCount) &&
    planningOnlyProposalCount >= 0 &&
    Number.isSafeInteger(recordedOneTimeProposalCount) &&
    recordedOneTimeProposalCount >= 0 &&
    Number.isSafeInteger(recordedPlanningOnlyProposalCount) &&
    recordedPlanningOnlyProposalCount >= 0 &&
    oneTimeProposalCount === recordedOneTimeProposalCount &&
    planningOnlyProposalCount === recordedPlanningOnlyProposalCount
    ? { oneTimeProposalCount, planningOnlyProposalCount }
    : null;
}

export function fullProjectRequestTreatmentHandoffProgressLabel(
  pending: TreatmentHandoffPendingKind | null,
): string | null {
  if (pending === "preparing")
    return "Preparing the AI Treatment handoff locally…";
  if (pending === "copying") return "Copying the AI Treatment handoff locally…";
  if (pending === "downloading")
    return "Preparing the AI Treatment handoff download locally…";
  if (pending === "reviewing")
    return "Opening a fresh AI Treatment review locally…";
  return null;
}

export function fullProjectRequestTreatmentHandoffPreparationFailureCopy(): string {
  return "This Project Intent plan no longer matches the current local AI Treatment handoff boundary. Nothing was changed or sent. Keep the Project Intent Plan or review the current project and replayable batch.";
}

/** An explicit excluded-items return must outrank generic retained-surface focus restoration. */
export function fullProjectRequestReturnFocusTarget(value: {
  excludedItemsRequested: boolean;
  hasHandoff: boolean;
  returnedFromInactive: boolean;
}): "review-lanes" | "handoff" | null {
  if (value.excludedItemsRequested) return "review-lanes";
  return value.returnedFromInactive && value.hasHandoff ? "handoff" : null;
}

export interface FullProjectRequestWorkspaceProps {
  project: LibraryProject;
  onBack: () => void;
  /** UI-only dismissal guard for an already-sent planning request. */
  onPlanningChange?: (planning: boolean) => void;
  /** Retained parents disable automatic companion polling while this surface is hidden. */
  active?: boolean;
  /** Opens a separate, fresh AI Treatment review with exact local handoff bytes. */
  onReviewInAiTreatment?: (canonicalText: string) => void | Promise<void>;
  /** Parent-reported terminal result for the exact local handoff request. */
  reviewInAiTreatmentOutcome?: "applied" | "kept" | "unavailable" | null;
  /** Monotonic parent request to focus the separate review-lanes destination. */
  focusReviewLanesRequest?: number;
}

type TransferState = "local-only" | "sent-or-may-have-been-sent";

/** Smaller requests retain the reviewed one-image planning path. */
export const FULL_PROJECT_REQUEST_VISUAL_ANALYSIS_THRESHOLD = 13;

export type FullProjectRequestVisualMode =
  "representative" | "project-analysis";

export function fullProjectRequestVisualMode(
  previewableSelectedTargetCount: number,
): FullProjectRequestVisualMode {
  return Number.isSafeInteger(previewableSelectedTargetCount) &&
    previewableSelectedTargetCount >=
      FULL_PROJECT_REQUEST_VISUAL_ANALYSIS_THRESHOLD
    ? "project-analysis"
    : "representative";
}

export function fullProjectRequestProjectAnalysisCounts(value: {
  previewableSelectedTargetCount: number;
  selectedTargetCount: number;
  visibleSampleCount: number;
}): { included: number; omitted: number; selected: number } {
  const selected = Math.max(0, value.selectedTargetCount);
  const included = Math.max(
    0,
    Math.min(value.visibleSampleCount, PROJECT_VISUAL_ANALYSIS_MAX_CANDIDATES),
  );
  return {
    included,
    omitted: Math.max(0, selected - included),
    selected,
  };
}

/** The visual bundle is consent material, so every reviewed input invalidates it. */
export function fullProjectRequestProjectAnalysisInvalidates(
  change:
    | "goal"
    | "profile"
    | "membership"
    | "representative"
    | "thumbnail"
    | "mode"
    | "tokens"
    | "details",
): boolean {
  return (
    change === "goal" ||
    change === "profile" ||
    change === "membership" ||
    change === "representative" ||
    change === "thumbnail" ||
    change === "mode" ||
    change === "tokens" ||
    change === "details"
  );
}

export function fullProjectRequestProjectAnalysisPreviewIsCurrent(
  operation: number,
  activeOperation: number,
  fingerprint: string,
  currentFingerprint: string,
): boolean {
  return operation === activeOperation && fingerprint === currentFingerprint;
}

/** Membership changes the provider-visible selected target count, so consent must be renewed. */
export function fullProjectRequestInvalidation(
  change: "goal" | "profile" | "representative" | "thumbnail" | "membership",
): { consent: boolean; plan: boolean; preview: boolean } {
  return change === "membership" || change === "goal" || change === "profile"
    ? { consent: true, plan: true, preview: false }
    : { consent: true, plan: true, preview: true };
}

/** Status is authority for which closed profiles this local companion offers. */
export function fullProjectRequestAvailableProfiles(
  value: Partial<Record<GeminiPlanningProfile, unknown>> | undefined,
): GeminiPlanningProfile[] {
  return (["fast", "reasoning"] as const).filter(
    (profile) => value?.[profile] !== undefined,
  );
}

/** A slow local decode may commit only while its exact review inputs remain current. */
export function fullProjectRequestPreviewIsCurrent(
  operation: number,
  activeOperation: number,
  fingerprint: string,
  currentFingerprint: string,
): boolean {
  return operation === activeOperation && fingerprint === currentFingerprint;
}

/** Imports share the planning fence so a late file read can never replace newer review state. */
export function fullProjectRequestImportIsCurrent(
  importOperation: number,
  activeOperation: number,
): boolean {
  return importOperation === activeOperation;
}

/** An active request gets one explicit recovery path: Cancel Planning. */
export function fullProjectRequestCanLeave(planning: boolean): boolean {
  return !planning;
}

export function fullProjectRequestShouldPollCompanion(
  active: boolean,
): boolean {
  return active;
}

/** A status response may only update the same active surface request that started it. */
export function fullProjectRequestCompanionStatusIsCurrent(
  statusOperation: number,
  activeStatusOperation: number,
): boolean {
  return statusOperation === activeStatusOperation;
}

export function fullProjectRequestDisclosureIsReady(
  snapshotFingerprint: string | null,
  currentFingerprint: string,
  capabilityCount: number,
  gatewayCount: number,
  hasBudget: boolean,
): boolean {
  return (
    snapshotFingerprint === currentFingerprint &&
    capabilityCount > 0 &&
    gatewayCount > 0 &&
    hasBudget
  );
}

export function fullProjectRequestPlanningBlocked(value: {
  companionReady: boolean;
  consent: boolean;
  consentedProfileCurrent: boolean;
  disclosureReady: boolean;
  goal: string;
  previewCurrent: boolean;
  representativeReady: boolean;
  selectedProfileAvailable: boolean;
}): boolean {
  return (
    !value.companionReady ||
    !value.selectedProfileAvailable ||
    !value.consent ||
    !value.consentedProfileCurrent ||
    !value.disclosureReady ||
    !value.goal.trim() ||
    !value.previewCurrent ||
    !value.representativeReady
  );
}

export function fullProjectRequestActivityLabel(stage: string): string {
  if (stage === "request-sent") return "Request sent";
  if (stage === "provider-response") return "Response checked";
  if (stage === "correction") return "Safe contract correction requested";
  if (stage === "validating") return "Validating plan";
  if (stage === "plan-validated") return "Plan validated";
  if (stage === "failed") return "Planning stopped safely";
  return "Preparing reviewed preview";
}

export function fullProjectRequestErrorMessage(error: unknown): string {
  if (
    error instanceof Error &&
    (error as Error & { code?: unknown }).code === "invalid-plan"
  ) {
    return "Local AI returned a proposal that did not match the safe planning contract.";
  }
  return error instanceof Error
    ? error.message
    : "Gemini planning could not create a valid plan.";
}

/** Fixed UI copy: never expose transport or provider-generated error text. */
export function fullProjectRequestPlanningFailureCopy(
  failure: LocalPlanningFailure,
): string {
  const transfer =
    failure.transfer === "provider-not-contacted"
      ? "This attempt did not contact Gemini."
      : "The request was sent or may have been sent and cannot be retracted.";
  return `${failure.reason} ${transfer} No automatic retry will run. The exact planning preview is unchanged; review it and confirm fresh consent before another provider attempt.`;
}

/** Provider advice uses anonymous p1… refs; only this local boundary reattaches slots. */
export function fullProjectRequestSkillAssignments(
  selected: RankedProcedureSkillV1,
  advice: ProcedureSkillCompanionResponseV1,
): readonly { readonly key: string; readonly value: boolean | number | string }[] | null {
  if (advice.applicability !== "applicable") return null;
  const values = new Map(selected.summary.parameters.map((parameter) => [parameter.ref, parameter.value]));
  for (const assignment of advice.assignments) values.set(assignment.ref, assignment.value);
  if (selected.skill.parameters.length !== selected.summary.parameters.length) return null;
  const output: { key: string; value: boolean | number | string }[] = [];
  for (let index = 0; index < selected.skill.parameters.length; index += 1) {
    const slot = selected.skill.parameters[index]!;
    const value = values.get(`p${index + 1}`);
    if (value === undefined) return null;
    output.push(Object.freeze({ key: slot.key, value }));
  }
  return Object.freeze(output);
}

export function fullProjectRequestRevisionRecoveryCopy(
  failure: LocalPlanningFailure,
): string {
  const transfer =
    failure.transfer === "provider-not-contacted"
      ? "This attempt did not contact Gemini."
      : "The request was sent or may have been sent and cannot be retracted.";
  return `${failure.reason} ${transfer} No automatic retry will run. The revision preview was cleared. Prepare a fresh revision preview and confirm fresh consent before another attempt.`;
}

/** Only the exact typed local-admission proof may clear the transfer receipt. */
export function fullProjectRequestTransferAfterPlanningFailure(
  previous: TransferState,
  failure: LocalPlanningFailure,
): TransferState {
  return previous === "sent-or-may-have-been-sent" ||
    failure.transfer !== "provider-not-contacted"
    ? "sent-or-may-have-been-sent"
    : "local-only";
}

function eligible(project: LibraryProject) {
  return project.documents.filter(
    (document) => document.source.kind !== "placeholder",
  );
}

function actionList(
  title: string,
  actions: readonly ProjectIntentReviewAction[],
  descriptions: ReadonlyMap<string, string>,
) {
  const id = title.replace(/ /g, "-").toLowerCase();
  return (
    <section
      className="rounded border border-border bg-input p-3"
      aria-labelledby={id}
    >
      <h3 className="text-[12px] font-medium" id={id}>
        {title}
      </h3>
      {actions.length ? (
        <ol className="mt-2 space-y-2 text-[11px] text-secondary">
          {actions.map((action) => (
            <li
              className="rounded border border-border bg-panel p-2"
              key={action.id}
            >
              <p className="font-medium text-primary">
                {descriptions.get(action.toolName) ??
                  "A bounded planning proposal requiring later review."}
              </p>
              <p className="mt-1">
                Constraint:{" "}
                {action.classification.replay === "never"
                  ? "Planning-only; it cannot edit anything."
                  : action.classification.consent === "confirm-side-effect"
                    ? "Any future use requires fresh side-effect consent."
                    : "Review against the current project before any later use."}
              </p>
              <details className="focus-ring mt-2 rounded border border-border p-2">
                <summary className="focus-ring min-h-11 cursor-pointer py-2">
                  Technical Details
                </summary>
                <p>
                  Local classification: {action.classification.scope} scope ·{" "}
                  {action.classification.replay} replay · consent:{" "}
                  {action.classification.consent} · canary:{" "}
                  {action.classification.canary}
                </p>
              </details>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-[11px] text-muted">None proposed.</p>
      )}
    </section>
  );
}

function modelActivityPanel(
  activity: readonly { maxRounds: number; round: number; stage: string }[],
  open: boolean,
  title = "Model Activity",
) {
  if (activity.length === 0) return null;
  return (
    <details
      className="rounded border border-border bg-input p-3 text-[12px]"
      open={open}
    >
      <summary className="focus-ring min-h-11 cursor-pointer py-2 font-medium">
        {title}
      </summary>
      <ol className="mt-2 space-y-1 text-secondary">
        {activity.map((item, index) => (
          <li key={index}>
            Round {item.round} of {item.maxRounds} ·{" "}
            {fullProjectRequestActivityLabel(item.stage)}
          </li>
        ))}
      </ol>
    </details>
  );
}

/** Planning and review only. This component deliberately has no execution, job, or editor bridge boundary. */
export function FullProjectRequestWorkspace({
  project,
  onBack,
  onPlanningChange,
  active = true,
  onReviewInAiTreatment,
  reviewInAiTreatmentOutcome = null,
  focusReviewLanesRequest = 0,
}: FullProjectRequestWorkspaceProps) {
  const isDevelopment = import.meta.env.DEV;
  const projectFingerprint = JSON.stringify({
    id: project.id,
    updatedAt: project.updatedAt,
    documents: project.documents.map((document) => [
      document.id,
      document.revisionAtAdd ?? null,
      document.source.kind,
      document.thumbnail ?? null,
    ]),
  });
  const targets = useMemo(() => eligible(project), [projectFingerprint]);
  const [goal, setGoal] = useState("");
  const [planningProfile, setPlanningProfile] =
    useState<GeminiPlanningProfile>("fast");
  const [targetQuery, setTargetQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    targets.map((target) => target.id),
  );
  const [representativeId, setRepresentativeId] = useState<string | null>(
    () =>
      targets.find((target) => isBoundedLocalLibraryThumbnail(target.thumbnail))
        ?.id ?? null,
  );
  const [preview, setPreview] = useState<{
    dataUrl: string;
    fingerprint: string;
    height: number;
    width: number;
  } | null>(null);
  const [projectAnalysisPreview, setProjectAnalysisPreview] = useState<{
    bundle: ProjectVisualAnalysisBundle;
    fingerprint: string;
  } | null>(null);
  const [projectAnalysisDetailsRequested, setProjectAnalysisDetailsRequested] =
    useState<readonly string[]>([]);
  const [projectAnalysisPhase, setProjectAnalysisPhase] = useState<
    "overview" | "reviewed-details"
  >("overview");
  const [consent, setConsent] = useState(false);
  const [consentedProfile, setConsentedProfile] =
    useState<GeminiPlanningProfile | null>(null);
  const [consentedProjectAnalysisPhase, setConsentedProjectAnalysisPhase] =
    useState<"overview" | "reviewed-details" | null>(null);
  const [outcomeMemoryConsent, setOutcomeMemoryConsent] = useState(false);
  const [outcomeMemoryProfile, setOutcomeMemoryProfile] =
    useState<OutcomeTaskProfileV1>(DEFAULT_OUTCOME_MEMORY_PROFILE);
  const [retrievedProcedureSkills, setRetrievedProcedureSkills] = useState<
    readonly RankedProcedureSkillV1[]
  >(Object.freeze([]));
  const [selectedProcedureSkillKey, setSelectedProcedureSkillKey] = useState("");
  const [procedureSkillAdvice, setProcedureSkillAdvice] =
    useState<ProcedureSkillCompanionResponseV1 | null>(null);
  const [procedureSkillAssignments, setProcedureSkillAssignments] = useState<
    readonly { readonly key: string; readonly value: boolean | number | string }[]
  >(Object.freeze([]));
  const [procedureSkillAdviceBusy, setProcedureSkillAdviceBusy] = useState(false);
  const [procedureSkillFeedback, setProcedureSkillFeedback] = useState<string | null>(null);
  const [materialReviewChange, setMaterialReviewChange] = useState<
    string | null
  >(null);
  const [transfer, setTransfer] = useState<TransferState>("local-only");
  const [plan, setPlan] = useState<ProjectIntentPlanV1 | null>(null);
  const [planOrigin, setPlanOrigin] =
    useState<ProjectIntentReviewOrigin | null>(null);
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [startOverOpen, setStartOverOpen] = useState(false);
  const [revisionActivity, setRevisionActivity] = useState<
    { maxRounds: number; round: number; stage: string }[]
  >([]);
  const [comparisonCandidate, setComparisonCandidate] =
    useState<ProjectIntentPlanV1 | null>(null);
  const [comparisonCandidateOrigin, setComparisonCandidateOrigin] =
    useState<ProjectIntentReviewOrigin | null>(null);
  const [comparisonDraft, setComparisonDraft] =
    useState<ProjectIntentPlanComparisonDraft | null>(null);
  const [comparisonFeedback, setComparisonFeedback] = useState<{
    kind: "failure" | "status";
    message: string;
  } | null>(null);
  const [candidateReviewOpen, setCandidateReviewOpen] = useState(false);
  const [candidateReviewDownloadFeedback, setCandidateReviewDownloadFeedback] =
    useState<{
      kind: "failure" | "status";
      message: string;
    } | null>(null);
  const [candidateReviewCopyFeedback, setCandidateReviewCopyFeedback] =
    useState<{
      kind: "failure" | "status";
      message: string;
    } | null>(null);
  const [reviewSummaryFeedback, setReviewSummaryFeedback] = useState<
    string | null
  >(null);
  const [reviewerSession, setReviewerSession] =
    useState<ProjectIntentReviewerDecisionSession | null>(null);
  const [reviewerNoteDrafts, setReviewerNoteDrafts] = useState<
    Record<string, string>
  >({});
  const [reviewerNoteErrors, setReviewerNoteErrors] = useState<
    Record<string, string>
  >({});
  const [reviewerNextFeedback, setReviewerNextFeedback] = useState<
    string | null
  >(null);
  const [reviewSummaryPending, setReviewSummaryPending] =
    useState<ReviewSummaryPendingKind | null>(null);
  const [treatmentHandoffDraft, setTreatmentHandoffDraft] =
    useState<ProjectIntentTreatmentHandoffReviewDraft | null>(null);
  const [treatmentHandoffPending, setTreatmentHandoffPending] =
    useState<TreatmentHandoffPendingKind | null>(null);
  const [treatmentHandoffFeedback, setTreatmentHandoffFeedback] = useState<{
    kind: "failure" | "success";
    message: string;
  } | null>(null);
  const [planning, setPlanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [planningFailure, setPlanningFailure] =
    useState<LocalPlanningFailure | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [activity, setActivity] = useState<
    { maxRounds: number; round: number; stage: string }[]
  >([]);
  const [companionReady, setCompanionReady] = useState(false);
  const [availableProfiles, setAvailableProfiles] = useState<
    GeminiPlanningProfile[]
  >([]);
  const [checkingCompanion, setCheckingCompanion] = useState(false);
  const [capabilityIndex, setCapabilityIndex] = useState<
    ProjectIntentCapabilityIndexEntry[]
  >([]);
  const [disclosure, setDisclosure] = useState<{
    fingerprint: string;
    gatewaySchemas: {
      description: string;
      name: string;
      parameters: unknown;
    }[];
    instruction: string;
    systemInstruction: string;
  } | null>(null);
  const [disclosureBudget, setDisclosureBudget] = useState<{
    maxOutputTokens: number;
    maxRounds: number;
    model: string;
    thinkingLevel: string;
  } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const outcomeMemoryDatabase = useRef<AutomationMemoryDatabase | null>(null);
  if (!outcomeMemoryDatabase.current)
    outcomeMemoryDatabase.current = new AutomationMemoryDatabase();
  const operation = useRef(0);
  const companionStatusOperation = useRef(0);
  const previewOperation = useRef(0);
  const projectAnalysisOperation = useRef(0);
  const treatmentHandoffAction = useRef(0);
  const reviewSummaryAction = useRef(0);
  const reviewerFocusCursor = useRef<string | null>(null);
  const reviewerSubjectRefs = useRef(new Map<string, HTMLFieldSetElement>());
  const comparisonOperation = useRef(0);
  const candidateReviewCopyOperation = useRef(0);
  const candidateReviewCopyProjectFingerprint = useRef(projectFingerprint);
  const procedureSkillRetrievalOperation = useRef(0);
  const procedureSkillAdviceOperation = useRef(0);
  const procedureSkillAdviceController = useRef<AbortController | null>(null);
  const previewFingerprintRef = useRef("");
  const projectAnalysisFingerprintRef = useRef("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const treatmentHandoffFeedbackRef = useRef<HTMLParagraphElement>(null);
  const comparisonHeadingRef = useRef<HTMLHeadingElement>(null);
  const candidateReviewButtonRef = useRef<HTMLButtonElement>(null);
  const reviseButtonRef = useRef<HTMLButtonElement>(null);
  const revisionGoalRef = useRef<HTMLTextAreaElement>(null);
  const revisionActiveRef = useRef<HTMLDivElement>(null);
  const revisionRecoveryRef = useRef<HTMLElement>(null);
  const importAnotherPlanRef = useRef<HTMLInputElement>(null);
  const treatmentHandoffCopyRef = useRef<HTMLButtonElement>(null);
  const treatmentHandoffReviewRef = useRef<HTMLButtonElement>(null);
  const treatmentHandoffWasInactive = useRef(false);
  const reviewLanesHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusedReviewLanesRequest = useRef(0);
  const skipHandoffReturnFocus = useRef(false);
  const focusTreatmentHandoffCopy = useRef(false);
  const previewSectionRef = useRef<HTMLElement>(null);
  const previousProjectFingerprint = useRef(projectFingerprint);
  candidateReviewCopyProjectFingerprint.current = projectFingerprint;
  const selectedIdsSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selected = targets.filter((target) => selectedIdsSet.has(target.id));
  const previewableSelected = selected.filter((target) =>
    isBoundedLocalLibraryThumbnail(target.thumbnail),
  );
  const filteredTargets = useMemo(() => {
    const query = targetQuery.trim().toLocaleLowerCase();
    return query
      ? targets.filter((target) =>
          target.title.toLocaleLowerCase().includes(query),
        )
      : targets;
  }, [targetQuery, targets]);
  const representative =
    selected.find(
      (target) =>
        target.id === representativeId &&
        isBoundedLocalLibraryThumbnail(target.thumbnail),
    ) ?? null;
  const representativeThumbnailWitness = representative?.thumbnail ?? null;
  const visualMode = fullProjectRequestVisualMode(previewableSelected.length);
  const projectAnalysisSelection =
    useMemo<ProjectVisualAnalysisSelection | null>(
      () =>
        visualMode === "project-analysis" && representative
          ? createProjectVisualAnalysisSelection({
              representativeDocumentRefId: representative.id,
              selectedTargets: selected.map((target) => ({
                id: target.id,
                thumbnail: target.thumbnail,
              })),
            })
          : null,
      [representative, selected, visualMode],
    );
  const projectAnalysisCounts = fullProjectRequestProjectAnalysisCounts({
    previewableSelectedTargetCount: previewableSelected.length,
    selectedTargetCount: selected.length,
    visibleSampleCount: projectAnalysisSelection?.samples.length ?? 0,
  });
  const pixelPreviewFingerprint = JSON.stringify({
    projectFingerprint,
    representativeId,
    representativeThumbnailWitness,
  });
  const projectAnalysisFingerprint = JSON.stringify({
    goal,
    planningProfile,
    projectFingerprint,
    representativeId,
    selectedIds,
    visualMode,
    thumbnails: projectAnalysisSelection?.samples.map((sample) => [
      sample.token,
      sample.thumbnail,
    ]),
  });
  const reviewFingerprint = JSON.stringify({
    goal,
    planningProfile,
    projectFingerprint,
    representativeId,
    selectedIds,
  });
  const goalSafety = useMemo(() => inspectPlanningGoalSafety(goal), [goal]);
  previewFingerprintRef.current = pixelPreviewFingerprint;
  projectAnalysisFingerprintRef.current = projectAnalysisFingerprint;
  const visualPreviewReady =
    visualMode === "project-analysis"
      ? projectAnalysisPreview?.fingerprint === projectAnalysisFingerprint &&
        projectAnalysisPreview.bundle.sheets.length > 0
      : preview?.fingerprint === pixelPreviewFingerprint;

  const clearTreatmentHandoff = () => {
    treatmentHandoffAction.current += 1;
    setTreatmentHandoffDraft(null);
    setTreatmentHandoffPending(null);
    setTreatmentHandoffFeedback(null);
  };
  const clearReviewerAnnotations = () => {
    reviewSummaryAction.current += 1;
    setReviewerSession(null);
    setReviewerNoteDrafts({});
    setReviewerNoteErrors({});
    setReviewSummaryPending(null);
  };
  const clearComparison = () => {
    comparisonOperation.current += 1;
    setComparisonCandidate(null);
    setComparisonCandidateOrigin(null);
    setComparisonDraft(null);
    setComparisonFeedback(null);
    setCandidateReviewOpen(false);
    candidateReviewCopyOperation.current += 1;
    setCandidateReviewDownloadFeedback(null);
    setCandidateReviewCopyFeedback(null);
  };
  const clearProjectAnalysis = () => {
    projectAnalysisOperation.current += 1;
    setProjectAnalysisPreview(null);
    setProjectAnalysisDetailsRequested([]);
    setProjectAnalysisPhase("overview");
    setConsentedProjectAnalysisPhase(null);
  };
  const beginReviewerAnnotations = (
    nextPlan: ProjectIntentPlanV1,
    nextOrigin: ProjectIntentReviewOrigin,
  ) => {
    clearReviewerAnnotations();
    setReviewerSession(
      createProjectIntentReviewerSession(nextPlan, nextOrigin),
    );
  };

  const fence = (message?: string) => {
    operation.current += 1;
    const active = controller.current;
    controller.current = null;
    if (active) active.abort();
    setPlanning(false);
    if (active) {
      setConsent(false);
      setConsentedProjectAnalysisPhase(null);
      setTransfer("sent-or-may-have-been-sent");
      if (message) setError(message);
    }
  };
  const invalidate = (
    change: "goal" | "membership" | "profile" | "representative",
  ) => {
    fence();
    previewOperation.current += 1;
    clearProjectAnalysis();
    const next = fullProjectRequestInvalidation(change);
    setPlan(null);
    setPlanOrigin(null);
    clearTreatmentHandoff();
    clearReviewerAnnotations();
    clearComparison();
    setReviewSummaryFeedback(null);
    setError(null);
    setPlanningFailure(null);
    setImportError(null);
    if (next.preview) setPreview(null);
    if (next.consent) {
      setConsent(false);
      setOutcomeMemoryConsent(false);
      setConsentedProfile(null);
      setConsentedProjectAnalysisPhase(null);
    }
    setMaterialReviewChange(
      next.preview
        ? null
        : preview
          ? change === "goal"
            ? "The goal changed."
            : change === "profile"
              ? "The planning route changed."
              : "The selected target count changed."
          : null,
    );
  };
  const invalidateForPlanningForm = (
    change: "goal" | "membership" | "profile" | "representative",
  ) => {
    procedureSkillAdviceOperation.current += 1;
    procedureSkillAdviceController.current?.abort();
    procedureSkillAdviceController.current = null;
    setProcedureSkillAdviceBusy(false);
    setProcedureSkillAdvice(null);
    if (!revisionOpen) {
      invalidate(change);
      return;
    }
    fence();
    setConsent(false);
    setOutcomeMemoryConsent(false);
    setConsentedProfile(null);
    setConsentedProjectAnalysisPhase(null);
    previewOperation.current += 1;
    clearProjectAnalysis();
    setPreview(null);
    setPlanningFailure(null);
    setError(null);
    if (change === "representative") {
      previewOperation.current += 1;
      projectAnalysisOperation.current += 1;
      setPreview(null);
      setProjectAnalysisPreview(null);
      setProjectAnalysisDetailsRequested([]);
      setProjectAnalysisPhase("overview");
    }
  };
  useEffect(
    () => () => {
      operation.current += 1;
      controller.current?.abort();
      treatmentHandoffAction.current += 1;
      reviewSummaryAction.current += 1;
      comparisonOperation.current += 1;
      candidateReviewCopyOperation.current += 1;
      procedureSkillAdviceOperation.current += 1;
      procedureSkillAdviceController.current?.abort();
    },
    [],
  );
  useEffect(() => {
    onPlanningChange?.(planning);
    return () => onPlanningChange?.(false);
  }, [onPlanningChange, planning]);
  useEffect(() => {
    headingRef.current?.focus();
  }, [plan]);
  useEffect(() => {
    if (error || importError) errorRef.current?.focus();
  }, [error, importError]);
  useEffect(() => {
    if (
      treatmentHandoffFeedback?.kind === "failure" &&
      reviewInAiTreatmentOutcome !== "unavailable"
    )
      treatmentHandoffFeedbackRef.current?.focus();
  }, [reviewInAiTreatmentOutcome, treatmentHandoffFeedback]);
  useEffect(() => {
    if (
      focusTreatmentHandoffCopy.current &&
      treatmentHandoffDraft &&
      treatmentHandoffPending === null
    ) {
      (onReviewInAiTreatment
        ? treatmentHandoffReviewRef.current
        : treatmentHandoffCopyRef.current
      )?.focus();
      focusTreatmentHandoffCopy.current = false;
    }
  }, [onReviewInAiTreatment, treatmentHandoffDraft, treatmentHandoffPending]);
  useEffect(() => {
    if (!reviewInAiTreatmentOutcome) return;
    setTreatmentHandoffPending(null);
    setTreatmentHandoffFeedback(
      reviewInAiTreatmentOutcome === "applied"
        ? {
            kind: "success",
            message: "Fresh AI Treatment review opened locally.",
          }
        : reviewInAiTreatmentOutcome === "kept"
          ? {
              kind: "success",
              message:
                "Current AI Treatment review was kept. The local handoff was not transferred.",
            }
          : {
              kind: "failure",
              message: "Project Intent treatment import is unavailable.",
            },
    );
  }, [reviewInAiTreatmentOutcome]);
  useEffect(() => {
    if (focusReviewLanesRequest > focusedReviewLanesRequest.current && active) {
      focusedReviewLanesRequest.current = focusReviewLanesRequest;
      skipHandoffReturnFocus.current = true;
      reviewLanesHeadingRef.current?.focus();
      queueMicrotask(() => {
        skipHandoffReturnFocus.current = false;
      });
    }
  }, [active, focusReviewLanesRequest]);
  useEffect(() => {
    if (!active) {
      treatmentHandoffWasInactive.current = true;
      return;
    }
    if (treatmentHandoffWasInactive.current && treatmentHandoffDraft) {
      const target = fullProjectRequestReturnFocusTarget({
        excludedItemsRequested: skipHandoffReturnFocus.current,
        hasHandoff: Boolean(treatmentHandoffDraft),
        returnedFromInactive: treatmentHandoffWasInactive.current,
      });
      treatmentHandoffWasInactive.current = false;
      if (target === "review-lanes") {
        skipHandoffReturnFocus.current = false;
        return;
      }
      treatmentHandoffReviewRef.current?.focus();
    }
  }, [active, treatmentHandoffDraft]);
  useEffect(() => {
    if (revisionOpen) revisionGoalRef.current?.focus();
  }, [revisionOpen]);
  useEffect(() => {
    if (revisionOpen && planning) revisionActiveRef.current?.focus();
  }, [planning, revisionOpen]);
  useEffect(() => {
    if (revisionOpen && planningFailure) revisionRecoveryRef.current?.focus();
  }, [planningFailure, revisionOpen]);
  useLayoutEffect(() => {
    reviewerFocusCursor.current = null;
    setReviewerNextFeedback(null);
  }, [reviewerSession?.sessionId]);
  useEffect(() => {
    if (comparisonDraft) comparisonHeadingRef.current?.focus();
  }, [comparisonDraft]);
  useEffect(() => {
    if (previousProjectFingerprint.current !== projectFingerprint) {
      previousProjectFingerprint.current = projectFingerprint;
      fence(
        "This project changed while planning. Review the current project and confirm fresh consent before another provider attempt.",
      );
      previewOperation.current += 1;
      setPlan(null);
      setPlanOrigin(null);
      setRevisionOpen(false);
      setRevisionActivity([]);
      setActivity([]);
      setPlanningFailure(null);
      setImportError(null);
      setMaterialReviewChange(null);
      clearTreatmentHandoff();
      clearReviewerAnnotations();
      clearComparison();
      clearProjectAnalysis();
      setReviewSummaryFeedback(null);
      setPreview(null);
      setConsent(false);
      setConsentedProfile(null);
      setConsentedProjectAnalysisPhase(null);
      setError(
        transfer === "sent-or-may-have-been-sent"
          ? "This project changed. A prior request was sent or may have been sent and cannot be retracted; review the current project and confirm again."
          : "This project changed locally. Review the current project and prepare a fresh planning preview before consenting.",
      );
    }
    const valid = new Set(targets.map((target) => target.id));
    setSelectedIds((current) => {
      const next = targets
        .filter((target) => current.includes(target.id) && valid.has(target.id))
        .map((target) => target.id);
      return next.length === current.length &&
        next.every((id, index) => id === current[index])
        ? current
        : next;
    });
    setRepresentativeId((current) => {
      const currentSelected = targets.filter((target) =>
        selectedIds.includes(target.id),
      );
      return currentSelected.some(
        (target) =>
          target.id === current &&
          isBoundedLocalLibraryThumbnail(target.thumbnail),
      )
        ? current
        : (currentSelected.find((target) =>
            isBoundedLocalLibraryThumbnail(target.thumbnail),
          )?.id ?? null);
    });
  }, [projectFingerprint, selectedIds, targets]);
  const refreshCompanion = async () => {
    if (!isDevelopment) return;
    const statusOperation = ++companionStatusOperation.current;
    setCheckingCompanion(true);
    try {
      const { getAiTreatmentCompanionStatus } =
        await import("@/lib/automation/provider/aiTreatmentCompanion");
      const status = await getAiTreatmentCompanionStatus();
      if (
        !fullProjectRequestCompanionStatusIsCurrent(
          statusOperation,
          companionStatusOperation.current,
        )
      )
        return;
      setCompanionReady(status.ready);
      setAvailableProfiles(
        fullProjectRequestAvailableProfiles(status.planningProfiles),
      );
    } catch {
      if (
        !fullProjectRequestCompanionStatusIsCurrent(
          statusOperation,
          companionStatusOperation.current,
        )
      )
        return;
      setCompanionReady(false);
      setAvailableProfiles([]);
    } finally {
      if (
        fullProjectRequestCompanionStatusIsCurrent(
          statusOperation,
          companionStatusOperation.current,
        )
      )
        setCheckingCompanion(false);
    }
  };
  useEffect(() => {
    // A hidden or unmounted retained surface must fence any request that was
    // started while it was active, even though the local review draft remains.
    companionStatusOperation.current += 1;
    if (!fullProjectRequestShouldPollCompanion(active)) return;
    void refreshCompanion();
    return () => {
      companionStatusOperation.current += 1;
    };
  }, [active]);
  useEffect(() => {
    if (!isDevelopment) return;
    let active = true;
    setDisclosure(null);
    void Promise.all([
      import("@/lib/automation/project/projectIntentPlanningContract"),
      import("@/lib/automation/project/projectIntentDisclosure"),
      import("@/lib/automation/recipe/toolCatalog"),
    ])
      .then(([contract, sharedDisclosure, catalog]) => {
        if (!active) return;
        const capabilities = contract.projectIntentCapabilityIndex();
        const fingerprint = reviewFingerprint;
        setCapabilityIndex(capabilities);
        setDisclosureBudget(
          sharedDisclosure.projectIntentDisclosureBudget(planningProfile),
        );
        setDisclosure({
          fingerprint,
          instruction: sharedDisclosure.projectIntentPlanningInstruction(
            goal.trim(),
            selectedIds.length,
            capabilities,
          ),
          systemInstruction: sharedDisclosure.projectIntentSystemInstruction(),
          gatewaySchemas: catalog
            .projectIntentPlanningToolDefinitionsForRound(0, [])
            .map((tool) => ({
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            })),
        });
      })
      .catch(() => {
        if (active) {
          setCapabilityIndex([]);
          setDisclosure(null);
        }
      });
    return () => {
      active = false;
    };
  }, [
    goal,
    isDevelopment,
    planningProfile,
    reviewFingerprint,
    selectedIds.length,
  ]);
  const disclosureReady = fullProjectRequestDisclosureIsReady(
    disclosure?.fingerprint ?? null,
    reviewFingerprint,
    capabilityIndex.length,
    disclosure?.gatewaySchemas.length ?? 0,
    disclosureBudget !== null,
  );
  const selectedProfileAvailable = availableProfiles.includes(planningProfile);
  const selectedProcedureSkill = useMemo(
    () => retrievedProcedureSkills.find((candidate) =>
      `${candidate.skill.skillId}:${candidate.skill.version}` === selectedProcedureSkillKey,
    ) ?? null,
    [retrievedProcedureSkills, selectedProcedureSkillKey],
  );

  useEffect(() => {
    setProcedureSkillAdvice(null);
    setProcedureSkillFeedback(null);
    setProcedureSkillAssignments(selectedProcedureSkill
      ? fullProjectRequestSkillAssignments(selectedProcedureSkill, {
        applicability: "applicable",
        assignments: Object.freeze([]),
      }) ?? Object.freeze([])
      : Object.freeze([]));
  }, [selectedProcedureSkill]);

  // A different goal or selected local row invalidates an in-flight scalar
  // suggestion. A late response must never be applied to another artifact.
  useEffect(() => {
    procedureSkillAdviceOperation.current += 1;
    procedureSkillAdviceController.current?.abort();
    procedureSkillAdviceController.current = null;
    setProcedureSkillAdviceBusy(false);
    setProcedureSkillAdvice(null);
    return () => {
      procedureSkillAdviceController.current?.abort();
    };
  }, [goal, selectedProcedureSkillKey]);

  // Retrieval is deterministic and entirely local. It never asks the
  // companion, never reads document pixels, and only ranks verified rows.
  useEffect(() => {
    const retrievalOperation = ++procedureSkillRetrievalOperation.current;
    setProcedureSkillAdvice(null);
    setProcedureSkillFeedback(null);
    if (!goal.trim()) {
      setRetrievedProcedureSkills(Object.freeze([]));
      setSelectedProcedureSkillKey("");
      return;
    }
    void outcomeMemoryDatabase.current!.listProcedureSkillVersions()
      .then((listed) => rankProcedureSkillsForGoalV1(goal, listed.skills))
      .then((ranked) => {
        if (procedureSkillRetrievalOperation.current !== retrievalOperation) return;
        setRetrievedProcedureSkills(ranked);
        setSelectedProcedureSkillKey((current) => ranked.some((candidate) =>
          `${candidate.skill.skillId}:${candidate.skill.version}` === current,
        ) ? current : "");
      })
      .catch(() => {
        if (procedureSkillRetrievalOperation.current === retrievalOperation)
          setRetrievedProcedureSkills(Object.freeze([]));
      });
  }, [goal]);
  const planningBlocked =
    !goalSafety.safe ||
    fullProjectRequestPlanningBlocked({
      companionReady,
      consent,
      consentedProfileCurrent: consentedProfile === planningProfile,
      disclosureReady,
      goal,
      previewCurrent: visualPreviewReady,
      representativeReady: representative !== null,
      selectedProfileAvailable,
    });
  const procedureSkillAdviceBlockedReason = !selectedProcedureSkill
    ? "Choose one saved local skill before asking for suggestions."
    : !goalSafety.safe
      ? "Remove unsafe goal content before a Local Gemini request."
      : !visualPreviewReady
        ? "Prepare and review the current planning preview before requesting advice."
        : !consent || consentedProfile !== planningProfile
          ? "Approve one Local Gemini request after reviewing the planning preview. This advice request sends the goal and anonymous structural summary, not the preview."
          : !companionReady || !disclosureReady || !selectedProfileAvailable
            ? "Check the Local Gemini companion and selected planning route before requesting advice."
            : null;

  useEffect(() => {
    if (
      consent &&
      availableProfiles.length > 0 &&
      !selectedProfileAvailable &&
      !planning
    ) {
      setConsent(false);
      setConsentedProfile(null);
      setConsentedProjectAnalysisPhase(null);
      setMaterialReviewChange(
        "The selected planning route is no longer available.",
      );
    }
  }, [availableProfiles.length, consent, planning, selectedProfileAvailable]);

  const showPreview = async () => {
    if (visualMode === "project-analysis") {
      if (!projectAnalysisSelection) return;
      invalidateForPlanningForm("representative");
      const nextAnalysisOperation = projectAnalysisOperation.current + 1;
      projectAnalysisOperation.current = nextAnalysisOperation;
      const frozenFingerprint = projectAnalysisFingerprint;
      try {
        const bundle = await renderProjectVisualAnalysisBundle(
          projectAnalysisSelection,
          { detailTokens: [] },
        );
        if (!bundle)
          throw new Error(
            "GIMPshop Web could not prepare the exact local project analysis sheets.",
          );
        if (
          !fullProjectRequestProjectAnalysisPreviewIsCurrent(
            nextAnalysisOperation,
            projectAnalysisOperation.current,
            frozenFingerprint,
            projectAnalysisFingerprintRef.current,
          )
        )
          return;
        setProjectAnalysisPreview({ bundle, fingerprint: frozenFingerprint });
      } catch (analysisError) {
        if (
          fullProjectRequestProjectAnalysisPreviewIsCurrent(
            nextAnalysisOperation,
            projectAnalysisOperation.current,
            frozenFingerprint,
            projectAnalysisFingerprintRef.current,
          )
        )
          setError(
            analysisError instanceof Error
              ? analysisError.message
              : "GIMPshop Web could not prepare the exact local project analysis sheets.",
          );
      }
      return;
    }
    if (!isBoundedLocalLibraryThumbnail(representative?.thumbnail)) return;
    invalidateForPlanningForm("representative");
    const nextPreviewOperation = previewOperation.current + 1;
    previewOperation.current = nextPreviewOperation;
    const frozenFingerprint = pixelPreviewFingerprint;
    try {
      const { prepareAiTreatmentCompanionImage } =
        await import("@/lib/automation/provider/aiTreatmentCompanion");
      const image = await prepareAiTreatmentCompanionImage({
        dataUrl: representative.thumbnail,
        label: "Planning target",
        role: "target",
      });
      if (!image)
        throw new Error(
          "GIMPshop Web could not prepare the exact local planning grid.",
        );
      if (
        !fullProjectRequestPreviewIsCurrent(
          nextPreviewOperation,
          previewOperation.current,
          frozenFingerprint,
          previewFingerprintRef.current,
        )
      )
        return;
      setPreview({ ...image, fingerprint: frozenFingerprint });
    } catch (previewError) {
      if (
        fullProjectRequestPreviewIsCurrent(
          nextPreviewOperation,
          previewOperation.current,
          frozenFingerprint,
          previewFingerprintRef.current,
        )
      )
        setError(
          previewError instanceof Error
            ? previewError.message
            : "GIMPshop Web could not prepare the exact local planning grid.",
        );
    }
  };
  const cancelPlanning = () => {
    fence();
    setConsent(false);
    setOutcomeMemoryConsent(false);
    setConsentedProfile(null);
    setTransfer("sent-or-may-have-been-sent");
    setError(null);
    setPlanningFailure(localPlanningFailure("cancelled"));
    if (revisionOpen) {
      previewOperation.current += 1;
      setPreview(null);
      clearProjectAnalysis();
    }
  };
  const openRevision = () => {
    if (!plan || !planOrigin) return;
    const seed = fullProjectRequestRevisionSeed(plan, planOrigin);
    clearComparison();
    setRevisionOpen(true);
    setSelectedIds(seed.selectedIds);
    setRepresentativeId(seed.representativeId);
    setGoal(seed.goal);
    setConsent(false);
    setOutcomeMemoryConsent(false);
    setConsentedProfile(null);
    previewOperation.current += 1;
    setPreview(null);
    clearProjectAnalysis();
    setRevisionActivity([]);
    setPlanningFailure(null);
    setError(null);
  };
  const requestProcedureSkillAdvice = async () => {
    if (!isDevelopment || !selectedProcedureSkill || !goal.trim() || procedureSkillAdviceBusy ||
      !goalSafety.safe || !consent || consentedProfile !== planningProfile ||
      !visualPreviewReady || !companionReady || !disclosureReady || !selectedProfileAvailable)
      return;
    const adviceOperation = procedureSkillAdviceOperation.current + 1;
    procedureSkillAdviceOperation.current = adviceOperation;
    procedureSkillAdviceController.current?.abort();
    const adviceController = new AbortController();
    procedureSkillAdviceController.current = adviceController;
    setProcedureSkillAdviceBusy(true);
    setProcedureSkillAdvice(null);
    setProcedureSkillFeedback(null);
    // Consume the one-attempt disclosure before dispatch: timeout, abort, and
    // malformed-provider recovery all require fresh explicit consent too.
    setConsent(false);
    setConsentedProfile(null);
    setConsentedProjectAnalysisPhase(null);
    try {
      // The dev server can resolve this source URL, while Vite removes the
      // enclosing DEV-only branch in a static build. Deliberately split the
      // name so source maps cannot retain a provider-route marker.
      const companionModulePath = "/src/lib/automation/provider/procedure" +
        "SkillCompanion.ts";
      const { requestProcedureSkillCompanionAdviceV1 } = await import(
        /* @vite-ignore */ companionModulePath,
      ) as {
        createProcedureSkillCompanionRequestV1: (
          goal: string,
          summary: ProcedureSkillProviderSummaryV1,
        ) => Promise<unknown | null>;
        requestProcedureSkillCompanionAdviceV1: (
          request: unknown,
          options: Readonly<{ signal: AbortSignal }>,
        ) => Promise<ProcedureSkillCompanionResponseV1>;
      };
      const { createProcedureSkillCompanionRequestV1 } = await import(
        /* @vite-ignore */ companionModulePath,
      ) as { createProcedureSkillCompanionRequestV1: (goal: string, summary: ProcedureSkillProviderSummaryV1) => Promise<unknown | null> };
      const request = await createProcedureSkillCompanionRequestV1(
        goal.trim(), selectedProcedureSkill.summary,
      );
      if (!request) throw new Error("The local skill advice request did not satisfy its privacy contract.");
      const advice = await requestProcedureSkillCompanionAdviceV1(request, { signal: adviceController.signal });
      if (procedureSkillAdviceOperation.current !== adviceOperation) return;
      setProcedureSkillAdvice(advice);
      const assignments = fullProjectRequestSkillAssignments(selectedProcedureSkill, advice);
      if (assignments) setProcedureSkillAssignments(assignments);
      setProcedureSkillFeedback(
        advice.applicability === "applicable"
          ? "Local parameter suggestions are ready. Review them, then choose Load for Review to begin a fresh procedure review."
          : "The Local Gemini companion marked this saved skill not applicable. Normal Project Intent planning remains available.",
      );
    } catch {
      if (procedureSkillAdviceOperation.current !== adviceOperation) return;
      setProcedureSkillFeedback(
        "Parameter suggestions were unavailable. Normal Project Intent planning remains available; no procedure was loaded.",
      );
    } finally {
      if (procedureSkillAdviceOperation.current === adviceOperation)
        setProcedureSkillAdviceBusy(false);
    }
  };
  const loadSelectedProcedureSkillForReview = async () => {
    if (!selectedProcedureSkill ||
      procedureSkillAssignments.length !== selectedProcedureSkill.skill.parameters.length) {
      setProcedureSkillFeedback("Choose a local saved skill and review its bounded scalar values before loading it.");
      return;
    }
    const handoffId = createProcedureSkillHandoffV1({
      skillId: selectedProcedureSkill.skill.skillId,
      version: selectedProcedureSkill.skill.version,
      artifactDigest: selectedProcedureSkill.skill.artifactDigest,
      assignments: procedureSkillAssignments,
    });
    if (!handoffId) {
      setProcedureSkillFeedback("The local procedure handoff was unavailable. No procedure was loaded.");
      return;
    }
    const acknowledged = await new Promise<boolean>((resolve) => {
      let timer = 0;
      const onAcknowledgement = (event: Event) => {
        const detail = (event as CustomEvent<{ handoffId?: unknown }>).detail;
        if (detail?.handoffId === handoffId) finish(true);
      };
      const finish = (value: boolean) => {
        window.clearTimeout(timer);
        window.removeEventListener(PROCEDURE_SKILL_HANDOFF_ACK_EVENT, onAcknowledgement);
        resolve(value);
      };
      window.addEventListener(PROCEDURE_SKILL_HANDOFF_ACK_EVENT, onAcknowledgement);
      timer = window.setTimeout(() => finish(false), 250);
      if (!dispatchProcedureSkillHandoffV1(handoffId)) finish(false);
    });
    setProcedureSkillFeedback(acknowledged
      ? "Selected local skill reached Reviewed Procedure for fresh admission. Bind roles, acknowledge its schedule, and prepare a new exact preview before any execution."
      : "No Reviewed Procedure workspace acknowledged this local handoff. Open Agent Companion, choose Reviewed Procedure, then load this skill again. No procedure was loaded.");
  };
  const updateProcedureSkillAssignment = (
    key: string,
    value: boolean | number | string,
  ) => {
    setProcedureSkillAdvice(null);
    setProcedureSkillAssignments((current) => current.map((assignment) =>
      assignment.key === key ? Object.freeze({ key, value }) : assignment,
    ));
  };
  const requestPlan = async () => {
    if (
      !goalSafety.safe ||
      !isDevelopment ||
      !disclosureReady ||
      !companionReady ||
      !selectedProfileAvailable ||
      !visualPreviewReady ||
      !consent ||
      consentedProfile !== planningProfile ||
      (visualMode === "project-analysis" &&
        consentedProjectAnalysisPhase !== projectAnalysisPhase) ||
      !representative ||
      !goal.trim() ||
      planning
    )
      return;
    const revisionBaseline =
      revisionOpen && plan && planOrigin ? { origin: planOrigin, plan } : null;
    let context;
    try {
      context = projectIntentPlanningContextForProject(
        project,
        selectedIds,
        representative.id,
      );
    } catch {
      setError("Choose valid planning targets.");
      return;
    }
    const transferBeforeAttempt = transfer;
    fence();
    const nextController = new AbortController();
    const nextOperation = operation.current + 1;
    operation.current = nextOperation;
    controller.current = nextController;
    setPlanning(true);
    setError(null);
    setPlanningFailure(null);
    setImportError(null);
    if (revisionBaseline) setRevisionActivity([]);
    else setActivity([]);
    setConsent(false);
    setOutcomeMemoryConsent(false);
    setConsentedProfile(null);
    setConsentedProjectAnalysisPhase(null);
    setTransfer("sent-or-may-have-been-sent");
    try {
      const result =
        visualMode === "project-analysis"
          ? await (async () => {
              const analysisPreview = projectAnalysisPreview;
              if (
                !analysisPreview ||
                analysisPreview.fingerprint !== projectAnalysisFingerprint
              )
                throw new Error(
                  "Review the current local project analysis sheets before requesting a plan.",
                );
              const { requestProjectAnalysisCompanionPlan } =
                await import("@/lib/automation/provider/projectAnalysisCompanion");
              return requestProjectAnalysisCompanionPlan(
                {
                  allowRemoteContent: true,
                  bundle: analysisPreview.bundle,
                  goal: goal.trim(),
                  phase: projectAnalysisPhase,
                  planningProfile,
                  project: {
                    id: context.project.id,
                    updatedAt: context.project.version,
                  },
                  representativeTargetId: context.representativeTargetId,
                  selectedProjectRefIds: context.targets.map(
                    (target) => target.id,
                  ),
                  targets: [...context.targets],
                  version: 1,
                },
                {
                  signal: nextController.signal,
                  onActivity: (next) => {
                    if (
                      operation.current === nextOperation &&
                      !nextController.signal.aborted
                    )
                      (revisionBaseline ? setRevisionActivity : setActivity)(
                        (current) => {
                          const previous = current[current.length - 1];
                          return previous?.stage === next.stage &&
                            previous.round === next.round
                            ? current
                            : [...current, next];
                        },
                      );
                  },
                },
              );
            })()
          : await (async () => {
              if (!preview || preview.fingerprint !== pixelPreviewFingerprint)
                throw new Error(
                  "Review the current local representative preview before requesting a plan.",
                );
              let outcomeExamples: readonly ProviderOutcomeExemplarV1[] = [];
              if (outcomeMemoryConsent) {
                try {
                  const ranked = await outcomeMemoryDatabase.current!.rankOutcomeExemplars(outcomeMemoryProfile);
                  outcomeExamples = providerOutcomeExemplarProjectionV1(
                    ranked.map(({ exemplar }) => exemplar),
                    outcomeMemoryProfile,
                  );
                } catch {
                  // Optional local memory must never prevent a normal reviewed plan.
                  outcomeExamples = [];
                }
              }
              const legacyRequest: ProjectIntentCompanionPlanRequest = {
                allowRemoteContent: true,
                goal: goal.trim(),
                images: [
                  {
                    dataUrl: preview.dataUrl,
                    gridApplied: true,
                    height: preview.height,
                    label: "Planning target",
                    role: "target",
                    width: preview.width,
                  },
                ],
                mode: "describe-goal",
                ...(outcomeExamples.length ? { outcomeExamples } : {}),
                planningProfile,
                project: {
                  id: context.project.id,
                  updatedAt: context.project.version,
                },
                representativeTargetId: context.representativeTargetId,
                selectedProjectRefIds: context.targets.map(
                  (target) => target.id,
                ),
                targets: [...context.targets],
                version: 1,
              };
              const { requestProjectIntentCompanionPlan } =
                await import("@/lib/automation/provider/projectIntentCompanion");
              const plan = await requestProjectIntentCompanionPlan(
                legacyRequest,
                {
                  signal: nextController.signal,
                  onActivity: (next) => {
                    if (
                      operation.current === nextOperation &&
                      !nextController.signal.aborted
                    )
                      (revisionBaseline ? setRevisionActivity : setActivity)(
                        (current) => {
                          const previous = current[current.length - 1];
                          return previous?.stage === next.stage &&
                            previous.round === next.round
                            ? current
                            : [...current, next];
                        },
                      );
                  },
                },
              );
              return { kind: "plan" as const, plan };
            })();
      if (operation.current !== nextOperation || nextController.signal.aborted)
        return;
      if (result.kind === "detail-review-required") {
        if (
          projectAnalysisPhase !== "overview" ||
          result.detailTokens.length < 1 ||
          result.detailTokens.length >
            PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_REVEALS
        )
          throw new Error(
            "GIMPshop Web stopped an invalid Project Analysis detail request.",
          );
        const detailBundle = await renderProjectVisualAnalysisBundle(
          projectAnalysisSelection!,
          {
            detailTokens: result.detailTokens,
            signal: nextController.signal,
          },
        );
        if (
          !detailBundle ||
          operation.current !== nextOperation ||
          nextController.signal.aborted
        )
          throw new Error(
            "GIMPshop Web could not prepare the exact requested detail views locally.",
          );
        setProjectAnalysisDetailsRequested(result.detailTokens);
        setProjectAnalysisPhase("reviewed-details");
        setProjectAnalysisPreview({
          bundle: detailBundle,
          fingerprint: projectAnalysisFingerprint,
        });
        setConsent(false);
        setConsentedProfile(null);
        setConsentedProjectAnalysisPhase(null);
        setError(
          "Detail Review Required. Review the exact detail views and grant fresh consent; the overview sheets and these displayed details will be sent in a new stateless request.",
        );
        return;
      }
      const artifact = result.plan;
      const issues = validateProjectIntentPlanForProject(project, artifact);
      if (issues.length) throw new Error(issues.join(" "));
      if (revisionBaseline) {
        const nextOrigin: ProjectIntentReviewOrigin = {
          kind: "generated-locally",
          requestedOutcome: goal.trim(),
        };
        const prepared = prepareProjectIntentPlanComparisonDraft({
          candidate: artifact,
          candidateOrigin: nextOrigin,
          current: revisionBaseline.plan,
          currentOrigin: revisionBaseline.origin,
          project,
        });
        if (!prepared.draft) {
          setError(
            "GIMPshop Web could not prepare a local comparison. The current plan was kept; review fresh consent before trying again.",
          );
          setConsent(false);
          setConsentedProfile(null);
          return;
        }
        setComparisonCandidate(artifact);
        setComparisonCandidateOrigin(nextOrigin);
        setComparisonDraft(prepared.draft);
        setCandidateReviewDownloadFeedback(null);
        setCandidateReviewCopyFeedback(null);
        setRevisionOpen(false);
        setConsent(false);
        setConsentedProfile(null);
        return;
      }
      clearTreatmentHandoff();
      const nextOrigin: ProjectIntentReviewOrigin = {
        kind: "generated-locally",
        requestedOutcome: goal.trim(),
      };
      beginReviewerAnnotations(artifact, nextOrigin);
      setPlanOrigin(nextOrigin);
      setPlan(artifact);
      setConsentedProfile(null);
    } catch (requestError) {
      if (
        operation.current === nextOperation &&
        !nextController.signal.aborted
      ) {
        const failure =
          requestError instanceof LocalPlanningFailureError
            ? requestError
            : localPlanningFailure("provider-unavailable");
        setPlanningFailure(failure);
        setTransfer((previous) =>
          fullProjectRequestTransferAfterPlanningFailure(
            transferBeforeAttempt,
            failure,
          ),
        );
        setError(null);
        if (revisionBaseline) {
          previewOperation.current += 1;
          setPreview(null);
          clearProjectAnalysis();
          setConsent(false);
          setConsentedProfile(null);
        }
      }
    } finally {
      if (
        operation.current === nextOperation &&
        controller.current === nextController
      ) {
        controller.current = null;
        setPlanning(false);
      }
    }
  };
  const importPlan = async (file: File | null, input: HTMLInputElement) => {
    let importOperation: number | null = null;
    let candidateOperation: number | null = null;
    try {
      if (!file) return;
      clearComparison();
      candidateOperation = comparisonOperation.current;
      fence();
      importOperation = operation.current;
      if (file.size > PROJECT_INTENT_PLAN_V1_MAX_BYTES)
        throw new Error(
          "Choose a Project Intent Plan JSON smaller than 256 KiB.",
        );
      const parsed = parseProjectIntentPlanV1Json(await file.text());
      if (
        !fullProjectRequestImportIsCurrent(importOperation, operation.current)
      )
        return;
      if (
        candidateOperation === null ||
        !fullProjectRequestComparisonIsCurrent(
          candidateOperation,
          comparisonOperation.current,
        )
      )
        return;
      const issues = parsed.plan
        ? validateProjectIntentPlanForProject(project, parsed.plan)
        : parsed.errors;
      if (!parsed.plan || issues.length) throw new Error(issues.join(" "));
      const nextOrigin: ProjectIntentReviewOrigin = { kind: "imported-plan" };
      if (plan && planOrigin) {
        const nextComparisonOperation = comparisonOperation.current;
        const prepared = prepareProjectIntentPlanComparisonDraft({
          candidate: parsed.plan,
          candidateOrigin: nextOrigin,
          current: plan,
          currentOrigin: planOrigin,
          project,
        });
        if (
          !fullProjectRequestComparisonIsCurrent(
            nextComparisonOperation,
            comparisonOperation.current,
          )
        )
          return;
        if (!prepared.draft) {
          setImportError(
            "GIMPshop Web could not prepare a local plan comparison.",
          );
          return;
        }
        setComparisonCandidate(parsed.plan);
        setComparisonCandidateOrigin(nextOrigin);
        setComparisonDraft(prepared.draft);
        setCandidateReviewDownloadFeedback(null);
        setCandidateReviewCopyFeedback(null);
        setComparisonFeedback(null);
        setImportError(null);
        return;
      }
      clearTreatmentHandoff();
      beginReviewerAnnotations(parsed.plan, nextOrigin);
      setPlanOrigin(nextOrigin);
      setPlan(parsed.plan);
      setReviewSummaryFeedback(null);
      setError(null);
      setImportError(null);
      setPlanningFailure(null);
      setActivity([]);
    } catch (nextImportError) {
      if (
        importOperation === null ||
        fullProjectRequestImportIsCurrent(importOperation, operation.current)
      )
        setImportError(
          plan
            ? "The candidate plan could not be reviewed. The current plan was kept. Check the file and import it again."
            : "The Project Intent Plan could not be imported. Check the file and import it again.",
        );
    } finally {
      input.value = "";
    }
  };
  const lanes = plan ? projectIntentReviewLanes(plan) : null;
  const treatmentHandoffEligible = useMemo(
    () => fullProjectRequestTreatmentHandoffEligible(project, plan, planOrigin),
    [plan, planOrigin, project],
  );
  const treatmentHandoffProposalSplit = treatmentHandoffDraft
    ? fullProjectRequestTreatmentHandoffProposalSplit(
        lanes?.oneTimeReview.length ?? 0,
        lanes?.planningOnlyReads.length ?? 0,
        treatmentHandoffDraft.laneCounts.oneOffActions,
        treatmentHandoffDraft.laneCounts.planningOnlyReads,
      )
    : null;
  const reviewerSessionCurrent = fullProjectRequestReviewerSessionIsCurrent(
    reviewerSession,
    plan,
    planOrigin,
  );
  const reviewerDecisionSummary =
    projectIntentReviewerDecisionSummary(reviewerSession);
  const reviewerUnreviewedCount = reviewerSessionCurrent
    ? (reviewerDecisionSummary?.dispositionCounts.unreviewed ?? 0)
    : 0;
  const reviewSummary = fullProjectRequestSafeReviewSummary(
    plan,
    planOrigin,
    reviewerSession,
  );
  const reviewerNotesInvalid = Object.keys(reviewerNoteErrors).length > 0;
  const reviewedRepresentative = plan
    ? (targets.find((target) => target.id === plan.representativeTargetId) ??
      null)
    : null;
  const capabilityDescriptions = useMemo(
    () =>
      new Map(
        capabilityIndex.map((capability) => [
          capability.toolName,
          capability.description,
        ]),
      ),
    [capabilityIndex],
  );
  const download = () => {
    if (!plan) return;
    const issues = validateProjectIntentPlanForProject(project, plan);
    if (issues.length) {
      setPlan(null);
      setPlanOrigin(null);
      clearTreatmentHandoff();
      clearReviewerAnnotations();
      clearComparison();
      setReviewSummaryFeedback(null);
      setError(issues.join(" "));
      return;
    }
    saveTextFile(
      projectIntentPlanFilename(project.name),
      serializeProjectIntentPlanV1(plan),
      "application/json;charset=utf-8",
    );
  };
  const useReviewSummary = async (kind: ReviewSummaryPendingKind) => {
    if (!plan || !planOrigin || !reviewerSession || reviewerNotesInvalid)
      return;
    const issues = validateProjectIntentPlanForProject(project, plan);
    if (issues.length) {
      setPlan(null);
      setPlanOrigin(null);
      clearTreatmentHandoff();
      clearReviewerAnnotations();
      clearComparison();
      setError(
        "This project changed. Review the current project before exporting a local review summary.",
      );
      return;
    }
    const nextAction = reviewSummaryAction.current + 1;
    reviewSummaryAction.current = nextAction;
    setReviewSummaryPending(kind);
    setReviewSummaryFeedback(null);
    await Promise.resolve();
    let text: string | null = null;
    try {
      const current = projectIntentReviewSummary(
        plan,
        planOrigin,
        reviewerSession,
      );
      text = serializeProjectIntentReviewSummary(current);
    } catch {
      text = null;
    }
    if (
      !fullProjectRequestReviewSummaryActionIsCurrent(
        nextAction,
        reviewSummaryAction.current,
      )
    )
      return;
    if (!text) {
      setReviewSummaryPending(null);
      setReviewSummaryFeedback(
        "GIMPshop Web could not prepare the local review summary.",
      );
      return;
    }
    try {
      if (kind === "copying") await navigator.clipboard.writeText(text);
      else
        saveTextFile(
          PROJECT_INTENT_REVIEW_SUMMARY_FILENAME,
          text,
          "text/markdown;charset=utf-8",
        );
      if (
        !fullProjectRequestReviewSummaryActionIsCurrent(
          nextAction,
          reviewSummaryAction.current,
        )
      )
        return;
      setReviewSummaryFeedback(
        kind === "copying"
          ? "Review summary copied locally."
          : "Review summary download started locally.",
      );
    } catch {
      if (
        !fullProjectRequestReviewSummaryActionIsCurrent(
          nextAction,
          reviewSummaryAction.current,
        )
      )
        return;
      setReviewSummaryFeedback(
        kind === "copying"
          ? "GIMPshop Web could not copy the local review summary."
          : "GIMPshop Web could not create the local review summary.",
      );
    } finally {
      if (
        fullProjectRequestReviewSummaryActionIsCurrent(
          nextAction,
          reviewSummaryAction.current,
        )
      )
        setReviewSummaryPending(null);
    }
  };
  const reviewerBinding = reviewerSession
    ? {
        origin: { kind: reviewerSession.origin },
        planFingerprint: reviewerSession.planFingerprint,
        sessionId: reviewerSession.sessionId,
      }
    : null;
  const invalidateReviewSummaryForAnnotationEdit = () => {
    reviewSummaryAction.current = fullProjectRequestReviewSummaryEditToken(
      reviewSummaryAction.current,
    );
    setReviewSummaryPending(null);
    setReviewSummaryFeedback(null);
  };
  const setReviewerDisposition = (
    subject: ProjectIntentReviewerSubject,
    disposition: ProjectIntentReviewerDisposition,
  ) => {
    invalidateReviewSummaryForAnnotationEdit();
    if (!reviewerSession || !reviewerBinding) return;
    setReviewerSession(
      updateProjectIntentReviewerDisposition(
        reviewerSession,
        reviewerBinding,
        subject.key,
        disposition,
      ),
    );
  };
  const focusNextUnreviewedReviewerSubject = () => {
    if (!reviewerSessionCurrent || reviewerUnreviewedCount === 0) return;
    const nextKey = projectIntentNextUnreviewedSubjectKey(
      reviewerSession,
      reviewerFocusCursor.current,
    );
    if (!nextKey) return;
    const target = reviewerSubjectRefs.current.get(nextKey);
    if (!target) {
      setReviewerNextFeedback(PROJECT_INTENT_REVIEWER_NEXT_UNAVAILABLE_COPY);
      return;
    }
    reviewerFocusCursor.current = nextKey;
    setReviewerNextFeedback(null);
    target.focus({ preventScroll: true });
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({
      behavior: fullProjectRequestReviewerNextScrollBehavior(reducedMotion),
      block: "nearest",
    });
  };
  const setReviewerNoteDraft = (
    subject: ProjectIntentReviewerSubject,
    note: string,
  ) => {
    invalidateReviewSummaryForAnnotationEdit();
    setReviewerNoteDrafts((current) => ({ ...current, [subject.key]: note }));
    if (!reviewerSession || !reviewerBinding) return;
    const result = updateProjectIntentReviewerNote(
      reviewerSession,
      reviewerBinding,
      subject.key,
      note,
    );
    if (!result) return;
    if (result.kind === "saved") {
      setReviewerSession(result.session);
      setReviewerNoteErrors((current) => {
        const { [subject.key]: _cleared, ...next } = current;
        return next;
      });
    } else {
      setReviewerNoteErrors((current) => ({
        ...current,
        [subject.key]: fullProjectRequestReviewerNoteRecoveryCopy(
          result.message,
        ),
      }));
    }
  };
  const reviewerSubjectDetail = (
    subject: ProjectIntentReviewerSubject,
  ): string => {
    if (!plan) return "{}";
    if (subject.lane === "replayable-batch-step")
      return JSON.stringify(
        plan.replayableBatch?.recipe.steps[subject.stepIndex ?? -1] ?? {},
        null,
        2,
      );
    if (subject.lane === "capability-gap")
      return JSON.stringify(
        plan.capabilityGaps.find((gap) => gap.id === subject.id) ?? {},
        null,
        2,
      );
    const action = plan.oneOffActions.find((item) => item.id === subject.id);
    return JSON.stringify(
      action
        ? { arguments: action.arguments, classification: action.classification }
        : {},
      null,
      2,
    );
  };
  const keepCurrentComparison = () => {
    const revisionComparison =
      comparisonCandidateOrigin?.kind === "generated-locally";
    operation.current += 1;
    clearComparison();
    setComparisonFeedback({
      kind: "status",
      message:
        "Plan comparison dismissed. The current plan remains in local review.",
    });
    requestAnimationFrame(() =>
      (revisionComparison
        ? reviseButtonRef
        : importAnotherPlanRef
      ).current?.focus(),
    );
  };
  const rejectStaleComparisonSummary = () => {
    const revisionComparison =
      comparisonCandidateOrigin?.kind === "generated-locally";
    clearComparison();
    setComparisonFeedback({
      kind: "failure",
      message: fullProjectRequestComparisonSummaryUnavailableCopy(),
    });
    requestAnimationFrame(() =>
      (revisionComparison
        ? reviseButtonRef
        : importAnotherPlanRef
      ).current?.focus(),
    );
  };
  const useComparisonSummary = async (kind: "copying" | "downloading") => {
    if (
      !plan ||
      !planOrigin ||
      !comparisonCandidate ||
      !comparisonCandidateOrigin ||
      !comparisonDraft
    ) {
      rejectStaleComparisonSummary();
      return;
    }
    const nextOperation = comparisonOperation.current + 1;
    comparisonOperation.current = nextOperation;
    const text = serializeProjectIntentPlanComparisonSummary(comparisonDraft, {
      candidate: comparisonCandidate,
      candidateOrigin: comparisonCandidateOrigin,
      current: plan,
      currentOrigin: planOrigin,
      project,
    });
    if (!text) {
      if (
        fullProjectRequestComparisonIsCurrent(
          nextOperation,
          comparisonOperation.current,
        )
      )
        rejectStaleComparisonSummary();
      return;
    }
    try {
      if (kind === "copying") await navigator.clipboard.writeText(text);
      else
        saveTextFile(
          PROJECT_INTENT_PLAN_COMPARISON_SUMMARY_FILENAME,
          text,
          "text/markdown;charset=utf-8",
        );
      if (
        !fullProjectRequestComparisonIsCurrent(
          nextOperation,
          comparisonOperation.current,
        )
      )
        return;
      setComparisonFeedback({
        kind: "status",
        message: fullProjectRequestComparisonSummarySuccessCopy(kind),
      });
    } catch {
      if (
        !fullProjectRequestComparisonIsCurrent(
          nextOperation,
          comparisonOperation.current,
        )
      )
        return;
      setComparisonFeedback({
        kind: "failure",
        message: fullProjectRequestComparisonSummaryFailureCopy(kind),
      });
    }
  };
  const replaceCurrentComparison = () => {
    const revisionComparison =
      comparisonCandidateOrigin?.kind === "generated-locally";
    operation.current += 1;
    if (
      !plan ||
      !planOrigin ||
      !comparisonCandidate ||
      !comparisonCandidateOrigin ||
      !comparisonDraft
    )
      return;
    const validation = validateProjectIntentPlanReplacementDraft(
      comparisonDraft,
      {
        candidate: comparisonCandidate,
        candidateOrigin: comparisonCandidateOrigin,
        current: plan,
        currentOrigin: planOrigin,
        project,
      },
    );
    if (!validation.candidate || !validation.origin) {
      clearComparison();
      setComparisonFeedback({
        kind: "failure",
        message:
          "This local plan comparison is no longer current. The current plan was kept; stage a fresh candidate to review it.",
      });
      requestAnimationFrame(() =>
        (revisionComparison
          ? reviseButtonRef
          : importAnotherPlanRef
        ).current?.focus(),
      );
      return;
    }
    const nextOrigin: ProjectIntentReviewOrigin =
      validation.origin.kind === "imported-plan"
        ? { kind: "imported-plan" }
        : {
            kind: "generated-locally",
            requestedOutcome: validation.origin.requestedOutcome,
          };
    clearTreatmentHandoff();
    clearReviewerAnnotations();
    setReviewSummaryFeedback(null);
    setActivity([]);
    beginReviewerAnnotations(validation.candidate, nextOrigin);
    setPlanOrigin(nextOrigin);
    setPlan(validation.candidate);
    clearComparison();
  };
  const candidateReviewValidation = () => {
    if (
      !plan ||
      !planOrigin ||
      !comparisonCandidate ||
      !comparisonCandidateOrigin ||
      !comparisonDraft
    )
      return null;
    const validation = validateProjectIntentPlanReplacementDraft(
      comparisonDraft,
      {
        candidate: comparisonCandidate,
        candidateOrigin: comparisonCandidateOrigin,
        current: plan,
        currentOrigin: planOrigin,
        project,
      },
    );
    return validation.candidate && validation.origin ? validation : null;
  };
  const rejectStaleCandidateReview = () => {
    const revisionComparison =
      comparisonCandidateOrigin?.kind === "generated-locally";
    clearComparison();
    setComparisonFeedback({
      kind: "failure",
      message: fullProjectRequestCandidateReviewUnavailableCopy(),
    });
    requestAnimationFrame(() =>
      (revisionComparison
        ? reviseButtonRef
        : importAnotherPlanRef
      ).current?.focus(),
    );
  };
  const openCandidateReview = () => {
    if (!candidateReviewValidation()) {
      rejectStaleCandidateReview();
      return;
    }
    candidateReviewCopyOperation.current += 1;
    setCandidateReviewDownloadFeedback(null);
    setCandidateReviewCopyFeedback(null);
    setCandidateReviewOpen(true);
  };
  const closeCandidateReview = (open: boolean) => {
    setCandidateReviewOpen(open);
    if (!open) {
      candidateReviewCopyOperation.current += 1;
      setCandidateReviewCopyFeedback(null);
      requestAnimationFrame(() => candidateReviewButtonRef.current?.focus());
    }
  };
  const handleCandidateReviewExactJsonVisibilityChange = () => {
    candidateReviewCopyOperation.current += 1;
    setCandidateReviewCopyFeedback(null);
  };
  const downloadCandidateReview = () => {
    const validation = candidateReviewValidation();
    if (!validation?.candidate) {
      rejectStaleCandidateReview();
      return;
    }
    try {
      saveTextFile(
        PROJECT_INTENT_CANDIDATE_REVIEW_FILENAME,
        fullProjectRequestCandidateReviewCanonicalJson(validation.candidate),
        "application/json;charset=utf-8",
      );
      setCandidateReviewDownloadFeedback({
        kind: "status",
        message: fullProjectRequestCandidateReviewDownloadSuccessCopy(),
      });
    } catch {
      setCandidateReviewDownloadFeedback({
        kind: "failure",
        message: fullProjectRequestCandidateReviewDownloadFailureCopy(),
      });
    }
  };
  const copyCandidateReview = async () => {
    const nextOperation = candidateReviewCopyOperation.current + 1;
    candidateReviewCopyOperation.current = nextOperation;
    const copyProjectFingerprint = projectFingerprint;
    setCandidateReviewCopyFeedback(null);
    const validation = candidateReviewValidation();
    if (!validation?.candidate) {
      if (
        fullProjectRequestCandidateReviewCopyIsCurrent(
          nextOperation,
          candidateReviewCopyOperation.current,
        )
      )
        rejectStaleCandidateReview();
      return;
    }
    const canonicalJson = fullProjectRequestCandidateReviewCanonicalJson(
      validation.candidate,
    );
    try {
      await navigator.clipboard.writeText(canonicalJson);
      if (
        !fullProjectRequestCandidateReviewCopyIsCurrent(
          nextOperation,
          candidateReviewCopyOperation.current,
        ) ||
        copyProjectFingerprint !== candidateReviewCopyProjectFingerprint.current
      )
        return;
      setCandidateReviewCopyFeedback({
        kind: "status",
        message: fullProjectRequestCandidateReviewCopySuccessCopy(),
      });
    } catch {
      if (
        !fullProjectRequestCandidateReviewCopyIsCurrent(
          nextOperation,
          candidateReviewCopyOperation.current,
        ) ||
        copyProjectFingerprint !== candidateReviewCopyProjectFingerprint.current
      )
        return;
      setCandidateReviewCopyFeedback({
        kind: "failure",
        message: fullProjectRequestCandidateReviewCopyFailureCopy(),
      });
    }
  };
  const candidateReviewData = useMemo(() => {
    if (
      !comparisonCandidate ||
      !comparisonCandidateOrigin ||
      !comparisonDraft ||
      comparisonDraft.overall !== "changed"
    )
      return null;
    const lanes = projectIntentReviewLanes(comparisonCandidate);
    const sourceLabel: ProjectIntentCandidateReviewSource =
      comparisonCandidateOrigin.kind === "generated-locally"
        ? "Local Companion Proposal"
        : "Imported Plan";
    return {
      canonicalJson:
        fullProjectRequestCandidateReviewCanonicalJson(comparisonCandidate),
      capabilityGapCount: comparisonCandidate.capabilityGaps.length,
      fingerprint: comparisonCandidate.planFingerprint,
      oneTimeCount: lanes.oneTimeReview.length,
      planningOnlyCount: lanes.planningOnlyReads.length,
      replayableStepLabels:
        comparisonCandidate.replayableBatch?.recipe.steps.map(
          projectIntentSafeStepLabel,
        ) ?? [],
      representativeTitle:
        targets.find(
          (target) => target.id === comparisonCandidate.representativeTargetId,
        )?.title ?? null,
      requestedOutcome:
        comparisonCandidateOrigin.kind === "generated-locally"
          ? comparisonCandidateOrigin.requestedOutcome
          : null,
      sourceLabel,
      targetCount: comparisonCandidate.targets.length,
    };
  }, [
    comparisonCandidate,
    comparisonCandidateOrigin,
    comparisonDraft,
    targets,
  ]);
  const prepareTreatmentHandoff = async () => {
    if (!treatmentHandoffEligible || !plan || !planOrigin) return;
    const nextAction = treatmentHandoffAction.current + 1;
    treatmentHandoffAction.current = nextAction;
    setTreatmentHandoffPending("preparing");
    setTreatmentHandoffFeedback(null);
    await Promise.resolve();
    const prepared = prepareProjectIntentTreatmentHandoffReviewDraft(
      project,
      plan,
      planOrigin,
    );
    if (
      !fullProjectRequestTreatmentHandoffActionIsCurrent(
        nextAction,
        treatmentHandoffAction.current,
      )
    )
      return;
    setTreatmentHandoffPending(null);
    if (!prepared.draft) {
      setTreatmentHandoffDraft(null);
      setTreatmentHandoffFeedback({
        kind: "failure",
        message: fullProjectRequestTreatmentHandoffPreparationFailureCopy(),
      });
      return;
    }
    setTreatmentHandoffDraft(prepared.draft);
    focusTreatmentHandoffCopy.current = true;
    setTreatmentHandoffFeedback({
      kind: "success",
      message: "Local AI Treatment handoff prepared.",
    });
  };
  const useTreatmentHandoff = async (
    kind: Extract<TreatmentHandoffPendingKind, "copying" | "downloading">,
  ) => {
    if (!treatmentHandoffDraft || !plan || !planOrigin) return;
    const nextAction = treatmentHandoffAction.current + 1;
    treatmentHandoffAction.current = nextAction;
    setTreatmentHandoffPending(kind);
    setTreatmentHandoffFeedback(null);
    await Promise.resolve();
    const validated = validateProjectIntentTreatmentHandoffReviewDraft(
      treatmentHandoffDraft,
      project,
      plan,
      planOrigin,
    );
    if (
      !fullProjectRequestTreatmentHandoffActionIsCurrent(
        nextAction,
        treatmentHandoffAction.current,
      )
    )
      return;
    if (!validated.canonicalText) {
      setTreatmentHandoffDraft(null);
      setTreatmentHandoffPending(null);
      setTreatmentHandoffFeedback({
        kind: "failure",
        message: "Project Intent treatment import is unavailable.",
      });
      return;
    }
    try {
      if (kind === "copying") {
        await navigator.clipboard.writeText(validated.canonicalText);
      } else {
        saveTextFile(
          PROJECT_INTENT_TREATMENT_HANDOFF_FILENAME,
          validated.canonicalText,
          "application/json;charset=utf-8",
        );
      }
      if (
        !fullProjectRequestTreatmentHandoffActionIsCurrent(
          nextAction,
          treatmentHandoffAction.current,
        )
      )
        return;
      setTreatmentHandoffFeedback({
        kind: "success",
        message:
          kind === "copying"
            ? "AI Treatment handoff copied locally."
            : "AI Treatment handoff download started locally.",
      });
    } catch {
      if (
        !fullProjectRequestTreatmentHandoffActionIsCurrent(
          nextAction,
          treatmentHandoffAction.current,
        )
      )
        return;
      setTreatmentHandoffFeedback({
        kind: "failure",
        message:
          kind === "copying"
            ? "GIMPshop Web could not copy the local AI Treatment handoff."
            : "GIMPshop Web could not create the local AI Treatment handoff.",
      });
    } finally {
      if (
        fullProjectRequestTreatmentHandoffActionIsCurrent(
          nextAction,
          treatmentHandoffAction.current,
        )
      )
        setTreatmentHandoffPending(null);
    }
  };
  const reviewTreatmentHandoff = async () => {
    if (
      !treatmentHandoffDraft ||
      !plan ||
      !planOrigin ||
      !onReviewInAiTreatment
    )
      return;
    const nextAction = treatmentHandoffAction.current + 1;
    treatmentHandoffAction.current = nextAction;
    setTreatmentHandoffPending("reviewing");
    setTreatmentHandoffFeedback(null);
    await Promise.resolve();
    const validated = validateProjectIntentTreatmentHandoffReviewDraft(
      treatmentHandoffDraft,
      project,
      plan,
      planOrigin,
    );
    if (
      !fullProjectRequestTreatmentHandoffActionIsCurrent(
        nextAction,
        treatmentHandoffAction.current,
      )
    )
      return;
    if (!validated.canonicalText) {
      setTreatmentHandoffDraft(null);
      setTreatmentHandoffPending(null);
      setTreatmentHandoffFeedback({
        kind: "failure",
        message:
          "GIMPshop Web could not verify the local AI Treatment handoff.",
      });
      return;
    }
    try {
      await onReviewInAiTreatment(validated.canonicalText);
      if (
        !fullProjectRequestTreatmentHandoffActionIsCurrent(
          nextAction,
          treatmentHandoffAction.current,
        )
      )
        return;
      setTreatmentHandoffFeedback({
        kind: "success",
        message: "Local AI Treatment review requested.",
      });
    } catch {
      if (
        !fullProjectRequestTreatmentHandoffActionIsCurrent(
          nextAction,
          treatmentHandoffAction.current,
        )
      )
        return;
      setTreatmentHandoffFeedback({
        kind: "failure",
        message: "Project Intent treatment import is unavailable.",
      });
    } finally {
      if (
        fullProjectRequestTreatmentHandoffActionIsCurrent(
          nextAction,
          treatmentHandoffAction.current,
        )
      )
        setTreatmentHandoffPending(null);
    }
  };

  if (!isDevelopment && !plan)
    return (
      <section
        aria-labelledby="full-project-request-title"
        className="space-y-5"
        data-full-project-request="true"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              className="rounded text-base font-semibold focus:ring-2 focus:ring-accent"
              id="full-project-request-title"
              ref={headingRef}
              tabIndex={-1}
            >
              Review an Existing Project Intent Plan
            </h2>
            <p className="mt-1 text-[12px] leading-5 text-secondary">
              This static build reviews portable Project Intent Plan JSON only.
              It has no provider endpoint, provider key, or plan-creation
              controls.
            </p>
          </div>
          <button
            className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover"
            onClick={onBack}
            type="button"
          >
            Back
          </button>
        </div>
        <section className="rounded border border-border bg-panel-raised p-4 text-[12px]">
          <h3 className="font-medium">Import a Project Intent Plan</h3>
          <p className="mt-1 text-secondary">
            Choose a locally saved plan to review its current project bindings
            and planning-only scope.
          </p>
          <label className="focus-ring-within mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded bg-accent px-3 font-medium text-bg-input">
            <Upload aria-hidden="true" className="h-4 w-4" />
            Import Plan JSON
            <input
              accept="application/json,.json"
              className="sr-only"
              onChange={(event) =>
                void importPlan(
                  event.target.files?.[0] ?? null,
                  event.currentTarget,
                )
              }
              type="file"
            />
          </label>
        </section>
        {error || importError ? (
          <p
            className="rounded border border-danger/60 bg-danger/10 p-3 text-[12px]"
            ref={errorRef}
            role="alert"
            tabIndex={-1}
          >
            {error ?? importError}
          </p>
        ) : null}
      </section>
    );

  return (
    <section
      aria-labelledby="full-project-request-title"
      className="space-y-5"
      data-full-project-request="true"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            className="rounded text-base font-semibold focus:ring-2 focus:ring-accent"
            id="full-project-request-title"
            ref={headingRef}
            tabIndex={-1}
          >
            {revisionOpen ? "Revise Current Plan" : "Full Project Request"}
          </h2>
          <p className="mt-1 text-[12px] leading-5 text-secondary">
            {revisionOpen
              ? "Prepare one revised proposal against the retained current comparison baseline. It remains unverified and not approved."
              : "Create and review a broad project plan. Nothing was edited. Future execution requires a separate current-state, schema, consent, and canary review."}
          </p>
        </div>
        <button
          className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          disabled={!fullProjectRequestCanLeave(planning)}
          onClick={onBack}
          type="button"
        >
          Back
        </button>
      </div>
      {!plan || revisionOpen ? (
        <>
          {revisionOpen ? (
            <section
              className="rounded border border-accent/30 bg-accent/10 p-3 text-[12px]"
              aria-live="polite"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="font-medium">Current Baseline</h3>
                <span className="rounded border border-border bg-panel px-2 py-0.5 text-[10px] text-secondary">
                  Stored Locally
                </span>
                <span className="rounded border border-border bg-panel px-2 py-0.5 text-[10px] text-secondary">
                  Review Only
                </span>
                <span className="rounded border border-yellow-500/40 bg-yellow-500/10 px-2 py-0.5 text-[10px] text-yellow-200">
                  Unverified Proposal
                </span>
              </div>
              <p
                className="mt-2 text-secondary"
                id="full-project-revision-baseline"
              >
                {PROJECT_INTENT_REVISION_BASELINE_COPY}
              </p>
              <p className="mt-2 text-[11px] text-secondary">
                Source:{" "}
                {fullProjectRequestRevisionBaselineSourceLabel(planOrigin)}.
              </p>
              <details className="mt-2 rounded border border-border bg-panel p-2 text-[11px] text-secondary">
                <summary className="focus-ring min-h-11 cursor-pointer py-2">
                  Show retained baseline details
                </summary>
                <p className="mt-1">
                  {projectIntentReviewerDecisionSummary(reviewerSession)
                    ?.assessedCount ?? 0}{" "}
                  of{" "}
                  {projectIntentReviewerDecisionSummary(reviewerSession)
                    ?.totalCount ?? 0}{" "}
                  review items assessed ·{" "}
                  {treatmentHandoffDraft
                    ? "AI Treatment handoff prepared"
                    : "No AI Treatment handoff prepared"}
                  .
                </p>
                <p className="mt-1">
                  {planOrigin?.kind === "generated-locally"
                    ? "The original requested outcome seeded this revision."
                    : "Imported plans do not retain the original request, so this revision starts with an empty goal."}
                </p>
              </details>
              {!planning ? (
                <button
                  className="focus-ring mt-2 min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover"
                  onClick={() => {
                    setRevisionOpen(false);
                    requestAnimationFrame(() =>
                      reviseButtonRef.current?.focus(),
                    );
                  }}
                  type="button"
                >
                  Return to Current Plan
                </button>
              ) : null}
              {modelActivityPanel(
                revisionActivity,
                true,
                "Revision Model Activity",
              )}
            </section>
          ) : null}
          <label
            className="block text-[12px] font-medium"
            htmlFor="full-project-goal"
          >
            {revisionOpen
              ? "What should change in this retained plan?"
              : "What do you want across this project?"}
            <textarea
              aria-describedby={
                revisionOpen
                  ? !goalSafety.safe
                    ? "full-project-revision-baseline full-project-goal-safety"
                    : "full-project-revision-baseline"
                  : !goalSafety.safe
                    ? "full-project-goal-safety"
                    : undefined
              }
              className="focus-ring mt-2 min-h-32 w-full rounded border border-border bg-input p-3 text-[13px] font-normal"
              id="full-project-goal"
              maxLength={12000}
              onChange={(event) => {
                setGoal(event.target.value);
                invalidateForPlanningForm("goal");
              }}
              placeholder={
                revisionOpen
                  ? "Describe the revision, constraints, and what needs review. Imported plans do not retain the original request."
                  : "Describe the outcome, constraints, priority, and what needs review."
              }
              ref={revisionOpen ? revisionGoalRef : undefined}
              value={goal}
            />
          </label>
          {!goalSafety.safe ? (
            <p
              className="rounded border border-danger/60 bg-danger/10 p-3 text-[12px] leading-5 text-primary"
              id="full-project-goal-safety"
              role="status"
            >
              {goalSafety.message} This stays local and was not sent. GIMPshop
              Web does not redact planning goals; remove it before provider
              consent.
            </p>
          ) : null}
          {goal.trim() && !revisionOpen ? (
            <section aria-label="Saved Procedure Skill Reuse" className="space-y-3 rounded border border-border bg-panel-raised p-3 text-[12px]">
              <div>
                <h3 className="font-medium">Reuse a Saved Procedure Skill</h3>
                <p className="mt-1 text-[11px] text-secondary">Optional local advice. Up to three verified local skills are ranked from this goal on-device. Selecting one does not send anything or restore a binding, preview, consent, lease, or execution authority.</p>
              </div>
              {retrievedProcedureSkills.length ? (
                <fieldset className="space-y-2">
                  <legend className="text-[11px] text-secondary">Choose exactly one local skill before asking for parameter suggestions</legend>
                  {retrievedProcedureSkills.map((candidate) => {
                    const key = `${candidate.skill.skillId}:${candidate.skill.version}`;
                    return <label key={key} className="flex cursor-pointer items-start gap-2 rounded border border-border bg-input p-2 hover:bg-hover">
                      <input aria-label={`Use saved skill ${candidate.skill.skillId} version ${candidate.skill.version}`} checked={selectedProcedureSkillKey === key} name="saved-procedure-skill" onChange={() => { setSelectedProcedureSkillKey(key); setProcedureSkillAdvice(null); setProcedureSkillFeedback(null); }} type="radio" value={key} />
                      <span><span className="font-medium text-primary">{candidate.skill.skillId}</span>{` · version ${candidate.skill.version}`}<span className="mt-1 block text-[11px] text-secondary">{candidate.summary.operationClasses.join(", ") || "closed local operations"} · up to {candidate.summary.worstCase.mutations} mutation{candidate.summary.worstCase.mutations === 1 ? "" : "s"} · {candidate.summary.parameters.length} bounded scalar parameter{candidate.summary.parameters.length === 1 ? "" : "s"}</span></span>
                    </label>;
                  })}
                </fieldset>
              ) : <p className="text-[11px] text-secondary">No verified saved Procedure Skills match this local goal yet. Normal Project Intent planning remains available.</p>}
              {selectedProcedureSkill ? <div className="space-y-2 rounded border border-border bg-input p-2 text-[11px] text-secondary">
                <p className="font-medium text-primary">Local bounded scalar assignments</p>
                {selectedProcedureSkill.skill.parameters.map((slot, index) => {
                  const assignment = procedureSkillAssignments[index];
                  if (!assignment) return null;
                  const label = `${slot.label} (${slot.field})`;
                  return <label key={slot.key} className="flex items-center justify-between gap-2"><span>{slot.valueType === "basis-points" ? `${slot.label} (%)` : label}</span>{slot.valueType === "boolean" ? <input aria-label={label} checked={assignment.value === true} onChange={(event) => updateProcedureSkillAssignment(slot.key, event.currentTarget.checked)} type="checkbox" /> : slot.valueType === "basis-points" ? <span className="flex items-center gap-1"><input aria-label={`${slot.label} (%)`} className="min-h-11 w-24 rounded border border-border bg-panel px-2 py-1" max={100} min={0} onChange={(event) => updateProcedureSkillAssignment(slot.key, Math.max(0, Math.min(10_000, Math.round(Number(event.currentTarget.value) * 100))))} step={0.01} type="number" value={typeof assignment.value === "number" ? assignment.value / 100 : 0} /><span aria-hidden="true">%</span></span> : <select aria-label={label} className="min-h-11 rounded border border-border bg-panel px-2 py-1" onChange={(event) => updateProcedureSkillAssignment(slot.key, event.currentTarget.value)} value={typeof assignment.value === "string" ? assignment.value : "normal"}>{AGENT_LAYER_BLEND_MODE_IDS.map((blendMode) => <option key={blendMode} value={blendMode}>{blendMode}</option>)}</select>}</label>;
                })}
                <p>These values stay local unless you explicitly request development-only parameter suggestions below.</p>
              </div> : null}
              <div className="flex flex-wrap gap-2">
                {isDevelopment ? <button aria-describedby={procedureSkillAdviceBlockedReason ? "procedure-skill-advice-remedy" : undefined} className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover disabled:opacity-45" disabled={procedureSkillAdviceBusy || procedureSkillAdviceBlockedReason !== null} onClick={() => void requestProcedureSkillAdvice()} type="button">{procedureSkillAdviceBusy ? "Getting Suggestions…" : "Ask Local Companion for Parameter Suggestions"}</button> : <p className="text-[11px] text-secondary">Offline/static build: local scalar editing and fresh review are available; Local Companion suggestions are not included.</p>}
                <button className="focus-ring min-h-11 rounded bg-[var(--accent-muted)] px-3 text-[12px] hover:bg-hover disabled:opacity-45" disabled={!selectedProcedureSkill || procedureSkillAssignments.length !== selectedProcedureSkill.skill.parameters.length} onClick={() => void loadSelectedProcedureSkillForReview()} type="button">Load for Fresh Reviewed Procedure</button>
              </div>
              {isDevelopment && procedureSkillAdviceBlockedReason ? <p className="text-[11px] text-secondary" id="procedure-skill-advice-remedy" role="status">{procedureSkillAdviceBlockedReason} {!visualPreviewReady ? <button className="focus-ring ml-1 min-h-11 rounded border border-border px-2" onClick={() => previewSectionRef.current?.focus()} type="button">Review Planning Preview</button> : null}</p> : null}
              {procedureSkillAdvice?.applicability === "applicable" ? <p className="text-[11px] text-secondary">Local Companion suggestions are reflected in the editable local values above. Loading restarts admission from the exact immutable local artifact and cannot execute automatically.</p> : null}
              {procedureSkillFeedback ? <p role="status" aria-live="polite" className="text-[11px] text-secondary">{procedureSkillFeedback}</p> : null}
            </section>
          ) : null}
          {isDevelopment ? (
            <fieldset className="rounded border border-border bg-input p-3">
              <legend className="px-1 text-[12px] font-medium">
                Planning Route
              </legend>
              <p className="text-[11px] text-muted">
                Choose a locally advertised planning budget before preparing the
                preview.
              </p>
              <div
                className="mt-2 grid gap-2 sm:grid-cols-2"
                role="radiogroup"
                aria-label="Planning route"
              >
                {availableProfiles.map((profile) => {
                  const route = resolveGeminiPlanningProfile(profile);
                  return (
                    <label
                      className="flex min-h-11 cursor-pointer items-start gap-2 rounded border border-border p-3 text-[12px] hover:bg-hover"
                      key={profile}
                    >
                      <input
                        checked={planningProfile === profile}
                        name="full-project-planning-route"
                        onChange={() => {
                          setPlanningProfile(profile);
                          invalidateForPlanningForm("profile");
                        }}
                        type="radio"
                        value={profile}
                      />
                      <span>
                        <span className="font-medium">
                          {profile === "fast" ? "Fast" : "Detailed"}
                        </span>
                        <span className="mt-1 block text-[11px] text-secondary">
                          {route.model} · {route.thinkingLevel} thinking · up to{" "}
                          {route.maxRounds} provider rounds ·{" "}
                          {route.maxOutputTokens.toLocaleString()} output tokens
                          per round
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              {availableProfiles.length === 0 ? (
                <p className="mt-2 text-[11px] text-secondary">
                  Check the Local Gemini companion to see its available planning
                  routes.
                </p>
              ) : null}
            </fieldset>
          ) : null}
          <fieldset className="rounded border border-border bg-input p-3">
            <legend className="px-1 text-[12px] font-medium">
              Eligible targets in project order
            </legend>
            <p className="text-[11px] text-muted">
              {selectedIds.length} selected of {targets.length} eligible.
            </p>
            <label
              className="mt-2 block text-[11px] text-secondary"
              htmlFor="full-project-target-search"
            >
              Find a target
            </label>
            <input
              className="focus-ring mt-1 min-h-11 w-full rounded border border-border bg-panel px-3 text-[12px]"
              id="full-project-target-search"
              onChange={(event) => setTargetQuery(event.target.value)}
              placeholder="Search project targets"
              value={targetQuery}
            />
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                className="focus-ring min-h-11 rounded border border-border px-3 text-[11px] hover:bg-hover"
                onClick={() => {
                  invalidateForPlanningForm("membership");
                  setSelectedIds(targets.map((target) => target.id));
                  setRepresentativeId(
                    targets.find((target) =>
                      isBoundedLocalLibraryThumbnail(target.thumbnail),
                    )?.id ?? null,
                  );
                }}
                type="button"
              >
                Select All {targets.length} Targets
              </button>
              <button
                className="focus-ring min-h-11 rounded border border-border px-3 text-[11px] hover:bg-hover"
                onClick={() => {
                  invalidateForPlanningForm("representative");
                  setSelectedIds([]);
                  setRepresentativeId(null);
                }}
                type="button"
              >
                Clear Selection
              </button>
            </div>
            <div className="mt-2 max-h-56 space-y-1 overflow-y-auto pr-1">
              {filteredTargets.map((target) => (
                <label
                  className="flex min-h-11 items-center gap-2 text-[12px]"
                  key={target.id}
                >
                  <input
                    checked={selectedIdsSet.has(target.id)}
                    onChange={() => {
                      const next = selectedIdsSet.has(target.id)
                        ? selectedIds.filter((id) => id !== target.id)
                        : targets
                            .filter(
                              (item) =>
                                selectedIdsSet.has(item.id) ||
                                item.id === target.id,
                            )
                            .map((item) => item.id);
                      const nextRepresentative =
                        target.id === representativeId &&
                        !next.includes(target.id)
                          ? (targets.find(
                              (item) =>
                                next.includes(item.id) &&
                                isBoundedLocalLibraryThumbnail(item.thumbnail),
                            )?.id ?? null)
                          : representativeId;
                      invalidateForPlanningForm(
                        target.id === representativeId &&
                          !next.includes(target.id)
                          ? "representative"
                          : "membership",
                      );
                      setSelectedIds(next);
                      setRepresentativeId(nextRepresentative);
                    }}
                    type="checkbox"
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {target.title}
                  </span>
                  <span className="text-[10px] text-muted">
                    {isBoundedLocalLibraryThumbnail(target.thumbnail)
                      ? "Preview available"
                      : "No preview"}
                  </span>
                </label>
              ))}
              {filteredTargets.length === 0 ? (
                <p className="py-3 text-[11px] text-muted">
                  No eligible targets match this search.
                </p>
              ) : null}
            </div>
          </fieldset>
          <fieldset className="rounded border border-border bg-input p-3">
            <legend className="px-1 text-[12px] font-medium">
              {visualMode === "project-analysis"
                ? "Project Analysis Representative"
                : "Representative Planning Preview"}
            </legend>
            <p className="text-[11px] text-muted">
              {visualMode === "project-analysis"
                ? "The selected representative is pinned at the first contact-sheet position. All other sampled positions remain local until you review the exact sheets."
                : "Only selected targets with a local thumbnail can represent the exact provider preview."}
            </p>
            <div
              className="mt-2 max-h-56 space-y-1 overflow-y-auto pr-1"
              role="radiogroup"
              aria-label="Representative planning target"
            >
              {selected
                .filter((target) =>
                  isBoundedLocalLibraryThumbnail(target.thumbnail),
                )
                .map((target) => (
                  <label
                    className="flex min-h-11 items-center gap-2 text-[12px]"
                    key={target.id}
                  >
                    <input
                      checked={representativeId === target.id}
                      name="full-project-representative"
                      onChange={() => {
                        setRepresentativeId(target.id);
                        invalidateForPlanningForm("representative");
                      }}
                      type="radio"
                      value={target.id}
                    />
                    <span className="truncate">{target.title}</span>
                  </label>
                ))}
            </div>
          </fieldset>
          {isDevelopment ? (
            <section
              className="focus-ring rounded border border-accent/30 bg-accent/10 p-3"
              ref={previewSectionRef}
              tabIndex={-1}
            >
              <h3 className="text-[12px] font-medium">
                {visualMode === "project-analysis"
                  ? "Adaptive Project Analysis"
                  : "What Gemini Sees"}
              </h3>
              <p className="mt-1 text-[11px] leading-4 text-secondary">
                {visualMode === "project-analysis"
                  ? "For this larger selection, GIMPshop Web samples bounded local thumbnails into one or two low-resolution contact sheets. Preparing them does not contact Gemini."
                  : "Prepare the exact painted low-resolution target grid locally. Preparing it does not contact Gemini."}
              </p>
              <button
                className="focus-ring mt-3 min-h-11 rounded border border-accent px-3 text-[12px] hover:bg-accent/10"
                disabled={
                  !representative ||
                  (visualMode === "project-analysis" &&
                    !projectAnalysisSelection)
                }
                onClick={() => void showPreview()}
                type="button"
              >
                Show What Gemini Sees
              </button>
              {visualMode === "project-analysis" && projectAnalysisPreview ? (
                <div className="mt-3 space-y-3">
                  <div className="rounded border border-border bg-input p-3 text-[11px] leading-4 text-secondary">
                    <p>
                      <span className="font-medium text-primary">
                        Sampled local overview:
                      </span>{" "}
                      {projectAnalysisCounts.included} included of{" "}
                      {projectAnalysisCounts.selected} selected;{" "}
                      {projectAnalysisCounts.omitted} omitted. The
                      representative is pinned first.
                    </p>
                    <p className="mt-2">
                      These lower-resolution sheets can reveal cross-image
                      relationships. Review that privacy impact before
                      consenting. This is one current local selection, not a
                      watched folder or an all-project scan.
                    </p>
                  </div>
                  {projectAnalysisPreview.bundle.sheets.map((sheet, index) => (
                    <figure
                      className="rounded border border-border bg-input p-2"
                      key={sheet.tokens.join(",")}
                    >
                      <img
                        alt={`Project analysis contact sheet ${index + 1}: exact provider preview`}
                        className="aspect-square w-full rounded object-contain"
                        src={sheet.imageDataUrl}
                      />
                      <figcaption className="mt-2 text-[11px] text-secondary">
                        Sheet {index + 1} · {sheet.tokens.length} sampled
                        positions.
                      </figcaption>
                    </figure>
                  ))}
                  {projectAnalysisPreview.bundle.details.length ? (
                    <section
                      aria-label="Reviewed detail previews"
                      className="rounded border border-yellow-400/40 bg-yellow-400/10 p-3 text-[11px]"
                    >
                      <p className="font-medium">Detail Review Required</p>
                      <p className="mt-1">
                        These exact requested detail derivatives require a fresh
                        consent before a separate reviewed-details request. The
                        overview will be sent again with these displayed
                        details.
                      </p>
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        {projectAnalysisPreview.bundle.details.map((detail) => (
                          <figure key={detail.token}>
                            <img
                              alt={`Requested detail ${detail.token}`}
                              className="aspect-square w-full rounded object-contain"
                              src={detail.imageDataUrl}
                            />
                            <figcaption>{detail.token}</figcaption>
                          </figure>
                        ))}
                      </div>
                    </section>
                  ) : null}
                  <details className="focus-ring rounded border border-border bg-input p-2 text-[11px] text-secondary">
                    <summary className="focus-ring min-h-11 cursor-pointer py-2 font-medium">
                      Show Local Sample Roster
                    </summary>
                    <p className="mt-1">
                      Opaque position tokens map to local titles only here;
                      these bindings are never sent.
                    </p>
                    <ul className="mt-2 space-y-1">
                      {projectAnalysisSelection?.samples.map((sample) => (
                        <li key={sample.token}>
                          {sample.token} ·{" "}
                          {selected.find(
                            (target) => target.id === sample.documentRefId,
                          )?.title ?? "Unavailable locally"}
                        </li>
                      ))}
                    </ul>
                  </details>
                </div>
              ) : visualMode === "representative" && preview ? (
                <div className="mt-3 space-y-3">
                  <figure className="rounded border border-border bg-input p-2">
                    <img
                      alt="Planning target: exact gridded provider preview"
                      className="aspect-video w-full rounded object-contain"
                      src={preview.dataUrl}
                    />
                    <figcaption className="mt-2 text-[11px] text-secondary">
                      Generic planning target · {preview.width} ×{" "}
                      {preview.height} px.
                    </figcaption>
                  </figure>
                  <div className="rounded border border-border bg-input p-3 text-[11px] leading-4 text-secondary">
                    <p className="font-medium text-primary">Displayed goal</p>
                    <p className="mt-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                      {goal.trim() || "No goal entered yet."}
                    </p>
                    <p className="mt-3 font-medium text-primary">
                      Selected target count
                    </p>
                    <p className="mt-1">{selectedIds.length}</p>
                    <p className="mt-3 font-medium text-primary">
                      Provider budget
                    </p>
                    <p className="mt-1">
                      {disclosureBudget
                        ? `${disclosureBudget.model} · ${disclosureBudget.thinkingLevel} thinking · up to ${disclosureBudget.maxRounds} rounds · ${disclosureBudget.maxOutputTokens.toLocaleString()} output tokens`
                        : "Loading provider budget…"}
                    </p>
                    <details className="focus-ring mt-3 rounded border border-border p-2">
                      <summary className="focus-ring min-h-11 cursor-pointer py-2 font-medium">
                        Technical Details
                      </summary>
                      <p className="mt-2 font-medium text-primary">
                        Compact capability index
                      </p>
                      {capabilityIndex.length ? (
                        <ul className="mt-1 list-disc space-y-2 pl-4">
                          {capabilityIndex.map((capability) => (
                            <li key={capability.toolName}>
                              <span className="text-primary">
                                {capability.toolName}
                              </span>{" "}
                              — {capability.description}
                              <br />
                              scope: {capability.classification.scope} · replay:{" "}
                              {capability.classification.replay} · consent:{" "}
                              {capability.classification.consent} · canary:{" "}
                              {capability.classification.canary} · retry:{" "}
                              {capability.classification.retry}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1">
                          Loading the local planning capability index…
                        </p>
                      )}
                      <p className="mt-3 font-medium text-primary">
                        Exact system instruction
                      </p>
                      <pre className="mt-1 overflow-auto whitespace-pre-wrap break-words rounded bg-panel p-2 font-sans">
                        {disclosure?.systemInstruction ??
                          "Preparing the system instruction…"}
                      </pre>
                      <p className="mt-3 font-medium text-primary">
                        Shared planning instruction
                      </p>
                      <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-panel p-2 font-sans">
                        {disclosure?.instruction ??
                          "Preparing the frozen instruction…"}
                      </pre>
                      <p className="mt-2">
                        The transport prefixes the shared instruction with{" "}
                        <code>Edit instruction:</code> and appends only the
                        generic target role and displayed A1–F6 grid dimensions.
                        The adjacent image bytes are the exact preview above.
                      </p>
                      <p className="mt-3 font-medium text-primary">
                        Round-one gateway schemas
                      </p>
                      {disclosure?.gatewaySchemas.map((schema) => (
                        <details
                          className="mt-2 rounded border border-border p-2"
                          key={schema.name}
                        >
                          <summary className="focus-ring min-h-11 cursor-pointer py-2 text-primary">
                            {schema.name} — {schema.description}
                          </summary>
                          <pre className="overflow-auto whitespace-pre-wrap break-words text-[10px]">
                            {JSON.stringify(schema.parameters, null, 2)}
                          </pre>
                        </details>
                      ))}
                      <p className="mt-3">
                        Gemini may select at most one on-demand exact tool
                        schema in a second and final round; that future schema
                        cannot be known before it is selected, and is bounded
                        and validated locally.
                      </p>
                    </details>
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}
          {visualPreviewReady ? (
            <>
              <p
                className="rounded border border-border bg-input p-3 text-[11px] leading-4 text-secondary"
                role="status"
              >
                {transfer === "local-only"
                  ? visualMode === "project-analysis"
                    ? "The exact project analysis sheets are prepared locally and have not been sent."
                    : "The exact preview is prepared locally and has not been sent."
                  : "The prior request was sent or may have been sent. GIMPshop Web cannot retract content already sent to Google; confirm fresh consent before another provider attempt."}
              </p>
              {materialReviewChange ? (
                <p className="text-[11px] text-secondary" role="status">
                  {materialReviewChange} The preview image is unchanged; review
                  the goal, route, and target count before renewing consent.
                </p>
              ) : null}
            </>
          ) : null}
          {planningFailure ? (
            <section
              aria-labelledby="full-project-planning-recovery-title"
              className="rounded border border-danger/60 bg-danger/10 p-3 text-[12px] leading-5 text-primary"
              ref={revisionOpen ? revisionRecoveryRef : undefined}
              role="alert"
              tabIndex={revisionOpen ? -1 : undefined}
            >
              <h3
                className="font-medium"
                id="full-project-planning-recovery-title"
              >
                {revisionOpen
                  ? "Revision Was Not Applied"
                  : "Planning Needs Your Review"}
              </h3>
              <p className="mt-1">
                {revisionOpen
                  ? fullProjectRequestRevisionRecoveryCopy(planningFailure)
                  : fullProjectRequestPlanningFailureCopy(planningFailure)}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover"
                  disabled={checkingCompanion}
                  onClick={() => void refreshCompanion()}
                  type="button"
                >
                  {checkingCompanion
                    ? "Checking…"
                    : companionReady
                      ? "Recheck Connection"
                      : "Check Connection"}
                </button>
                <button
                  className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover"
                  onClick={() => previewSectionRef.current?.focus()}
                  type="button"
                >
                  {revisionOpen
                    ? "Prepare Fresh Revision Preview"
                    : "Review Planning Preview"}
                </button>
                {!revisionOpen ? (
                  <label className="focus-ring-within inline-flex min-h-11 cursor-pointer items-center rounded border border-border px-3 text-[12px] hover:bg-hover">
                    Import Plan
                    <input
                      accept="application/json,.json"
                      className="sr-only"
                      onChange={(event) =>
                        void importPlan(
                          event.target.files?.[0] ?? null,
                          event.currentTarget,
                        )
                      }
                      type="file"
                    />
                  </label>
                ) : null}
              </div>
            </section>
          ) : null}
          {isDevelopment ? (
            <>
              <section
                className="rounded border border-border bg-input p-3 text-[11px] leading-4"
                aria-labelledby="project-request-preflight"
              >
                <h3
                  className="text-[12px] font-medium"
                  id="project-request-preflight"
                >
                  {revisionOpen
                    ? "Revision Preflight"
                    : "Project Request Preflight"}
                </h3>
                <p className="mt-2">
                  <span className="font-medium text-primary">
                    Selected route and budget:
                  </span>{" "}
                  {disclosureBudget
                    ? `${planningProfile === "fast" ? "Fast" : "Detailed"} · ${disclosureBudget.model} · ${disclosureBudget.thinkingLevel} thinking · up to ${disclosureBudget.maxRounds} provider rounds · ${disclosureBudget.maxOutputTokens.toLocaleString()} output tokens per round.`
                    : "Preparing route budget."}
                </p>
                <p className="mt-2">
                  <span className="font-medium text-primary">
                    Target readiness:
                  </span>{" "}
                  {representative
                    ? "Representative thumbnail is ready."
                    : "Choose a selected thumbnail-bearing representative."}{" "}
                  {selectedIds.length} selected target
                  {selectedIds.length === 1 ? "" : "s"}.
                </p>
                <p className="mt-2">
                  <span className="font-medium text-primary">
                    Google receives:
                  </span>{" "}
                  {visualMode === "project-analysis"
                    ? `the displayed goal, ${projectAnalysisCounts.included} sampled local overview positions, the exact displayed contact sheets${projectAnalysisPhase === "reviewed-details" ? " and the displayed requested detail derivatives" : ""}, selected target count, compact capability index, and bounded tool schema.`
                    : "the displayed goal, exact painted grid, selected target count, compact capability index, and bounded tool schema."}
                </p>
                <p className="mt-2">
                  <span className="font-medium text-primary">Stays local:</span>{" "}
                  project and document titles and IDs, versions, filenames,
                  paths, and every other thumbnail or image
                  {revisionOpen
                    ? "; the current plan, reviewer annotations and notes, and any prepared AI Treatment handoff also stay local."
                    : "."}
                </p>
                <p className="mt-2">
                  {revisionOpen
                    ? "Revision staging only: this cannot execute, create Jobs, or authorize a canary."
                    : "Planning only: this cannot execute, create Jobs, or authorize a canary."}{" "}
                  Any later action repeats current-state, schema, consent, and
                  canary review.
                </p>
              </section>
              <p
                className="rounded border border-border bg-input p-3 text-[11px] leading-4 text-secondary"
                id={FULL_PROJECT_REQUEST_REMOTE_DATA_DISCLOSURE_ID}
              >
                {AI_TREATMENT_REMOTE_DATA_DISCLOSURE}
              </p>
              {visualMode === "representative" ? (
                <OutcomeMemoryDisclosure
                  consented={outcomeMemoryConsent}
                  disabled={planning}
                  onConsentChange={setOutcomeMemoryConsent}
                  onProfileChange={(profile) => {
                    setOutcomeMemoryProfile(profile);
                    setOutcomeMemoryConsent(false);
                  }}
                  profile={outcomeMemoryProfile}
                />
              ) : (
                <p className="rounded border border-border bg-input p-3 text-[11px] leading-4 text-secondary">
                  Optional local outcome memory is not included in adaptive Project Analysis requests. Its local-only records remain private.
                </p>
              )}
              <label className="flex items-start gap-2 rounded border border-yellow-400/40 bg-yellow-400/10 p-3 text-[12px] leading-5">
                <input
                  aria-describedby={fullProjectRequestConsentDescribedBy(
                    !goalSafety.safe,
                  )}
                  checked={consent}
                  disabled={
                    !goalSafety.safe ||
                    !visualPreviewReady ||
                    !companionReady ||
                    !disclosureReady ||
                    !availableProfiles.includes(planningProfile)
                  }
                  onChange={(event) => {
                    if (!event.target.checked) {
                      procedureSkillAdviceOperation.current += 1;
                      procedureSkillAdviceController.current?.abort();
                      procedureSkillAdviceController.current = null;
                      setProcedureSkillAdvice(null);
                      setProcedureSkillAdviceBusy(false);
                    }
                    setConsent(event.target.checked);
                    setConsentedProfile(
                      event.target.checked ? planningProfile : null,
                    );
                    setConsentedProjectAnalysisPhase(
                      event.target.checked && visualMode === "project-analysis"
                        ? projectAnalysisPhase
                        : null,
                    );
                  }}
                  type="checkbox"
                />
                <span>
                  I allow one Local Gemini{" "}
                  {projectAnalysisPhase === "reviewed-details"
                    ? "reviewed-details"
                    : revisionOpen
                      ? "revision"
                      : "planning"}{" "}
                  attempt. The selected route is frozen for this consent. Google
                  receives only the items listed in the preflight
                  {projectAnalysisPhase === "reviewed-details"
                    ? ", including the overview sheets resent with these exact displayed details"
                    : ""}
                  . Provider charges may apply.
                </span>
              </label>
              <div className="rounded border border-border bg-panel-raised p-3 text-[12px]">
                <p className="font-medium">Local Gemini companion</p>
                <p className="mt-1 text-secondary">
                  {companionReady
                    ? "Ready for a consented planning request."
                    : "Setup or import required. This development server has no ready Local Gemini companion."}
                </p>
                <button
                  className="focus-ring mt-2 min-h-11 rounded border border-border px-2 text-[11px] hover:bg-hover"
                  disabled={checkingCompanion}
                  onClick={() => void refreshCompanion()}
                  type="button"
                >
                  {checkingCompanion
                    ? "Checking…"
                    : companionReady
                      ? "Recheck Connection"
                      : "Check Connection"}
                </button>
              </div>
            </>
          ) : (
            <p className="rounded border border-accent/30 bg-accent/10 p-3 text-[12px] text-secondary">
              This static build imports and reviews Project Intent Plan JSON
              only. It has no provider endpoint or key.
            </p>
          )}
          {!revisionOpen ? (
            <div className="rounded border border-border bg-panel-raised p-3 text-[12px]">
              <p className="font-medium">Import a Project Intent Plan</p>
              <label className="focus-ring-within mt-2 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded border border-border px-3 hover:bg-hover">
                <Upload aria-hidden="true" className="h-4 w-4" />
                Import Plan JSON
                <input
                  accept="application/json,.json"
                  className="sr-only"
                  onChange={(event) =>
                    void importPlan(
                      event.target.files?.[0] ?? null,
                      event.currentTarget,
                    )
                  }
                  type="file"
                />
              </label>
            </div>
          ) : null}
          {error || importError ? (
            <p
              className="rounded border border-danger/60 bg-danger/10 p-3 text-[12px]"
              ref={errorRef}
              role="alert"
              tabIndex={-1}
            >
              {error ?? importError}
            </p>
          ) : null}
          {planning ? (
            <>
              <div
                className="rounded border border-accent/30 bg-accent/10 p-3 text-[12px]"
                ref={revisionOpen ? revisionActiveRef : undefined}
                role="status"
                tabIndex={revisionOpen ? -1 : undefined}
              >
                Gemini {revisionOpen ? "revision" : "planning"} is active.
                Hidden reasoning and raw provider output are not shown.{" "}
                <button
                  className="focus-ring ml-2 min-h-11 underline"
                  onClick={cancelPlanning}
                  type="button"
                >
                  {revisionOpen ? "Cancel Revision" : "Cancel Planning"}
                </button>
              </div>
              {!revisionOpen ? modelActivityPanel(activity, true) : null}
            </>
          ) : (
            <>
              {!revisionOpen
                ? modelActivityPanel(activity, Boolean(planningFailure))
                : null}
              {isDevelopment ? (
                <button
                  aria-describedby={
                    planningBlocked
                      ? !goalSafety.safe
                        ? "full-project-goal-safety full-project-planning-blockers"
                        : "full-project-planning-blockers"
                      : undefined
                  }
                  className="focus-ring min-h-11 rounded bg-accent px-4 text-[12px] font-medium text-bg-input disabled:opacity-45"
                  disabled={planningBlocked}
                  onClick={() => void requestPlan()}
                  type="button"
                >
                  {revisionOpen
                    ? "Stage Revised Plan for Comparison"
                    : "Create Planning-Only Plan"}
                </button>
              ) : null}
            </>
          )}
          {isDevelopment ? (
            <p
              className="mt-2 text-[11px] text-secondary"
              id="full-project-planning-blockers"
            >
              {!companionReady
                ? revisionOpen
                  ? "Local companion unavailable: run npm run automation:ai-companion; credentials stay outside the browser. Return to Current Plan to import a plan instead. "
                  : "Local companion unavailable: run npm run automation:ai-companion; credentials stay outside the browser. Import Plan JSON is available instead. "
                : ""}
              {!selectedProfileAvailable
                ? "The selected planning route is no longer available; choose an available route and review consent. "
                : ""}
              {!goal.trim() ? "Describe the requested outcome. " : ""}
              {!goalSafety.safe
                ? "Remove the unsafe planning goal before provider consent. "
                : ""}
              {!representative
                ? "Choose a selected thumbnail-bearing representative. "
                : ""}
              {!visualPreviewReady ? "Show What Gemini Sees. " : ""}
              {!disclosureReady
                ? "Preparing the exact planning disclosure. "
                : ""}
              {!consent || consentedProfile !== planningProfile
                ? "Review and confirm the current provider consent. "
                : ""}
              {!visualPreviewReady ? "Prepare a fresh planning preview." : ""}
            </p>
          ) : null}
        </>
      ) : (
        <>
          <div className="rounded border border-accent/30 bg-accent/10 p-3 text-[12px] leading-5">
            <p className="font-medium">Planning-only review</p>
            <p className="mt-1 text-secondary">
              This is a plan for {plan.targets.length} current project target
              {plan.targets.length === 1 ? "" : "s"}. Nothing was edited. A
              future execution must repeat current-state, schema, consent, and
              canary review.
            </p>
          </div>
          <p aria-atomic="true" aria-live="polite" className="sr-only">
            {comparisonDraft
              ? "A local plan comparison is ready for review."
              : ""}
          </p>
          {importError ? (
            <p
              className="rounded border border-danger/60 bg-danger/10 p-3 text-[12px] text-danger"
              ref={errorRef}
              role="alert"
              tabIndex={-1}
            >
              {importError}
            </p>
          ) : null}
          {comparisonFeedback ? (
            <p
              className={`rounded border p-3 text-[11px] ${comparisonFeedback.kind === "failure" ? "border-danger/60 bg-danger/10 text-danger" : "border-border bg-input text-secondary"}`}
              role={comparisonFeedback.kind === "failure" ? "alert" : "status"}
            >
              {comparisonFeedback.message}
            </p>
          ) : null}
          {comparisonDraft &&
          comparisonCandidate &&
          comparisonCandidateOrigin ? (
            <section
              className="rounded border border-border bg-input p-3"
              aria-labelledby="plan-comparison-title"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3
                  className="rounded text-[12px] font-medium focus:ring-2 focus:ring-accent"
                  id="plan-comparison-title"
                  ref={comparisonHeadingRef}
                  tabIndex={-1}
                >
                  Plan Comparison
                </h3>
                <span className="rounded border border-border bg-panel px-2 py-1 text-[10px] text-secondary">
                  Local Only
                </span>
                <span className="rounded border border-border bg-panel px-2 py-1 text-[10px] text-secondary">
                  Review Only
                </span>
                <span className="rounded border border-yellow-500/40 bg-yellow-500/10 px-2 py-1 text-[10px] text-yellow-200">
                  Unverified
                </span>
              </div>
              <p className="mt-2 text-[11px] leading-4 text-secondary">
                This local comparison is descriptive only. It is not approval,
                authority, provider input, or a Jobs action.
              </p>
              <p className="mt-2 text-[11px] text-secondary">
                Current: {comparisonDraft.currentOrigin} · Candidate:{" "}
                {comparisonDraft.candidateOrigin}
              </p>
              {comparisonDraft.overall === "identical" ? (
                <p className="mt-2 text-[11px] text-muted">
                  Plan content is unchanged. No review-relevant changes found.
                </p>
              ) : (
                <p className="mt-2 text-[11px] text-secondary">
                  Targets: {comparisonDraft.targets.currentCount} current ·{" "}
                  {comparisonDraft.targets.candidateCount} candidate ·{" "}
                  {comparisonDraft.targets.addedCount} added ·{" "}
                  {comparisonDraft.targets.removedCount} removed ·{" "}
                  {comparisonDraft.targets.changedCount} version changes ·{" "}
                  {comparisonDraft.targets.orderChanged
                    ? "Order changed"
                    : "Order unchanged"}{" "}
                  ·{" "}
                  {comparisonDraft.targets.representativeChanged
                    ? "Representative changed"
                    : "Representative unchanged"}
                  .
                </p>
              )}
              <p className="mt-1 text-[11px] text-secondary">
                Replayable batch: {comparisonDraft.replayable.presence} ·{" "}
                {comparisonDraft.replayable.currentStepCount} current steps ·{" "}
                {comparisonDraft.replayable.candidateStepCount} candidate steps
                ·{" "}
                {comparisonDraft.metadata.changed
                  ? "Metadata changed"
                  : "Metadata unchanged"}{" "}
                ·{" "}
                {comparisonDraft.replayable.snapshotsChanged
                  ? "Snapshots changed"
                  : "Snapshots unchanged"}
                .
              </p>
              <p className="mt-1 text-[11px] text-secondary">
                One-time: {comparisonDraft.oneTime.currentCount} →{" "}
                {comparisonDraft.oneTime.candidateCount} ·{" "}
                {comparisonDraft.oneTime.changed ? "Changed" : "Unchanged"} ·{" "}
                {comparisonDraft.oneTime.orderChanged
                  ? "Order changed"
                  : "Order unchanged"}{" "}
                · {comparisonDraft.oneTime.addedCount} added ·{" "}
                {comparisonDraft.oneTime.removedCount} removed.
              </p>
              <p className="mt-1 text-[11px] text-secondary">
                Planning-only: {comparisonDraft.planningOnly.currentCount} →{" "}
                {comparisonDraft.planningOnly.candidateCount} ·{" "}
                {comparisonDraft.planningOnly.changed ? "Changed" : "Unchanged"}{" "}
                ·{" "}
                {comparisonDraft.planningOnly.orderChanged
                  ? "Order changed"
                  : "Order unchanged"}{" "}
                · {comparisonDraft.planningOnly.addedCount} added ·{" "}
                {comparisonDraft.planningOnly.removedCount} removed.
              </p>
              <p className="mt-1 text-[11px] text-secondary">
                Capability gaps: {comparisonDraft.capabilityGaps.currentCount} →{" "}
                {comparisonDraft.capabilityGaps.candidateCount} ·{" "}
                {comparisonDraft.capabilityGaps.changed
                  ? "Changed"
                  : "Unchanged"}{" "}
                ·{" "}
                {comparisonDraft.capabilityGaps.orderChanged
                  ? "Order changed"
                  : "Order unchanged"}{" "}
                · {comparisonDraft.capabilityGaps.addedCount} added ·{" "}
                {comparisonDraft.capabilityGaps.removedCount} removed.
              </p>
              <p className="mt-1 text-[11px] text-secondary">
                {fullProjectRequestComparisonReviewReferencesLabel(
                  comparisonDraft.reviewReferencesChanged,
                )}
                .
              </p>
              {comparisonCandidateOrigin.kind === "generated-locally"
                ? modelActivityPanel(
                    revisionActivity,
                    false,
                    "Revision Model Activity",
                  )
                : null}
              {comparisonDraft.replayable.stepChanges.length ? (
                <details className="mt-2 rounded border border-border p-2">
                  <summary className="focus-ring min-h-11 cursor-pointer py-2 text-[11px]">
                    Replayable Step Changes (
                    {comparisonDraft.replayable.stepChanges.length})
                  </summary>
                  <ul className="mt-2 space-y-1 text-[11px] text-secondary">
                    {comparisonDraft.replayable.stepChanges.map(
                      (change, index) => (
                        <li
                          className="min-w-0 break-words [overflow-wrap:anywhere]"
                          key={`${change.change}-${index}`}
                        >
                          {change.label} ·{" "}
                          {change.change === "same-position-details-changed"
                            ? "Details changed"
                            : change.change === "reordered"
                              ? "Reordered"
                              : change.change === "added"
                                ? "Added"
                                : "Removed"}
                        </li>
                      ),
                    )}
                  </ul>
                </details>
              ) : null}
              <section
                className="mt-3 rounded border border-border bg-panel p-3"
                aria-label="Comparison summary handoff"
              >
                <p className="text-[11px] leading-4 text-secondary">
                  Privacy-safe local Markdown only. This descriptive summary
                  grants no approval, provider, canary, Jobs, or execution
                  authority.
                </p>
                <div className="mt-3 flex min-w-0 flex-wrap gap-2">
                  <button
                    className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover"
                    onClick={() => void useComparisonSummary("copying")}
                    type="button"
                  >
                    Copy Comparison Summary
                  </button>
                  <button
                    className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover"
                    onClick={() => void useComparisonSummary("downloading")}
                    type="button"
                  >
                    Download Comparison Summary
                  </button>
                </div>
              </section>
              <div className="mt-3 flex min-w-0 flex-wrap gap-2">
                <button
                  className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover"
                  onClick={keepCurrentComparison}
                  type="button"
                >
                  {comparisonDraft.overall === "identical"
                    ? "Dismiss Comparison"
                    : "Keep Current Plan"}
                </button>
                {candidateReviewData ? (
                  <button
                    className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover"
                    onClick={openCandidateReview}
                    ref={candidateReviewButtonRef}
                    type="button"
                  >
                    Review Candidate Plan
                  </button>
                ) : null}
                {comparisonDraft.overall === "changed" ? (
                  <button
                    className="focus-ring min-h-11 rounded border border-danger/60 px-3 text-[12px] text-danger hover:bg-danger/10"
                    onClick={replaceCurrentComparison}
                    type="button"
                  >
                    Replace Current Plan
                  </button>
                ) : null}
              </div>
              {comparisonDraft.overall === "changed" ? (
                <p className="mt-3 text-[11px] leading-4 text-secondary">
                  Replacing starts fresh Unreviewed annotations and clears the
                  current handoff, review feedback, and model activity. Nothing
                  is sent, run, or queued.
                </p>
              ) : null}
            </section>
          ) : null}
          {candidateReviewData ? (
            <ProjectIntentCandidateReviewDialog
              {...candidateReviewData}
              copyFeedback={candidateReviewCopyFeedback}
              downloadFeedback={candidateReviewDownloadFeedback}
              onCopy={() => void copyCandidateReview()}
              onDownload={downloadCandidateReview}
              onExactJsonVisibilityChange={
                handleCandidateReviewExactJsonVisibilityChange
              }
              onOpenChange={closeCandidateReview}
              open={candidateReviewOpen}
            />
          ) : null}
          <section className="rounded border border-border bg-input p-3">
            <h3 className="text-[12px] font-medium">Requested Outcome</h3>
            <p className="mt-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[12px] text-secondary">
              {planOrigin?.kind === "generated-locally"
                ? planOrigin.requestedOutcome
                : "This imported v1 plan does not carry the original request."}
            </p>
            {isBoundedLocalLibraryThumbnail(
              reviewedRepresentative?.thumbnail,
            ) ? (
              <img
                alt="Representative planning target"
                className="mt-3 aspect-video w-full rounded object-contain"
                src={reviewedRepresentative.thumbnail}
              />
            ) : (
              <p className="mt-3 text-[11px] text-muted">
                Representative preview unavailable locally.
              </p>
            )}
          </section>
          <section className="rounded border border-border bg-input p-3">
            <h3 className="text-[12px] font-medium">Plan Scope</h3>
            <p className="mt-2 text-[11px] text-secondary">
              {plan.targets.length} plan target
              {plan.targets.length === 1 ? "" : "s"} · representative:{" "}
              {reviewedRepresentative?.title ?? "Unavailable locally"}
            </p>
            <details className="focus-ring mt-2 rounded border border-border p-2 text-[11px]">
              <summary className="focus-ring min-h-11 cursor-pointer py-2">
                Show current local target availability
              </summary>
              <ul className="mt-2 space-y-1 text-secondary">
                {plan.targets.map((target, index) => {
                  const current = targets.find(
                    (document) => document.id === target.id,
                  );
                  return (
                    <li key={target.id}>
                      Target {index + 1}:{" "}
                      {current ? current.title : "Unavailable locally"}
                    </li>
                  );
                })}
              </ul>
            </details>
          </section>
          {modelActivityPanel(activity, true)}
          {lanes?.replayableBatch && reviewSummary ? (
            <section className="rounded border border-border bg-input p-3">
              <h3 className="text-[12px] font-medium">Replayable Batch</h3>
              <p className="mt-2 text-[11px] text-secondary">
                {reviewSummary.targetCount} target
                {reviewSummary.targetCount === 1 ? "" : "s"} ·{" "}
                {reviewSummary.editableStepCount} editable or mutation step
                {reviewSummary.editableStepCount === 1 ? "" : "s"} ·{" "}
                {reviewSummary.exportStepCount} export
                {reviewSummary.exportStepCount === 1 ? "" : "s"}
                {reviewSummary.noteCount
                  ? ` · ${reviewSummary.noteCount} operator note${reviewSummary.noteCount === 1 ? "" : "s"} (content omitted)`
                  : ""}{" "}
                · canary review: {reviewSummary.canary}
              </p>
              <ol className="mt-3 space-y-2 text-[12px] text-secondary">
                {reviewSummary.stepLabels.map((label, index) => (
                  <li className="flex gap-2" key={`${index}-${label}`}>
                    <span className="text-muted">{index + 1}.</span>
                    <span>{label}</span>
                  </li>
                ))}
              </ol>
              <details className="focus-ring mt-3 rounded border border-border p-2 text-[11px]">
                <summary className="focus-ring min-h-11 cursor-pointer py-2">
                  Technical Details
                </summary>
                <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words text-[10px]">
                  {serializeProjectIntentPlanV1(plan)}
                </pre>
              </details>
            </section>
          ) : (
            <section className="rounded border border-border bg-input p-3">
              <h3 className="text-[12px] font-medium">Replayable Batch</h3>
              <p className="mt-2 text-[11px] text-muted">
                No replayable batch proposed.
              </p>
            </section>
          )}
          {reviewSummary ? (
            <section className="rounded border border-border bg-input p-3 text-[11px] text-secondary">
              <h3 className="text-[12px] font-medium text-primary">
                Proposal Review
              </h3>
              <p className="mt-2">
                {reviewSummary.oneTimeProposalCount} one-time proposal
                {reviewSummary.oneTimeProposalCount === 1 ? "" : "s"} ·{" "}
                {reviewSummary.planningOnlyProposalCount} planning-only proposal
                {reviewSummary.planningOnlyProposalCount === 1 ? "" : "s"}.
              </p>
              <p className="mt-1">
                Canary classifications:{" "}
                {reviewSummary.proposalCanaryCounts.required} required ·{" "}
                {reviewSummary.proposalCanaryCounts.unsupported} unsupported ·{" "}
                {reviewSummary.proposalCanaryCounts["not-applicable"]} not
                applicable.
              </p>
            </section>
          ) : null}
          <h3
            className="rounded text-[12px] font-medium focus:ring-2 focus:ring-accent"
            id="full-project-review-lanes-title"
            ref={reviewLanesHeadingRef}
            tabIndex={-1}
          >
            Review Lanes
          </h3>
          {actionList(
            "One-Time Review",
            lanes?.oneTimeReview ?? [],
            capabilityDescriptions,
          )}
          {actionList(
            "Planning-Only Capabilities",
            lanes?.planningOnlyReads ?? [],
            capabilityDescriptions,
          )}
          <section className="rounded border border-border bg-input p-3">
            <h3 className="text-[12px] font-medium">Capability Gaps</h3>
            {lanes?.capabilityGaps.length ? (
              <ul className="mt-2 list-disc pl-5 text-[11px] text-secondary">
                {lanes.capabilityGaps.map((gap) => (
                  <li
                    className="break-words [overflow-wrap:anywhere]"
                    key={gap.id}
                  >
                    {gap.capability}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-[11px] text-muted">None identified.</p>
            )}
          </section>
          <section className="rounded border border-border bg-input p-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[12px] font-medium">Reviewer Annotations</h3>
              <span className="rounded border border-border bg-panel px-2 py-1 text-[10px] text-secondary">
                Local Only
              </span>
              <span className="rounded border border-border bg-panel px-2 py-1 text-[10px] text-secondary">
                Advisory
              </span>
            </div>
            <p className="mt-2 text-[11px] leading-4 text-secondary">
              {PROJECT_INTENT_REVIEWER_ANNOTATIONS_BOUNDARY}
            </p>
            {reviewerSession && reviewerSessionCurrent ? (
              <>
                <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
                  <p
                    aria-atomic="true"
                    aria-live="polite"
                    className="text-[11px] text-secondary"
                  >
                    {reviewerUnreviewedCount === 0
                      ? "All items are assessed. Annotations remain advisory."
                      : `${reviewerDecisionSummary?.assessedCount ?? 0} of ${reviewerSession.subjects.length} items assessed`}
                  </p>
                  <button
                    className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover disabled:opacity-45"
                    disabled={
                      !reviewerSessionCurrent || reviewerUnreviewedCount === 0
                    }
                    onClick={focusNextUnreviewedReviewerSubject}
                    type="button"
                  >
                    Review Next Unreviewed
                  </button>
                </div>
                {reviewerNextFeedback ? (
                  <p
                    aria-atomic="true"
                    className="mt-2 text-[11px] text-secondary"
                    role="status"
                  >
                    {reviewerNextFeedback}
                  </p>
                ) : null}
                <div className="mt-3 space-y-3">
                  {reviewerSession.subjects.map((subject, index) => {
                    const decision = reviewerSession.decisions[subject.key]!;
                    const inputPrefix = `reviewer-${reviewerSession.sessionId}-${index}`;
                    const note =
                      reviewerNoteDrafts[subject.key] ?? decision.note;
                    const noteError = reviewerNoteErrors[subject.key];
                    const laneOrdinal = reviewerSession.subjects
                      .slice(0, index + 1)
                      .filter((item) => item.lane === subject.lane).length;
                    const step =
                      plan?.replayableBatch?.recipe.steps[
                        subject.stepIndex ?? -1
                      ];
                    const action = plan?.oneOffActions.find(
                      (item) => item.id === subject.id,
                    );
                    const gap = plan?.capabilityGaps.find(
                      (item) => item.id === subject.id,
                    );
                    const label =
                      subject.lane === "replayable-batch-step"
                        ? `Replayable Batch Step ${(subject.stepIndex ?? 0) + 1}`
                        : subject.lane === "one-time-action"
                          ? `One-Time Proposal ${laneOrdinal}`
                          : subject.lane === "planning-only-action"
                            ? `Planning-Only Proposal ${laneOrdinal}`
                            : `Capability Gap ${laneOrdinal}`;
                    const description =
                      subject.lane === "replayable-batch-step"
                        ? step
                          ? projectIntentSafeStepLabel(step)
                          : "Reviewed step (details unavailable)"
                        : subject.lane === "capability-gap"
                          ? (gap?.capability ?? "Local capability gap")
                          : action
                            ? (capabilityDescriptions.get(action.toolName) ??
                              "A bounded planning proposal requiring later review.")
                            : "A bounded planning proposal requiring later review.";
                    return (
                      <fieldset
                        className="focus-ring min-w-0 rounded border border-border bg-panel p-3"
                        key={subject.key}
                        onFocusCapture={() => {
                          reviewerFocusCursor.current = subject.key;
                          setReviewerNextFeedback(null);
                        }}
                        ref={(element) => {
                          if (element)
                            reviewerSubjectRefs.current.set(
                              subject.key,
                              element,
                            );
                          else reviewerSubjectRefs.current.delete(subject.key);
                        }}
                        tabIndex={-1}
                      >
                        <legend className="px-1 text-[12px] font-medium">
                          {label}
                        </legend>
                        <p className="mt-1 min-w-0 break-words text-[11px] leading-4 text-secondary [overflow-wrap:anywhere]">
                          {description}
                        </p>
                        <div
                          className="mt-3 flex min-w-0 flex-wrap gap-2"
                          role="radiogroup"
                          aria-label={`${label}: ${description}`}
                        >
                          {(
                            [
                              "unreviewed",
                              "agree",
                              "disagree",
                              "defer",
                            ] as const
                          ).map((disposition) => (
                            <label
                              className="flex min-h-11 items-center gap-2 rounded border border-border px-3 text-[11px] hover:bg-hover"
                              htmlFor={`${inputPrefix}-${disposition}`}
                              key={disposition}
                            >
                              <input
                                checked={decision.disposition === disposition}
                                disabled={reviewSummaryPending !== null}
                                id={`${inputPrefix}-${disposition}`}
                                name={`reviewer-disposition-${reviewerSession.sessionId}-${subject.key}`}
                                onChange={() =>
                                  setReviewerDisposition(subject, disposition)
                                }
                                type="radio"
                                value={disposition}
                              />
                              {disposition === "unreviewed"
                                ? "Unreviewed"
                                : disposition === "agree"
                                  ? "Agree"
                                  : disposition === "disagree"
                                    ? "Disagree"
                                    : "Defer"}
                            </label>
                          ))}
                        </div>
                        <label
                          className="mt-3 block text-[11px] text-secondary"
                          htmlFor={`${inputPrefix}-note`}
                        >
                          Local Reviewer Note
                        </label>
                        <textarea
                          aria-describedby={`${inputPrefix}-note-count${noteError ? ` ${inputPrefix}-note-error` : ""}`}
                          aria-invalid={Boolean(noteError)}
                          className="focus-ring mt-1 min-h-24 w-full min-w-0 rounded border border-border bg-input p-2 text-[12px] [overflow-wrap:anywhere]"
                          disabled={reviewSummaryPending !== null}
                          id={`${inputPrefix}-note`}
                          maxLength={1024}
                          onChange={(event) =>
                            setReviewerNoteDraft(subject, event.target.value)
                          }
                          value={note}
                        />
                        <p
                          className="mt-1 text-[10px] text-muted"
                          id={`${inputPrefix}-note-count`}
                        >
                          {fullProjectRequestReviewerNoteByteLength(note)} / 256
                          bytes
                        </p>
                        {noteError ? (
                          <p
                            className="mt-1 text-[11px] text-danger"
                            id={`${inputPrefix}-note-error`}
                            role="alert"
                          >
                            {noteError}
                          </p>
                        ) : null}
                        <details className="mt-3 rounded border border-border p-2">
                          <summary className="focus-ring min-h-11 cursor-pointer py-2 text-[11px]">
                            Technical Details
                          </summary>
                          <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[10px] text-secondary">
                            {reviewerSubjectDetail(subject)}
                          </pre>
                        </details>
                      </fieldset>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="mt-2 text-[11px] text-muted">
                Annotations are unavailable until the current local plan is
                accepted for review.
              </p>
            )}
          </section>
          {treatmentHandoffPending ? (
            <p className="sr-only" role="status">
              {fullProjectRequestTreatmentHandoffProgressLabel(
                treatmentHandoffPending,
              )}
            </p>
          ) : null}
          <section
            aria-busy={treatmentHandoffPending !== null}
            className="rounded border border-border bg-input p-3"
          >
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[12px] font-medium">AI Treatment Handoff</h3>
              <span className="rounded border border-border bg-panel px-2 py-1 text-[10px] text-secondary">
                Local Only
              </span>
              <span className="rounded border border-yellow-500/40 bg-yellow-500/10 px-2 py-1 text-[10px] text-yellow-200">
                Unverified
              </span>
            </div>
            {!treatmentHandoffDraft ? (
              <>
                <p className="mt-2 text-[11px] leading-4 text-secondary">
                  Prepare a local handoff for a separate AI Treatment review.
                  Nothing is sent, queued, run, or approved. Compatibility is AI
                  Treatment v3 review grammar.
                </p>
                {!treatmentHandoffEligible ? (
                  <p className="mt-2 text-[11px] leading-4 text-muted">
                    {plan?.replayableBatch
                      ? "This replayable batch is outside AI Treatment v3 review grammar, so it remains review-only and cannot prepare an AI Treatment handoff."
                      : "This plan has no replayable batch, so it remains review-only and cannot prepare an AI Treatment handoff."}
                  </p>
                ) : (
                  <button
                    className="focus-ring mt-3 min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={treatmentHandoffPending !== null}
                    onClick={() => void prepareTreatmentHandoff()}
                    type="button"
                  >
                    {treatmentHandoffPending === "preparing"
                      ? "Preparing Local Handoff…"
                      : "Prepare Local Handoff"}
                  </button>
                )}
              </>
            ) : (
              <>
                <p className="mt-2 text-[11px] text-secondary">
                  {fullProjectRequestTreatmentHandoffSourceLabel(
                    treatmentHandoffDraft,
                  )}
                </p>
                <p className="mt-1 text-[11px] text-secondary">
                  AI Treatment v3 intersection
                </p>
                <p className="mt-2 text-[11px] text-secondary">
                  {treatmentHandoffDraft.laneCounts.replayableBatches}{" "}
                  replayable batch
                  {treatmentHandoffDraft.laneCounts.replayableBatches === 1
                    ? ""
                    : "es"}
                  {" · "}
                  {treatmentHandoffProposalSplit ? (
                    <>
                      {treatmentHandoffProposalSplit.oneTimeProposalCount}{" "}
                      one-time proposal
                      {treatmentHandoffProposalSplit.oneTimeProposalCount === 1
                        ? ""
                        : "s"}
                      {" + "}
                      {
                        treatmentHandoffProposalSplit.planningOnlyProposalCount
                      }{" "}
                      planning-only proposal
                      {treatmentHandoffProposalSplit.planningOnlyProposalCount ===
                      1
                        ? ""
                        : "s"}
                    </>
                  ) : (
                    "Proposal classification is unavailable for this local handoff."
                  )}
                  {" · "}
                  {treatmentHandoffDraft.laneCounts.capabilityGaps} capability
                  gap
                  {treatmentHandoffDraft.laneCounts.capabilityGaps === 1
                    ? ""
                    : "s"}
                </p>
                <p className="mt-1 text-[11px] font-medium text-yellow-200">
                  Canary Required
                </p>
                <p className="mt-2 text-[11px] leading-4 text-secondary">
                  This is not a runnable Gemini Plan. Provider consent, canary
                  evidence, and approval are not included or reused. Its
                  fingerprint detects changed bytes only and is not authority.
                  One-time review and capability gaps remain review context, not
                  treatment steps.
                </p>
                <p className="mt-2 text-[11px] leading-4 text-secondary">
                  Only the replayable batch transfers to a fresh AI Treatment
                  review. One-off actions and capability gaps stay here. Nothing
                  is sent, run, approved, or queued.
                </p>
                <p className="mt-2 text-[11px] text-secondary">
                  {PROJECT_INTENT_TREATMENT_HANDOFF_ANNOTATIONS_EXCLUSION}
                </p>
                <div className="mt-3 flex min-w-0 flex-wrap gap-2">
                  {onReviewInAiTreatment ? (
                    <button
                      className="focus-ring min-h-11 rounded bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
                      disabled={treatmentHandoffPending !== null}
                      onClick={() => void reviewTreatmentHandoff()}
                      ref={treatmentHandoffReviewRef}
                      type="button"
                    >
                      {treatmentHandoffPending === "reviewing"
                        ? "Opening Fresh Review…"
                        : "Review in AI Treatment"}
                    </button>
                  ) : null}
                  <button
                    className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={treatmentHandoffPending !== null}
                    onClick={() => void useTreatmentHandoff("copying")}
                    ref={treatmentHandoffCopyRef}
                    type="button"
                  >
                    {treatmentHandoffPending === "copying"
                      ? "Copying AI Treatment Handoff…"
                      : "Copy AI Treatment Handoff"}
                  </button>
                  <button
                    className="focus-ring inline-flex min-h-11 items-center gap-2 rounded border border-border px-3 text-[12px] hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={treatmentHandoffPending !== null}
                    onClick={() => void useTreatmentHandoff("downloading")}
                    type="button"
                  >
                    <Download aria-hidden="true" className="h-4 w-4" />
                    {treatmentHandoffPending === "downloading"
                      ? "Downloading AI Treatment Handoff…"
                      : "Download AI Treatment Handoff"}
                  </button>
                </div>
              </>
            )}
            {treatmentHandoffFeedback ? (
              <p
                className="mt-3 text-[11px] text-secondary"
                ref={treatmentHandoffFeedbackRef}
                role={
                  treatmentHandoffFeedback.kind === "failure"
                    ? "alert"
                    : "status"
                }
                tabIndex={-1}
              >
                {treatmentHandoffFeedback.message}
              </p>
            ) : null}
          </section>
          {reviewSummaryPending ? (
            <p className="sr-only" role="status">
              {reviewSummaryPending === "copying"
                ? "Copying the local review summary…"
                : "Preparing the local review summary download…"}
            </p>
          ) : null}
          {reviewSummaryFeedback ? (
            <p className="text-[11px] text-secondary" role="status">
              {reviewSummaryFeedback}
            </p>
          ) : null}
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <section className="min-w-0 rounded border border-border bg-input p-3">
              <h3 className="text-[12px] font-medium">Update This Plan</h3>
              <div className="mt-3 flex min-w-0 flex-col gap-2">
                {isDevelopment ? (
                  <button
                    className="focus-ring min-h-11 w-full rounded border border-border px-3 text-[12px] hover:bg-hover"
                    onClick={openRevision}
                    ref={reviseButtonRef}
                    type="button"
                  >
                    Revise With Gemini
                  </button>
                ) : null}
                <label className="focus-ring-within inline-flex min-h-11 w-full cursor-pointer items-center gap-2 rounded border border-border px-3 text-[12px] hover:bg-hover">
                  <Upload aria-hidden="true" className="h-4 w-4" />
                  Import Another Plan
                  <input
                    accept="application/json,.json"
                    className="sr-only"
                    onChange={(event) =>
                      void importPlan(
                        event.target.files?.[0] ?? null,
                        event.currentTarget,
                      )
                    }
                    ref={importAnotherPlanRef}
                    type="file"
                  />
                </label>
                <button
                  className="focus-ring min-h-11 w-full rounded border border-danger/60 px-3 text-[12px] text-danger hover:bg-danger/10"
                  onClick={() => setStartOverOpen(true)}
                  type="button"
                >
                  Start Over
                </button>
              </div>
              <ConfirmDialog
                body="This clears the current plan, local reviewer annotations, and prepared handoff, but not project documents. Download a local plan or review summary first if you may need it."
                cancelLabel="Keep Current Plan"
                confirmLabel="Start Over"
                onConfirm={() => {
                  fence();
                  setPlan(null);
                  setPlanOrigin(null);
                  setRevisionOpen(false);
                  setRevisionActivity([]);
                  setActivity([]);
                  setPlanningFailure(null);
                  setError(null);
                  setImportError(null);
                  clearTreatmentHandoff();
                  clearReviewerAnnotations();
                  clearComparison();
                  clearProjectAnalysis();
                  setReviewSummaryFeedback(null);
                  setConsent(false);
                  previewOperation.current += 1;
                  setPreview(null);
                  setMaterialReviewChange(null);
                }}
                onOpenChange={setStartOverOpen}
                open={startOverOpen}
                title="Start Over?"
              />
            </section>
            <section className="min-w-0 rounded border border-border bg-input p-3">
              <h3 className="text-[12px] font-medium">Local Exports</h3>
              <div className="mt-3 flex min-w-0 flex-col gap-2">
                <button
                  className="focus-ring inline-flex min-h-11 items-center gap-2 rounded border border-border px-3 text-[12px] hover:bg-hover"
                  aria-describedby={
                    reviewerNotesInvalid
                      ? "reviewer-note-summary-blocker"
                      : undefined
                  }
                  disabled={
                    !reviewSummary ||
                    reviewerNotesInvalid ||
                    reviewSummaryPending !== null
                  }
                  onClick={() => void useReviewSummary("copying")}
                  type="button"
                >
                  {reviewSummaryPending === "copying"
                    ? "Copying Review Summary…"
                    : "Copy Review Summary"}
                </button>
                <button
                  className="focus-ring inline-flex min-h-11 items-center gap-2 rounded border border-border px-3 text-[12px] hover:bg-hover"
                  aria-describedby={
                    reviewerNotesInvalid
                      ? "reviewer-note-summary-blocker"
                      : undefined
                  }
                  disabled={
                    !reviewSummary ||
                    reviewerNotesInvalid ||
                    reviewSummaryPending !== null
                  }
                  onClick={() => void useReviewSummary("downloading")}
                  type="button"
                >
                  <Download aria-hidden="true" className="h-4 w-4" />
                  {reviewSummaryPending === "downloading"
                    ? "Preparing Review Summary Download…"
                    : "Download Review Summary"}
                </button>
                {reviewerNotesInvalid ? (
                  <p
                    className="text-[11px] leading-4 text-danger"
                    id="reviewer-note-summary-blocker"
                  >
                    Fix the local reviewer note before copying or downloading
                    the review summary.{" "}
                    {PROJECT_INTENT_REVIEWER_NOTE_RECOVERY_COPY}
                  </p>
                ) : null}
                <button
                  className="focus-ring inline-flex min-h-11 items-center gap-2 rounded bg-accent px-3 text-[12px] font-medium text-bg-input"
                  onClick={download}
                  type="button"
                >
                  <Download aria-hidden="true" className="h-4 w-4" />
                  Download Plan JSON
                </button>
              </div>
            </section>
          </div>
        </>
      )}
    </section>
  );
}
