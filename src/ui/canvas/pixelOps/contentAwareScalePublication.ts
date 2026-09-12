import type { DocumentCommitWitness } from '@/state/editorStore';

export interface ContentAwareScaleDocumentIdentity {
  readonly id: string;
  readonly revision: number;
}

export interface ContentAwareScaleWorkSnapshot {
  readonly compositor: unknown;
  readonly document: ContentAwareScaleDocumentIdentity;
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
    readonly rasterEditActive: boolean;
  }>,
): boolean {
  return live.compositor === snapshot.compositor
    && live.document === snapshot.document
    && !live.rasterEditActive;
}

/** A non-null, next-revision witness is the only success signal for the upload. */
export function contentAwareScaleCommitMatches(
  witness: DocumentCommitWitness,
  before: ContentAwareScaleDocumentIdentity,
): boolean {
  return witness.documentId === before.id && witness.revision === before.revision + 1;
}
