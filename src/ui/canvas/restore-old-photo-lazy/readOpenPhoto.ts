import type { Compositor } from '@/engine/Compositor';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { flushPendingRasterCommit, hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { graphicsCaughtUp } from '@/ui/canvas/hooks/graphicsCaughtUp';

import { photoAsSeen, type SeenPhoto } from './photoAsSeen';

/** A photo whose tab has just come to the front cannot be read at once. */
const TRIES = 40, AGAIN_MS = 250;

/**
 * The open photo for a window that works on it, once its last edit is done and the graphics card has all of it. `read` is
 * asked again while it answers null. Returns why there is nothing to work on, in the words of `copy`.
 */
export async function readOpenPhoto<T>(copy: Readonly<Record<'busy' | 'noPhoto' | 'unread', string>>, signal: AbortSignal,
  read: (compositor: Compositor, photo: SeenPhoto) => Promise<T | null>): Promise<T | string> {
  const port = shopReadyPort(), opened = useEditorStore.getState().document;
  if (!port || !opened) return copy.noPhoto;
  flushPendingRasterCommit();
  const { automationDocumentIsolationActive, automationIsolationQuarantine } = useEditorStore.getState();
  if (port.editIsActive() || hasPendingRasterCommit() || automationDocumentIsolationActive || automationIsolationQuarantine) return copy.busy;
  await awaitPendingFullResolutionUpgrade(opened.id);
  for (let tries = 0; tries < TRIES && !signal.aborted; tries += 1) {
    const { document } = useEditorStore.getState(), compositor = port.renderer(), photo = document && photoAsSeen(document);
    if (document && !photo) return copy.noPhoto;
    if (photo && compositor && !compositor.isContextLost()) {
      await graphicsCaughtUp(compositor, signal);
      const found = await read(compositor, photo);
      if (found !== null) return found;
    }
    await new Promise((again) => { window.setTimeout(again, AGAIN_MS); });
  }
  return copy.unread;
}
