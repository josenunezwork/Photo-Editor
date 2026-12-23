import { recordDiagnostic } from '@/lib/platform/errorLog';
import type { SnapshotFidelity } from '@/lib/library/types';
import type { LibrarySnapshotCaptureRequest } from '@/ui/canvas/CanvasActionsContext';

/**
 * The flattened picture a library capture stores beside the layers. Null when it cannot be drawn and the save may go
 * without: no older or partly adjusted picture takes its place, because exports read this one as the photo.
 */
export function readLibraryPicture<T>(fidelity: SnapshotFidelity, request: Pick<LibrarySnapshotCaptureRequest, 'pictureOptional'>, read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    if (fidelity !== 'editable' || !request.pictureOptional) throw error;
    recordDiagnostic({ kind: 'error', message: `Saved without a picture: ${String(error)}` });
    return null;
  }
}

/** A layer or mask an editable capture cannot do without; `reason` is what the person is told when it cannot be read. */
export function readLibraryLayer<T>(fidelity: SnapshotFidelity, reason: string, read: () => T | null): T | null {
  let pixels: T | null;
  try {
    pixels = read();
  } catch (error) {
    throw new Error(reason, { cause: error });
  }
  if (!pixels && fidelity === 'editable') throw new Error(reason);
  return pixels;
}
