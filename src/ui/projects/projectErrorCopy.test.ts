import { describe, expect, it } from 'vitest';

import { ProjectFromNewerVersionError } from '@/lib/library/libraryDb';
import { PROJECT_LINKED_COPY, projectLinkedFailureMessage } from './projectLinkedCopy';
import { projectArchiveExcludedReason, PROJECT_ARCHIVE_RECEIPT_COPY } from './projectArchiveReceiptCopy';
import { heldReason, COPY as SIZE_COPY } from './image-size-pack-lazy/copy';

describe('project error copy', () => {
  it('preserves recognized project save refusals and hides unexpected errors', () => {
    for (const reason of [PROJECT_LINKED_COPY.changed, PROJECT_LINKED_COPY.full, PROJECT_LINKED_COPY.stalePhoto, PROJECT_LINKED_COPY.stalePhotoLocal]) {
      expect(projectLinkedFailureMessage(new Error(reason))).toBe(reason);
    }
    expect(projectLinkedFailureMessage(new Error('worker 409 /private/file'))).toBe(PROJECT_LINKED_COPY.failed);
    // Trying again cannot work here, and a reload would drop the edit, so the real refusal must be recognised.
    expect(projectLinkedFailureMessage(new ProjectFromNewerVersionError())).toBe(PROJECT_LINKED_COPY.unreadableProject);
  });

  it('keeps raw delivery and archive errors out of visible receipts', () => {
    const raw = 'worker 409 /private/photo.png';
    expect(SIZE_COPY.deliveryError(raw)).not.toContain(raw);
    expect(projectArchiveExcludedReason(raw)).toBe(PROJECT_ARCHIVE_RECEIPT_COPY.excludedUnknown);
    expect(projectArchiveExcludedReason('Its file could not be read (permission denied).')).toBe(PROJECT_ARCHIVE_RECEIPT_COPY.excludedPermission);
  });

  it('explains size preparation failures without implementation terms', () => {
    for (const reason of ['jpeg-worker-required', 'invalid-crc', 'worker-failed']) {
      expect(heldReason(reason)).not.toMatch(/worker|checksum/i);
    }
    expect(heldReason('unknown')).toBe(SIZE_COPY.unexpected);
  });
});
