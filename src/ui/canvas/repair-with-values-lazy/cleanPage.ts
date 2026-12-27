/** Clean Up a Page with its values: the open photo's page, straightened and cleaned, in one step. */
import { CleanPageWorkerClient } from '@/lib/pixelOps/cleanPageWorkerClient';
import type { CleanPageMode } from '@/lib/pixelOps/pageClean';
import { fullFrameCorners } from '@/lib/pixelOps/pageGeometry';
import { useEditorStore } from '@/state/editorStore';
import { isCleanPageCommitBlocked, keepCleanedPage, readOpenDocumentRgba } from '@/ui/canvas/clean-page-lazy/cleanPageCommit';
import { CLEAN_PAGE_COPY as COPY } from '@/ui/canvas/clean-page-lazy/cleanPageCopy';

import { refused, type RepairAnswer } from './repairAnswer';

const PAGE = 'page-1';

export async function cleanPage(look: CleanPageMode, findCorners: boolean, signal: AbortSignal): Promise<RepairAnswer> {
  const { document, resourceBridge } = useEditorStore.getState();
  if (!document) return refused(COPY.noPhoto);
  if (isCleanPageCommitBlocked()) return refused(COPY.busyEdit);
  const maxEdge = resourceBridge?.maxTextureSize ?? 8192, client = new CleanPageWorkerClient();
  try {
    const read = await readOpenDocumentRgba(document.id, signal);
    if (!read) return refused(COPY.noPhoto);
    const { width, height } = read.image, page = await client.loadRgba(PAGE, read.image, maxEdge, signal, undefined, true);
    if (findCorners && !page.found) return { kind: 'nothing', found: 0, reason: 'No paper edges found. Run it again with findCorners false to clean the whole photo as one page.' };
    const corners = findCorners ? page.corners : fullFrameCorners();
    const { image, shape } = await client.renderFull(PAGE, corners, look, maxEdge, signal);
    const reason = await keepCleanedPage(read.document, image, signal);
    if (reason) return refused(reason);
    const at = useEditorStore.getState().document, isCut = at?.width === image.width && at.height === image.height;
    return {
      kind: 'done', found: findCorners ? 1 : 0,
      details: {
        // Where the page lay before; from now on the photo is the page.
        cornersBefore: corners.map(({ x, y }) => ({ x: Math.round(x * width), y: Math.round(y * height) })),
        paper: shape.matched, isCutToPage: isCut, page: { width: image.width, height: image.height },
      },
    };
  } catch (error) {
    return refused(error instanceof Error && error.message ? error.message : COPY.installFailed);
  } finally {
    client.dispose();
  }
}
