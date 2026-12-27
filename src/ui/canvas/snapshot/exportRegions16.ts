import type { Compositor } from '@/engine/Compositor';
import type { ReadbackPixels, ReadbackPixels16 } from '@/engine/CompositorReadback';
import type { Document as EditorDocument } from '@/model/Document';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { RectShape } from '@/model/Selection';
import { selectionValue } from '@/ui/canvas/pixelOps/coverage';
import type { ExportScope } from '@/ui/canvas/CanvasActionsContext';
import { clippedIntegerBounds, withExactExport, opaquePixelBounds, layerBoundsForExport, isolatedActiveLayerDocument, cropReadbackPixels, selectedCompositePixelsAsync } from '@/ui/canvas/snapshot/exportRegions';
import type { ClipboardCopyScope } from '@/lib/clipboard/clipboardImage';
import { activeLayerOf } from '@/model/Layer';

/** Deep-color sibling of {@link cropReadbackPixels} over u16 samples. */
export function cropReadbackPixels16(pixels: ReadbackPixels16, rect: RectShape): ReadbackPixels16 {
  const bounds = clippedIntegerBounds(rect, pixels.width, pixels.height);
  const data = new Uint16Array(bounds.w * bounds.h * 4);

  for (let y = 0; y < bounds.h; y += 1) {
    const start = ((bounds.y + y) * pixels.width + bounds.x) * 4;
    data.set(pixels.data.subarray(start, start + bounds.w * 4), y * bounds.w * 4);
  }

  return { width: bounds.w, height: bounds.h, data };
}
/**
 * Deep-color sibling of {@link scopedExportPixels} (ADR 0017): identical scope
 * semantics over the 16-bit sRGB readback. Selection coverage multiplies into
 * the u16 alpha; active-layer isolation reuses the same isolated document.
 */

export function scopedExportPixels16(compositor: Compositor, document: EditorDocument, scope: ExportScope): ReadbackPixels16 {
  return withExactExport(compositor, () => scopedExportPixels16Inner(compositor, document, scope));
}
function scopedExportPixels16Inner(compositor: Compositor, document: EditorDocument, scope: ExportScope): ReadbackPixels16 {
  if (scope === 'document') {
    return readPixelOnlyDocumentOutput('export', document, (target) => compositor.readCompositePixelsSrgb16(target));
  }

  if (scope === 'selection') {
    const selection = document.selection;

    if (!selection?.bounds) {
      throw new Error('Make a selection before exporting the selection.');
    }

    const composite = readPixelOnlyDocumentOutput('export', document, (target) => compositor.readCompositePixelsSrgb16(target));
    const bounds = clippedIntegerBounds(selection.bounds, document.width, document.height);
    const data = new Uint16Array(bounds.w * bounds.h * 4);

    for (let y = 0; y < bounds.h; y += 1) {
      for (let x = 0; x < bounds.w; x += 1) {
        const documentX = bounds.x + x;
        const documentY = bounds.y + y;
        const sourceOffset = (documentY * composite.width + documentX) * 4;
        const targetOffset = (y * bounds.w + x) * 4;
        const coverage = selectionValue(selection, documentX, documentY);
        // Pixels that end up fully transparent stay [0,0,0,0] (the buffer starts zeroed), so no
        // colour from unselected areas hides under alpha 0 and fringes when placed elsewhere.
        const alpha = coverage > 0 ? Math.round((composite.data[sourceOffset + 3] ?? 0) * coverage) : 0;
        if (alpha === 0) continue;
        data[targetOffset] = composite.data[sourceOffset] ?? 0;
        data[targetOffset + 1] = composite.data[sourceOffset + 1] ?? 0;
        data[targetOffset + 2] = composite.data[sourceOffset + 2] ?? 0;
        data[targetOffset + 3] = alpha;
      }
    }

    return { width: bounds.w, height: bounds.h, data };
  }

  const { isolated, includedIds } = isolatedActiveLayerDocument(document);
  const pixels = readPixelOnlyDocumentOutput('export', isolated, (target) => compositor.readCompositePixelsSrgb16(target));
  const alphaBounds = opaquePixelBounds(pixels);
  const geometryBounds = layerBoundsForExport(document, includedIds);
  return cropReadbackPixels16(pixels, alphaBounds ?? geometryBounds);
}
/**
 * The visible pixels to put on the clipboard and the document area they came from, so a paste into
 * the same photo can land in place. `null` when the active layer has nothing visible to copy. A
 * selection also limits a layer copy.
 *
 * Call it with the compositor's `loadAsyncReadback()` settled: the reader then draws `document` and submits the
 * whole read before it first yields, so an edit, Undo or tab switch while the pixels arrive cannot reach them.
 */
export async function clipboardCopyPixels(
  compositor: Compositor, document: EditorDocument, scope: ClipboardCopyScope
): Promise<{ pixels: ReadbackPixels; region: RectShape; } | null> {
  const active = activeLayerOf(document);
  if (scope === 'active-layer' && (!active || active.type === 'adjustment')) return null;
  // Hold the selection from the moment of the press before the first pause; never re-read the store.
  const selection = document.selection;
  const selectionBounds = selection?.bounds ?? null;
  const source = scope === 'active-layer'
    ? { ...isolatedActiveLayerDocument(document).isolated, selection }
    : document;
  const composite = await readPixelOnlyDocumentOutput('clipboard-copy', source, (target) => (
    compositor.readCompositePixelsSrgbAsync(target, undefined, { exactSpatialOps: true })
  ));
  if (!composite) throw new Error('The photo could not be read.');
  if (scope === 'document') return { pixels: composite, region: { x: 0, y: 0, w: document.width, h: document.height } };
  if (selection && selectionBounds) {
    const region = clippedIntegerBounds(selectionBounds, document.width, document.height);
    return { pixels: await selectedCompositePixelsAsync(composite, selection, region), region };
  }
  const region = opaquePixelBounds(composite);
  return region && { pixels: cropReadbackPixels(composite, region), region };
}
