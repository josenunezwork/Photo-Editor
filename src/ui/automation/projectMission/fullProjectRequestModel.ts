import { type GeminiPlanningProfile } from '@/lib/automation/provider/providerDefaults';
import {
  serializeProjectIntentPlanV1,
  type ProjectIntentPlanV1,
} from '@/lib/automation/project/projectIntentPlan';
import type { LibraryProject } from '@/lib/library/types';
import { type LocalPlanningFailure } from '@/lib/automation/provider/localPlanningFailure';
import { type RankedProcedureSkillV1 } from '@/lib/automation/project/memory/procedureSkillRetrieval';
import { PROJECT_VISUAL_ANALYSIS_MAX_CANDIDATES } from '@/lib/automation/project/projectVisualAnalysis';
import {
  projectIntentReviewSummary,
  type ProjectIntentReviewOrigin,
} from './projectIntentReviewSummary';
import {
  projectIntentReviewerDecisionSummary,
  type ProjectIntentReviewerDecisionSession,
} from './projectIntentReviewerDecisions';
import {
  prepareProjectIntentTreatmentHandoffReviewDraft,
  type ProjectIntentTreatmentHandoffReviewDraft,
} from './projectIntentTreatmentHandoffReviewModel';

export const PROJECT_INTENT_TREATMENT_HANDOFF_FILENAME =
  'gimpshop-project-intent-treatment-handoff.json';
export const PROJECT_INTENT_CANDIDATE_REVIEW_FILENAME =
  'gimpshop-project-intent-candidate.json';
export const PROJECT_INTENT_PLAN_COMPARISON_SUMMARY_FILENAME =
  'gimpshop-project-plan-comparison.md';

/** Kept structural here so static source maps never name the dev-only module. */
export type ProcedureSkillCompanionResponseV1 = Readonly<{
  readonly applicability: 'applicable' | 'not-applicable';
  readonly assignments: readonly Readonly<{
    readonly ref: string;
    readonly value: boolean | number | string;
  }>[];
}>;

export function fullProjectRequestCandidateReviewUnavailableCopy(): string {
  return 'This local candidate review is no longer current. The current plan was kept; stage a fresh candidate to review it.';
}

export function fullProjectRequestCandidateReviewDownloadFailureCopy(): string {
  return 'The candidate JSON could not be downloaded. The current plan and local candidate review remain unchanged.';
}

export function fullProjectRequestCandidateReviewDownloadSuccessCopy(): string {
  return 'Candidate JSON download started locally.';
}

export function fullProjectRequestCandidateReviewCopyFailureCopy(): string {
  return 'The candidate JSON could not be copied. The current plan and local candidate review remain unchanged.';
}

export function fullProjectRequestCandidateReviewCopySuccessCopy(): string {
  return 'Candidate JSON copied locally.';
}

/** The review disclosure, download, and clipboard handoff share these exact canonical bytes. */
export function fullProjectRequestCandidateReviewCanonicalJson(
  candidate: ProjectIntentPlanV1,
): string {
  return serializeProjectIntentPlanV1(candidate);
}

export function fullProjectRequestComparisonSummaryUnavailableCopy(): string {
  return 'This local comparison is no longer current. The current plan was kept; stage a fresh candidate to compare it.';
}

export function fullProjectRequestComparisonSummaryFailureCopy(
  kind: 'copying' | 'downloading',
): string {
  return kind === 'copying'
    ? 'The comparison summary could not be copied. The current plan and candidate comparison remain unchanged.'
    : 'The comparison summary could not be downloaded. The current plan and candidate comparison remain unchanged.';
}

export function fullProjectRequestComparisonSummarySuccessCopy(
  kind: 'copying' | 'downloading',
): string {
  return kind === 'copying'
    ? 'Comparison summary copied locally.'
    : 'Comparison summary download started locally.';
}

export function fullProjectRequestRevisionBaselineSourceLabel(
  origin: ProjectIntentReviewOrigin | null,
): 'Local Companion Proposal' | 'Imported Plan' {
  return origin?.kind === 'generated-locally'
    ? 'Local Companion Proposal'
    : 'Imported Plan';
}

export const PROJECT_INTENT_REVISION_BASELINE_COPY =
  'The retained current comparison baseline is stored locally, unverified, and not approved. A revision is staged only for comparison; opening it sends nothing and a fresh preview and consent are required before any companion request.';

export const FULL_PROJECT_REQUEST_REMOTE_DATA_DISCLOSURE_ID =
  'full-project-remote-data-disclosure';

/** Keeps provider consent descriptions in their visible, DOM reading order. */
export function fullProjectRequestConsentDescribedBy(
  hasGoalSafetyIssue: boolean,
): string {
  return hasGoalSafetyIssue
    ? `full-project-goal-safety ${FULL_PROJECT_REQUEST_REMOTE_DATA_DISCLOSURE_ID}`
    : FULL_PROJECT_REQUEST_REMOTE_DATA_DISCLOSURE_ID;
}

export type TreatmentHandoffPendingKind =
  'preparing' | 'copying' | 'downloading' | 'reviewing';

export const PROJECT_INTENT_REVIEWER_ANNOTATIONS_BOUNDARY =
  'Reviewer annotations stay in this local review. “Agree” is not approval, does not change the plan, and cannot run a canary, queue Jobs, or authorize execution.';
export const PROJECT_INTENT_REVIEWER_NEXT_UNAVAILABLE_COPY =
  'The next unreviewed item is unavailable in this local review.';

export function fullProjectRequestReviewerNextScrollBehavior(
  reducedMotion: boolean,
): 'auto' | 'smooth' {
  return reducedMotion ? 'auto' : 'smooth';
}
export const PROJECT_INTENT_TREATMENT_HANDOFF_ANNOTATIONS_EXCLUSION =
  'Reviewer annotations are not included.';

export function fullProjectRequestReviewerNoteByteLength(note: string): number {
  return new TextEncoder().encode(note).byteLength;
}

export const PROJECT_INTENT_REVIEWER_NOTE_RECOVERY_COPY =
  'Use no more than 256 UTF-8 bytes and remove credentials, opaque encoded payloads, or unsafe control formatting.';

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
    ? 'Local review references changed'
    : 'Local review references unchanged';
}

export function fullProjectRequestRevisionSeed(
  plan: ProjectIntentPlanV1,
  origin: ProjectIntentReviewOrigin,
): { goal: string; representativeId: string; selectedIds: string[] } {
  return {
    goal: origin.kind === 'generated-locally' ? origin.requestedOutcome : '',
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
      '1970-01-01T00:00:00.000Z',
    ).draft,
  );
}

export function fullProjectRequestTreatmentHandoffSourceLabel(
  draft: ProjectIntentTreatmentHandoffReviewDraft,
): string {
  return draft.sourceOrigin === 'local-companion-unverified'
    ? 'Local companion proposal · Unverified'
    : 'Imported plan · Unverified';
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
  if (pending === 'preparing')
    return 'Preparing the AI Treatment handoff locally…';
  if (pending === 'copying') return 'Copying the AI Treatment handoff locally…';
  if (pending === 'downloading')
    return 'Preparing the AI Treatment handoff download locally…';
  if (pending === 'reviewing')
    return 'Opening a fresh AI Treatment review locally…';
  return null;
}

export function fullProjectRequestTreatmentHandoffPreparationFailureCopy(): string {
  return 'This Project Intent plan no longer matches the current local AI Treatment handoff boundary. Nothing was changed or sent. Keep the Project Intent Plan or review the current project and replayable batch.';
}

/** An explicit excluded-items return must outrank generic retained-surface focus restoration. */
export function fullProjectRequestReturnFocusTarget(value: {
  excludedItemsRequested: boolean;
  hasHandoff: boolean;
  returnedFromInactive: boolean;
}): 'review-lanes' | 'handoff' | null {
  if (value.excludedItemsRequested) return 'review-lanes';
  return value.returnedFromInactive && value.hasHandoff ? 'handoff' : null;
}

export interface FullProjectRequestWorkspaceProps {
  project: LibraryProject;
  onBack: () => void;
  /** UI-only dismissal guard for an already-sent planning request. */
  onPlanningChange?: (planning: boolean) => void;
  /** Reports bounded local draft or review work so the owning dialog can resolve it before close. */
  onLocalWorkChange?: (hasLocalWork: boolean) => void;
  /** Retained parents disable automatic companion polling while this surface is hidden. */
  active?: boolean;
  /** Opens a separate, fresh AI Treatment review with exact local handoff bytes. */
  onReviewInAiTreatment?: (canonicalText: string) => void | Promise<void>;
  /** Parent-reported terminal result for the exact local handoff request. */
  reviewInAiTreatmentOutcome?: 'applied' | 'kept' | 'unavailable' | null;
  /** Monotonic parent request to focus the separate review-lanes destination. */
  focusReviewLanesRequest?: number;
}

export type TransferState = 'local-only' | 'sent-or-may-have-been-sent';

/** Smaller requests retain the reviewed one-image planning path. */
export const FULL_PROJECT_REQUEST_VISUAL_ANALYSIS_THRESHOLD = 13;

export type FullProjectRequestVisualMode =
  'representative' | 'project-analysis';

export function fullProjectRequestVisualMode(
  previewableSelectedTargetCount: number,
): FullProjectRequestVisualMode {
  return Number.isSafeInteger(previewableSelectedTargetCount) &&
    previewableSelectedTargetCount >=
      FULL_PROJECT_REQUEST_VISUAL_ANALYSIS_THRESHOLD
    ? 'project-analysis'
    : 'representative';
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
    | 'goal'
    | 'profile'
    | 'membership'
    | 'representative'
    | 'thumbnail'
    | 'mode'
    | 'tokens'
    | 'details',
): boolean {
  return (
    change === 'goal' ||
    change === 'profile' ||
    change === 'membership' ||
    change === 'representative' ||
    change === 'thumbnail' ||
    change === 'mode' ||
    change === 'tokens' ||
    change === 'details'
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
  change: 'goal' | 'profile' | 'representative' | 'thumbnail' | 'membership',
): { consent: boolean; plan: boolean; preview: boolean } {
  return change === 'membership' || change === 'goal' || change === 'profile'
    ? { consent: true, plan: true, preview: false }
    : { consent: true, plan: true, preview: true };
}

/** Status is authority for which closed profiles this local companion offers. */
export function fullProjectRequestAvailableProfiles(
  value: Partial<Record<GeminiPlanningProfile, unknown>> | undefined,
): GeminiPlanningProfile[] {
  return (['fast', 'reasoning'] as const).filter(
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
  if (stage === 'request-sent') return 'Request sent';
  if (stage === 'provider-response') return 'Response checked';
  if (stage === 'correction') return 'Safe contract correction requested';
  if (stage === 'validating') return 'Validating plan';
  if (stage === 'plan-validated') return 'Plan validated';
  if (stage === 'failed') return 'Planning stopped safely';
  return 'Preparing reviewed preview';
}

export function fullProjectRequestErrorMessage(error: unknown): string {
  if (
    error instanceof Error &&
    (error as Error & { code?: unknown }).code === 'invalid-plan'
  ) {
    return 'Local AI returned a proposal that did not match the safe planning contract.';
  }
  return error instanceof Error
    ? error.message
    : 'Gemini planning could not create a valid plan.';
}

/** Fixed UI copy: never expose transport or provider-generated error text. */
export function fullProjectRequestPlanningFailureCopy(
  failure: LocalPlanningFailure,
): string {
  const transfer =
    failure.transfer === 'provider-not-contacted'
      ? 'This attempt did not contact Gemini.'
      : 'The request was sent or may have been sent and cannot be retracted.';
  return `${failure.reason} ${transfer} No automatic retry will run. The exact planning preview is unchanged; review it and confirm fresh consent before another provider attempt.`;
}

/** Provider advice uses anonymous p1… refs; only this local boundary reattaches slots. */
export function fullProjectRequestSkillAssignments(
  selected: RankedProcedureSkillV1,
  advice: ProcedureSkillCompanionResponseV1,
): readonly { readonly key: string; readonly value: boolean | number | string }[] | null {
  if (advice.applicability !== 'applicable') return null;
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
    failure.transfer === 'provider-not-contacted'
      ? 'This attempt did not contact Gemini.'
      : 'The request was sent or may have been sent and cannot be retracted.';
  return `${failure.reason} ${transfer} No automatic retry will run. The revision preview was cleared. Prepare a fresh revision preview and confirm fresh consent before another attempt.`;
}

/** Only the exact typed local-admission proof may clear the transfer receipt. */
export function fullProjectRequestTransferAfterPlanningFailure(
  previous: TransferState,
  failure: LocalPlanningFailure,
): TransferState {
  return previous === 'sent-or-may-have-been-sent' ||
    failure.transfer !== 'provider-not-contacted'
    ? 'sent-or-may-have-been-sent'
    : 'local-only';
}
