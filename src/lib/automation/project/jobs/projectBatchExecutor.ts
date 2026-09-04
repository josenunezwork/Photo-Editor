import type { LibraryProject } from '@/lib/library/types';
import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';
import type { OpPreset } from '@/engine/ops/presets';

import {
  runAutomationProjectBatch,
  runAutomationProjectBatchWhileExclusive,
  type AutomationCriticEvidenceIdentityV1,
  type AutomationCriticEvidencePortV1,
  type AutomationCriticEvidenceTokenV1,
  type AutomationProjectBatchRunResult,
  type AutomationBatchFileCompleted,
  type AutomationBatchStepCompleted,
  type AutomationRunGuard,
  type AutomationRuntime,
  type AutomationTransientLeaseObserverV1,
  type ProjectDocumentMaterializationDeps,
  materializeProjectDocuments,
  runAutomationRecipeWhileExclusive,
  runProjectLookExecutableRecipeV1,
  type LibraryVersionOutputCapabilityV1,
} from '@/lib/automation/recipe/runtime';
import type {
  ProjectLookExecutableRecipeV1,
  ProjectLookTargetBindingV1,
  ProjectLookVersionPreparationV1,
} from '@/lib/automation/recipe/libraryVersionOutput';
import type { AutomationTransientDocumentLease } from '@/lib/automation/agent/canvasPort';
import {
  AUTOMATION_JOB_CRITIC_IDS,
  AUTOMATION_JOB_CRITIC_MAX_DELTA_BP,
  decodeAutomationJobItem,
  type AutomationJobCriticDelta,
  type AutomationJobCriticId,
  type AutomationJobCriticReceipt,
  type AutomationJobLibraryVersionReceiptV1,
  type AutomationJobPlan,
} from './types';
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
  /** CR8 — optional advisory pixel-check evidence for this one target. */
  criticEvidence?: ProjectBatchCriticEvidenceCollectorV1;
}

/**
 * CR8 — the receipt a target settles with when no evidence could be produced.
 *
 * Every shipped critic is named as not measured rather than omitted: an
 * absent id in both arrays means "measured, nothing to report", which is a
 * stronger claim than this path can make.
 */
export const AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1: AutomationJobCriticReceipt = Object.freeze({
  kind: 'automation-job-critic-v1',
  executionAuthority: 'none',
  deltas: Object.freeze([]),
  notMeasured: Object.freeze([...AUTOMATION_JOB_CRITIC_IDS]),
});

const CRITIC_ID_ORDINALS: ReadonlyMap<string, number> = new Map(
  AUTOMATION_JOB_CRITIC_IDS.map((id, index) => [id, index] as const),
);

/**
 * One target's advisory evidence lifecycle, scoped to one transient lease.
 *
 * Every method is TOTAL: it swallows its own failures and degrades to "not
 * measured". That is deliberate and load-bearing — an advisory measurement
 * must never be able to fail a mutation, an export, or a settlement.
 */
export interface ProjectBatchCriticEvidenceCollectorV1 {
  /** Reads the before-state inside the lease, before any target mutation. */
  begin(lease: AutomationTransientDocumentLease): Promise<void>;
  /** Reads the after-state inside the same lease and evaluates. */
  finish(lease: AutomationTransientDocumentLease): Promise<void>;
  /** The compact receipt. Raw inspections and diffs are already discarded. */
  receipt(): AutomationJobCriticReceipt;
  /** Drops any outstanding baseline. Safe to call repeatedly, including twice. */
  revoke(): void;
  /** The ordinary-target hook pair, handed to the shared batch runner. */
  readonly leaseObserver: AutomationTransientLeaseObserverV1;
}

/**
 * Loads the critic evaluator and returns a per-target collector, or `null`.
 *
 * The dynamic import is awaited HERE, before any transient document opens, so
 * a first-use chunk fetch can never be in flight while a durable lease is
 * held. The literal specifier is required by the isolation scan in
 * `agentEditCritic.test.ts`: this module is that scan's one allowlisted
 * production consumer, and a static value import would drag an
 * `agent-learn-lazy` module into the Jobs graph.
 */
export async function prepareProjectBatchCriticEvidence(
  port: AutomationCriticEvidencePortV1 | undefined,
  runtime: AutomationRuntime,
  guard?: AutomationRunGuard,
): Promise<ProjectBatchCriticEvidenceCollectorV1 | null> {
  if (!port) return null;
  let evaluator: typeof import('@/lib/automation/agent/agentEditCritic');
  try {
    evaluator = await import('@/lib/automation/agent/agentEditCritic');
  } catch {
    // Offline before first use, or an evicted chunk. The target runs
    // unchanged and settles with every critic reported as not measured.
    return null;
  }

  const metrics = [...evaluator.AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1];
  let token: AutomationCriticEvidenceTokenV1 | null = null;
  let compacted: AutomationJobCriticReceipt = AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1;

  const identity = (lease: AutomationTransientDocumentLease): AutomationCriticEvidenceIdentityV1 | null => {
    const witness = runtime.editor.getDocumentWitness?.();
    if (!witness || witness.documentId !== lease.documentId) return null;
    return { documentId: witness.documentId, documentRevision: witness.revision, leaseId: lease.leaseId, metrics };
  };

  const revoke = (): void => {
    const outstanding = token;
    token = null;
    if (outstanding) { try { port.revoke(outstanding); } catch { /* advisory only */ } }
  };

  const collector: ProjectBatchCriticEvidenceCollectorV1 = {
    async begin(lease) {
      try {
        guard?.assertActive();
        lease.mutationAuthority.assertActive();
        lease.assertActive();
        revoke();
        const input = identity(lease);
        token = input ? await port.begin(input) : null;
        // Authority is re-asserted after the awaited observation: a lease lost
        // while the before-state was read must not leave a live baseline.
        guard?.assertActive();
        lease.assertActive();
      } catch { revoke(); }
    },
    async finish(lease) {
      const outstanding = token;
      token = null;
      if (!outstanding) return;
      try {
        guard?.assertActive();
        lease.assertActive();
        const input = identity(lease);
        if (!input) { port.revoke(outstanding); return; }
        const evidence = await port.finish(outstanding, input);
        guard?.assertActive();
        lease.assertActive();
        if (!evidence) return;
        compacted = compactCriticReceiptV1(
          evaluator.evaluateAgentEditCriticsV1(evidence.before, evidence.after, evidence.diff),
        );
        // Raw inspections and the diff go out of scope here, unreferenced:
        // only the compact receipt survives this function.
      } catch {
        compacted = AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1;
        try { port.revoke(outstanding); } catch { /* advisory only */ }
      }
    },
    receipt: () => compacted,
    revoke,
    leaseObserver: {
      onOpened: (lease) => collector.begin(lease),
      onBeforeClose: (lease) => collector.finish(lease),
    },
  };
  return collector;
}

/**
 * Compacts one evaluator report into the durable receipt.
 *
 * Exported for its own test. Fail-closed: a report with an unknown code, a
 * non-finite or out-of-range magnitude, an id claimed twice, or more than the
 * eight shipped critics between the two arrays becomes the all-not-measured
 * receipt rather than a partially-trusted record. No prose, severity, persona,
 * or evidence object crosses this boundary.
 */
export function compactCriticReceiptV1(report: {
  readonly findings: readonly { readonly code: string; readonly magnitudeBp: number }[];
  readonly unverifiable: readonly string[];
}): AutomationJobCriticReceipt {
  try {
    const seen = new Set<string>();
    const deltas: AutomationJobCriticDelta[] = [];
    for (const finding of report.findings) {
      if (!CRITIC_ID_ORDINALS.has(finding.code) || seen.has(finding.code)) return AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1;
      if (!Number.isFinite(finding.magnitudeBp)) return AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1;
      const deltaBp = Math.round(finding.magnitudeBp);
      if (deltaBp < 0 || deltaBp > AUTOMATION_JOB_CRITIC_MAX_DELTA_BP) return AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1;
      seen.add(finding.code);
      deltas.push({ criticId: finding.code as AutomationJobCriticId, deltaBp });
    }
    const notMeasured: AutomationJobCriticId[] = [];
    for (const code of report.unverifiable) {
      if (!CRITIC_ID_ORDINALS.has(code) || seen.has(code)) return AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1;
      seen.add(code);
      notMeasured.push(code as AutomationJobCriticId);
    }
    const byOrdinal = (left: string, right: string): number => (CRITIC_ID_ORDINALS.get(left) ?? 0) - (CRITIC_ID_ORDINALS.get(right) ?? 0);
    const receipt: AutomationJobCriticReceipt = {
      kind: 'automation-job-critic-v1',
      executionAuthority: 'none',
      deltas: [...deltas].sort((left, right) => byOrdinal(left.criticId, right.criticId)),
      notMeasured: [...notMeasured].sort(byOrdinal),
    };
    // The durable decoder is the authority on what may be stored. A receipt
    // this function cannot round-trip is a bug here, not a record to write.
    return decodeAutomationJobItem({
      jobId: 'compaction', ordinal: 0, attachmentId: 'compaction', documentRefId: 'compaction',
      status: 'succeeded', startedAt: 0, endedAt: 1, exportCount: 0, skipReason: null, criticReceipt: receipt,
    }) ? receipt : AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1;
  } catch {
    return AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1;
  }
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
    // CR8 — advisory before-state, inside the lease and before the only
    // editor side effect. Total by contract; it cannot fail this target.
    await deps.criticEvidence?.begin(lease);
    guard?.assertActive();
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
    // The adaptive mutation is complete and proven; read the advisory
    // after-state before the export recipe runs, still inside this lease.
    await deps.criticEvidence?.finish(lease);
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
  }, guard, deps.observer, deps.stepObserver, prepared.plan.lookPresetSnapshots, {
    allowEmptyMaterializationResult: true,
    // CR8 — an ordinary target's mutations ARE its recipe, so the advisory
    // after-state is read once the recipe (including its export step) has
    // completed, still inside the one transient lease.
    ...(deps.criticEvidence ? { transientLeaseObserver: deps.criticEvidence.leaseObserver } : {}),
  });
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

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * CR9 § 3A — one rollout target, in the only order that is safe.
 *
 * intent → open the exact editable source → reserve the version → mutate →
 * capture → compare-and-swap the head → commit receipt.
 *
 * The reservation is deliberately INSIDE the lease and BEFORE the first
 * mutation. Outside it, the capacity gate would be assessed against a document
 * that is not open; after the mutation, the road back would be a promise made
 * about work already done. Every refusal before the mutation is a skip that
 * changed nothing; every failure after it is uncertain and stops.
 *
 * Every Library operation arrives injected. This module is UI-neutral and must
 * stay that way: the AX21 arm lives in Agent Run UI, and a static import from
 * here would drag that graph into Jobs.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** The pre-run reservation, injected so Jobs never imports Agent Run UI. */
export type ProjectLookMintTargetRestorePointV1 = (input: Readonly<{
  target: Readonly<{
    projectId: string;
    documentRefId: string;
    expectedHeadTileDocumentId: string;
    expectedProjectUpdatedAt: number;
  }>;
  versionId: string;
}>) => Promise<
  | { readonly status: 'minted'; readonly preparation: ProjectLookVersionPreparationV1 }
  | { readonly status: 'refused'; readonly reason: string }
>;

/** The head compare-and-swap, injected for the same reason. */
export type ProjectLookCommitHeadV1 = (input: Readonly<{
  preparation: ProjectLookVersionPreparationV1;
  next: Readonly<{ tileDocumentId: string; estimatedBytes: number; fidelity?: 'editable' | 'flattened'; width?: number; height?: number; layerCount?: number; revision?: number }>;
}>) => Promise<
  | { readonly status: 'committed'; readonly projectUpdatedAt: number }
  | { readonly status: 'refused'; readonly reason: string }
>;

export interface ProjectLookRolloutTargetPortV1 {
  /**
   * The live ref, read immediately before the transient tab opens.
   *
   * This is a courtesy, not the guard: the AX21 arm rechecks all of it inside
   * one transaction. It exists so a target that provably cannot run — deleted,
   * no longer a snapshot, already holding five versions, head moved — is
   * refused without hydrating a full document first.
   */
  readonly readTargetRef: (documentRefId: string) => Readonly<{
    isSnapshot: boolean;
    headTileDocumentId: string;
    versionCount: number;
  }> | null;
  readonly mintTargetRestorePoint: ProjectLookMintTargetRestorePointV1;
  readonly commitHead: ProjectLookCommitHeadV1;
  /** Exact editable capture of the open transient document. */
  readonly captureEditableSnapshot: () => Promise<Readonly<{ tileDocumentId: string; estimatedBytes: number; fidelity: 'editable' | 'flattened' }>>;
  readonly createVersionId: () => string;
  readonly now: () => number;
}

export interface ProjectLookRolloutTargetInputV1 {
  readonly executable: ProjectLookExecutableRecipeV1;
  readonly binding: ProjectLookTargetBindingV1;
  readonly title: string;
  readonly expectedHeadTileDocumentId: string;
  readonly expectedProjectUpdatedAt: number;
  /** Written before the transient tab opens, so a crash names its own side. */
  readonly recordIntent: (receipt: AutomationJobLibraryVersionReceiptV1) => Promise<void>;
  readonly recordPrepared: (receipt: AutomationJobLibraryVersionReceiptV1) => Promise<void>;
}

export type ProjectLookRolloutTargetResultV1 =
  | { readonly status: 'committed'; readonly receipt: AutomationJobLibraryVersionReceiptV1 }
  | { readonly status: 'skipped'; readonly reason: string };

/**
 * Runs one target. It throws only where the outcome is genuinely unknown; a
 * refusal that provably changed nothing returns `skipped` so the ledger records
 * a retry-safe fact instead of an uncertainty that stops the whole rollout.
 */
export async function executeProjectLookRolloutTargetV1(
  input: ProjectLookRolloutTargetInputV1,
  port: ProjectLookRolloutTargetPortV1,
  deps: ProjectBatchExecutorDeps,
  guard?: AutomationRunGuard,
): Promise<ProjectLookRolloutTargetResultV1> {
  const openTransient = deps.runtime.actions?.withTransientLibrarySnapshotDocument;
  if (!openTransient) {
    // No flattened fallback. A `File` route would replace a layered, masked
    // source with one raster and then save that over the person's document.
    return { status: 'skipped', reason: 'This local editor cannot open a Library snapshot for exact editing.' };
  }
  const ref = port.readTargetRef(input.binding.documentRefId);
  if (!ref) return { status: 'skipped', reason: 'This photo is no longer in the project.' };
  if (!ref.isSnapshot) return { status: 'skipped', reason: 'This photo is not a saved Library snapshot, so it was skipped.' };
  if (ref.versionCount >= MAX_DOCUMENT_VERSIONS) {
    return { status: 'skipped', reason: 'This photo already has the maximum number of saved versions, so it was skipped.' };
  }
  if (ref.headTileDocumentId !== input.expectedHeadTileDocumentId) {
    return { status: 'skipped', reason: 'This photo changed after the rollout was queued, so it was skipped.' };
  }
  const versionId = port.createVersionId();
  await input.recordIntent({
    version: 1,
    state: 'intent',
    versionId,
    priorTileId: input.expectedHeadTileDocumentId,
    currentTileId: null,
    alternateVersionId: null,
    projectUpdatedAt: input.expectedProjectUpdatedAt,
    at: port.now(),
  });
  guard?.assertActive();

  let skipped: string | null = null;
  let committed: AutomationJobLibraryVersionReceiptV1 | null = null;

  await openTransient(
    { tileDocumentId: input.expectedHeadTileDocumentId, title: input.title },
    async (lease) => {
      guard?.assertActive();
      lease.mutationAuthority.assertActive();
      await deps.criticEvidence?.begin(lease);
      const minted = await port.mintTargetRestorePoint({
        target: {
          projectId: input.binding.projectId,
          documentRefId: input.binding.documentRefId,
          expectedHeadTileDocumentId: input.expectedHeadTileDocumentId,
          expectedProjectUpdatedAt: input.expectedProjectUpdatedAt,
        },
        versionId,
      });
      if (minted.status !== 'minted') {
        // Nothing has been mutated yet, so this is a clean skip. The lease
        // closes and discards the transient tab on the way out.
        deps.criticEvidence?.revoke();
        skipped = minted.reason;
        return;
      }
      const preparation = minted.preparation;
      await input.recordPrepared({
        version: 1,
        state: 'prepared',
        versionId: preparation.versionId,
        priorTileId: preparation.priorTileId,
        currentTileId: null,
        alternateVersionId: null,
        projectUpdatedAt: preparation.projectUpdatedAtAfter,
        at: preparation.preparedAt,
      });
      guard?.assertActive();

      const capability: LibraryVersionOutputCapabilityV1 = {
        target: input.binding,
        commitPreparedHead: async () => {
          // Capture happens INSIDE the lease, on the document the recipe just
          // changed, at editable fidelity. A flattened capture here would be a
          // silent downgrade of the person's layer stack.
          const saved = await port.captureEditableSnapshot();
          if (saved.fidelity !== 'editable') {
            throw new Error('This rollout target could not be captured as an editable Library snapshot.');
          }
          const result = await port.commitHead({ preparation, next: { ...saved } });
          if (result.status !== 'committed') {
            throw new Error(result.reason);
          }
          return {
            version: 1,
            state: 'committed',
            projectId: preparation.projectId,
            documentRefId: preparation.documentRefId,
            versionId: preparation.versionId,
            priorTileId: preparation.priorTileId,
            currentTileId: saved.tileDocumentId,
            projectUpdatedAt: result.projectUpdatedAt,
            committedAt: port.now(),
          };
        },
      };

      const executed = await runProjectLookExecutableRecipeV1(
        input.executable,
        deps.runtime,
        lease,
        preparation,
        capability,
        guard,
        async (step) => { await deps.stepObserver?.({ file: new File([], input.title), index: input.binding.ordinal, step, documentId: lease.documentId, title: input.title }); },
      );
      await deps.criticEvidence?.finish(lease);
      committed = {
        version: 1,
        state: 'committed',
        versionId: executed.libraryVersion.versionId,
        priorTileId: executed.libraryVersion.priorTileId,
        currentTileId: executed.libraryVersion.currentTileId,
        alternateVersionId: null,
        projectUpdatedAt: executed.libraryVersion.projectUpdatedAt,
        at: executed.libraryVersion.committedAt,
      };
    },
    { isolateDocument: true },
  );

  if (skipped !== null) return { status: 'skipped', reason: skipped };
  if (!committed) {
    throw new Error('This rollout target ended without a Library commit receipt.');
  }
  return { status: 'committed', receipt: committed };
}
