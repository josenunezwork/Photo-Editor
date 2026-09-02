import {
  parseProjectIntentPlanV1,
  type ProjectIntentCapabilityClassification,
  type ProjectIntentOneOffActionV1,
  type ProjectIntentPlanV1,
  type ProjectIntentReplayableBatchV1,
} from '@/lib/automation/project/projectIntentPlan';
import type { ProjectIntentPlanningContext } from '@/lib/automation/project/projectIntentPlanningContract';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

export interface ProjectIntentReviewAction {
  arguments: Record<string, unknown>;
  classification: ProjectIntentCapabilityClassification;
  id: string;
  toolName: string;
}

/** A review projection only. It deliberately contains no dispatch callback or execution state. */
export interface ProjectIntentReviewLanes {
  capabilityGaps: { capability: string; id: string }[];
  oneTimeReview: ProjectIntentReviewAction[];
  planningOnlyReads: ProjectIntentReviewAction[];
  replayableBatch: ProjectIntentReplayableBatchV1 | null;
}

function isEligibleTarget(document: LibraryDocumentRef): boolean {
  return document.source.kind !== 'placeholder';
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function cloneClassification(classification: ProjectIntentCapabilityClassification): ProjectIntentCapabilityClassification {
  return {
    canary: classification.canary,
    consent: classification.consent,
    replay: classification.replay,
    retry: classification.retry,
    scope: classification.scope,
    toolName: classification.toolName,
  };
}

function reviewAction(action: ProjectIntentOneOffActionV1): ProjectIntentReviewAction {
  return {
    arguments: cloneJson(action.arguments),
    classification: cloneClassification(action.classification),
    id: action.id,
    toolName: action.toolName,
  };
}

/**
 * Captures a selected, runnable project subset in project order. This is a
 * planning snapshot only; source material is neither read nor materialized.
 */
export function projectIntentPlanningContextForProject(
  project: Pick<LibraryProject, 'id' | 'updatedAt' | 'documents'>,
  selectedRefIds: readonly string[],
  representativeTargetId: string,
): ProjectIntentPlanningContext {
  const selected = new Set(selectedRefIds);
  const targets = project.documents
    .filter((document) => selected.has(document.id) && isEligibleTarget(document))
    .map((document) => ({ id: document.id, version: document.revisionAtAdd ?? null }));
  const targetIds = new Set(targets.map((target) => target.id));

  if (targets.length === 0) throw new Error('Choose at least one available project target before planning.');
  if (!targetIds.has(representativeTargetId)) throw new Error('Choose a representative target from the selected available project targets.');

  return {
    project: { id: project.id, version: project.updatedAt },
    representativeTargetId,
    targets,
  };
}

/**
 * Rechecks an imported or retained plan against the currently visible project.
 * It cannot approve execution: callers must still use the execution boundary.
 */
export function validateProjectIntentPlanForProject(
  project: Pick<LibraryProject, 'id' | 'updatedAt' | 'documents'>,
  candidate: unknown,
): string[] {
  const parsed = parseProjectIntentPlanV1(candidate);
  if (!parsed.plan) return [...parsed.errors];

  const plan = parsed.plan;
  const errors: string[] = [];
  if (plan.project.id !== project.id) errors.push('This project intent plan belongs to a different project.');
  if (plan.project.version !== project.updatedAt) errors.push('This project changed after this intent plan was created.');

  const byId = new Map(project.documents.map((document) => [document.id, document]));
  const planIds = new Set<string>();
  for (const target of plan.targets) {
    if (planIds.has(target.id)) errors.push('This project intent plan contains duplicate targets.');
    planIds.add(target.id);
    const document = byId.get(target.id);
    if (!document) {
      errors.push(`Project target “${target.id}” is missing.`);
      continue;
    }
    if (!isEligibleTarget(document)) errors.push(`Project target “${target.id}” is unavailable.`);
    if ((document.revisionAtAdd ?? null) !== target.version) errors.push(`Project target “${target.id}” changed revision since planning.`);
  }

  let targetCursor = 0;
  for (const document of project.documents) {
    if (!isEligibleTarget(document)) continue;
    if (plan.targets[targetCursor]?.id === document.id) targetCursor += 1;
  }
  if (targetCursor !== plan.targets.length) errors.push('This project intent plan target order no longer matches the project.');
  if (!planIds.has(plan.representativeTargetId)) errors.push('This project intent plan representative target is outside its target list.');
  return errors;
}

/** A conservative, filesystem-safe export name that does not derive authority from the plan. */
export function projectIntentPlanFilename(projectName: string): string {
  const normalized = projectName.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const stem = normalized
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'project';
  return `gimpshop-project-intent-${stem}.json`;
}

/**
 * Separates the durable plan into explicitly non-executing review lanes.
 * The returned records are deep-detached, bounded values already validated by
 * the ProjectIntentPlanV1 parser.
 */
export function projectIntentReviewLanes(plan: ProjectIntentPlanV1): ProjectIntentReviewLanes {
  const parsed = parseProjectIntentPlanV1(plan);
  if (!parsed.plan) throw new Error(parsed.errors.join(' '));

  const oneTimeReview: ProjectIntentReviewAction[] = [];
  const planningOnlyReads: ProjectIntentReviewAction[] = [];
  for (const action of parsed.plan.oneOffActions) {
    if (action.classification.replay === 'never') planningOnlyReads.push(reviewAction(action));
    else oneTimeReview.push(reviewAction(action));
  }

  return {
    capabilityGaps: parsed.plan.capabilityGaps.map((gap) => ({ id: gap.id, capability: gap.capability })),
    oneTimeReview,
    planningOnlyReads,
    replayableBatch: parsed.plan.replayableBatch ? cloneJson(parsed.plan.replayableBatch) : null,
  };
}
