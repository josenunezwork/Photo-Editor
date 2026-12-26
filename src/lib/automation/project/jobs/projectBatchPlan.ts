import { type AutomationRecipe, type AutomationRecipeVariables } from '@/lib/automation/recipe/recipeTypes';
import { validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import { bindAutomationRecipeParameters } from '@/lib/automation/recipe/recipeVariables';
import type { LibraryProject } from '@/lib/library/types';
import { getPreset, type OpPreset } from '@/engine/ops/presets';
import { captureLookPresetSnapshotV1 } from '@/lib/automation/project/captureLookPresetSnapshot';
import { assertLookPresetSnapshotCoverage, type LookPresetSnapshotV1 } from '@/lib/automation/project/lookPresetSnapshots';
import { aiTreatmentReplaySafeRecipeErrors, validateAiTreatmentPortableLookSnapshots } from '@/lib/automation/project/aiTreatmentPlan';
import { isSourceFileContentWitness, type SourceFileWitness } from '@/lib/automation/core/sourceFileWitness';
import { assertProjectBatchActionPolicy, projectBatchActionPolicyErrors } from '@/lib/automation/project/projectBatchActionPolicy';
import { createDetachedProjectMissionScopeV1, type ProjectMissionScopeV1 } from '@/lib/automation/project/projectMissionScope';
import { validateProjectMissionScopeV1 } from '@/lib/automation/project/validateProjectMissionScope';

import type {
  AutomationJobPlan,
  AutomationJobPlannerProvenance,
  AutomationJobSubmission,
  AutomationProjectDocumentAttachmentMeta,
} from './types';
import { DEFAULT_AUTOMATION_JOBS_POLICY, utf8AutomationBytes } from './types';
import { fingerprintAdaptiveGoalEnvelopeV1, parseAdaptiveGoalEnvelopeV1, type AdaptiveGoalEnvelopeV1 } from './goalEnvelope';

const PROJECT_BATCH_KIND = 'project-batch-v1' as const;
const PROJECT_VERSION_PREFIX = 'project-updated-at:';
const MAX_DEDUPE_KEY_LENGTH = 512;

export interface ProjectBatchEnqueueRequest {
  /** Caller-generated idempotency key for this individual invocation. */
  dedupeKey: string;
  projectId: string;
  /** The version the user reviewed immediately before enqueueing. */
  projectUpdatedAt: number;
  /** Nonempty, project-order-preserving ids selected by the user. */
  documentRefIds: readonly string[];
  recipe: AutomationRecipe;
  variables?: AutomationRecipeVariables;
  pinned?: boolean;
  /** Resolves the exact current definition so a durable job never relies on an ID alone. */
  resolveLookPreset?: (presetId: string) => OpPreset | undefined;
  /**
   * Exact snapshots reviewed with an approved AI treatment. Presence is
   * meaningful: an empty array proves the reviewed recipe has no look step.
   * Ordinary automation omits this and continues to capture the live registry.
   */
  reviewedLookPresetSnapshots?: readonly LookPresetSnapshotV1[];
  /** Captured after foreground permission verification; never contains bytes. */
  handleWitnesses?: Readonly<Record<string, SourceFileWitness>>;
  approvedCanaryDocumentRefId?: string;
  plannerProvenance?: AutomationJobPlannerProvenance;
  /** Optional frozen Mission selection provenance; attachments remain authority. */
  projectMissionScope?: ProjectMissionScopeV1;
  /** Passed only after explicit envelope review; raw goals are never accepted here. */
  goalEnvelopeSnapshot?: AdaptiveGoalEnvelopeV1;
  envelopeFingerprint?: string;
  envelopeReviewedAt?: number;
}

export interface ProjectBatchPlan {
  projectId: string;
  projectName: string | null;
  projectUpdatedAt: number;
  documentRefIds: readonly string[];
  recipe: AutomationRecipe;
  variables: Readonly<Record<string, string>>;
  lookPresetSnapshots: readonly LookPresetSnapshotV1[];
  handleWitnesses: Readonly<Record<string, SourceFileWitness>>;
  approvedCanaryDocumentRefId: string | null;
  plannerProvenance: AutomationJobPlannerProvenance | null;
  projectMissionScope: ProjectMissionScopeV1 | null;
  goalEnvelopeSnapshot: AdaptiveGoalEnvelopeV1 | null;
  envelopeFingerprint: string | null;
}

/**
 * Recomputes the only digest which binds a reviewed adaptive envelope.  This
 * intentionally stays async (WebCrypto) and is called on both sides of every
 * foreground await in the UI handoff and again immediately before execution.
 * A persisted fingerprint is correlation evidence, never a substitute for
 * this recomputation.
 */
export async function assertAdaptiveEnvelopeFingerprint(
  request: Pick<ProjectBatchEnqueueRequest, 'goalEnvelopeSnapshot' | 'envelopeFingerprint'>,
): Promise<void> {
  if (request.goalEnvelopeSnapshot === undefined && request.envelopeFingerprint === undefined) return;
  const parsed = parseAdaptiveGoalEnvelopeV1(request.goalEnvelopeSnapshot);
  if (!parsed || typeof request.envelopeFingerprint !== 'string') {
    throw new Error('Adaptive Batch Treatment requires a valid reviewed local goal envelope.');
  }
  const fingerprint = await fingerprintAdaptiveGoalEnvelopeV1(parsed);
  if (fingerprint !== request.envelopeFingerprint) {
    throw new Error('The reviewed Adaptive Goal Envelope changed. Review it again before queueing.');
  }
}

function exactOrderedIds(project: LibraryProject): string[] {
  return project.documents.map((document) => document.id);
}

function isProjectOrderPreservingSubset(documentRefIds: readonly string[], projectDocumentRefIds: readonly string[]): boolean {
  if (documentRefIds.length === 0 || new Set(documentRefIds).size !== documentRefIds.length) return false;
  let selectedIndex = 0;
  for (const projectDocumentRefId of projectDocumentRefIds) {
    if (documentRefIds[selectedIndex] === projectDocumentRefId) selectedIndex += 1;
  }
  return selectedIndex === documentRefIds.length;
}

function requireProjectMatch(request: Pick<ProjectBatchEnqueueRequest, 'projectId' | 'projectUpdatedAt' | 'documentRefIds'>, project: LibraryProject): void {
  if (request.projectId !== project.id) throw new Error('The selected project no longer exists.');
  if (!Number.isFinite(request.projectUpdatedAt) || request.projectUpdatedAt !== project.updatedAt) {
    throw new Error('This project changed after review. Review it again before running automation.');
  }
  if (!isProjectOrderPreservingSubset(request.documentRefIds, exactOrderedIds(project))) {
    throw new Error('The selected project documents changed or are out of order after review. Review them again before running automation.');
  }
}

function deepCloneRecipe(recipe: AutomationRecipe): AutomationRecipe {
  return JSON.parse(JSON.stringify(recipe)) as AutomationRecipe;
}

function projectAttachments(project: LibraryProject, documentRefIds: readonly string[], handleWitnesses: Readonly<Record<string, SourceFileWitness>> = {}, approvedCanaryDocumentRefId?: string): AutomationProjectDocumentAttachmentMeta[] {
  const selectedDocumentRefIds = new Set(documentRefIds);
  return project.documents.filter((document) => selectedDocumentRefIds.has(document.id)).map((document) => ({
    kind: 'project-document',
    id: `project-document:${project.id}:${document.id}`,
    projectId: project.id,
    documentRefId: document.id,
    name: document.title,
    ...(document.source.kind === 'handle' && handleWitnesses[document.id] ? { sourceWitness: { ...handleWitnesses[document.id] } } : {}),
    ...(document.id === approvedCanaryDocumentRefId ? { approvedCanary: true as const } : {}),
  }));
}

function snapshotLookPresets(recipe: AutomationRecipe, resolve: (presetId: string) => OpPreset | undefined): LookPresetSnapshotV1[] {
  const snapshots: LookPresetSnapshotV1[] = [];
  for (const step of recipe.steps) {
    if (step.type !== 'apply-look-preset' || snapshots.some((preset) => preset.id === step.presetId)) continue;
    const preset = resolve(step.presetId);
    if (!preset || preset.id !== step.presetId || preset.nodes.length === 0) {
      throw new Error(`Look preset “${step.presetId}” is unavailable. Review the automation recipe before queueing it.`);
    }
    snapshots.push(captureLookPresetSnapshotV1(preset));
  }
  return snapshots;
}

/**
 * Detached, strictly validated review material that can survive foreground
 * source preflight. It is intentionally not a durable job: callers still
 * must validate the current project and bind source witnesses before queueing.
 */
export interface ProjectBatchSubmissionReview {
  hasReviewedLookPresetSnapshots: boolean;
  lookPresetSnapshots: LookPresetSnapshotV1[];
  recipeSnapshot: AutomationRecipe;
  projectMissionScope: ProjectMissionScopeV1 | null;
}

function validateProjectMissionScopeForBatch(
  request: ProjectBatchEnqueueRequest,
  project: LibraryProject,
): ProjectMissionScopeV1 | null {
  if (request.projectMissionScope === undefined) return null;
  const scope = validateProjectMissionScopeV1(request.projectMissionScope, project.documents);
  if (request.plannerProvenance?.planSource !== 'local-companion' || request.reviewedLookPresetSnapshots === undefined) {
    throw new Error('Project Mission provenance requires a local-companion AI treatment and reviewed look snapshot collection.');
  }
  if (request.approvedCanaryDocumentRefId !== scope.representativeDocumentRefId) {
    throw new Error('Project Mission provenance requires its representative as the sole approved canary.');
  }
  if (request.documentRefIds.length !== scope.documentRefIds.length
    || request.documentRefIds.some((id, index) => id !== scope.documentRefIds[index])) {
    throw new Error('Project Mission provenance must match the exact reviewed target order.');
  }
  return createDetachedProjectMissionScopeV1(scope);
}

function createProjectBatchPlan(
  request: ProjectBatchEnqueueRequest,
  project: LibraryProject,
  reviewed: Pick<ProjectBatchSubmissionReview, 'hasReviewedLookPresetSnapshots' | 'lookPresetSnapshots' | 'recipeSnapshot' | 'projectMissionScope'>,
  handleWitnesses: Readonly<Record<string, SourceFileWitness>> = {},
): AutomationJobPlan {
  return {
    schemaVersion: 1,
    kind: PROJECT_BATCH_KIND,
    recipeId: reviewed.recipeSnapshot.id,
    recipeVersion: `${PROJECT_VERSION_PREFIX}${project.updatedAt}`,
    recipeSnapshot: reviewed.recipeSnapshot,
    target: { kind: 'project', projectId: project.id, projectName: project.name.slice(0, 256) },
    // The snapshot has already resolved its parameters. Persisting arbitrary
    // variable names or values would add privacy-sensitive metadata for no
    // replay benefit, so the generic parameter slot remains empty.
    parameters: {},
    attachments: projectAttachments(project, request.documentRefIds, handleWitnesses, request.approvedCanaryDocumentRefId),
    steps: [
      { id: 'preflight', label: 'Verify Project', sideEffect: 'none' },
      { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' },
      { id: 'record-report', label: 'Record Batch Report', sideEffect: 'none' },
    ],
    ...(reviewed.hasReviewedLookPresetSnapshots || reviewed.lookPresetSnapshots.length > 0 ? { lookPresetSnapshots: reviewed.lookPresetSnapshots } : {}),
    ...(request.plannerProvenance ? { plannerProvenance: { ...request.plannerProvenance } } : {}),
    ...(reviewed.projectMissionScope ? { projectMissionScope: createDetachedProjectMissionScopeV1(reviewed.projectMissionScope) } : {}),
    ...(request.goalEnvelopeSnapshot ? {
      goalEnvelopeSnapshot: request.goalEnvelopeSnapshot,
      envelopeFingerprint: request.envelopeFingerprint!,
      envelopeProvenance: { kind: 'reviewed-adaptive-envelope-v1' as const, reviewedAt: request.envelopeReviewedAt!, approvedCanaryDocumentRefId: request.approvedCanaryDocumentRefId! },
    } : {}),
  };
}

function assertScopeBearingPlanWithinDurableLimit(plan: AutomationJobPlan): void {
  if (plan.projectMissionScope && utf8AutomationBytes(plan) > DEFAULT_AUTOMATION_JOBS_POLICY.maxPlanBytes) {
    throw new Error(`Project Mission automation plan exceeds the ${DEFAULT_AUTOMATION_JOBS_POLICY.maxPlanBytes}-byte durable plan limit. Narrow the reviewed target set before queueing it.`);
  }
}

/**
 * Validates the operator-reviewed portion of a project batch without reading a
 * source or constructing a durable job. This is intentionally usable before a
 * File System Access permission prompt: handle witnesses are captured only
 * afterwards and remain mandatory in {@link buildProjectBatchSubmission}.
 */
function validateProjectBatchReview(
  request: ProjectBatchEnqueueRequest,
  project: LibraryProject,
): ProjectBatchSubmissionReview {
  requireProjectMatch(request, project);
  if (request.goalEnvelopeSnapshot !== undefined || request.envelopeFingerprint !== undefined || request.envelopeReviewedAt !== undefined) {
    const envelope = parseAdaptiveGoalEnvelopeV1(request.goalEnvelopeSnapshot);
    const locallyMeasurable = envelope?.measurement.scope === 'active-layer'
      && envelope.measurement.metrics.every((metric) => metric === 'opacity-basis-points' || metric === 'visibility-basis-points')
      && envelope.requiredPostconditions.every((condition) => condition.metric === 'opacity-basis-points' || condition.metric === 'visibility-basis-points');
    const opacityOnly = envelope?.operations.every((entry) => entry.operation === 'set-layer-opacity');
    if (!envelope || !locallyMeasurable || !opacityOnly || typeof request.envelopeFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(request.envelopeFingerprint)
      || !Number.isFinite(request.envelopeReviewedAt) || !request.approvedCanaryDocumentRefId
      || request.documentRefIds.length > envelope.maxTargets || envelope.maxMutationsPerTarget > 16) {
      throw new Error('Adaptive Batch Treatment requires one reviewed canary, a valid local goal envelope, and its fingerprint.');
    }
  }
  const projectMissionScope = validateProjectMissionScopeForBatch(request, project);
  if (!request.dedupeKey.trim() || request.dedupeKey.length > MAX_DEDUPE_KEY_LENGTH) {
    throw new Error(`Project batch invocation keys must be between 1 and ${MAX_DEDUPE_KEY_LENGTH} characters.`);
  }
  const isAiApproval = request.plannerProvenance !== undefined || request.reviewedLookPresetSnapshots !== undefined;
  if (isAiApproval && (request.plannerProvenance === undefined || request.reviewedLookPresetSnapshots === undefined)) {
    throw new Error('Approved AI treatment jobs require one correlated provenance record and reviewed snapshot collection.');
  }
  const binding = bindAutomationRecipeParameters(request.recipe, request.variables);
  const recipeSnapshot = deepCloneRecipe(binding.recipe);
  // Parameters are intentionally removed only after resolving all tokens. A
  // durable retry must never depend on a UI form or custom-recipe lookup.
  delete recipeSnapshot.parameters;
  const validation = validateAutomationRecipe(recipeSnapshot);
  if (!validation.ok) throw new Error(`Resolved automation recipe is invalid: ${validation.errors.join(' ')}`);
  assertProjectBatchActionPolicy(recipeSnapshot);
  // An approved AI artifact is the durable authority for its portable look.
  // Validate and clone before constructing a plan or touching the job store;
  // in particular, do not consult a mutable preset registry on this path.
  const hasReviewedLookPresetSnapshots = request.reviewedLookPresetSnapshots !== undefined;
  const lookPresetSnapshots = hasReviewedLookPresetSnapshots
    ? assertLookPresetSnapshotCoverage(recipeSnapshot, request.reviewedLookPresetSnapshots)
    : snapshotLookPresets(recipeSnapshot, request.resolveLookPreset ?? getPreset);
  if (isAiApproval) {
    const replayErrors = aiTreatmentReplaySafeRecipeErrors(recipeSnapshot);
    if (replayErrors.length > 0) throw new Error(`Approved AI treatment recipe is invalid: ${replayErrors.join(' ')}`);
    const hasPortableLook = recipeSnapshot.steps.some((step) => step.type === 'apply-look-preset');
    if (hasPortableLook) validateAiTreatmentPortableLookSnapshots(lookPresetSnapshots);
    else if (lookPresetSnapshots.length !== 0) throw new Error('Standard AI treatments must retain an explicit empty reviewed snapshot collection.');
  }
  const review = { hasReviewedLookPresetSnapshots, lookPresetSnapshots, recipeSnapshot, projectMissionScope };
  // This deliberately excludes witnesses, which are not allowed until a later
  // foreground permission step. If the immutable reviewed material alone is
  // too large, reject before any permission prompt or source read occurs.
  assertScopeBearingPlanWithinDurableLimit(createProjectBatchPlan(request, project, review));
  return review;
}

/**
 * Runs only reviewed request, project, recipe, and look validation. It never
 * reads a handle and never returns a persistable job; callers must pass the
 * detached result to the durable builder after foreground source-witness
 * preflight succeeds. This prevents a mutable ordinary-look resolver from
 * changing the reviewed treatment during an awaited permission prompt.
 */
export function validateProjectBatchSubmissionReview(
  request: ProjectBatchEnqueueRequest,
  project: LibraryProject,
): ProjectBatchSubmissionReview {
  assertProjectBatchActionPolicy(request.recipe);
  return validateProjectBatchReview(request, project);
}

function validateReviewedProjectBatchReview(
  request: ProjectBatchEnqueueRequest,
  project: LibraryProject,
  reviewed: ProjectBatchSubmissionReview,
): ProjectBatchSubmissionReview {
  // The fresh project check remains mandatory after preflight, but this path
  // deliberately never consults the mutable look resolver again.
  requireProjectMatch(request, project);
  const projectMissionScope = validateProjectMissionScopeForBatch(request, project);
  if (JSON.stringify(projectMissionScope) !== JSON.stringify(reviewed.projectMissionScope ?? null)) {
    throw new Error('The reviewed Project Mission provenance changed before it could be queued. Review it again before running automation.');
  }
  const binding = bindAutomationRecipeParameters(request.recipe, request.variables);
  const currentRecipeSnapshot = deepCloneRecipe(binding.recipe);
  delete currentRecipeSnapshot.parameters;
  if (JSON.stringify(currentRecipeSnapshot) !== JSON.stringify(reviewed.recipeSnapshot)) {
    throw new Error('The reviewed automation recipe changed before it could be queued. Review it again before running automation.');
  }
  const validation = validateAutomationRecipe(reviewed.recipeSnapshot);
  if (!validation.ok) throw new Error(`Resolved automation recipe is invalid: ${validation.errors.join(' ')}`);
  assertProjectBatchActionPolicy(reviewed.recipeSnapshot);
  const hasReviewedLookPresetSnapshots = request.reviewedLookPresetSnapshots !== undefined;
  if (hasReviewedLookPresetSnapshots !== reviewed.hasReviewedLookPresetSnapshots) {
    throw new Error('The reviewed automation look snapshots changed before it could be queued. Review it again before running automation.');
  }
  const lookPresetSnapshots = assertLookPresetSnapshotCoverage(reviewed.recipeSnapshot, reviewed.lookPresetSnapshots);
  const isAiApproval = request.plannerProvenance !== undefined || request.reviewedLookPresetSnapshots !== undefined;
  if (isAiApproval && (request.plannerProvenance === undefined || request.reviewedLookPresetSnapshots === undefined)) {
    throw new Error('Approved AI treatment jobs require one correlated provenance record and reviewed snapshot collection.');
  }
  if (isAiApproval) {
    const replayErrors = aiTreatmentReplaySafeRecipeErrors(reviewed.recipeSnapshot);
    if (replayErrors.length > 0) throw new Error(`Approved AI treatment recipe is invalid: ${replayErrors.join(' ')}`);
    const hasPortableLook = reviewed.recipeSnapshot.steps.some((step) => step.type === 'apply-look-preset');
    if (hasPortableLook) validateAiTreatmentPortableLookSnapshots(lookPresetSnapshots);
    else if (lookPresetSnapshots.length !== 0) throw new Error('Standard AI treatments must retain an explicit empty reviewed snapshot collection.');
  }
  return {
    hasReviewedLookPresetSnapshots,
    lookPresetSnapshots,
    recipeSnapshot: deepCloneRecipe(reviewed.recipeSnapshot),
    projectMissionScope: projectMissionScope ? createDetachedProjectMissionScopeV1(projectMissionScope) : null,
  };
}

/** Builds a fully bound, metadata-only plan safe to store in the jobs database. */
export function buildProjectBatchSubmission(
  request: ProjectBatchEnqueueRequest,
  project: LibraryProject,
  reviewed?: ProjectBatchSubmissionReview,
): AutomationJobSubmission {
  assertProjectBatchActionPolicy(request.recipe);
  const { hasReviewedLookPresetSnapshots, lookPresetSnapshots, recipeSnapshot, projectMissionScope } = reviewed
    ? validateReviewedProjectBatchReview(request, project, reviewed)
    : validateProjectBatchReview(request, project);
  // Every newly queued handle-backed project job must carry a byte-exact
  // witness. Older v1 records remain decodable so their runtime can fail
  // closed with a clear re-review path instead of silently changing meaning.
  for (const document of project.documents) {
    if (request.documentRefIds.includes(document.id) && document.source.kind === 'handle'
      && !isSourceFileContentWitness(request.handleWitnesses?.[document.id])) {
      throw new Error('Re-grant each original file and review this automation again before queueing it.');
    }
  }

  const plan = createProjectBatchPlan(
    request,
    project,
    { hasReviewedLookPresetSnapshots, lookPresetSnapshots, recipeSnapshot, projectMissionScope },
    request.handleWitnesses,
  );
  // Witnesses can only increase the exact durable payload, so repeat the same
  // limit check after foreground preflight bound them into the plan.
  assertScopeBearingPlanWithinDurableLimit(plan);
  return { dedupeKey: request.dedupeKey, plan, ...(request.pinned === undefined ? {} : { pinned: request.pinned }) };
}

/** Strictly narrows a generic durable job plan to this coordinator’s domain. */
export function decodeProjectBatchPlan(plan: AutomationJobPlan): ProjectBatchPlan | null {
  if (plan.kind !== PROJECT_BATCH_KIND || plan.target.kind !== 'project') return null;
  if (!plan.recipeVersion.startsWith(PROJECT_VERSION_PREFIX)) return null;
  const updatedAt = Number(plan.recipeVersion.slice(PROJECT_VERSION_PREFIX.length));
  if (!Number.isSafeInteger(updatedAt) || updatedAt < 0 || plan.recipeSnapshot.parameters !== undefined) return null;
  const recipeValidation = validateAutomationRecipe(plan.recipeSnapshot);
  if (!recipeValidation.ok || plan.recipeSnapshot.id !== plan.recipeId) return null;
  if (projectBatchActionPolicyErrors(plan.recipeSnapshot).length > 0) return null;
  if (plan.steps.length !== 3
    || plan.steps[0]?.id !== 'preflight' || plan.steps[0].sideEffect !== 'none'
    || plan.steps[1]?.id !== 'run-batch' || plan.steps[1].sideEffect !== 'external'
    || plan.steps[2]?.id !== 'record-report' || plan.steps[2].sideEffect !== 'none') return null;
  const projectId = plan.target.projectId;
  if (!plan.attachments.every((entry): entry is AutomationProjectDocumentAttachmentMeta => entry.kind === 'project-document' && entry.projectId === projectId)) return null;
  const documentRefIds = plan.attachments.map((entry) => entry.documentRefId);
  if (documentRefIds.length === 0 || new Set(documentRefIds).size !== documentRefIds.length) return null;
  if (Object.keys(plan.parameters).length !== 0) return null;
  const handleWitnesses: Record<string, SourceFileWitness> = {};
  const approvedCanaryAttachments = plan.attachments.filter((attachment) => attachment.kind === 'project-document' && attachment.approvedCanary);
  if (approvedCanaryAttachments.length > 1) return null;
  for (const attachment of plan.attachments) {
    if (attachment.kind === 'project-document' && attachment.sourceWitness) handleWitnesses[attachment.documentRefId] = attachment.sourceWitness;
  }
  let projectMissionScope: ProjectMissionScopeV1 | null = null;
  if (plan.projectMissionScope !== undefined) {
    try { projectMissionScope = createDetachedProjectMissionScopeV1(plan.projectMissionScope); } catch { return null; }
    if (projectMissionScope.documentRefIds.length !== documentRefIds.length
      || projectMissionScope.documentRefIds.some((id, index) => id !== documentRefIds[index])
      || approvedCanaryAttachments.length !== 1
      || approvedCanaryAttachments[0]?.documentRefId !== projectMissionScope.representativeDocumentRefId
      || plan.plannerProvenance?.planSource !== 'local-companion'
      || plan.lookPresetSnapshots === undefined) return null;
  }
  if (plan.goalEnvelopeSnapshot) {
    const envelope = plan.goalEnvelopeSnapshot;
    const localMetrics = new Set(['opacity-basis-points', 'visibility-basis-points']);
    const exportOnly = plan.recipeSnapshot.steps.some((step) => step.type === 'export')
      && plan.recipeSnapshot.steps.every((step) => step.type === 'export' || step.type === 'operator-note');
    if (approvedCanaryAttachments.length !== 1
      || approvedCanaryAttachments[0]?.documentRefId !== plan.envelopeProvenance?.approvedCanaryDocumentRefId
      || documentRefIds.length > envelope.maxTargets
      || envelope.measurement.scope !== 'active-layer'
      || envelope.measurement.maxSamples < 1 || envelope.measurement.maxSamples > 1_000
      || !envelope.measurement.metrics.every((metric) => localMetrics.has(metric))
      || !envelope.requiredPostconditions.every((condition) => localMetrics.has(condition.metric))
      || !envelope.operations.every((operation) => operation.operation === 'set-layer-opacity')
      || !exportOnly) return null;
  }
  return { projectId, projectName: plan.target.projectName ?? null, projectUpdatedAt: updatedAt, documentRefIds, recipe: deepCloneRecipe(plan.recipeSnapshot), variables: {}, lookPresetSnapshots: (plan.lookPresetSnapshots ?? []).map((preset) => JSON.parse(JSON.stringify(preset)) as LookPresetSnapshotV1), handleWitnesses, approvedCanaryDocumentRefId: approvedCanaryAttachments[0]?.documentRefId ?? null, plannerProvenance: plan.plannerProvenance ? { ...plan.plannerProvenance } : null, projectMissionScope, goalEnvelopeSnapshot: plan.goalEnvelopeSnapshot ?? null, envelopeFingerprint: plan.envelopeFingerprint ?? null };
}

export function assertProjectBatchProjectCurrent(plan: ProjectBatchPlan, project: LibraryProject | null, _resolveLookPreset: (presetId: string) => OpPreset | undefined = getPreset): asserts project is LibraryProject {
  if (!project || project.id !== plan.projectId) throw new Error('This project was deleted before automation could begin.');
  if (project.updatedAt !== plan.projectUpdatedAt) throw new Error('This project changed after the automation run was queued.');
  if (!isProjectOrderPreservingSubset(plan.documentRefIds, exactOrderedIds(project))) {
    throw new Error('The selected project documents changed or are out of order after the automation run was queued.');
  }
  // V1 snapshots are the durable replay authority. A later mutable registry
  // edit or removal must not invalidate a job the operator already reviewed.
}
