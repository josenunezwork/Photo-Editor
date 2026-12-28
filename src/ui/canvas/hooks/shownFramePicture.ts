import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { Document } from '@/model/Document';

type Rect = Parameters<Compositor['captureCompositeRectSample']>[1];

/**
 * The picture of the draft on the screen, for whoever looks at it in the person's place. Taken in the frame that drew it,
 * it would hold the window until the graphics card is through with a large photo; so it is taken when the card is idle,
 * from the very document that was drawn, and only while that draft is still the one shown.
 */
export async function shownFramePicture(
  renderer: Compositor, drawn: Document, fromDraft: boolean, maxEdge: number, rect: Rect | null, stillShown: () => boolean,
): Promise<ReadbackPixels | null> {
  try {
    await renderer.whenGpuIdle();
    if (!stillShown() || renderer.isContextLost()) return null;
    return readPixelOnlyDocumentOutput('agent-observation-preview', drawn, (target) => {
      if (fromDraft) return renderer.captureDraftPreviewSample(maxEdge, rect ?? undefined);
      return rect ? renderer.captureCompositeRectSample(target, rect, 65_536) : renderer.captureCompositeSample(target, maxEdge);
    });
  } catch {
    return null;
  }
}
