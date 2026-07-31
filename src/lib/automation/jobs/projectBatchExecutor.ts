import type { LibraryProject } from '@/lib/library/types';
import type { OpPreset } from '@/engine/ops/presets';

import {
  runAutomationProjectBatch,
  runAutomationProjectBatchWhileExclusive,
  type AutomationProjectBatchRunResult,
  type AutomationBatchFileCompleted,
  type AutomationBatchStepCompleted,
  type AutomationRunGuard,
  type AutomationRuntime,
  type ProjectDocumentMaterializationDeps,
} from '../runtime';
import type { AutomationJobPlan } from './types';
import { assertProjectBatchProjectCurrent, decodeProjectBatchPlan, type ProjectBatchPlan } from './projectBatchPlan';
import { assertProjectBatchActionPolicy } from '../projectBatchActionPolicy';

export interface ProjectBatchExecutionResult {
  plan: ProjectBatchPlan;
  project: LibraryProject;
  run: AutomationProjectBatchRunResult;
}

export interface PreparedProjectBatchExecution {
  plan: ProjectBatchPlan;
  project: LibraryProject;
}

export interface ProjectBatchExecutorDeps {
  runtime: AutomationRuntime;
  materialization?: ProjectDocumentMaterializationDeps;
  /**
   * Durable runners may accept the final internal target option. Test seams
   * that implement the public nine-argument runner remain assignable and
   * simply ignore it.
   */
  runProjectBatch?: typeof runAutomationProjectBatchWhileExclusive;
  observer?: (completed: AutomationBatchFileCompleted & { documentId: string; title: string }) => Promise<void> | void;
  stepObserver?: (completed: AutomationBatchStepCompleted & { documentId: string; title: string }) => Promise<void> | void;
  resolveLookPreset?: (presetId: string) => OpPreset | undefined;
}

/** Executes one durable target. Callers own checkpoint/ledger transitions. */
export async function executeProjectBatchTarget(
  prepared: PreparedProjectBatchExecution,
  documentRefId: string,
  deps: ProjectBatchExecutorDeps,
  guard?: AutomationRunGuard,
): Promise<ProjectBatchExecutionResult> {
  assertProjectBatchActionPolicy(prepared.plan.recipe);
  const document = prepared.project.documents.find((entry) => entry.id === documentRefId);
  if (!document) throw new Error('This project document is no longer available for the durable batch target.');
  guard?.assertActive();
  const run = await (deps.runProjectBatch ?? runAutomationProjectBatchWhileExclusive)(prepared.plan.recipe, [document], deps.runtime, prepared.plan.variables, {
    ...deps.materialization, handleWitnesses: prepared.plan.handleWitnesses, requireHandleWitness: true,
    ...(prepared.plan.approvedCanaryDocumentRefId ? { requiredDocumentIds: [prepared.plan.approvedCanaryDocumentRefId] } : {}),
  }, guard, deps.observer, deps.stepObserver, prepared.plan.lookPresetSnapshots, { allowEmptyMaterializationResult: true });
  guard?.assertActive();
  return { ...prepared, run };
}

/**
 * Rechecks the durable plan before materialization. This module deliberately
 * accepts project refs only at runtime: neither handles nor pixels enter jobs.
 */
export async function executeProjectBatchPlan(
  rawPlan: AutomationJobPlan,
  project: LibraryProject | null,
  deps: ProjectBatchExecutorDeps,
  guard?: AutomationRunGuard,
): Promise<ProjectBatchExecutionResult> {
  const prepared = prepareProjectBatchExecution(rawPlan, project, deps.resolveLookPreset);
  assertProjectBatchActionPolicy(prepared.plan.recipe);
  guard?.assertActive();
  const run = await (deps.runProjectBatch ?? runAutomationProjectBatch)(
    prepared.plan.recipe,
    prepared.project.documents,
    deps.runtime,
    prepared.plan.variables,
    {
      ...deps.materialization,
      handleWitnesses: prepared.plan.handleWitnesses,
      requireHandleWitness: true,
      ...(prepared.plan.approvedCanaryDocumentRefId ? { requiredDocumentIds: [prepared.plan.approvedCanaryDocumentRefId] } : {}),
    },
    guard,
    deps.observer,
    deps.stepObserver,
    prepared.plan.lookPresetSnapshots,
  );
  guard?.assertActive();
  return { ...prepared, run };
}

/** Strict synchronous preflight; it performs no materialization or editor work. */
export function prepareProjectBatchExecution(
  rawPlan: AutomationJobPlan,
  project: LibraryProject | null,
  resolveLookPreset?: (presetId: string) => OpPreset | undefined,
): PreparedProjectBatchExecution {
  // Defend the final synchronous authority boundary as well: a malformed
  // persisted record must fail with the actionable policy error before any
  // project lookup or target materialization.
  assertProjectBatchActionPolicy(rawPlan.recipeSnapshot);
  const plan = decodeProjectBatchPlan(rawPlan);
  if (!plan) throw new Error('This automation job has an invalid project-batch plan.');
  assertProjectBatchActionPolicy(plan.recipe);
  assertProjectBatchProjectCurrent(plan, project, resolveLookPreset);
  const selectedDocumentRefIds = new Set(plan.documentRefIds);
  return {
    plan,
    // Keep every project-level field for reporting, but provide the runtime
    // only the refs that were durably reviewed and queued.
    project: { ...project, documents: project.documents.filter((document) => selectedDocumentRefIds.has(document.id)) },
  };
}
