/**
 * CR9 § 3B — the one place a rollout grant becomes a runnable job, and the
 * only place the coordinator can ever hear about one.
 *
 * The durable plan says `executionAuthority: 'none'`. The coordinator asks
 * this module three questions before it will claim such a job — is there a
 * live grant, may I spend a count on this exact photo, and what Library
 * operations may I use — and every answer is computed from memory that dies
 * with the tab. There is no persisted state here, no storage key, and no way
 * to reconstruct a grant from anything on disk.
 *
 * The AX21 reservation arm is reached by a DYNAMIC import. It lives in Agent
 * Run UI, and a static edge from this module would drag that graph into the
 * automation runtime — the exact boundary the program's byte rules exist to
 * keep. The import is awaited inside the reservation call, which already runs
 * before any mutation, so a first-use fetch is never in flight while a
 * transient document is open.
 */

import { awaitSeriesRunnerHold } from '@/lib/automation/recipe/bridge';
import type { CreativeSeriesLiveExecutionV1 } from '@/lib/automation/project/jobs/creativeSeriesJobPort';
import { CREATIVE_SERIES_RUNTIME_COPY } from '@/lib/automation/project/jobs/creativeSeriesRuntimeCopy';
import { createId } from '@/model/Layer';
import { assessProjectSnapshotCapacity } from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';
import type { Document as EditorDocument } from '@/model/Document';
import type { CapacitySafeVersionOptionsV1, CapacitySafeVersionResultV1 } from '@/lib/library/libraryDb';
import type { ProjectLookRolloutGateV1 } from '@/lib/automation/project/jobs/coordinator';
import type { ProjectLookRolloutTargetPortV1 } from '@/lib/automation/project/jobs/projectLookRolloutPlan';
import {
  createAgentProjectLookGrantRegistryV1,
  projectLookGrantScopeBindingV1,
  type AgentProjectLookGrantRegistryV1,
  type AgentProjectLookGrantV1,
} from '@/lib/automation/agent/project/agentProjectLookGrant';
import type { AutomationJobSubmitResult } from '@/lib/automation/project/jobs/database';
import type { AutomationJobSubmission } from '@/lib/automation/project/jobs/types';

/**
 * The process-wide registry.
 *
 * A grant belongs to a tab, not to a component: a re-render, a remount, or a
 * route change must not mint a second one, and closing the tab must destroy
 * this one. A module singleton is the only shape with both properties.
 */
export const agentProjectLookGrantRegistry: AgentProjectLookGrantRegistryV1 =
  createAgentProjectLookGrantRegistryV1();

const creativeSeriesExecutions = new Map<string, CreativeSeriesLiveExecutionV1>();
export interface CreativeSeriesSourceBindingV1 { readonly runId: string; readonly sourceDocument: EditorDocument }
const creativeSeriesOrigins = new Map<string, { binding: CreativeSeriesSourceBindingV1; revision: number; transientActive: boolean }>();

/** Read-only preservation witness; it grants no document or execution authority. */
export function isCreativeSeriesOwnedTransientV1(input: Readonly<{ runId: string | null; sourceDocument: EditorDocument | null; currentDocument: EditorDocument | null }>): boolean {
  if (!input.runId || !input.sourceDocument || input.currentDocument === input.sourceDocument) return false;
  for (const [jobId, witness] of creativeSeriesOrigins) {
    if (witness.transientActive && witness.binding.runId === input.runId && witness.binding.sourceDocument === input.sourceDocument
      && input.sourceDocument.revision === witness.revision && creativeSeriesExecutions.get(jobId)?.isExecutingTarget() === true) return true;
  }
  return false;
}
export function registerCreativeSeriesExecutionV1(jobId: string, execution: CreativeSeriesLiveExecutionV1, origin?: CreativeSeriesSourceBindingV1): boolean {
  if (creativeSeriesExecutions.has(jobId) || !execution.hasLiveGrant()) return false;
  creativeSeriesExecutions.set(jobId, execution);
  if (origin) creativeSeriesOrigins.set(jobId, { binding: Object.freeze({ ...origin }), revision: origin.sourceDocument.revision, transientActive: false });
  projectLookRolloutPump?.(); return true;
}

export interface ProjectLookRolloutPortDepsV1 {
  readonly readProjects: () => readonly LibraryProject[];
  /** The live transient document, for the editable-capacity gate only. */
  readonly readDocument: () => EditorDocument | null;
  readonly pushVersionMode: (
    projectId: string,
    refId: string,
    next: { tileDocumentId: string; estimatedBytes: number; fidelity?: 'editable' | 'flattened'; title?: string; width?: number; height?: number; layerCount?: number; revision?: number },
    versionId: string,
    options: CapacitySafeVersionOptionsV1,
  ) => Promise<CapacitySafeVersionResultV1>;
  /** Exact editable capture of the open transient document, or `null`. */
  readonly captureLibrarySnapshot: ((
    fidelity: 'editable' | 'flattened',
    request?: unknown,
  ) => Promise<{ tileDocumentId: string; estimatedBytes: number; fidelity: 'editable' | 'flattened' }>) | null;
  /** Injected so a host without IndexedDB, and a test, can both be honest. */
  readonly assessCapacity?: typeof assessProjectSnapshotCapacity;
  readonly now?: () => number;
  readonly createVersionId?: () => string;
  readonly registry?: AgentProjectLookGrantRegistryV1;
}

/**
 * Builds the coordinator's gate.
 *
 * `createTargetPort` returns `null` whenever the host cannot serve one of the
 * Library operations — a missing capture action, an unavailable editor. That
 * `null` is what parks the job: the coordinator refuses to run a rollout it
 * cannot give a way back to, rather than running it without one.
 */
export function createProjectLookRolloutGateV1(
  deps: ProjectLookRolloutPortDepsV1,
): ProjectLookRolloutGateV1 {
  const registry = deps.registry ?? agentProjectLookGrantRegistry;
  const now = deps.now ?? (() => Date.now());

  return {
    hasLiveGrant: (jobId) => registry.hasLiveGrant(jobId, now()) || creativeSeriesExecutions.get(jobId)?.hasLiveGrant() === true,
    prepareSeriesTarget: async (jobId, plan, project, items, refId, port) => {
      // R113 -- the development-only bridge hold, read before this target is
      // admitted and so before any of its work begins. Dead branch in every
      // production build; see src/lib/automation/recipe/bridge.ts for the
      // standing absence proof.
      if (import.meta.env.DEV) await awaitSeriesRunnerHold();
      const execution = creativeSeriesExecutions.get(jobId);
      const prepared = await execution?.prepareTarget(plan, project, items, refId, port);
      if (!execution || !prepared) return null;
      return { ...prepared, duringTransient: async <T>(run: () => Promise<T>): Promise<T> => {
        const witness = creativeSeriesOrigins.get(jobId);
        // Enter only around the real native transient call. That call acquires
        // the existing exclusive document-transition capability synchronously,
        // before the first await or observable replacement of the active doc.
        if (witness && (deps.readDocument() !== witness.binding.sourceDocument || witness.binding.sourceDocument.revision !== witness.revision)) {
          execution.revoke(); throw new Error(CREATIVE_SERIES_RUNTIME_COPY.sourceChanged);
        }
        if (witness) witness.transientActive = true;
        try { return await run(); } finally { if (witness) witness.transientActive = false; }
      } };
    },
    claimTarget: (jobId, documentRefId, rehearsalDigest, scope) => {
      try {
        return registry.claimTarget(jobId, documentRefId, now(), rehearsalDigest,
          scope ? projectLookGrantScopeBindingV1(scope) : undefined);
      } catch {
        registry.revoke(jobId, 'rehearsal-drift');
        return false;
      }
    },
    revoke: (jobId, reason) => {
      creativeSeriesExecutions.get(jobId)?.revoke(); creativeSeriesExecutions.delete(jobId); creativeSeriesOrigins.delete(jobId);
      // Any reason the coordinator gives is a real revocation: it saw drift,
      // a missing target, or an uncertain mutation. The registry keeps the
      // specific one so the sentence a person reads can be specific too.
      registry.revoke(jobId, reason === 'project-drifted' || reason === 'project-missing'
        ? 'project-drift'
        : reason === 'target-missing' || reason === 'target-reordered'
          ? 'target-drift'
          : reason === 'head-moved'
            ? 'project-drift'
            : 'uncertain-mutation');
    },
    createTargetPort: (jobId): ProjectLookRolloutTargetPortV1 | null => {
      const capture = deps.captureLibrarySnapshot;
      if (!capture) return null;
      if (!registry.hasLiveGrant(jobId, now()) && creativeSeriesExecutions.get(jobId)?.hasLiveGrant() !== true) return null;
      return {
        readTargetRef: (documentRefId) => {
          for (const project of deps.readProjects()) {
            const ref = project.documents.find((candidate) => candidate.id === documentRefId);
            if (!ref) continue;
            return {
              isSnapshot: ref.source.kind === 'snapshot',
              headTileDocumentId: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : '',
              versionCount: ref.headPinned ? 0 : (ref.versions ?? []).filter((version) => !version.pinned).length,
              ...(ref.versions ? { versions: ref.versions } : {}),
              ...(ref.headPinned ? { headPinned: ref.headPinned } : {}),
            };
          }
          return null;
        },
        mintTargetRestorePoint: async (input) => {
          const document = deps.readDocument();
          if (!document) return { status: 'refused', reason: 'The transient document was unavailable.' };
          // Dynamic on purpose: the arm lives in Agent Run UI, and this module
          // must not carry a static edge into that graph.
          const { mintAgentRunLibraryTargetRestorePointV1 } =
            await import('@/ui/automation/agentRun/run/agentRunRestorePointMint');
          const result = await mintAgentRunLibraryTargetRestorePointV1({
            target: input.target,
            document,
            versionId: input.versionId,
            readProjects: deps.readProjects,
            assessCapacity: deps.assessCapacity ?? assessProjectSnapshotCapacity,
            reserveVersion: (reserve) => deps.pushVersionMode(
              reserve.projectId,
              reserve.documentRefId,
              // In `preserve-head` mode the head is not moved, so `next` names
              // the tile that is already installed and nothing else is read.
              { tileDocumentId: reserve.expectedHeadTileDocumentId, estimatedBytes: 0 },
              reserve.versionId,
              {
                mode: 'preserve-head',
                expectedHeadTileDocumentId: reserve.expectedHeadTileDocumentId,
                expectedVersionCount: reserve.expectedVersionCount,
                expectedProjectUpdatedAt: reserve.expectedProjectUpdatedAt,
              },
            ),
            now,
          });
          return result.status === 'minted'
            ? { status: 'minted', preparation: result.preparation }
            : { status: 'refused', reason: projectLookReservationSentenceV1(result.reason) };
        },
        commitHead: async (input) => {
          const result = await deps.pushVersionMode(
            input.preparation.projectId,
            input.preparation.documentRefId,
            input.next,
            // The version id is unused by the commit mode; the reservation it
            // must match is named in the options instead.
            input.preparation.versionId,
            {
              mode: 'install-head',
              reservedVersionId: input.preparation.versionId,
              expectedHeadTileDocumentId: input.preparation.priorTileId,
              expectedVersionCount: input.preparation.versionCountAfter,
              expectedProjectUpdatedAt: input.preparation.projectUpdatedAtAfter,
            },
          );
          if (result.status !== 'changed') {
            return {
              status: 'refused',
              reason: result.status === 'refused'
                ? projectLookCommitSentenceV1(result.reason)
                : 'This photo is no longer in the project.',
            };
          }
          return { status: 'committed', projectUpdatedAt: result.project.updatedAt };
        },
        captureEditableSnapshot: async () => capture('editable'),
        createVersionId: deps.createVersionId ?? (() => createId('library-doc-version')),
        now,
      };
    },
  };
}

/** One sentence per reservation refusal. Each says what to do about it. */
export function projectLookReservationSentenceV1(reason: string): string {
  switch (reason) {
    case 'version-slots-full':
      return 'This photo already has five saved versions, so it was skipped. Delete one to include it next time.';
    case 'ref-not-snapshot':
      return 'This photo is not a saved Library snapshot, so it was skipped.';
    case 'head-moved':
    case 'project-chain-moved':
    case 'version-count-moved':
      return 'This photo changed after the rollout was queued, so it was skipped.';
    case 'snapshot-capacity-unavailable':
      return 'There is not enough local storage for an editable version of this photo, so it was skipped.';
    case 'project-not-found':
    case 'ref-not-found':
      return 'This photo is no longer in the project.';
    default:
      return 'A Library version could not be saved for this photo, so it was skipped.';
  }
}

/** One sentence per commit refusal. A commit refusal changed nothing. */
export function projectLookCommitSentenceV1(reason: string): string {
  switch (reason) {
    case 'head-moved':
    case 'version-count-moved':
    case 'project-chain-moved':
      return 'This photo changed while the rollout was working on it, so its result was not installed.';
    case 'reserved-version-missing':
      return 'The saved version this photo was going to fall back to is gone, so its result was not installed.';
    default:
      return 'This photo’s result could not be installed as its Library head.';
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
 * CR9b § 3B — the press, and the only order that keeps the count honest.
 *
 * The durable job and the memory-only grant are two different records in two
 * different places, and between writing the first and registering the second
 * there is a window in which a pump could claim a job nobody has granted. That
 * window is harmless by construction — `hasLiveGrant` answers `false` and the
 * coordinator parks the job rather than running it — but it is still the wrong
 * order to leave to luck, so the registration happens here, synchronously,
 * between the durable receipt and the pump nudge.
 *
 * The nudge is a published callback rather than an import of the provider,
 * because the arrow only ever points this way: the provider knows about this
 * module, this module must never know about the provider.
 * ───────────────────────────────────────────────────────────────────────────*/

let projectLookRolloutPump: (() => void) | null = null;

/**
 * The coordinator provider publishes its own pump scheduler here while it is
 * mounted, and retracts it on unmount. Without one, a queued rollout waits for
 * the provider's ordinary fallback poll: later, never lost.
 */
export function publishProjectLookRolloutPumpV1(next: (() => void) | null): void {
  projectLookRolloutPump = next;
}

export type SubmitAgentProjectLookRolloutResultV1 =
  | Readonly<{ status: 'queued'; jobId: string; count: number }>
  | Readonly<{ status: 'refused'; reason: 'duplicate-job' | 'grant-refused' | 'submit-failed' }>;

export interface SubmitAgentProjectLookRolloutDepsV1 {
  readonly submit: (submission: AutomationJobSubmission) => Promise<AutomationJobSubmitResult>;
  readonly registry?: AgentProjectLookGrantRegistryV1;
  readonly pump?: (() => void) | null;
}

/**
 * Records one rollout: the durable job first, then the grant that is the only
 * thing able to run it.
 *
 * A deduped or conflicting submission is refused rather than granted. Both mean
 * a job with this dedupe key already exists, and topping an existing job up
 * with a fresh count is exactly the "one Keep as standing consent" ADR 0075
 * Decision 2 forbids.
 */
export async function submitAgentProjectLookRolloutV1(
  submission: AutomationJobSubmission,
  grant: AgentProjectLookGrantV1,
  deps: SubmitAgentProjectLookRolloutDepsV1,
): Promise<SubmitAgentProjectLookRolloutResultV1> {
  const registry = deps.registry ?? agentProjectLookGrantRegistry;
  const scope = submission.plan.projectLookRollout;
  // A rehearsal approval and its durable submission are one exact binding.
  // In particular, omission on either side must not become a legacy bypass.
  if (!scope || scope.rehearsalDigest !== grant.rehearsalDigest
    || scope.assignmentId !== grant.assignmentId
    || scope.assignmentRecordDigest !== grant.assignmentRecordDigest
    || scope.projectId !== grant.projectId || scope.projectUpdatedAt !== grant.projectUpdatedAt
    || scope.recipeDigest !== grant.recipeDigest
    || scope.targetWitnesses.length !== grant.grantedCount
    || scope.targetWitnesses.some((target, index) => target.documentRefId !== grant.orderedTargetIds[index])) {
    return { status: 'refused', reason: 'grant-refused' };
  }
  let result: AutomationJobSubmitResult;
  try {
    result = await deps.submit(submission);
  } catch {
    return { status: 'refused', reason: 'submit-failed' };
  }
  if (result.status !== 'created') return { status: 'refused', reason: 'duplicate-job' };
  if (!registry.register(result.job.id, grant, projectLookGrantScopeBindingV1(scope))) {
    return { status: 'refused', reason: 'grant-refused' };
  }
  const pump = deps.pump === undefined ? projectLookRolloutPump : deps.pump;
  pump?.();
  return { status: 'queued', jobId: result.job.id, count: grant.grantedCount };
}
