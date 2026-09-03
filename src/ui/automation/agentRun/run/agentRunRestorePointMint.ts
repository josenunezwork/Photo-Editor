import type { Document as EditorDocument } from '@/model/Document';
import type { LibraryProject } from '@/lib/library/types';
import {
  MAX_DOCUMENT_VERSIONS,
  type ProjectMutationResult,
} from '@/lib/library/libraryDb';
import type { assessProjectSnapshotCapacity } from '@/lib/library/projectDocuments';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { ProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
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
  if ((ref.versions?.length ?? 0) >= MAX_DOCUMENT_VERSIONS) return refused('version-slots-full');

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
