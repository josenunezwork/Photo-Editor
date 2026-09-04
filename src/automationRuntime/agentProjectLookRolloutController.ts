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

import { createId } from '@/model/Layer';
import { assessProjectSnapshotCapacity } from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';
import type { Document as EditorDocument } from '@/model/Document';
import type { CapacitySafeVersionOptionsV1, CapacitySafeVersionResultV1 } from '@/lib/library/libraryDb';
import type { ProjectLookRolloutGateV1 } from '@/lib/automation/project/jobs/coordinator';
import type { ProjectLookRolloutTargetPortV1 } from '@/lib/automation/project/jobs/projectLookRolloutPlan';
import {
  createAgentProjectLookGrantRegistryV1,
  type AgentProjectLookGrantRegistryV1,
} from '@/lib/automation/agent/project/agentProjectLookGrant';

/**
 * The process-wide registry.
 *
 * A grant belongs to a tab, not to a component: a re-render, a remount, or a
 * route change must not mint a second one, and closing the tab must destroy
 * this one. A module singleton is the only shape with both properties.
 */
export const agentProjectLookGrantRegistry: AgentProjectLookGrantRegistryV1 =
  createAgentProjectLookGrantRegistryV1();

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
    hasLiveGrant: (jobId) => registry.hasLiveGrant(jobId, now()),
    claimTarget: (jobId, documentRefId) => registry.claimTarget(jobId, documentRefId, now()),
    revoke: (jobId, reason) => {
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
      if (!registry.hasLiveGrant(jobId, now())) return null;
      return {
        readTargetRef: (documentRefId) => {
          for (const project of deps.readProjects()) {
            const ref = project.documents.find((candidate) => candidate.id === documentRefId);
            if (!ref) continue;
            return {
              isSnapshot: ref.source.kind === 'snapshot',
              headTileDocumentId: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : '',
              versionCount: ref.versions?.length ?? 0,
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
