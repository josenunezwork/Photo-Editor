/**
 * CR9 § 3A — the durable plan for "do this to the other N", and the three
 * things it deliberately does NOT contain.
 *
 * It does not contain permission. `executionAuthority` is the literal `'none'`
 * at every level, and the coordinator will not observe a job of this kind
 * unless a live in-memory grant is handed to it separately. A reload leaves
 * the plan, the items, and the receipts exactly where they were, and leaves the
 * work parked.
 *
 * It does not contain a second copy of the recipe. `AutomationJobPlan` already
 * carries the validated `recipeSnapshot`; this scope carries the digest that
 * says which recipe it was, and the executable form is reconstructed by
 * re-parsing the snapshot through the closed compiler. One source of truth
 * means a tampered record fails a comparison rather than choosing a winner.
 *
 * It does not contain a frozen "the project may only look like this" number
 * that its own writes would invalidate. A rollout mutates the project it is
 * rolling out across — twice per target — so a single frozen `updatedAt` would
 * reject target 2 as drift. The chain below is instead advanced by CR9's own
 * recorded receipts and by nothing else, so an unrelated rating, note, or sync
 * write still revokes.
 */

import type { LibraryProject, LibraryDocumentRef } from '@/lib/library/types';
import {
  MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES,
} from '@/lib/library/projectDocuments';
import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';
import {
  parseProjectLookExecutableRecipeV1,
  LIBRARY_VERSION_OUTPUT_STEP_V1,
  type ProjectLookExecutableRecipeV1,
} from '@/lib/automation/recipe/libraryVersionOutput';

import {
  MAX_PROJECT_LOOK_ROLLOUT_TARGETS,
  PROJECT_LOOK_ROLLOUT_JOB_KIND,
  decodeAutomationJobPlan,
  type AutomationJobItem,
  type AutomationJobLibraryVersionReceiptV1,
  type AutomationJobPlan,
  type AutomationJobSubmission,
  type ProjectLookRolloutPlanV1,
  type ProjectLookSkipV1,
  type ProjectLookTargetWitnessV1,
} from './types';

const PROJECT_LOOK_VERSION_PREFIX = 'project-look-rollout:';

/** Every reason a ref cannot take part. Each maps to one sentence in the UI. */
export type ProjectLookTargetSkipReasonV1 =
  | 'not-a-snapshot'
  | 'version-slots-full'
  | 'open-in-editor'
  | 'cloud-backup'
  | 'storage-capacity'
  | 'excluded-by-operator';

export interface ProjectLookTargetClassificationV1 {
  readonly runnable: readonly ProjectLookTargetWitnessV1[];
  readonly skipped: ReadonlyArray<{
    readonly documentRefId: string;
    readonly title: string;
    readonly reason: ProjectLookTargetSkipReasonV1;
  }>;
}

export interface ProjectLookTargetClassificationInputV1 {
  readonly project: LibraryProject;
  readonly canaryDocumentRefId: string;
  /** Ref ids open in ANY editor tab, active or not. */
  readonly openDocumentRefIds: ReadonlySet<string>;
  /** Ref ids the person excluded in the rehearsal sheet. */
  readonly excludedDocumentRefIds?: ReadonlySet<string>;
  /** Current durable snapshot residency, from `assessProjectSnapshotCapacity`. */
  readonly aggregateSnapshotBytes: number;
}

function refIsSnapshot(ref: LibraryDocumentRef): boolean {
  return ref.source.kind === 'snapshot';
}

/**
 * Classifies every non-canary ref in exact project order.
 *
 * This is a PREVIEW of admission, not a reservation. It exists so the count on
 * the button is the count that can actually run and every exclusion has a
 * visible reason before the press. Phase A rechecks slots, capacity,
 * currentness and open tabs immediately before each target's mutation, and a
 * later drift becomes a named skip rather than a silent substitution.
 */
export function classifyProjectLookTargetsV1(
  input: ProjectLookTargetClassificationInputV1,
): ProjectLookTargetClassificationV1 {
  const runnable: ProjectLookTargetWitnessV1[] = [];
  const skipped: Array<{ documentRefId: string; title: string; reason: ProjectLookTargetSkipReasonV1 }> = [];
  // Cloud backup is refused for the whole project, not per ref: the current
  // push selects snapshot ids that are not already archived remotely, so a
  // CHANGED head tile is not proven to upload. Guessing at that protocol
  // would tell someone their backup is current when it is not.
  const cloudBacked = input.project.sync?.enabled === true;
  let projectedAggregateBytes = input.aggregateSnapshotBytes;

  for (const ref of input.project.documents) {
    if (ref.id === input.canaryDocumentRefId) continue;
    if (runnable.length >= MAX_PROJECT_LOOK_ROLLOUT_TARGETS) break;
    const title = ref.title;
    if (cloudBacked) {
      skipped.push({ documentRefId: ref.id, title, reason: 'cloud-backup' });
      continue;
    }
    if (input.excludedDocumentRefIds?.has(ref.id)) {
      skipped.push({ documentRefId: ref.id, title, reason: 'excluded-by-operator' });
      continue;
    }
    if (!refIsSnapshot(ref)) {
      skipped.push({ documentRefId: ref.id, title, reason: 'not-a-snapshot' });
      continue;
    }
    if ((ref.versions?.length ?? 0) >= MAX_DOCUMENT_VERSIONS) {
      skipped.push({ documentRefId: ref.id, title, reason: 'version-slots-full' });
      continue;
    }
    if (input.openDocumentRefIds.has(ref.id)) {
      skipped.push({ documentRefId: ref.id, title, reason: 'open-in-editor' });
      continue;
    }
    // Each admitted target adds ONE new head tile of roughly the size of the
    // one it replaces. Summing them against the same aggregate limit is what
    // stops twenty-three individually-passing targets from collectively
    // exceeding it and failing halfway through.
    const estimatedBytes = ref.storageBytes ?? 0;
    if (projectedAggregateBytes + estimatedBytes > MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES) {
      skipped.push({ documentRefId: ref.id, title, reason: 'storage-capacity' });
      continue;
    }
    projectedAggregateBytes += estimatedBytes;
    runnable.push({
      documentRefId: ref.id,
      ordinal: runnable.length,
      headTileDocumentId: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : '',
      versionCount: ref.versions?.length ?? 0,
    });
  }

  return { runnable, skipped };
}

export interface ProjectLookRolloutEnqueueRequestV1 {
  readonly dedupeKey: string;
  readonly assignmentId: string;
  readonly assignmentRecordDigest: string;
  readonly project: LibraryProject;
  readonly canaryDocumentRefId: string;
  readonly executable: ProjectLookExecutableRecipeV1;
  readonly targets: readonly ProjectLookTargetWitnessV1[];
  readonly excluded: readonly ProjectLookSkipV1[];
}

/**
 * Builds the durable submission. It throws rather than trimming: a scope that
 * does not survive its own decoder is a bug in the caller, and quietly
 * dropping a target would make the number on the button a lie.
 */
export function buildProjectLookRolloutSubmissionV1(
  request: ProjectLookRolloutEnqueueRequestV1,
): AutomationJobSubmission {
  const scope: ProjectLookRolloutPlanV1 = {
    kind: PROJECT_LOOK_ROLLOUT_JOB_KIND,
    executionAuthority: 'none',
    assignmentId: request.assignmentId,
    assignmentRecordDigest: request.assignmentRecordDigest,
    projectId: request.project.id,
    projectUpdatedAt: request.project.updatedAt,
    canaryDocumentRefId: request.canaryDocumentRefId,
    targetWitnesses: request.targets.map((target, ordinal) => ({ ...target, ordinal })),
    recipeDigest: request.executable.recipeDigest,
    excluded: request.excluded,
  };
  const plan: AutomationJobPlan = {
    schemaVersion: 1,
    kind: PROJECT_LOOK_ROLLOUT_JOB_KIND,
    recipeId: request.executable.recipe.id,
    recipeVersion: `${PROJECT_LOOK_VERSION_PREFIX}${request.executable.recipeDigest}`,
    recipeSnapshot: JSON.parse(JSON.stringify(request.executable.recipe)) as ProjectLookExecutableRecipeV1['recipe'],
    target: { kind: 'project', projectId: request.project.id, projectName: request.project.name.slice(0, 256) },
    parameters: {},
    attachments: request.targets.map((target) => {
      const ref = request.project.documents.find((document) => document.id === target.documentRefId);
      return {
        kind: 'project-document' as const,
        id: `project-document:${request.project.id}:${target.documentRefId}`,
        projectId: request.project.id,
        documentRefId: target.documentRefId,
        name: ref?.title ?? target.documentRefId,
      };
    }),
    steps: [
      { id: 'preflight', label: 'Verify Project', sideEffect: 'none' },
      // The ids are deliberately the SAME as an ordinary project batch's: the
      // coordinator's checkpoint machinery keys on them, and a rollout wants
      // exactly that machinery. Only the human-facing labels differ.
      // External, because a Library head replacement is a durable effect an
      // uncertain attempt must not silently retry.
      { id: 'run-batch', label: 'Run Look Rollout', sideEffect: 'external' },
      { id: 'record-report', label: 'Record Rollout Report', sideEffect: 'none' },
    ],
    projectLookRollout: scope,
    executionAuthority: 'none',
  };
  const decoded = decodeAutomationJobPlan(plan);
  if (!decoded || !decoded.projectLookRollout) {
    throw new Error('This look rollout could not be recorded as a durable local job.');
  }
  return { dedupeKey: request.dedupeKey, plan: decoded };
}

export interface DecodedProjectLookRolloutPlanV1 {
  readonly scope: ProjectLookRolloutPlanV1;
  readonly executable: ProjectLookExecutableRecipeV1;
}

/**
 * Re-decodes a durable plan into its executable form.
 *
 * The recipe is rebuilt from the snapshot through the same closed compiler the
 * eligible branch used, so a record whose steps were edited on disk — or whose
 * digest was edited to match different steps — fails here instead of running.
 */
export function decodeProjectLookRolloutPlanV1(
  plan: AutomationJobPlan,
): DecodedProjectLookRolloutPlanV1 | null {
  if (plan.kind !== PROJECT_LOOK_ROLLOUT_JOB_KIND || !plan.projectLookRollout) return null;
  if (plan.executionAuthority !== 'none') return null;
  if (plan.recipeVersion !== `${PROJECT_LOOK_VERSION_PREFIX}${plan.projectLookRollout.recipeDigest}`) return null;
  const parsed = parseProjectLookExecutableRecipeV1({
    recipe: plan.recipeSnapshot,
    steps: [...plan.recipeSnapshot.steps, LIBRARY_VERSION_OUTPUT_STEP_V1],
    recipeDigest: plan.projectLookRollout.recipeDigest,
  });
  if (parsed.status !== 'accepted') return null;
  return { scope: plan.projectLookRollout, executable: parsed.executable };
}

/**
 * The only project `updatedAt` this rollout may still be looking at.
 *
 * Every CR9 write records the value the store returned, so the chain is READ
 * from receipts rather than predicted. The alternative — assuming each write
 * bumps by one — is wrong: the store takes `Math.max(now, updatedAt + 1)`, and
 * a wall-clock `now` is not one more than the last value.
 */
export function projectLookRolloutExpectedUpdatedAtV1(
  scope: ProjectLookRolloutPlanV1,
  items: readonly AutomationJobItem[],
): number {
  let expected = scope.projectUpdatedAt;
  for (const item of items) {
    const receipt = item.libraryVersion;
    if (!receipt) continue;
    if (receipt.projectUpdatedAt > expected) expected = receipt.projectUpdatedAt;
  }
  return expected;
}

export type ProjectLookCurrentnessVerdictV1 =
  | { readonly status: 'current' }
  | {
      readonly status: 'revoked';
      readonly reason: 'project-missing' | 'project-drifted' | 'target-missing' | 'head-moved' | 'target-reordered';
    };

/**
 * Rechecks the whole scope immediately before one target runs.
 *
 * A per-target head check alone is not enough: a person can reorder or delete
 * OTHER photos between two targets, which changes what "the other 7 photos"
 * meant when they agreed to it. Anything that moved outside CR9's own recorded
 * writes revokes, and the remaining work parks.
 */
export function assertProjectLookRolloutCurrentV1(
  scope: ProjectLookRolloutPlanV1,
  project: LibraryProject | null,
  items: readonly AutomationJobItem[],
): ProjectLookCurrentnessVerdictV1 {
  if (!project || project.id !== scope.projectId) return { status: 'revoked', reason: 'project-missing' };
  if (project.updatedAt !== projectLookRolloutExpectedUpdatedAtV1(scope, items)) {
    return { status: 'revoked', reason: 'project-drifted' };
  }
  const order = project.documents.map((document) => document.id);
  let cursor = 0;
  for (const witness of scope.targetWitnesses) {
    const ref = project.documents.find((document) => document.id === witness.documentRefId);
    if (!ref) return { status: 'revoked', reason: 'target-missing' };
    const position = order.indexOf(witness.documentRefId);
    if (position < cursor) return { status: 'revoked', reason: 'target-reordered' };
    cursor = position;
    const receipt = items.find((item) => item.documentRefId === witness.documentRefId)?.libraryVersion;
    const expectedHead = expectedHeadTileFor(witness, receipt);
    if (ref.source.kind !== 'snapshot' || ref.source.tileDocumentId !== expectedHead) {
      return { status: 'revoked', reason: 'head-moved' };
    }
  }
  return { status: 'current' };
}

/**
 * What this target's head should be right now: the witnessed pre-run tile
 * until CR9 committed a new one, and the committed tile afterwards.
 */
export function expectedHeadTileFor(
  witness: ProjectLookTargetWitnessV1,
  receipt: AutomationJobLibraryVersionReceiptV1 | undefined,
): string {
  if (receipt?.state === 'committed' && receipt.currentTileId) return receipt.currentTileId;
  if (receipt?.state === 'put-back' && receipt.currentTileId) return receipt.currentTileId;
  return witness.headTileDocumentId;
}
