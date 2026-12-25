import { APP_NAME } from '@/lib/brand';
import type { ProjectSnapshotCapacityAssessment } from '@/lib/library/projectDocuments';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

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
        message: 'This photo is too large to save as an editable version. Save it flattened (one layer) instead, or save fewer layers.',
      };
    case 'storage-unavailable':
      return { kind: 'blocked', message: snapshotStorageUnavailableMessage() };
    case 'blocked':
      return {
        kind: 'blocked',
        message: assessment.blockedMessage
          ?? 'There isn’t room on this device to save this version. Remove older saved versions in Projects, or use Save Project As to keep it as a file.',
      };
  }
}

/**
 * Projects cannot store anything on this device. A browser can be told to allow site data; the desktop
 * app has no such setting, so it gets the one action that exists there.
 */
export function snapshotStorageUnavailableMessage(host?: PlatformHost): string {
  return savesGoStraightToDownloads(host)
    ? `Projects can’t store anything on this device right now. Quit and reopen ${APP_NAME}, then try again.`
    : 'This browser isn’t letting Projects store anything on this device. Allow site data for this page in your browser settings (private windows block it), then try again.';
}

/** A confirmation is valid only for the exact document revision it assessed. */
export function pendingSnapshotMatches(
  pending: { documentId: string; revision: number },
  active: { id: string; revision: number } | null,
): boolean {
  return active !== null && active.id === pending.documentId && active.revision === pending.revision;
}
