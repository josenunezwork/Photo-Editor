import { getPlatformHost } from '@/lib/platform/host/platformHost';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { DragOutState } from '@/ui/canvas/hooks/dragOutFile';

const FAILED = 'Couldn’t share this photo. Try again, or export it first.';
let sharing = false;

/** Makes the file Quick Export would, and shows the Mac's Share menu for it. Nothing is sent until the person chooses there. */
export async function shareFinishedPhoto(actions: CanvasActions): Promise<void> {
  const { files } = getPlatformHost();
  if (files === null || sharing) return;
  sharing = true;
  try {
    // Stored after the first screen, with dragging a photo out; the menu itself is there from the start.
    const { DragOutFile } = await import('@/ui/canvas/hooks/dragOutFile');
    const made = await new Promise<DragOutState>((resolve) => {
      new DragOutFile((state) => { if (state.kind !== 'making') resolve(state); }).prepare(actions, null);
    });
    if (made.kind !== 'ready') { actions.showToast(made.kind === 'refused' ? made.reason : FAILED, 'info'); return; }
    const reply = await files.share({ name: made.file.fileName, bytes: new Uint8Array(await made.file.blob.arrayBuffer()) });
    if (!reply.ok) actions.showToast(FAILED, 'error');
  } catch {
    actions.showToast(FAILED, 'error');
  } finally {
    sharing = false;
  }
}
