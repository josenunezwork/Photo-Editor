import type { Compositor } from '@/engine/Compositor';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { useEditorStore } from '@/state/editorStore';
import { graphicsCaughtUp } from '@/ui/canvas/hooks/graphicsCaughtUp';

import type { LocalSegmentationSourceCapture, LocalSegmentationSourceNow } from './segmentation-lazy/LocalSegmentationSelectionHost';

/** Which photo is open and in what state, without reading its pixels. */
export function openPhotoNow(generation: number): LocalSegmentationSourceNow | null {
  const document = useEditorStore.getState().document;
  return document && { document, documentId: document.id, revision: document.revision, generation, width: document.width, height: document.height };
}

/**
 * The whole open photo, for the windows that find something in it: every pixel of it, or, when it has more than `maxPixels`,
 * a smaller averaged copy. Null when it cannot be read, or changed while it was.
 */
export async function readOpenPhotoPixels(
  compositor: Compositor | null, readGeneration: () => number, maxPixels = Infinity,
): Promise<LocalSegmentationSourceCapture | null> {
  const { document } = useEditorStore.getState();
  const source = openPhotoNow(readGeneration());
  if (!compositor || !document || !source) return null;
  const whole = source.width * source.height <= maxPixels;
  try {
    await graphicsCaughtUp(compositor);
    const isCurrent = () => useEditorStore.getState().document === document && readGeneration() === source.generation;
    const pixels = await readPixelOnlyDocumentOutput('editor-composite-readback', document, async (target) => {
      if (!whole) {
        return compositor.captureCompositeSampleAsync(target, Math.floor(Math.sqrt(maxPixels)), undefined, undefined, true);
      }
      const { readCompositeStrips } = await import('@/ui/canvas/readCompositeStrips');
      return readCompositeStrips(compositor, target, undefined, isCurrent);
    });
    if (!pixels || (whole && (pixels.width !== source.width || pixels.height !== source.height))) return null;
    return isCurrent()
      ? Object.freeze({ ...source, rgba: pixels.data, rgbaWidth: pixels.width, rgbaHeight: pixels.height }) : null;
  } catch {
    return null;
  }
}
