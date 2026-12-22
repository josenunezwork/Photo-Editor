import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { SAMPLE_OPEN_FAILED } from '@/ui/canvas/editorActionErrorCopy';
import { readSamplePhotoFile } from '@/ui/hub/samplePhoto';

let opening = false;

/**
 * Ask's "Try a Sample": opens the plain sample photo, never the layered sample document, because Ask's quick edits
 * serve one layer. `actions` is read again after the fetch, so the open uses the editor as it is then.
 */
export async function openAskSamplePhoto(actions: () => Pick<CanvasActions, 'openFileByMode' | 'showToast'> | null | undefined): Promise<void> {
  // A second press while the photo is read would open a second tab.
  if (opening) return;
  opening = true;
  try {
    const file = await readSamplePhotoFile();
    // A refused open says why itself.
    await actions()?.openFileByMode(file, 'open');
  } catch {
    actions()?.showToast(SAMPLE_OPEN_FAILED, 'error');
  } finally {
    opening = false;
  }
}
