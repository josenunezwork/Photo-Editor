/**
 * Export/readback pixel-region math lifted out of CanvasView.
 *
 * These functions already took the Compositor, the document, and the export
 * scope as arguments — they never read component state or the editor store — so
 * module scope is their natural home. Keeping them here means the readback
 * geometry can be reasoned about (and reused by the 8-bit and 16-bit paths)
 * without opening the component.
 */

import type { Compositor, ReadbackPixels, ReadbackPixels16 } from '@/engine/Compositor';
import type { ClipboardCopyScope } from '@/lib/clipboard/clipboardImage';
import type { PixelBuffer as ExportPixelBuffer } from '@/lib/export/encode';
import { documentToSourcePoint, integerSourceToDocumentOffset, layerDocumentBounds } from '@/lib/layer/layerTransform';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { getLayerAndDescendantIds, type Document as EditorDocument } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import type { RectShape, Selection } from '@/model/Selection';
import type { ExportScope } from '@/ui/canvas/CanvasActionsContext';
import { intersectRects, selectionValue } from '@/ui/canvas/pixelOps/coverage';

export function selectedLayerClipboardRegion(layer: Layer, documentSelection: Selection | null): RectShape | null {
  if (documentSelection?.bounds === null) {
    return null;
  }

  const displayedBounds = layerDocumentBounds(layer);
  const layerDocBounds = {
    x: Math.floor(displayedBounds.x),
    y: Math.floor(displayedBounds.y),
    w: Math.max(1, Math.ceil(displayedBounds.x + displayedBounds.w) - Math.floor(displayedBounds.x)),
    h: Math.max(1, Math.ceil(displayedBounds.y + displayedBounds.h) - Math.floor(displayedBounds.y)),
  };
  return documentSelection?.bounds
    ? intersectRects(layerDocBounds, documentSelection.bounds)
    : layerDocBounds;

}

export function selectedLayerPixelsToClipboardBuffer(
  layer: Layer,
  source: ExportPixelBuffer,
  documentSelection: Selection | null,
  sourceOrigin = { x: 0, y: 0 },
): ExportPixelBuffer | null {
  const region = selectedLayerClipboardRegion(layer, documentSelection);
  if (!region || region.w < 1 || region.h < 1) return null;

  const offset = integerSourceToDocumentOffset(layer);
  const x0 = region.x - (offset?.x ?? 0) - sourceOrigin.x;
  const y0 = region.y - (offset?.y ?? 0) - sourceOrigin.y;
  if (offset && !documentSelection && source.width === region.w && source.height === region.h
    && x0 === 0 && y0 === 0) {
    return source;
  }

  const data = new Uint8Array(region.w * region.h * 4);
  if (offset && documentSelection && x0 >= 0 && y0 >= 0
    && x0 + region.w <= source.width && y0 + region.h <= source.height) {
    for (let y = 0; y < region.h; y += 1) {
      const sourceOffset = ((y0 + y) * source.width + x0) * 4;
      const rowOffset = y * region.w * 4;
      const selectionOffset = (region.y + y) * documentSelection.width + region.x;
      data.set(source.data.subarray(sourceOffset, sourceOffset + region.w * 4), rowOffset);
      for (let x = 0; x < region.w; x += 1) {
        const coverage = documentSelection.data[selectionOffset + x] ?? 0;
        if (coverage >= 1) continue;
        const targetOffset = rowOffset + x * 4;
        if (coverage <= 0) data.fill(0, targetOffset, targetOffset + 4);
        else data[targetOffset + 3] = Math.round(data[targetOffset + 3]! * coverage);
      }
    }
    return { width: region.w, height: region.h, data };
  }

  for (let y = 0; y < region.h; y += 1) {
    for (let x = 0; x < region.w; x += 1) {
      const docX = region.x + x;
      const docY = region.y + y;
      const localPoint = documentToSourcePoint(layer, { x: docX + 0.5, y: docY + 0.5 });
      const localX = Math.floor(localPoint.x) - sourceOrigin.x;
      const localY = Math.floor(localPoint.y) - sourceOrigin.y;
      const coverage = selectionValue(documentSelection, docX, docY);

      if (coverage <= 0 || localX < 0 || localY < 0 || localX >= source.width || localY >= source.height) {
        continue;
      }

      const sourceOffset = (localY * source.width + localX) * 4;
      const targetOffset = (y * region.w + x) * 4;
      data[targetOffset] = source.data[sourceOffset] ?? 0;
      data[targetOffset + 1] = source.data[sourceOffset + 1] ?? 0;
      data[targetOffset + 2] = source.data[sourceOffset + 2] ?? 0;
      data[targetOffset + 3] = Math.round((source.data[sourceOffset + 3] ?? 0) * coverage);
    }
  }

  return { width: region.w, height: region.h, data };
}

function withExactExport<T>(compositor: Compositor, fn: () => T): T {
  return typeof compositor.withExactSpatialOps === 'function'
    ? compositor.withExactSpatialOps(fn)
    : fn();
}

export function scopedExportPixels(compositor: Compositor, document: EditorDocument, scope: ExportScope): ReadbackPixels {
  return withExactExport(compositor, () => scopedExportPixelsInner(compositor, document, scope));
}

function scopedExportPixelsInner(compositor: Compositor, document: EditorDocument, scope: ExportScope): ReadbackPixels {
  if (scope === 'document') {
    return readPixelOnlyDocumentOutput('export', document, (target) => compositor.readCompositePixelsSrgb(target));
  }

  if (scope === 'selection') {
    const selection = document.selection;

    if (!selection?.bounds) {
      throw new Error('Make a selection before exporting the selection.');
    }

    const composite = readPixelOnlyDocumentOutput('export', document, (target) => compositor.readCompositePixelsSrgb(target));
    const bounds = clippedIntegerBounds(selection.bounds, document.width, document.height);
    const data = new Uint8Array(bounds.w * bounds.h * 4);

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
  const pixels = readPixelOnlyDocumentOutput('export', isolated, (target) => compositor.readCompositePixelsSrgb(target));
  const alphaBounds = opaquePixelBounds(pixels);
  const geometryBounds = layerBoundsForExport(document, includedIds);
  return cropReadbackPixels(pixels, alphaBounds ?? geometryBounds);
}

/**
 * The visible pixels to put on the clipboard and the document area they came from, so a paste into
 * the same photo can land in place. `null` when the active layer has nothing visible to copy. A
 * selection also limits a layer copy.
 */
export function clipboardCopyPixels(
  compositor: Compositor, document: EditorDocument, scope: ClipboardCopyScope,
): { pixels: ReadbackPixels; region: RectShape } | null {
  if (scope === 'document') {
    return {
      pixels: withExactExport(compositor, () => readPixelOnlyDocumentOutput(
        'clipboard-copy', document, (target) => compositor.readCompositePixelsSrgb(target),
      )),
      region: { x: 0, y: 0, w: document.width, h: document.height },
    };
  }
  const active = activeLayerOf(document);
  if (scope === 'active-layer' && (!active || active.type === 'adjustment')) return null;
  const source = scope === 'active-layer'
    ? { ...isolatedActiveLayerDocument(document).isolated, selection: document.selection }
    : document;
  if (document.selection?.bounds) {
    return {
      pixels: scopedExportPixels(compositor, source, 'selection'),
      region: clippedIntegerBounds(document.selection.bounds, document.width, document.height),
    };
  }
  const pixels = withExactExport(compositor, () => readPixelOnlyDocumentOutput(
    'clipboard-copy', source, (target) => compositor.readCompositePixelsSrgb(target),
  ));
  const region = opaquePixelBounds(pixels);
  return region && { pixels: cropReadbackPixels(pixels, region), region };
}

/**
 * Build the single-layer (or single-group) document used by active-layer
 * export: the target is unclipped and reparented to the root so it composites
 * alone, and the selection is dropped. Shared by the 8-bit and deep (16-bit)
 * scoped-export paths.
 */
function isolatedActiveLayerDocument(document: EditorDocument): { isolated: EditorDocument; includedIds: ReadonlySet<string> } {
  const active = activeLayerOf(document);

  if (!active) {
    throw new Error('Select a layer before exporting the active layer.');
  }

  if (active.type === 'adjustment') {
    throw new Error('Adjustment layers need a backdrop and cannot be exported as standalone pixels.');
  }

  const includedIds = active.type === 'group'
    ? getLayerAndDescendantIds(document, active.id)
    : new Set([active.id]);
  const layers = document.layers
    .filter((layer) => includedIds.has(layer.id))
    .map((layer) => layer.id === active.id
      ? { ...layer, clipToBelow: false, parentId: null }
      : layer);
  const isolated: EditorDocument = {
    ...document,
    activeLayerId: active.id,
    layers,
    revision: document.revision + 1_000_013,
    selection: null,
  };
  return { isolated, includedIds };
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

function clippedIntegerBounds(rect: RectShape, width: number, height: number): { x: number; y: number; w: number; h: number } {
  const x = Math.max(0, Math.min(width - 1, Math.floor(rect.x)));
  const y = Math.max(0, Math.min(height - 1, Math.floor(rect.y)));
  const right = Math.max(x + 1, Math.min(width, Math.ceil(rect.x + rect.w)));
  const bottom = Math.max(y + 1, Math.min(height, Math.ceil(rect.y + rect.h)));
  return { x, y, w: right - x, h: bottom - y };
}

function opaquePixelBounds(pixels: { width: number; height: number; data: Uint8Array | Uint16Array }): RectShape | null {
  let minX = pixels.width;
  let minY = pixels.height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < pixels.height; y += 1) {
    for (let x = 0; x < pixels.width; x += 1) {
      if ((pixels.data[(y * pixels.width + x) * 4 + 3] ?? 0) === 0) {
        continue;
      }

      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }

  return maxX >= minX && maxY >= minY
    ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
    : null;
}

function layerBoundsForExport(document: EditorDocument, includedIds: ReadonlySet<string>): RectShape {
  const bounds = document.layers
    .filter((layer) => includedIds.has(layer.id) && layer.type === 'raster')
    .map(layerDocumentBounds);

  if (bounds.length === 0) {
    return { x: 0, y: 0, w: 1, h: 1 };
  }

  const left = Math.min(...bounds.map((rect) => rect.x));
  const top = Math.min(...bounds.map((rect) => rect.y));
  const right = Math.max(...bounds.map((rect) => rect.x + rect.w));
  const bottom = Math.max(...bounds.map((rect) => rect.y + rect.h));
  return {
    x: Math.max(0, Math.floor(left)),
    y: Math.max(0, Math.floor(top)),
    w: Math.max(1, Math.min(document.width, Math.ceil(right)) - Math.max(0, Math.floor(left))),
    h: Math.max(1, Math.min(document.height, Math.ceil(bottom)) - Math.max(0, Math.floor(top))),
  };
}

function cropReadbackPixels(pixels: ReadbackPixels, rect: RectShape): ReadbackPixels {
  const bounds = clippedIntegerBounds(rect, pixels.width, pixels.height);
  const data = new Uint8Array(bounds.w * bounds.h * 4);

  for (let y = 0; y < bounds.h; y += 1) {
    const start = ((bounds.y + y) * pixels.width + bounds.x) * 4;
    data.set(pixels.data.subarray(start, start + bounds.w * 4), y * bounds.w * 4);
  }

  return { width: bounds.w, height: bounds.h, data };
}

/** Deep-color sibling of {@link cropReadbackPixels} over u16 samples. */
function cropReadbackPixels16(pixels: ReadbackPixels16, rect: RectShape): ReadbackPixels16 {
  const bounds = clippedIntegerBounds(rect, pixels.width, pixels.height);
  const data = new Uint16Array(bounds.w * bounds.h * 4);

  for (let y = 0; y < bounds.h; y += 1) {
    const start = ((bounds.y + y) * pixels.width + bounds.x) * 4;
    data.set(pixels.data.subarray(start, start + bounds.w * 4), y * bounds.w * 4);
  }

  return { width: bounds.w, height: bounds.h, data };
}

const ASYNC_FALLBACK_STRIP_PIXELS = 2_097_152;

/** Reads full-document exports asynchronously through pipelined PBO readback so input stays responsive. */
export async function scopedExportPixelsAsync(
  compositor: Compositor, document: EditorDocument, scope: ExportScope, isCurrent: () => boolean,
): Promise<ReadbackPixels> {
  if (scope !== 'document') {
    return scopedExportPixels(compositor, document, scope);
  }
  if (typeof compositor.readCompositePixelsSrgbAsync === 'function') {
    if (!isCurrent()) throw new Error('The photo changed. Open Export again to use the current photo.');
    const controller = new AbortController();
    const poll = setInterval(() => {
      if (!isCurrent()) controller.abort();
    }, 16);
    try {
      const pixels = await readPixelOnlyDocumentOutput('export', document, (target) =>
        compositor.readCompositePixelsSrgbAsync(target, controller.signal, { exactSpatialOps: true }),
      );
      if (!pixels || !isCurrent()) throw new Error('The photo changed while preparing the export. Try again.');
      return pixels;
    } finally {
      clearInterval(poll);
    }
  }
  if (typeof compositor.readCompositeRegionPixelsSrgbAsync !== 'function') {
    return scopedExportPixels(compositor, document, scope);
  }
  const data = new Uint8Array(document.width * document.height * 4);
  const rows = Math.max(1, Math.floor(ASYNC_FALLBACK_STRIP_PIXELS / document.width));
  for (let y = 0; y < document.height; y += rows) {
    if (!isCurrent()) throw new Error('The photo changed. Open Export again to use the current photo.');
    const strip = await withExactExport(compositor, () =>
      readPixelOnlyDocumentOutput('export', document, (target) =>
        compositor.readCompositeRegionPixelsSrgbAsync(target, { x: 0, y, w: document.width, h: Math.min(rows, document.height - y) }),
      ),
    );
    if (!strip || !isCurrent()) throw new Error('The photo changed while preparing the export. Try again.');
    data.set(strip.data, y * document.width * 4);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return { width: document.width, height: document.height, data };
}
