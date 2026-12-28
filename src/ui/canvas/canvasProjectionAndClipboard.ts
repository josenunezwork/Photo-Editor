import { clearLastCopiedImage, imageCopyInProgress, lastCopiedImage } from '@/lib/clipboard/clipboardImageWrite';
import { svgFileFromText } from '@/lib/image/imageFileSupport';
import { PASTED_IMAGE_NAME } from '@/lib/layer/layerNames';
import type { Document as EditorDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { preferredClipboardImageType } from '@/ui/canvas/hooks/useCanvasKeyboardInteraction';

// Release any in-memory clipboard image once the last open document closes.
useDocumentTabsStore.subscribe((state, prev) => {
  const hadOpen = prev.tabs.some((tab) => tab.session !== null);
  const hasOpen = state.tabs.some((tab) => tab.session !== null);
  if (hadOpen && !hasOpen) clearLastCopiedImage();
});

export interface InlineTextVisibilityTarget {
  readonly documentId: string;
  readonly layerId: string;
}

const inlineTextDocumentProjectionCache = new WeakMap<
  EditorDocument,
  Map<string, EditorDocument>
>();

/**
 * Hides the committed text raster only for the compositor frame underneath its
 * live inline editor. The canonical document stays untouched, so abandoning the
 * editor through an unmount or render failure cannot strand a layer as hidden.
 */
export function documentForInlineTextEdit(
  document: EditorDocument,
  target: InlineTextVisibilityTarget | null,
): EditorDocument {
  if (!target || target.documentId !== document.id) {
    return document;
  }

  const cachedProjection = inlineTextDocumentProjectionCache.get(document)?.get(target.layerId);
  if (cachedProjection) {
    return cachedProjection;
  }

  const targetIndex = document.layers.findIndex((layer) => layer.id === target.layerId);
  const layer = document.layers[targetIndex];

  if (!layer?.text || !layer.visible) {
    return document;
  }

  const layers = [...document.layers];
  layers[targetIndex] = { ...layer, visible: false };
  const projection = { ...document, layers };
  const cachedTargets = inlineTextDocumentProjectionCache.get(document);

  if (cachedTargets) {
    cachedTargets.set(target.layerId, projection);
  } else {
    inlineTextDocumentProjectionCache.set(document, new Map([[target.layerId, projection]]));
  }

  return projection;
}

export async function readImageFileFromClipboard(): Promise<File | null> {
  const copying = imageCopyInProgress();
  const copied = copying && await copying;
  if (copied) return new File([copied], `${PASTED_IMAGE_NAME}.png`, { type: copied.type });
  const fallback = () => {
    const held = lastCopiedImage();
    return held ? new File([held], `${PASTED_IMAGE_NAME}.png`, { type: held.type }) : null;
  };
  if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
    const inApp = fallback();
    if (inApp) return inApp;
    throw new Error('Reading images from the clipboard is not supported in this browser.');
  }

  let items: ClipboardItems;
  try {
    items = await navigator.clipboard.read();
  } catch (error) {
    const inApp = fallback();
    if (inApp) return inApp;
    throw error;
  }

  for (const item of items) {
    const type = preferredClipboardImageType(item.types);

    if (type) {
      const blob = await item.getType(type);
      const extension = type.split('/')[1]?.replace('jpeg', 'jpg').replace('+xml', '') ?? 'png';
      return new File([blob], `${PASTED_IMAGE_NAME}.${extension}`, { type });
    }
  }
  for (const item of items) {
    const drawing = item.types.includes('text/plain') ? svgFileFromText(await (await item.getType('text/plain')).text(), PASTED_IMAGE_NAME) : null;
    if (drawing) return drawing;
  }

  // The browser successfully read the system clipboard and confirmed it holds no image; drop any stale in-app copy.
  clearLastCopiedImage();
  return null;
}
