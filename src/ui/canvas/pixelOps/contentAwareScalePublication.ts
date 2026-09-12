import type { Document } from '@/model/Document';
import type { DocumentCommitWitness } from '@/state/editorStore';
import type { Command } from '@/state/history';

export interface ContentAwareScaleDocumentIdentity {
  readonly id: string;
  readonly revision: number;
}

export interface ContentAwareScaleWorkSnapshot {
  readonly compositor: unknown;
  readonly document: ContentAwareScaleDocumentIdentity;
  readonly documentReplacementEpoch: number;
  readonly resourceBridge: unknown;
}

/**
 * The two-frame busy yield deliberately gives the browser time to paint. Its
 * captured document is therefore only usable after this exact identity fence.
 */
export function contentAwareScaleWorkIsCurrent(
  snapshot: ContentAwareScaleWorkSnapshot,
  live: Readonly<{
    readonly compositor: unknown;
    readonly document: ContentAwareScaleDocumentIdentity | null;
    readonly documentReplacementEpoch: number;
    readonly resourceBridge: unknown;
    readonly compositorHealthy: boolean;
    readonly rasterEditActive: boolean;
  }>,
): boolean {
  return live.compositor === snapshot.compositor
    && live.document === snapshot.document
    && live.document?.revision === snapshot.document.revision
    && live.documentReplacementEpoch === snapshot.documentReplacementEpoch
    && live.resourceBridge === snapshot.resourceBridge
    && live.compositorHealthy
    && !live.rasterEditActive;
}

/**
 * Publication starts from the `replaceLayers` after-draft, which has already
 * advanced revision once. The completed-resource command advances that draft
 * once more. Bind all three witnesses so the historical +2 transition remains
 * deliberate instead of silently accepting a stale or subscriber-replaced top.
 */
export function contentAwareScaleCommitMatches(
  witness: DocumentCommitWitness,
  after: ContentAwareScaleDocumentIdentity,
  published: Document | null,
  publishedCommand: Command | null,
  witnessedCommand: Command | null,
  topUndoCommand: Command | undefined,
): boolean {
  return witness.documentId === after.id
    && witness.revision === after.revision + 1
    && published !== null
    && published.id === witness.documentId
    && published.revision === witness.revision
    && publishedCommand !== null
    && publishedCommand === topUndoCommand
    && witnessedCommand === topUndoCommand;
}
