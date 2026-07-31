import {
  createProjectIntentTreatmentHandoffV1,
  parseProjectIntentTreatmentHandoffV1Json,
  projectIntentTreatmentHandoffLaneCounts,
  serializeProjectIntentTreatmentHandoffV1,
  type ProjectIntentTreatmentHandoffLaneCounts,
  type ProjectIntentTreatmentHandoffSourceOrigin,
} from '@/lib/automation/project/projectIntentTreatmentHandoff';
import {
  parseProjectIntentPlanV1,
  serializeProjectIntentPlanV1,
  type ProjectIntentPlanV1,
} from '@/lib/automation/project/projectIntentPlan';

/** This boundary intentionally retains an origin category, never the local goal prose. */
export type ProjectIntentTreatmentHandoffReviewOrigin =
  | { kind: 'generated-locally'; requestedOutcome: string }
  | { kind: 'imported-plan' };

export interface ProjectIntentTreatmentHandoffReviewBinding {
  origin: ProjectIntentTreatmentHandoffReviewOrigin['kind'];
  projectId: string;
  projectUpdatedAt: number;
  /** A stale-state hint only. Validation compares the fully reparsed plan too. */
  sourcePlanFingerprint: string;
}

/** A local, review-only Copy/Download payload. It contains no execution authority. */
export interface ProjectIntentTreatmentHandoffReviewDraft {
  binding: ProjectIntentTreatmentHandoffReviewBinding;
  canonicalText: string;
  laneCounts: ProjectIntentTreatmentHandoffLaneCounts;
  sourceOrigin: ProjectIntentTreatmentHandoffSourceOrigin;
}

export interface ProjectIntentTreatmentHandoffDraftPreparation {
  draft: ProjectIntentTreatmentHandoffReviewDraft | null;
  errors: readonly string[];
}

export interface ProjectIntentTreatmentHandoffDraftValidation {
  canonicalText: string | null;
  errors: readonly string[];
}

interface ProjectSnapshot {
  documents: Array<{ id: string; revisionAtAdd: number | undefined; source: { kind: string } }>;
  id: string;
  updatedAt: number;
}

const INVALID_DRAFT = 'Project Intent treatment handoff review is unavailable.';

function unavailablePreparation(): ProjectIntentTreatmentHandoffDraftPreparation {
  return { draft: null, errors: [INVALID_DRAFT] };
}

function unavailableValidation(): ProjectIntentTreatmentHandoffDraftValidation {
  return { canonicalText: null, errors: [INVALID_DRAFT] };
}

function ownData(value: object, key: string): unknown | undefined {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable && 'value' in descriptor ? descriptor.value : undefined;
}

function exactEnumerableDataKeys(value: object, expected: readonly string[]): boolean {
  const keys = Reflect.ownKeys(value);
  return keys.length === expected.length && keys.every((key) => {
    if (typeof key !== 'string' || !expected.includes(key)) return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return Boolean(descriptor?.enumerable && 'value' in descriptor);
  });
}

function nonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Copies the tiny live-state witness without inspecting project names, notes, sources, or handles. */
function projectSnapshot(value: unknown): ProjectSnapshot | null {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return null;
    const id = ownData(value, 'id');
    const updatedAt = ownData(value, 'updatedAt');
    const documents = ownData(value, 'documents');
    if (typeof id !== 'string' || !nonNegativeSafeInteger(updatedAt) || !Array.isArray(documents) || Object.getPrototypeOf(documents) !== Array.prototype || Object.getOwnPropertySymbols(documents).length > 0) return null;
    const documentKeys = Reflect.ownKeys(documents);
    const lengthDescriptor = Object.getOwnPropertyDescriptor(documents, 'length');
    if (!lengthDescriptor || !('value' in lengthDescriptor) || !nonNegativeSafeInteger(lengthDescriptor.value) || lengthDescriptor.value > 0xffffffff || lengthDescriptor.enumerable || lengthDescriptor.configurable || !lengthDescriptor.writable) return null;
    const documentCount = lengthDescriptor.value;
    if (documentKeys.length !== documentCount + 1 || !documentKeys.includes('length')) return null;
    const copied: ProjectSnapshot['documents'] = [];
    const documentIds = new Set<string>();
    for (let index = 0; index < documentCount; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(documents, String(index));
      if (!descriptor?.enumerable || !descriptor.configurable || !descriptor.writable || !('value' in descriptor)) return null;
      const document = descriptor.value;
      if (document === null || typeof document !== 'object' || Array.isArray(document) || Object.getPrototypeOf(document) !== Object.prototype || Object.getOwnPropertySymbols(document).length > 0) return null;
      const documentId = ownData(document, 'id');
      const revisionAtAdd = ownData(document, 'revisionAtAdd');
      const source = ownData(document, 'source');
      if (typeof documentId !== 'string' || documentIds.has(documentId) || (revisionAtAdd !== undefined && !nonNegativeSafeInteger(revisionAtAdd)) || source === null || typeof source !== 'object' || Array.isArray(source) || Object.getPrototypeOf(source) !== Object.prototype || Object.getOwnPropertySymbols(source).length > 0) return null;
      const sourceKind = ownData(source, 'kind');
      if (sourceKind !== 'handle' && sourceKind !== 'snapshot' && sourceKind !== 'placeholder') return null;
      documentIds.add(documentId);
      copied.push({ id: documentId, revisionAtAdd: revisionAtAdd as number | undefined, source: { kind: sourceKind } });
    }
    return { id, updatedAt, documents: copied };
  } catch {
    return null;
  }
}

interface OriginSnapshot {
  kind: ProjectIntentTreatmentHandoffReviewOrigin['kind'];
  sourceOrigin: ProjectIntentTreatmentHandoffSourceOrigin;
}

function originSnapshot(origin: unknown): OriginSnapshot | null {
  try {
    if (origin === null || typeof origin !== 'object' || Array.isArray(origin) || Object.getPrototypeOf(origin) !== Object.prototype || Object.getOwnPropertySymbols(origin).length > 0) return null;
    const kind = ownData(origin, 'kind');
    if (kind === 'generated-locally') return exactEnumerableDataKeys(origin, ['kind', 'requestedOutcome']) && typeof ownData(origin, 'requestedOutcome') === 'string' ? { kind, sourceOrigin: 'local-companion-unverified' } : null;
    return kind === 'imported-plan' && exactEnumerableDataKeys(origin, ['kind']) ? { kind, sourceOrigin: 'imported-unverified' } : null;
  } catch {
    return null;
  }
}

export function projectIntentTreatmentHandoffSourceOriginForReviewOrigin(origin: unknown): ProjectIntentTreatmentHandoffSourceOrigin | null {
  return originSnapshot(origin)?.sourceOrigin ?? null;
}

function currentPlan(value: unknown): ProjectIntentPlanV1 | null {
  try { return parseProjectIntentPlanV1(value).plan; } catch { return null; }
}

function projectPlanErrors(project: ProjectSnapshot, plan: ProjectIntentPlanV1): readonly string[] {
  try {
    const errors: string[] = [];
    if (plan.project.id !== project.id || plan.project.version !== project.updatedAt) errors.push(INVALID_DRAFT);
    const documentsById = new Map(project.documents.map((document) => [document.id, document]));
    const targetIds = new Set<string>();
    for (const target of plan.targets) {
      if (targetIds.has(target.id)) errors.push(INVALID_DRAFT);
      targetIds.add(target.id);
      const document = documentsById.get(target.id);
      if (!document || document.source.kind === 'placeholder' || (document.revisionAtAdd ?? null) !== target.version) errors.push(INVALID_DRAFT);
    }
    let targetCursor = 0;
    for (const document of project.documents) {
      if (document.source.kind !== 'placeholder' && plan.targets[targetCursor]?.id === document.id) targetCursor += 1;
    }
    if (targetCursor !== plan.targets.length || !targetIds.has(plan.representativeTargetId)) errors.push(INVALID_DRAFT);
    return errors;
  } catch { return [INVALID_DRAFT]; }
}

function frozenDraft(draft: ProjectIntentTreatmentHandoffReviewDraft): ProjectIntentTreatmentHandoffReviewDraft {
  Object.freeze(draft.binding);
  Object.freeze(draft.laneCounts);
  return Object.freeze(draft);
}

/**
 * Builds one immutable canonical Copy/Download draft from the current project and
 * plan. All failure modes deliberately collapse to one non-echoing result.
 */
export function prepareProjectIntentTreatmentHandoffDraft(
  project: unknown,
  planCandidate: unknown,
  origin: unknown,
  createdAt?: string,
): ProjectIntentTreatmentHandoffDraftPreparation {
  try {
    const currentProject = projectSnapshot(project);
    const plan = currentPlan(planCandidate);
    const capturedOrigin = originSnapshot(origin);
    if (!currentProject || !plan || !capturedOrigin || projectPlanErrors(currentProject, plan).length > 0) return unavailablePreparation();
    const handoff = createProjectIntentTreatmentHandoffV1({ createdAt, sourceOrigin: capturedOrigin.sourceOrigin, sourcePlan: plan });
    const canonicalText = serializeProjectIntentTreatmentHandoffV1(handoff);
    return {
      draft: frozenDraft({
        binding: { projectId: currentProject.id, projectUpdatedAt: currentProject.updatedAt, sourcePlanFingerprint: handoff.sourcePlan.planFingerprint, origin: capturedOrigin.kind },
        canonicalText,
        laneCounts: projectIntentTreatmentHandoffLaneCounts(handoff.sourcePlan),
        sourceOrigin: capturedOrigin.sourceOrigin,
      }),
      errors: [],
    };
  } catch {
    return unavailablePreparation();
  }
}

/**
 * Rechecks canonical bytes, full source-plan equality, and the live project
 * witness. A fingerprint mismatch is a cheap stale hint, never the authority.
 */
export function validateProjectIntentTreatmentHandoffDraft(
  draftCandidate: unknown,
  project: unknown,
  planCandidate: unknown,
  origin: unknown,
): ProjectIntentTreatmentHandoffDraftValidation {
  try {
    if (draftCandidate === null || typeof draftCandidate !== 'object' || Array.isArray(draftCandidate) || Object.getPrototypeOf(draftCandidate) !== Object.prototype || Object.getOwnPropertySymbols(draftCandidate).length > 0 || !exactEnumerableDataKeys(draftCandidate, ['binding', 'canonicalText', 'laneCounts', 'sourceOrigin'])) return unavailableValidation();
    const canonicalText = ownData(draftCandidate, 'canonicalText');
    const binding = ownData(draftCandidate, 'binding');
    const laneCounts = ownData(draftCandidate, 'laneCounts');
    const sourceOrigin = ownData(draftCandidate, 'sourceOrigin');
    if (typeof canonicalText !== 'string' || binding === null || typeof binding !== 'object' || Array.isArray(binding) || Object.getPrototypeOf(binding) !== Object.prototype || !exactEnumerableDataKeys(binding, ['origin', 'projectId', 'projectUpdatedAt', 'sourcePlanFingerprint']) || laneCounts === null || typeof laneCounts !== 'object' || Array.isArray(laneCounts) || Object.getPrototypeOf(laneCounts) !== Object.prototype || !exactEnumerableDataKeys(laneCounts, ['canaryRequired', 'capabilityGaps', 'oneOffActions', 'planningOnlyReads', 'replayableBatches'])) return unavailableValidation();
    const parsed = parseProjectIntentTreatmentHandoffV1Json(canonicalText);
    const currentProject = projectSnapshot(project);
    const current = currentPlan(planCandidate);
    const currentOrigin = originSnapshot(origin);
    const bindingProjectId = ownData(binding, 'projectId');
    const bindingUpdatedAt = ownData(binding, 'projectUpdatedAt');
    const bindingFingerprint = ownData(binding, 'sourcePlanFingerprint');
    const bindingOrigin = ownData(binding, 'origin');
    const expectedCounts = parsed.handoff ? projectIntentTreatmentHandoffLaneCounts(parsed.handoff.sourcePlan) : null;
    if (!parsed.handoff || !currentProject || !current || !currentOrigin
      || typeof bindingProjectId !== 'string' || !Number.isSafeInteger(bindingUpdatedAt) || typeof bindingFingerprint !== 'string'
      || (bindingOrigin !== 'generated-locally' && bindingOrigin !== 'imported-plan')
      || sourceOrigin !== parsed.handoff.sourceOrigin
      || !expectedCounts || ownData(laneCounts, 'canaryRequired') !== expectedCounts.canaryRequired || ownData(laneCounts, 'capabilityGaps') !== expectedCounts.capabilityGaps || ownData(laneCounts, 'oneOffActions') !== expectedCounts.oneOffActions || ownData(laneCounts, 'planningOnlyReads') !== expectedCounts.planningOnlyReads || ownData(laneCounts, 'replayableBatches') !== expectedCounts.replayableBatches
      || bindingProjectId !== currentProject.id || bindingUpdatedAt !== currentProject.updatedAt || bindingOrigin !== currentOrigin.kind
      || parsed.handoff.sourcePlan.planFingerprint !== bindingFingerprint
      || projectPlanErrors(currentProject, parsed.handoff.sourcePlan).length > 0
      || projectPlanErrors(currentProject, current).length > 0
      || serializeProjectIntentPlanV1(parsed.handoff.sourcePlan) !== serializeProjectIntentPlanV1(current)
      || (parsed.handoff.sourceOrigin === 'local-companion-unverified' ? 'generated-locally' : 'imported-plan') !== bindingOrigin) return unavailableValidation();
    return { canonicalText, errors: [] };
  } catch {
    return unavailableValidation();
  }
}

/** Explicit aliases keep the model's review role clear at call sites. */
export const prepareProjectIntentTreatmentHandoffReviewDraft = prepareProjectIntentTreatmentHandoffDraft;
export const validateProjectIntentTreatmentHandoffReviewDraft = validateProjectIntentTreatmentHandoffDraft;
