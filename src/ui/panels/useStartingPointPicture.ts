import { useEffect, useRef } from 'react';

import { HISTORY_THUMBNAIL_MAX_EDGE, historyThumbnailKey } from '@/lib/history/historyVisuals';
import type { Document } from '@/model/Document';
import { currentHistoryIndex } from '@/state/history';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { watchStepOrigins } from './watchStepOrigins';
import { type CanvasActions, useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';

/** True when the document's one layer, read by itself, is the whole picture. */
function isOnePlainPhoto({ height, layers, width }: Document): boolean {
  const layer = layers[0];
  return layers.length === 1 && layer?.type === 'raster' && layer.visible && layer.opacity === 1 && layer.blendMode === 'normal'
    && !layer.hasMask && !layer.blendIf && !layer.quad && (layer.rotation ?? 0) === 0 && layer.offset.x === 0 && layer.offset.y === 0
    && layer.size.w === width && layer.size.h === height
    && !layer.effects.some((effect) => effect.enabled) && !layer.styles.some((style) => style.enabled);
}

/** The photo's picture read at once, before any edit can come; null when only the composite can show it. */
function readPlainPhotoPicture(photoId: string, sample: CanvasActions['sampleActiveLayerPixels']): string | null {
  const { document: photo, history } = useEditorStore.getState();
  if (photo?.id !== photoId || history.undoStack.length > 0 || hasPendingRasterCommit() || !isOnePlainPhoto(photo)) return null;
  const pixels = sample?.(HISTORY_THUMBNAIL_MAX_EDGE)?.pixels;
  const canvas = window.document.createElement('canvas');
  const context = pixels && canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  context.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * Takes the picture of a photo as it was opened, for History's first row. A picture can only be taken of what is on the
 * canvas now, and the History panel may first open many steps later, so this lives in the dock and not in the panel.
 *
 * It does not wait for an idle moment as the later steps do: a first edit would come before it. A document of several
 * layers still takes a moment to read; an edit in that time leaves no picture, because `captureHistoryThumbnail`
 * refuses a photo that changed while it was read.
 */
export function useStartingPointPicture(): void {
  const actions = useOptionalCanvasActions();
  useEffect(watchStepOrigins, []);
  const captureHistoryThumbnail = actions?.captureHistoryThumbnail;
  const sampleActiveLayerPixels = actions?.sampleActiveLayerPixels;
  const cache = useEditorStore((state) => state.historyThumbnailCache);
  const resourceBridge = useEditorStore((state) => state.resourceBridge);
  const seenBridgeRef = useRef(resourceBridge !== null);
  if (resourceBridge !== null) seenBridgeRef.current = true;
  const untouchedId = useEditorStore((state) => (!state.hubOpen && state.history.undoStack.length === 0 ? state.document?.id ?? null : null));
  useEffect(() => {
    if (untouchedId === null || !captureHistoryThumbnail || (seenBridgeRef.current && !resourceBridge)) return;
    const entryIndex = currentHistoryIndex(useEditorStore.getState().history);
    const key = historyThumbnailKey(untouchedId, null, entryIndex);
    // One frame later the photo itself has been drawn, so opening it is not held up.
    const frame = window.requestAnimationFrame(() => {
      cache.allowRetry(key);
      cache.request(key, async (signal) => {
        const dataUrl = readPlainPhotoPicture(untouchedId, sampleActiveLayerPixels);
        return dataUrl ? { dataUrl } : captureHistoryThumbnail({ entryIndex, signal });
      });
    });
    return () => { window.cancelAnimationFrame(frame); };
  }, [cache, captureHistoryThumbnail, resourceBridge, sampleActiveLayerPixels, untouchedId]);
}
