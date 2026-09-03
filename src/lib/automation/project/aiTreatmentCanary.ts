import type { CompositeSnapshot, CompositeSnapshotRequest } from '@/lib/automation/agent/canvasPort';

import {
  materializeProjectDocuments,
  type AutomationRunGuard,
  type AutomationRuntime,
  type AutomationRuntimeSession,
  type AutomationStepRunResult,
  type ProjectDocumentMaterializationDeps,
  withAutomationRuntimeSession,
} from '@/lib/automation/recipe/runtime';
import {
  aiTreatmentReplaySafeRecipeErrors,
  AI_TREATMENT_MUTATION_STEP_TYPES,
  validateAiTreatmentPortableLookSnapshots,
} from './aiTreatmentPlan';
import { type AutomationRecipe, type AutomationRecipeStep, type AutomationRecipeVariables } from '@/lib/automation/recipe/recipeTypes';
import { parseAutomationRecipeJson, validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { captureSourceFileContentWitness, type SourceFileWitness } from '@/lib/automation/core/sourceFileWitness';
import {
  assertLookPresetSnapshotCoverage,
  materializeLookPresetSnapshotV1,
  type LookPresetSnapshotV1,
} from './lookPresetSnapshots';

/** A data-only capture; callers must treat it as transient preview evidence. */
export interface AiTreatmentCanaryCapture {
  dataUrl: string;
  height: number;
  sourceHeight: number;
  sourceWidth: number;
  width: number;
}

export interface AiTreatmentCanaryDocumentIdentity {
  documentId: string;
  documentRefId: string;
  leaseId: string;
  sourceDocumentId: string | null;
  sourceTabId: string;
  tabId: string;
  title: string;
}

export interface AiTreatmentCanaryResult {
  after: AiTreatmentCanaryCapture;
  before: AiTreatmentCanaryCapture;
  document: AiTreatmentCanaryDocumentIdentity;
  /** Metadata-only witness of the exact source File opened for this canary. */
  sourceWitness: SourceFileWitness | null;
  /** Receipts for every actually-run, non-export recipe step. */
  steps: readonly AutomationStepRunResult[];
  /** Receipt-bearing mutations prove a committed document revision changed. */
  mutations: readonly AutomationStepRunResult[];
}

export interface RunAiTreatmentCanaryRequest {
  document: LibraryDocumentRef;
  /** Exact reviewed look definitions; empty for a standard treatment recipe. */
  lookPresetSnapshots: readonly LookPresetSnapshotV1[];
  materialization?: ProjectDocumentMaterializationDeps;
  recipe: AutomationRecipe;
  runtime: AutomationRuntime;
  variables?: AutomationRecipeVariables;
  guard?: AutomationRunGuard;
}

type SnapshotActions = {
  snapshotComposite: (request?: CompositeSnapshotRequest) => Promise<CompositeSnapshot | null>;
};

const RECEIPT_BEARING_MUTATION_TYPES = new Set<AutomationRecipeStep['type']>([
  ...AI_TREATMENT_MUTATION_STEP_TYPES,
  'apply-look-preset',
]);

function isReceiptBearingMutation(step: AutomationRecipeStep): boolean {
  return RECEIPT_BEARING_MUTATION_TYPES.has(step.type);
}

function canaryRecipe(recipe: AutomationRecipe): AutomationRecipe {
  const validation = validateAutomationRecipe(recipe);
  if (!validation.ok) throw new Error(`AI treatment canary recipe is invalid: ${validation.errors.join(' ')}`);

  const replayErrors = aiTreatmentReplaySafeRecipeErrors(recipe);
  if (replayErrors.length > 0) throw new Error('AI treatment canary recipe is not replay-safe: ' + replayErrors.join(' '));
  const steps = recipe.steps.filter((step) => step.type !== 'export');
  if (!steps.some(isReceiptBearingMutation)) {
    throw new Error('AI treatment canaries require at least one receipt-bearing document mutation.');
  }

  // Every non-receipt-bearing edit has no public revision proof. Reject it
  // instead of guessing from a rendered image that the document changed.
  if (steps.some((step) => !isReceiptBearingMutation(step))) {
    throw new Error('AI treatment canaries only support receipt-bearing treatment mutations.');
  }

  return { ...recipe, steps };
}

/**
 * The single synchronous authority boundary for a reviewed AI canary. It
 * clones the recipe through the strict recipe parser, enforces the complete
 * replay-safe/receipt-bearing grammar (including the closed portable-look
 * policy), then detaches exact snapshot definitions in first-reference order.
 * Call before any source, permission, or editor promise.
 */
export function detachAiTreatmentCanaryPlan(
  recipe: unknown,
  lookPresetSnapshots: unknown,
): { recipe: AutomationRecipe; lookPresetSnapshots: LookPresetSnapshotV1[] } {
  const parsedRecipe = parseAutomationRecipeJson(JSON.stringify(recipe));
  if (!parsedRecipe.recipe) throw new Error(`AI treatment canary recipe is invalid: ${parsedRecipe.errors.join(' ')}`);
  // Validate the full recipe first, including its required final PNG export.
  // The async executor intentionally removes that export only after this
  // synchronous authority check, because a canary never emits an artifact.
  canaryRecipe(parsedRecipe.recipe);
  const coveredSnapshots = assertLookPresetSnapshotCoverage(parsedRecipe.recipe, lookPresetSnapshots);
  if (parsedRecipe.recipe.steps.some((step) => step.type === 'apply-look-preset')) {
    validateAiTreatmentPortableLookSnapshots(coveredSnapshots);
  }
  const detachedSnapshots = coveredSnapshots
    .map((snapshot) => materializeLookPresetSnapshotV1(snapshot));
  return { lookPresetSnapshots: detachedSnapshots, recipe: parsedRecipe.recipe };
}

function snapshotActions(runtime: AutomationRuntime): SnapshotActions {
  const actions = runtime.actions as (typeof runtime.actions & Partial<SnapshotActions>) | null;
  if (!actions || typeof actions.snapshotComposite !== 'function') {
    throw new Error('AI treatment canary capture is not ready.');
  }
  return actions as SnapshotActions;
}

function captureFrom(snapshot: CompositeSnapshot | null, phase: 'before' | 'after'): AiTreatmentCanaryCapture {
  if (!snapshot?.dataUrl) throw new Error(`AI treatment canary ${phase} capture failed.`);
  return {
    dataUrl: snapshot.dataUrl,
    height: snapshot.height,
    sourceHeight: snapshot.sourceHeight,
    sourceWidth: snapshot.sourceWidth,
    width: snapshot.width,
  };
}

function activeGuard(lease: { assertActive: () => void }, guard?: AutomationRunGuard): AutomationRunGuard {
  return {
    assertActive: () => {
      guard?.assertActive();
      lease.assertActive();
    },
  };
}

/**
 * Runs one library ref in an automation-owned transient tab and returns only
 * in-memory before/after captures. It never writes Library metadata, tiles,
 * recents, downloads, or export artifacts.
 */
export async function runAiTreatmentCanary(request: RunAiTreatmentCanaryRequest): Promise<AiTreatmentCanaryResult> {
  return withAutomationRuntimeSession((session) => runAiTreatmentCanaryInSession(request, session));
}

/**
 * Session-owned canary path for callers that already hold the shared
 * automation execution gate. It must never acquire a second runtime session.
 */
export async function runAiTreatmentCanaryInSession(
  request: RunAiTreatmentCanaryRequest,
  session: AutomationRuntimeSession,
): Promise<AiTreatmentCanaryResult> {
  const { recipe: reviewedRecipe, lookPresetSnapshots: reviewedLookSnapshots } = detachAiTreatmentCanaryPlan(
    request.recipe,
    request.lookPresetSnapshots,
  );
  const recipe = { ...reviewedRecipe, steps: reviewedRecipe.steps.filter((step) => step.type !== 'export') };
  if (reviewedLookSnapshots.length > 0 && !request.runtime.editor.applyCapturedLookPreset) {
    throw new Error('This automation runtime cannot apply the captured look preset definition.');
  }
  const materialization = request.materialization ?? {};

  request.guard?.assertActive();
  const sources = await materializeProjectDocuments([request.document], materialization, request.guard);
  request.guard?.assertActive();
  const source = sources.entries[0];
  if (!source) throw new Error(sources.errors[0]?.message ?? 'AI treatment canary source could not be materialized.');

  const actions = request.runtime.actions;
  const snapshots = snapshotActions(request.runtime);
  if (!actions?.withTransientImageDocument) throw new Error('AI treatment canary lifecycle is not ready.');

  return actions.withTransientImageDocument(source.file, async (lease) => {
    const mutationAuthority = lease.mutationAuthority;
    if (!mutationAuthority) {
      throw new Error('AI treatment canary mutation authority is unavailable.');
    }
    mutationAuthority.assertActive();
    const guard = activeGuard(lease, request.guard);
    guard.assertActive();
    const identity: AiTreatmentCanaryDocumentIdentity = {
      documentId: lease.documentId,
      documentRefId: request.document.id,
      leaseId: lease.leaseId,
      sourceDocumentId: lease.sourceDocumentId,
      sourceTabId: lease.sourceTabId,
      tabId: lease.tabId,
      title: request.document.title,
    };
    const before = captureFrom(await snapshots.snapshotComposite({ documentId: lease.documentId }), 'before');
    guard.assertActive();
    const run = await session.runRecipe(recipe, request.runtime, request.variables ?? {}, guard, reviewedLookSnapshots, mutationAuthority);
    guard.assertActive();
    const mutations = run.steps.filter((step) => isReceiptBearingMutation({ type: step.type } as AutomationRecipeStep));
    const changedMutation = (step: AutomationStepRunResult) => step.outcome?.sideEffect === 'document'
      && step.outcome.status === 'applied'
      && step.outcome.documentRevisionBefore !== step.outcome.documentRevisionAfter;
    const permittedResizeNoop = (step: AutomationStepRunResult) => step.type === 'resize-canvas'
      && step.outcome?.sideEffect === 'document'
      && step.outcome.status === 'no-op'
      && step.outcome.documentRevisionBefore === step.outcome.documentRevisionAfter;
    if (mutations.length === 0 || !mutations.some(changedMutation) || mutations.some((step) => (!changedMutation(step) && !permittedResizeNoop(step))
      || !step.documentWitnessBefore || !step.documentWitnessAfter
      || step.documentWitnessBefore.documentId !== lease.documentId
      || step.documentWitnessAfter.documentId !== lease.documentId
      || step.documentWitnessBefore.documentId !== step.documentWitnessAfter.documentId)) {
      throw new Error('AI treatment canary did not produce a changed document revision.');
    }
    const after = captureFrom(await snapshots.snapshotComposite({ documentId: lease.documentId }), 'after');
    guard.assertActive();
    if (after.dataUrl === before.dataUrl && after.width === before.width && after.height === before.height
      && after.sourceWidth === before.sourceWidth && after.sourceHeight === before.sourceHeight) {
      throw new Error('AI treatment canary after capture did not visibly change.');
    }
    return {
      after,
      before,
      document: identity,
      mutations,
      // Snapshot refs are already protected by their project ref/version; a
      // handle witness is meaningful only for an on-disk source.
      sourceWitness: request.document.source.kind === 'handle' ? await captureSourceFileContentWitness(source.file) : null,
      steps: run.steps,
    };
  }, { isolateDocument: true });
}
