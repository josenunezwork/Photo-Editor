import type { ProjectSnapshotCapacityAssessment } from '@/lib/library/projectDocuments';

export type EditableSnapshotDecision =
  | { kind: 'capture-editable' }
  | { kind: 'confirm-flattened'; message: string }
  | { kind: 'blocked'; message: string };

/** Converts storage policy into an explicit, never-silent UI choice. */
export function editableSnapshotDecision(assessment: ProjectSnapshotCapacityAssessment): EditableSnapshotDecision {
  switch (assessment.decision) {
    case 'save-requested':
      return { kind: 'capture-editable' };
    case 'offer-flattened':
      return {
        kind: 'confirm-flattened',
        message: 'This document is too large to save as an editable Library snapshot. You can save one rendered layer instead; its layers, masks, and effects will not remain separately editable.',
      };
    case 'storage-unavailable':
      return { kind: 'blocked', message: 'Library storage is unavailable. Enable browser storage and try again.' };
    case 'blocked':
      return {
        kind: 'blocked',
        message: assessment.blockedMessage
          ?? 'This document exceeds the available Library snapshot storage budget. Free Library space or reduce the document size and try again.',
      };
  }
}

/** A confirmation is valid only for the exact document revision it assessed. */
export function pendingSnapshotMatches(
  pending: { documentId: string; revision: number },
  active: { id: string; revision: number } | null,
): boolean {
  return active !== null && active.id === pending.documentId && active.revision === pending.revision;
}
