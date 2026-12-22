import type { Compositor } from '@/engine/Compositor';
import {
  checkedClipboardImageTargetDimensions,
  CLIPBOARD_CUT_COPY,
  hasVisiblePixels,
  type ClipboardImageScale,
} from '@/lib/clipboard/clipboardImage';
import { clipboardErrorMessage } from '@/lib/clipboard/clipboardText';
import { copiedRegionOf, rememberCopiedRegion } from '@/lib/clipboard/pastePlacement';
import { copyImageBlobToClipboard } from '@/lib/clipboard/clipboardImageWrite';
import { encodePixelsToBlob } from '@/lib/export/encode';
import type { Document as EditorDocument } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { selectionSourceRect } from '@/ui/canvas/pixelOps/coverage';

import { selectedLayerClipboardRegion, selectedLayerPixelsToClipboardBuffer } from './exportRegions';

export type CutClipboardResult =
  | { readonly copied: true; readonly scale: ClipboardImageScale }
  | { readonly copied: false; readonly message: string; readonly tone: 'info' | 'error' };

const refused = (message: string, tone: 'info' | 'error' = 'info'): CutClipboardResult => ({ copied: false, message, tone });

/**
 * The half of a cut that runs before any pixel is erased. Every way it can stop has a message, and
 * the caller may erase only after `copied: true`, so a blocked clipboard never loses pixels.
 */
export async function copyLayerPixelsForCut({ compositor, document, layer, requestedScale, stillCurrent }: {
  readonly compositor: Pick<Compositor, 'readLayerPixelsSrgbAsync' | 'readLayerRegionPixelsSrgbAsync'>;
  readonly document: EditorDocument;
  readonly layer: Layer;
  readonly requestedScale?: ClipboardImageScale;
  readonly stillCurrent: () => boolean;
}): Promise<CutClipboardResult> {
  try {
    const sourceSize = layerSourceSize(layer);
    const selection = document.selection;
    const clipboardRegion = selectedLayerClipboardRegion(layer, selection);
    if (!clipboardRegion) return refused(CLIPBOARD_CUT_COPY.empty);

    // Clipboard resampling floors source coordinates. Expand the inverse
    // center-sampling bound by one source pixel before the readback.
    const candidate = selection && selectionSourceRect(layer, sourceSize.w, sourceSize.h, clipboardRegion, 0.5);
    const x = candidate ? Math.max(0, candidate.x - 1) : 0;
    const y = candidate ? Math.max(0, candidate.y - 1) : 0;
    const readRect = candidate ? {
      x, y,
      w: Math.min(sourceSize.w, candidate.x + candidate.w + 1) - x,
      h: Math.min(sourceSize.h, candidate.y + candidate.h + 1) - y,
    } : undefined;
    const sourcePixels = await (readRect
      ? compositor.readLayerRegionPixelsSrgbAsync(layer, readRect)
      : compositor.readLayerPixelsSrgbAsync(layer));
    if (!stillCurrent()) return refused(CLIPBOARD_CUT_COPY.changedBefore);
    const pixels = sourcePixels
      ? selectedLayerPixelsToClipboardBuffer(layer, sourcePixels, selection, { x, y })
      : null;
    if (!pixels || !hasVisiblePixels(pixels.data)) return refused(CLIPBOARD_CUT_COPY.empty);

    const { scale } = checkedClipboardImageTargetDimensions(pixels.width, pixels.height, requestedScale);
    const blob = await encodePixelsToBlob(pixels, { format: 'png', scale }, true);
    if (!stillCurrent()) return refused(CLIPBOARD_CUT_COPY.changedBefore);
    await copyImageBlobToClipboard(blob);
    rememberCopiedRegion(scale === 1 ? copiedRegionOf(document, clipboardRegion) : null);
    return stillCurrent() ? { copied: true, scale } : refused(CLIPBOARD_CUT_COPY.changedAfter);
  } catch (error) {
    return refused(clipboardErrorMessage(error, CLIPBOARD_CUT_COPY.notCopied), 'error');
  }
}
