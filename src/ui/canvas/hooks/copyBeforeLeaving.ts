import type { Compositor } from '@/engine/Compositor';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { writeRecoveryCopiesWithin } from '@/lib/platform/recoveryCheckpointPort';
import { recoveryCopyIsHeld } from '@/lib/platform/recoveryHold';
import { copyHoldsPhoto } from '@/ui/canvas/recoveryCheckpointWriter';
import { acquireDocumentResourceVisit } from './documentTabPaging';
import { arrivingPictureStands } from './leftPhotoScreens';

/** The longest a change of photos waits for the copy; a write that hangs must not hold a person on the photo for good. */
const COPY_BEFORE_LEAVING_MS = 3000;

/**
 * Writes away the photo being left, its recovery copy first: what its layers are written to is gone with the page, so a
 * crash between the two lost the last change. No renderer: it stays loaded, and the copy has its own time. `holdVisit` lets
 * go of the resource visit held so far and holds the one given, because the copy needs a visit of its own.
 */
export async function writeAfterCopy(renderer: Compositor | null, tab: DocumentTabSession, holdVisit: (next?: () => void) => void, write: () => Promise<void>): Promise<void> {
  const document = tab.session?.document;
  if (renderer) await arrivingPictureStands();
  if (renderer && document && (tab.session?.dirty || recoveryCopyIsHeld(tab.id)) && !copyHoldsPhoto(tab.id, document)) {
    await awaitPendingFullResolutionUpgrade(document.id);
    holdVisit();
    try { await writeRecoveryCopiesWithin([tab.id], COPY_BEFORE_LEAVING_MS); } finally { holdVisit(await acquireDocumentResourceVisit(renderer)); }
  }
  await write();
}
