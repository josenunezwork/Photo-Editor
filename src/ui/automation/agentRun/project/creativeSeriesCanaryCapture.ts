import { createId } from '@/model/Layer';
import type { Document } from '@/model/Document';
import {
  pushProjectDocumentVersionIfCapacityV1,
  type CapacitySafeVersionRefusalV1,
} from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

export interface CreativeSeriesCanaryCaptureRequestV1 {
  readonly project: LibraryProject;
  readonly documentRefId: string;
  readonly document: Document;
  readonly runId: string;
  /** Exact live Keep identity; Undo/rewind/another Keep invalidates this identity. */
  readonly keptCanaryWitness: string;
}

export interface CreativeSeriesCanaryCapturePortV1 {
  readonly capture: CanvasActions['captureLibrarySnapshot'];
  /**
   * Synchronous host check of the exact document object/revision, run and Keep
   * witness, Assignment, project linkage and reviewed targets. Must not read a
   * captured boolean: this runs again inside the authoritative write transaction.
   */
  readonly isCurrent: () => boolean;
}

export interface CreativeSeriesCanarySavedEvidenceV1 {
  readonly project: LibraryProject;
  readonly oldHeadTileDocumentId: string;
  readonly newHeadTileDocumentId: string;
  readonly savedDocumentRevision: number;
  readonly archivedHeadVersionId: string;
}

export type CreativeSeriesCanaryCaptureResultV1 =
  | ({ readonly status: 'saved' } & CreativeSeriesCanarySavedEvidenceV1)
  | ({ readonly status: 'uncertain'; readonly reason: 'source-moved-after-save' } & CreativeSeriesCanarySavedEvidenceV1)
  | { readonly status: 'refused'; readonly reason: CapacitySafeVersionRefusalV1 | 'source-missing' };

/**
 * Called only by the labelled Save Kept Example and Prepare Plans action. It
 * saves the current kept canvas as an editable Library head, preserving the
 * outgoing head without eviction. It does not admit or execute any target.
 *
 * Errors from capture/storage reject; they must not be presented as success.
 * A committed save followed by source drift returns its evidence as uncertain:
 * the host must refresh/review, never prepare plans from that stale Keep.
 * Uninstalled captures retain the existing Library provisioning/GC lifecycle.
 * No store cache refresh occurs here; the host rebinds its offer and cache once.
 */
export async function saveCreativeSeriesCanaryV1(
  request: CreativeSeriesCanaryCaptureRequestV1,
  port: CreativeSeriesCanaryCapturePortV1,
): Promise<CreativeSeriesCanaryCaptureResultV1> {
  const { document, documentRefId, runId, keptCanaryWitness } = request;
  const projectId = request.project.id;
  const updatedAt = request.project.updatedAt;
  const ref = request.project.documents.find((item) => item.id === documentRefId);
  if (!ref || ref.source.kind !== 'snapshot') return { status: 'refused', reason: 'source-missing' };
  const oldHeadTileDocumentId = ref.source.tileDocumentId;
  const versionCount = ref.versions?.length ?? 0;
  const revision = document.revision;
  const documentId = document.id;
  const title = document.name;
  const width = document.width;
  const height = document.height;
  const layerCount = document.layers.length;
  const isCurrent = (): boolean => document.revision === revision && port.isCurrent();
  if (!runId || !keptCanaryWitness || !isCurrent()) return { status: 'refused', reason: 'source-moved' };
  const saved = await port.capture('editable', {
    documentId, expectedDocument: document, expectedRevision: revision,
  });
  if (!isCurrent()) return { status: 'refused', reason: 'source-moved' };
  if (saved.fidelity !== 'editable' || !saved.tileDocumentId || saved.tileDocumentId === oldHeadTileDocumentId) {
    throw new Error('The kept canary capture did not produce a new editable Library snapshot.');
  }
  const archivedHeadVersionId = createId('version');
  const result = await pushProjectDocumentVersionIfCapacityV1(projectId, documentRefId, {
    ...saved, title, width, height, layerCount, revision,
  }, archivedHeadVersionId, Date.now(), {
    mode: 'archive-head', expectedHeadTileDocumentId: oldHeadTileDocumentId,
    expectedVersionCount: versionCount, expectedProjectUpdatedAt: updatedAt,
    assertMaySave: isCurrent,
  });
  if (result.status === 'unchanged') return { status: 'refused', reason: 'source-missing' };
  if (result.status === 'refused') return result;
  const evidence: CreativeSeriesCanarySavedEvidenceV1 = {
    project: result.project, oldHeadTileDocumentId, newHeadTileDocumentId: saved.tileDocumentId,
    savedDocumentRevision: revision, archivedHeadVersionId,
  };
  return isCurrent()
    ? { status: 'saved', ...evidence }
    : { status: 'uncertain', reason: 'source-moved-after-save', ...evidence };
}
