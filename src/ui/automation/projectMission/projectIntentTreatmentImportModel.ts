import {
  createAiTreatmentPlanArtifact,
  parseAiTreatmentPlanArtifact,
  serializeAiTreatmentPlanArtifact,
  validateAiTreatmentV3DetachedRecipe,
  type AiTreatmentPlanArtifact,
} from '@/lib/automation/project/aiTreatmentPlan';
import {
  parseProjectIntentTreatmentHandoffV1Json,
  type ProjectIntentTreatmentHandoffLaneCounts,
} from '@/lib/automation/project/projectIntentTreatmentHandoff';

/** Fixed local labels make clear this is a conversion, not a provider result. */
export const PROJECT_INTENT_TREATMENT_IMPORT_PROVIDER_LABEL = 'Local conversion';
export const PROJECT_INTENT_TREATMENT_IMPORT_MODEL_LABEL = 'No model · Project Intent handoff';
export const PROJECT_INTENT_TREATMENT_IMPORT_GOAL = 'Review an unverified Project Intent treatment.';
export const PROJECT_INTENT_TREATMENT_IMPORT_TOOL = 'project-intent-handoff';

export interface ProjectIntentTreatmentImportSuccess {
  artifact: AiTreatmentPlanArtifact;
  /** Correlation only; it never grants consent, canary, approval, or Jobs authority. */
  handoffFingerprint: string;
  kind: 'success';
  /** Review-only lanes omitted from the artifact, retained solely as category counts. */
  excludedLaneCounts: Readonly<Pick<ProjectIntentTreatmentHandoffLaneCounts, 'capabilityGaps' | 'oneOffActions' | 'planningOnlyReads'>>;
  /** Fresh canary-selection input; it must always identify one selected target. */
  representativeTargetId: string;
}

export interface ProjectIntentTreatmentImportFailure {
  /** Fixed, non-echoing failure that is safe to show in an import UI. */
  kind: 'unavailable';
  message: 'Project Intent treatment import is unavailable.';
}

export type ProjectIntentTreatmentImportResult = ProjectIntentTreatmentImportSuccess | ProjectIntentTreatmentImportFailure;

interface ProjectWitness {
  documents: readonly { id: string; revisionAtAdd: number | undefined; sourceKind: 'handle' | 'placeholder' | 'snapshot' }[];
  id: string;
  updatedAt: number;
}

const UNAVAILABLE: ProjectIntentTreatmentImportFailure = Object.freeze({
  kind: 'unavailable',
  message: 'Project Intent treatment import is unavailable.',
});

function ownData(value: object, key: string): unknown | undefined {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable && 'value' in descriptor ? descriptor.value : undefined;
}

function safeNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Copy only the live binding fields. This intentionally never reads project
 * names, notes, sources, handles, thumbnails, or other Library metadata.
 */
function projectWitness(value: unknown): ProjectWitness | null {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return null;
    const id = ownData(value, 'id');
    const updatedAt = ownData(value, 'updatedAt');
    const documents = ownData(value, 'documents');
    if (typeof id !== 'string' || !safeNonNegativeInteger(updatedAt) || !Array.isArray(documents) || Object.getPrototypeOf(documents) !== Array.prototype || Object.getOwnPropertySymbols(documents).length > 0) return null;
    const length = Object.getOwnPropertyDescriptor(documents, 'length');
    if (!length || !('value' in length) || !safeNonNegativeInteger(length.value) || length.value > 0xffffffff || length.enumerable) return null;
    const documentCount = length.value;
    const keys = Reflect.ownKeys(documents);
    if (keys.length !== documentCount + 1 || !keys.includes('length')) return null;
    const copied: Array<{ id: string; revisionAtAdd: number | undefined; sourceKind: 'handle' | 'placeholder' | 'snapshot' }> = [];
    const ids = new Set<string>();
    for (let index = 0; index < documentCount; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(documents, String(index));
      if (!descriptor?.enumerable || !('value' in descriptor)) return null;
      const document = descriptor.value;
      if (document === null || typeof document !== 'object' || Array.isArray(document) || Object.getPrototypeOf(document) !== Object.prototype || Object.getOwnPropertySymbols(document).length > 0) return null;
      const documentId = ownData(document, 'id');
      const revisionAtAdd = ownData(document, 'revisionAtAdd');
      const source = ownData(document, 'source');
      if (typeof documentId !== 'string' || ids.has(documentId) || (revisionAtAdd !== undefined && !safeNonNegativeInteger(revisionAtAdd)) || source === null || typeof source !== 'object' || Array.isArray(source) || Object.getPrototypeOf(source) !== Object.prototype || Object.getOwnPropertySymbols(source).length > 0) return null;
      const sourceKind = ownData(source, 'kind');
      if (sourceKind !== 'handle' && sourceKind !== 'snapshot' && sourceKind !== 'placeholder') return null;
      ids.add(documentId);
      copied.push({ id: documentId, revisionAtAdd: revisionAtAdd as number | undefined, sourceKind });
    }
    return { id, updatedAt, documents: copied };
  } catch {
    return null;
  }
}

function planMatchesProject(
  project: ProjectWitness,
  plan: { project: { id: string; version: number }; representativeTargetId: string; targets: readonly { id: string; version: number | null }[] },
): boolean {
  if (plan.project.id !== project.id || plan.project.version !== project.updatedAt) return false;
  const replayableDocuments = project.documents.filter((document) => document.sourceKind !== 'placeholder');
  const documentsById = new Map(replayableDocuments.map((document, index) => [document.id, { document, index }]));
  const targetIds = new Set<string>();
  let previousIndex = -1;
  for (const target of plan.targets) {
    const matched = documentsById.get(target.id);
    if (!matched || targetIds.has(target.id) || target.version !== (matched.document.revisionAtAdd ?? null) || matched.index <= previousIndex) return false;
    targetIds.add(target.id);
    previousIndex = matched.index;
  }
  return targetIds.has(plan.representativeTargetId);
}

/**
 * Converts canonical Project Intent handoff bytes into a fresh local AI
 * Treatment v3 artifact. The artifact contains only the replayable recipe and
 * exact current targets; it deliberately does not carry execution authority.
 */
export function importProjectIntentTreatmentHandoffToAiTreatmentPlan(
  canonicalHandoffText: unknown,
  currentProject: unknown,
  createdAt?: string,
): ProjectIntentTreatmentImportResult {
  try {
    if (typeof canonicalHandoffText !== 'string') return UNAVAILABLE;
    const parsedHandoff = parseProjectIntentTreatmentHandoffV1Json(canonicalHandoffText);
    const project = projectWitness(currentProject);
    if (!parsedHandoff.handoff || !project || !planMatchesProject(project, parsedHandoff.handoff.sourcePlan)) return UNAVAILABLE;
    const batch = parsedHandoff.handoff.sourcePlan.replayableBatch;
    if (!batch) return UNAVAILABLE;
    const compatible = validateAiTreatmentV3DetachedRecipe(batch.recipe, batch.lookPresetSnapshots);
    if (!compatible.result) return UNAVAILABLE;
    const artifact = createAiTreatmentPlanArtifact({
      createdAt,
      goal: PROJECT_INTENT_TREATMENT_IMPORT_GOAL,
      modelLabel: PROJECT_INTENT_TREATMENT_IMPORT_MODEL_LABEL,
      projectId: project.id,
      projectUpdatedAt: project.updatedAt,
      providerLabel: PROJECT_INTENT_TREATMENT_IMPORT_PROVIDER_LABEL,
      recipeSnapshot: compatible.result.recipe,
      lookPresetSnapshots: compatible.result.lookPresetSnapshots,
      selectedProjectRefIds: parsedHandoff.handoff.sourcePlan.targets.map((target) => target.id),
      toolCallSummaries: [{ command: 'run-recipe-json', stepCount: compatible.result.recipe.steps.length, tool: PROJECT_INTENT_TREATMENT_IMPORT_TOOL }],
    });
    const reparsed = parseAiTreatmentPlanArtifact(serializeAiTreatmentPlanArtifact(artifact));
    if (!reparsed.artifact) return UNAVAILABLE;
    return Object.freeze({
      artifact: reparsed.artifact,
      handoffFingerprint: parsedHandoff.handoff.handoffFingerprint,
      kind: 'success' as const,
      excludedLaneCounts: Object.freeze({
        capabilityGaps: parsedHandoff.handoff.sourcePlan.capabilityGaps.length,
        oneOffActions: parsedHandoff.handoff.sourcePlan.oneOffActions.filter((action) => action.classification.replay !== 'never').length,
        planningOnlyReads: parsedHandoff.handoff.sourcePlan.oneOffActions.filter((action) => action.classification.replay === 'never').length,
      }),
      representativeTargetId: parsedHandoff.handoff.sourcePlan.representativeTargetId,
    });
  } catch {
    return UNAVAILABLE;
  }
}
