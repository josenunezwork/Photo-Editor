import type { Compositor } from '@/engine/Compositor';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { useEditorStore } from '@/state/editorStore';
import { graphicsCaughtUp } from '@/ui/canvas/hooks/graphicsCaughtUp';

import type { LocalSegmentationSourceCapture, LocalSegmentationSourceNow } from './segmentation-lazy/LocalSegmentationSelectionHost';

/** Which photo is open and in what state, without reading its pixels. */
export function localSegmentationSourceNow(generation: number): LocalSegmentationSourceNow | null {
  const document = useEditorStore.getState().document;
  return document && { document, documentId: document.id, revision: document.revision, generation, width: document.width, height: document.height };
}

/** The whole open photo, for the windows that find something in it. Null when it cannot be read, or changed while it was. */
export async function readLocalSegmentationSource(compositor: Compositor | null, readGeneration: () => number): Promise<LocalSegmentationSourceCapture | null> {
  const { document } = useEditorStore.getState();
  const source = localSegmentationSourceNow(readGeneration());
  if (!compositor || !document || !source) return null;
  try {
    await graphicsCaughtUp(compositor);
    const pixels = await readPixelOnlyDocumentOutput('editor-composite-readback', document, (target) => compositor.readCompositePixelsSrgbAsync(target));
    if (pixels?.width !== source.width || pixels.height !== source.height) return null;
    return useEditorStore.getState().document === document && readGeneration() === source.generation ? Object.freeze({ ...source, rgba: pixels.data }) : null;
  } catch {
    return null;
  }
}
