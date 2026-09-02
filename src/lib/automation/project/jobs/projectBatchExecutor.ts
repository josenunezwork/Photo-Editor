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
  materializeProjectDocuments,
  runAutomationRecipeWhileExclusive,
} from '@/lib/automation/recipe/runtime';
import type { AutomationJobPlan } from './types';
import { assertAdaptiveEnvelopeFingerprint, assertProjectBatchProjectCurrent, decodeProjectBatchPlan, type ProjectBatchPlan } from './projectBatchPlan';
import { assertProjectBatchActionPolicy } from '@/lib/automation/project/projectBatchActionPolicy';
import { resolveAdaptiveGoalEnvelope, verifyAdaptiveGoalEnvelope } from './adaptiveResolver';
import type { AutomationJobAdaptiveVerificationReceipt, AutomationJobResolvedDecision } from './types';
import type { AutomationExecutionAuthority } from '@/lib/automation/agent/canvasPort';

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
  /** The job pump owns the shared gate for an entire runNext invocation. */
  executionAuthority?: AutomationExecutionAuthority;
}

/** Runs one closed adaptive decision inside the existing transient document lease. */
export async function executeAdaptiveProjectBatchTarget(
  prepared: PreparedProjectBatchExecution,
  documentRefId: string,
  deps: ProjectBatchExecutorDeps,
  persistDecision: (decision: AutomationJobResolvedDecision) => Promise<void>,
  persistVerification: (verification: AutomationJobAdaptiveVerificationReceipt) => Promise<void>,
  guard?: AutomationRunGuard,
): Promise<AutomationProjectBatchRunResult> {
  const envelope = prepared.plan.goalEnvelopeSnapshot;
  if (!envelope || !deps.runtime.actions?.withTransientImageDocument || !deps.runtime.editor.measureAdaptiveTarget || !deps.runtime.editor.applyAdaptiveDecision) {
    throw new Error('Adaptive Batch Treatment is unavailable in this local editor.');
  }
  if (!prepared.plan.envelopeFingerprint) throw new Error('Adaptive Batch Treatment is missing its reviewed envelope fingerprint.');
  await assertAdaptiveEnvelopeFingerprint({ goalEnvelopeSnapshot: envelope, envelopeFingerprint: prepared.plan.envelopeFingerprint });
  guard?.assertActive();
  if (!prepared.plan.recipe.steps.some((step) => step.type === 'export') || prepared.plan.recipe.steps.some((step) => step.type !== 'export' && step.type !== 'operator-note')) {
    throw new Error('Adaptive Batch Treatment requires a reviewed export-only recipe so its local change has a durable output.');
  }
  const document = prepared.project.documents.find((entry) => entry.id === documentRefId);
  if (!document) throw new Error('This project document is no longer available for the durable batch target.');
  const materialized = await materializeProjectDocuments([document], { ...deps.materialization, handleWitnesses: prepared.plan.handleWitnesses, requireHandleWitness: true }, guard);
  // The plan is immutable metadata, but this boundary is deliberately checked
  // again after source materialization before a transient editor tab exists.
  await assertAdaptiveEnvelopeFingerprint({ goalEnvelopeSnapshot: envelope, envelopeFingerprint: prepared.plan.envelopeFingerprint });
  guard?.assertActive();
  if (materialized.errors.length > 0 || materialized.files.length !== 1) throw new Error(materialized.errors[0]?.message ?? 'Project source was unavailable.');
  const result = await deps.runtime.actions.withTransientImageDocument(materialized.files[0]!, async (lease) => {
    guard?.assertActive(); lease.mutationAuthority?.assertActive();
    const before = deps.runtime.editor.measureAdaptiveTarget?.();
    if (!before) throw new Error('Adaptive Batch Treatment could not measure the active local layer.');
    const decision = await resolveAdaptiveGoalEnvelope(envelope, before);
    await persistDecision(decision); // durable fence precedes the only editor side effect
    guard?.assertActive();
    if (!(await deps.runtime.editor.applyAdaptiveDecision?.(decision.operations, lease.mutationAuthority, deps.executionAuthority))) throw new Error('Adaptive Batch Treatment local mutation was rejected.');
    const after = deps.runtime.editor.measureAdaptiveTarget?.();
    if (!after) throw new Error('Adaptive Batch Treatment postcondition receipt is unavailable.');
    for (const operation of decision.operations) {
      if (operation.operation === 'set-layer-opacity' && after['opacity-basis-points'] !== operation.params.opacityBps) {
        throw new Error('Adaptive Batch Treatment after-state does not match the resolved opacity.');
      }
      if (operation.operation === 'set-layer-visibility' && after['visibility-basis-points'] !== operation.params.visibleBps) {
        throw new Error('Adaptive Batch Treatment after-state does not match the resolved visibility.');
      }
    }
    const verification = await verifyAdaptiveGoalEnvelope(envelope, after);
    if (!verification.postconditions.every((condition) => condition.passed)) throw new Error('Adaptive Batch Treatment postcondition failed.');
    await persistVerification(verification); // separate fenced receipt before export
    guard?.assertActive();
    // The isolated document is intentionally discarded afterwards; only an
    // explicit normal batch export is a durable output of this target.
    return runAutomationRecipeWhileExclusive(prepared.plan.recipe, deps.runtime, prepared.plan.variables, guard, prepared.plan.lookPresetSnapshots, async (step) => {
      await deps.stepObserver?.({ file: materialized.files[0]!, index: 0, step, documentId: document.id, title: document.title });
    }, lease.mutationAuthority);
  }, { isolateDocument: true });
  return { materialization: { ...materialized, entries: materialized.entries }, result: { recipeId: prepared.plan.recipe.id, recipeName: prepared.plan.recipe.name, processedFileCount: 1, exportFiles: result.exportFiles, notes: result.notes, files: [{ name: materialized.files[0]!.name, result }] } };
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
