import type { Compositor } from '@/engine/Compositor';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { STORED_PICTURE_EDGE } from '@/lib/library/thumbnailBudget';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { encodeStoredPicture } from './photoThumbnailEncode';
import { prepareBoundedPngSource, snapshotCanvas2dContext } from './snapshotEncode';

/**
 * The small picture kept with a recovery copy, so its card shows the unsaved work. The photo on screen is read from the
 * renderer; a tab behind it may have its pixels paged out, so its own tab picture is used while that is still true. A photo
 * left right after its change has none yet, but is still loaded.
 */
export async function takeRecoveryPicture(renderer: Compositor, tab: DocumentTabSession, document: Document): Promise<string | null> {
  const isShown = () => useEditorStore.getState().document === document;
  if (isShown()) {
    const pixels = await renderer.captureCompositeSampleAsync(document, STORED_PICTURE_EDGE, undefined, isShown, true);
    return pixels ? encodeStoredPicture(prepareBoundedPngSource(pixels)) : null;
  }
  const preview = tab.preview && tab.previewRevision === document.revision ? tab.preview
    : await (await import('@/ui/canvas/hooks/documentTabPaging')).previewOfLeftPhoto(renderer, document);
  if (!preview) return null;
  const bytes = Uint8Array.from(atob(preview.slice(preview.indexOf(',') + 1)), char => char.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    snapshotCanvas2dContext(canvas, { alpha: true })?.drawImage(bitmap, 0, 0);
    return await encodeStoredPicture({ canvas, width: bitmap.width, height: bitmap.height });
  } finally {
    bitmap.close();
  }
}
