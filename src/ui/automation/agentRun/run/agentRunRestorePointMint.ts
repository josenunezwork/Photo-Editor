import type { Document as EditorDocument } from '@/model/Document';
import type { LibraryProject } from '@/lib/library/types';
import {
  MAX_DOCUMENT_VERSIONS,
  type CapacitySafeVersionResultV1,
  type ProjectMutationResult,
} from '@/lib/library/libraryDb';
import type { assessProjectSnapshotCapacity } from '@/lib/library/projectDocuments';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { ProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import type { ProjectLookVersionPreparationV1 } from '@/lib/automation/recipe/libraryVersionOutput';
import {
  AGENT_RUN_RESTORE_POINT_VERSION,
  type AgentRunRestorePointRefusalV1,
  type AgentRunRestorePointV1,
} from '@/lib/automation/agent/run/agentRunRestorePoint';

/*
 * AX21 — mint one Library restore point at the operator's own Run press.
 *
 * The mint is identical in kind to the operator pressing Save Version in
 * `ProjectPanel` (same capture call, same store action, same cap), triggered
 * by the operator's own consent to run, and writing only to the operator's
 * own Library. It moves no agent authority: nothing here is reachable by a
 * provider, proposal, recipe, procedure, or allowlist grant, and no
 * agent-run snapshot space exists — the bytes go to the existing durable
 * `gimpshop-library-tiles` database through the existing library API.
 *
 * Every step fails CLOSED into a coded refusal, and every refusal leaves the
 * run exactly as it runs today: the caller renders a visible notice and
 * proceeds. A refusal is never an error and never blocks or delays dispatch.
 *
 * Two deliberate hard lines, from the lane spec:
 * - `version-slots-full`: the mint REFUSES at `MAX_DOCUMENT_VERSIONS` rather
 *   than letting `pushProjectDocumentVersion` evict the oldest saved version.
 *   A background write that destroys a version the operator saved by hand is
 *   not a safety net, it is a new hazard.
 * - no silent flattened downgrade: `offer-flattened` refuses like every other
 *   non-`save-requested` decision (`projectDocuments.ts` requires the UI to
 *   ask), because a flattened "restore point" that silently lost the layer
 *   stack is exactly the overstated offer this lane exists to avoid.
 *
 * This module is JSX-free on purpose: the region-membership scanner walks
 * the extracted `agentRun/` sources, and this file mounts nothing.
 */

export type MintedAgentRunRestorePointResultV1 =
  | { readonly status: 'minted'; readonly point: AgentRunRestorePointV1 }
  | { readonly status: 'refused'; readonly reason: AgentRunRestorePointRefusalV1 };

export interface MintAgentRunRestorePointDepsV1 {
  /** The exact live document object the run was consented on. */
  readonly document: EditorDocument;
  /** The in-memory live-document → Library-ref linkage (never persisted). */
  readonly findLink: (documentId: string) => ProjectDocumentLink | undefined;
  readonly readProjects: () => readonly LibraryProject[];
  readonly assessCapacity: typeof assessProjectSnapshotCapacity;
  readonly capture: CanvasActions['captureLibrarySnapshot'];
  readonly pushVersion: (
    projectId: string,
    refId: string,
    next: {
      tileDocumentId: string;
      estimatedBytes: number;
      fidelity?: 'editable' | 'flattened';
      title?: string;
      width?: number;
      height?: number;
      layerCount?: number;
      revision?: number;
    },
  ) => Promise<ProjectMutationResult>;
  readonly now: () => number;
}

function refused(reason: AgentRunRestorePointRefusalV1): MintedAgentRunRestorePointResultV1 {
  return { status: 'refused', reason };
}

/*
 * CR9 § 3A — the second arm of the same idea, for a target that is not the
 * live tab.
 *
 * The arm above mints one restore point for the document the operator is
 * looking at, from their own Run press, and deliberately does not block
 * dispatch. A cross-document rollout inverts both halves: the target is a
 * Library ref hydrated into a transient tab, and the reservation is a
 * PRECONDITION — nothing may change that document until this returns
 * `minted`. So this arm is awaited, takes its ids explicitly instead of
 * reading a live linkage, and refuses on anything that moved.
 *
 * It shares the module rather than the function on purpose. The live arm's
 * deps, behaviour and copy are untouched (`MintAgentRunRestorePointDepsV1`
 * gains no member), and the two arms are read side by side, which is where
 * the difference in when-may-work-proceed is easiest to see.
 *
 * It also reserves rather than replaces: the version it appends points at the
 * tile that is STILL the head. The edited head arrives later, through the
 * commit half, under the expectations recorded here. That ordering is the
 * whole safety claim — a road back exists before the first mutation, not
 * after a successful one.
 */

/**
 * The preparation record itself is owned by the UI-neutral sink module, so the
 * Jobs executor and decoder can name it without importing Agent Run UI.
 */
export type { ProjectLookVersionPreparationV1 };

export type ProjectLookTargetRestorePointRefusalV1 =
  | 'project-not-found'
  | 'ref-not-found'
  | 'ref-not-snapshot'
  | 'version-slots-full'
  | 'head-moved'
  | 'project-chain-moved'
  | 'version-count-moved'
  | 'snapshot-capacity-unavailable'
  | 'library-write-refused';

export type MintedProjectLookTargetRestorePointResultV1 =
  | { readonly status: 'minted'; readonly preparation: ProjectLookVersionPreparationV1 }
  | { readonly status: 'refused'; readonly reason: ProjectLookTargetRestorePointRefusalV1 };

/** The head-preserving append, injected so Jobs code stays UI-neutral. */
export type ProjectLookReserveVersionV1 = (input: Readonly<{
  projectId: string;
  documentRefId: string;
  versionId: string;
  expectedHeadTileDocumentId: string;
  expectedVersionCount: number;
  expectedProjectUpdatedAt: number;
}>) => Promise<CapacitySafeVersionResultV1>;

export interface MintAgentRunLibraryTargetRestorePointDepsV1 {
  /** The exact target and the currentness the caller believes it has. */
  readonly target: Readonly<{
    projectId: string;
    documentRefId: string;
    expectedHeadTileDocumentId: string;
    expectedProjectUpdatedAt: number;
  }>;
  /** The already-open transient document, for the editable-capacity gate only. */
  readonly document: EditorDocument;
  /** Minted by the caller so a retry can reuse the same slot. */
  readonly versionId: string;
  readonly readProjects: () => readonly LibraryProject[];
  readonly assessCapacity: typeof assessProjectSnapshotCapacity;
  readonly reserveVersion: ProjectLookReserveVersionV1;
  readonly now: () => number;
}

function refusedTarget(
  reason: ProjectLookTargetRestorePointRefusalV1,
): MintedProjectLookTargetRestorePointResultV1 {
  return { status: 'refused', reason };
}

export async function mintAgentRunLibraryTargetRestorePointV1(
  deps: MintAgentRunLibraryTargetRestorePointDepsV1,
): Promise<MintedProjectLookTargetRestorePointResultV1> {
  const { target } = deps;

  // 1. Read the live ref. Every check below is against what is durable NOW,
  //    not against the preflight the person saw before pressing the button.
  const project = deps.readProjects().find((candidate) => candidate.id === target.projectId);
  if (!project) return refusedTarget('project-not-found');
  const ref = project.documents.find((candidate) => candidate.id === target.documentRefId);
  if (!ref) return refusedTarget('ref-not-found');
  if (ref.source.kind !== 'snapshot') return refusedTarget('ref-not-snapshot');

  // 2. Currentness before capacity, because a moved head means the version we
  //    would reserve is not the one this rollout was planned against.
  if (ref.source.tileDocumentId !== target.expectedHeadTileDocumentId) return refusedTarget('head-moved');
  if (project.updatedAt !== target.expectedProjectUpdatedAt) return refusedTarget('project-chain-moved');

  // 3. Refuse at the cap BEFORE any capacity readback, exactly like the live
  //    arm: a target already holding MAX_DOCUMENT_VERSIONS unpinned versions never reaches a write.
  const versionCount = ref.versions?.length ?? 0;
  const unpinnedCount = (ref.versions ?? []).filter((version) => !version.pinned).length;
  if (unpinnedCount >= MAX_DOCUMENT_VERSIONS) return refusedTarget('version-slots-full');

  // 4. The editable-capacity gate. `offer-flattened` refuses here too: a
  //    rollout that silently flattened an editable source would destroy the
  //    layer stack this whole path exists to preserve.
  let decision: Awaited<ReturnType<typeof assessProjectSnapshotCapacity>>['decision'];
  try {
    decision = (await deps.assessCapacity(deps.document, 'editable')).decision;
  } catch {
    return refusedTarget('snapshot-capacity-unavailable');
  }
  if (decision !== 'save-requested') return refusedTarget('snapshot-capacity-unavailable');

  // 5. The append itself, with every expectation restated inside the one
  //    transaction. Steps 1–3 are a courtesy that produces a precise reason;
  //    this is the guard that actually holds under a concurrent writer.
  let result: CapacitySafeVersionResultV1;
  try {
    result = await deps.reserveVersion({
      projectId: target.projectId,
      documentRefId: target.documentRefId,
      versionId: deps.versionId,
      expectedHeadTileDocumentId: target.expectedHeadTileDocumentId,
      expectedVersionCount: versionCount,
      expectedProjectUpdatedAt: target.expectedProjectUpdatedAt,
    });
  } catch {
    return refusedTarget('library-write-refused');
  }
  if (result.status !== 'changed') {
    if (result.status === 'unchanged') return refusedTarget('ref-not-found');
    switch (result.reason) {
      case 'version-slots-full': return refusedTarget('version-slots-full');
      case 'ref-not-snapshot': return refusedTarget('ref-not-snapshot');
      case 'head-moved': return refusedTarget('head-moved');
      case 'version-count-moved': return refusedTarget('version-count-moved');
      case 'project-chain-moved': return refusedTarget('project-chain-moved');
      default: return refusedTarget('library-write-refused');
    }
  }

  // 6. Believe the record that came back, never the request. A reservation
  //    that moved the head, or that is not actually pointing at the tile we
  //    are about to overwrite, is not a way back — and reporting it as one
  //    would be worse than refusing, because the mutation follows.
  const savedRef = result.project.documents.find((candidate) => candidate.id === target.documentRefId);
  const reserved = savedRef?.versions?.find((version) => version.id === deps.versionId);
  if (
    !savedRef
    || savedRef.source.kind !== 'snapshot'
    || savedRef.source.tileDocumentId !== target.expectedHeadTileDocumentId
    || !reserved
    || reserved.tileDocumentId !== target.expectedHeadTileDocumentId
    || (savedRef.versions?.length ?? 0) !== versionCount + 1
  ) {
    return refusedTarget('library-write-refused');
  }

  return {
    status: 'minted',
    preparation: {
      version: 1,
      state: 'prepared',
      projectId: target.projectId,
      documentRefId: target.documentRefId,
      versionId: deps.versionId,
      priorTileId: target.expectedHeadTileDocumentId,
      versionCountAfter: savedRef.versions?.length ?? versionCount + 1,
      projectUpdatedAtAfter: result.project.updatedAt,
      preparedAt: deps.now(),
    },
  };
}

export async function mintAgentRunRestorePointV1(
  deps: MintAgentRunRestorePointDepsV1,
): Promise<MintedAgentRunRestorePointResultV1> {
  const { document } = deps;

  // 1. Untracked documents get the remedy in words, and nothing else.
  const link = deps.findLink(document.id);
  if (!link) return refused('document-not-in-library');

  // 2. The link must resolve to a live snapshot-backed ref right now.
  const project = deps.readProjects().find((candidate) => candidate.id === link.projectId);
  const ref = project?.documents.find((candidate) => candidate.id === link.refId);
  if (!ref || ref.source.kind !== 'snapshot') return refused('document-source-not-snapshot');

  // 3. Never evict a version the operator saved by hand. Refuse BEFORE any
  //    capture or write, so `pushVersion` is provably never called at the cap.
  if ((ref.versions ?? []).filter((version) => !version.pinned).length >= MAX_DOCUMENT_VERSIONS) {
    return refused('version-slots-full');
  }

  // 4. The capacity gate comes before any readback, and `offer-flattened` is
  //    NOT a downgrade path here — the capture below is never called for it.
  let decision: Awaited<ReturnType<typeof assessProjectSnapshotCapacity>>['decision'];
  try {
    decision = (await deps.assessCapacity(document, 'editable')).decision;
  } catch {
    return refused('snapshot-capacity-unavailable');
  }
  if (decision !== 'save-requested') return refused('snapshot-capacity-unavailable');

  // 5. Exact capture, fenced on the exact document object and revision the
  //    run was consented on: a document that moves mid-capture throws inside
  //    the Canvas boundary rather than storing mislabelled bytes.
  let saved: Awaited<ReturnType<CanvasActions['captureLibrarySnapshot']>>;
  try {
    saved = await deps.capture('editable', {
      documentId: document.id,
      expectedDocument: document,
      expectedRevision: document.revision,
    });
  } catch {
    return refused('capture-failed');
  }

  // 6. The write must prove it happened. On anything but `changed`, the
  //    captured tile is referenced by nothing, becomes an orphan under the
  //    provisioning grace window, and is reaped by tile-integrity
  //    reconciliation — a point recorded on a no-op would silently rot.
  //    The ref's existing title travels unchanged: minting a version must
  //    never rename the operator's document.
  let result: ProjectMutationResult;
  try {
    result = await deps.pushVersion(link.projectId, link.refId, {
      ...saved,
      title: ref.title,
      width: document.width,
      height: document.height,
      layerCount: document.layers.length,
      revision: document.revision,
    });
  } catch {
    return refused('library-write-refused');
  }
  if (result.status !== 'changed') return refused('library-write-refused');

  // 7. Store what came back, never what was requested.
  return {
    status: 'minted',
    point: {
      version: AGENT_RUN_RESTORE_POINT_VERSION,
      projectId: link.projectId,
      refId: link.refId,
      tileDocumentId: saved.tileDocumentId,
      capturedAt: deps.now(),
      revisionAtCapture: document.revision,
      fidelity: saved.fidelity,
    },
  };
}
