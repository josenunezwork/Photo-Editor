/**
 * Export/readback pixel-region math lifted out of CanvasView.
 *
 * These functions already took the Compositor, the document, and the export
 * scope as arguments — they never read component state or the editor store — so
 * module scope is their natural home. Keeping them here means the readback
 * geometry can be reasoned about (and reused by the 8-bit and 16-bit paths)
 * without opening the component.
 */

import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import type { PixelBuffer as ExportPixelBuffer } from '@/lib/export/exportFormats';
import { documentToSourcePoint, integerSourceToDocumentOffset, layerDocumentBounds } from '@/lib/layer/layerTransform';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { getLayerAndDescendantIds, type Document as EditorDocument } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import type { RectShape, Selection } from '@/model/Selection';
import type { ExportScope } from '@/ui/canvas/CanvasActionsContext';
import { shouldYieldAskSlice, yieldToAskInput } from '@/lib/shell/askIdleScheduler';
import { intersectRects, selectionValue } from '@/ui/canvas/pixelOps/coverage';

const STRIP_CHECK_PIXELS = 262_144;

interface FastWordViews {
  readonly out: Uint32Array;
  readonly words: Uint32Array;
}

function alignedWordViews(
  source: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  data: Uint8Array,
): FastWordViews | null {
  if (source.data.byteOffset % 4 !== 0 || source.data.byteLength < source.width * source.height * 4) return null;
  return {
    out: new Uint32Array(data.buffer),
    words: new Uint32Array(source.data.buffer, source.data.byteOffset, source.width * source.height),
  };
}

function selectionRegionInBounds(selection: Selection, region: RectShape): boolean {
  return Number.isInteger(region.x) && Number.isInteger(region.y)
    && Number.isInteger(region.w) && Number.isInteger(region.h)
    && selection.data.length === selection.width * selection.height
    && region.x >= 0 && region.y >= 0
    && region.x + region.w <= selection.width && region.y + region.h <= selection.height;
}

async function runRowSlicesAsync<T>(
  width: number,
  height: number,
  prepare: () => T,
  runRows: (prepared: T, startRow: number, endRow: number) => void,
  shouldContinue?: () => boolean,
): Promise<T | null> {
  if (width * height > STRIP_CHECK_PIXELS) {
    await yieldToAskInput(undefined, { preferMessageChannel: true });
    if (shouldContinue && !shouldContinue()) return null;
  }
  let sliceStart = performance.now();
  const prepared = prepare();
  const rowsPerStep = Math.max(1, Math.floor(STRIP_CHECK_PIXELS / Math.max(1, width)));
  for (let y = 0; y < height; y += rowsPerStep) {
    const endRow = Math.min(height, y + rowsPerStep);
    runRows(prepared, y, endRow);
    if (endRow < height && shouldYieldAskSlice(sliceStart)) {
      await yieldToAskInput(undefined, { preferMessageChannel: true });
      if (shouldContinue && !shouldContinue()) return null;
      sliceStart = performance.now();
    }
  }
  return prepared;
}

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

interface SelectedLayerCopyPlan {
  readonly direct: ExportPixelBuffer | null;
  readonly region: RectShape;
  readonly offset: { readonly x: number; readonly y: number } | null;
  readonly x0: number;
  readonly y0: number;
}

function planSelectedLayerCopy(
  layer: Layer,
  source: ExportPixelBuffer,
  documentSelection: Selection | null,
  sourceOrigin: { readonly x: number; readonly y: number },
): SelectedLayerCopyPlan | null {
  const region = selectedLayerClipboardRegion(layer, documentSelection);
  if (!region || region.w < 1 || region.h < 1) return null;

  const offset = integerSourceToDocumentOffset(layer);
  const x0 = region.x - (offset?.x ?? 0) - sourceOrigin.x;
  const y0 = region.y - (offset?.y ?? 0) - sourceOrigin.y;
  const direct = offset && !documentSelection && source.width === region.w && source.height === region.h
    && x0 === 0 && y0 === 0
    ? source
    : null;
  return { direct, region, offset, x0, y0 };
}

function allocateSelectedLayerCopy(
  source: ExportPixelBuffer,
  documentSelection: Selection | null,
  plan: SelectedLayerCopyPlan,
): { readonly data: Uint8Array; readonly fast: FastWordViews | null } {
  const { region, offset, x0, y0 } = plan;
  const data = new Uint8Array(region.w * region.h * 4);
  const fast = offset && documentSelection && x0 >= 0 && y0 >= 0
    && x0 + region.w <= source.width && y0 + region.h <= source.height
    && selectionRegionInBounds(documentSelection, region)
    ? alignedWordViews(source, data)
    : null;
  return { data, fast };
}

function copySelectedLayerRows(
  layer: Layer,
  source: ExportPixelBuffer,
  documentSelection: Selection | null,
  sourceOrigin: { readonly x: number; readonly y: number },
  plan: SelectedLayerCopyPlan,
  data: Uint8Array,
  fast: FastWordViews | null,
  startRow: number,
  endRow: number,
): void {
  const { region, offset, x0, y0 } = plan;
  if (fast && documentSelection) {
    const { out, words } = fast;
    const src = source.data;
    const selData = documentSelection.data;
    const selWidth = documentSelection.width;
    const srcWidth = source.width;
    for (let y = startRow; y < endRow; y += 1) {
      let s = (region.y + y) * selWidth + region.x;
      let p = (y0 + y) * srcWidth + x0;
      let t = y * region.w;
      for (const end = t + region.w; t < end; t += 1, s += 1, p += 1) {
        const c = selData[s]!;
        if (c >= 1) {
          out[t] = words[p]!;
          continue;
        }
        if (c <= 0) continue;
        out[t] = words[p]!;
        data[t * 4 + 3] = Math.round(src[p * 4 + 3]! * c);
      }
    }
    return;
  }

  if (offset && documentSelection && x0 >= 0 && y0 >= 0
    && x0 + region.w <= source.width && y0 + region.h <= source.height) {
    for (let y = startRow; y < endRow; y += 1) {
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
    return;
  }

  for (let y = startRow; y < endRow; y += 1) {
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
}

export function selectedLayerPixelsToClipboardBuffer(
  layer: Layer,
  source: ExportPixelBuffer,
  documentSelection: Selection | null,
  sourceOrigin = { x: 0, y: 0 },
): ExportPixelBuffer | null {
  const plan = planSelectedLayerCopy(layer, source, documentSelection, sourceOrigin);
  if (!plan) return null;
  if (plan.direct) return plan.direct;
  const { data, fast } = allocateSelectedLayerCopy(source, documentSelection, plan);
  copySelectedLayerRows(layer, source, documentSelection, sourceOrigin, plan, data, fast, 0, plan.region.h);
  return { width: plan.region.w, height: plan.region.h, data };
}

/**
 * Strip-yielding sibling of {@link selectedLayerPixelsToClipboardBuffer} for Cut on large photos.
 * When `shouldContinue` returns `false` after a strip pause, stops early and returns `null`.
 */
export async function selectedLayerPixelsToClipboardBufferAsync(
  layer: Layer,
  source: ExportPixelBuffer,
  documentSelection: Selection | null,
  sourceOrigin = { x: 0, y: 0 },
  shouldContinue?: () => boolean,
): Promise<ExportPixelBuffer | null> {
  const plan = planSelectedLayerCopy(layer, source, documentSelection, sourceOrigin);
  if (!plan) return null;
  if (plan.direct) return plan.direct;
  const copied = await runRowSlicesAsync(
    plan.region.w,
    plan.region.h,
    () => allocateSelectedLayerCopy(source, documentSelection, plan),
    ({ data, fast }, startRow, endRow) => {
      copySelectedLayerRows(layer, source, documentSelection, sourceOrigin, plan, data, fast, startRow, endRow);
    },
    shouldContinue,
  );
  return copied ? { width: plan.region.w, height: plan.region.h, data: copied.data } : null;
}

export function withExactExport<T>(compositor: Compositor, fn: () => T): T {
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
    return selectedCompositePixels(composite, selection, clippedIntegerBounds(selection.bounds, document.width, document.height));
  }

  const { isolated, includedIds } = isolatedActiveLayerDocument(document);
  const pixels = readPixelOnlyDocumentOutput('export', isolated, (target) => compositor.readCompositePixelsSrgb(target));
  const alphaBounds = opaquePixelBounds(pixels);
  const geometryBounds = layerBoundsForExport(document, includedIds);
  return cropReadbackPixels(pixels, alphaBounds ?? geometryBounds);
}

function prepareSelectedComposite(
  composite: ReadbackPixels,
  selection: Selection,
  bounds: RectShape,
): { readonly data: Uint8Array; readonly fast: FastWordViews | null } {
  const data = new Uint8Array(bounds.w * bounds.h * 4);
  const fast = selectionRegionInBounds(selection, bounds)
    && bounds.x + bounds.w <= composite.width && bounds.y + bounds.h <= composite.height
    ? alignedWordViews(composite, data)
    : null;
  return { data, fast };
}

function copySelectedCompositeRows(
  composite: ReadbackPixels,
  selection: Selection,
  bounds: RectShape,
  data: Uint8Array,
  fast: FastWordViews | null,
  startRow: number,
  endRow: number,
): void {
  if (fast) {
    const { out, words } = fast;
    const src = composite.data;
    const selData = selection.data;
    const selWidth = selection.width;
    const compWidth = composite.width;
    for (let y = startRow; y < endRow; y += 1) {
      let s = (bounds.y + y) * selWidth + bounds.x;
      let p = (bounds.y + y) * compWidth + bounds.x;
      let t = y * bounds.w;
      for (const end = t + bounds.w; t < end; t += 1, s += 1, p += 1) {
        const c = selData[s]!;
        if (!(c > 0)) continue;
        const a = src[p * 4 + 3]!;
        if (c === 1) {
          if (a !== 0) out[t] = words[p]!;
          continue;
        }
        const alpha = Math.round(a * c);
        if (alpha === 0) continue;
        out[t] = words[p]!;
        data[t * 4 + 3] = alpha;
      }
    }
    return;
  }

  for (let y = startRow; y < endRow; y += 1) {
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
}

/** The part of a composite inside `bounds`, its alpha scaled by the selection's coverage. */
export function selectedCompositePixels(composite: ReadbackPixels, selection: Selection, bounds: RectShape): ReadbackPixels {
  const { data, fast } = prepareSelectedComposite(composite, selection, bounds);
  copySelectedCompositeRows(composite, selection, bounds, data, fast, 0, bounds.h);
  return { width: bounds.w, height: bounds.h, data };
}

/**
 * Strip-yielding sibling of {@link selectedCompositePixels} for clipboard copy: works in short row
 * slices so a 48 MP selection copy never stalls the window.
 */
export async function selectedCompositePixelsAsync(composite: ReadbackPixels, selection: Selection, bounds: RectShape): Promise<ReadbackPixels> {
  const copied = (await runRowSlicesAsync(
    bounds.w,
    bounds.h,
    () => prepareSelectedComposite(composite, selection, bounds),
    ({ data, fast }, startRow, endRow) => {
      copySelectedCompositeRows(composite, selection, bounds, data, fast, startRow, endRow);
    },
  ))!;
  return { width: bounds.w, height: bounds.h, data: copied.data };
}

/**
 * Build the single-layer (or single-group) document used by active-layer
 * export: the target is unclipped and reparented to the root so it composites
 * alone, a hidden one is shown (its own picture was asked for), and the selection is dropped. Shared by the 8-bit and deep (16-bit)
 * scoped-export paths.
 */
export function isolatedActiveLayerDocument(document: EditorDocument): { isolated: EditorDocument; includedIds: ReadonlySet<string> } {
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
      ? { ...layer, clipToBelow: false, parentId: null, visible: true }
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

export function clippedIntegerBounds(rect: RectShape, width: number, height: number): { x: number; y: number; w: number; h: number } {
  const x = Math.max(0, Math.min(width - 1, Math.floor(rect.x)));
  const y = Math.max(0, Math.min(height - 1, Math.floor(rect.y)));
  const right = Math.max(x + 1, Math.min(width, Math.ceil(rect.x + rect.w)));
  const bottom = Math.max(y + 1, Math.min(height, Math.ceil(rect.y + rect.h)));
  return { x, y, w: right - x, h: bottom - y };
}

export function opaquePixelBounds(pixels: { width: number; height: number; data: Uint8Array | Uint16Array }): RectShape | null {
  const { data, height, width } = pixels;
  // Inwards from each edge, so a layer that fills the photo costs one look at its border.
  const firstInRow = (y: number, end: number): number => {
    let x = 0;
    while (x < end && data[(y * width + x) * 4 + 3] === 0) x += 1;
    return x;
  };
  let minY = 0;
  while (minY < height && firstInRow(minY, width) === width) minY += 1;
  if (minY === height) return null;
  let maxY = height - 1;
  while (firstInRow(maxY, width) === width) maxY -= 1;
  let minX = width;
  let maxX = 0;
  for (let y = minY; y <= maxY; y += 1) {
    minX = firstInRow(y, minX);
    let x = width - 1;
    while (x > maxX && data[(y * width + x) * 4 + 3] === 0) x -= 1;
    maxX = x > maxX ? x : maxX;
  }

  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

export function layerBoundsForExport(document: EditorDocument, includedIds: ReadonlySet<string>): RectShape {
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

export function cropReadbackPixels(pixels: ReadbackPixels, rect: RectShape): ReadbackPixels {
  const bounds = clippedIntegerBounds(rect, pixels.width, pixels.height);
  const data = new Uint8Array(bounds.w * bounds.h * 4);

  for (let y = 0; y < bounds.h; y += 1) {
    const start = ((bounds.y + y) * pixels.width + bounds.x) * 4;
    data.set(pixels.data.subarray(start, start + bounds.w * 4), y * bounds.w * 4);
  }

  return { width: bounds.w, height: bounds.h, data };
}

const ASYNC_FALLBACK_STRIP_PIXELS = 2_097_152;

/** Reads whole photos and single layers asynchronously through pipelined PBO readback so input stays responsive. */
export async function scopedExportPixelsAsync(
  compositor: Compositor, document: EditorDocument, scope: ExportScope, isCurrent: () => boolean,
): Promise<ReadbackPixels> {
  if (scope === 'active-layer' && typeof compositor.readCompositePixelsSrgbAsync === 'function') {
    const { isolated, includedIds } = isolatedActiveLayerDocument(document);
    const pixels = await scopedExportPixelsAsync(compositor, isolated, 'document', isCurrent);
    return cropReadbackPixels(pixels, opaquePixelBounds(pixels) ?? layerBoundsForExport(document, includedIds));
  }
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
