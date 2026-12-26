import {
  AUTOMATION_PHOTO_ACTIONS,
  automationRecipeDefaultVariables,
  automationRecipeStats,
  bindAutomationRecipeParameters,
  validateAutomationRecipe,
  type AutomationRecipeStep,
  type AutomationRecipe,
  type AutomationRecipeStats,
  type AutomationRecipeVariables,
} from '@/lib/automation/recipe/recipes';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  aiTreatmentPlanLookPresetSnapshots,
  aiTreatmentReplaySafeRecipeErrors,
  parseAiTreatmentPlanArtifact,
  validateAiTreatmentPortableLookSnapshots,
  type AiTreatmentPlanArtifact,
} from '@/lib/automation/project/aiTreatmentPlan';
import {
  isSourceFileWitness,
  type SourceFileWitness,
} from '@/lib/automation/core/sourceFileWitness';
import type { AutomationJobPlannerProvenance } from '@/lib/automation/project/jobs/index';
import {
  resolveGeminiPlanningProfile,
  type GeminiPlanningProfile,
} from '@/lib/automation/provider/providerDefaults';
import {
  assertLookPresetSnapshotCoverage,
  serializeLookPresetSnapshotsCanonical,
  type LookPresetSnapshotV1,
} from '@/lib/automation/project/lookPresetSnapshots';
import { builtInRecipeStepLabel } from '@/lib/automation/recipe/builtInRecipeFit';
import { recordedStepLabel } from '@/ui/automation/shared/recordedStepLabel';
import { projectBatchActionPolicyErrors } from '@/lib/automation/project/projectBatchActionPolicy';
import { createDetachedProjectMissionScopeV1, type ProjectMissionScopeV1 } from '@/lib/automation/project/projectMissionScope';
import { canonicalProjectMissionScopeV1Json } from '@/lib/automation/project/validateProjectMissionScope';
import { parseAdaptiveGoalEnvelopeV1, type AdaptiveGoalEnvelopeV1 } from '@/lib/automation/project/jobs/goalEnvelope';
import { fingerprintAdaptiveGoalEnvelopeV1 } from '@/lib/automation/project/jobs/goalEnvelope';
import { buildAdaptiveSubmissionFromCanary, type AdaptiveCanaryResult } from '@/lib/automation/project/jobs/adaptiveCanary';

export type ProjectAutomationSourceFidelity =
  'handle' | 'placeholder' | 'snapshot';

export interface ProjectAutomationSourceSummary {
  fidelity: ProjectAutomationSourceFidelity;
  refId: string;
  status: 'ready' | 'skipped' | 'verification-needed';
  title: string;
  detail: string;
}

export interface ProjectAutomationSourceCounts {
  handle: number;
  permissionCheck: number;
  placeholder: number;
  readySnapshots: number;
  snapshot: number;
  unavailable: number;
}

export interface ProjectAutomationReviewedStep {
  detail: string | null;
  index: number;
  label: string;
  type: AutomationRecipeStep['type'];
}

export interface ProjectAutomationPlan {
  documentRefIds: string[];
  projectId: string;
  projectUpdatedAt: number;
  recipe: AutomationRecipe;
  sourceCounts: ProjectAutomationSourceCounts;
  sourceSummary: ProjectAutomationSourceSummary[];
  reviewedSteps: ProjectAutomationReviewedStep[];
  stats: AutomationRecipeStats;
  variables: Record<string, string>;
}

export interface ProjectAutomationPlanValidation {
  errors: string[];
  plan: ProjectAutomationPlan | null;
}

export interface ProjectAutomationSubmission {
  /** Ordered project-ref snapshot. The executor resolves exactly these refs. */
  documentRefIds: readonly string[];
  /** Bounded invocation key: reused only if this same enqueue is retried. */
  dedupeKey: string;
  /** Alias used by callers that treat enqueue as an idempotent command. */
  idempotencyKey: string;
  /** Bounded deterministic audit marker for the resolved project plan. */
  planFingerprint: string;
  projectId: string;
  /** Optimistic concurrency marker captured when the operator pressed Run. */
  projectUpdatedAt: number;
  /** Deep-cloned, parameter-bound recipe; preview never materializes a source. */
  recipe: AutomationRecipe;
  variables: Record<string, string>;
  /** Every approved canary binds its ref; a handle additionally binds a witness. */
  canarySource?: { documentRefId: string; witness?: SourceFileWitness };
  /** Present only after an approved AI treatment; never includes its raw goal. */
  plannerProvenance?: AutomationJobPlannerProvenance;
  /**
   * Exact look definitions reviewed in an approved AI artifact. Unlike an
   * omitted field, [] intentionally states that the AI recipe has no look.
   */
  reviewedLookPresetSnapshots?: LookPresetSnapshotV1[];
  /**
   * Optional, local-only Mission selection provenance. It is accepted only at
   * the sealed local-companion AI approval boundary, never as generic batch
   * authority.
   */
  projectMissionScope?: ProjectMissionScopeV1;
  /** Closed numeric local-only authority; raw goals never cross this boundary. */
  adaptiveEnvelope?: {
    readonly envelope: AdaptiveGoalEnvelopeV1;
    readonly fingerprint: string;
    readonly reviewedAt: number;
  };
}

export interface AiTreatmentApprovalContext {
  intentMode: AutomationJobPlannerProvenance['intentMode'];
  plannerRole: AutomationJobPlannerProvenance['plannerRole'];
  planSource: AutomationJobPlannerProvenance['planSource'];
  /** Present only after the local companion emitted its final safe receipt. */
  planningActivity?: AutomationJobPlannerProvenance['planningActivity'];
}

/** Builds the intentionally small AI approval handoff, excluding artifact.goal and all inputs. */
export function aiTreatmentApprovalProvenance(
  artifact: Pick<
    AiTreatmentPlanArtifact,
    'providerLabel' | 'modelLabel' | 'planFingerprint' | 'createdAt'
  >,
  context: AiTreatmentApprovalContext,
): AutomationJobPlannerProvenance {
  return {
    kind: 'ai-treatment-plan-v1',
    providerLabel: artifact.providerLabel,
    modelLabel: artifact.modelLabel,
    planFingerprint: artifact.planFingerprint,
    plannedAt: artifact.createdAt,
    planSource: context.planSource,
    intentMode: context.intentMode,
    plannerRole: context.plannerRole,
    ...(context.planSource === 'local-companion' && context.planningActivity
      ? { planningActivity: { ...context.planningActivity } }
      : {}),
  };
}

/**
 * Projects the final, already-sanitized companion activity into the only
 * durable model receipt. The profile supplies product budgets; activity only
 * proves that a validated plan was observed in one of those bounded rounds.
 */
export function aiTreatmentPlanningActivityProvenance(
  profile: GeminiPlanningProfile,
  activity: { maxRounds: number; round: number; stage: string } | null,
): AutomationJobPlannerProvenance['planningActivity'] | undefined {
  const route = resolveGeminiPlanningProfile(profile);
  if (
    !activity ||
    activity.stage !== 'plan-validated' ||
    activity.maxRounds !== route.maxRounds ||
    !Number.isSafeInteger(activity.round) ||
    activity.round < 1 ||
    activity.round > route.maxRounds
  )
    return undefined;
  return {
    kind: 'planning-activity-v1',
    maxRounds: route.maxRounds,
    maxOutputTokens: route.maxOutputTokens,
    observedRound: activity.round,
    finalStage: 'plan-validated',
    thinkingLevel: route.thinkingLevel,
  };
}

const AI_TREATMENT_NAME_CATEGORY_LIMIT = 2;
const AI_TREATMENT_NAME_REMAINING_CATEGORY_LIMIT = 63;
const AI_TREATMENT_PLAN_MARKER_PATTERN = /([0-9a-f]{8})$/;

/**
 * Projects a non-sensitive, bounded treatment label from immutable operation
 * kinds only. In particular, it must never use planner prose or text content.
 */
export function projectAutomationAiTreatmentJobName(
  recipe: Pick<AutomationRecipe, 'steps'>,
  planFingerprint: string,
  hidePlanMarker = false,
): string {
  const categories: string[] = [];
  const addCategory = (category: string | undefined) => {
    if (category && !categories.includes(category)) categories.push(category);
  };

  for (const step of recipe.steps) {
    if (step.type === 'apply-photo-action') {
      addCategory(
        AUTOMATION_PHOTO_ACTIONS.find((action) => action.id === step.action)
          ?.label,
      );
    } else if (step.type === 'add-text-layer') {
      addCategory('Text');
    } else if (step.type === 'resize-canvas') {
      addCategory('Resize');
    } else if (step.type === 'apply-look-preset') {
      addCategory('Look');
    }
  }

  const visibleCategories = categories.slice(
    0,
    AI_TREATMENT_NAME_CATEGORY_LIMIT,
  );
  const remainingCategoryCount = Math.min(
    Math.max(categories.length - visibleCategories.length, 0),
    AI_TREATMENT_NAME_REMAINING_CATEGORY_LIMIT,
  );
  const categoryLabel =
    [
      ...visibleCategories,
      ...(remainingCategoryCount > 0 ? [`+${remainingCategoryCount}`] : []),
    ].join(', ') || 'No Mutations';
  const marker =
    AI_TREATMENT_PLAN_MARKER_PATTERN.exec(planFingerprint)?.[1] ?? '00000000';

  return hidePlanMarker
    ? `AI Treatment · ${categoryLabel}`
    : `AI Treatment · ${categoryLabel} · ${marker}`;
}

/**
 * Durable AI jobs retain executable reviewed steps, not the planner's creative
 * prose. Only fields that can be non-executable recipe narration are projected.
 */
export function projectAutomationAiTreatmentRecipe(
  artifact: AiTreatmentPlanArtifact,
  hidePlanMarker = false,
): AutomationRecipe {
  const recipe = JSON.parse(
    JSON.stringify(artifact.recipeSnapshot),
  ) as AutomationRecipe;
  return {
    ...recipe,
    id: `ai-treatment-${artifact.planFingerprint.slice(-16)}`,
    name: projectAutomationAiTreatmentJobName(
      recipe,
      artifact.planFingerprint,
      hidePlanMarker,
    ),
    description: 'Approved AI treatment recipe.',
    tags: ['ai-treatment'],
  };
}

/** Minimal, durable-jobs-compatible acknowledgement. It intentionally is not progress or a result. */
export interface ProjectAutomationJobReceipt {
  dedupeKey: string;
  jobId: string;
  /** `deduped` means an existing durable record, never an assumed queue state. */
  status: 'created' | 'deduped';
  durableStatus: import('@/lib/automation/project/jobs/index').AutomationJobStatus;
}

function sourceSummary(
  ref: LibraryDocumentRef,
): ProjectAutomationSourceSummary {
  // A run reads saved photos and original files; it has no reader for a desktop folder link.
  if (ref.source.kind === 'folder') {
    return {
      fidelity: 'handle',
      refId: ref.id,
      status: 'skipped',
      title: ref.title,
      detail: 'Linked from a folder. Open it and save it to this project first.',
    };
  }

  if (ref.source.kind === 'handle') {
    return {
      fidelity: 'handle',
      refId: ref.id,
      status: 'verification-needed',
      title: ref.title,
      detail:
        'Original file. If it can’t be read when the run starts, it is skipped.',
    };
  }

  if (ref.source.kind === 'snapshot') {
    return {
      fidelity: 'snapshot',
      refId: ref.id,
      status: 'ready',
      title: ref.title,
      detail: 'Saved in this project.',
    };
  }

  return {
    fidelity: 'placeholder',
    refId: ref.id,
    status: 'skipped',
    title: ref.title,
    detail:
      ref.source.reason === 'remote-handle'
        ? 'The original file is on another device.'
        : 'Still in the cloud. Download it first.',
  };
}

export function summarizeProjectAutomationSources(
  documents: readonly LibraryDocumentRef[],
): ProjectAutomationSourceSummary[] {
  return documents.map(sourceSummary);
}

export function countProjectAutomationSources(
  sources: readonly ProjectAutomationSourceSummary[],
): ProjectAutomationSourceCounts {
  return sources.reduce<ProjectAutomationSourceCounts>(
    (counts, source) => ({
      handle: counts.handle + Number(source.fidelity === 'handle'),
      permissionCheck:
        counts.permissionCheck +
        Number(source.status === 'verification-needed'),
      placeholder:
        counts.placeholder + Number(source.fidelity === 'placeholder'),
      readySnapshots:
        counts.readySnapshots +
        Number(source.fidelity === 'snapshot' && source.status === 'ready'),
      snapshot: counts.snapshot + Number(source.fidelity === 'snapshot'),
      unavailable: counts.unavailable + Number(source.status === 'skipped'),
    }),
    {
      handle: 0,
      permissionCheck: 0,
      placeholder: 0,
      readySnapshots: 0,
      snapshot: 0,
      unavailable: 0,
    },
  );
}

export function projectAutomationDefaultVariables(
  recipe: AutomationRecipe,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(automationRecipeDefaultVariables(recipe)).map(
      ([key, value]) => [key, String(value)],
    ),
  );
}

export function projectAutomationDocumentRefIds(
  project: Pick<LibraryProject, 'documents'>,
): string[] {
  return project.documents.map((document) => document.id);
}

/** Documents that can be selected for a canary or durable project treatment. */
export function projectAutomationEligibleDocumentRefIds(
  project: Pick<LibraryProject, 'documents'>,
): string[] {
  return summarizeProjectAutomationSources(project.documents)
    .filter((source) => source.status !== 'skipped')
    .map((source) => source.refId);
}

/** Reject imported plans when their frozen scope no longer matches this project review. */
export function validateAiTreatmentPlanForProject(
  project: Pick<LibraryProject, 'id' | 'updatedAt' | 'documents'>,
  artifact: AiTreatmentPlanArtifact,
): string[] {
  const errors: string[] = [];
  if (artifact.projectId !== project.id)
    errors.push('This Gemini plan belongs to a different project.');
  if (artifact.projectUpdatedAt !== project.updatedAt)
    errors.push(
      'This project changed after the Gemini plan was created. Generate or import a fresh plan.',
    );
  const eligible = projectAutomationEligibleDocumentRefIds(project);
  const selected = artifact.selectedProjectRefIds;
  if (selected.length === 0 || selected.some((id) => !eligible.includes(id)))
    errors.push(
      'This Gemini plan includes unavailable or missing project targets.',
    );
  let cursor = 0;
  for (const id of eligible) if (selected[cursor] === id) cursor += 1;
  if (cursor !== selected.length)
    errors.push(
      'This Gemini plan target order does not match the current project.',
    );
  const selectedDocuments = project.documents.filter((document) =>
    selected.includes(document.id),
  );
  const textSteps = artifact.recipeSnapshot.steps.filter(
    (step): step is Extract<AutomationRecipeStep, { type: 'add-text-layer' }> =>
      step.type === 'add-text-layer',
  );
  const leadingResize =
    artifact.recipeSnapshot.steps[0]?.type === 'resize-canvas'
      ? artifact.recipeSnapshot.steps[0]
      : null;
  if (artifact.version === 2 && textSteps.length > 0 && !leadingResize) {
    const snapshotsOnly = selectedDocuments.every(
      (document) => document.source.kind === 'snapshot',
    );
    const sharedCanvas =
      new Set(
        selectedDocuments.map(
          (document) => `${document.width}×${document.height}`,
        ),
      ).size === 1;
    if (!snapshotsOnly) {
      errors.push(
        'Resize selected targets before adding fixed-position text because original-file dimensions can be stale.',
      );
    } else if (!sharedCanvas) {
      errors.push(
        'Resize selected targets to one canvas size before adding fixed-position text.',
      );
    } else {
      const canvas = selectedDocuments[0];
      for (const step of textSteps) {
        const position = step.text.position;
        if (
          position &&
          (position.x < 0 ||
            position.y < 0 ||
            position.x >= canvas.width ||
            position.y >= canvas.height)
        ) {
          errors.push(
            'Fixed text position must fit the shared saved-snapshot canvas.',
          );
          break;
        }
      }
    }
  }
  return errors;
}

function reviewDetail(step: AutomationRecipeStep): string | null {
  if (step.type === 'export') {
    const settings = [
      // The step's own label already names the format, and 1× is the photo's own size.
      step.export.scale === undefined || step.export.scale === 1
        ? null
        : step.export.scale.toString() + '×',
      step.export.quality === undefined
        ? null
        : 'quality ' + Math.round(step.export.quality * 100).toString() + '%',
      step.export.background === undefined
        ? null
        : step.export.background + ' background',
    ].filter((value): value is string => value !== null);
    return settings.join(' · ') || null;
  }
  return null;
}

export function projectAutomationReviewedSteps(
  recipe: Pick<AutomationRecipe, 'id' | 'steps'>,
): ProjectAutomationReviewedStep[] {
  return recipe.steps.map((step, index) => ({
    detail: reviewDetail(step),
    index: index + 1,
    label: builtInRecipeStepLabel(recipe, step, recordedStepLabel),
    type: step.type,
  }));
}

export function validateProjectAutomationPlan(
  project: LibraryProject,
  recipe: AutomationRecipe | null,
  variables: AutomationRecipeVariables,
  documentRefIds: readonly string[] = projectAutomationDocumentRefIds(project),
): ProjectAutomationPlanValidation {
  if (!recipe) {
    return {
      errors: ['Choose steps first.'],
      plan: null,
    };
  }

  const selected = new Set(documentRefIds);
  const sourceSummary = summarizeProjectAutomationSources(
    project.documents,
  ).filter((source) => selected.has(source.refId));
  const sourceCounts = countProjectAutomationSources(sourceSummary);

  const projectOrder = projectAutomationDocumentRefIds(project);
  let cursor = 0;
  for (const id of projectOrder) if (documentRefIds[cursor] === id) cursor += 1;
  if (
    documentRefIds.length === 0 ||
    new Set(documentRefIds).size !== documentRefIds.length ||
    cursor !== documentRefIds.length
  ) {
    return {
      errors: [documentRefIds.length === 0
        ? 'Choose at least one photo.'
        : 'Some photos you selected are no longer in this project. Choose the photos again.'],
      plan: null,
    };
  }

  if (sourceCounts.readySnapshots + sourceCounts.permissionCheck === 0) {
    return {
      errors: [
        'None of these photos can be opened on this device. Open one and save it to this project first.',
      ],
      plan: null,
    };
  }

  try {
    const binding = bindAutomationRecipeParameters(recipe, variables);
    const actionPolicyErrors = projectBatchActionPolicyErrors(binding.recipe);
    if (actionPolicyErrors.length > 0)
      return { errors: actionPolicyErrors, plan: null };

    return {
      errors: [],
      plan: {
        documentRefIds: [...documentRefIds],
        projectId: project.id,
        projectUpdatedAt: project.updatedAt,
        recipe: binding.recipe,
        sourceCounts,
        sourceSummary,
        reviewedSteps: projectAutomationReviewedSteps(binding.recipe),
        stats: automationRecipeStats(binding.recipe),
        variables: binding.variables,
      },
    };
  } catch (error) {
    return {
      errors: [
        error instanceof Error
          ? error.message
          : 'These steps can’t run. Choose other steps.',
      ],
      plan: null,
    };
  }
}

function boundedInvocationId(value: string | undefined): string {
  if (value === undefined) return projectAutomationInvocationId();

  const candidate = value.trim();
  if (!/^[a-zA-Z0-9_-]{8,96}$/.test(candidate)) {
    throw new Error(
      'Automation idempotency keys must use 8–96 letters, numbers, underscores, or hyphens.',
    );
  }

  return candidate;
}

/** Creates a URL/IndexedDB-safe per-enqueue identity without relying on a browser-only API. */
export function projectAutomationInvocationId(): string {
  const cryptoId = globalThis.crypto?.randomUUID?.().replace(/-/g, '');
  if (cryptoId) return cryptoId;
  return (
    'fallback' +
    Date.now().toString(36) +
    Math.random().toString(36).slice(2, 14)
  );
}

function fingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Keep the durable job schema metadata-only while retaining a human-auditable
 * correlation marker. The invocation remains first, so a plan is never
 * globally deduplicated across distinct operator requests.
 */
function projectAutomationDedupeKey(
  invocationId: string,
  planFingerprint: string,
): string {
  return `project-enqueue-${invocationId}--${planFingerprint}`;
}

/** One deterministic identity contract for both creation and provider detachment. */
export function projectAutomationPlanFingerprint(
  input: Pick<
    ProjectAutomationSubmission,
    | 'projectId'
    | 'projectUpdatedAt'
    | 'recipe'
    | 'documentRefIds'
    | 'variables'
    | 'canarySource'
    | 'plannerProvenance'
    | 'reviewedLookPresetSnapshots'
    | 'projectMissionScope'
    | 'adaptiveEnvelope'
  >,
): string {
  return (
    'project-plan-' +
    fingerprint(
      JSON.stringify([
        input.projectId,
        input.projectUpdatedAt.toString(),
        input.recipe.id,
        input.documentRefIds.join(','),
        JSON.stringify(
          Object.entries(input.variables).sort(([left], [right]) =>
            left.localeCompare(right),
          ),
        ),
        JSON.stringify(input.recipe),
        input.canarySource
          ? JSON.stringify([
              input.canarySource.documentRefId,
              input.canarySource.witness,
            ])
          : '',
        input.plannerProvenance ? JSON.stringify(input.plannerProvenance) : '',
        input.reviewedLookPresetSnapshots === undefined
          ? ''
          : serializeLookPresetSnapshotsCanonical(
              input.reviewedLookPresetSnapshots,
            ),
        input.projectMissionScope === undefined
          ? ''
          : canonicalProjectMissionScopeV1Json(input.projectMissionScope),
        input.adaptiveEnvelope === undefined
          ? ''
          : JSON.stringify([input.adaptiveEnvelope.envelope, input.adaptiveEnvelope.fingerprint, input.adaptiveEnvelope.reviewedAt]),
      ]),
    )
  );
}

function exactStringArray(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

/** Strictly detaches an approval artifact at the UI-to-durable authority boundary. */
export function reparseAiTreatmentApprovalArtifact(
  artifact: AiTreatmentPlanArtifact,
): AiTreatmentPlanArtifact {
  const parsed = parseAiTreatmentPlanArtifact(JSON.stringify(artifact));
  if (!parsed.artifact) throw new Error(parsed.errors.join(' '));
  return parsed.artifact;
}

function createProjectAutomationSubmission(
  plan: ProjectAutomationPlan,
  invocationId: string | undefined,
  canarySource:
    { documentRefId: string; witness?: SourceFileWitness } | undefined,
  plannerProvenance: AutomationJobPlannerProvenance | undefined,
  reviewedLookPresetSnapshots: readonly LookPresetSnapshotV1[] | undefined,
  projectMissionScope: ProjectMissionScopeV1 | undefined,
): ProjectAutomationSubmission {
  const recipe = JSON.parse(JSON.stringify(plan.recipe)) as AutomationRecipe;
  const variables = { ...plan.variables };
  const documentRefIds = [...plan.documentRefIds];
  const reviewedSnapshots =
    reviewedLookPresetSnapshots === undefined
      ? undefined
      : assertLookPresetSnapshotCoverage(recipe, reviewedLookPresetSnapshots);
  const detachedMissionScope =
    projectMissionScope === undefined
      ? undefined
      : createDetachedProjectMissionScopeV1(projectMissionScope);
  const planFingerprint = projectAutomationPlanFingerprint({
    projectId: plan.projectId,
    projectUpdatedAt: plan.projectUpdatedAt,
    recipe,
    documentRefIds,
    variables,
    ...(canarySource ? { canarySource } : {}),
    ...(plannerProvenance ? { plannerProvenance } : {}),
    ...(reviewedSnapshots === undefined
      ? {}
      : { reviewedLookPresetSnapshots: reviewedSnapshots }),
    ...(detachedMissionScope === undefined
      ? {}
      : { projectMissionScope: detachedMissionScope }),
  });
  const dedupeKey = projectAutomationDedupeKey(
    boundedInvocationId(invocationId),
    planFingerprint,
  );
  return {
    dedupeKey,
    documentRefIds,
    idempotencyKey: dedupeKey,
    planFingerprint,
    projectId: plan.projectId,
    projectUpdatedAt: plan.projectUpdatedAt,
    recipe,
    variables,
    ...(canarySource
      ? {
          canarySource: canarySource.witness
            ? {
                documentRefId: canarySource.documentRefId,
                witness: { ...canarySource.witness },
              }
            : { documentRefId: canarySource.documentRefId },
        }
      : {}),
    ...(plannerProvenance
      ? { plannerProvenance: { ...plannerProvenance } }
      : {}),
    ...(reviewedSnapshots === undefined
      ? {}
      : { reviewedLookPresetSnapshots: reviewedSnapshots }),
    ...(detachedMissionScope === undefined
      ? {}
      : { projectMissionScope: detachedMissionScope }),
  };
}

export function projectAutomationSubmission(
  plan: ProjectAutomationPlan,
  invocationId?: string,
  canarySource?: { documentRefId: string; witness?: SourceFileWitness },
  plannerProvenance?: AutomationJobPlannerProvenance,
  reviewedLookPresetSnapshots?: readonly LookPresetSnapshotV1[],
): ProjectAutomationSubmission {
  if (plannerProvenance || reviewedLookPresetSnapshots !== undefined) {
    throw new Error(
      'Approved AI treatments must use the sealed AI approval submission helper.',
    );
  }
  return createProjectAutomationSubmission(
    plan,
    invocationId,
    canarySource,
    undefined,
    undefined,
    undefined,
  );
}

/**
 * Product-facing local review builder for Project L. Call this only from the
 * explicit Review & Queue action after the canary has been selected. It
 * creates the process-local one-use activation alongside the detached audit
 * envelope; no provider text, pixel data, or goal string is accepted.
 */
export async function projectAutomationAdaptiveSubmission(
  plan: ProjectAutomationPlan,
  invocationId: string | undefined,
  canaryResult: AdaptiveCanaryResult,
  project: LibraryProject,
  envelopeInput: AdaptiveGoalEnvelopeV1,
  reviewedAt: number = Date.now(),
): Promise<ProjectAutomationSubmission> {
  // Snapshot every authority-bearing UI field before the WebCrypto await.
  // Later work builds only from this detached review, never live component
  // arrays/recipes that can be changed by a re-render or hostile caller.
  const reviewedPlan = JSON.parse(JSON.stringify(plan)) as ProjectAutomationPlan;
  const reviewedProject = { id: project.id, updatedAt: project.updatedAt };
  const envelope = parseAdaptiveGoalEnvelopeV1(envelopeInput);
  // The only boundary that can turn display evidence into queue authority.
  // It consumes the private canary binding; plain projections and clones have
  // no entry in the canary module's WeakMap and fail closed.
  if (!envelope || reviewedProject.id !== reviewedPlan.projectId || reviewedProject.updatedAt !== reviewedPlan.projectUpdatedAt
    || reviewedPlan.documentRefIds.length > envelope.maxTargets
    || !reviewedPlan.recipe.steps.some((step) => step.type === 'export')
    || reviewedPlan.recipe.steps.some((step) => step.type !== 'export' && step.type !== 'operator-note')) {
    throw new Error('Review a bounded export-only Adaptive Batch Treatment with a selected canary.');
  }
  const fingerprint = await fingerprintAdaptiveGoalEnvelopeV1(envelope);
  if (project.id !== reviewedProject.id || project.updatedAt !== reviewedProject.updatedAt) {
    throw new Error('The project changed while the Adaptive Batch Treatment was being approved.');
  }
  const adaptiveEnvelope = { envelope, fingerprint, reviewedAt };
  const sealed = buildAdaptiveSubmissionFromCanary(canaryResult, project, adaptiveEnvelope, (canarySource) => {
    const base = createProjectAutomationSubmission(reviewedPlan, invocationId, canarySource, undefined, undefined, undefined);
    const planFingerprint = projectAutomationPlanFingerprint({ ...base, adaptiveEnvelope });
    const dedupeKey = projectAutomationDedupeKey(boundedInvocationId(invocationId), planFingerprint);
    return { ...base, adaptiveEnvelope, planFingerprint, dedupeKey, idempotencyKey: dedupeKey };
  });
  if (!sealed) throw new Error('Review a bounded export-only Adaptive Batch Treatment with a selected canary.');
  return sealed;
}

/**
 * The only product-facing AI approval handoff. It derives correlated durable
 * metadata from one reparsed portable artifact, never caller-supplied pieces.
 */
export function projectAutomationAiTreatmentSubmission(
  plan: ProjectAutomationPlan,
  invocationId: string | undefined,
  canarySource: { documentRefId: string; witness?: SourceFileWitness },
  artifact: AiTreatmentPlanArtifact,
  context: AiTreatmentApprovalContext,
  projectMissionScope?: ProjectMissionScopeV1,
): ProjectAutomationSubmission {
  const approved = reparseAiTreatmentApprovalArtifact(artifact);
  if (
    plan.projectId !== approved.projectId ||
    plan.projectUpdatedAt !== approved.projectUpdatedAt ||
    !exactStringArray(plan.documentRefIds, approved.selectedProjectRefIds) ||
    !approved.selectedProjectRefIds.includes(canarySource.documentRefId) ||
    Object.keys(plan.variables).length !== 0
  ) {
    throw new Error(
      'The approved AI treatment plan no longer matches its reviewed artifact.',
    );
  }
  const expectedRecipe = projectAutomationAiTreatmentRecipe(approved);
  if (JSON.stringify(plan.recipe) !== JSON.stringify(expectedRecipe)) {
    throw new Error(
      'The approved AI treatment recipe no longer matches its reviewed artifact.',
    );
  }
  const detachedMissionScope =
    projectMissionScope === undefined
      ? undefined
      : createDetachedProjectMissionScopeV1(projectMissionScope);
  if (
    detachedMissionScope &&
    (context.planSource !== 'local-companion' ||
      !exactStringArray(
        detachedMissionScope.documentRefIds,
        approved.selectedProjectRefIds,
      ) ||
      !exactStringArray(
        detachedMissionScope.documentRefIds,
        plan.documentRefIds,
      ) ||
      detachedMissionScope.representativeDocumentRefId !==
        canarySource.documentRefId)
  ) {
    throw new Error(
      'Project Mission scope no longer matches the approved local AI treatment and canary.',
    );
  }
  const durablePlan = detachedMissionScope
    ? { ...plan, recipe: projectAutomationAiTreatmentRecipe(approved, true) }
    : plan;
  return createProjectAutomationSubmission(
    durablePlan,
    invocationId,
    canarySource,
    aiTreatmentApprovalProvenance(approved, context),
    aiTreatmentPlanLookPresetSnapshots(approved),
    detachedMissionScope,
  );
}

/**
 * Detaches the whole enqueue payload before any provider-owned await. This is
 * deliberately a clone-and-validate boundary, not an Object.freeze veneer:
 * nested recipes, variables, witnesses, provenance, and snapshots must never
 * observe caller mutation after the click.
 */
export function detachProjectAutomationSubmission(
  value: ProjectAutomationSubmission,
): ProjectAutomationSubmission {
  const allowed = new Set([
    'dedupeKey',
    'documentRefIds',
    'idempotencyKey',
    'planFingerprint',
    'projectId',
    'projectUpdatedAt',
    'recipe',
    'variables',
    'canarySource',
    'plannerProvenance',
    'reviewedLookPresetSnapshots',
    'projectMissionScope',
    'adaptiveEnvelope',
  ]);
  if (
    !value ||
    typeof value !== 'object' ||
    Object.keys(value).some((key) => !allowed.has(key))
  )
    throw new Error('Project automation submission has unsupported fields.');
  const detached = JSON.parse(
    JSON.stringify(value),
  ) as ProjectAutomationSubmission;
  if (
    !/^[a-zA-Z0-9_-]{8,512}$/.test(detached.dedupeKey) ||
    detached.idempotencyKey !== detached.dedupeKey ||
    !/^project-plan-[0-9a-f]{8}$/.test(detached.planFingerprint) ||
    typeof detached.projectId !== 'string' ||
    detached.projectId.trim().length === 0 ||
    !Number.isSafeInteger(detached.projectUpdatedAt) ||
    detached.projectUpdatedAt < 0 ||
    !Array.isArray(detached.documentRefIds) ||
    detached.documentRefIds.length === 0 ||
    new Set(detached.documentRefIds).size !== detached.documentRefIds.length ||
    !detached.documentRefIds.every(
      (id) => typeof id === 'string' && id.trim().length > 0,
    ) ||
    !detached.variables ||
    typeof detached.variables !== 'object' ||
    !Object.values(detached.variables).every(
      (entry) => typeof entry === 'string',
    )
  ) {
    throw new Error('Project automation submission is malformed.');
  }
  const recipeValidation = validateAutomationRecipe(detached.recipe);
  if (!recipeValidation.ok)
    throw new Error(
      `Project automation submission recipe is invalid: ${recipeValidation.errors.join(' ')}`,
    );
  const actionPolicyErrors = projectBatchActionPolicyErrors(detached.recipe);
  if (actionPolicyErrors.length > 0) throw new Error(actionPolicyErrors[0]);
  if (
    detached.canarySource &&
    (!Object.keys(detached.canarySource).every(
      (key) => key === 'documentRefId' || key === 'witness',
    ) ||
      typeof detached.canarySource.documentRefId !== 'string' ||
      detached.canarySource.documentRefId.trim().length === 0 ||
      (detached.canarySource.witness !== undefined &&
        !isSourceFileWitness(detached.canarySource.witness)))
  ) {
    throw new Error(
      'Project automation submission canary source is malformed.',
    );
  }
  const isAiApproval =
    detached.plannerProvenance !== undefined ||
    detached.reviewedLookPresetSnapshots !== undefined ||
    detached.projectMissionScope !== undefined;
  if (
    isAiApproval &&
    (!detached.plannerProvenance ||
      detached.reviewedLookPresetSnapshots === undefined)
  ) {
    throw new Error(
      'Approved AI treatment submissions require correlated provenance and snapshots.',
    );
  }
  const provenance = detached.plannerProvenance;
  if (
    isAiApproval &&
    (!provenance ||
      provenance.kind !== 'ai-treatment-plan-v1' ||
      !['local-companion', 'imported-plan'].includes(provenance.planSource) ||
      !['teach-by-example', 'describe-goal', 'unknown'].includes(
        provenance.intentMode,
      ) ||
      !['fast', 'reasoning', 'unknown'].includes(provenance.plannerRole) ||
      !/^fnv1a64:[0-9a-f]{16}$/.test(provenance.planFingerprint) ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(
        provenance.plannedAt,
      ) ||
      Number.isNaN(Date.parse(provenance.plannedAt)) ||
      new Date(provenance.plannedAt).toISOString() !== provenance.plannedAt ||
      ![provenance.providerLabel, provenance.modelLabel].every(
        (label) =>
          typeof label === 'string' &&
          label === label.trim() &&
          label.length > 0 &&
          label.length <= 256 &&
          !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(
            label,
          ),
      ))
  ) {
    throw new Error(
      'Approved AI treatment submission provenance is malformed.',
    );
  }
  const activity = provenance?.planningActivity;
  if (
    activity &&
    (Object.keys(activity).some(
      (key) =>
        ![
          'kind',
          'maxRounds',
          'maxOutputTokens',
          'observedRound',
          'finalStage',
          'thinkingLevel',
        ].includes(key),
    ) ||
      provenance?.planSource !== 'local-companion' ||
      activity.kind !== 'planning-activity-v1' ||
      !Number.isSafeInteger(activity.maxRounds) ||
      activity.maxRounds < 1 ||
      activity.maxRounds > 6 ||
      !Number.isSafeInteger(activity.maxOutputTokens) ||
      activity.maxOutputTokens < 1 ||
      activity.maxOutputTokens > 8_192 ||
      !Number.isSafeInteger(activity.observedRound) ||
      activity.observedRound < 1 ||
      activity.observedRound > activity.maxRounds ||
      activity.finalStage !== 'plan-validated' ||
      !['minimal', 'low', 'medium'].includes(activity.thinkingLevel))
  ) {
    throw new Error('Approved AI treatment planning activity is malformed.');
  }
  if (
    activity &&
    provenance &&
    (provenance.plannerRole === 'unknown' ||
      activity.maxRounds !==
        resolveGeminiPlanningProfile(provenance.plannerRole).maxRounds ||
      activity.maxOutputTokens !==
        resolveGeminiPlanningProfile(provenance.plannerRole).maxOutputTokens ||
      activity.thinkingLevel !==
        resolveGeminiPlanningProfile(provenance.plannerRole).thinkingLevel)
  ) {
    throw new Error(
      'Approved AI treatment planning activity does not match its selected planning profile.',
    );
  }
  if (isAiApproval) {
    const snapshots = assertLookPresetSnapshotCoverage(
      detached.recipe,
      detached.reviewedLookPresetSnapshots,
    );
    const replayErrors = aiTreatmentReplaySafeRecipeErrors(detached.recipe);
    if (replayErrors.length > 0)
      throw new Error(
        `Approved AI treatment submission recipe is invalid: ${replayErrors.join(' ')}`,
      );
    if (detached.recipe.steps.some((step) => step.type === 'apply-look-preset'))
      validateAiTreatmentPortableLookSnapshots(snapshots);
    else if (snapshots.length !== 0)
      throw new Error(
        'Standard AI treatment submissions require an explicit empty reviewed snapshot collection.',
      );
    detached.reviewedLookPresetSnapshots = snapshots;
  }
  if (detached.projectMissionScope !== undefined) {
    const scope = createDetachedProjectMissionScopeV1(
      detached.projectMissionScope,
    );
    if (
      !provenance ||
      provenance.planSource !== 'local-companion' ||
      !exactStringArray(scope.documentRefIds, detached.documentRefIds) ||
      !detached.canarySource ||
      scope.representativeDocumentRefId !== detached.canarySource.documentRefId
    ) {
      throw new Error(
        'Project Mission scope must match a local-companion approved AI treatment and its exact canary.',
      );
    }
    detached.projectMissionScope = scope;
  }
  if (detached.adaptiveEnvelope !== undefined) {
    const adaptive = detached.adaptiveEnvelope;
    const envelope = parseAdaptiveGoalEnvelopeV1(adaptive.envelope);
    if (!envelope || !/^[a-f0-9]{64}$/.test(adaptive.fingerprint)
      || !Number.isSafeInteger(adaptive.reviewedAt) || adaptive.reviewedAt < 0
      || !detached.canarySource || !detached.documentRefIds.includes(detached.canarySource.documentRefId)
      || detached.documentRefIds.length > envelope.maxTargets
      || !detached.recipe.steps.some((step) => step.type === 'export')
      || detached.recipe.steps.some((step) => step.type !== 'export' && step.type !== 'operator-note')) {
      throw new Error('Adaptive Batch Treatment submission must retain a reviewed canary, bounded local envelope, and export-only recipe.');
    }
    detached.adaptiveEnvelope = { envelope, fingerprint: adaptive.fingerprint, reviewedAt: adaptive.reviewedAt };
  }
  const expectedFingerprint = projectAutomationPlanFingerprint(detached);
  const dedupeMatch =
    /^project-enqueue-([A-Za-z0-9_-]{8,96})--(project-plan-[0-9a-f]{8})$/.exec(
      detached.dedupeKey,
    );
  if (
    !dedupeMatch ||
    detached.planFingerprint !== expectedFingerprint ||
    dedupeMatch[2] !== expectedFingerprint
  ) {
    throw new Error(
      'Project automation submission fingerprint does not match its reviewed contents.',
    );
  }
  return detached;
}
