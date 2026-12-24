import type { Document as EditorDocument } from '@/model/Document';
import type { CompositeSnapshot, LibrarySnapshotCaptureRequest } from './CanvasActionsContext';

/** A reviewed export is valid only while the exact document object and revision survive encoding. */
export function compositeSnapshotIdentityMatches(
  current: EditorDocument | null,
  expectedDocument: EditorDocument,
  expectedDocumentId: string | undefined,
  expectedRevision: number | undefined,
): boolean {
  return current === expectedDocument
    && current.id === expectedDocument.id
    && (expectedDocumentId === undefined || current.id === expectedDocumentId)
    && (expectedRevision === undefined || current.revision === expectedRevision);
}

export function librarySnapshotIdentityMatches(
  current: EditorDocument | null,
  expectedDocument: EditorDocument,
  request: LibrarySnapshotCaptureRequest,
): boolean {
  return compositeSnapshotIdentityMatches(
    current,
    expectedDocument,
    request.documentId,
    request.expectedRevision,
  );
}

/** Pure pre-readback guard for reviewed exports; encoded scaling is irrelevant. */
export function reviewedExportSourceFitsBound(width: number, height: number, maxPixels: number): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && Number.isSafeInteger(maxPixels)
    && width > 0 && height > 0 && maxPixels > 0 && width * height <= maxPixels;
}

export function attachSourceRawDigest(snapshot: CompositeSnapshot, sourceRawDigest: string | undefined): CompositeSnapshot {
  if (!sourceRawDigest) return snapshot;
  const result = Object.create(null) as CompositeSnapshot;
  Object.assign(result, snapshot, { sourceRawDigest });
  return Object.freeze(result);
}
